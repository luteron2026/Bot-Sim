// Bot-Sim entry point: wires settings, physics, rendering, input, AI and UI together.
import RAPIER from './vendor/rapier.mjs';
import { loadSettings, saveSettings } from './settings.js';
import { Sim } from './sim/sim.js';
import { Renderer, loadRobotAsset } from './render.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { AIDriver } from './ai.js';

class App {
  async init() {
    const status = document.getElementById('loading-status');
    const say = (t) => { if (status) status.textContent = t; };
    if (location.protocol === 'file:') throw new Error('This page was opened as a file. Browsers block modules and controllers on file:// pages. Start a local server instead (see the README): python -m http.server, then open http://localhost:8000');
    say('Loading physics engine…');
    await RAPIER.init();
    this.R = RAPIER;
    this.S = loadSettings();
    say('Loading robot CAD…');
    this.asset = await loadRobotAsset();
    this.input = new Input();
    this.canvas = document.getElementById('view');
    this.renderer = new Renderer(this.canvas, this.S);
    let v = 'driver';
    try { v = localStorage.getItem('botsim.view') || 'driver'; } catch (e) { /* */ }
    this.renderer.setView(v);
    this.match = { state: 'free', timeLeft: 0, countdown: 0 }; // start in free drive
    this.paused = false;
    this.acc = 0;
    this.ui = new UI(this);
    this.input.onChange = () => { if (!this.ui.drawer.classList.contains('hidden') && this.ui.tab === 'controls') this.ui.renderDrawer(); };
    say('Building arena…');
    this.rebuild();
    const onResize = () => this.renderer.resize(window.innerWidth, window.innerHeight);
    window.addEventListener('resize', onResize);
    onResize();
    document.getElementById('loading').remove();
    this.last = performance.now();
    this.frames = 0; this.fpsT = 0; this.fpsVal = 60; this.hudT = 0;
    requestAnimationFrame((t) => this.loop(t));
  }

  // Who/what is in the arena: free drive = just you (+ optional boxes); a match = the chosen opponent.
  roster() {
    const M = this.S.match;
    if (this.match.state === 'free') return { opponents: [], boxes: M.blocks !== false, wood: M.woodBlocks, steel: M.steelBlocks };
    if (M.vs === 'boxes') return { opponents: [], boxes: true, wood: M.vsWood, steel: M.vsSteel };
    const kinds = M.vs === 'all' ? ['clone', 'wedge', 'drum'] : [M.vs];
    const opponents = [];
    for (const k of kinds) for (let i = 0; i < M.oppCount; i++) opponents.push(k);
    // robot matches: no boxes unless explicitly enabled in settings
    return { opponents, boxes: !!M.matchBoxes, wood: M.woodBlocks, steel: M.steelBlocks };
  }

  rebuild() {
    if (this.sim) this.sim.destroy();
    this.sim = new Sim(this.R, this.S, this.asset.json, this.roster());
    this.ais = this.sim.robots.filter((r) => !r.isPlayer).map((r) => { const a = new AIDriver(this.sim, r, this.S); r.ai = a; return a; });
    this.renderer.build(this.sim, this.asset);
    this.renderer.camInit = false;
    this.acc = 0;
    if (this.ui) this.ui.syncTopbar();
    if (this.ui && !this.ui.drawer.classList.contains('hidden')) this.ui.renderDrawer();
  }

  cycleView() {
    const order = this.S.camera.cycle === 'dtc' ? ['driver', 'top', 'chase'] : ['driver', 'top'];
    const i = order.indexOf(this.renderer.view);
    const next = order[(i + 1) % order.length];
    this.renderer.setView(next);
    try { localStorage.setItem('botsim.view', next); } catch (e) { /* */ }
  }
  resetPlayer() { this.sim.player.reset(); }
  // the opponent only matters for the NEXT match; free drive is unaffected
  setOpponent(kind) { this.S.match.vs = kind; saveSettings(this.S); this.ui.syncTopbar(); }
  toggleBlocks() {
    this.S.match.blocks = this.S.match.blocks === false;
    saveSettings(this.S);
    this.ui.syncTopbar();
    if (this.match.state === 'free') this.rebuild(); // the 📦 toggle is for free drive only
  }
  freeDrive() {
    this.match = { state: 'free', timeLeft: 0, countdown: 0 };
    this.paused = false;
    this.ui.hideOverlay();
    this.rebuild();
  }
  setDifficulty(d) { this.S.match.aiDifficulty = d; saveSettings(this.S); }
  togglePause() { this.paused = !this.paused; if (this.paused) this.ui.showOverlay('<h1>PAUSED</h1><p>Press P / Esc or the ▶ button to resume</p>'); else this.ui.hideOverlay(); }

  startMatch() {
    if (this.match.state === 'countdown' || this.match.state === 'fight') { this.endMatch('Match ended'); return; }
    this.ui.toggleDrawer(false);
    this.paused = false;
    this.match = { state: this.S.match.countdown > 0 ? 'countdown' : 'fight', countdown: this.S.match.countdown, timeLeft: this.S.match.duration, vs: this.S.match.vs };
    this.rebuild();
  }
  endMatch(reason) {
    const M = this.match;
    M.state = 'over';
    const rows = this.sim.robots.map((r) => {
      const [su, sf] = this.S.graphics.units === 'metric' ? ['km/h', 3.6] : ['mph', 2.2369];
      return `<tr><td>${r.name}</td><td>${r.disabled ? 'KO' : r.health.toFixed(0) + '%'}</td><td>${r.stats.hitsGiven}</td><td>${r.stats.bestHit.toFixed(0)} J</td><td>${(r.stats.energyDealt / 1000).toFixed(1)} kJ</td><td>${(r.stats.maxSpeed * sf).toFixed(1)} ${su}</td><td>${r.tele.mAh.toFixed(0)} mAh</td></tr>`;
    }).join('');
    this.ui.showOverlay(`<h1>${reason}</h1><table class="summary"><tr><th>Robot</th><th>Health</th><th>Hits</th><th>Best hit</th><th>Total dealt</th><th>Top speed</th><th>Used</th></tr>${rows}</table><p>Enter / ▶ Rematch for another round · F / 🚗 Free drive to go back to driving around</p>`);
    setTimeout(() => { if (this.match.state === 'over') this.ui.hideOverlay(); }, 8000);
  }

  onSettingChanged(sec, k) {
    if (sec === 'graphics' && k === 'pixelRatio') this.renderer.resize(window.innerWidth, window.innerHeight);
    if (sec === 'camera') this.renderer.camInit = false;
  }

  loop(now) {
    const dtReal = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const cmd = this.input.poll(dtReal);
    const e = cmd.edges;
    if (e.view) this.cycleView();
    if (e.reset) this.resetPlayer();
    if (e.start) this.startMatch();   // may rebuild the world...
    if (e.pause) this.togglePause();
    if (e.blocks) this.toggleBlocks(); // ...so only grab the sim after handling these
    if (e.free && this.match.state !== 'free') this.freeDrive();
    const S = this.S, sim = this.sim;

    const p = sim.player;
    const M = this.match;
    const frozen = M.state === 'countdown';
    const aiOff = frozen || M.state === 'over'; // opponents stand down once the match is decided
    p.control.left = frozen ? 0 : cmd.left;
    p.control.right = frozen ? 0 : cmd.right;
    p.control.weapon = frozen ? 0 : cmd.weapon;
    p.control.invertSwitch = cmd.invertSwitch;
    p.autoInvert = cmd.autoInvert;

    let steps = 0, physMs = 0;
    if (!this.paused) {
      const t0 = performance.now();
      const simDt = dtReal * S.physics.timeScale;
      if (M.state === 'countdown') {
        M.countdown -= dtReal;
        const n = Math.ceil(M.countdown);
        this.ui.showOverlay(`<h1 class="count">${n > 0 ? n : 'FIGHT!'}</h1>`);
        if (M.countdown <= 0) { M.state = 'fight'; setTimeout(() => { if (this.match.state === 'fight') this.ui.hideOverlay(); }, 600); }
      }
      for (const a of this.ais) {
        if (aiOff) { a.robot.control.left = a.robot.control.right = a.robot.control.weapon = 0; continue; }
        a.update(simDt);
      }
      this.acc += simDt;
      const maxSteps = Math.ceil(0.04 / sim.dt);
      while (this.acc >= sim.dt && steps < maxSteps) { sim.step(); this.acc -= sim.dt; steps++; }
      if (steps >= maxSteps) this.acc = 0; // can't keep up: run slower than real time rather than spiral
      sim.sanitize();
      if (M.state === 'fight') {
        M.timeLeft -= steps * sim.dt;
        const enemies = sim.robots.filter((r) => !r.isPlayer);
        if (M.timeLeft <= 0) this.endMatch('Time!');
        else if (p.disabled) this.endMatch('Knocked out!');
        else if (enemies.length && enemies.every((r) => r.disabled)) this.endMatch('Victory: KO!');
      }
      physMs = performance.now() - t0;
    }

    // events -> sparks, popups, AI reactions
    for (const ev of sim.events) {
      if (ev.energy > 0.5) this.renderer.emitSparks(ev.pos, Math.min(80, 6 + Math.sqrt(ev.energy) * 1.5), ev.energy, ev.normal);
      if (S.match.hitPopups && ev.energy > (ev.staticHit ? 150 : 15)) this.ui.popup(ev);
      if (ev.attacker.ai) ev.attacker.ai.onHitGiven(ev.energy, ev);
    }
    sim.events.length = 0;

    const r = this.renderer;
    r.sync(sim);
    r.updateCamera(sim, dtReal);
    r.updateSparks(dtReal * S.physics.timeScale);
    r.render();
    this.ui.updatePopups(dtReal, r);

    this.frames++; this.fpsT += dtReal;
    if (this.fpsT > 0.5) { this.fpsVal = this.frames / this.fpsT; this.frames = 0; this.fpsT = 0; }
    this.hudT += dtReal;
    if (this.hudT > 0.05) { this.hudT = 0; this.ui.updateHud(this, cmd, { fps: this.fpsVal, physMs, steps }); this.ui.updateMonitor(cmd); }
    requestAnimationFrame((t) => this.loop(t));
  }
}

const app = new App();
window.botsim = app;
app.init().catch((err) => {
  console.error(err);
  const s = document.getElementById('loading-status');
  if (s) { s.textContent = 'Error: ' + err.message; s.classList.add('err'); }
});
