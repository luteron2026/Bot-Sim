// Simple but scrappy AI drivers. They output the same tank commands a human would,
// so they are subject to exactly the same drivetrain / traction physics.
import { qrot } from './sim/vec.js';

export class AIDriver {
  constructor(sim, robot, S) {
    this.sim = sim; this.robot = robot; this.S = S;
    this.state = 'approach';
    this.timer = 0;
    this.stuckT = 0;
    this.cmd = { l: 0, r: 0 };
    this.lastErr = 0;
    this.noise = 0;
    this.noiseT = 0;
    this.flank = Math.random() < 0.5 ? -1 : 1;
  }

  update(dt) {
    const r = this.robot, S = this.S, d = S.match.aiDifficulty;
    if (r.disabled) { r.control.left = r.control.right = r.control.weapon = 0; return; }
    const target = this.pickTarget();
    const b = r.body, t = b.translation(), q = b.rotation(), v = b.linvel();
    let fwd = qrot(q, [0, 0, 1]);
    const fl = Math.hypot(fwd[0], fwd[2]) || 1;
    fwd = [fwd[0] / fl, 0, fwd[2] / fl];
    const half = this.sim.arena.half;
    const maxT = 0.45 + 0.55 * d;
    const hasWeapon = !!r.weapon && S.match.aiWeapons;
    const wReady = hasWeapon ? r.tele.wrpm / Math.max(1, this.topRpm()) : 1;
    r.control.weapon = hasWeapon ? 1 : 0;

    // aim point (high difficulty flanks around the opponent's weapon)
    let aim = target ? target.pos : [0, 0, 0];
    if (target && target.robot && target.robot.weapon && d > 0.55 && this.state === 'approach') {
      const tf = target.fwd, side = [-tf[2], 0, tf[0]];
      const dist = Math.hypot(aim[0] - t.x, aim[2] - t.z);
      const k = Math.min(0.25, dist * 0.3) * (d - 0.5) * 2;
      aim = [aim[0] + side[0] * k * this.flank - tf[0] * k * 0.5, 0, aim[2] + side[2] * k * this.flank - tf[2] * k * 0.5];
    }
    // aim noise, refreshed periodically (lower difficulty = sloppier)
    this.noiseT -= dt;
    if (this.noiseT <= 0) { this.noise = (Math.random() * 2 - 1) * (1 - d) * 0.6; this.noiseT = 0.4 + Math.random() * 0.6; }

    const dx = aim[0] - t.x, dz = aim[2] - t.z;
    const dist = Math.hypot(dx, dz);
    const dir = [dx / (dist || 1), 0, dz / (dist || 1)];
    const cy = fwd[2] * dir[0] - fwd[0] * dir[2];
    const err = Math.atan2(cy, fwd[0] * dir[0] + fwd[2] * dir[2]) + this.noise;
    const derr = (err - this.lastErr) / dt;
    this.lastErr = err;

    let fwdCmd = 0, turn = 0;
    this.timer -= dt;
    const speed = Math.hypot(v.x, v.z);

    if (this.state === 'retreat') {
      fwdCmd = -0.7 * maxT; turn = 0.3 * this.flank;
      if (this.timer <= 0) this.state = 'approach';
    } else if (this.state === 'unstick') {
      fwdCmd = -0.8; turn = 0.6 * this.flank;
      if (this.timer <= 0) this.state = 'approach';
    } else if (hasWeapon && wReady < 0.55 + 0.25 * (1 - d) && dist < 0.9) {
      // wait for the weapon: back away / circle
      fwdCmd = -0.4 * maxT; turn = 0.4 * this.flank;
    } else {
      turn = 1.6 * err + 0.08 * derr;
      const align = Math.max(0, Math.cos(err));
      fwdCmd = maxT * (Math.abs(err) < 1.1 ? align * align : 0);
      if (r.kind === 'wedge' && Math.abs(err) < 0.3) fwdCmd = maxT;
    }

    // wall avoidance: if heading into a nearby wall, steer toward centre
    const ahead = [t.x + fwd[0] * 0.35, t.z + fwd[2] * 0.35];
    if (Math.abs(ahead[0]) > half - 0.05 || Math.abs(ahead[1]) > half - 0.05) {
      if (!target || dist > 0.5) {
        const c = [-t.x, -t.z], cl = Math.hypot(c[0], c[1]) || 1;
        const cyw = fwd[2] * (c[0] / cl) - fwd[0] * (c[1] / cl);
        turn += Math.sign(cyw) * 0.6;
        fwdCmd *= 0.5;
      }
    }

    // stuck detection
    if (Math.abs(fwdCmd) > 0.4 && speed < 0.08) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - dt);
    if (this.stuckT > 1.1) { this.state = 'unstick'; this.timer = 0.5 + Math.random() * 0.4; this.stuckT = 0; this.flank *= -1; }

    turn = Math.max(-1, Math.min(1, turn)) * (0.55 + 0.45 * d);
    let l = fwdCmd - turn, rr = fwdCmd + turn;
    const m = Math.max(1, Math.abs(l), Math.abs(rr));
    l /= m; rr /= m;
    // reaction smoothing (driver latency)
    const tau = 0.22 - 0.18 * d;
    const a = Math.min(1, dt / tau);
    this.cmd.l += (l - this.cmd.l) * a;
    this.cmd.r += (rr - this.cmd.r) * a;
    r.control.left = this.cmd.l;
    r.control.right = this.cmd.r;
  }

  onHitGiven(energy) {
    if (energy > 150 && this.robot.weapon) { this.state = 'retreat'; this.timer = 0.35 + (1 - this.S.match.aiDifficulty) * 0.5; this.flank *= -1; }
  }

  topRpm() {
    const P = this.robot.P.weapon;
    return (P.kv * this.robot.battWeapon.p.cells * 3.9) / P.ratio;
  }

  pickTarget() {
    const r = this.robot;
    let best = null, bd = Infinity;
    const t = r.body.translation();
    for (const o of this.sim.robots) {
      if (o === r || o.team === r.team || o.disabled) continue;
      const u = o.body.translation();
      const d = Math.hypot(u.x - t.x, u.z - t.z);
      if (d < bd) { bd = d; best = o; }
    }
    if (!best) {
      // no enemies: go bully the blocks
      for (const bl of this.sim.blocks) {
        const u = bl.body.translation();
        const d = Math.hypot(u.x - t.x, u.z - t.z);
        if (d < bd) { bd = d; best = { block: bl }; }
      }
      if (!best) return null;
      const u = best.block.body.translation();
      return { pos: [u.x, u.y, u.z], fwd: [0, 0, 1] };
    }
    const u = best.body.translation(), q = best.body.rotation();
    const f = qrot(q, [0, 0, 1]);
    const fl = Math.hypot(f[0], f[2]) || 1;
    return { robot: best, pos: [u.x, u.y, u.z], fwd: [f[0] / fl, 0, f[2] / fl] };
  }
}
