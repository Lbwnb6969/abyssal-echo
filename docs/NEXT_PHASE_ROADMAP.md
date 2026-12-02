# ABYSSAL ECHO: BATHYSPHERE-09 — High-Order Immersion Roadmap & Design Trade-Offs

## 1. Current Verified Baseline (Commit Ready for Push)

All core simulation, visual atmosphere, spatial audio, and backend persistence upgrades from **v3.0 (`docs/V3_IMMERSION_BLUEPRINT.md`)** are implemented, committed, and verified (**39/39 tests passing**, all JS modules syntax-checked):

| Subsystem | Owner | Status | Key Capabilities Live in Code |
|---|---|---|---|
| **Organic Marching Squares Terrain & Physics** (`public/js/engine/terrain.js`, `world.js`, `lighting.js`, `physics.js`) | GPT-6.2 Astra (high) | ✅ Done (27/27 tests, 384-seed route check >1642m) | Continuous scalar density field, diagonal organic sea cliffs, `getCellRockPolygons`, silent Abyssal Currents, vessel roll `sub.tilt`, lateral `sub.bilgeSlosh`, flare recoil, Emergency Ballast surge |
| **Autonomous Living Ecosystem** (`public/js/engine/ecology.js`) | GPT-6.2 Astra (high) | ✅ Done | Indifferent food chain: Jellies drift in currents & scatter from predators; Silt Stalkers hunt Jellies (emitting 74 dB splash noise) & flee Leviathan roars; Blind Leviathans hunt all real sound sources & broadcast expanding crimson echolocation wavefronts; Mimic breathing tremor; EMP stun states |
| **Subsystems, Acoustics & Tactical Arsenal** (`public/js/engine/subsystems.js`, `acoustics.js`, `simulation.js`, `constants.js`) | GPT-6.2 Astra (high) | ✅ Done | Cuttable Derelict Sealed Vaults, Voltaic EMP (`X`), Emergency Ballast Blow (`B`), Sonar Relay Buoys (`G`), Abyssal Choir Heart (`1480m–1620m`), 6 mechanical bounties (`BOUNTY_DEFS` / `evaluateBounties`), tethered `reelingLoot`, `cabinPower` brownout stability, 64-sample `noiseHistory` ring buffer, bearing-tagged `SONAR_ECHO_RETURN` |
| **Volumetric Organic Renderer & Spatial Audio** (`public/js/renderer.js`, `public/js/audio.js`) | GPT-6.2 Astra (high) | ✅ Done (Chromium & stereo waveform verified) | Smooth organic stratified cliffs + floodlight specular rim glint, Tyndall golden particle scattering in xenon beam, current streamlines, sealed vaults, Choir Heart monolith, EMP arcs, Leviathan waves, reeling plasma winch, curved porthole condensation & sloshing bilge water, `setDiveTransition(progress)`, stereo-panned vents/echoes/roars, 1.59× Silent Running Choir harmonic boost, `playDiveSubmerge()` |
| **Backend Bounties & HTTP Resilience** (`server/storage.js`, `server/server.js`, `tests/api.test.js`) | GPT-6.2 Astra (high) | ✅ Done (12/12 API tests × 5 runs, 0 ECONNRESET) | One-time mechanical bounty awards + `abyssalMaster` flag, safe legacy `store.json` migration, bounded streamed body draining |
| **Diegetic Physical Cockpit, Sonar Chart, Oscilloscope & Drydock Bounties** (`index.html`, `style.css`, `cockpit.js`, `drydock.js`, `main.js`, `api.js`) | **Next → GPT-6.2 Sol (high)** | ⏳ Ready for Execution | Wire all already-built v3.0 engine/renderer/audio/server APIs into physical cabin coupling, live CRT hydrophone oscilloscope, **progressive diegetic Sonar Chart (`Tab` full chart + mini scope)**, **diegetic bezel Return/Target bearing pips**, crisp non-blocking Telex radio flashes, `X`/`B`/`G` arsenal switches, 1.0s airlock submersion launch, and Drydock Bounty Board |

---

## 2. Deep Research & Design Trade-Off Analysis (High-Order Immersion × Effortless Playability)

Synthesizing Gordon Calleja's **Incorporation Model** (*In-Game: From Immersion to Incorporation*) and the craft of ***Subnautica*, *HighFleet*, *Barotrauma*, *Outer Wilds*, *Rain World*, and *Dredge***:

**Core Principle**: **Immersion must NEVER mean unnecessary friction or player frustration.** We avoid bloated cutscenes and long dialogue trees ("别是剧情的"), while **enthusiastically using diegetic navigation tools, spatial charts, subtle directional beacons, and atmospheric radio/black-box fragments** whenever they heighten presence *and* make the game dramatically more fun and intuitive to play!

1. **The Interface *Is* Your Body**: Every hull scrape, Leviathan roar, voltage brownout, and thermal trip physically jolts, dims, and fogs the entire brass instrument console—making every instrument feel real, responsive, and comforting.
2. **Diegetic Guidance Over Blind Frustration (拟物辅助而非纯折磨)**:
   - Give the player an authentic **Progressive Phosphor Sonar Cartography Map** (maps out cavern rock contours automatically as you explore & ping sonar, with `Tab` to expand a clean translucent sonar blueprint overlay!).
   - Give the player **Diegetic Porthole Bezel Compass Pips with Distance (`420m`)**: a warm return-to-dock chevron when heading home / low O₂ / full cargo, plus crisp bearing pips for deployed Relay Buoys, discovered Vaults, SOS signals, and the Abyssal Choir Heart!
3. **Atmospheric Micro-Fragments (非打断式世界氛围残片)**:
   - Zero forced cutscenes or dialogue boxes—instead, crisp 1-line **Mothership Telex / Black-Box Radio Intercepts** fade gently into a small brass telemetry ticker when crossing a new Stratum, picking up predecessor *Bathysphere-07*'s SOS, breaching a sealed vault, or hearing the Choir Heart. Short, haunting, 100% optional to read, and deeply immersive!
4. **Ecological Autonomy**: Creatures interact with currents, vents, and each other regardless of player proximity, making the ocean feel alive and larger than the player.

### Key Architectural Trade-Offs (Immersion + Experience Balance)

| Design Area | Chosen Approach (Diegetic + Great UX) | What We Avoid | Why This Wins |
|---|---|---|---|
| **Cavern Mapping & Orientation** | **Progressive Phosphor Sonar Cartography** (compact console plotter + `Tab` expandable translucent sonar chart) that reveals rock contours as you explore & ping, marking Dock, Buoys, Vaults & Landmarks | Either "zero map at all" (frustrating dark maze getting lost) OR "fully spoiled GTA minimap from tick 0" (kills mystery) | Combines *Subnautica/HighFleet* immersion with genuine cartographer joy and zero navigation frustration. |
| **Objective & Return Guidance** | **Diegetic Porthole-Rim Bearing Chevrons + Distance (`m`)** for `0m DOCK` (prominent when full cargo / low hull / low O₂), active `Relay Buoys`, nearest `SOS / Landmark`, and `Choir Heart` | Either "zero directional help" (annoying blind search) OR "giant neon 3D arcade arrows blocking the view" | Keeps sightlines atmospheric while ensuring the player always feels confident and in control. |
| **World Flavor & Mystery** | **Non-blocking 1-line Brass Telex Radio / Black-Box Intercepts** on major milestones + evocative 1-sentence **Field Notes** in Drydock Vault & Fauna plates | Long unskippable cutscenes, branching dialogue trees, or walls of tutorial text | Gives strong role-play identity ("You are Pilot of Bathysphere-09, descending after lost Bathysphere-07") with zero gameplay interruption. |
| **Vessel Movement Feel** | **Responsive hydrodynamic inertia** with tactile tilt/slosh + optional **Buoyancy Trim (`C`/`V`)** in v4.0 (never sluggish or punishing) | Floaty unresponsive controls or overly punishing micro-management | Tactile weight that feels awesome to pilot from the first 5 seconds. |
| **Visual Post-Processing** | Pure **2D Canvas layered optics** (curved glass vignette, condensation, sloshing bilge meniscus, Tyndall particle lighting, CSS cabin shake/brownout) | Heavy WebGL rewrite | Maintains 60fps deterministic rendering, zero bundler complexity, and crisp hand-crafted Nautical Brass beauty. |

---

## 3. Execution Roadmap for Upcoming Codex Sessions

### Phase 4 — Complete v3.0 Diegetic Cockpit, Progressive Sonar Chart, Compass Pips & Drydock (**Assign to GPT-6.2 Sol, high**)
**Why Sol?** Every v3.0 engine, renderer, audio, and server contract is ALREADY built and tested (39/39 pass). Phase 4 is a 100% explicitly specified UI/UX execution task:
- Wire `#cockpit` physical body coupling (`--cabin-shake-x/y`, `--cabin-tilt`, `--cabin-power`, `--cabin-stress`, `--cabin-thermal`, `--cabin-depth`).
- Upgrade `HULL / O₂ / BATTERY` bars into riveted backlit glass sight-tubes with meniscus highlights and brownout flicker.
- Embed live `<canvas id="hydroscope">` CRT Phosphor Acoustic Oscilloscope + **Progressive Sonar Cartography Mini-Map** (and `Tab` toggleable full-viewport translucent **Sonar Blueprint Chart Overlay** revealing explored cavern contours, Dock, Buoys, Vaults, and last-pinged contacts!).
- Add **Diegetic Porthole-Rim Compass Bearing Pips** with distance (`m`) pointing toward `0m DOCK` (highlighted when cargo full or hull/O₂ low), active Relay Buoys, and Choir Heart.
- Add crisp non-blocking 1-line **Mothership Telex / Atmospheric Intercepts** on stratum transitions, vault breaches, and deep discoveries (zero gameplay interruption!).
- Add guarded tactical brass buttons & keybindings for **EMP (`X`)**, **BALLAST BLOW (`B`)**, and **RELAY BUOY (`G`)**.
- Wire the **1.0s Airlock Seal & Ballast Submersion Sequence** (`renderer.setDiveTransition` + `audio.playDiveSubmerge()`) on dive launch.
- Add the **Mechanical Bounties Board (深渊赏金 / BOUNTIES)** + **Abyssal Master Brass Seal** + atmospheric 1-line Relic/Fauna field notes to Drydock, mirror bounty logic in `api.js` offline fallback, and display `newlyCompletedBounties` + bonus CR in the Post-Dive Manifest.

### Phase 5 — v4.0 "The Living Archive & True Hydrodynamics" (**Assign to GPT-6.2 Astra, high**)
**Why Astra?** Requires deep systemic, procedural-generation, acoustic DSP, and emergent gameplay reasoning:
1. **Monumental Diegetic Landmarks + Haunting Black-Box Radio Fragments (1 per Stratum, Deterministic per Seed)**:
   - *Stratum I (`180–300m`)*: **Snapped Surface Mooring Cable & Sunken Crane Boom** swaying gently in the upper current.
   - *Stratum II (`500–680m`)*: **Collapsed Geothermal Extractor Rig** with cracked amber pressure pipes & dying warning strobe.
   - *Stratum III (`920–1120m`)*: **Crushed Hull of Predecessor *Bathysphere-07*** emitting a rhythmic **SOS Morse hydrophone signal (`... --- ...`)** + a brief intercepted black-box telex burst when you close in, guarding a guaranteed sealed vault or relic!
   - *Stratum IV (`1480–1620m`)*: **The Choir Amphitheater** — monumental fractured basalt columns framing the **Abyssal Choir Heart**.
2. **Engine-Backed Fog-of-War Sonar Cartography Data (`world` + `simulation.js`)**:
   - Upgrade Phase 4's visual map with true engine-persisted explored grid/contour cells + discovered landmark/vault markers in `snapshot.chartState` so the `Tab` Sonar Chart is ultra-fast, accurate, and supports clicking a point on the chart to drop a temporary **Navigational Bearing Marker** on your porthole compass!
3. **Cavern Acoustic Reverb, Thermocline Shimmer, Optional Buoyancy Trim & Persistent Hull Scars**:
   - Adaptive Web Audio cavern reverb scaled by `world.sampleSignedDistance(sub.x, sub.y).distance`.
   - Subtle thermocline shimmer when sonar/light crosses thermal plumes.
   - Optional smooth **Buoyancy Trim (`C`/`V`)** for silent vertical gliding + **Persistent Weld Scars** (`profile.hullScars`) rendered as brass patch plates on your hull until repaired in Drydock.
4. **End-to-End Automated + Live Browser QA Pass**:
   - Expand unit/API tests and verify in real Chromium at `1280×720` and `1920×1080` with zero scrollbars, smooth 60fps performance, and crisp player feel.
