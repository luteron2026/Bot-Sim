// DOM UI: HUD, settings drawer (auto-generated from the schema), controller mapping,
// calibration wizard, overlays and hit popups.
import { SCHEMA, DIMS, fmt, saveSettings, defaults, BAR_DENSITY } from './settings.js';
import { FUNCS } from './input.js';

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};

export class UI {
  constructor(app) {
    this.app = app;
    this.S = app.S;
    this.pending = false;
    this.tab = 'controls';
    try { this.tab = localStorage.getItem('botsim.tab') || 'controls'; } catch (e) { /* ignore */ }
    this.popups = [];
    this.buildChrome();
  }

  units() { return this.S.graphics.units; }
  speedStr(v) { const [u, f] = DIMS.speed[this.units()]; return `${(Math.abs(v) * f).toFixed(1)}<small>${u}</small>`; }

  buildChrome() {
    const app = this.app;
    // top bar
    this.viewBtn = el('button', { class: 'btn', title: 'Toggle camera view (V or mapped button)', onclick: () => app.cycleView() }, '🎥 Driver view');
    this.matchBtn = el('button', { class: 'btn primary', title: 'Start a timed match (Enter)', onclick: () => app.startMatch() }, '▶ Start match');
    this.pauseBtn = el('button', { class: 'btn', title: 'Pause (P / Esc)', onclick: () => app.togglePause() }, '⏸');
    const resetBtn = el('button', { class: 'btn', title: 'Reset your robot (R)', onclick: () => app.resetPlayer() }, '↺ Reset bot');
    const setBtn = el('button', { class: 'btn', title: 'Settings & controller mapping', onclick: () => this.toggleDrawer() }, '⚙ Settings');
    // one-click opponent + difficulty pickers
    const M = this.S.match;
    this.oppSel = el('select', { class: 'btn sel', title: 'Opponent for the next match (press Start match)', onchange: (e) => app.setOpponent(e.target.value) },
      [['clone', '⚔ vs Clone'], ['wedge', '⚔ vs Wedge'], ['drum', '⚔ vs Drum'], ['all', '⚔ vs All 3'], ['boxes', '⚔ vs Boxes']].map(([v, l]) => el('option', { value: v, selected: v === M.vs }, l)));
    const d = M.aiDifficulty;
    const diffNow = d < 0.35 ? '0.2' : d < 0.65 ? '0.5' : d < 0.9 ? '0.8' : '1';
    this.diffSel = el('select', { class: 'btn sel', title: 'AI difficulty', onchange: (e) => app.setDifficulty(+e.target.value) },
      [['0.2', 'Easy'], ['0.5', 'Medium'], ['0.8', 'Hard'], ['1', 'Brutal']].map(([v, l]) => el('option', { value: v, selected: v === diffNow }, l)));
    this.blocksBtn = el('button', { class: 'btn', title: 'Boxes in free drive on or off (B)', onclick: () => app.toggleBlocks() }, '📦 Boxes');
    this.freeBtn = el('button', { class: 'btn', title: 'Back to free drive (F)', onclick: () => app.freeDrive() }, '🚗 Free drive');
    const sep = el('span', { class: 'sep' });
    this.topbar = el('div', { class: 'topbar' }, el('div', { class: 'brand' }, 'BOT-SIM'), this.viewBtn, resetBtn, this.blocksBtn, sep, this.oppSel, this.diffSel, this.matchBtn, this.freeBtn, this.pauseBtn, setBtn);
    document.body.append(this.topbar);

    // HUD
    this.hud = el('div', { class: 'hud' });
    this.timer = el('div', { class: 'timer' }, '');
    this.chips = el('div', { class: 'chips' });
    this.hpBars = el('div', { class: 'hpbars' });
    this.adv = el('div', { class: 'adv' });
    this.fps = el('div', { class: 'fps' });
    document.body.append(this.hud, this.timer, this.chips, this.hpBars, this.adv, this.fps);
    this.overlay = el('div', { class: 'overlay hidden' });
    this.popLayer = el('div', { class: 'poplayer' });
    document.body.append(this.overlay, this.popLayer);

    // drawer
    this.drawer = el('div', { class: 'drawer hidden' });
    document.body.append(this.drawer);
    this.renderDrawer();
  }

  syncTopbar() {
    if (this.blocksBtn) { const on = this.S.match.blocks !== false; this.blocksBtn.textContent = on ? '📦 Boxes: on' : '📦 Boxes: off'; this.blocksBtn.classList.toggle('dim-off', !on); }
    if (this.oppSel) this.oppSel.value = this.S.match.vs;
    if (this.diffSel) this.diffSel.disabled = this.S.match.vs === 'boxes';
    const d = this.S.match.aiDifficulty;
    if (this.diffSel) this.diffSel.value = d < 0.35 ? '0.2' : d < 0.65 ? '0.5' : d < 0.9 ? '0.8' : '1';
  }

  toggleDrawer(force) {
    const show = force ?? this.drawer.classList.contains('hidden');
    this.drawer.classList.toggle('hidden', !show);
    if (show) this.renderDrawer();
  }

  // ------------------------------------------------------------------ drawer / settings
  renderDrawer() {
    const d = this.drawer;
    d.innerHTML = '';
    const tabs = [['controls', '🎮 Controls'], ...SCHEMA.map((s) => [s.id, s.label]), ['data', '💾 Save / load']];
    const nav = el('div', { class: 'tabs' }, tabs.map(([id, label]) => el('button', { class: 'tab' + (this.tab === id ? ' on' : ''), onclick: () => { this.tab = id; try { localStorage.setItem('botsim.tab', id); } catch (e) { /* */ } this.renderDrawer(); } }, label)));
    const head = el('div', { class: 'drawer-head' },
      el('div', { class: 'drawer-title' }, 'Settings'),
      this.applyBtn = el('button', { class: 'btn primary' + (this.pending ? '' : ' dim'), onclick: () => { this.pending = false; this.app.rebuild(); this.renderDrawer(); } }, this.pending ? '⟳ Apply & restart (changes pending)' : '⟳ Restart arena'),
      el('button', { class: 'btn', onclick: () => this.toggleDrawer(false) }, '✕'));
    const body = el('div', { class: 'drawer-body' });
    d.append(head, nav, body);
    if (this.tab === 'controls') this.renderControls(body);
    else if (this.tab === 'data') this.renderData(body);
    else this.renderSection(body, SCHEMA.find((s) => s.id === this.tab));
  }

  renderSection(body, sec) {
    if (!sec) return;
    if (sec.id === 'robot') body.append(this.statsBox());
    if (sec.id === 'weapon' || sec.id === 'drive') body.append(this.statsBox(sec.id));
    const list = el('div', { class: 'form' });
    for (const it of sec.items) list.append(this.field(sec.id, it));
    body.append(list);
    body.append(el('div', { class: 'row-actions' },
      el('button', { class: 'btn', onclick: () => { const def = defaults()[sec.id]; Object.assign(this.S[sec.id], def); saveSettings(this.S); this.pending = true; this.renderDrawer(); } }, 'Reset this tab to defaults')));
  }

  field(secId, it) {
    const S = this.S, units = this.units();
    const value = S[secId][it.k];
    const label = el('label', { class: 'f-label', title: it.help || '' }, it.label, it.restart ? el('span', { class: 'restart', title: 'Takes effect after Apply & restart' }, '⟳') : null, it.help ? el('span', { class: 'help', title: it.help }, 'ⓘ') : null);
    let ctrl;
    const commit = (v) => {
      S[secId][it.k] = v;
      if (secId === 'robot' && it.k === 'barMaterial' && v !== 'custom') S.robot.barDensity = BAR_DENSITY[v];
      saveSettings(S);
      if (it.restart) { this.pending = true; this.applyBtn.className = 'btn primary'; this.applyBtn.textContent = '⟳ Apply & restart (changes pending)'; }
      this.app.onSettingChanged(secId, it.k);
    };
    if (it.type === 'bool') {
      ctrl = el('input', { type: 'checkbox', checked: !!value, onchange: (e) => commit(e.target.checked) });
    } else if (it.type === 'select') {
      ctrl = el('select', { onchange: (e) => { commit(e.target.value); if (it.k === 'units') this.renderDrawer(); } }, it.options.map(([v, l]) => el('option', { value: v, selected: v === value }, l)));
    } else {
      const f = fmt(value, it, units);
      const factor = f.factor;
      const step = it.step * factor;
      const num = el('input', { type: 'number', value: f.value, step: +step.toPrecision(3), min: +(it.min * factor).toPrecision(6), max: +(it.max * factor).toPrecision(6) });
      const rng = el('input', { type: 'range', value: value, step: it.step, min: it.min, max: it.max });
      num.addEventListener('change', () => { let v = parseFloat(num.value) / factor; if (!Number.isFinite(v)) return; v = Math.max(it.min, Math.min(it.max, v)); rng.value = v; commit(v); });
      rng.addEventListener('input', () => { const v = parseFloat(rng.value); num.value = +(v * factor).toPrecision(5); commit(v); });
      ctrl = el('div', { class: 'numrow' }, rng, num, el('span', { class: 'unit' }, f.unit));
    }
    return el('div', { class: 'f' }, label, ctrl);
  }

  statsBox(kind) {
    const sim = this.app.sim;
    if (!sim) return el('div');
    const sp = sim.playerSpec, S = this.S, U = this.units();
    const m = fmt(sp.mass, { dim: 'mass' }, U), cad = fmt(sp.cadMass, { dim: 'mass' }, U);
    const L = (v) => { const f = fmt(v, { dim: 'length' }, U); return `${f.value} ${f.unit}`; };
    const nomV = S.battery.cells * 3.7, fullV = S.battery.cells * S.battery.startCellV;
    const wFree = (V) => (S.weapon.kv * V) / S.weapon.ratio;
    const Iw = sp.weapon.I + sp.weapon.Imotor * S.weapon.ratio ** 2;
    const KE = (rpm) => 0.5 * Iw * ((rpm * 2 * Math.PI) / 60) ** 2;
    const topSpeed = (V) => ((S.drive.kv * V) / S.drive.ratio) * Math.PI * S.drive.wheelDia / 60;
    const tip = (rpm) => ((rpm * 2 * Math.PI) / 60) * sp.weapon.radius;
    const spd = (v) => this.speedStr(v).replace(/<\/?small>/g, ' ');
    const rows = [];
    if (!kind) {
      rows.push(['Simulated mass', `${m.value} ${m.unit}`], ['CAD-estimated mass (before matching)', `${cad.value} ${cad.unit}`]);
      if (S.robot.massMatch === 'scale') rows.push(['Structure density scale applied', `×${sp.structScale.toFixed(2)}`]);
      if (sp.ballast > 0) rows.push(['Ballast added at CG', `${(sp.ballast * 1000).toFixed(0)} g`]);
      rows.push(['CG used by physics, from axle (X left, Y up, Z fwd)', sp.com.map(L).join(', ')]);
      if (sp.cadCom && sp.com.some((v, i) => Math.abs(v - sp.cadCom[i]) > 1e-6)) rows.push(['CG from CAD before your shift', sp.cadCom.map(L).join(', ')]);
      rows.push(['CG height above floor (level, unloaded tires)', L(sp.com[1] + S.drive.wheelDia / 2)], ['CG ahead of wheel axle', L(sp.com[2])]);
      rows.push(['Chassis principal inertia', sp.principal.map((v) => v.toExponential(2)).join(', ') + ' kg·m²']);
    }
    if (!kind || kind === 'weapon') {
      rows.push(['Weapon rotor MOI (bar+pulley+hardware)', `${sp.weapon.I.toExponential(3)} kg·m²`], ['+ motor bell reflected', `${(sp.weapon.Imotor * S.weapon.ratio ** 2).toExponential(2)} kg·m²`]);
      rows.push(['Bar mass', `${(sp.weapon.barMass * 1000).toFixed(0)} g`], ['Tip radius', L(sp.weapon.radius)]);
      rows.push(['No-load weapon speed @ nominal / full pack', `${wFree(nomV).toFixed(0)} / ${wFree(fullV).toFixed(0)} rpm`]);
      rows.push(['Stored energy @ 10,434 rpm', `${KE(10434).toFixed(0)} J`], ['Tip speed @ 10,434 rpm', spd(tip(10434))]);
    }
    if (!kind || kind === 'drive') {
      rows.push(['Theoretical top speed @ nominal (no losses)', spd(topSpeed(nomV))], ['Theoretical top speed @ full pack', spd(topSpeed(fullV))]);
      const stall = (S.drive.escLimit * 60 / (2 * Math.PI * S.drive.kv)) * S.drive.ratio * S.drive.gearEff / (S.drive.wheelDia / 2);
      rows.push(['Wheel thrust at ESC current limit (per side)', `${stall.toFixed(0)} N vs. traction ≈ ${(S.tires.muStatic * sp.mass * 9.81 / 2).toFixed(0)} N`]);
    }
    return el('div', { class: 'stats' }, el('div', { class: 'stats-title' }, kind ? 'Computed' : 'Computed from your CAD + settings'), el('table', {}, rows.map(([a, b]) => el('tr', {}, el('td', {}, a), el('td', {}, b)))));
  }

  renderData(body) {
    const S = this.S, input = this.app.input;
    const ta = el('textarea', { class: 'json', rows: 14 });
    ta.value = JSON.stringify({ settings: S, controls: input.store }, null, 1);
    body.append(
      el('p', {}, 'Everything (settings and controller mappings) is saved in this browser automatically. Use this to back it up or move it to another computer.'),
      ta,
      el('div', { class: 'row-actions' },
        el('button', { class: 'btn', onclick: () => { ta.select(); navigator.clipboard?.writeText(ta.value); } }, 'Copy'),
        el('button', { class: 'btn', onclick: () => { const blob = new Blob([ta.value], { type: 'application/json' }); const a = el('a', { href: URL.createObjectURL(blob), download: 'botsim-settings.json' }); a.click(); } }, 'Download file'),
        el('button', { class: 'btn', onclick: () => {
          try {
            const j = JSON.parse(ta.value);
            if (j.settings) for (const sec of Object.keys(S)) if (j.settings[sec]) Object.assign(S[sec], j.settings[sec]);
            if (j.controls) { Object.assign(input.store, j.controls); input.save(); }
            saveSettings(S); this.app.rebuild(); this.renderDrawer();
          } catch (e) { alert('Invalid JSON: ' + e.message); }
        } }, 'Import from box'),
        el('button', { class: 'btn danger', onclick: () => { if (confirm('Reset ALL settings to defaults? (controller mappings are kept)')) { const d = defaults(); for (const k of Object.keys(d)) S[k] = d[k]; this.app.S = S; saveSettings(S); this.app.rebuild(); this.renderDrawer(); } } }, 'Reset all settings')),
    );
  }

  // ------------------------------------------------------------------ controls tab
  renderControls(body) {
    const input = this.app.input;
    const pads = input.gamepads();
    const gp = input.gamepad();
    const p = gp ? input.profile(gp) : null;
    body.append(el('div', { class: 'note' }, gp ? '' : 'No controller detected yet. Plug in your transmitter/controller (USB joystick mode) and move a stick or press a button. Browsers only expose a controller after it has been touched, and only on http://localhost or https:// pages.'));
    if (pads.length) {
      body.append(el('div', { class: 'f' }, el('label', { class: 'f-label' }, 'Active controller'),
        el('select', { onchange: (e) => { input.selectGamepad(+e.target.value); this.renderDrawer(); } }, pads.map((g) => el('option', { value: g.index, selected: gp && g.index === gp.index }, `#${g.index}: ${g.id.slice(0, 60)}`)))));
    }
    if (p) {
      // live monitor
      this.monitor = el('div', { class: 'monitor' });
      body.append(el('h4', {}, 'Live input'), this.monitor);
      // calibration
      const calBox = el('div', { class: 'cal' });
      const calBtn = el('button', { class: 'btn', onclick: () => {
        if (!input.calib) { input.startCalibration(); calBtn.textContent = '✓ Finish (sticks centred)'; calMsg.textContent = 'Move EVERY stick, slider, knob and switch through its full travel a few times. Then centre the self-centring sticks, leave everything else where it rests, and click Finish.'; }
        else { input.finishCalibration(); calBtn.textContent = 'Calibrate axes'; calMsg.textContent = 'Calibration saved for this controller.'; }
      } }, input.calib ? '✓ Finish (sticks centred)' : 'Calibrate axes');
      const calMsg = el('span', { class: 'muted' }, Object.keys(p.cal).length ? `Calibrated axes: ${Object.keys(p.cal).join(', ')}` : 'Not calibrated (assuming −1…+1 with centre 0). Recommended for RC transmitters.');
      calBox.append(calBtn, calMsg);
      body.append(el('h4', {}, 'Calibration'), calBox);

      // guided mapping wizard
      body.append(el('h4', {}, 'Quick setup'), this.wizardBox(p));
      // mixing
      const mix = el('div', { class: 'f' }, el('label', { class: 'f-label' }, 'Drive mixing'),
        el('select', { onchange: (e) => { p.mixing = e.target.value; input.save(); this.renderDrawer(); } },
          el('option', { value: 'tank', selected: p.mixing === 'tank' }, 'Tank: one axis per side'),
          el('option', { value: 'arcade', selected: p.mixing === 'arcade' }, 'Arcade: throttle + steering')));
      body.append(el('h4', {}, 'Mapping'), mix);
      const table = el('table', { class: 'binds' });
      for (const f of FUNCS) {
        if (p.mixing === 'tank' && (f.k === 'throttle' || f.k === 'steer')) continue;
        if (p.mixing === 'arcade' && (f.k === 'left' || f.k === 'right')) continue;
        table.append(this.bindRow(p, f));
      }
      body.append(table);
      const sh = (k, label, min, max, step) => {
        const num = el('input', { type: 'number', value: p[k], min, max, step, onchange: (e) => { p[k] = Math.max(min, Math.min(max, parseFloat(e.target.value) || 0)); input.save(); } });
        return el('div', { class: 'f' }, el('label', { class: 'f-label' }, label), num);
      };
      body.append(el('h4', {}, 'Stick shaping'), sh('deadzone', 'Deadzone', 0, 0.5, 0.01), sh('expo', 'Drive expo', 0, 1, 0.05), sh('rate', 'Drive rate', 0.1, 1.5, 0.05));
      if (p.mixing === 'arcade') body.append(sh('steerRate', 'Steering rate', 0.1, 1.5, 0.05), sh('steerExpo', 'Steering expo', 0, 1, 0.05));
      const cb = (k, label) => el('div', { class: 'f' }, el('label', { class: 'f-label' }, label), el('input', { type: 'checkbox', checked: !!p[k], onchange: (e) => { p[k] = e.target.checked; input.save(); } }));
      body.append(el('h4', {}, 'Inversion & motor direction'),
        cb('autoInvert', 'Auto-invert drive when upside-down (gyro on receiver)'),
        el('div', { class: 'muted small' }, 'Manual invert (mapped above) flips the drive on top of auto-invert, like a switch on a real transmitter.'),
        cb('swapSides', 'Swap left / right'), cb('reverseL', 'Reverse left motor'), cb('reverseR', 'Reverse right motor'));
      body.append(el('div', { class: 'row-actions' }, el('button', { class: 'btn danger', onclick: () => { if (confirm('Reset this controller\'s mapping and calibration?')) { input.resetProfile(); this.renderDrawer(); } } }, 'Reset this controller to defaults')));
    }
    // keyboard
    const ks = input.store.keyboard;
    body.append(el('h4', {}, 'Keyboard (fallback)'),
      el('div', { class: 'f' }, el('label', { class: 'f-label' }, 'Keyboard drive'),
        el('select', { onchange: (e) => { ks.mixing = e.target.value; input.save(); this.renderDrawer(); } },
          el('option', { value: 'arcade', selected: ks.mixing === 'arcade' }, 'Arcade: WASD / arrow keys'),
          el('option', { value: 'tank', selected: ks.mixing === 'tank' }, 'Tank: W/S = left, ↑/↓ = right'))),
      el('div', { class: 'f' }, el('label', { class: 'f-label' }, 'Keyboard throttle'), el('input', { type: 'number', min: 0.1, max: 1, step: 0.05, value: ks.scale, onchange: (e) => { ks.scale = Math.max(0.1, Math.min(1, +e.target.value || 1)); input.save(); } })),
      el('div', { class: 'keys' }, el('div', {}, el('b', {}, 'Space'), ' weapon on/off · ', el('b', {}, '1–9, 0'), ' weapon 10–100% · ', el('b', {}, 'Shift'), ' sharper turns (arcade)'),
        el('div', {}, el('b', {}, 'V'), ' view · ', el('b', {}, 'R'), ' reset bot · ', el('b', {}, 'X'), ' manual invert · ', el('b', {}, 'B'), ' boxes on/off · ', el('b', {}, 'Enter'), ' start / end match · ', el('b', {}, 'F'), ' free drive · ', el('b', {}, 'P/Esc'), ' pause')));
  }

  wizardBox(p) {
    const input = this.app.input;
    const box = el('div', { class: 'wizard' });
    const W = this.wizard;
    if (!W) {
      box.append(el('div', { class: 'muted small' }, 'Walks you through every control one at a time: just move the stick / flip the switch it asks for.'),
        el('div', { class: 'row-actions' },
          el('button', { class: 'btn primary', onclick: () => this.startWizard(p, 'tank') }, '🧙 Map tank drive'),
          el('button', { class: 'btn', onclick: () => this.startWizard(p, 'arcade') }, '🧙 Map arcade drive')));
      return box;
    }
    const f = FUNCS.find((x) => x.k === W.list[W.i]);
    box.append(el('div', { class: 'wiz-step' }, `Step ${W.i + 1} of ${W.list.length}: `, el('b', {}, f.label)),
      el('div', { class: 'wiz-prompt' }, f.prompt + (f.k === 'weapon' ? ' (choose proportional / switch type afterwards below)' : '')),
      el('div', { class: 'row-actions' },
        el('button', { class: 'btn', onclick: () => { input.cancelCapture(); this.nextWizard(p); } }, 'Skip'),
        el('button', { class: 'btn danger', onclick: () => { this.wizard = null; input.cancelCapture(); this.renderDrawer(); } }, 'Cancel')));
    return box;
  }
  startWizard(p, mixing) {
    p.mixing = mixing;
    this.app.input.save();
    const drive = mixing === 'tank' ? ['left', 'right'] : ['throttle', 'steer'];
    this.wizard = { list: [...drive, 'weapon', 'invert', 'view', 'reset', 'start', 'pause'], i: -1 };
    this.nextWizard(p);
  }
  nextWizard(p) {
    const W = this.wizard;
    if (!W) return;
    W.i++;
    if (W.i >= W.list.length) { this.wizard = null; this.renderDrawer(); return; }
    this.renderDrawer();
    const k = W.list[W.i];
    // small delay so the previous control can return to rest
    setTimeout(() => {
      if (this.wizard !== W) return;
      this.app.input.startCapture(k, (res, err) => { if (this.wizard !== W || err === 'cancelled') return; this.nextWizard(p); });
    }, 700);
  }

  srcText(b) {
    if (!b || b.type === 'none') return '— unbound —';
    return `${b.type === 'axis' ? 'Axis' : 'Button'} ${b.index}${b.invert ? ' (reversed)' : ''}`;
  }

  bindRow(p, f) {
    const input = this.app.input;
    const b = p.bind[f.k];
    const src = el('span', { class: 'src' }, this.srcText(b));
    const bindBtn = el('button', { class: 'btn small', onclick: () => {
      src.textContent = '… ' + f.prompt;
      src.classList.add('waiting');
      bindBtn.disabled = true;
      input.startCapture(f.k, (res, err) => { src.classList.remove('waiting'); bindBtn.disabled = false; src.textContent = res ? this.srcText(res) : (err || 'cancelled'); setTimeout(() => this.renderDrawer(), 500); });
    } }, 'Bind');
    const inv = el('label', { class: 'mini' }, el('input', { type: 'checkbox', checked: !!b.invert, onchange: (e) => { b.invert = e.target.checked; input.save(); src.textContent = this.srcText(b); } }), 'reverse');
    const clr = el('button', { class: 'btn small', title: 'Unbind', onclick: () => { p.bind[f.k] = { ...b, type: 'none' }; input.save(); this.renderDrawer(); } }, '✕');
    const extra = el('div', { class: 'bind-extra' });
    if (f.kind === 'weapon') {
      extra.append(el('select', { onchange: (e) => { b.mode = e.target.value; input.save(); this.renderDrawer(); } },
        [['axis', 'Proportional (stick / slider / knob)'], ['switch2', '2-position switch: off / on'], ['switch3', '3-position switch: off / mid / full'], ['momentary', 'Momentary button (hold)'], ['toggle', 'Toggle button (press on/off)']].map(([v, l]) => el('option', { value: v, selected: b.mode === v }, l))));
      extra.append(el('label', { class: 'mini' }, 'max %', el('input', { type: 'number', min: 5, max: 100, step: 5, value: Math.round((b.max ?? 1) * 100), onchange: (e) => { b.max = Math.max(0.05, Math.min(1, (+e.target.value || 100) / 100)); input.save(); } })));
      if (b.mode === 'switch3') {
        b.levels ||= [0, 0.5, 1];
        extra.append(el('label', { class: 'mini' }, 'mid %', el('input', { type: 'number', min: 0, max: 100, step: 5, value: Math.round(b.levels[1] * 100), onchange: (e) => { b.levels[1] = Math.max(0, Math.min(1, (+e.target.value || 0) / 100)); input.save(); } })));
      }
    }
    if (f.k === 'invert') {
      extra.append(el('select', { onchange: (e) => { b.mode = e.target.value; input.save(); } },
        el('option', { value: 'toggle', selected: b.mode !== 'switch' }, 'Button toggles invert'),
        el('option', { value: 'switch', selected: b.mode === 'switch' }, 'Switch position = invert state')));
    }
    return el('tr', {}, el('td', { class: 'fn' }, f.label), el('td', {}, src, extra), el('td', { class: 'acts' }, bindBtn, inv, clr));
  }

  updateMonitor(cmd) {
    if (!this.monitor || !this.monitor.isConnected) return;
    const gp = this.app.input.gamepad();
    if (!gp) return;
    const p = this.app.input.profile(gp);
    let html = '<div class="axes">';
    gp.axes.forEach((v, i) => {
      const n = this.app.input.axisBi(gp, p, i);
      html += `<div class="ax"><span>A${i}</span><div class="bar"><i style="left:${50 + Math.min(0, n) * 50}%;width:${Math.abs(n) * 50}%"></i></div><em>${v.toFixed(2)}</em></div>`;
    });
    html += '</div><div class="btns">';
    gp.buttons.forEach((b, i) => { html += `<span class="${b.pressed ? 'on' : ''}">${i}</span>`; });
    html += '</div>';
    html += `<div class="outs">Output → L <b>${(cmd.left * 100).toFixed(0)}%</b> · R <b>${(cmd.right * 100).toFixed(0)}%</b> · Weapon <b>${(cmd.weapon * 100).toFixed(0)}%</b> · Invert sw <b>${cmd.invertSwitch ? 'ON' : 'off'}</b></div>`;
    this.monitor.innerHTML = html;
  }

  // ------------------------------------------------------------------ HUD
  updateHud(app, cmd, frameInfo) {
    const sim = app.sim, r = sim.player, T = r.tele, S = this.S;
    const V = T.V, cells = S.battery.cells;
    const wpct = r.weapon ? Math.min(1, T.wrpm / 11500) : 0;
    const sep = r.battWeapon !== r.battDrive;
    this.hud.innerHTML = `
      <div class="big"><label>Speed</label><div>${this.speedStr(T.hspeed)}</div></div>
      <div class="big"><label>Weapon</label><div>${T.wrpm.toFixed(0)}<small>rpm</small></div><div class="wbar"><i style="width:${(wpct * 100).toFixed(1)}%"></i></div></div>
      <div class="row"><label>Battery</label><span class="${V / cells < 3.3 ? 'warn' : ''}">${V.toFixed(2)} V</span><em>${(V / cells).toFixed(2)} V/cell</em></div>
      ${sep ? `<div class="row"><label>Weapon pack</label><span>${T.Vw.toFixed(2)} V</span><em>${(T.Vw / cells).toFixed(2)} V/cell</em></div>` : ''}
      <div class="row"><label>Used</label><span>${T.mAh.toFixed(0)} mAh</span><em>of ${S.battery.capacity * S.battery.packs}</em></div>`;
    // chips
    const chips = [];
    chips.push(cmd.source === 'gamepad' && cmd.gp ? `🎮 ${cmd.gp.id.slice(0, 28)}` : app.input.gamepad() ? '🎮 controller idle · ⌨ keyboard' : '⌨ keyboard');
    chips.push({ driver: 'Driver\'s box', top: 'Top-down', chase: 'Chase' }[app.renderer.view]);
    if (r.upsideDown) chips.push('<b class="warn">UPSIDE-DOWN</b>');
    if (r.inverted) chips.push('<b>DRIVE INVERTED</b>');
    if (cmd.invertSwitch) chips.push('invert sw ON');
    if (S.physics.timeScale < 1) chips.push(`slow-mo ×${S.physics.timeScale}`);
    if (r.weapon && r.weapon.dead) chips.push('<b class="warn">WEAPON DEAD</b>');
    for (const w of r.wheels) if (w.dead) chips.push(`<b class="warn">${w.side} DRIVE DEAD</b>`);
    if (r.disabled) chips.push('<b class="warn">KNOCKED OUT</b>');
    this.chips.innerHTML = chips.map((c) => `<span>${c}</span>`).join('');
    // timer
    const M = app.match;
    // match clock: only shown once a match has started, always just below the top bar
    if (M.state === 'free') this.timer.innerHTML = '';
    else {
      const tl = Math.max(0, M.timeLeft);
      const vsName = { clone: 'Clone', wedge: 'Wedge', drum: 'Drum', all: 'All 3', boxes: 'Boxes' }[M.vs] || '';
      const label = M.state === 'countdown' ? 'Get ready' : M.state === 'over' ? 'Final' : 'Match';
      const html = `<div class="t-label">${label}${vsName ? ' · vs ' + vsName : ''}</div><div class="t-time">${Math.floor(tl / 60)}:${String(Math.floor(tl % 60)).padStart(2, '0')}</div>`;
      if (html !== this.timerHtml) { this.timer.innerHTML = html; this.timerHtml = html; }
      this.timer.classList.toggle('low', tl < 10 && M.state === 'fight');
      this.timer.classList.toggle('over', M.state === 'over');
      this.timer.style.top = Math.round(this.topbar.getBoundingClientRect().bottom + 8) + 'px';
    }
    if (M.state === 'free') this.timerHtml = '';
    // health bars
    const dm = S.match.damage;
    if (dm !== 'off') {
      this.hpBars.innerHTML = sim.robots.map((o) => {
        const comps = (dm === 'components' || dm === 'both') ? `<em>${o.wheels.map((w) => `${w.side}${Math.round(w.health * 100)}`).join(' ')}${o.weapon ? ` W${Math.round(o.weapon.health * 100)}` : ''}</em>` : '';
        const hp = (dm === 'hp' || dm === 'both') ? `<div class="hp"><i style="width:${o.health}%"></i></div>` : '';
        return `<div class="hprow ${o.isPlayer ? 'me' : ''}"><span>${o.name}</span>${hp}${comps}</div>`;
      }).join('');
    } else this.hpBars.innerHTML = '';
    // advanced
    if (S.graphics.advancedHud) {
      const w = r.wheels;
      this.adv.style.display = '';
      this.adv.innerHTML = `
        <div>Battery current <b>${T.Ibatt.toFixed(1)} A</b> (peak ${r.battDrive.peakI.toFixed(0)} A, min ${r.battDrive.minV.toFixed(2)} V)</div>
        <div>Drive phase current L/R <b>${w.map((x) => x.Im.toFixed(0)).join(' / ')} A</b></div>
        <div>Weapon phase current <b>${r.weapon ? r.weapon.Im.toFixed(0) : 0} A</b> · H = ${T.H.toFixed(2)} N·m·s</div>
        <div>Wheel load L/R <b>${w.map((x) => x.N.toFixed(0)).join(' / ')} N</b> · on wheels <b>${(100 * w.reduce((a, x) => a + x.N, 0) / (r.spec.mass * S.physics.gravity || 1)).toFixed(0)}%</b> (rest on skids/chassis)</div>
        <div>Slip speed L/R <b>${w.map((x) => (x.contact ? x.slip.toFixed(2) : '—')).join(' / ')} m/s</b></div>
        <div>Wheel surface L/R <b>${w.map((x) => this.speedStr(x.w * x.Reff).replace(/<\/?small>/g, '')).join(' / ')}</b></div>
        ${S.drive.thermal ? `<div>Motor temp L/R <b>${w.map((x) => x.temp.toFixed(0)).join(' / ')} °C</b></div>` : ''}
        <div>Energy used <b>${(r.battDrive.energyWh + (r.battWeapon !== r.battDrive ? r.battWeapon.energyWh : 0)).toFixed(2)} Wh</b></div>`;
    } else this.adv.style.display = 'none';
    this.fps.style.display = S.graphics.fps ? '' : 'none';
    if (S.graphics.fps && frameInfo) this.fps.textContent = `${frameInfo.fps.toFixed(0)} fps · physics ${frameInfo.physMs.toFixed(1)} ms/frame · ${frameInfo.steps} steps`;
    this.viewBtn.textContent = { driver: '🎥 Driver view', top: '🗺 Top view', chase: '🎥 Chase view' }[app.renderer.view];
    this.pauseBtn.textContent = app.paused ? '▶' : '⏸';
    this.matchBtn.textContent = M.state === 'free' ? '▶ Start match' : M.state === 'over' ? '▶ Rematch' : '■ End match';
    this.freeBtn.style.display = M.state === 'free' ? 'none' : '';
  }

  // ------------------------------------------------------------------ overlays / popups
  showOverlay(html) { this.overlay.innerHTML = html; this.overlay.classList.remove('hidden'); }
  hideOverlay() { this.overlay.classList.add('hidden'); }

  popup(ev) {
    const U = this.units();
    const [su, sf] = DIMS.speed[U];
    const text = `${ev.energy.toFixed(0)} J${ev.dv ? ` · Δv ${(ev.dv * sf).toFixed(1)} ${su}` : ' · static'} · ${ev.rpmDrop >= 0 ? '−' : '+'}${Math.abs(ev.rpmDrop).toFixed(0)} rpm${ev.bite < 0.999 ? ` · bite ${(ev.bite * 100).toFixed(0)}%` : ''}`;
    const node = el('div', { class: 'pop' + (ev.energy > 800 ? ' huge' : ev.energy > 200 ? ' big' : '') }, text);
    this.popLayer.append(node);
    this.popups.push({ node, pos: ev.pos.slice(), t: 0 });
    if (this.popups.length > 8) { const o = this.popups.shift(); o.node.remove(); }
  }
  updatePopups(dt, renderer) {
    for (const p of this.popups) {
      p.t += dt;
      const s = renderer.project([p.pos[0], p.pos[1] + 0.05 + p.t * 0.08, p.pos[2]]);
      p.node.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`;
      p.node.style.opacity = Math.max(0, 1 - p.t / 1.8);
    }
    while (this.popups.length && this.popups[0].t > 1.8) this.popups.shift().node.remove();
  }
}
