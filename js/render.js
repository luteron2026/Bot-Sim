// Three.js rendering: arena, robots (CAD mesh or simple), sparks, cameras.
import * as THREE from 'three';
import { FLOORS } from './settings.js';

const IN = 0.0254;

export async function loadRobotAsset(base = 'assets/') {
  const [json, bin] = await Promise.all([
    fetch(base + 'robot.json').then((r) => { if (!r.ok) throw new Error('robot.json ' + r.status); return r.json(); }),
    fetch(base + 'robot.bin').then((r) => { if (!r.ok) throw new Error('robot.bin ' + r.status); return r.arrayBuffer(); }),
  ]);
  const geoms = json.meshes.map((m) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bin, m.posOffset, m.vertexCount * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, m.nrmOffset, m.vertexCount * 3), 3, true));
    const idx = m.indexType === 'u16' ? new Uint16Array(bin, m.idxOffset, m.indexCount) : new Uint32Array(bin, m.idxOffset, m.indexCount);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.userData.shared = true;
    return { geom: g, group: m.group, color: m.color };
  });
  return { json, geoms };
}

function plywoodTexture(color, seamX) {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d');
  const base = new THREE.Color(color);
  g.fillStyle = '#' + base.getHexString();
  g.fillRect(0, 0, 1024, 1024);
  // wood grain
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) {
    const y = rnd() * 1024, a = 0.03 + rnd() * 0.07, w = 1 + rnd() * 3;
    g.strokeStyle = `rgba(90,55,20,${a})`;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= 1024; x += 64) g.lineTo(x, y + Math.sin(x * 0.01 + y) * 6 * rnd());
    g.stroke();
  }
  for (let i = 0; i < 40; i++) { // knots / scuffs
    g.fillStyle = `rgba(60,35,15,${0.05 + rnd() * 0.1})`;
    g.beginPath(); g.ellipse(rnd() * 1024, rnd() * 1024, 4 + rnd() * 14, 2 + rnd() * 5, 0, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 120; i++) { // tire marks
    g.strokeStyle = `rgba(20,20,20,${0.03 + rnd() * 0.05})`; g.lineWidth = 3 + rnd() * 6;
    g.beginPath(); const x = rnd() * 1024, y = rnd() * 1024; g.arc(x, y, 40 + rnd() * 200, rnd() * 6, rnd() * 6); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function steelTexture(color) {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#' + new THREE.Color(color).getHexString(); g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.04})`; g.fillRect(Math.random() * 512, Math.random() * 512, 30 * Math.random(), 1); }
  for (let i = 0; i < 300; i++) { g.strokeStyle = `rgba(0,0,0,${Math.random() * 0.08})`; g.beginPath(); const x = Math.random() * 512, y = Math.random() * 512; g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 120, y + (Math.random() - 0.5) * 30); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Renderer {
  constructor(canvas, S) {
    this.S = S;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x15181d);
    this.persp = new THREE.PerspectiveCamera(45, 1, 0.02, 100);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 50);
    this.camera = this.persp;
    this.view = 'driver';
    this.lookTarget = new THREE.Vector3();
    this.dynamic = new THREE.Group();
    this.scene.add(this.dynamic);
    this.robotVis = new Map();
    this.blockVis = new Map();
    this.sparks = this.makeSparks();
    this.scene.add(this.sparks.points);
    this.arrows = [];

    const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x3a2a1a, 0.9);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(1.5, 5, -2.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -2; sun.shadow.camera.right = 2; sun.shadow.camera.top = 2; sun.shadow.camera.bottom = -2;
    sun.shadow.camera.near = 0.5; sun.shadow.camera.far = 12;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.01;
    this.scene.add(sun);
    this.sun = sun;
    const fill = new THREE.PointLight(0xffe2c0, 6, 0, 2);
    fill.position.set(-1.5, 2.4, 1.5);
    this.scene.add(fill);
  }

  resize(w, h) {
    const pr = Math.min(window.devicePixelRatio || 1, this.S.graphics.pixelRatio);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.w = w; this.h = h;
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
  }

  // --------------------------------------------------------------------------- world
  buildArena(sim) {
    if (this.arenaGroup) { this.scene.remove(this.arenaGroup); this.disposeTree(this.arenaGroup); }
    const A = sim.arena, S = this.S, g = new THREE.Group();
    this.arenaGroup = g;
    const half = A.half, H = A.height;
    const fl = FLOORS[S.arena.floor] || FLOORS.plywood;
    const isWood = S.arena.floor === 'plywood';
    const tex = isWood ? plywoodTexture(fl.color) : S.arena.floor === 'steel' ? steelTexture(fl.color) : null;
    for (const side of [-1, 1]) {
      const m = new THREE.MeshStandardMaterial({ color: tex ? 0xffffff : fl.color, map: tex, roughness: isWood ? 0.85 : S.arena.floor === 'steel' ? 0.55 : 0.4, metalness: S.arena.floor === 'steel' ? 0.6 : 0 });
      const geo = new THREE.PlaneGeometry(half, half * 2);
      const mesh = new THREE.Mesh(geo, m);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(side * half / 2, side > 0 ? A.lip : 0, 0);
      mesh.receiveShadow = true;
      g.add(mesh);
    }
    if (A.seams) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.002, half * 2), new THREE.MeshBasicMaterial({ color: 0x2a1d10 }));
      seam.position.set(0, 0.0005, 0);
      g.add(seam);
    }
    if (A.screws.length) {
      const geo = new THREE.SphereGeometry(0.0055, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.9, roughness: 0.35 });
      const inst = new THREE.InstancedMesh(geo, mat, A.screws.length);
      const m4 = new THREE.Matrix4();
      A.screws.forEach((p, i) => { m4.makeScale(1, S.arena.screwHeight / 0.0055, 1); m4.setPosition(p[0], p[1], p[2]); inst.setMatrixAt(i, m4); });
      inst.receiveShadow = true;
      g.add(inst);
    }
    // outside floor
    const outside = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 1 }));
    outside.rotation.x = -Math.PI / 2; outside.position.y = -0.03; outside.receiveShadow = true;
    g.add(outside);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 0.3, 0.03, half * 2 + 0.3), new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.9 }));
    plinth.position.y = -0.016;
    g.add(plinth);
    // walls: polycarbonate panels + steel frame
    const poly = new THREE.MeshPhysicalMaterial({ color: 0xcfe6ff, transparent: true, opacity: 0.12, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false });
    const steel = new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.7, roughness: 0.45 });
    const wall = (w, h, x, y, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), poly); m.position.set(x, y, z); m.rotation.y = ry; m.renderOrder = 2; g.add(m); };
    wall(half * 2, H, 0, H / 2, half, Math.PI); wall(half * 2, H, 0, H / 2, -half, 0); wall(half * 2, H, half, H / 2, 0, -Math.PI / 2); wall(half * 2, H, -half, H / 2, 0, Math.PI / 2);
    if (A.roof) { const r = new THREE.Mesh(new THREE.PlaneGeometry(half * 2, half * 2), poly); r.rotation.x = Math.PI / 2; r.position.y = H; g.add(r); }
    const beam = (sx, sy, sz, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), steel); m.position.set(x, y, z); m.castShadow = false; g.add(m); };
    const t = 0.04;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(t, H, t, sx * (half + t / 2), H / 2, sz * (half + t / 2));
    for (const s of [-1, 1]) { beam(half * 2 + 2 * t, t, t, 0, H + t / 2, s * (half + t / 2)); beam(t, t, half * 2 + 2 * t, s * (half + t / 2), H + t / 2, 0); }
    if (A.rail) {
      const railM = new THREE.MeshStandardMaterial({ color: 0x7c838c, metalness: 0.85, roughness: 0.35 });
      const rh = A.rail;
      for (const s of [-1, 1]) {
        const a = new THREE.Mesh(new THREE.BoxGeometry(half * 2, rh, 0.006), railM); a.position.set(0, rh / 2, s * (half - 0.003)); a.receiveShadow = true; g.add(a);
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.006, rh, half * 2), railM); b.position.set(s * (half - 0.003), rh / 2, 0); b.receiveShadow = true; g.add(b);
      }
    }
    // driver's box marker (south)
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.02, 0.8), new THREE.MeshStandardMaterial({ color: 0x8a1c1c, roughness: 0.8 }));
    box.position.set(0, -0.01, -half - 1.0);
    g.add(box);
    this.scene.add(g);
    // shadow camera to arena size
    const sc = this.sun.shadow.camera;
    sc.left = -half - 0.2; sc.right = half + 0.2; sc.top = half + 0.2; sc.bottom = -half - 0.2; sc.updateProjectionMatrix();
    this.sun.position.set(half * 0.6, 5, -half);
  }

  build(sim, asset) {
    // clear previous
    for (const v of this.robotVis.values()) { this.dynamic.remove(v.root); this.disposeTree(v.root); }
    for (const v of this.blockVis.values()) { this.dynamic.remove(v); this.disposeTree(v); }
    this.robotVis.clear(); this.blockVis.clear();
    this.buildArena(sim);
    for (const r of sim.robots) {
      const vis = r.spec.kind === 'cad' ? (this.S.graphics.model === 'cad' && asset ? this.cadVisual(asset, r) : this.simpleCadVisual(r)) : this.aiVisual(r);
      this.dynamic.add(vis.root);
      this.robotVis.set(r, vis);
    }
    for (const b of sim.blocks) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(...b.size), new THREE.MeshStandardMaterial({ color: b.color, roughness: b.type === 'wood' ? 0.85 : 0.35, metalness: b.type === 'steel' ? 0.85 : 0, map: b.type === 'steel' ? steelTexture(b.color) : null }));
      m.castShadow = m.receiveShadow = true;
      this.dynamic.add(m);
      this.blockVis.set(b, m);
    }
  }

  cadVisual(asset, robot) {
    const root = new THREE.Group();
    const parts = { body: new THREE.Group(), weapon: new THREE.Group(), wheelL: new THREE.Group(), wheelR: new THREE.Group(), wmRotor: new THREE.Group() };
    const O = asset.json.groupOrigins;
    for (const [k, gp] of Object.entries(parts)) { if (O[k]) gp.position.set(...O[k]); root.add(gp); }
    const tint = robot.tint != null ? new THREE.Color(robot.tint) : null;
    for (const m of asset.geoms) {
      const c = new THREE.Color(m.color[0] / 255, m.color[1] / 255, m.color[2] / 255);
      c.convertSRGBToLinear();
      const gray = Math.abs(c.r - c.g) < 0.06 && Math.abs(c.g - c.b) < 0.1 && c.r > 0.2;
      if (tint && m.group === 'body' && !gray) c.lerp(tint, 0.65);
      if (tint && m.group === 'body' && gray) c.lerp(tint, 0.25);
      const mat = new THREE.MeshStandardMaterial({ color: c, metalness: gray ? 0.75 : 0.1, roughness: gray ? 0.35 : 0.6 });
      const mesh = new THREE.Mesh(m.geom, mat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      (parts[m.group] || parts.body).add(mesh);
    }
    const blur = this.blurDisc(robot.spec.weapon);
    blur.position.set(0, robot.spec.weapon.center[1], 0);
    parts.weapon.add(blur);
    return { root, weapon: parts.weapon, wheels: { L: parts.wheelL, R: parts.wheelR }, wmRotor: parts.wmRotor, blur, axis: 'y' };
  }

  simpleCadVisual(robot) {
    const sp = robot.spec, root = new THREE.Group();
    const b = sp.bounds;
    const col = robot.tint != null ? robot.tint : 0x404650;
    const body = new THREE.Mesh(new THREE.BoxGeometry(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]), new THREE.MeshStandardMaterial({ color: col, metalness: 0.5, roughness: 0.5 }));
    body.position.set((b.max[0] + b.min[0]) / 2, (b.max[1] + b.min[1]) / 2, (b.max[2] + b.min[2]) / 2);
    body.castShadow = body.receiveShadow = true;
    root.add(body);
    const wheels = {};
    for (const w of sp.wheels) {
      const g = new THREE.Group(); g.position.set(...w.center);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(w.radius, w.radius, w.width, 28), new THREE.MeshStandardMaterial({ color: 0xf07018, roughness: 0.9 }));
      m.rotation.z = Math.PI / 2; m.castShadow = true; g.add(m); root.add(g); wheels[w.side] = g;
    }
    const wp = sp.weapon, wg = new THREE.Group();
    wg.position.set(wp.center[0], 0, wp.center[2]);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(wp.radius * 2, wp.halfThickness * 2, 0.06), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.85, roughness: 0.3 }));
    bar.position.y = wp.center[1]; bar.castShadow = true; wg.add(bar);
    const blur = this.blurDisc(wp); blur.position.y = wp.center[1]; wg.add(blur);
    root.add(wg);
    return { root, weapon: wg, wheels, blur, axis: 'y' };
  }

  aiVisual(robot) {
    const sp = robot.spec, root = new THREE.Group();
    const color = robot.tint ?? 0xcc3333;
    const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x24272c, metalness: 0.6, roughness: 0.4 });
    const wheels = {};
    let weapon = null, blur = null;
    if (sp.kind === 'wedge') {
      const shape = new THREE.Shape();
      sp.profile.forEach(([z, y], i) => (i ? shape.lineTo(z, y) : shape.moveTo(z, y)));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: sp.width, bevelEnabled: false });
      geo.translate(0, 0, -sp.width / 2);
      geo.rotateY(-Math.PI / 2);
      const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; root.add(m);
    } else if (sp.kind === 'drum') {
      const [W, Hh, L] = sp.size;
      const m = new THREE.Mesh(new THREE.BoxGeometry(W, Hh, L), mat); m.position.set(0, sp.yb + Hh / 2, 0); m.castShadow = m.receiveShadow = true; root.add(m);
      for (const s of [-1, 1]) { const fh = sp.yb + 0.07 - sp.forkBot; const f = new THREE.Mesh(new THREE.BoxGeometry(0.017, fh, sp.drumZ - L / 2 + 0.02), dark); f.position.set(s * (sp.drumL / 2 + 0.011), sp.forkBot + fh / 2, (L / 2 + sp.drumZ) / 2); f.castShadow = true; root.add(f); }
      weapon = new THREE.Group(); weapon.position.set(0, sp.drumY, sp.drumZ);
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(sp.drumR, sp.drumR, sp.drumL, 24), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.9, roughness: 0.3 }));
      drum.rotation.z = Math.PI / 2; drum.castShadow = true; weapon.add(drum);
      for (const s of [-1, 1]) { const tooth = new THREE.Mesh(new THREE.BoxGeometry(sp.drumL * 0.8, 0.014, 0.02), dark); tooth.position.set(0, s * sp.drumR, 0); weapon.add(tooth); }
      root.add(weapon);
    }
    for (const w of sp.wheels) {
      const g = new THREE.Group(); g.position.set(...w.center);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(w.radius, w.radius, w.width, 24), new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.95 }));
      m.rotation.z = Math.PI / 2; m.castShadow = true; g.add(m);
      const hub = new THREE.Mesh(new THREE.BoxGeometry(w.width * 1.02, w.radius * 1.2, 0.01), dark); g.add(hub);
      root.add(g); wheels[w.side] = g;
    }
    return { root, weapon, wheels, blur, axis: sp.kind === 'drum' ? 'x' : 'y' };
  }

  blurDisc(wp) {
    const m = new THREE.Mesh(new THREE.RingGeometry(wp.radius * 0.15, wp.radius, 64), new THREE.MeshBasicMaterial({ color: 0xc8ccd2, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    return m;
  }

  makeSparks() {
    const N = 600;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({ size: 0.012, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    return { points, pos, col, vel: new Float32Array(N * 3), life: new Float32Array(N), N, next: 0 };
  }
  emitSparks(p, n, energy, dir) {
    if (!this.S.graphics.sparks) return;
    const s = this.sparks;
    const speed = 1.5 + Math.min(6, Math.sqrt(energy) * 0.15);
    for (let i = 0; i < n; i++) {
      const k = s.next; s.next = (s.next + 1) % s.N;
      s.pos[k * 3] = p[0]; s.pos[k * 3 + 1] = p[1]; s.pos[k * 3 + 2] = p[2];
      const rx = Math.random() * 2 - 1, ry = Math.random(), rz = Math.random() * 2 - 1;
      const sp = speed * (0.3 + Math.random());
      s.vel[k * 3] = (rx + (dir ? dir[0] * 1.5 : 0)) * sp; s.vel[k * 3 + 1] = ry * sp; s.vel[k * 3 + 2] = (rz + (dir ? dir[2] * 1.5 : 0)) * sp;
      s.life[k] = 0.25 + Math.random() * 0.45;
    }
  }
  updateSparks(dt) {
    const s = this.sparks;
    for (let k = 0; k < s.N; k++) {
      if (s.life[k] <= 0) { s.col[k * 3] = s.col[k * 3 + 1] = s.col[k * 3 + 2] = 0; continue; }
      s.life[k] -= dt;
      s.vel[k * 3 + 1] -= 9.81 * dt;
      s.pos[k * 3] += s.vel[k * 3] * dt; s.pos[k * 3 + 1] += s.vel[k * 3 + 1] * dt; s.pos[k * 3 + 2] += s.vel[k * 3 + 2] * dt;
      if (s.pos[k * 3 + 1] < 0) { s.pos[k * 3 + 1] = 0; s.vel[k * 3 + 1] *= -0.3; }
      const l = Math.max(0, s.life[k]) * 2;
      s.col[k * 3] = l; s.col[k * 3 + 1] = l * 0.7; s.col[k * 3 + 2] = l * 0.25;
    }
    s.points.geometry.attributes.position.needsUpdate = true;
    s.points.geometry.attributes.color.needsUpdate = true;
  }

  // --------------------------------------------------------------------------- per frame
  sync(sim) {
    for (const [r, v] of this.robotVis) {
      const t = r.body.translation(), q = r.body.rotation();
      v.root.position.set(t.x, t.y, t.z);
      v.root.quaternion.set(q.x, q.y, q.z, q.w);
      for (const w of r.wheels) { const g = v.wheels[w.side]; if (g) g.rotation.x = w.theta; }
      if (r.weapon && v.weapon) {
        const th = r.weapon.theta;
        if (v.axis === 'x') v.weapon.rotation.x = th; else v.weapon.rotation.y = th;
        if (v.wmRotor) v.wmRotor.rotation.y = th * r.P.weapon.ratio;
        if (v.blur) {
          const rpm = r.tele.wrpm;
          v.blur.material.opacity = Math.min(0.28, Math.max(0, (rpm - 600) / 9000) * 0.28);
        }
      }
      v.root.visible = true;
    }
    for (const [b, m] of this.blockVis) {
      const t = b.body.translation(), q = b.body.rotation();
      m.position.set(t.x, t.y, t.z); m.quaternion.set(q.x, q.y, q.z, q.w);
    }
    this.updateArrows(sim);
    this.updateCgMarker(sim);
  }

  updateCgMarker(sim) {
    const on = this.S.graphics.cgMarker;
    if (!this.cgMarker) {
      const g = new THREE.Group();
      const mat = (c) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true });
      // classic quartered CG symbol
      for (let i = 0; i < 4; i++) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.013, 12, 8, (i * Math.PI) / 2, Math.PI / 2), mat(i % 2 ? 0x111111 : 0xffcc00));
        m.renderOrder = 10; g.add(m);
      }
      const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]);
      this.cgLine = new THREE.Line(lineGeo, new THREE.LineDashedMaterial({ color: 0xffcc00, dashSize: 0.006, gapSize: 0.004, depthTest: false }));
      this.cgLine.renderOrder = 10;
      this.cgDot = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.011, 20), mat(0xffcc00));
      this.cgDot.rotation.x = -Math.PI / 2; this.cgDot.renderOrder = 10;
      this.cgMarker = g;
      this.scene.add(g, this.cgLine, this.cgDot);
    }
    this.cgMarker.visible = this.cgLine.visible = this.cgDot.visible = on;
    if (!on) return;
    const c = sim.player.body.worldCom();
    this.cgMarker.position.set(c.x, c.y, c.z);
    const q = sim.player.body.rotation();
    this.cgMarker.quaternion.set(q.x, q.y, q.z, q.w);
    this.cgLine.position.set(c.x, c.y, c.z);
    this.cgLine.scale.set(1, Math.max(0.001, c.y), 1);
    this.cgLine.computeLineDistances();
    this.cgDot.position.set(c.x, 0.0008, c.z);
  }

  updateArrows(sim) {
    const on = this.S.graphics.forceArrows;
    const r = sim.player;
    if (!on) { for (const a of this.arrows) a.visible = false; return; }
    while (this.arrows.length < r.wheels.length * 2) { const a = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.1, 0xffcc00); this.scene.add(a); this.arrows.push(a); }
    r.wheels.forEach((w, i) => {
      const n = this.arrows[i * 2], f = this.arrows[i * 2 + 1];
      if (!w.contact) { n.visible = f.visible = false; return; }
      n.visible = f.visible = true;
      n.position.set(...w.p); n.setDirection(new THREE.Vector3(...w.n)); n.setLength(Math.max(0.01, w.N / 300)); n.setColor(0x33ccff);
      const fv = new THREE.Vector3(w.f[0] * w.Fx + w.l[0] * w.Fy, w.f[1] * w.Fx + w.l[1] * w.Fy, w.f[2] * w.Fx + w.l[2] * w.Fy);
      const fl = fv.length();
      if (fl > 0.1) { f.position.set(...w.p); f.setDirection(fv.normalize()); f.setLength(Math.max(0.01, fl / 300)); f.setColor(Math.abs(w.slip) > 0.3 ? 0xff3322 : 0xffcc00); } else f.visible = false;
    });
  }

  setView(mode) { this.view = mode; this.camInit = false; }

  updateCamera(sim, dt) {
    const S = this.S.camera, half = sim.arena.half;
    const t = sim.player.body.translation();
    const target = new THREE.Vector3(t.x, t.y, t.z);
    if (this.view === 'top') {
      const m = S.topMargin;
      const ext = half + m;
      if (S.topOrtho) {
        const asp = this.w / this.h;
        const hh = asp >= 1 ? ext : ext / asp, hw = hh * asp;
        Object.assign(this.ortho, { left: -hw, right: hw, top: hh, bottom: -hh });
        this.ortho.position.set(0, 6, 0);
        this.ortho.up.set(0, 0, 1);
        this.ortho.lookAt(0, 0, 0);
        this.ortho.updateProjectionMatrix();
        this.camera = this.ortho;
      } else {
        this.persp.fov = S.fov;
        const vf = (S.fov * Math.PI) / 360;
        const asp = this.w / this.h;
        const hNeed = Math.max(ext / Math.tan(vf), ext / (Math.tan(vf) * asp));
        this.persp.position.set(0, hNeed + 0.05, 0);
        this.persp.up.set(0, 0, 1);
        this.persp.lookAt(0, 0, 0);
        this.persp.updateProjectionMatrix();
        this.camera = this.persp;
      }
      return;
    }
    this.camera = this.persp;
    this.persp.up.set(0, 1, 0);
    this.persp.fov = S.fov;
    this.persp.updateProjectionMatrix();
    if (this.view === 'chase') {
      const q = sim.player.body.rotation();
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w));
      fwd.y = 0; if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, 1); fwd.normalize();
      const want = target.clone().addScaledVector(fwd, -0.75).add(new THREE.Vector3(0, 0.42, 0));
      const k = this.camInit ? 1 - Math.pow(0.002, dt) : 1;
      this.persp.position.lerp(want, k);
      this.lookTarget.lerp(target, this.camInit ? 1 - Math.pow(0.0005, dt) : 1);
      this.camInit = true;
      this.persp.lookAt(this.lookTarget);
      return;
    }
    // driver's box: fixed position outside the cage, head tracks the bot
    const d = half + S.driverDistance;
    const P = { s: [0, -d], sw: [-d * 0.72, -d * 0.72], se: [d * 0.72, -d * 0.72], w: [-d, 0], e: [d, 0] }[S.driverSide] || [0, -d];
    this.persp.position.set(P[0], S.driverHeight, P[1]);
    const k = this.camInit ? 1 - Math.pow(Math.min(0.995, S.track), dt * 60) : 1;
    this.lookTarget.lerp(target, Math.min(1, k));
    this.camInit = true;
    this.persp.lookAt(this.lookTarget);
  }

  render() { this.renderer.render(this.scene, this.camera); }

  project(p) {
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (-v.y * 0.5 + 0.5) * this.h, visible: v.z < 1 };
  }

  disposeTree(o) {
    o.traverse((c) => {
      if (c.geometry && !c.geometry.userData?.shared) c.geometry.dispose?.();
      if (c.material) (Array.isArray(c.material) ? c.material : [c.material]).forEach((m) => { m.map?.dispose?.(); m.dispose?.(); });
    });
  }
}
