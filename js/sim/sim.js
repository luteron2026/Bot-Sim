// Simulation world: Rapier world, arena, robots, target blocks and the fixed-rate step.
import { Robot, G, groups } from './robot.js';
import { buildCadSpec, buildWedgeSpec, buildDrumSpec } from './massprops.js';
import { FLOORS } from '../settings.js';

const FLOOR_GROUPS = groups(G.FLOOR, 0xffff);
const SCREW_GROUPS = groups(G.SCREW, G.SCREW); // ray-cast only (see G.SCREW)
const WALL_GROUPS = groups(G.WALL, 0xffff);
const BLOCK_GROUPS = groups(G.BODY, 0xffff);

// small deterministic RNG so layouts are repeatable
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export class Sim {
  /**
   * @param roster { opponents: ['clone'|'wedge'|'drum', ...], boxes: bool, wood: n, steel: n }
   *                Defaults to free drive: no opponents, boxes per the saved toggle.
   */
  constructor(R, S, asset, roster) {
    this.R = R; this.S = S; this.asset = asset;
    this.roster = roster || { opponents: [], boxes: S.match.blocks !== false, wood: S.match.woodBlocks, steel: S.match.steelBlocks };
    this.events = [];
    this.time = 0;
    this.bodyOwner = new Map();
    this.colliderOwner = new Map();
    this.robots = [];
    this.blocks = [];
    this.build();
  }

  get floorGrip() { return this.floor.grip * (1 - 0.35 * this.S.arena.dust); }

  build() {
    const R = this.R, S = this.S;
    this.world = new R.World({ x: 0, y: -S.physics.gravity, z: 0 });
    this.dt = 1 / Number(S.physics.rate);
    this.world.timestep = this.dt;
    this.world.numSolverIterations = S.physics.iterations;
    this.floor = FLOORS[S.arena.floor] || FLOORS.plywood;
    this.buildArena();

    const half = S.arena.size / 2;
    this.playerSpec = buildCadSpec(this.asset, S);
    const R0 = S.drive.wheelDia / 2;
    const common = { tires: S.tires };
    this.player = new Robot(this, this.playerSpec, {
      id: 0, team: 0, isPlayer: true, name: 'You', pos: [0, R0 + 0.008, -half + 0.42], yaw: 0,
      drive: S.drive, weapon: S.weapon, battery: S.battery, tint: null, ...common,
    });
    this.robots.push(this.player);

    // opponents
    const M = S.match;
    const opp = this.roster.opponents.slice();
    const tints = [0xd03030, 0x30a0d0, 0x40c040, 0xd0a020, 0xa040d0, 0xe06020, 0x20c0a0, 0xc0c0c0, 0x6060ff, 0xff60a0];
    opp.forEach((kind, i) => {
      const n = opp.length;
      const x = n === 1 ? 0 : -half * 0.6 + (1.2 * half * i) / (n - 1);
      const z = half - 0.42;
      let spec, drive, weapon, battery;
      if (kind === 'clone') { spec = this.playerSpec; drive = S.drive; weapon = S.weapon; battery = S.battery; }
      else if (kind === 'wedge') { spec = buildWedgeSpec(S); drive = spec.drive; weapon = null; battery = spec.battery; }
      else { spec = buildDrumSpec(S); drive = spec.drive; weapon = spec.weaponParams; battery = spec.battery; }
      const r0 = spec.wheels[0].radius;
      const rb = new Robot(this, spec, {
        id: i + 1, team: 1, name: `${spec.kind === 'cad' ? 'Clone' : spec.name} ${i + 1}`,
        pos: [x, r0 + 0.01, z], yaw: Math.PI, drive, weapon, battery, tint: tints[i % tints.length], ...common,
      });
      rb.kind = kind;
      this.robots.push(rb);
    });

    // target blocks
    const rand = rng(1234);
    const IN = 0.0254;
    const blocks = [];
    const showBlocks = this.roster.boxes;
    for (let i = 0; i < (showBlocks ? this.roster.wood : 0); i++) blocks.push({ kind: 'wood', size: [6 * IN, 3.5 * IN, 6 * IN], density: 500, friction: 0.45, restitution: 0.15, color: 0xc8a060 });
    for (let i = 0; i < (showBlocks ? this.roster.steel : 0); i++) blocks.push({ kind: 'steel', size: [4 * IN, 1.5 * IN, 4 * IN], density: 7850, friction: 0.35, restitution: 0.3, color: 0x7a8088 });
    const placed = [];
    for (const bl of blocks) {
      let x = 0, z = 0;
      for (let tries = 0; tries < 50; tries++) {
        x = (rand() * 2 - 1) * (half - 0.35);
        z = (rand() * 2 - 1) * (half - 0.8);
        if (placed.every((p) => Math.hypot(p[0] - x, p[1] - z) > 0.3) && Math.abs(z) < half - 0.75) break;
      }
      placed.push([x, z]);
      const body = this.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, bl.size[1] / 2 + 0.003, z).setRotation((() => { const a = rand() * Math.PI; return { x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }; })()).setCcdEnabled(false));
      const col = this.world.createCollider(R.ColliderDesc.cuboid(bl.size[0] / 2, bl.size[1] / 2, bl.size[2] / 2).setDensity(bl.density)
        .setFriction(bl.friction).setFrictionCombineRule(R.CoefficientCombineRule.Min)
        .setRestitution(bl.restitution).setRestitutionCombineRule(R.CoefficientCombineRule.Min)
        .setCollisionGroups(BLOCK_GROUPS).setSolverGroups(BLOCK_GROUPS), body);
      const obj = { kind: 'block', type: bl.kind, body, size: bl.size, color: bl.color, collider: col };
      this.bodyOwner.set(body.handle, obj);
      this.blocks.push(obj);
    }
  }

  buildArena() {
    const R = this.R, S = this.S, A = S.arena, w = this.world;
    const half = A.size / 2, Hh = A.wallHeight;
    const fix = w.createRigidBody(R.RigidBodyDesc.fixed());
    this.fixedBody = fix;
    const floorCol = (d) => w.createCollider(d.setFriction(1).setFrictionCombineRule(R.CoefficientCombineRule.Multiply)
      .setRestitution(this.floor.restitution).setCollisionGroups(FLOOR_GROUPS).setSolverGroups(FLOOR_GROUPS), fix);
    const lip = A.seams ? A.seamLip : 0;
    const ext = half + 0.3;
    // two 4x8 sheets (seam along the Z axis at x = 0); the east sheet sits `lip` higher
    // One continuous base slab (no internal edges for hulls to snag on)...
    floorCol(R.ColliderDesc.cuboid(ext, 0.05, ext).setTranslation(0, -0.05, 0));
    // ...and the east sheet sitting `lip` proud, its seam edge a gentle chamfer (real sheet edges are
    // eased; a razor-sharp 1 mm step makes the contact solver kick sliding robots into the air).
    if (lip > 0) {
      // ramp face starts 4 mm below the surface 2 cm west of the seam and reaches full height
      // 6 cm east of it (~3.6°), so it meets the slab as a shallow crease, never a corner
      const pts = [];
      for (const z of [-ext, ext]) pts.push(-0.02, -0.004, z, 0.06, lip, z, ext, lip, z, ext, -0.004, z);
      floorCol(R.ColliderDesc.convexHull(Float32Array.from(pts)));
    }
    const screws = [];
    if (A.screws) {
      const sp = A.screwSpacing, h = A.screwHeight, rr = 0.0055;
      const add = (x, z) => {
        const top = x > 0 ? lip : 0;
        screws.push([x, top, z]);
        w.createCollider(R.ColliderDesc.roundCylinder(Math.max(1e-4, h / 2 - h * 0.35), rr - h * 0.7, h * 0.7).setTranslation(x, top + h / 2, z).setFriction(0.5)
          .setFrictionCombineRule(R.CoefficientCombineRule.Multiply).setRestitution(0.2).setCollisionGroups(SCREW_GROUPS).setSolverGroups(SCREW_GROUPS), fix);
      };
      const n = Math.floor((2 * half - 0.12) / sp);
      const start = -((n * sp) / 2);
      for (let i = 0; i <= n; i++) {
        const s = start + i * sp;
        if (A.seams) { add(-0.035, s); add(0.035, s); }
        add(s, -half + 0.045); add(s, half - 0.045);
        if (Math.abs(s) < half - 0.1) { add(-half + 0.045, s); add(half - 0.045, s); }
      }
    }
    const wallCol = (d, rest = A.wallRestitution, fric = A.wallFriction) => w.createCollider(d.setFriction(fric).setFrictionCombineRule(R.CoefficientCombineRule.Min)
      .setRestitution(rest).setRestitutionCombineRule(R.CoefficientCombineRule.Min).setCollisionGroups(WALL_GROUPS).setSolverGroups(WALL_GROUPS), fix);
    const th = 0.05;
    wallCol(R.ColliderDesc.cuboid(half + th, Hh / 2, th / 2).setTranslation(0, Hh / 2, half + th / 2));
    wallCol(R.ColliderDesc.cuboid(half + th, Hh / 2, th / 2).setTranslation(0, Hh / 2, -half - th / 2));
    wallCol(R.ColliderDesc.cuboid(th / 2, Hh / 2, half + th).setTranslation(half + th / 2, Hh / 2, 0));
    wallCol(R.ColliderDesc.cuboid(th / 2, Hh / 2, half + th).setTranslation(-half - th / 2, Hh / 2, 0));
    if (A.rail) {
      const rh = A.railHeight, rt = 0.006;
      wallCol(R.ColliderDesc.cuboid(half, rh / 2, rt / 2).setTranslation(0, rh / 2, half - rt / 2), 0.45, 0.25);
      wallCol(R.ColliderDesc.cuboid(half, rh / 2, rt / 2).setTranslation(0, rh / 2, -half + rt / 2), 0.45, 0.25);
      wallCol(R.ColliderDesc.cuboid(rt / 2, rh / 2, half).setTranslation(half - rt / 2, rh / 2, 0), 0.45, 0.25);
      wallCol(R.ColliderDesc.cuboid(rt / 2, rh / 2, half).setTranslation(-half + rt / 2, rh / 2, 0), 0.45, 0.25);
    }
    if (A.roof) wallCol(R.ColliderDesc.cuboid(half + th, th / 2, half + th).setTranslation(0, Hh + th / 2, 0));
    this.arena = { half, height: Hh, lip, screws, rail: A.rail ? A.railHeight : 0, roof: A.roof, seams: A.seams };
  }

  step() {
    const dt = this.dt;
    for (const r of this.robots) r.weaponHits(dt, this.time);
    for (const r of this.robots) r.dynamics(dt);
    this.world.step();
    this.time += dt;
  }

  onWeaponHit(ev) {
    const M = this.S.match;
    ev.time = this.time;
    this.events.push(ev);
    if (ev.target && ev.target.receiveHit && ev.target !== ev.attacker) {
      ev.target.receiveHit(ev.energy, ev.pos, M.damage, M.jPerHp);
      ev.target.stats.hitsTaken++;
    }
    if (ev.target && ev.target !== ev.attacker) ev.attacker.stats.energyDealt += ev.energy;
    if (ev.energy > 5) {
      ev.attacker.stats.hitsGiven++;
      ev.attacker.stats.bestHit = Math.max(ev.attacker.stats.bestHit, ev.energy);
      ev.attacker.selfHit(ev.energy, M.damage);
    }
  }

  // keep everything inside the box even after absurd launches
  sanitize() {
    const half = this.arena.half;
    for (const r of this.robots) {
      const t = r.body.translation();
      if (t.y < -0.5 || Math.abs(t.x) > half + 0.5 || Math.abs(t.z) > half + 0.5 || !Number.isFinite(t.x)) r.reset();
    }
  }

  destroy() {
    try { this.world.free(); } catch (e) { /* ignore */ }
  }
}
