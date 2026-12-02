// AI driver: a simple, aggressive attack loop aimed at the player's robot.
//
//   SPIN-UP  weapon on; turn to face the player; back away if the player gets close
//      ↓ (weapon at attack speed, or no weapon)
//   AIM      turn in place toward where the player WILL be (lead from its velocity)
//      ↓ (pointed within tolerance)
//   CHARGE   full throttle at the player, steering to stay on target
//      ↓ (landed a hit / missed and overshot / charged too long)
//   BACK-OFF reverse briefly to re-open distance, then repeat
//
// UNSTICK kicks in whenever the bot is pinned (e.g. against a wall) for more than a second.
// The AI only outputs the same tank commands a human would, so it obeys exactly the same
// drivetrain, traction, battery and gyro physics.
import { qrot } from './sim/vec.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class AIDriver {
  constructor(sim, robot, S) {
    this.sim = sim; this.robot = robot; this.S = S;
    this.state = 'spinup';
    this.t = 0;          // time in current state
    this.stuckT = 0;
    this.cmd = { l: 0, r: 0 };
    this.noise = 0; this.noiseT = 0;
    this.turnDir = Math.random() < 0.5 ? -1 : 1;
  }

  set(state) { this.state = state; this.t = 0; }

  // difficulty-dependent parameters (d: 0 = pushover, 1 = brutal)
  params() {
    const d = this.S.match.aiDifficulty;
    return {
      maxThr: 0.5 + 0.5 * d,
      aimTol: 0.38 - 0.22 * d,          // rad: how well lined-up before charging
      ready: 0.85 - 0.3 * d,            // weapon fraction needed before attacking
      backoff: 0.65 - 0.35 * d,         // s of reverse after a hit
      lead: 0.3 + 0.7 * d,              // how much it leads a moving target
      tau: 0.05 - 0.03 * d,             // command smoothing (s)
      yawMax: 5 + 7 * d,                // rad/s: how fast it is willing to spin to aim
      noise: (1 - d) * 0.22,            // aim wobble (rad)
      chargeMax: 1.6 + 1.2 * d,         // s before giving up a charge
    };
  }

  weaponFraction() {
    const r = this.robot;
    if (!r.weapon || !this.S.match.aiWeapons) return 1;
    const P = r.P.weapon;
    const top = (P.kv * Math.max(1, r.battWeapon.V) * 0.9) / P.ratio; // rpm, ~90% of no-load
    return r.tele.wrpm / Math.max(1, top);
  }

  update(dt) {
    const r = this.robot, P = this.params();
    const target = this.sim.player;
    const hasWeapon = !!r.weapon && this.S.match.aiWeapons;
    r.control.weapon = hasWeapon ? 1 : 0;
    if (r.disabled || !target || target.disabled) { this.out(0, 0, dt, P); return; }
    this.t += dt;

    // own pose
    const b = r.body, pos = b.translation(), v = b.linvel(), w = b.angvel();
    const f3 = qrot(b.rotation(), [0, 0, 1]);
    const heading = Math.atan2(f3[0], f3[2]);
    // (auto-invert keeps stick→world turning the same upside-down, so no sign flips needed)
    const yawRate = w.y;
    // target pose + lead
    const tp = target.body.translation(), tv = target.body.linvel();
    let dx = tp.x - pos.x, dz = tp.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const tLead = Math.min(0.6, dist / 4) * P.lead;
    dx += tv.x * tLead; dz += tv.z * tLead;
    // obstacle avoidance: if a box sits on the line to the target, aim beside it instead
    const aimDist = Math.hypot(dx, dz);
    if (aimDist > 0.3) {
      const ux = dx / aimDist, uz = dz / aimDist;
      let best = null;
      for (const bl of this.sim.blocks) {
        const bp = bl.body.translation();
        const rx = bp.x - pos.x, rz = bp.z - pos.z;
        const along = rx * ux + rz * uz, side = rx * uz - rz * ux;
        if (along > 0.05 && along < aimDist - 0.1 && Math.abs(side) < 0.24 && (!best || along < best.along)) best = { along, side, bp };
      }
      if (best) {
        const s = best.side >= 0 ? -1 : 1; // pass on the side away from the box
        dx = best.bp.x + uz * 0.34 * s - pos.x;
        dz = best.bp.z - ux * 0.34 * s - pos.z;
      }
    }
    this.noiseT -= dt;
    if (this.noiseT <= 0) { this.noise = (Math.random() * 2 - 1) * P.noise; this.noiseT = 0.3 + Math.random() * 0.5; }
    // heading error: + means the target is to the robot's left (turn left = right wheel faster)
    const err = wrap(Math.atan2(dx, dz) - heading) + this.noise;
    const speed = Math.hypot(v.x, v.z);
    const wf = this.weaponFraction();

    // Cascaded steering: heading error -> desired yaw rate -> wheel differential.
    // Feed-forward (~35 rad/s of spin per unit of differential) + yaw-rate feedback keeps it from
    // overshooting, because a tank-steered bot can spin far faster than it can stop.
    const steer = (gain, max) => {
      const want = Math.max(-P.yawMax, Math.min(P.yawMax, gain * 4.5 * err));
      return Math.max(-max, Math.min(max, want / 35 + 0.022 * (want - yawRate)));
    };
    let fwd = 0, turn = 0;

    switch (this.state) {
      case 'spinup':
        turn = steer(0.9, 0.45);
        if (dist < 0.55) fwd = -0.5 * P.maxThr; // keep distance until the weapon is up to speed
        if (wf >= P.ready) this.set('aim');
        break;
      case 'aim':
        turn = steer(1.1, 0.55);
        fwd = Math.abs(err) < 0.8 ? 0.25 * P.maxThr : 0;
        if (Math.abs(err) < P.aimTol || this.t > 1.5) this.set('charge');
        break;
      case 'charge':
        fwd = P.maxThr;
        turn = steer(1.4, 0.4);
        if (Math.abs(err) > 1.3 && dist > 0.35) this.set('aim');        // overshot / target dodged
        else if (this.t > P.chargeMax) this.set('backoff');               // charged too long
        break;
      case 'backoff':
        fwd = -0.8 * P.maxThr;
        turn = 0.25 * this.turnDir;
        if (this.t > P.backoff) this.set(hasWeapon && wf < P.ready ? 'spinup' : 'aim');
        break;
      case 'unstick':
        fwd = -0.9; turn = 0.5 * this.turnDir;
        if (this.t > 0.45) this.set('aim');
        break;
    }

    // stuck: pushing hard but not moving (and not just shoving the player in a corner)
    if (Math.abs(fwd) > 0.4 && speed < 0.06) this.stuckT += dt; else this.stuckT = Math.max(0, this.stuckT - 2 * dt);
    const stuckLimit = !hasWeapon && dist < 0.45 ? 2.5 : 1.0; // wedges may legitimately shove for a while
    if (this.stuckT > stuckLimit && this.state !== 'unstick') { this.set('unstick'); this.stuckT = 0; this.turnDir *= -1; }

    this.out(fwd - turn, fwd + turn, dt, P);
  }

  out(l, rr, dt, P) {
    const m = Math.max(1, Math.abs(l), Math.abs(rr));
    l /= m; rr /= m;
    const a = Math.min(1, dt / Math.max(0.01, P ? P.tau : 0.1));
    this.cmd.l += (l - this.cmd.l) * a;
    this.cmd.r += (rr - this.cmd.r) * a;
    this.robot.control.left = this.cmd.l;
    this.robot.control.right = this.cmd.r;
  }

  // called by the app whenever this robot's weapon lands a hit
  onHitGiven(energy, ev) {
    if (energy < 25) return;
    // hit the player (or chewed into a box/wall): back off, re-aim, go again
    if (this.state === 'charge' || this.state === 'aim') { this.set('backoff'); this.turnDir *= -1; }
  }
}
