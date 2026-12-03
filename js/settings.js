// Settings schema, defaults and persistence.
// Every physical parameter is stored in SI units internally (kg, m, s, A, V, Ω ...).
// `dim` tells the UI how to convert for display (imperial / metric toggle).

const IN = 0.0254, LB = 0.45359237, FT = 0.3048;

export const DIMS = {
  mass: { imperial: ['lb', 1 / LB], metric: ['kg', 1] },
  length: { imperial: ['in', 1 / IN], metric: ['mm', 1000] },
  small: { imperial: ['in', 1 / IN], metric: ['mm', 1000] },
  arena: { imperial: ['ft', 1 / FT], metric: ['m', 1] },
  speed: { imperial: ['mph', 2.2369363], metric: ['km/h', 3.6] },
  density: { imperial: ['g/cm³', 0.001], metric: ['g/cm³', 0.001] },
};

const SECTIONS = [
  {
    id: 'robot', label: 'Robot & mass', items: [
      { k: 'massTarget', label: 'Total robot mass', dim: 'mass', def: 15 * LB, min: 0.3, max: 30, step: 0.01, restart: true, help: 'Weight-class mass. How the CAD mass is matched to it is set below.' },
      { k: 'massMatch', label: 'Match CAD to target mass by', type: 'select', def: 'scale', restart: true, options: [['scale', 'Scaling structure densities'], ['ballast', 'Adding ballast at the CG'], ['cad', 'Ignoring target (pure CAD estimate)']] },
      { k: 'cgX', label: 'CG adjustment: shift left (+) / right (−)', dim: 'small', def: 0, min: -0.05, max: 0.05, step: 0.0005, restart: true, help: 'Moves the centre of gravity from the CAD-computed location (e.g. to try a different battery position). Inertia about the CG is kept.' },
      { k: 'cgY', label: 'CG adjustment: shift up (+) / down (−)', dim: 'small', def: 0, min: -0.05, max: 0.05, step: 0.0005, restart: true },
      { k: 'cgZ', label: 'CG adjustment: shift forward (+) / back (−)', dim: 'small', def: 0, min: -0.08, max: 0.08, step: 0.0005, restart: true, help: 'Forward puts more weight on the front skid and the weapon end; back makes the bot sit on its rear and wheelie more.' },
      { k: 'barMaterial', label: 'Weapon bar material', type: 'select', def: 'steel', restart: true, options: [['steel', 'Hardened steel (7850 kg/m³)'], ['titanium', 'Titanium Ti-6Al-4V (4430)'], ['aluminum', 'Aluminum 7075 (2810)'], ['custom', 'Custom density ↓']] },
      { k: 'barDensity', label: 'Custom bar density', dim: 'density', def: 7850, min: 500, max: 20000, step: 10, restart: true },
      { k: 'dAluminum', label: 'Chassis plate density', dim: 'density', def: 2700, min: 500, max: 9000, step: 10, restart: true },
      { k: 'dTpu', label: 'TPU (printed, effective) density', dim: 'density', def: 700, min: 100, max: 1300, step: 10, restart: true, help: 'Solid TPU is ~1210 kg/m³; printed parts are lighter depending on infill.' },
      { k: 'dUhmw', label: 'UHMW plate density', dim: 'density', def: 940, min: 500, max: 1500, step: 10, restart: true },
      { k: 'dFasteners', label: 'Fastener density', dim: 'density', def: 7850, min: 1000, max: 9000, step: 10, restart: true },
      { k: 'dRubber', label: 'Wheel rubber density', dim: 'density', def: 1100, min: 300, max: 1600, step: 10, restart: true },
      { k: 'dPulley', label: 'Weapon pulley density', dim: 'density', def: 2700, min: 500, max: 9000, step: 10, restart: true },
      { k: 'mBattery', label: 'Battery pack mass (each)', unit: 'g', def: 257, min: 50, max: 1000, step: 1, restart: true },
      { k: 'mDrive', label: 'Drive motor+gearbox mass (each)', unit: 'g', def: 170, min: 20, max: 1000, step: 1, restart: true },
      { k: 'mWmRotor', label: 'Weapon motor rotor+bell pulley mass', unit: 'g', def: 240, min: 20, max: 1500, step: 1, restart: true },
      { k: 'mWmStator', label: 'Weapon motor stator+windings mass', unit: 'g', def: 200, min: 20, max: 1500, step: 1, restart: true },
      { k: 'mEscDrive', label: 'Drive ESC mass (each)', unit: 'g', def: 25, min: 1, max: 300, step: 1, restart: true },
      { k: 'mEscWeapon', label: 'Weapon ESC mass', unit: 'g', def: 60, min: 1, max: 300, step: 1, restart: true },
      { k: 'mMisc', label: 'Wiring / connectors / receiver mass', unit: 'g', def: 60, min: 0, max: 500, step: 1, restart: true },
      { k: 'invertedDrive', label: 'Driving upside-down', type: 'select', def: 'full', restart: true, options: [['full', 'Fully invertible (wheels protrude top, per CAD)'], ['poor', 'Barely touches: drives very badly inverted'], ['none', 'Not invertible: wheels do not reach the floor']] },
      { k: 'poorInvertGrip', label: '"Drives badly" inverted wheel load factor', unit: '', def: 0.08, min: 0.005, max: 1, step: 0.005, restart: true, help: 'Only used with "Barely touches". Lower = the wheels carry less weight upside-down = worse driving.' },
    ],
  },
  {
    id: 'drive', label: 'Drive train', items: [
      { k: 'kv', label: 'Drive motor KV', unit: 'rpm/V', def: 1360, min: 100, max: 5000, step: 10 },
      { k: 'R', label: 'Motor phase-phase resistance', unit: 'Ω', def: 0.06, min: 0.005, max: 1, step: 0.001 },
      { k: 'I0', label: 'Motor no-load current (@10 V)', unit: 'A', def: 0.9, min: 0, max: 10, step: 0.05 },
      { k: 'rotorInertia', label: 'Motor rotor inertia', unit: 'kg·m²', def: 4.0e-6, min: 0, max: 1e-3, step: 1e-7, help: 'Reflected through the gearbox squared: dominates the drive-train inertia.' },
      { k: 'ratio', label: 'Gear reduction', unit: ':1', def: 19, min: 1, max: 100, step: 0.1 },
      { k: 'gearEff', label: 'Gearbox efficiency', unit: '', def: 0.88, min: 0.3, max: 1, step: 0.01 },
      { k: 'wheelDia', label: 'Wheel diameter (unloaded)', dim: 'length', def: 4 * IN, min: 0.02, max: 0.3, step: 0.0005, restart: true },
      { k: 'escLimit', label: 'Drive ESC current limit (per side)', unit: 'A', def: 80, min: 5, max: 300, step: 1 },
      { k: 'neutral', label: 'ESC behaviour at neutral', type: 'select', def: 'brake', options: [['brake', 'Brake (drag brake)'], ['coast', 'Coast (freewheel)']] },
      { k: 'dragBrake', label: 'Drag-brake strength', unit: '', def: 1.0, min: 0, max: 1, step: 0.05 },
      { k: 'complementary', label: 'Complementary PWM (active braking / regen)', type: 'bool', def: true },
      { k: 'ramp', label: 'Throttle ramp time (0→100%)', unit: 's', def: 0, min: 0, max: 2, step: 0.01 },
      { k: 'maxThrottle', label: 'Max throttle (endpoint)', unit: '', def: 1, min: 0.1, max: 1, step: 0.01 },
      { k: 'thermal', label: 'Motor thermal model (overheat → fail)', type: 'bool', def: false },
      { k: 'thermalMass', label: 'Motor thermal mass', unit: 'J/K', def: 30, min: 1, max: 500, step: 1 },
      { k: 'thermalRes', label: 'Motor thermal resistance to air', unit: 'K/W', def: 4, min: 0.1, max: 50, step: 0.1 },
      { k: 'maxTemp', label: 'Motor failure temperature', unit: '°C', def: 150, min: 60, max: 250, step: 1 },
    ],
  },
  {
    id: 'weapon', label: 'Weapon', items: [
      { k: 'enabled', label: 'Weapon enabled', type: 'bool', def: true },
      { k: 'kv', label: 'Weapon motor KV', unit: 'rpm/V', def: 470, min: 50, max: 5000, step: 1, help: 'Back-solved from 10,434 rpm at 22.2 V nominal, 1:1 belt.' },
      { k: 'R', label: 'Motor phase-phase resistance', unit: 'Ω', def: 0.03, min: 0.003, max: 1, step: 0.001 },
      { k: 'I0', label: 'Motor no-load current (@10 V)', unit: 'A', def: 1.6, min: 0, max: 20, step: 0.1 },
      { k: 'ratio', label: 'Belt ratio (motor rev per weapon rev)', unit: ':1', def: 1.0, min: 0.2, max: 10, step: 0.01 },
      { k: 'beltEff', label: 'Belt efficiency', unit: '', def: 0.95, min: 0.5, max: 1, step: 0.01 },
      { k: 'escLimit', label: 'Weapon ESC current limit', unit: 'A', def: 120, min: 10, max: 400, step: 1 },
      { k: 'ramp', label: 'Spin-up throttle ramp (soft start)', unit: 's', def: 0.3, min: 0, max: 5, step: 0.05 },
      { k: 'release', label: 'When throttle released', type: 'select', def: 'coast', options: [['coast', 'Coast down'], ['brake', 'Active brake']] },
      { k: 'brakeStrength', label: 'Weapon brake strength', unit: '', def: 0.4, min: 0, max: 1, step: 0.05 },
      { k: 'complementary', label: 'Complementary PWM (regen when throttling down)', type: 'bool', def: false },
      { k: 'dir', label: 'Spin direction (seen from above)', type: 'select', def: 'ccw', options: [['ccw', 'Counter-clockwise'], ['cw', 'Clockwise']] },
      { k: 'aeroW', label: 'Aero loss at 10,000 rpm', unit: 'W', def: 110, min: 0, max: 2000, step: 1, help: 'Air drag scales with rpm³ in power.' },
      { k: 'bearingFric', label: 'Bearing / belt drag torque', unit: 'N·m', def: 0.012, min: 0, max: 1, step: 0.001 },
      { k: 'teeth', label: 'Number of impactors (teeth)', unit: '', def: 2, min: 1, max: 4, step: 1 },
      { k: 'transfer', label: 'Impact transfer efficiency', unit: '', def: 0.45, min: 0.05, max: 1, step: 0.01, help: 'Fraction of the ideal rigid-body impulse a full-bite hit delivers. 1.0 = the weapon stops almost dead on every big hit (theoretical maximum); real hits glance off and lose ~30–60 % rpm. Lower = smaller reactions.' },
      { k: 'restitution', label: 'Impact restitution', unit: '', def: 0.1, min: 0, max: 1, step: 0.01, help: 'A steel tooth hitting armour at ~150 m/s is mostly plastic (dents, shears, crushes), so very little bounce.' },
      { k: 'fullBite', label: 'Bite depth for a full hit', dim: 'small', def: 0.006, min: 0.0005, max: 0.05, step: 0.0005 },
      { k: 'impactAngle', label: 'Impact face angle (outward deflection)', unit: '°', def: 12, min: 0, max: 45, step: 1 },
      { k: 'moiOverride', label: 'Rotor MOI override (0 = from CAD)', unit: 'kg·m²', def: 0, min: 0, max: 0.1, step: 0.0001, restart: true },
    ],
  },
  {
    id: 'battery', label: 'Battery', items: [
      { k: 'wiring', label: 'Pack wiring', type: 'select', def: 'parallel', restart: true, options: [['parallel', 'Packs in parallel (shared bus)'], ['separate', 'Separate: pack 1 drive, pack 2 weapon']] },
      { k: 'cells', label: 'Cells in series', unit: 'S', def: 6, min: 1, max: 14, step: 1, restart: true },
      { k: 'packs', label: 'Number of packs', unit: '', def: 2, min: 1, max: 4, step: 1, restart: true },
      { k: 'capacity', label: 'Capacity per pack', unit: 'mAh', def: 1600, min: 100, max: 10000, step: 10, restart: true },
      { k: 'irCell', label: 'Internal resistance per cell', unit: 'mΩ', def: 5.0, min: 0.5, max: 50, step: 0.1, help: 'Real 1600 mAh "180C" packs measure ~4–6 mΩ/cell.' },
      { k: 'wiringR', label: 'Wiring + connector resistance', unit: 'mΩ', def: 4, min: 0, max: 50, step: 0.5 },
      { k: 'startCellV', label: 'Starting cell voltage (resting)', unit: 'V', def: 4.2, min: 3.3, max: 4.35, step: 0.01, restart: true },
      { k: 'polarization', label: 'Polarization (recovering sag) model', type: 'bool', def: true },
      { k: 'polR', label: 'Polarization resistance per cell', unit: 'mΩ', def: 2.5, min: 0, max: 30, step: 0.1 },
      { k: 'polTau', label: 'Polarization time constant', unit: 's', def: 12, min: 0.5, max: 120, step: 0.5 },
      { k: 'lvc', label: 'ESC low-voltage cutoff', type: 'bool', def: false },
      { k: 'lvcCellV', label: 'LVC threshold (loaded, per cell)', unit: 'V', def: 3.0, min: 2.5, max: 3.6, step: 0.05 },
    ],
  },
  {
    id: 'tires', label: 'Tires & traction', items: [
      { k: 'muStatic', label: 'Peak (static) friction µ', unit: '', def: 1.15, min: 0.1, max: 2.5, step: 0.01, help: 'BaneBots 40A compliant rubber on clean plywood.' },
      { k: 'muKinetic', label: 'Sliding friction µ', unit: '', def: 0.92, min: 0.1, max: 2.5, step: 0.01 },
      { k: 'stribeck', label: 'Stick → slide transition speed', dim: 'speed', def: 0.08, min: 0.005, max: 1, step: 0.005 },
      { k: 'radialK', label: 'Tire radial stiffness', unit: 'N/mm', def: 15, min: 1, max: 200, step: 0.5, help: 'Soft 40A compliant wheels squash several mm under load.' },
      { k: 'radialC', label: 'Tire radial damping', unit: 'N·s/m', def: 110, min: 0, max: 2000, step: 5 },
      { k: 'sigma0', label: 'Tread bristle stiffness σ0', unit: '1/m', def: 600, min: 50, max: 5000, step: 10 },
      { k: 'sigma1', label: 'Tread bristle damping σ1', unit: 's/m', def: 2.5, min: 0, max: 20, step: 0.1 },
      { k: 'cx', label: 'Longitudinal slip stiffness (per N load)', unit: '/slip', def: 14, min: 1, max: 60, step: 0.5 },
      { k: 'cy', label: 'Cornering stiffness (per N load)', unit: '/rad', def: 7, min: 1, max: 40, step: 0.5, help: 'Soft compliant wheels have low cornering stiffness: they scrub and squirm in turns.' },
      { k: 'rollRes', label: 'Rolling resistance coefficient', unit: '', def: 0.025, min: 0, max: 0.2, step: 0.001 },
      { k: 'growth', label: 'Centrifugal tire growth at speed', type: 'bool', def: true, help: 'Soft rubber balloons at high rpm (BaneBots: "not intended for high speed").' },
      { k: 'modulus', label: 'Effective tread modulus (for growth)', unit: 'MPa', def: 3.0, min: 0.3, max: 20, step: 0.1 },
    ],
  },
  {
    id: 'arena', label: 'Arena', items: [
      { k: 'size', label: 'Cage size (square)', dim: 'arena', def: 8 * FT, min: 1.2, max: 10, step: 0.01, restart: true },
      { k: 'wallHeight', label: 'Wall height', dim: 'arena', def: 4 * FT, min: 0.3, max: 4, step: 0.01, restart: true },
      { k: 'roof', label: 'Closed roof', type: 'bool', def: true, restart: true },
      { k: 'floor', label: 'Floor surface', type: 'select', def: 'plywood', restart: true, options: [['plywood', 'Plywood / MDF'], ['steel', 'Steel plate'], ['hdpe', 'HDPE'], ['polycarb', 'Polycarbonate']] },
      { k: 'dust', label: 'Floor dust / debris (grip loss)', unit: '0-1', def: 0.1, min: 0, max: 1, step: 0.01 },
      { k: 'seams', label: 'Floor sheet seams', type: 'bool', def: true, restart: true },
      { k: 'seamLip', label: 'Seam lip height', dim: 'small', def: 0.001, min: 0, max: 0.01, step: 0.0001, restart: true },
      { k: 'screws', label: 'Screw heads (seams + perimeter)', type: 'bool', def: true, restart: true },
      { k: 'screwHeight', label: 'Screw head height (domed)', dim: 'small', def: 0.0008, min: 0.0002, max: 0.01, step: 0.0001, restart: true },
      { k: 'screwSpacing', label: 'Screw spacing', dim: 'length', def: FT, min: 0.05, max: 1, step: 0.005, restart: true },
      { k: 'rail', label: 'Steel kick rail at wall base', type: 'bool', def: true, restart: true },
      { k: 'railHeight', label: 'Kick rail height', dim: 'length', def: 3 * IN, min: 0.01, max: 0.3, step: 0.001, restart: true },
      { k: 'wallRestitution', label: 'Wall restitution', unit: '', def: 0.35, min: 0, max: 1, step: 0.01, restart: true },
      { k: 'wallFriction', label: 'Wall friction', unit: '', def: 0.3, min: 0, max: 1.5, step: 0.01, restart: true },
    ],
  },
  {
    id: 'match', label: 'Match & opponents', items: [
      { k: 'duration', label: 'Match length', unit: 's', def: 180, min: 10, max: 1200, step: 5 },
      { k: 'countdown', label: 'Start countdown', unit: 's', def: 3, min: 0, max: 10, step: 1 },
      { k: 'damage', label: 'Damage model', type: 'select', def: 'off', options: [['off', 'Physics only + hit telemetry'], ['hp', 'HP / health bars'], ['components', 'Component damage'], ['both', 'HP + component damage']] },
      { k: 'jPerHp', label: 'Impact energy per HP lost', unit: 'J', def: 40, min: 1, max: 500, step: 1 },
      { k: 'hitPopups', label: 'Show hit telemetry popups', type: 'bool', def: true },
      { k: 'vs', label: 'Match opponent (used when you press Start match)', type: 'select', def: 'clone', options: [['clone', 'Clone of my bot (AI)'], ['wedge', 'Wedge (AI)'], ['drum', 'Drum spinner (AI)'], ['all', 'All three robots (AI)'], ['boxes', 'Boxes (stationary targets)']] },
      { k: 'oppCount', label: 'Robots of each opponent type', unit: '', def: 1, min: 1, max: 4, step: 1 },
      { k: 'vsWood', label: 'vs Boxes match: wood boxes', unit: '', def: 4, min: 0, max: 12, step: 1 },
      { k: 'vsSteel', label: 'vs Boxes match: steel boxes', unit: '', def: 2, min: 0, max: 12, step: 1 },
      { k: 'blocks', label: 'Boxes in free drive', type: 'bool', def: true, help: 'Also: 📦 button in the top bar, or the B key.' },
      { k: 'matchBoxes', label: 'Boxes as obstacles in robot matches', type: 'bool', def: false, help: 'Off by default: robot matches are just you vs. the opponent. vs Boxes matches always have boxes.' },
      { k: 'woodBlocks', label: 'Wood boxes (free drive / robot-match obstacles)', unit: '', def: 2, min: 0, max: 12, step: 1, restart: true },
      { k: 'steelBlocks', label: 'Steel boxes (free drive / robot-match obstacles)', unit: '', def: 1, min: 0, max: 12, step: 1, restart: true },
      { k: 'aiDifficulty', label: 'AI difficulty (pushover → aggressive)', unit: '', def: 0.5, min: 0, max: 1, step: 0.01 },
      { k: 'aiWeapons', label: 'AI uses weapons', type: 'bool', def: true },
    ],
  },
  {
    id: 'physics', label: 'Physics', items: [
      { k: 'rate', label: 'Physics rate', type: 'select', def: '1000', restart: true, options: [['500', '500 Hz (fast PC not needed)'], ['1000', '1000 Hz (recommended)'], ['2000', '2000 Hz (most accurate)']] },
      { k: 'iterations', label: 'Contact solver iterations', unit: '', def: 4, min: 1, max: 16, step: 1, restart: true },
      { k: 'gyro', label: 'Gyroscopic precession (weapon + drive rotors)', type: 'bool', def: true },
      { k: 'gravity', label: 'Gravity', unit: 'm/s²', def: 9.81, min: 0, max: 30, step: 0.01, restart: true },
      { k: 'timeScale', label: 'Time scale (slow motion)', unit: '×', def: 1, min: 0.05, max: 1, step: 0.05 },
      { k: 'chassisFriction', label: 'Chassis / skid friction vs. floor', unit: '', def: 0.3, min: 0, max: 1.5, step: 0.01, restart: true },
    ],
  },
  {
    id: 'graphics', label: 'Graphics & HUD', items: [
      { k: 'units', label: 'Units', type: 'select', def: 'imperial', options: [['imperial', 'Imperial (mph, in, lb)'], ['metric', 'Metric (km/h, mm, kg)']] },
      { k: 'model', label: 'Robot model', type: 'select', def: 'cad', restart: true, options: [['cad', 'Full CAD mesh'], ['simple', 'Simplified blocks (fastest)']] },
      { k: 'shadows', label: 'Shadows', type: 'bool', def: true },
      { k: 'pixelRatio', label: 'Render resolution scale', unit: '×', def: 1.5, min: 0.5, max: 3, step: 0.25 },
      { k: 'sparks', label: 'Sparks', type: 'bool', def: true },
      { k: 'fps', label: 'Show FPS / physics load', type: 'bool', def: false },
      { k: 'advancedHud', label: 'Advanced HUD (currents, temps, slip)', type: 'bool', def: false },
      { k: 'cgMarker', label: 'Show centre-of-gravity marker', type: 'bool', def: false },
      { k: 'forceArrows', label: 'Debug: tire force arrows', type: 'bool', def: false },
    ],
  },
  {
    id: 'camera', label: 'Camera', items: [
      { k: 'cycle', label: 'View button cycles through', type: 'select', def: 'dt', options: [['dt', 'Driver\'s box ↔ Top-down'], ['dtc', 'Driver\'s box → Top-down → Chase']] },
      { k: 'driverSide', label: 'Driver\'s box position', type: 'select', def: 's', options: [['s', 'South wall (center)'], ['sw', 'South-west corner'], ['se', 'South-east corner'], ['w', 'West wall'], ['e', 'East wall']] },
      { k: 'driverHeight', label: 'Driver eye height', dim: 'arena', def: 1.65, min: 0.3, max: 4, step: 0.01 },
      { k: 'driverDistance', label: 'Distance outside the cage wall', dim: 'arena', def: 0.9, min: 0, max: 5, step: 0.01 },
      { k: 'fov', label: 'Field of view', unit: '°', def: 45, min: 15, max: 100, step: 1 },
      { k: 'track', label: 'Driver head tracking smoothness', unit: '', def: 0.85, min: 0, max: 0.99, step: 0.01, help: '0 = locked on the bot, higher = lazier head turn.' },
      { k: 'topMargin', label: 'Top-down margin', dim: 'arena', def: 0.15, min: 0, max: 2, step: 0.01 },
      { k: 'topOrtho', label: 'Top-down orthographic (no perspective)', type: 'bool', def: false },
    ],
  },
];

export const SCHEMA = SECTIONS;
const KEY = 'botsim.settings.v1';

export function defaults() {
  const s = {};
  for (const sec of SECTIONS) { s[sec.id] = {}; for (const it of sec.items) s[sec.id][it.k] = it.def; }
  return s;
}

export function loadSettings() {
  const s = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      for (const sec of Object.keys(s)) if (saved[sec]) for (const k of Object.keys(s[sec])) if (saved[sec][k] !== undefined && typeof saved[sec][k] === typeof s[sec][k]) s[sec][k] = saved[sec][k];
    }
  } catch (e) { console.warn('settings load failed', e); }
  return s;
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* storage blocked */ }
}

export function findItem(secId, k) {
  const sec = SECTIONS.find((x) => x.id === secId);
  return sec && sec.items.find((i) => i.k === k);
}

export function fmt(value, item, units) {
  if (item.dim) {
    const [u, f] = DIMS[item.dim][units];
    const v = value * f;
    const dec = Math.abs(v) >= 100 ? 1 : Math.abs(v) >= 10 ? 2 : 3;
    return { value: +v.toFixed(dec), unit: u, factor: f };
  }
  return { value, unit: item.unit || '', factor: 1 };
}

export const BAR_DENSITY = { steel: 7850, titanium: 4430, aluminum: 2810 };
export const FLOORS = {
  plywood: { grip: 1.0, chassis: 1.0, color: 0xc9a46a, restitution: 0.2, label: 'Plywood' },
  steel: { grip: 0.78, chassis: 0.85, color: 0x8b9096, restitution: 0.3, label: 'Steel' },
  hdpe: { grip: 0.55, chassis: 0.6, color: 0xe8e8e2, restitution: 0.25, label: 'HDPE' },
  polycarb: { grip: 0.65, chassis: 0.7, color: 0xb9c7cf, restitution: 0.3, label: 'Polycarbonate' },
};
export const UNITS = { IN, LB, FT };
