// Builds rigid-body specs (mass, CG, inertia tensor, colliders, wheels, rotors)
// for the player's CAD robot and for the procedurally generated AI robots.
import { eigSym3, qFromBasis } from './vec.js';
import { BAR_DENSITY } from '../settings.js';

const IN = 0.0254;

// inertia tensor helpers (row-major 3x3)
const zero3 = () => [0, 0, 0, 0, 0, 0, 0, 0, 0];
function addParallel(T, m, Ic, c, ref) {
  // T += Ic + m * (|d|^2 I - d d^T), d = c - ref
  const d = [c[0] - ref[0], c[1] - ref[1], c[2] - ref[2]];
  const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) T[r * 3 + k] += Ic[r * 3 + k] + m * ((r === k ? dd : 0) - d[r] * d[k]);
}
const tensorFromJ = ([xx, yy, zz, xy, xz, yz], s) => [xx * s, xy * s, xz * s, xy * s, yy * s, yz * s, xz * s, yz * s, zz * s];

// Turn a full inertia tensor into Rapier's principal-inertia + frame description
export function principal(T) {
  const { values, vectors } = eigSym3(T);
  return { principal: values.map((v) => Math.max(v, 1e-7)), frame: qFromBasis(vectors[0], vectors[1], vectors[2]) };
}

/**
 * Player robot from the converted CAD assets.
 * @param {object} asset robot.json contents
 * @param {object} S     full settings object
 */
export function buildCadSpec(asset, S) {
  const r = S.robot, mt = asset.massTable;
  const barDensity = r.barMaterial === 'custom' ? r.barDensity : BAR_DENSITY[r.barMaterial];
  const packs = S.battery.packs;
  // mass source for every CAD category
  const SRC = {
    aluminum: { rho: r.dAluminum, structure: true },
    fasteners: { rho: r.dFasteners, structure: true },
    tpu: { rho: r.dTpu, structure: true },
    uhmw: { rho: r.dUhmw, structure: true },
    bumper: { rho: 1150, structure: true },
    wmMount: { rho: r.dAluminum, structure: true },
    driveL: { fixed: r.mDrive / 1000 }, driveR: { fixed: r.mDrive / 1000 },
    hubL: { rho: 2700, rotor: 'wheelL' }, hubR: { rho: 2700, rotor: 'wheelR' },
    wheelL: { rho: r.dRubber, rotor: 'wheelL' }, wheelR: { rho: r.dRubber, rotor: 'wheelR' },
    weaponBar: { rho: barDensity, rotor: 'weapon' },
    weaponPulley: { rho: r.dPulley, rotor: 'weapon' },
    weaponHardware: { rho: r.dFasteners, rotor: 'weapon' },
    battery: { fixed: (r.mBattery / 1000) * packs },
    wmStator: { fixed: r.mWmStator / 1000 },
    wmRotor: { fixed: r.mWmRotor / 1000, rotor: 'wmRotor' },
    escDrive: { fixed: (2 * r.mEscDrive) / 1000 },
    escWeapon: { fixed: r.mEscWeapon / 1000 },
    connectors: { fixed: r.mMisc / 1000 },
  };
  const parts = [];
  let structMass = 0, otherMass = 0;
  for (const [k, e] of Object.entries(mt)) {
    const src = SRC[k] || { rho: 2000, structure: true };
    const m = src.fixed !== undefined ? src.fixed : src.rho * e.V;
    parts.push({ key: k, m, c: e.c, J: e.J, V: e.V, src });
    if (src.structure) structMass += m; else otherMass += m;
  }
  const cadMass = structMass + otherMass;
  let ballast = 0, structScale = 1;
  if (r.massMatch === 'scale') {
    structScale = Math.max(0.05, (r.massTarget - otherMass) / structMass);
  } else if (r.massMatch === 'ballast') {
    ballast = r.massTarget - cadMass;
    if (ballast < 0) { structScale = Math.max(0.05, (r.massTarget - otherMass) / structMass); ballast = 0; }
  }
  for (const p of parts) if (p.src.structure) p.m *= structScale;

  // totals
  let M = 0; const C = [0, 0, 0];
  for (const p of parts) { M += p.m; for (let k = 0; k < 3; k++) C[k] += p.m * p.c[k]; }
  for (let k = 0; k < 3; k++) C[k] /= M;
  if (ballast > 0) { M += ballast; } // ballast placed exactly at the CG: CG unchanged
  const T = zero3();
  for (const p of parts) addParallel(T, p.m, tensorFromJ(p.J, p.m / p.V), p.c, C);

  // rotors: compute axial inertia about their own spin axes, remove from chassis tensor
  const rotors = {};
  const wpn = asset.weapon, wm = asset.weaponMotor;
  const axisInfo = {
    weapon: { axis: 1, center: wpn.center },
    wmRotor: { axis: 1, center: wm ? wm.center : wpn.center },
    wheelL: { axis: 0, center: asset.wheels.find((w) => w.side === 'L').center },
    wheelR: { axis: 0, center: asset.wheels.find((w) => w.side === 'R').center },
  };
  for (const p of parts) {
    if (!p.src.rotor) continue;
    const ai = axisInfo[p.src.rotor];
    const Ic = tensorFromJ(p.J, p.m / p.V);
    const a = ai.axis; const o1 = (a + 1) % 3, o2 = (a + 2) % 3;
    const dperp2 = (p.c[o1] - ai.center[o1]) ** 2 + (p.c[o2] - ai.center[o2]) ** 2;
    const Iax = Ic[a * 3 + a] + p.m * dperp2;
    const R = (rotors[p.src.rotor] ||= { I: 0, m: 0, axis: a, center: ai.center });
    R.I += Iax; R.m += p.m;
  }
  if (S.weapon.moiOverride > 0) rotors.weapon.I = S.weapon.moiOverride;
  // Remove the spin-axis inertia of each rotor from the chassis tensor (rotors spin freely on bearings)
  for (const R of Object.values(rotors)) T[R.axis * 3 + R.axis] -= R.I;
  const pr = principal(T);

  // ---------------------------------------------------------------- colliders
  const H = asset.hulls;
  const colliders = [];
  colliders.push({ shape: 'hull', points: Float32Array.from(H.body), role: 'chassis', friction: S.physics.chassisFriction, restitution: 0.15 });
  colliders.push({ shape: 'hull', points: Float32Array.from(H.bumper), role: 'chassis', friction: S.physics.chassisFriction * 0.8, restitution: 0.15 });
  colliders.push({ shape: 'hull', points: Float32Array.from(H.postA), role: 'chassis', friction: 0.35, restitution: 0.15 });
  const bodyTop = Math.max(...H.body.filter((_, i) => i % 3 === 1));
  if (r.qrRingCollides) colliders.push({ shape: 'hull', points: Float32Array.from(H.postB), role: 'chassis', friction: 0.35, restitution: 0.15 });
  else {
    // keep the pin body but trim the ring to the top plate height
    const pts = [];
    for (let i = 0; i < H.postB.length; i += 3) pts.push(H.postB[i], Math.min(H.postB[i + 1], bodyTop), H.postB[i + 2]);
    colliders.push({ shape: 'hull', points: Float32Array.from(pts), role: 'chassis', friction: 0.35, restitution: 0.15 });
  }

  const wheelR0 = S.drive.wheelDia / 2;
  // highest point of anything that can touch the floor when inverted (plates, bolt heads, pin)
  let topContact = -Infinity;
  for (const c of colliders) if (c.shape === 'hull') for (let i = 1; i < c.points.length; i += 3) topContact = Math.max(topContact, c.points[i]);
  let topClip = Infinity;
  if (r.invertedDrive === 'none') topClip = topContact - 0.003;
  // 'poor': the wheels only kiss the floor when upside-down -> most weight rides on the chassis
  const invK = r.invertedDrive === 'poor' ? r.poorInvertGrip : 1;
  const wheels = asset.wheels.map((w) => ({
    side: w.side, center: w.center, radius: wheelR0, width: w.width,
    inertia: rotors['wheel' + w.side].I, topClip, invK,
  }));
  for (const w of wheels) colliders.push({ shape: 'cylinder', axis: 0, center: w.center, radius: w.radius - 0.004, halfHeight: w.width / 2, role: 'wheel', friction: 0.8, restitution: 0.3 });
  colliders.push({ shape: 'cylinder', axis: 1, center: wpn.center, radius: wpn.radius, halfHeight: wpn.barThickness / 2, role: 'weapon', friction: 0, restitution: 0.1 });

  return {
    name: 'Your bot', kind: 'cad',
    mass: M, com: C, principal: pr.principal, frame: pr.frame, tensor: T,
    cadMass, structScale, ballast,
    parts: parts.map((p) => ({ key: p.key, m: p.m })),
    colliders, wheels,
    rotorAxisInfo: axisInfo,
    weapon: {
      kind: 'horizontal', axis: [0, 1, 0], ref: [0, 0, 1], center: wpn.center, radius: wpn.radius, halfThickness: wpn.barThickness / 2,
      I: rotors.weapon.I, barMass: parts.filter((p) => p.key === 'weaponBar').reduce((a, p) => a + p.m, 0),
      Imotor: rotors.wmRotor ? rotors.wmRotor.I : 0,
    },
    bounds: asset.chassisBounds, bodyTop,
  };
}

// Generic box-like robot builder used for AI opponents.
function boxInertia(m, sx, sy, sz) {
  return [(m * (sy * sy + sz * sz)) / 12, 0, 0, 0, (m * (sx * sx + sz * sz)) / 12, 0, 0, 0, (m * (sx * sx + sy * sy)) / 12];
}

export function buildWedgeSpec(S) {
  const m = 12 * 0.45359237; // 12 lb
  const L = 0.30, W = 0.27, Hh = 0.075, R = 1.5 * IN;
  const yb = -R + 0.004; // chassis bottom 4 mm above floor (axle at y=0)
  const yt = yb + Hh;
  // side profile (z, y) -> wedge nose at +Z
  const prof = [[-L / 2, yb], [-L / 2, yt], [L / 2 - 0.11, yt], [L / 2, -R + 0.0012], [L / 2 - 0.01, yb]];
  const pts = [];
  for (const x of [-W / 2, W / 2]) for (const [z, y] of prof) pts.push(x, y, z);
  const C = [0, yb + Hh * 0.4, -0.01];
  const T = boxInertia(m, W, Hh, L);
  const pr = principal(T);
  const wheels = ['L', 'R'].map((s) => ({ side: s, center: [s === 'L' ? W / 2 - 0.03 : -W / 2 + 0.03, 0, -0.02], radius: R, width: 0.025, inertia: 4e-5, topClip: Infinity }));
  return {
    name: 'Wedge', kind: 'wedge', mass: m, com: C, principal: pr.principal, frame: pr.frame, tensor: T,
    colliders: [{ shape: 'hull', points: Float32Array.from(pts), role: 'chassis', friction: 0.25, restitution: 0.1 }],
    wheels, weapon: null, profile: prof, width: W, height: Hh, yb,
    drive: { kv: 1100, R: 0.07, I0: 0.8, rotorInertia: 4e-6, ratio: 14, gearEff: 0.88, escLimit: 60, neutral: 'brake', dragBrake: 1, complementary: true, ramp: 0, maxThrottle: 1, thermal: false },
    battery: { wiring: 'parallel', cells: 6, packs: 1, capacity: 1300, irCell: 6, wiringR: 4, startCellV: 4.2, polarization: true, polR: 3, polTau: 12, lvc: false, lvcCellV: 3 },
  };
}

export function buildDrumSpec(S) {
  const m = 12 * 0.45359237;
  const L = 0.27, W = 0.25, Hh = 0.085, R = 1.5 * IN;
  const yb = -R + 0.005, yt = yb + Hh;
  const drumR = 0.045, drumL = 0.16, drumZ = L / 2 + 0.03, drumY = yb + 0.045;
  const pts = [];
  for (const x of [-W / 2, W / 2]) for (const y of [yb, yt]) for (const z of [-L / 2, L / 2]) pts.push(x, y, z);
  // drum forks (one hull per side so the drum itself stays exposed)
  const fork = (x0, x1) => { const p = []; for (const x of [x0, x1]) for (const y of [yb, yb + 0.07]) for (const z of [L / 2 - 0.01, drumZ + 0.012]) p.push(x, y, z); return Float32Array.from(p); };
  const forkL = fork(drumL / 2 + 0.003, drumL / 2 + 0.02), forkR = fork(-drumL / 2 - 0.02, -drumL / 2 - 0.003);
  const drumMass = 1.5;
  const Idrum = 0.75 * drumMass * drumR * drumR;
  const C = [0, yb + Hh * 0.42, 0.03];
  const T = boxInertia(m - drumMass, W, Hh, L);
  // add drum (non-axial part) via parallel axis
  T[4] += drumMass * ((drumZ - C[2]) ** 2) + drumMass * (3 * drumR * drumR + drumL * drumL) / 12;
  T[8] += drumMass * ((drumZ - C[2]) ** 2 + (drumY - C[1]) ** 2) + drumMass * (3 * drumR * drumR + drumL * drumL) / 12;
  const pr = principal(T);
  const wheels = ['L', 'R'].map((s) => ({ side: s, center: [s === 'L' ? W / 2 - 0.03 : -W / 2 + 0.03, 0, -0.05], radius: R, width: 0.025, inertia: 4e-5, topClip: Infinity }));
  return {
    name: 'Drum', kind: 'drum', mass: m, com: C, principal: pr.principal, frame: pr.frame, tensor: T,
    colliders: [
      { shape: 'hull', points: Float32Array.from(pts), role: 'chassis', friction: 0.3, restitution: 0.1 },
      { shape: 'hull', points: forkL, role: 'chassis', friction: 0.3, restitution: 0.1 },
      { shape: 'hull', points: forkR, role: 'chassis', friction: 0.3, restitution: 0.1 },
      { shape: 'cylinder', axis: 0, center: [0, drumY, drumZ], radius: drumR, halfHeight: drumL / 2, role: 'weapon', friction: 0, restitution: 0.1 },
    ],
    wheels, size: [W, Hh, L], yb, drumR, drumL, drumZ, drumY,
    weapon: { kind: 'drum', axis: [1, 0, 0], ref: [0, 0, 1], center: [0, drumY, drumZ], radius: drumR, halfThickness: drumL / 2, I: Idrum, barMass: drumMass, Imotor: 2e-5 },
    weaponParams: { enabled: true, kv: 1000, R: 0.04, I0: 1.5, ratio: 1.6, beltEff: 0.95, escLimit: 100, ramp: 0.3, release: 'coast', brakeStrength: 0.3, complementary: false, dir: 'ccw', aeroW: 60, bearingFric: 0.01, teeth: 2, restitution: 0.3, fullBite: 0.005, impactAngle: 20, dirSign: -1 },
    drive: { kv: 1100, R: 0.07, I0: 0.8, rotorInertia: 4e-6, ratio: 16, gearEff: 0.88, escLimit: 60, neutral: 'brake', dragBrake: 1, complementary: true, ramp: 0, maxThrottle: 1, thermal: false },
    battery: { wiring: 'parallel', cells: 6, packs: 1, capacity: 1800, irCell: 5, wiringR: 4, startCellV: 4.2, polarization: true, polR: 3, polTau: 12, lvc: false, lvcCellV: 3 },
  };
}
