# ABYSSAL ECHO: BATHYSPHERE-09 — v3.0 High-Order Presence & Immersion Blueprint
## "The Interface Is Your Body · The Abyss Does Not Care About You"

This blueprint builds directly on `docs/GAME_DESIGN.md` and `docs/V2_EXPANSION.md` to elevate **ABYSSAL ECHO: BATHYSPHERE-09** from a solid submarine game into a **visceral, high-order presence experience** rooted in Gordon Calleja's *Incorporation* model and the design craft of *HighFleet*, *Iron Lung*, *Subnautica*, *Rain World*, and *Nauticrawl*.

**Absolute Rules**:
- **Zero narrative bloat** (no dialogue trees, no story exposition, no floating arcade quest markers).
- **100% backwards-compatible** with all existing unit & API contracts.
- **Single source of truth** across engine, backend, renderer, audio, and cockpit.

---

## 1. Core Simulation & Autonomous Ecology (`public/js/engine/*`, `tests/simulation.test.js`)

### 1.1 Smooth Organic Marching Squares Terrain (`terrain.js`, `world.js`, `lighting.js`)
- Maintain smooth bilinear scalar density field `field: Float32Array` (`(cols + 1) * (rows + 1)`), with protected main corridor & chambers `<= -0.35`.
- Fix `getSegmentsInBounds(minX, minY, maxX, maxY)` row bounds so segment inclusion is 100% exact (`Math.floor(minY / cellSize)` to `Math.floor(maxY / cellSize)` clamped to `[0, rows - 1]`) and matches brute-force bounding box filtering on every seed.
- Expose `getCellRockPolygons(c, r)`, `sampleField(x, y)`, `isSolid(x, y)`, `sampleCollision(x, y, radius)`, `sampleSignedDistance(x, y)`.
- Maintain `world.currents` (10–14 directional silent flow zones), `world.vaults` (6–8 riveted sealed bulkhead hatches in cliff alcoves), and unique `choir_heart` (`id: 'choir-heart-0'`, `kind: 'choir_heart'`, `value: 900`, `mass: 14`, `radius: 20`, `color: '#ffdf7a'`, `mineTime: 4.0`) in the deepest Stratum IV cavern (`1480m–1620m`).

### 1.2 Constants & Mechanical Bounties (`constants.js`)
- `UPGRADE_DEFS.bay.stats` includes `ballastCharges` (`[1, 1, 2, 2]`).
- Export `CHOIR_HEART_DEF`, `BOUNTY_DEFS` (6 pure-gameplay bounties: `first_haul`, `thermal_diver`, `vault_breacher`, `ghost_pilot`, `relic_hunter`, `abyssal_choir`), and pure helper `evaluateBounties(summary)` (returns satisfied bounty IDs when `summary.outcome === 'EXTRACTED'`).

### 1.3 Physical Weight, Tactical Arsenal & Diegetic Telemetry (`physics.js`, `subsystems.js`, `acoustics.js`, `simulation.js`)
- **Abyssal Currents**: `physics.js` applies silent fluid drift (`current.vx`, `current.vy`) when inside any `world.currents` rectangle without increasing `sub.throttle` or `sub.noiseDb`. Mirrors `sub.inCurrent`, `sub.currentVx`, `sub.currentVy`.
- **Physical Vessel Dynamics**:
  - `sub.tilt`: damped roll/pitch angle (`[-0.24, 0.24]` rad) driven by horizontal thrust/velocity, current shear, and impact/weapon recoil.
  - `sub.bilgeSlosh`: damped lateral fluid slosh (`[-1, 1]`) driven by horizontal acceleration & hull impacts.
  - `sub.cabinPower`: `0..1` electrical bus stability (drops to `0.15` during `thermalTrip > 0`, dips on `EEL_ZAP`, dims below `18%` battery).
  - `sub.reelingLoot`: visual tethered salvage orbs `{ id, x, y, startX, startY, color, radius, kind, age, maxAge: 0.42 }` spawned when a node is harvested (cargo is still credited deterministically on harvest completion; when `age >= maxAge`, emits `{ type: 'REEL_LOCK', kind }`).
- **Voltaic EMP Pulse (`sim.triggerEmp()`, `wantEmp`, `X` key)**:
  - Requires `empCooldown <= 0`, `thermalTrip <= 0`, `battery >= 20`, `!destroyed`.
  - Deducts `20` battery, adds `+24` heat, sets `empCooldown = 8`, pushes `{ id, x, y, radius: 0, maxRadius: 230, age: 0, maxAge: 0.55 }` into `sub.empWaves`, emits `122 dB` noise event + `{ type: 'EMP_BLAST', x, y, radius: 230 }`.
  - Stuns creatures within `230 px` (`EEL_SWARM` -> `stunTimer = 4.5` & immediate detach; `STALKER` & `MIMIC` -> `3.8s`; `LEVIATHAN` -> `2.2s`).
- **Emergency Ballast Blow (`sim.triggerBallastBlow()`, `wantBallast`, `B` key)**:
  - Consumes `1` charge from `sub.ballastCharges`, zeroes `sub.bilgeWater = 0`, sets `sub.ballastBoostTimer = 2.4` (strong upward buoyant thrust `-580` px/s² in `physics.js` + dense upward bubble torrent particles!), emits `126 dB` noise event + `{ type: 'BALLAST_BLOW', x, y }`.
- **Sonar Relay Buoys (`sim.dropBeacon()`, `wantBeacon`, `G` key)**:
  - Consumes `1` from `sub.beacons` (starts at `3`), appends `{ id, x, y, age: 0 }` to `sub.activeBeacons`, emits `{ type: 'BEACON_DROPPED', x, y }`.
  - `acoustics.js` passive hydrophone detects active beacons up to `1400 px` (`kind: 'beacon'`, `label: 'Relay buoy'`), and active sonar pings detect `vault` (unopened) and `beacon` targets as blips!
- **Cuttable Derelict Sealed Vaults**:
  - Plasma cutter cuts unopened `world.vaults`; reaching `1.0` sets `opened = true`, increments `sub.vaultsBreached`, spawns 2–3 bonus high-value salvage nodes in guaranteed open water, emits a `120 dB` breach shock noise event + `{ type: 'VAULT_BREACHED', id, x, y }`.
- **Spatialized Acoustics & Live Oscilloscope Ring Buffer (`acoustics.js`)**:
  - `SONAR_ECHO_RETURN` includes `bearing` (`Math.atan2(object.y - sub.y, object.x - sub.x)`) for true stereo-panned echo returns!
  - `acoustics.leviathanWaves`: expanding crimson echolocation rings `{ id, x, y, radius, maxRadius: 720, alpha }` spawned whenever a Leviathan clicks (`LEVIATHAN_ROAR`), expanding at `480 px/s`.
  - `acoustics.noiseHistory`: 64-entry rolling array of `{ db, spike, predator }` sampled every fixed tick so the cockpit oscilloscope visualizes genuine simulation acoustics.
  - `acoustics.bearings`: includes `vent`, `relic`, `choir_heart` (`kind: 'choir'`, range `900`), `beacon` (`kind: 'beacon'`, range `1400`), `predator`, `leviathan_ping`, `decoy`, `harmonic`.

### 1.4 Autonomous Living Ecosystem (`ecology.js`)
- **Cross-Species Food Chain (Indifferent Living Abyss)**:
  - `JELLY`: drifts gently with `world.currents`, gets lifted by thermal vents, and **scatters in panic** (`c.panicTimer = 2.2`) if ANY `STALKER` or `LEVIATHAN` rushes within `165 px` — serving as an organic diegetic threat omen!
  - `STALKER`: when patrolling without a sub/decoy target, opportunistically stalks & strikes nearby `JELLY` clusters within `180 px`, generating real `74 dB` water splash noise events! And when a `LEVIATHAN` roars (`LEVIATHAN_ROAR`) within `440 px`, nearby Stalkers **break pursuit and flee in terror** (`state = 'flee'`, `timer = 3.2`)!
  - `LEVIATHAN`: listens to **all** real acoustic events (`ac.noiseEvents`, including Stalker splashes, vault breaches, EMP blasts, ballast blows, sonar pings, decoys) and broadcasts expanding `ac.leviathanWaves` when clicking.
  - `MIMIC`: tracks `c.tremor` (subtle breathing oscillation when player is within `210 px`), rewarding sharp observation before Tier-2 Sonar.
  - **EMP Stun**: any creature with `c.stunTimer > 0` drifts with fluid drag, cannot deal lunge damage or drain battery, and decrements `c.stunTimer` each tick.
- **Simulation Counters & Snapshot**:
  - `sub.alertsTriggered` increments on every `CREATURE_ALERT` event.
  - `sub.choirHeartExtracted` becomes `true` on extraction if cargo contains a `'choir_heart'` node.
  - `getStateSnapshot()` includes `vaults`, `currents`, `beacons`, `empWaves`, `leviathanWaves`, `reelingLoot`, `noiseHistory`.
  - `getDiveSummary()` includes `vaultsBreached`, `alertsTriggered`, `choirHeartExtracted`.

---

## 2. Volumetric Organic Renderer & Spatial Soundscape (`public/js/renderer.js`, `public/js/audio.js`)

### 2.1 Renderer (`renderer.js`)
- **Organic Marching Squares Cliffs**: Build cached rock paths from `world.getCellRockPolygons(c, r)` — ZERO rectangular block stepping! Render layered sedimentary strata, deep basalt fault lines, Stratum II glowing thermal fissures, Stratum IV harmonic violet-gold veins, and **dynamic floodlight specular rim highlights** along rock segments illuminated by the xenon cone.
- **Tyndall Volumetric Floodlight Scattering**: Particles (marine snow, silt, bubbles) inside the real 2D `lightPolygon` cone brighten warmly in golden xenon light; render subtle shimmering volumetric god-rays inside the beam.
- **v2/v3 World Entities**:
  - `currents`: drifting translucent layered streamlines + luminous silt streaks oriented along `(vx, vy)`.
  - `vaults`: riveted heavy iron bulkhead hatches embedded in cliff alcoves, blinking amber warning LED, pressure wheel, glowing white-orange plasma cut arc while cutting, and blown-open darkened breach chamber with escaping bubbles once opened.
  - `choir_heart`: monumental pulsing golden-violet crystalline cathedral core with rotating harmonic rings & floating gold motes.
  - `beacons`: bobbing brass acoustic relay buoy moored with subtle chain tether + expanding warm gold beacon pulse ring.
  - `empWaves`: crackling double-ring electric cyan-violet shockwave + bio-electric stun sparks over any creature with `c.stunTimer > 0`.
  - `leviathanWaves`: ominous expanding crimson-violet echolocation wavefronts rippling out of the darkness.
  - `reelingLoot`: glowing harvested crystal/relic winched along a taut crackling plasma tether beam directly into the bathysphere!
- **Vessel & Curved Porthole Presence**:
  - Rotate bathysphere hull smoothly by `sub.tilt`; add compressed-air ballast bubble torrent when `sub.ballastBoostTimer > 0`; add plasma muzzle glare and welding arc sparks on active hull breaches.
  - **Porthole Optics**: Heavy beveled brass-iron aperture rim, subtle curved glass reflection arc, depth-reactive cold condensation vignette (> 550m), **physically sloshing bilge water** tilted by `sub.bilgeSlosh`, thermal heat-haze tint when `sub.inVent || sub.heat > 82`, refractive spreading pressure cracks, and `sub.cabinPower` brownout flicker!
  - **Airlock Submersion Sequence**: Support `renderer.setDiveTransition(progress)` (`0..1`) rendering an atmospheric bubbling teal water-wash & glass clearing veil during the 1.0s dive launch!
  - **Hydrophone Bearings**: Support `beacon: '#ffcf66'` and `choir: '#ffe68c'` on the perimeter hydrophone arcs, plus subtle directional arrowheads for nearest beacon/choir!

### 2.2 Spatial Procedural Web Audio (`audio.js`)
- Add continuous spatialized layers in `update(snapshot, dt)`:
  - **Nearest Thermal Vent Rumble**: stereo-panned & distance-attenuated deep boiling geothermal hiss.
  - **Abyssal Current Flow**: soft laminar underwater whoosh scaled by `sub.inCurrent`.
  - **Relic / Choir Heart Harmonic Resonance**: ethereal crystalline glass-organ fifth chord that rises in clarity & presence near relics / `choir_heart`, **amplified +60% when in Silent Running (`Q`)**!
  - **Silent Running Acoustic Filter**: smoothly shifts a master cabin-machinery low-pass filter down while letting external ocean, hydrophone chimes, and predator clicks cut through with eerie clarity.
  - **Hydrostatic Rivet Ticks**: subtle metallic hull stress pings at deep depths (`> 450m`).
- Stereo-pan `SONAR_ECHO_RETURN` (using `event.bearing`) and `LEVIATHAN_ROAR`.
- Add dedicated procedural SFX handlers for:
  - `EMP_BLAST`: rising high-voltage capacitor whine + crisp electromagnetic *CRACK-THOOM*
  - `BALLAST_BLOW`: massive pressurized compressed-air roar + dense bubbling surge
  - `BEACON_DROPPED`: brass clamp release + warm underwater sonar chime
  - `VAULT_BREACHED`: heavy shearing snap + pressurized bulkhead blowout + bubble rush
  - `REEL_LOCK`: winch hum stop + heavy ventral brass hatch *CLUNK-LOCK*
  - `playDiveSubmerge()`: airlock seal *CLANG* + surging underwater submersion wash!

---

## 3. Backend Bounties & HTTP Resilience (`server/storage.js`, `server/server.js`, `tests/api.test.js`)
- Persist `completedBounties: []` and `abyssalMaster: false` on `profile` (safely migrating existing `store.json` profiles lacking those fields!).
- Update `sanitizeDive` to accept `vaultsBreached`, `alertsTriggered`, `choirHeartExtracted`.
- In `completeDive`: call `evaluateBounties(diveRecord)` from `constants.js`, filter out already-completed bounties, award one-time `bounty.reward` credits for each newly completed bounty, set `profile.abyssalMaster = true` if `'abyssal_choir'` completed, and return `{ profile, diveRecord, newlyCompletedBounties, bountyCredits }`.
- In `server/server.js`: handle oversized streamed POST bodies gracefully (drain/destroy without causing flaky ECONNRESET before the `400` JSON response finishes flushing!) so `tests/api.test.js` passes 100% reliably every run.

---

## 4. Diegetic Physical Cockpit, Live Oscilloscope & Drydock (`index.html`, `style.css`, `cockpit.js`, `drydock.js`, `main.js`, `api.js`)
- **Physical Cabin Body Coupling**: Drive CSS custom properties `--cabin-shake-x`, `--cabin-shake-y`, `--cabin-tilt`, `--cabin-power`, `--cabin-stress`, `--cabin-depth`, `--cabin-thermal` on `#cockpit` every frame!
- **Riveted Porthole & Sight-Glass Vitals**: Upgrade `#cockpit` aesthetic into a physical, riveted oiled-iron & tarnished-brass deep-sea cabin with beveled glass-tube vitals (`HULL`, `O₂`, `BATTERY`) and emergency brownout lamp dim/flicker.
- **Live CRT Phosphor Acoustic Oscilloscope (`<canvas id="hydroscope">`)**: Embedded in the console, drawing the true `snapshot.noiseHistory` waveform + 360° miniature passive bearing radar synced to `snapshot.bearings`.
- **Full Tactical Arsenal Panel**: Tactile guarded controls with keyboard bindings & click support:
  - `Space` Sonar Ping
  - `F` / Right-Click Acoustic Decoy Flare
  - `X` Voltaic EMP Pulse (cooldown charge ring + 20 BAT indicator)
  - `B` Emergency Ballast Blow (red-striped guard button + charge pips)
  - `G` Sonar Relay Buoy (brass buoy pips)
- **Airlock Submersion Launch**: 1.0s smooth dive launch transition (`renderer.setDiveTransition` + `audio.playDiveSubmerge()`).
- **Drydock Bounties & Post-Dive Manifest**:
  - Show all 6 Mechanical Bounties (with completion stamps, CR rewards, and `深渊主宰 / ABYSSAL MASTER` crown badge) in Drydock & mirror offline fallback in `api.js`.
  - Show `newlyCompletedBounties` + bonus CR + `ballastCharges` stat delta in Drydock Refit and Post-Dive Manifest!
