// Electrical models: LiPo battery (OCV curve + internal resistance + polarization),
// brushless motor (DC-equivalent: back-EMF, winding resistance, no-load losses),
// ESC (duty-cycle drive, current limit, complementary PWM / drag brake / coast),
// and an implicit bus-voltage solve so that heavy loads sag the voltage consistently.

// Resting LiPo cell voltage vs state of charge
const OCV = [
  [0.0, 3.27], [0.05, 3.5], [0.1, 3.6], [0.15, 3.66], [0.2, 3.7], [0.3, 3.75], [0.4, 3.79],
  [0.5, 3.83], [0.6, 3.87], [0.7, 3.92], [0.8, 3.99], [0.9, 4.08], [1.0, 4.2],
];
export function cellOcv(soc) {
  if (soc <= 0) return OCV[0][1] - (0 - soc) * 2;
  if (soc >= 1) return OCV[OCV.length - 1][1];
  for (let i = 1; i < OCV.length; i++) if (soc <= OCV[i][0]) {
    const [s0, v0] = OCV[i - 1], [s1, v1] = OCV[i];
    return v0 + ((soc - s0) / (s1 - s0)) * (v1 - v0);
  }
  return 4.2;
}
export function socFromCellV(v) {
  if (v >= 4.2) return 1;
  if (v <= OCV[0][1]) return 0;
  for (let i = 1; i < OCV.length; i++) if (v <= OCV[i][1]) {
    const [s0, v0] = OCV[i - 1], [s1, v1] = OCV[i];
    return s0 + ((v - v0) / (v1 - v0)) * (s1 - s0);
  }
  return 1;
}

export const KV2KE = (kv) => 60 / (2 * Math.PI * kv); // V per rad/s  (== Kt in N·m/A)

export class Battery {
  constructor(p, packsOverride) {
    this.p = p;
    this.packs = packsOverride ?? p.packs;
    this.soc = socFromCellV(p.startCellV);
    this.vrc = 0; // polarization voltage
    this.mAh = 0;
    this.V = this.ocv();
    this.I = 0;
    this.peakI = 0;
    this.minV = this.V;
    this.energyWh = 0;
  }
  ocv() { return this.p.cells * cellOcv(this.soc); }
  rint() { return (this.p.irCell * 1e-3 * this.p.cells) / this.packs + this.p.wiringR * 1e-3; }
  cellV() { return this.V / this.p.cells; }
  lvcScale() {
    if (!this.p.lvc) return 1;
    const c = this.cellV();
    const t = this.p.lvcCellV;
    return c >= t + 0.15 ? 1 : c <= t ? 0.15 : 0.15 + (0.85 * (c - t)) / 0.15;
  }
  /**
   * Solve the bus voltage for a set of ESC loads.
   * load = { d (signed duty), E (back-EMF, signed), R, lim (A), comp (bool), brake (0..1 drag brake when d==0) }
   * Writes load.Im (motor current) and load.Ib (battery-side current). Returns bus voltage.
   */
  solve(loads, auxCurrent = 0.25) {
    const Voc = this.ocv() - (this.p.polarization ? this.vrc : 0);
    const Ri = this.rint();
    let V = Math.max(0, this.V);
    for (let it = 0; it < 4; it++) {
      let A = 0, B = auxCurrent;
      for (const L of loads) {
        L.Im = motorCurrent(L, V);
        const unlimited = L.mode === 'lin';
        if (unlimited) { A += (L.d * L.d) / L.R; B += (-L.d * L.E) / L.R; }
        else B += battDuty(L, V) * L.Im;
      }
      const Vn = Math.max(0, (Voc - Ri * B) / (1 + Ri * A));
      if (Math.abs(Vn - V) < 1e-4) { V = Vn; break; }
      V = Vn;
    }
    let Ib = auxCurrent;
    for (const L of loads) { L.Im = motorCurrent(L, V); L.Ib = battDuty(L, V) * L.Im; Ib += L.Ib; }
    this.V = V;
    this.I = Ib;
    return V;
  }
  integrate(dt) {
    const capC = (this.p.capacity / 1000) * this.packs * 3600;
    this.soc -= (this.I * dt) / capC;
    this.mAh += (this.I * dt) / 3.6;
    this.energyWh += (this.I * this.V * dt) / 3600;
    if (this.p.polarization) {
      const Rp = (this.p.polR * 1e-3 * this.p.cells) / this.packs;
      this.vrc += (dt * (this.I * Rp - this.vrc)) / this.p.polTau;
    }
    this.peakI = Math.max(this.peakI, this.I);
    this.minV = Math.min(this.minV, this.V);
  }
}

// Motor phase current through an ESC for a given bus voltage.
function motorCurrent(L, V) {
  L.mode = 'lin';
  if (L.dead) { L.mode = 'off'; return 0; }
  if (L.d === 0) {
    L.mode = 'brake';
    if (!L.brake) return 0;
    const I = (-L.E / L.R) * L.brake; // windings shorted through low-side FETs
    return clampI(L, I);
  }
  let I = (L.d * V - L.E) / L.R;
  if (!L.comp) {
    // diode freewheeling: current cannot reverse against the drive direction
    if (L.d > 0 && I < 0) { L.mode = 'off'; return 0; }
    if (L.d < 0 && I > 0) { L.mode = 'off'; return 0; }
  }
  const c = clampI(L, I);
  if (c !== I) L.mode = 'lim';
  return c;
}
// Effective duty seen by the battery. When the ESC current-limits, it does so by reducing the
// PWM duty, so the battery supplies only the motor's electrical power (I²R + E·I), not d·I.
function battDuty(L, V) {
  if (L.mode === 'lin') return L.d;
  if (L.mode !== 'lim' || V < 0.5) return 0;
  const d = (L.Im * L.R + L.E) / V;
  const lim = Math.abs(L.d);
  return d > lim ? lim : d < -lim ? -lim : d;
}
function clampI(L, I) { return I > L.lim ? L.lim : I < -L.lim ? -L.lim : I; }

// Throttle ramp helper (ESC slew-rate limiting)
export function ramp(current, target, rampTime, dt) {
  if (!(rampTime > 0)) return target;
  const step = dt / rampTime;
  if (target > current) return Math.min(target, current + step);
  return Math.max(target, current - step);
}
