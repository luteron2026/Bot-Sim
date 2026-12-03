# Bot-Sim: combat robot simulator

A browser-based, physics-first simulator for a **15 lb horizontal-spinner combat robot** in an
**8 × 8 ft cage**. The robot is built directly from its SolidWorks CAD
(`Horizontal Spinner Bot Full V3.STEP`). Drive it with an RC transmitter over USB, a game
controller, or the keyboard. Switch between a driver's-box third-person view and a top-down
view with one button.

| Driver's box view | Top-down view |
|---|---|
| ![Driver view](docs/screenshot-driver.jpg) | ![Top view](docs/screenshot-top.jpg) |

---

## Quick start

The simulator is a set of static files with no build step and no install. Browsers only allow
ES modules and the Gamepad (controller) API on `http://localhost` or `https://` pages, so
double-clicking `index.html` **will not work**. Serve the folder with any static web server:

```bash
cd Bot-Sim
python -m http.server 8000
```

Then open <http://localhost:8000>. Alternatively, run `npx serve .`.

### GitHub Pages

The repo is Pages-ready (it has a `.nojekyll` file and everything is vendored). In
**Settings → Pages**, choose **Deploy from a branch**, pick the branch and **/ (root)**, then
open `https://<user>.github.io/<repo>/`.

### Free drive and matches

When the page loads you're in **free drive**: just your robot in the cage, for driving
practice. The **📦 Boxes** button (or **B**) turns the wood and steel target boxes on or off,
and the choice is saved.

Opponents only appear in a **match**. Choose who to fight in the **⚔ vs** menu (*Clone* of
your own spinner, *Wedge*, *Drum*, *All 3* robots, or *Boxes*) and a difficulty (Easy /
Medium / Hard / Brutal). Then press **▶ Start match** (or Enter) for a 3-2-1 countdown and a
timed fight.

* Once a match starts, a **match clock** appears just below the top bar, showing time left and
  who you're fighting. It turns red in the last 10 s and stays up showing the final time.
* **vs Boxes** is a timed target session. The boxes never drive anywhere (they only move when
  you hit them), and the result screen shows your hits, best hit, and total energy delivered.
* Robot matches have **no boxes** by default: just you against the opponent. To add them as
  obstacles, turn on *Boxes as obstacles in robot matches* under Settings → Match &
  opponents. The 📦 toggle only affects free drive.
* When the match ends (time, KO, or ■ End match) the opponents stand down and you get a result
  table. Use **▶ Rematch** (Enter) or go back with **🚗 Free drive** (F).
* **Settings → Match & opponents** also has the match length, robots per opponent type
  (1–4), box counts for free drive and for vs Boxes, the damage model, and a fine-grained
  difficulty slider.

Every AI opponent runs the same simple attack loop against your robot:

1. **Spin up**: weapon on. It turns to face you and backs away if you come close before its
   weapon is ready (from about 85 % speed on Easy down to 55 % on Brutal).
2. **Aim**: it turns in place toward where you *will* be, leading your motion. Steering is a
   cascaded controller (desired yaw rate → wheel differential with yaw-rate feedback), so it
   lines up without fishtailing.
3. **Charge**: full throttle at you, correcting its heading on the way. If you dodge and it
   overshoots, it goes back to aiming.
4. **Back off**: after landing a hit (or chewing into a box or wall) it reverses briefly, then
   repeats.

If a box is in its path it steers around it, and if it gets pinned it reverses out. Difficulty
scales its top throttle, aim accuracy, target lead, how long it charges, and how soon it
attacks. The AI drives with the same tank commands you do, so it obeys exactly the same motor,
traction, battery, and gyro physics. A wedge has no weapon, so it simply shoves.

---

## Connecting your controller

1. **RC transmitter** (Radiomaster, FrSky, Jumper, etc.): plug it in by USB and pick
   **USB Joystick (HID)** mode. Xbox and PlayStation controllers work as-is.
2. Open the page, then **move a stick or press a button**. Browsers hide controllers until
   they've been touched.
3. Open **⚙ Settings → 🎮 Controls**:
   * **Calibrate axes**: sweep every stick, slider, and switch through its full travel, centre
     the sticks, then click Finish. This is recommended for transmitters, whose axes rarely
     reach exactly ±1.
   * **🧙 Map tank drive** (or **Map arcade drive**): the wizard asks for each control in turn
     (left drive, right drive, weapon, invert, view, reset, start, pause). Just move the stick
     or flip the switch it asks for. The direction you push becomes "forward" automatically.
     Click **Skip** for anything you don't want mapped.
   * Each function also has its own **Bind**, **reverse**, and **✕ unbind** buttons.
4. Everything is saved in your browser's `localStorage`, **per controller** (keyed by the
   controller's USB name), so it comes back when you reload the page. **⚙ Settings → 💾 Save /
   load** exports and imports all settings and mappings as JSON.

### What can be mapped

| Function | Input options |
|---|---|
| Left / right drive (tank) | any axis (with reverse) |
| Throttle / steering (arcade) | any axis (with reverse) |
| Weapon | **proportional** axis (stick, slider, or knob → 0–100 %), **2-position switch** (off/on), **3-position switch** (off/mid/full, mid % adjustable), **momentary** button, **toggle** button. Max-% limit on all modes. |
| Invert drive (manual) | a button (toggles) or a switch (switch position = invert state) |
| Camera view, reset bot, start match, pause | button or switch |

Also available: deadzone, expo, rate, steering rate and expo (arcade), swap sides, reverse
either motor, and **auto-invert** (as if your receiver had a gyro). Auto-invert and the manual
invert switch combine like a real transmitter: the switch flips the drive on top of whatever
auto-invert decides.

> Unknown controllers (transmitters) start in arcade mode on the self-centring right stick, so
> a non-centring throttle stick can't send the robot off on its own. Run the tank wizard to
> map the drive the way you want it.

### Keyboard (always available)

| Key | Action |
|---|---|
| W A S D / arrow keys | drive (arcade; switch to tank in Controls: W/S = left, ↑/↓ = right) |
| Shift | sharper turns (arcade) |
| Space | weapon on/off |
| 1–9, 0 | weapon throttle 10 %–100 % |
| X | manual invert |
| B | show / hide the target boxes |
| V (or C) | toggle camera view |
| R | reset your robot |
| Enter | start / end a match (rematch after one ends) |
| F | back to free drive |
| P / Esc | pause |

---

## Views

* **Driver's box** (default): a fixed camera outside the cage at driver eye height. Its head
  turns to follow the robot, like standing at the real driver station. Position (S wall, SW/SE
  corner, E/W wall), height, distance, field of view, and head-tracking lag are all settings.
* **Top-down**: the whole cage from above, perspective or orthographic.
* **Chase** (optional): add it to the view cycle under **Camera → View button cycles through**.

Toggle with the **🎥 view** button, **V**, or your mapped controller button. The last view is
remembered.

---

## Physics model

Rapier (WASM) handles rigid-body contacts: chassis, walls, opponents, and blocks. Everything
that makes a combat robot behave like one is custom code that runs at a fixed **1000 Hz**
(500 and 2000 Hz are also selectable):

### Robot from CAD
* `tools/convert-step.mjs` tessellates the STEP file and computes **each part's volume, CG,
  and inertia tensor**. Parts are classified by name (aluminum plates, TPU, UHMW, fasteners,
  batteries, ESCs, motors, wheels, weapon bar, pulley, and so on).
* The simulator applies densities (or fixed masses for bought parts such as batteries, ESCs,
  and motors) to get the full mass, CG, and inertia tensor. The CAD estimate is ≈12.6 lb. The
  target mass (15 lb by default) is matched by scaling structural densities, by adding ballast
  at the CG, or not at all; you pick which.
* **Collision shapes** are convex hulls of the real chassis, the nut bumper (front skid), the
  and the shoulder-bolt head. The weapon is a disc of the bar's true tip
  radius (5.5"). The wheels are cylinders.
* Rotor inertias are computed from the CAD: weapon bar + pulley + hardware ≈ 6.3·10⁻³ kg·m²
  (1069 g steel bar), plus the 4520 motor bell. Their spin-axis inertia is removed from the
  chassis, because they spin on bearings.

### Centre of gravity
* The CG used by the physics engine is the mass-weighted centre of every CAD part. Gravity acts
  there, the chassis rotates about it, and every tire, drive, weapon, and impact force is
  applied relative to it. With the defaults it sits 0.19" ahead of the axle and 0.19" below
  it, so the bot rests on both wheels plus the front nut bumper (about 96 % of the weight on
  the wheels, nose up about 1.9°, because the bumper hangs 0.11" below the wheel bottoms in the
  CAD).
* **Robot & mass → CG adjustment** shifts the CG left/right, up/down, or forward/back to try
  different layouts. Moving it 0.5" forward puts about 12 % of the weight on the front skid;
  0.5" back tips the bot onto its rear plate.
* **Graphics & HUD → Show centre-of-gravity marker** draws the CG (through the chassis) and
  its ground projection. The advanced HUD shows the live percentage of weight on the wheels.

### Drive train (per side)
Battery → ESC → BLDC motor → 19:1 gearbox → 4" wheel:
* **ESC**: signed duty cycle, current limit (80 A Vortex), throttle ramp, endpoint, deadband,
  brake-on-neutral with drag-brake strength or coast, and complementary PWM (active braking and
  regen) or diode freewheeling.
* **Motor**: 1360 KV, back-EMF, winding resistance, and no-load loss that grows with speed.
  There is an optional thermal model where the motor dies when overheated.
* **Gearbox**: efficiency that depends on power-flow direction (losses whether driving or
  back-driven). **Reflected rotor inertia** (N²·J) is in the wheel's equation of motion, while
  only N·J of rotor momentum reacts into the chassis. That is the correct physics, and it
  matters for wheelies.
* The reaction torque goes into the chassis, so the bot rocks back onto its rear skid on
  launch, just as a real 2WD bot with its CG near the axle does.

### Tires (BaneBots T81 compliant, 40A)
* Ray-cast **compliant wheels**: radial spring and damper, about 15 N/mm by default, so the
  soft 40A tread visibly squashes and loads shift between the wheels and the skids.
* A **2-D LuGre bristle friction model**: true static friction (no creep at rest),
  Stribeck stick-to-slide transition, separate longitudinal-slip and cornering stiffness, and
  relaxation length that scales with rolling speed. That gives **wheelspin, traction loss,
  scrub in turns, and slides** with a combined friction circle.
* Rolling resistance, **centrifugal tire growth** at speed (BaneBots: "not intended for high
  speed"), and floor surface and dust grip factors.

### Battery
* LiPo OCV curve vs. state of charge, internal resistance per cell, and wiring and connector
  resistance. An optional **polarization RC** term makes sag recover over seconds. Coulomb
  counting gives mAh used, and there's an optional ESC low-voltage cutoff.
* The bus voltage is **solved implicitly** each step for every motor at once. With packs in
  parallel (your setup), a weapon spin-up sags the voltage the drive sees, and vice versa.
  "Separate packs" wiring is available.

### Weapon
* The 4520 motor (≈470 KV, back-solved so that 22.2 V × KV = 10,434 rpm at 1:1) drives the
  bar through the belt, with belt efficiency, **aero drag ∝ ω²**, bearing drag, ESC current
  limit (120 A Sequre), soft-start ramp, and coast or active brake.
* Defaults give about **0 → 10,000 rpm in ~3.3 s** and about 11,400 rpm on a fully charged
  pack (≈10,400 rpm at nominal voltage). The motor reaction torque **twists the chassis** during
  spin-up.
* **Impacts** use a tooth-pass model. A hit only happens when a tooth sweeps past the contact
  point. **Bite depth** is how far the target moved into the tooth path since the previous
  tooth (closing speed × time between teeth). With no closing motion there is no bite, so a
  bar brushing a wall doesn't throw the robot. A full hit needs a configurable bite depth.
* The impulse starts from the rigid-body impulse between the tooth, the target (mass and
  inertia at the contact point), your chassis (recoil), and the rotor's effective mass, with
  restitution (0.1 by default: steel into armor is mostly plastic) and an impact-face angle.
  That rigid-body value is an upper bound: it stops the weapon almost dead every time. Real
  hits end early, because the tooth glances off and the bar and armor flex. So a full-bite hit
  delivers an **impact transfer efficiency** fraction of it (0.45 by default, an estimate;
  1.0 gives the theoretical maximum).
* With the defaults, a full-bite hit costs the weapon about 25–30% of its rpm. It sends a 15 lb
  target off at about 1.5–3 m/s (3–7 mph), and robots rarely leave the floor by more than
  20–40 cm. Energy comes out of the rotor (you see the rpm drop) and goes into the target and
  into recoil. A full bite on a wall or the floor still kicks your own bot hard.

### Gyroscopics
* All spinning parts (weapon bar, motor bell, wheels, drive-motor rotors) contribute angular
  momentum **H**. The chassis is integrated with an energy-conserving implicit-midpoint
  (Cayley) step of `I·dΩ/dt = H × Ω`. That reproduces **precession and nutation**: at full
  speed the chassis nutates at about 20 Hz, hits and bumps that pitch or roll the bot turn into
  coupled roll/pitch motion, and an AI drum spinner lifts a wheel when it turns. Turning a
  horizontal spinner flat on the floor correctly produces no gyro torque, because the yaw axis
  is parallel to H.

### Inverted driving (three modes)
* **Fully invertible**: the wheels stick out above the top plate, as in your CAD.
* **Barely touches**: drives really badly upside-down. The wheels only kiss the floor and the
  chassis carries most of the weight. How badly is adjustable.
* **Not invertible**: the wheels can't reach the floor.

### Arena
8 × 8 ft cage with polycarbonate walls, a steel frame, an optional roof, and a steel kick rail.
The floor is **plywood** by default: two 4 × 8 sheets with a raised seam lip and domed screw
heads along the seam and perimeter. Steel, HDPE, and polycarbonate floors are also available.
Wall restitution and friction are adjustable. Contact bounciness uses the softer of the two
surfaces, so your TPU bumpers soak up wall hits.

How the floor details are modelled (to avoid physics-engine artifacts):
* The floor is one continuous slab. The proud sheet's seam edge is a gentle ~3.6° chamfer
  rather than a razor-sharp 1 mm step, which made the contact solver kick sliding robots into
  the air.
* Screw heads are felt **by the tires only**, through their compliance. Rigid chassis skids
  slide over them.
* The tire normal force is capped where the soft tread bottoms out, so landing at an odd angle
  can't fire the robot off its wheels.

---

## Everything is a setting

Open **⚙ Settings**. Changes marked ⟳ rebuild the arena (click **Apply & restart**). Everything
else applies live.

| Tab | Highlights |
|---|---|
| Robot & mass | target mass, how to match it, bar material (steel/Ti/Al/custom), every density and component mass, inverted-drive mode. Shows the computed CG, inertia, and weapon energy. |
| Drive train | KV, resistance, no-load current, rotor inertia, ratio, gear efficiency, wheel diameter, ESC limit, brake/coast, drag brake, complementary PWM, ramp, endpoints, thermal model |
| Weapon | enable, KV, resistance, belt ratio and efficiency, ESC limit, soft start, coast/brake, spin direction, aero loss, bearing drag, tooth count, **impact transfer efficiency**, restitution, bite depth, impact angle, MOI override |
| Battery | parallel/separate packs, S count, pack count, capacity, IR per cell, wiring resistance, start voltage, polarization, LVC |
| Tires & traction | static/sliding µ, Stribeck speed, radial stiffness and damping, bristle parameters, slip and cornering stiffness, rolling resistance, tire growth |
| Arena | size, wall height, roof, floor surface, dust, seams, seam lip, screws (height, spacing), kick rail, wall restitution and friction |
| Match & opponents | match length, countdown, damage model (**off + hit telemetry / HP / component damage / both**), J per HP, popups, AI wedges / drums / **clones of your bot**, wood and steel target blocks, AI difficulty slider, AI weapons |
| Physics | rate (500/1000/2000 Hz), solver iterations, gyroscopics on/off, gravity, **slow-motion time scale**, skid friction |
| Graphics & HUD | imperial/metric units, CAD or simple model, shadows, resolution, sparks, FPS/physics load, **advanced HUD** (currents, wheel loads, slip, temperatures, Wh), tire-force debug arrows |
| Camera | view cycle, driver's box position, eye height, distance, FOV, head tracking, top-down margin, orthographic |

**Damage model**: *component* damage localises each hit to the nearest wheel or the weapon. A
damaged weapon gets a **bent bar**: a rotating imbalance force that shakes the whole robot (and
couples with the gyro). Wheels can be knocked out. *HP* mode scales health loss with absorbed
impact energy.

**Hit telemetry**: every significant hit pops up its energy (J), the target's Δv, the rpm
drop, and the bite %.

---

## Default numbers and where they come from

| Quantity | Default | Source |
|---|---|---|
| Total mass | 15 lb | your answer (CAD estimate 12.6 lb, scaled) |
| Drive | 1360 KV, 6S, 19:1, 4" wheels → 18.9 mph theoretical @ 22.2 V | your spreadsheet |
| Drive ESC | 80 A per side | Vortex 80A in the CAD |
| Weapon | 10,434 rpm @ 22.2 V → 470 KV, 1:1 belt | your numbers ("derive") |
| Weapon ESC | 120 A | Sequre 120A in the CAD |
| Bar | hardened steel, 1069 g, 5.5" tip radius, MOI 6.3e-3 kg·m² | CAD geometry + your answer |
| Battery | 2 × Dogcom 6S 1600 mAh in parallel, ~5 mΩ/cell | CAD + your answer (IR is an estimate) |
| Tires | BaneBots 40A compliant, µ ≈ 1.15 on plywood | your answer (µ, stiffness are estimates) |
| Floor | plywood | your answer |

Estimated parameters (winding resistance, no-load currents, rotor inertias, tire stiffness,
aero loss, internal resistance) are reasonable values for this class of hardware. Measure or
look up the real ones and enter them, and the sim follows.

---

## Updating the robot CAD

```bash
cd tools
npm install
node convert-step.mjs "/path/to/Horizontal Spinner Bot Full V3.STEP"
```

This rewrites `assets/robot.json` (geometry, hulls, mass tables) and `assets/robot.bin`
(decimated render mesh, ~127k triangles). Part classification is by part name, in
`classify()` inside the script. Parts matching `EXCLUDE` are dropped entirely (currently the
98320A150 ring-grip quick-release pin). If you rename parts or add new ones, update it there. The body
frame is: origin at the axle midpoint, +Y up, +Z toward the weapon, +X the robot's left.

---

## Project layout

```
index.html              page shell (import map → vendored three.js)
css/style.css           UI styling
js/main.js              app loop: input → AI → fixed-step physics → render → HUD
js/settings.js          settings schema, defaults, units, persistence
js/input.js             gamepad/transmitter + keyboard, calibration, binding capture, mixing
js/ui.js                HUD, settings drawer, controller mapping UI + wizard, overlays
js/render.js            three.js arena, CAD robot, AI robots, sparks, cameras
js/ai.js                AI drivers (same tank commands and physics as you)
js/sim/sim.js           Rapier world, arena colliders, robots, blocks, fixed step
js/sim/robot.js         drivetrain, tires, weapon, impacts, gyroscopics, damage
js/sim/powertrain.js    LiPo battery, ESC/motor current, implicit bus-voltage solve
js/sim/massprops.js     mass/CG/inertia from CAD tables; AI robot specs
js/sim/vec.js           small vector/quaternion/matrix helpers
js/vendor/              three.js r170 (MIT), Rapier 0.21 compat (Apache-2.0)
assets/                 robot.json + robot.bin generated from the STEP file
tools/convert-step.mjs  STEP → assets converter (occt-import-js + meshoptimizer)
```

## Known limitations

* Rigid bodies only: no plastic deformation of armour; damage is a gameplay abstraction.
* The weapon motor uses a DC-equivalent model (no commutation, timing, or desync). Sensorless
  start-up problems aren't simulated.
* AI opponents are simple and are there for practice, not as a strategy benchmark.
* Physics runs at 1 kHz. On slow machines, if a frame can't keep up the sim runs slower than
  real time rather than skipping physics. Use the 500 Hz setting if that happens.

## Licenses

Bot-Sim is under the MIT license (see `LICENSE`). Bundled: [three.js](https://threejs.org)
(MIT) and [Rapier](https://rapier.rs) (Apache-2.0); their licenses are in `js/vendor/`.
