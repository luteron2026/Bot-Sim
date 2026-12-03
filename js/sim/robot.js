// Robot rigid-body + drivetrain + tire + weapon simulation.
//
// The chassis is a Rapier rigid body (contacts, walls, other robots). Everything that
// makes a combat robot feel real is computed here at the physics rate and applied as
// impulses before each Rapier step:
//   * Wheels: ray-cast compliant tires (radial spring/damper) with a 2-D LuGre bristle
//     friction model (static stick, Stribeck slide, slip-stiffness, relaxation length).
//   * Drive: battery -> ESC (duty, current limit, drag brake, complementary PWM) ->
//     BLDC motor (back-EMF, resistance, no-load loss) -> gearbox (directional efficiency)
//     -> wheel inertia (incl. reflected rotor inertia).
//   * Weapon: separate rotor state (absolute spin), motor + belt + aero + bearing drag,
//     reaction torque into the chassis, tooth-pass impact model with bite depth.
//   * Gyroscopics: chassis angular velocity is advanced with an energy-conserving
//     (Cayley / implicit-midpoint) update of  I·dΩ/dt = H × Ω, where H is the summed
//     angular momentum of every spinning rotor (weapon, motor bell, wheels, drive rotors).
import { add, sub, scale, dot, cross, len, qrot, qmul, qaxis, m3mulv, m3inv, clamp } from './vec.js';
import { Battery, KV2KE, ramp } from './powertrain.js';

// SCREW: floor screw heads. Only the tire ray-casts feel them (through tire compliance); rigid
// hulls sliding over 0.8 mm domes would otherwise get unphysical diagonal contact kicks.
export const G = { FLOOR: 1, WALL: 2, BODY: 4, WHEEL: 8, WEAPON: 16, SCREW: 32 };
export const groups = (member, filter) => (((member & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
const ROLE_GROUPS = {
  chassis: groups(G.BODY, G.FLOOR | G.WALL | G.BODY | G.WHEEL | G.WEAPON),
  wheel: groups(G.WHEEL, G.WALL | G.BODY | G.WHEEL | G.WEAPON),
  weapon: groups(G.WEAPON, G.FLOOR | G.WALL | G.BODY | G.WHEEL | G.WEAPON),
};
const RAY_GROUPS = groups(0xffff, G.FLOOR | G.WALL | G.BODY | G.SCREW);
const TAU = Math.PI * 2;

function invInertia3(b) {
  const e = b.effectiveWorldInvInertia().elements; // m11 m12 m13 m22 m23 m33
  return [e[0], e[1], e[2], e[1], e[3], e[4], e[2], e[4], e[5]];
}
// Cayley update of dΩ/dt = A Ω, with A = Winv [H]x   ->   Ω' = (I - h/2 A)^-1 (I + h/2 A) Ω
function gyroUpdate(Winv, H, W, dt) {
  const Hx = [0, -H[2], H[1], H[2], 0, -H[0], -H[1], H[0], 0];
  const A = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) A[r * 3 + c] = Winv[r * 3] * Hx[c] + Winv[r * 3 + 1] * Hx[3 + c] + Winv[r * 3 + 2] * Hx[6 + c];
  const h = dt / 2;
  const M1 = [1 - h * A[0], -h * A[1], -h * A[2], -h * A[3], 1 - h * A[4], -h * A[5], -h * A[6], -h * A[7], 1 - h * A[8]];
  const rhs = [
    W[0] + h * (A[0] * W[0] + A[1] * W[1] + A[2] * W[2]),
    W[1] + h * (A[3] * W[0] + A[4] * W[1] + A[5] * W[2]),
    W[2] + h * (A[6] * W[0] + A[7] * W[1] + A[8] * W[2]),
  ];
  const inv = m3inv(M1);
  return inv ? m3mulv(inv, rhs) : W;
}

export class Robot {
  /**
   * @param sim   Sim instance (provides R = RAPIER, world, settings, events)
   * @param spec  geometry / mass spec (see massprops.js)
   * @param opt   { id, team, isPlayer, pos:[x,y,z], yaw, drive, weapon, tires, battery, tint }
   */
  constructor(sim, spec, opt) {
    const R = sim.R;
    this.sim = sim; this.spec = spec; this.id = opt.id; this.team = opt.team; this.isPlayer = !!opt.isPlayer;
    this.name = opt.name || spec.name;
    this.P = { drive: opt.drive, weapon: opt.weapon, tires: opt.tires, battery: opt.battery };
    this.tint = opt.tint;
    this.control = { left: 0, right: 0, weapon: 0, invertSwitch: false };
    this.autoInvert = true;
    this.spawn = { pos: opt.pos.slice(), yaw: opt.yaw };

    const rot = qaxis([0, 1, 0], opt.yaw);
    const bd = R.RigidBodyDesc.dynamic()
      .setTranslation(opt.pos[0], opt.pos[1], opt.pos[2])
      .setRotation(rot)
      .setAdditionalMassProperties(spec.mass, { x: spec.com[0], y: spec.com[1], z: spec.com[2] }, { x: spec.principal[0], y: spec.principal[1], z: spec.principal[2] }, spec.frame)
      .setCcdEnabled(false) // 1 kHz stepping: no tunnelling even at 20 m/s
      .setCanSleep(false)
      .setLinearDamping(0).setAngularDamping(0);
    this.body = sim.world.createRigidBody(bd);
    this.colliders = [];
    for (const c of spec.colliders) {
      let d;
      if (c.shape === 'hull') d = R.ColliderDesc.convexHull(c.points);
      else if (c.shape === 'cylinder') {
        d = R.ColliderDesc.cylinder(c.halfHeight, c.radius).setTranslation(c.center[0], c.center[1], c.center[2]);
        if (c.axis === 0) d.setRotation(qaxis([0, 0, 1], -Math.PI / 2));
        if (c.axis === 2) d.setRotation(qaxis([1, 0, 0], Math.PI / 2));
      } else if (c.shape === 'cuboid') d = R.ColliderDesc.cuboid(c.half[0], c.half[1], c.half[2]).setTranslation(c.center[0], c.center[1], c.center[2]);
      if (!d) { console.warn('collider failed', c); continue; }
      d.setDensity(0).setFriction(c.friction).setFrictionCombineRule(R.CoefficientCombineRule.Min)
        .setRestitution(c.restitution).setRestitutionCombineRule(R.CoefficientCombineRule.Min) // the softer surface (TPU bumpers) dominates
        .setCollisionGroups(ROLE_GROUPS[c.role]).setSolverGroups(ROLE_GROUPS[c.role]);
      const col = sim.world.createCollider(d, this.body);
      col.userRole = c.role;
      this.colliders.push(col);
      sim.colliderOwner.set(col.handle, this);
    }
    sim.bodyOwner.set(this.body.handle, this);

    // wheels
    this.wheels = spec.wheels.map((w) => ({
      side: w.side, c: w.center, R0: w.radius, inertia: w.inertia, topClip: w.topClip, width: w.width, invK: w.invK ?? 1,
      w: 0, theta: 0, zx: 0, zy: 0, duty: 0, contact: false, N: 0, Fx: 0, Fy: 0, slip: 0, Im: 0, Ib: 0,
      temp: 25, dead: false, health: 1, p: [0, 0, 0], f: [0, 0, 0], l: [0, 0, 0], n: [0, 1, 0], Reff: w.radius,
    }));
    this.ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

    // weapon
    if (spec.weapon) {
      const wp = spec.weapon;
      const localRot = wp.axis[0] ? qaxis([0, 0, 1], -Math.PI / 2) : wp.axis[2] ? qaxis([1, 0, 0], Math.PI / 2) : { x: 0, y: 0, z: 0, w: 1 };
      this.weapon = {
        ...wp, wabs: 0, wrel: 0, theta: 0, duty: 0, Im: 0, Ib: 0, health: 1, imbalance: 0, dead: false,
        localRot, shape: new R.Cylinder(wp.halfThickness + 0.0015, wp.radius + 0.002), mem: new Map(),
      };
    }

    // batteries
    const bp = this.P.battery;
    if (bp.wiring === 'separate' && this.weapon) {
      const n = Math.max(1, Math.floor(bp.packs / 2));
      this.battDrive = new Battery(bp, n);
      this.battWeapon = new Battery(bp, Math.max(1, bp.packs - n));
    } else this.battDrive = this.battWeapon = new Battery(bp);

    this.health = 100;
    this.disabled = false;
    this.upsideDown = false;
    this.inverted = false;
    this.stats = { maxSpeed: 0, hitsGiven: 0, hitsTaken: 0, bestHit: 0, energyDealt: 0 };
    this.tele = { speed: 0, wrpm: 0, V: 0, mAh: 0, Idrive: 0, Iweapon: 0, Ibatt: 0 };
    this._loadsDrive = this.wheels.map(() => ({ d: 0, E: 0, R: 1, lim: 1, comp: true, brake: 0 }));
    this._loadW = { d: 0, E: 0, R: 1, lim: 1, comp: false, brake: 0 };
  }

  reset() {
    const b = this.body;
    b.setTranslation({ x: this.spawn.pos[0], y: this.spawn.pos[1], z: this.spawn.pos[2] }, true);
    b.setRotation(qaxis([0, 1, 0], this.spawn.yaw), true);
    b.setLinvel({ x: 0, y: 0, z: 0 }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (const w of this.wheels) { w.w = 0; w.zx = 0; w.zy = 0; w.duty = 0; }
    if (this.weapon) { this.weapon.wabs = 0; this.weapon.duty = 0; this.weapon.mem.clear(); }
  }

  // ---------------------------------------------------------------------------------
  // Phase 1: weapon tooth impacts (run for every robot before any robot integrates)
  // ---------------------------------------------------------------------------------
  weaponHits(dt, now) {
    const wp = this.weapon;
    if (!wp) return;
    const b = this.body;
    const q = b.rotation(), t = b.translation(), av = b.angvel();
    const a = qrot(q, wp.axis);
    const W = [av.x, av.y, av.z];
    const wrel = wp.wabs - dot(W, a);
    wp.wrel = wrel;
    if (Math.abs(wrel) < 8) return;
    const C = add([t.x, t.y, t.z], qrot(q, wp.center));
    const Cv = { x: C[0], y: C[1], z: C[2] };
    const srot = qmul(q, wp.localRot);
    const cands = [];
    this.sim.world.intersectionsWithShape(Cv, srot, wp.shape, (col) => { cands.push(col); return true; }, undefined, undefined, undefined, b);
    if (!cands.length) { this._cleanupMem(now); return; }
    const lv = b.linvel(), wc = b.worldCom();
    const v = [lv.x, lv.y, lv.z], com = [wc.x, wc.y, wc.z];
    const e1 = qrot(q, wp.ref), e2 = cross(a, e1);
    const n = this.P.weapon.teeth || 2;
    const P2 = TAU / n;
    const dth = wrel * dt;
    const Ieff = wp.I + wp.Imotor * this.P.weapon.ratio * this.P.weapon.ratio;
    const myM = this.spec.mass;
    const Wself = invInertia3(b);

    for (const col of cands) {
      const tb = col.parent();
      if (tb && tb.handle === b.handle) continue;
      const ct = col.contactShape(wp.shape, Cv, srot, 0.002);
      if (!ct) continue;
      const P = [ct.point1.x, ct.point1.y, ct.point1.z];
      let r = sub(P, C);
      r = sub(r, scale(a, dot(r, a)));
      const rl = len(r);
      if (rl < 1e-4) continue;
      const rhat = scale(r, 1 / rl);
      const phi = Math.atan2(dot(r, e2), dot(r, e1));
      let u = (phi - wp.theta) % P2; if (u < 0) u += P2;
      const crossed = dth > 0 ? u <= dth : ((P2 - u) % P2) <= -dth;

      const dyn = tb && tb.isDynamic();
      const vt = dyn ? (() => { const x = tb.velocityAtPoint({ x: P[0], y: P[1], z: P[2] }); return [x.x, x.y, x.z]; })() : [0, 0, 0];
      const vselfP = add(v, cross(W, sub(P, com)));
      const vclose = -dot(sub(vt, vselfP), rhat);
      let mem = wp.mem.get(col.handle);
      if (!mem) { mem = { v0: Math.max(0, vclose) }; wp.mem.set(col.handle, mem); }
      mem.seen = now;
      if (!crossed) continue;

      // Bite = how far the target moved into the tooth path since the previous tooth passed.
      // No closing motion = no bite: a tooth merely brushing a wall/floor doesn't throw the robot.
      const bite = Math.max(vclose, mem.v0) * (P2 / Math.abs(wrel));
      if (bite <= 1e-5) { mem.v0 = 0; continue; }
      mem.v0 = 0;
      const fb = Math.min(1, bite / this.P.weapon.fullBite);
      const sgn = Math.sign(wrel);
      const that = scale(cross(a, rhat), sgn);
      const beta = (this.P.weapon.impactAngle * Math.PI) / 180;
      const nI = add(scale(that, Math.cos(beta)), scale(rhat, Math.sin(beta)));
      const vtooth = add(vselfP, scale(cross(a, r), wrel));
      const vrel = dot(sub(vtooth, vt), nI);
      if (vrel <= 0) continue;

      let invT = 0, tm = Infinity;
      if (dyn) {
        tm = tb.mass();
        const tc = tb.worldCom();
        const rt = sub(P, [tc.x, tc.y, tc.z]);
        const rxn = cross(rt, nI);
        invT = 1 / tm + dot(rxn, m3mulv(invInertia3(tb), rxn));
      }
      const rs = sub(C, com);
      const rsxn = cross(rs, nI);
      const arm = dot(cross(sub(P, C), nI), a);
      const invS = 1 / myM + dot(rsxn, m3mulv(Wself, rsxn)) + (arm * arm) / Ieff;
      const e = this.P.weapon.restitution;
      // Rigid-body impulse is the upper bound (tooth stays engaged until the relative motion
      // reverses = rotor nearly stops). Real hits end early as the tooth glances/slips off and the
      // bar, bearings and armour flex; `transfer` is the fraction of that bound actually delivered.
      const transfer = this.P.weapon.transfer ?? this.sim.S.weapon.transfer ?? 1;
      const Jm = (transfer * fb * (1 + e) * vrel) / (invT + invS);
      const Jv = scale(nI, Jm);

      // apply
      if (dyn) tb.applyImpulseAtPoint({ x: Jv[0], y: Jv[1], z: Jv[2] }, { x: P[0], y: P[1], z: P[2] }, true);
      b.applyImpulseAtPoint({ x: -Jv[0], y: -Jv[1], z: -Jv[2] }, Cv, true);
      const tau = cross(sub(P, C), scale(Jv, -1));
      const tAx = dot(tau, a);
      const tPerp = sub(tau, scale(a, tAx));
      b.applyTorqueImpulse({ x: tPerp[0], y: tPerp[1], z: tPerp[2] }, true);
      const w0 = wp.wabs;
      wp.wabs += tAx / Ieff;
      const dE = 0.5 * Ieff * (w0 * w0 - wp.wabs * wp.wabs);
      const owner = (tb && this.sim.bodyOwner.get(tb.handle)) || null;
      this.sim.onWeaponHit({
        attacker: this, target: owner, pos: P, energy: dE, impulse: Jm, dv: dyn ? Jm / tm : 0,
        rpmDrop: ((Math.abs(w0) - Math.abs(wp.wabs)) * 60) / TAU, bite: fb, staticHit: !dyn, normal: nI,
      });
    }
    this._cleanupMem(now);
  }
  _cleanupMem(now) {
    for (const [k, m] of this.weapon.mem) if (now - (m.seen || 0) > 0.03) this.weapon.mem.delete(k);
  }

  // ---------------------------------------------------------------------------------
  // Phase 2: drive, tires, weapon spin, gyroscopics
  // ---------------------------------------------------------------------------------
  dynamics(dt) {
    const sim = this.sim, b = this.body, PD = this.P.drive, PT = this.P.tires;
    const q = b.rotation(), t = b.translation(), lv = b.linvel(), av = b.angvel(), wc = b.worldCom();
    const pos = [t.x, t.y, t.z], v = [lv.x, lv.y, lv.z], W = [av.x, av.y, av.z], com = [wc.x, wc.y, wc.z];
    const up = qrot(q, [0, 1, 0]);
    const Winv = invInertia3(b);
    const J = [0, 0, 0], L = [0, 0, 0];
    const H = [0, 0, 0];

    // inversion handling: auto-invert XOR manual switch
    if (up[1] < -0.3) this.upsideDown = true; else if (up[1] > 0.3) this.upsideDown = false;
    const inv = (this.autoInvert && this.upsideDown) !== !!this.control.invertSwitch;
    this.inverted = inv;
    let cl = this.control.left, cr = this.control.right;
    if (inv) { const tmp = cl; cl = -cr; cr = -tmp; }
    if (this.disabled) { cl = 0; cr = 0; }

    // ---- ESC duty + electrical solve ------------------------------------------------
    const Ke = KV2KE(PD.kv);
    const lvcD = this.battDrive.lvcScale();
    for (let i = 0; i < this.wheels.length; i++) {
      const wl = this.wheels[i];
      const cmd = (wl.side === 'L' ? cl : cr) * PD.maxThrottle * lvcD;
      wl.duty = ramp(wl.duty, clamp(cmd, -1, 1), PD.ramp, dt);
      const d = Math.abs(wl.duty) < 0.015 ? 0 : wl.duty;
      const Ld = this._loadsDrive[i];
      Ld.d = d; Ld.E = Ke * PD.ratio * wl.w; Ld.R = PD.R; Ld.lim = PD.escLimit; Ld.comp = PD.complementary;
      Ld.brake = PD.neutral === 'brake' ? PD.dragBrake : 0; Ld.dead = wl.dead || this.disabled;
    }
    const wp = this.weapon, PW = this.P.weapon;
    let KeW = 0, aW = null, Wa = 0;
    if (wp) {
      KeW = KV2KE(PW.kv);
      aW = qrot(q, wp.axis);
      Wa = dot(W, aW);
      wp.wrel = wp.wabs - Wa;
      const dirSign = PW.dirSign ?? (PW.dir === 'cw' ? -1 : 1);
      const thr = PW.enabled && !wp.dead && !this.disabled ? clamp(this.control.weapon, 0, 1) * this.battWeapon.lvcScale() : 0;
      wp.duty = ramp(wp.duty, thr * dirSign, PW.ramp, dt);
      const LW = this._loadW;
      LW.d = Math.abs(wp.duty) < 0.01 ? 0 : wp.duty; LW.E = KeW * PW.ratio * wp.wrel; LW.R = PW.R; LW.lim = PW.escLimit;
      LW.comp = PW.complementary; LW.brake = PW.release === 'brake' ? PW.brakeStrength : 0; LW.dead = wp.dead;
    }
    if (this.battDrive === this.battWeapon) this.battDrive.solve(wp ? [...this._loadsDrive, this._loadW] : this._loadsDrive);
    else { this.battDrive.solve(this._loadsDrive); this.battWeapon.solve([this._loadW]); }

    // ---- wheels ------------------------------------------------------------------------
    const floorGrip = sim.floorGrip;
    const sigma0 = PT.sigma0, sigma1 = PT.sigma1;
    const kx = sigma0 / PT.cx, ky = sigma0 / PT.cy;
    const kr = PT.radialK * 1000, cr_ = PT.radialC;
    let Idrive = 0;
    for (let i = 0; i < this.wheels.length; i++) {
      const wl = this.wheels[i], Ld = this._loadsDrive[i];
      wl.Im = Ld.Im; wl.Ib = Ld.Ib; Idrive += Math.abs(Ld.Ib);
      // motor -> gearbox torque at wheel
      const wm = PD.ratio * wl.w;
      const tm = Ke * Ld.Im - Ke * PD.I0 * Math.tanh(wm / 20) * Math.pow(Math.abs(wm) / (PD.kv * 1.047) + 0.05, 0.6); // no-load loss rated @10 V, grows with speed
      const tWheel = PD.ratio * tm * (tm * wm >= 0 ? PD.gearEff : 1 / PD.gearEff);
      const Ieff = wl.inertia + PD.ratio * PD.ratio * PD.rotorInertia;
      if (PD.thermal) {
        wl.temp += (dt * (Ld.Im * Ld.Im * PD.R - (wl.temp - 25) / PD.thermalRes)) / PD.thermalMass;
        if (wl.temp > PD.maxTemp) wl.dead = true;
      }

      const h = add(pos, qrot(q, wl.c));
      const a = qrot(q, [1, 0, 0]);
      // contact direction: gravity projected into the wheel plane
      const dvec = [a[0] * a[1], -1 + a[1] * a[1], a[2] * a[1]];
      const dl = len(dvec);
      let tGround = 0;
      wl.contact = false; wl.N = 0; wl.Fx = 0; wl.Fy = 0;
      if (dl > 0.25) {
        const d = scale(dvec, 1 / dl);
        let Rg = wl.R0;
        if (PT.growth) Rg *= 1 + Math.min(0.15, (sim.S.robot.dRubber * wl.w * wl.w * wl.R0 * wl.R0) / (PT.modulus * 1e6));
        const s = dot(d, up);
        let Rcap = Rg;
        if (s > 1e-3 && Number.isFinite(wl.topClip)) Rcap = Math.min(Rg, Math.max(0, wl.topClip - wl.c[1]) / s);
        if (s < -1e-3 && Number.isFinite(wl.botClip)) Rcap = Math.min(Rg, Math.max(0, wl.c[1] - wl.botClip) / -s);
        wl.Reff = Rcap;
        this.ray.origin.x = h[0]; this.ray.origin.y = h[1]; this.ray.origin.z = h[2];
        this.ray.dir.x = d[0]; this.ray.dir.y = d[1]; this.ray.dir.z = d[2];
        const hit = sim.world.castRayAndGetNormal(this.ray, Rcap + 0.002, true, undefined, RAY_GROUPS, undefined, b);
        if (hit && hit.timeOfImpact < Rcap) {
          const toi = hit.timeOfImpact;
          let nrm = [hit.normal.x, hit.normal.y, hit.normal.z];
          if (dot(nrm, d) > 0) nrm = scale(nrm, -1);
          const delta = Rcap - toi;
          const p = add(h, scale(d, toi));
          const ob = hit.collider.parent();
          const odyn = ob && ob.isDynamic() && ob.handle !== b.handle;
          const vo = odyn ? (() => { const x = ob.velocityAtPoint({ x: p[0], y: p[1], z: p[2] }); return [x.x, x.y, x.z]; })() : [0, 0, 0];
          const vh = sub(add(v, cross(W, sub(h, com))), vo);
          const ddot = -dot(vh, nrm);
          const kInv = s > 0 && wl.invK !== undefined ? wl.invK : 1; // inverted-side tread softness
          // Tire normal force. The soft tread bottoms out (~8 mm), beyond which the force can't keep
          // climbing like an ideal spring; the cap stops sudden geometry overlaps (landing at an odd
          // angle, an obstacle sliding under the wheel) from firing the robot into the air.
          const N = Math.min(kInv * kr * 0.012 + 150, Math.max(0, kInv * (kr * Math.min(delta, 0.008) + cr_ * Math.max(-1.5, Math.min(1.5, ddot)))));
          // tire frame
          let lat = sub(a, scale(nrm, dot(a, nrm)));
          const ll = len(lat);
          if (N > 0 && ll > 0.2) {
            lat = scale(lat, 1 / ll);
            const fwd = cross(lat, nrm);
            const vp = sub(add(v, cross(W, sub(p, com))), vo);
            const vx = dot(vp, fwd), vy = dot(vp, lat);
            const Rr = Rcap - delta / 3;
            const vr = wl.w * Rr;
            const sx = vx - vr, sy = vy;
            const sm = Math.hypot(sx, sy);
            const mus = PT.muStatic * floorGrip, muk = PT.muKinetic * floorGrip;
            const mu = muk + (mus - muk) * Math.exp(-((sm / PT.stribeck) ** 2));
            const roll = Math.max(Math.abs(vr), Math.abs(vx));
            const ax = (sigma0 * sm) / mu + kx * roll, ay = (sigma0 * sm) / mu + ky * roll;
            const zx = (wl.zx + dt * sx) / (1 + dt * ax);
            const zy = (wl.zy + dt * sy) / (1 + dt * ay);
            let Fx = -N * (sigma0 * zx + sigma1 * ((zx - wl.zx) / dt));
            let Fy = -N * (sigma0 * zy + sigma1 * ((zy - wl.zy) / dt));
            wl.zx = zx; wl.zy = zy;
            const Fm = Math.hypot(Fx, Fy), Fmax = mus * N * 1.02;
            if (Fm > Fmax) {
              const k = Fmax / Fm; Fx *= k; Fy *= k;
              const zm = Math.hypot(zx, zy), zmax = mus / sigma0;
              if (zm > zmax) { wl.zx *= zmax / zm; wl.zy *= zmax / zm; }
            }
            const Gf = [nrm[0] * N + fwd[0] * Fx + lat[0] * Fy, nrm[1] * N + fwd[1] * Fx + lat[1] * Fy, nrm[2] * N + fwd[2] * Fx + lat[2] * Fy];
            // chassis gets the ground force at the contact point, minus its spin-axis moment
            const rp = sub(p, com), rph = sub(p, h);
            const mAx = dot(cross(rph, Gf), a);
            const tq = cross(rp, Gf);
            for (let k = 0; k < 3; k++) { J[k] += Gf[k] * dt; L[k] += (tq[k] - a[k] * mAx) * dt; }
            tGround = mAx;
            if (odyn) ob.applyImpulseAtPoint({ x: -Gf[0] * dt, y: -Gf[1] * dt, z: -Gf[2] * dt }, { x: p[0], y: p[1], z: p[2] }, true);
            // rolling resistance
            tGround -= PT.rollRes * N * Rr * Math.tanh(wl.w / 2);
            wl.contact = true; wl.N = N; wl.Fx = Fx; wl.Fy = Fy; wl.slip = sx; wl.p = p; wl.f = fwd; wl.l = lat; wl.n = nrm;
          }
        }
      }
      if (!wl.contact) { wl.zx *= 0.9; wl.zy *= 0.9; }
      // Chassis reaction about the axle = ground moment - rate of change of the drive's own
      // angular momentum. Only N·I_rotor (not N²·I_rotor) of rotor momentum reaches the chassis;
      // the rest of the reflected-inertia torque is reacted internally by the gear stages.
      const alpha = (tWheel + tGround) / Ieff;
      const Ihat = wl.inertia + PD.ratio * PD.rotorInertia;
      for (let k = 0; k < 3; k++) L[k] += a[k] * (tGround - Ihat * alpha) * dt;
      wl.w += alpha * dt;
      wl.theta += wl.w * dt;
      // gyroscopic angular momentum: wheel + drive-motor rotor
      const hw = wl.inertia * wl.w + PD.rotorInertia * PD.ratio * wl.w;
      for (let k = 0; k < 3; k++) H[k] += a[k] * hw;
    }

    // ---- weapon rotor ---------------------------------------------------------------
    let Iweap = 0;
    if (wp) {
      const LW = this._loadW;
      wp.Im = LW.Im; wp.Ib = LW.Ib; Iweap = Math.abs(LW.Ib);
      const wm = PW.ratio * wp.wrel;
      const tm = KeW * LW.Im - KeW * PW.I0 * Math.tanh(wm / 30) * Math.pow(Math.abs(wm) / (PW.kv * 1.047) + 0.05, 0.6);
      const tRotor = PW.ratio * tm * (tm * wm >= 0 ? PW.beltEff : 1 / PW.beltEff);
      const w10 = (10000 * TAU) / 60;
      const ca = PW.aeroW / (w10 * w10 * w10);
      const tAero = -ca * wp.wrel * Math.abs(wp.wrel);
      const tBear = -PW.bearingFric * Math.tanh(wp.wrel / 2) * (wp.dead ? 30 : 1);
      const Ieff = wp.I + wp.Imotor * PW.ratio * PW.ratio;
      const alphaW = (tRotor + tAero + tBear) / Ieff;
      wp.wabs += alphaW * dt;
      // chassis reaction = -(dH/dt) + aero torque (which is reacted by the air, not the frame)
      const IhatW = wp.I + wp.Imotor * PW.ratio;
      for (let k = 0; k < 3; k++) L[k] -= aW[k] * (IhatW * alphaW - tAero) * dt;
      wp.wrel = wp.wabs - Wa;
      wp.theta = (wp.theta + wp.wrel * dt) % TAU;
      // imbalance from a bent bar: rotating radial force
      if (wp.imbalance > 0) {
        const e1 = qrot(q, wp.ref), e2 = cross(aW, e1);
        const dir = add(scale(e1, Math.cos(wp.theta)), scale(e2, Math.sin(wp.theta)));
        const F = wp.barMass * wp.imbalance * wp.wrel * wp.wrel;
        const Cw = add(pos, qrot(q, wp.center));
        const tq = cross(sub(Cw, com), scale(dir, F));
        for (let k = 0; k < 3; k++) { J[k] += dir[k] * F * dt; L[k] += tq[k] * dt; }
      }
      const hW = wp.I * wp.wabs + wp.Imotor * (PW.ratio * wp.wrel + Wa);
      for (let k = 0; k < 3; k++) H[k] += aW[k] * hW;
    }

    // ---- aerodynamic drag on the chassis (small, but real at 15+ mph) ---------------
    const sp = len(v);
    if (sp > 0.05) { const k = -0.5 * 1.2 * (this.spec.cdA || 0.035) * sp * dt; J[0] += k * v[0]; J[1] += k * v[1]; J[2] += k * v[2]; }

    // ---- integrate chassis velocity (impulses) + gyroscopic coupling -----------------
    const vN = [v[0] + J[0] / this.spec.mass, v[1] + J[1] / this.spec.mass, v[2] + J[2] / this.spec.mass];
    const dW = m3mulv(Winv, L);
    let WN = [W[0] + dW[0], W[1] + dW[1], W[2] + dW[2]];
    if (sim.S.physics.gyro && (H[0] || H[1] || H[2])) WN = gyroUpdate(Winv, H, WN, dt);
    b.setLinvel({ x: vN[0], y: vN[1], z: vN[2] }, true);
    b.setAngvel({ x: WN[0], y: WN[1], z: WN[2] }, true);

    // ---- batteries + telemetry --------------------------------------------------------
    this.battDrive.integrate(dt);
    if (this.battWeapon !== this.battDrive) this.battWeapon.integrate(dt);
    const fwdW = qrot(q, [0, 0, 1]);
    const T = this.tele;
    T.speed = dot(v, fwdW);
    T.hspeed = Math.hypot(v[0], v[2]);
    T.wrpm = wp ? (Math.abs(wp.wrel) * 60) / TAU : 0;
    T.V = this.battDrive.V; T.Vw = this.battWeapon.V;
    T.mAh = this.battDrive.mAh + (this.battWeapon !== this.battDrive ? this.battWeapon.mAh : 0);
    T.Idrive = Idrive; T.Iweapon = Iweap; T.Ibatt = this.battDrive.I + (this.battWeapon !== this.battDrive ? this.battWeapon.I : 0);
    T.H = len(H);
    this.stats.maxSpeed = Math.max(this.stats.maxSpeed, T.hspeed);
  }

  // Damage handling --------------------------------------------------------------------
  receiveHit(E, Pw, mode, jPerHp) {
    if (mode === 'off' || E <= 0) return;
    if (mode === 'hp' || mode === 'both') {
      this.health = Math.max(0, this.health - E / jPerHp);
      if (this.health <= 0) this.disabled = true;
    }
    if (mode === 'components' || mode === 'both') {
      // locate the hit in the body frame and damage the nearest component
      const b = this.body, t = b.translation(), q = b.rotation();
      const local = qrot({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, [Pw[0] - t.x, Pw[1] - t.y, Pw[2] - t.z]);
      const cands = this.wheels.map((w) => ({ kind: 'wheel', ref: w, c: w.c }));
      if (this.weapon) cands.push({ kind: 'weapon', ref: this.weapon, c: this.weapon.center });
      let best = null, bd = Infinity;
      for (const c of cands) { const d = Math.hypot(local[0] - c.c[0], local[1] - c.c[1], local[2] - c.c[2]); if (d < bd) { bd = d; best = c; } }
      const toughness = best && best.kind === 'weapon' ? 2500 : 1500; // J to destroy
      if (best && bd < 0.12) {
        best.ref.health = Math.max(0, best.ref.health - E / toughness);
        if (best.kind === 'wheel' && best.ref.health <= 0) best.ref.dead = true;
        if (best.kind === 'weapon') {
          best.ref.imbalance = (1 - best.ref.health) * 0.0012;
          if (best.ref.health <= 0) best.ref.dead = true;
        }
      }
    }
  }
  selfHit(E, mode) {
    if (!this.weapon || (mode !== 'components' && mode !== 'both')) return;
    const wp = this.weapon;
    wp.health = Math.max(0, wp.health - (E * 0.08) / 2500);
    wp.imbalance = (1 - wp.health) * 0.0012;
    if (wp.health <= 0) wp.dead = true;
  }
}
