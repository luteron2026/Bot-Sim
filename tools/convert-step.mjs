// Bot-Sim STEP converter
// ---------------------------------------------------------------------------
// Converts the SolidWorks STEP assembly of the robot into:
//   assets/robot.json  - geometry metadata (frame, wheels, weapon, hulls, mass tables, mesh table)
//   assets/robot.bin   - binary render meshes (float32 positions, int8 normals, uint32 indices)
//
// Usage:
//   cd tools && npm install
//   node convert-step.mjs "path/to/Horizontal Spinner Bot Full V3.STEP"
//
// Coordinate frame written to the assets ("body frame", metres):
//   origin = midpoint between the two wheel centres (axle line)
//   +Y = up (top plate), +Z = forward (weapon end), +X = robot's LEFT side
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import occtimportjs from 'occt-import-js';
import { MeshoptSimplifier } from 'meshoptimizer';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '..', 'assets');
const stepPath = process.argv[2];
if (!stepPath) {
  console.error('usage: node convert-step.mjs <file.STEP>');
  process.exit(1);
}

const IN = 0.0254;
const occt = await occtimportjs();
await MeshoptSimplifier.ready;

console.log('Reading + tessellating STEP (this takes ~30-60 s)...');
const res = occt.ReadStepFile(new Uint8Array(fs.readFileSync(stepPath)), {
  linearUnit: 'meter',
  linearDeflectionType: 'bounding_box_ratio',
  linearDeflection: 0.0015,
  angularDeflection: 0.35,
});
if (!res.success) throw new Error('STEP import failed');

// --------------------------------------------------------------------------
// 1. Flatten assembly tree -> list of {mesh, top (top-level node name)}
// --------------------------------------------------------------------------
const items = [];
function walk(node, top) {
  for (const mi of node.meshes || []) items.push({ mi, mesh: res.meshes[mi], top: top || node.name, name: res.meshes[mi].name || '' });
  for (const c of node.children || []) walk(c, top || (node.name && node !== res.root && node.name !== 'Horizontal Spinner Bot Full V3' ? node.name : null) || c.name);
}
// root -> "Horizontal Spinner Bot Full V3" -> top-level components
for (const c of res.root.children) for (const cc of c.children || []) walk(cc, cc.name);

// --------------------------------------------------------------------------
// 2. Geometry helpers
// --------------------------------------------------------------------------
function bbox(pos) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); }
  return { mn, mx };
}
// Volume, first moment and second moments (about origin) of a closed triangle mesh
function integrals(pos, idx) {
  let V = 0; const S = [0, 0, 0]; const P = [0, 0, 0, 0, 0, 0]; // xx yy zz xy xz yz
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const A = [pos[a], pos[a + 1], pos[a + 2]], B = [pos[b], pos[b + 1], pos[b + 2]], C = [pos[c], pos[c + 1], pos[c + 2]];
    const det = A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0]);
    V += det / 6;
    for (let k = 0; k < 3; k++) S[k] += det / 24 * (A[k] + B[k] + C[k]);
    const s2 = (k, l) => (2 * (A[k] * A[l] + B[k] * B[l] + C[k] * C[l]) + A[k] * B[l] + A[l] * B[k] + A[k] * C[l] + A[l] * C[k] + B[k] * C[l] + B[l] * C[k]) * det / 120;
    P[0] += s2(0, 0); P[1] += s2(1, 1); P[2] += s2(2, 2); P[3] += s2(0, 1); P[4] += s2(0, 2); P[5] += s2(1, 2);
  }
  if (V < 0) { V = -V; for (let k = 0; k < 3; k++) S[k] = -S[k]; for (let k = 0; k < 6; k++) P[k] = -P[k]; }
  return { V, S, P };
}

// --------------------------------------------------------------------------
// 3. Classify every part
// --------------------------------------------------------------------------
function centroidOf(it) { const b = bbox(it.mesh.attributes.position.array); return b.mn.map((v, k) => (v + b.mx[k]) / 2); }
const wheelItems = items.filter((it) => it.top.startsWith('T81P'));
const wheelCenters = [...new Set(wheelItems.map((it) => it.top + '|' + centroidOf(it)[0].toFixed(4)))];
const wc = wheelItems.map(centroidOf);
const xs = wc.map((c) => c[0]);
const wheelXmin = Math.min(...xs), wheelXmax = Math.max(...xs);
const wy = wc[0][1], wz = wc[0][2];
const ORIGIN = [(wheelXmin + wheelXmax) / 2, wy, wz];
console.log('wheel centres (in):', wheelXmin / IN, wheelXmax / IN, 'y', wy / IN, 'z', wz / IN, wheelCenters.length);

function side(it) { return centroidOf(it)[0] > ORIGIN[0] ? 'L' : 'R'; }

const ROTOR_NAMES = /Fluxring|Magnet|Endbell|4520-Shaft|Motor Bell Pulley|Collar-8mm|C-Clip|Shaft Spacer/;
const HIDDEN = /Stator-Plate|Magnet|_SOLID_|Stator-Pin|Shaft Spacer|C-Clip|x16x5-BRG|x19x6-BRG/;

// Parts removed from the model entirely (no mesh, no mass, no collision).
// 98320A150 = ring-grip quick-release pin (removed at the owner's request).
const EXCLUDE = /^98320A150/;

function classify(it) {
  const t = it.top, n = it.name;
  if (EXCLUDE.test(t) || EXCLUDE.test(n)) return { skip: true };
  if (t.startsWith('T81P')) return { cat: 'wheel' + side(it), group: 'wheel' + side(it), hull: null };
  if (t.startsWith('Drive Assembly')) {
    if (/T81H/.test(n)) return { cat: 'hub' + side(it), group: 'wheel' + side(it), hull: null };
    return { cat: 'drive' + side(it), group: 'body', hull: null };
  }
  if (t.startsWith('Chassis')) {
    if (/Aluminum|Standoff/.test(n)) return { cat: 'aluminum', group: 'body', hull: 'body' };
    return { cat: 'fasteners', group: 'body', hull: 'body' };
  }
  if (t.startsWith('tpu')) return { cat: 'tpu', group: 'body', hull: 'body' };
  if (t.startsWith('UMHW')) return { cat: 'uhmw', group: 'body', hull: 'body' };
  if (t.startsWith('91259A804')) return { cat: 'fasteners', group: 'body', hull: 'postA' }; // weapon shoulder bolt head (top)
  if (t.startsWith('97135A250')) return { cat: 'fasteners', group: 'body', hull: 'bumper' };
  if (t.startsWith('Nut Bumper')) return { cat: 'bumper', group: 'body', hull: 'bumper' };
  if (t.startsWith('Weapon Assembly')) {
    if (/Horizontal Spinner/.test(n)) return { cat: 'weaponBar', group: 'weapon', hull: null };
    if (/^pulley/.test(n)) return { cat: 'weaponPulley', group: 'weapon', hull: null };
    return { cat: 'weaponHardware', group: 'weapon', hull: null };
  }
  if (t.startsWith('Dogcom')) return { cat: 'battery', group: 'body', hull: 'body' };
  if (t.startsWith('Motor Assembly')) {
    if (ROTOR_NAMES.test(n)) return { cat: 'wmRotor', group: 'wmRotor', hull: null };
    if (/Mount/.test(n)) return { cat: 'wmMount', group: 'body', hull: null };
    return { cat: 'wmStator', group: 'body', hull: null };
  }
  if (t.startsWith('Vortex')) return { cat: 'escDrive', group: 'body', hull: null };
  if (t.startsWith('Sequre')) return { cat: 'escWeapon', group: 'body', hull: null };
  if (t.startsWith('XT90')) return { cat: 'connectors', group: 'body', hull: null };
  if (t.startsWith('90236A145')) return { cat: 'fasteners', group: 'body', hull: 'body' };
  console.warn('unclassified part', t, n);
  return { cat: 'misc', group: 'body', hull: null };
}

// --------------------------------------------------------------------------
// 4. Transform to body frame, gather integrals, hulls, special axes
// --------------------------------------------------------------------------
const cats = {};
const hulls = {};
const groupPartsByKey = {};
let weaponPulleyS = [0, 0, 0], weaponPulleyV = 0;
let wmShaft = null;
let weaponRmax = 0, weaponYmin = Infinity, weaponYmax = -Infinity;
let barYmin = Infinity, barYmax = -Infinity;
const wheelInfo = { L: null, R: null };

for (const it of items) {
  const cls = classify(it);
  it.cls = cls;
  if (cls.skip) continue;
  const src = it.mesh.attributes.position.array;
  const pos = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) { pos[i] = src[i] - ORIGIN[0]; pos[i + 1] = src[i + 1] - ORIGIN[1]; pos[i + 2] = src[i + 2] - ORIGIN[2]; }
  it.pos = pos;
  it.idx = it.mesh.index.array;
  const I = integrals(pos, it.idx);
  it.I = I;
  const c = (cats[cls.cat] ||= { V: 0, S: [0, 0, 0], P: [0, 0, 0, 0, 0, 0], parts: 0 });
  c.V += I.V; c.parts++;
  for (let k = 0; k < 3; k++) c.S[k] += I.S[k];
  for (let k = 0; k < 6; k++) c.P[k] += I.P[k];
  if (cls.cat === 'weaponPulley') { weaponPulleyV += I.V; for (let k = 0; k < 3; k++) weaponPulleyS[k] += I.S[k]; }
  if (/4520-Shaft/.test(it.name)) { const b = bbox(pos); wmShaft = { x: (b.mn[0] + b.mx[0]) / 2, z: (b.mn[2] + b.mx[2]) / 2 }; }
  if (cls.hull) {
    const h = (hulls[cls.hull] ||= new Map());
    const q = 0.002; // 2 mm grid de-dup
    for (let i = 0; i < pos.length; i += 3) {
      const key = Math.round(pos[i] / q) + ',' + Math.round(pos[i + 1] / q) + ',' + Math.round(pos[i + 2] / q);
      if (!h.has(key)) h.set(key, [pos[i], pos[i + 1], pos[i + 2]]);
    }
  }
  if (cls.cat.startsWith('wheel')) {
    const b = bbox(pos); const s = cls.cat.slice(-1);
    const w = wheelInfo[s] ||= { mn: [Infinity, Infinity, Infinity], mx: [-Infinity, -Infinity, -Infinity] };
    for (let k = 0; k < 3; k++) { w.mn[k] = Math.min(w.mn[k], b.mn[k]); w.mx[k] = Math.max(w.mx[k], b.mx[k]); }
  }
}
const weaponAxis = weaponPulleyS.map((s) => s / weaponPulleyV);
for (const it of items) {
  if (it.cls.skip || it.cls.group !== 'weapon') continue;
  const p = it.pos;
  for (let i = 0; i < p.length; i += 3) {
    const r = Math.hypot(p[i] - weaponAxis[0], p[i + 2] - weaponAxis[2]);
    if (it.cls.cat === 'weaponBar') { weaponRmax = Math.max(weaponRmax, r); barYmin = Math.min(barYmin, p[i + 1]); barYmax = Math.max(barYmax, p[i + 1]); }
    weaponYmin = Math.min(weaponYmin, p[i + 1]); weaponYmax = Math.max(weaponYmax, p[i + 1]);
  }
}
console.log('weapon axis (body, in):', weaponAxis.map((v) => (v / IN).toFixed(3)), 'Rmax in', (weaponRmax / IN).toFixed(3), 'bar y', barYmin / IN, barYmax / IN);
console.log('weapon motor axis (in):', wmShaft && [wmShaft.x / IN, wmShaft.z / IN]);

// Convert category integrals into {V, c, J} with J = inertia tensor per unit density about the centroid
const massTable = {};
for (const [k, c] of Object.entries(cats)) {
  const cm = c.S.map((s) => s / c.V);
  // inertia about origin per unit density: Ixx = ∫(y²+z²) ...
  const [xx, yy, zz, xy, xz, yz] = c.P;
  let Ixx = yy + zz, Iyy = xx + zz, Izz = xx + yy, Ixy = -xy, Ixz = -xz, Iyz = -yz;
  // shift to centroid (per unit density, mass == V)
  const [x, y, z] = cm, V = c.V;
  Ixx -= V * (y * y + z * z); Iyy -= V * (x * x + z * z); Izz -= V * (x * x + y * y);
  Ixy -= -V * x * y; Ixz -= -V * x * z; Iyz -= -V * y * z;
  massTable[k] = { V, c: cm, J: [Ixx, Iyy, Izz, Ixy, Ixz, Iyz], parts: c.parts };
  console.log(k.padEnd(16), 'V cm3', (V * 1e6).toFixed(1).padStart(8), 'c(in)', cm.map((v) => (v / IN).toFixed(2)).join(','));
}

// --------------------------------------------------------------------------
// 5. Render meshes: simplify, crease normals, merge per (group, colour)
// --------------------------------------------------------------------------
const DEFAULT_COLORS = {
  wheelL: [0.95, 0.45, 0.08], wheelR: [0.95, 0.45, 0.08], hubL: [0.75, 0.76, 0.78], hubR: [0.75, 0.76, 0.78],
  tpu: [0.12, 0.12, 0.13], uhmw: [0.93, 0.93, 0.9], battery: [0.15, 0.2, 0.55], weaponBar: [0.55, 0.57, 0.6],
  escDrive: [0.2, 0.2, 0.22], escWeapon: [0.6, 0.1, 0.1], connectors: [0.85, 0.75, 0.1], bumper: [0.2, 0.2, 0.2],
};
function colorFor(it) {
  if (it.cls.cat.startsWith('wheel')) return DEFAULT_COLORS.wheelL;
  if (DEFAULT_COLORS[it.cls.cat] && (!it.mesh.color || ['tpu', 'uhmw', 'battery', 'weaponBar'].includes(it.cls.cat))) return DEFAULT_COLORS[it.cls.cat];
  return it.mesh.color || [0.7, 0.7, 0.72];
}
const GROUP_ORIGIN = {
  body: [0, 0, 0],
  weapon: [weaponAxis[0], 0, weaponAxis[2]],
  wmRotor: wmShaft ? [wmShaft.x, 0, wmShaft.z] : [0, 0, 0],
};

function weld(pos, idx) {
  const remap = MeshoptSimplifier.generatePositionRemap ? null : null;
  const map = new Map(); const out = []; const ni = new Uint32Array(idx.length); const q = 1e-6;
  const vmap = new Uint32Array(pos.length / 3);
  for (let i = 0; i < pos.length / 3; i++) {
    const key = Math.round(pos[i * 3] / q) + ',' + Math.round(pos[i * 3 + 1] / q) + ',' + Math.round(pos[i * 3 + 2] / q);
    let j = map.get(key);
    if (j === undefined) { j = out.length / 3; map.set(key, j); out.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); }
    vmap[i] = j;
  }
  for (let i = 0; i < idx.length; i++) ni[i] = vmap[idx[i]];
  return { pos: new Float32Array(out), idx: ni };
}

function creased(pos, idx, creaseDeg = 35) {
  const cosT = Math.cos(creaseDeg * Math.PI / 180);
  const nT = idx.length / 3;
  const fn = new Float32Array(nT * 3);
  for (let t = 0; t < nT; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; fn[t * 3] = nx / l; fn[t * 3 + 1] = ny / l; fn[t * 3 + 2] = nz / l;
  }
  // vertex -> faces
  const vf = Array.from({ length: pos.length / 3 }, () => []);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) vf[idx[t * 3 + k]].push(t);
  const outPos = [], outNrm = [], outIdx = new Uint32Array(idx.length);
  const keyMap = new Map();
  for (let t = 0; t < nT; t++) {
    for (let k = 0; k < 3; k++) {
      const v = idx[t * 3 + k];
      let nx = 0, ny = 0, nz = 0;
      for (const f of vf[v]) {
        const d = fn[f * 3] * fn[t * 3] + fn[f * 3 + 1] * fn[t * 3 + 1] + fn[f * 3 + 2] * fn[t * 3 + 2];
        if (d >= cosT) { nx += fn[f * 3]; ny += fn[f * 3 + 1]; nz += fn[f * 3 + 2]; }
      }
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      const key = v + ':' + Math.round(nx * 60) + ',' + Math.round(ny * 60) + ',' + Math.round(nz * 60);
      let j = keyMap.get(key);
      if (j === undefined) { j = outPos.length / 3; keyMap.set(key, j); outPos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); outNrm.push(nx, ny, nz); }
      outIdx[t * 3 + k] = j;
    }
  }
  return { pos: outPos, nrm: outNrm, idx: outIdx };
}

const batches = new Map(); // key group|color -> {pos[], nrm[], idx[]}
let trisIn = 0, trisOut = 0;
for (const it of items) {
  if (it.cls.skip || HIDDEN.test(it.name)) continue;
  const g = it.cls.group;
  const o = GROUP_ORIGIN[g] || (g.startsWith('wheel') ? null : [0, 0, 0]);
  let origin = o;
  if (!origin) { const w = wheelInfo[g.slice(-1)]; origin = [(w.mn[0] + w.mx[0]) / 2, (w.mn[1] + w.mx[1]) / 2, (w.mn[2] + w.mx[2]) / 2]; GROUP_ORIGIN[g] = origin; }
  const w = weld(it.pos, it.idx);
  trisIn += w.idx.length / 3;
  const scale = MeshoptSimplifier.getScale(w.pos, 3);
  // target absolute error ~0.25 mm, keep at least ~200 triangles for curved parts
  const relErr = 0.00025 / scale;
  const target = Math.max(36, Math.floor(w.idx.length * 0.12 / 3) * 3);
  let [sIdx] = MeshoptSimplifier.simplify(w.idx, w.pos, 3, target, relErr, ['Prune']);
  if (sIdx.length < 12) sIdx = w.idx;
  const c = creased(w.pos, sIdx);
  trisOut += sIdx.length / 3;
  const col = colorFor(it).map((v) => Math.round(v * 255));
  const key = g + '|' + col.join(',');
  const b = batches.get(key) || { group: g, color: col, pos: [], nrm: [], idx: [] };
  const base = b.pos.length / 3;
  for (let i = 0; i < c.pos.length; i += 3) b.pos.push(c.pos[i] - origin[0], c.pos[i + 1] - origin[1], c.pos[i + 2] - origin[2]);
  for (const n of c.nrm) b.nrm.push(n);
  for (const i of c.idx) b.idx.push(i + base);
  batches.set(key, b);
}
console.log('render triangles', trisIn, '->', trisOut);

// --------------------------------------------------------------------------
// 6. Write binary + JSON
// --------------------------------------------------------------------------
const chunks = []; let offset = 0; const meshes = [];
function push(typed) { const pad = (4 - (offset % 4)) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; } const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength); chunks.push(buf); const o = offset; offset += buf.length; return o; }
for (const b of batches.values()) {
  const nv = b.pos.length / 3;
  const pos = new Float32Array(b.pos);
  const nrm = new Int8Array(b.nrm.length); for (let i = 0; i < b.nrm.length; i++) nrm[i] = Math.round(b.nrm[i] * 127);
  const idx = nv < 65536 ? new Uint16Array(b.idx) : new Uint32Array(b.idx);
  meshes.push({ group: b.group, color: b.color, vertexCount: nv, indexCount: idx.length, indexType: nv < 65536 ? 'u16' : 'u32', posOffset: push(pos), nrmOffset: push(nrm), idxOffset: push(idx) });
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'robot.bin'), Buffer.concat(chunks));

const hullOut = {};
for (const [k, m] of Object.entries(hulls)) hullOut[k] = [...m.values()].flat().map((v) => +v.toFixed(5));
const wheels = ['L', 'R'].map((s) => {
  const w = wheelInfo[s];
  return { side: s, center: GROUP_ORIGIN['wheel' + s].map((v) => +v.toFixed(5)), radius: +((w.mx[1] - w.mn[1]) / 2).toFixed(5), width: +(w.mx[0] - w.mn[0]).toFixed(5) };
});
const all = bbox(Float32Array.from(Object.values(hulls).flatMap((m) => [...m.values()].flat())));
const meta = {
  source: path.basename(stepPath),
  generated: new Date().toISOString(),
  units: 'metre',
  frame: '+X = robot left, +Y = up, +Z = forward; origin = axle midpoint',
  cadOriginInches: ORIGIN.map((v) => +(v / IN).toFixed(4)),
  chassisBounds: { min: all.mn.map((v) => +v.toFixed(5)), max: all.mx.map((v) => +v.toFixed(5)) },
  wheels,
  weapon: {
    axis: [0, 1, 0],
    center: [weaponAxis[0], (barYmin + barYmax) / 2, weaponAxis[2]].map((v) => +v.toFixed(5)),
    radius: +weaponRmax.toFixed(5),
    barThickness: +(barYmax - barYmin).toFixed(5),
    rotorYMin: +weaponYmin.toFixed(5), rotorYMax: +weaponYmax.toFixed(5),
  },
  weaponMotor: wmShaft ? { center: [wmShaft.x, 0, wmShaft.z].map((v) => +v.toFixed(5)), axis: [0, 1, 0] } : null,
  groupOrigins: Object.fromEntries(Object.entries(GROUP_ORIGIN).map(([k, v]) => [k, v.map((x) => +x.toFixed(5))])),
  massTable,
  hulls: hullOut,
  meshes,
};
fs.writeFileSync(path.join(outDir, 'robot.json'), JSON.stringify(meta));
console.log('wrote', path.join(outDir, 'robot.json'), 'and robot.bin', (offset / 1e6).toFixed(2), 'MB');
for (const [k, v] of Object.entries(hullOut)) console.log('hull', k, v.length / 3, 'points');
