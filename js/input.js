// Controller input: gamepads / RC transmitters in USB-joystick mode, keyboard fallback,
// per-controller calibration + bindings saved in localStorage (keyed by controller id).

const KEY = 'botsim.controls.v1';

export const FUNCS = [
  { k: 'left', label: 'Left drive (tank)', kind: 'analog', prompt: 'Push the LEFT drive stick FORWARD' },
  { k: 'right', label: 'Right drive (tank)', kind: 'analog', prompt: 'Push the RIGHT drive stick FORWARD' },
  { k: 'throttle', label: 'Throttle (arcade)', kind: 'analog', prompt: 'Push the throttle stick FORWARD' },
  { k: 'steer', label: 'Steering (arcade)', kind: 'analog', prompt: 'Push the steering stick RIGHT' },
  { k: 'weapon', label: 'Weapon', kind: 'weapon', prompt: 'Move the weapon stick/slider UP, flip the switch, or press the button' },
  { k: 'invert', label: 'Invert drive (manual)', kind: 'digital', prompt: 'Flip the switch / press the button for INVERT' },
  { k: 'view', label: 'Toggle camera view', kind: 'digital', prompt: 'Press the button / flip the switch for VIEW' },
  { k: 'reset', label: 'Reset robot', kind: 'digital', prompt: 'Press the button for RESET' },
  { k: 'start', label: 'Start / restart match', kind: 'digital', prompt: 'Press the button for START' },
  { k: 'pause', label: 'Pause', kind: 'digital', prompt: 'Press the button for PAUSE' },
];

function blankProfile(id, standard) {
  const p = {
    id,
    // Unknown controllers (RC transmitters) start in arcade on the self-centring right stick so a
    // non-centring throttle stick can't drive the robot off on its own. Run the wizard to map tank.
    mixing: standard ? 'tank' : 'arcade',
    deadzone: 0.04, expo: 0.25, rate: 1.0, steerRate: 0.75, steerExpo: 0.35,
    autoInvert: true, swapSides: false, reverseL: false, reverseR: false,
    cal: {},
    bind: {
      left: { type: 'axis', index: 3, invert: false },
      right: { type: 'axis', index: 1, invert: true },
      throttle: { type: 'axis', index: 1, invert: true },
      steer: { type: 'axis', index: 0, invert: false },
      weapon: { type: 'axis', index: 4, invert: false, mode: 'switch2', levels: [0, 0.5, 1], max: 1 },
      invert: { type: 'none', index: 0, invert: false, mode: 'toggle' },
      view: { type: 'none', index: 0, invert: false },
      reset: { type: 'none', index: 0, invert: false },
      start: { type: 'none', index: 0, invert: false },
      pause: { type: 'none', index: 0, invert: false },
    },
  };
  if (standard) {
    // Xbox / PlayStation "standard" mapping: sticks push up = -1
    Object.assign(p.bind, {
      left: { type: 'axis', index: 1, invert: true },
      right: { type: 'axis', index: 3, invert: true },
      throttle: { type: 'axis', index: 1, invert: true },
      steer: { type: 'axis', index: 2, invert: false },
      weapon: { type: 'button', index: 7, invert: false, mode: 'axis', levels: [0, 0.5, 1], max: 1 },
      invert: { type: 'button', index: 3, invert: false, mode: 'toggle' },
      view: { type: 'button', index: 8, invert: false },
      reset: { type: 'button', index: 2, invert: false },
      start: { type: 'button', index: 9, invert: false },
      pause: { type: 'button', index: 1, invert: false },
    });
  }
  return p;
}

export class Input {
  constructor() {
    this.store = { profiles: {}, keyboard: { mixing: 'arcade', scale: 1 }, preferred: null };
    try { const raw = localStorage.getItem(KEY); if (raw) Object.assign(this.store, JSON.parse(raw)); } catch (e) { /* ignore */ }
    this.keys = new Set();
    this.kbWeapon = 0;
    this.kbWeaponOn = false;
    this.kbInvert = false;
    this.toggleState = { invert: false, weapon: false };
    this.prevDigital = {};
    this.capture = null;
    this.calib = null;
    this.gpIndex = null;
    this.lastActive = 'keyboard';
    this.edges = {};
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('gamepadconnected', (e) => { if (this.gpIndex === null) this.gpIndex = e.gamepad.index; this.onChange && this.onChange(); });
    window.addEventListener('gamepaddisconnected', (e) => { if (this.gpIndex === e.gamepad.index) this.gpIndex = null; this.onChange && this.onChange(); });
  }

  save() { try { localStorage.setItem(KEY, JSON.stringify(this.store)); } catch (e) { /* ignore */ } }

  gamepads() { return [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean); }
  gamepad() {
    const pads = this.gamepads();
    if (!pads.length) return null;
    if (this.gpIndex !== null) { const g = pads.find((p) => p.index === this.gpIndex); if (g) return g; }
    const pref = pads.find((p) => p.id === this.store.preferred);
    const g = pref || pads[0];
    this.gpIndex = g.index;
    return g;
  }
  selectGamepad(index) { this.gpIndex = index; const g = this.gamepad(); if (g) { this.store.preferred = g.id; this.save(); } }
  profile(gp = this.gamepad()) {
    if (!gp) return null;
    let p = this.store.profiles[gp.id];
    if (!p) { p = blankProfile(gp.id, gp.mapping === 'standard'); this.store.profiles[gp.id] = p; this.save(); }
    // forward-compat: fill missing fields
    const b = blankProfile(gp.id, gp.mapping === 'standard');
    for (const k of Object.keys(b)) if (p[k] === undefined) p[k] = b[k];
    for (const k of Object.keys(b.bind)) if (!p.bind[k]) p.bind[k] = b.bind[k];
    return p;
  }
  resetProfile() { const gp = this.gamepad(); if (!gp) return; delete this.store.profiles[gp.id]; this.save(); }

  onKey(e, down) {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const k = e.code;
    if (down) {
      if (!this.keys.has(k)) {
        if (k === 'Space') { this.kbWeaponOn = !this.kbWeaponOn; this.kbWeapon = this.kbWeaponOn ? (this.kbLevel || 1) : 0; }
        if (/^Digit[0-9]$/.test(k)) { const n = +k.slice(5); this.kbLevel = n === 0 ? 1 : n / 10; if (this.kbWeaponOn) this.kbWeapon = this.kbLevel; }
        if (k === 'KeyX') this.kbInvert = !this.kbInvert;
        if (k === 'KeyV' || k === 'KeyC') this.edges.view = true;
        if (k === 'KeyB') this.edges.blocks = true;
        if (k === 'KeyF') this.edges.free = true;
        if (k === 'KeyR') this.edges.reset = true;
        if (k === 'Enter') this.edges.start = true;
        if (k === 'KeyP' || k === 'Escape') this.edges.pause = true;
        this.lastActive = 'keyboard';
      }
      this.keys.add(k);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
    } else this.keys.delete(k);
  }

  // --- raw axis helpers --------------------------------------------------------------
  cal(p, i) { return (p && p.cal[i]) || { min: -1, center: 0, max: 1 }; }
  axisBi(gp, p, i) {
    const raw = gp.axes[i] ?? 0, c = this.cal(p, i);
    const v = raw >= c.center ? (raw - c.center) / Math.max(1e-3, c.max - c.center) : (raw - c.center) / Math.max(1e-3, c.center - c.min);
    return Math.max(-1, Math.min(1, v));
  }
  axisUni(gp, p, i) {
    const raw = gp.axes[i] ?? 0, c = this.cal(p, i);
    return Math.max(0, Math.min(1, (raw - c.min) / Math.max(1e-3, c.max - c.min)));
  }
  readAnalog(gp, p, b) {
    if (!b || b.type === 'none') return 0;
    let v = b.type === 'button' ? (gp.buttons[b.index] ? gp.buttons[b.index].value : 0) : this.axisBi(gp, p, b.index);
    return b.invert ? -v : v;
  }
  readDigital(gp, p, b) {
    if (!b || b.type === 'none') return false;
    let on;
    if (b.type === 'button') on = !!(gp.buttons[b.index] && gp.buttons[b.index].pressed);
    else on = this.axisBi(gp, p, b.index) > 0.4;
    return b.invert ? !on : on;
  }
  shape(v, p, expo = p.expo, rate = p.rate) {
    const dz = p.deadzone;
    const a = Math.abs(v);
    if (a < dz) return 0;
    let x = (a - dz) / (1 - dz);
    x = (1 - expo) * x + expo * x * x * x;
    return Math.sign(v) * Math.min(1, x * rate);
  }

  readWeapon(gp, p, b) {
    if (!b || b.type === 'none') return 0;
    const max = b.max ?? 1;
    switch (b.mode) {
      case 'axis': {
        let v = b.type === 'button' ? (gp.buttons[b.index] ? gp.buttons[b.index].value : 0) : this.axisUni(gp, p, b.index);
        if (b.invert) v = 1 - v;
        return v < 0.03 ? 0 : v * max;
      }
      case 'switch3': {
        let v = b.type === 'button' ? (gp.buttons[b.index] && gp.buttons[b.index].pressed ? 1 : -1) : this.axisBi(gp, p, b.index);
        if (b.invert) v = -v;
        const lv = b.levels || [0, 0.5, 1];
        return v < -0.33 ? lv[0] : v > 0.33 ? lv[2] : lv[1];
      }
      case 'toggle': {
        const on = this.readDigital(gp, p, b);
        if (on && !this.prevDigital.weaponT && !this.capture && performance.now() >= (this.suppressUntil || 0)) this.toggleState.weapon = !this.toggleState.weapon;
        this.prevDigital.weaponT = on;
        return this.toggleState.weapon ? max : 0;
      }
      case 'switch2':
      case 'momentary':
      default:
        return this.readDigital(gp, p, b) ? max : 0;
    }
  }

  /** Poll everything. Returns commands for the player robot + UI edges. */
  poll(dt) {
    const out = { left: 0, right: 0, weapon: 0, invertSwitch: false, autoInvert: true, source: 'keyboard', edges: this.edges };
    this.edges = {};
    const gp = this.gamepad();
    if (this.capture && gp) this.runCapture(gp);
    if (this.calib && gp) this.runCalib(gp);

    // keyboard
    const K = (c) => this.keys.has(c);
    const ks = this.store.keyboard;
    let kl = 0, kr = 0;
    if (ks.mixing === 'tank') {
      kl = (K('KeyW') ? 1 : 0) - (K('KeyS') ? 1 : 0);
      kr = (K('ArrowUp') ? 1 : 0) - (K('ArrowDown') ? 1 : 0);
    } else {
      const thr = (K('KeyW') || K('ArrowUp') ? 1 : 0) - (K('KeyS') || K('ArrowDown') ? 1 : 0);
      const st = (K('KeyD') || K('ArrowRight') ? 1 : 0) - (K('KeyA') || K('ArrowLeft') ? 1 : 0);
      const sr = K('ShiftLeft') || K('ShiftRight') ? 1 : 0.6;
      kl = thr + st * sr; kr = thr - st * sr;
      const m = Math.max(1, Math.abs(kl), Math.abs(kr)); kl /= m; kr /= m;
    }
    const kbActive = kl !== 0 || kr !== 0;
    out.left = kl * ks.scale; out.right = kr * ks.scale;
    out.weapon = this.kbWeapon;
    out.invertSwitch = this.kbInvert;

    if (gp) {
      const p = this.profile(gp);
      let gl, gr;
      if (p.mixing === 'arcade') {
        const thr = this.shape(this.readAnalog(gp, p, p.bind.throttle), p);
        const st = this.shape(this.readAnalog(gp, p, p.bind.steer), p, p.steerExpo, p.steerRate);
        gl = thr + st; gr = thr - st;
        const m = Math.max(1, Math.abs(gl), Math.abs(gr)); gl /= m; gr /= m;
      } else {
        gl = this.shape(this.readAnalog(gp, p, p.bind.left), p);
        gr = this.shape(this.readAnalog(gp, p, p.bind.right), p);
      }
      if (p.swapSides) [gl, gr] = [gr, gl];
      if (p.reverseL) gl = -gl;
      if (p.reverseR) gr = -gr;
      const gw = this.readWeapon(gp, p, p.bind.weapon);
      // manual invert
      const quiet = !!this.capture || performance.now() < (this.suppressUntil || 0);
      const inv = p.bind.invert;
      const invOn = this.readDigital(gp, p, inv);
      let invState;
      if (inv.type === 'none') invState = false;
      else if (inv.mode === 'switch') invState = invOn;
      else { if (invOn && !this.prevDigital.invert && !quiet) this.toggleState.invert = !this.toggleState.invert; invState = this.toggleState.invert; }
      this.prevDigital.invert = invOn;
      for (const k of ['view', 'reset', 'start', 'pause']) {
        const on = this.readDigital(gp, p, p.bind[k]);
        if (on && !this.prevDigital[k] && !quiet) out.edges[k] = true;
        this.prevDigital[k] = on;
      }
      const gpActive = Math.abs(gl) > 0.02 || Math.abs(gr) > 0.02 || gw > 0;
      if (gpActive) this.lastActive = 'gamepad';
      if (!kbActive || gpActive) {
        out.left = gl; out.right = gr; out.source = 'gamepad';
      }
      out.weapon = Math.max(gw, this.kbWeapon);
      out.invertSwitch = invState !== this.kbInvert;
      out.autoInvert = p.autoInvert;
      out.profile = p;
      out.gp = gp;
    }
    return out;
  }

  // --- binding capture: first input that moves far from its resting value wins -------
  startCapture(func, done) {
    const gp = this.gamepad();
    if (!gp) { done && done(null, 'No controller detected. Move a stick or press a button so the browser exposes it.'); return; }
    this.capture = { func, done, axes: [...gp.axes], buttons: gp.buttons.map((b) => b.pressed), t0: performance.now() };
  }
  cancelCapture() { if (this.capture) { const d = this.capture.done; this.capture = null; d && d(null, 'cancelled'); } }
  runCapture(gp) {
    const c = this.capture;
    if (performance.now() - c.t0 > 10000) { this.capture = null; c.done && c.done(null, 'Timed out'); return; }
    const p = this.profile(gp);
    for (let i = 0; i < gp.buttons.length; i++) {
      if (gp.buttons[i].pressed && !c.buttons[i]) { this.finishCapture(p, { type: 'button', index: i, invert: false }); return; }
    }
    let best = -1, bd = 0.45;
    for (let i = 0; i < gp.axes.length; i++) { const d = Math.abs(gp.axes[i] - c.axes[i]); if (d > bd) { bd = d; best = i; } }
    if (best >= 0) {
      const dirPositive = gp.axes[best] > c.axes[best];
      this.finishCapture(p, { type: 'axis', index: best, invert: !dirPositive });
    }
  }
  finishCapture(p, src) {
    const c = this.capture; this.capture = null;
    const old = p.bind[c.func] || {};
    const b = { ...old, ...src };
    if (c.func === 'weapon') {
      // weapon axis: decide proportional vs switch from the axis travel style later; keep mode
      if (src.type === 'button' && (old.mode === 'axis' || old.mode === 'switch3')) b.mode = 'momentary';
      if (src.type === 'axis') b.invert = src.invert; // positive motion = more weapon
    }
    if (c.func === 'invert') b.mode = src.type === 'axis' ? 'switch' : 'toggle';
    p.bind[c.func] = b;
    this.suppressUntil = performance.now() + 600; // don't let the bind gesture itself fire actions
    this.save();
    c.done && c.done(b);
  }

  // --- calibration: record min/max while the user sweeps every control, then centres ---
  startCalibration() {
    const gp = this.gamepad();
    if (!gp) return false;
    this.calib = { stage: 'sweep', min: [...gp.axes], max: [...gp.axes] };
    return true;
  }
  runCalib(gp) {
    const c = this.calib;
    if (c.stage !== 'sweep') return;
    gp.axes.forEach((v, i) => { c.min[i] = Math.min(c.min[i] ?? v, v); c.max[i] = Math.max(c.max[i] ?? v, v); });
  }
  finishCalibration() {
    const gp = this.gamepad();
    if (!gp || !this.calib) { this.calib = null; return; }
    const p = this.profile(gp);
    const c = this.calib;
    gp.axes.forEach((v, i) => {
      const mn = c.min[i], mx = c.max[i];
      if (mx - mn < 0.2) return; // axis not moved: keep previous
      p.cal[i] = { min: mn, max: mx, center: Math.max(mn, Math.min(mx, v)) };
    });
    this.calib = null;
    this.save();
  }
}
