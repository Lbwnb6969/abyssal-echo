# Codex Handoff Prompts — ABYSSAL ECHO: BATHYSPHERE-09

> **Model Delegation Rule**:
> - **Prompt 1 → `gpt-6.2-sol` (`model_reasoning_effort="high"`)**: Pure, 100%-specified execution of **Phase 4** (wiring the already-complete v3.0 engine, renderer, spatial audio, and backend into the physical brass cockpit, CRT oscilloscope, progressive Sonar Cartography Chart, diegetic bezel compass pips, non-blocking Telex radio flashes, tactical arsenal controls, airlock launch transition, and Drydock Bounties).
> - **Prompt 2 → `gpt-6.2-astra` (`model_reasoning_effort="high"`)**: Deep-thinking systems, spatial worldbuilding, engine-backed interactive sonar chart waypoint marking, DSP acoustics, and hydrodynamics for **Phase 5 (v4.0 "The Living Archive & True Hydrodynamics")**, run *after* Prompt 1 is verified and committed.

---

## Prompt 1 — Phase 4 Execution (Assign to **GPT-6.2 Sol**, `high` reasoning)

```text
You are the Senior UI, Cockpit & Frontend Integration Engineer (GPT-6.2 Sol, high reasoning) executing Phase 4 of ABYSSAL ECHO: BATHYSPHERE-09.

First, read:
- docs/V3_IMMERSION_BLUEPRINT.md (especially Section 4)
- docs/NEXT_PHASE_ROADMAP.md
- public/js/engine/simulation.js (exact snapshot & summary fields + triggerEmp / triggerBallastBlow / dropBeacon)
- public/js/engine/constants.js (BOUNTY_DEFS, evaluateBounties, CHOIR_HEART_DEF, UPGRADE_DEFS.bay.stats.ballastCharges, DOCK_ZONE, WORLD_WIDTH, WORLD_HEIGHT)
- public/js/renderer.js (setDiveTransition(progress) & handleEvents)
- public/js/audio.js (playDiveSubmerge() & handleEvents)
- server/storage.js (completeDive response: { profile, diveRecord, newlyCompletedBounties, bountyCredits })
- public/index.html, public/css/style.css, public/js/cockpit.js, public/js/drydock.js, public/js/main.js, public/js/api.js

### Design Philosophy (Immersion + Great Player Experience):
Do NOT make the player suffer blind navigation! Combine authentic Nautical Brass & Phosphor CRT diegetic craft with genuinely helpful, effortless navigation and atmospheric flavor (progressive Sonar Chart, porthole-rim distance/bearing pips, and concise non-blocking 1-line Telex radio intercepts).

### Scope (edit ONLY public/index.html, public/css/style.css, public/js/cockpit.js, public/js/drydock.js, public/js/main.js, public/js/api.js):
Do NOT modify public/js/engine/*, public/js/renderer.js, public/js/audio.js, server/*, or tests/*.

### Exact Requirements:

1. **Physical Cabin Body Coupling ("The Interface Is Your Body")**:
   - Every animation frame in cockpit.js update(snapshot, canDock, dt), drive CSS custom properties on #cockpit (this.root):
     - --cabin-shake-x: (camera.shakeX * 0.65).toFixed(2) + 'px'
     - --cabin-shake-y: (camera.shakeY * 0.65).toFixed(2) + 'px'
     - --cabin-tilt: ((sub.tilt || 0) * 1.8).toFixed(3) + 'deg'
     - --cabin-power: clamp(sub.cabinPower ?? 1, 0.15, 1).toFixed(3)
     - --cabin-stress: clamp((sub.crushRatio - 0.8) / 0.3, 0, 1).toFixed(3)
     - --cabin-thermal: clamp((sub.heat - 65) / 35 + (sub.inVent ? 0.35 : 0), 0, 1).toFixed(3)
     - --cabin-depth: clamp(sub.depthMeters / 1650, 0, 1).toFixed(3)
   - Toggle classes on #cockpit:
     - .silent (sub.silentRunning)
     - .brownout ((sub.cabinPower ?? 1) < 0.72 || sub.thermalTrip > 0)
     - .overpressure (sub.crushRatio >= 0.85)
     - .in-current (!!sub.inCurrent)
   - In style.css:
     - Apply GPU-composited transform: translate3d(var(--cabin-shake-x, 0px), var(--cabin-shake-y, 0px), 0) rotate(var(--cabin-tilt, 0deg)) to #cockpit (keep #play-screen overflow: hidden so shake never creates scrollbars).
     - During .brownout, smoothly dim gauge faces and panel lamps via --cabin-power with subtle emergency crimson glow and flicker when thermalTrip > 0.
     - Upgrade .viewport-frame and .viewport into a heavier riveted cast-iron & tarnished-brass porthole bezel with depth-reactive rim tint and thermal amber glow.
     - Upgrade .vital .bar into recessed glass sight-tubes with brass end-caps, graduated tick marks, liquid meniscus specular highlight, and critical red pulse.

2. **Live CRT Phosphor Acoustic Oscilloscope + Progressive Sonar Cartography Chart**:
   - Embed a compact CRT instrument inside #noise-panel (cleanly sized so 1280x720 has zero overflow): <canvas id="hydroscope" class="hydroscope" aria-label="声学示波器与水听器"></canvas>.
     - Left ~65%: Live phosphor waveform plotting snapshot.noiseHistory (last 64 { db, spike, predator } samples) with subtle dB graticules and crimson spike flashes.
     - Right ~35%: Miniature 360-degree passive hydrophone bearing radar synced to snapshot.bearings (vent=#ff9749, relic/choir=#ffe386, beacon=#ffcf66, predator/leviathan_ping=#ff384c, decoy=#3cf2d8, harmonic=#d394ff).
   - Add a **Progressive Diegetic Sonar Cartography Chart Overlay** (`Tab` key or compact bezel button `[TAB] 海图 CHART` in `.scope-status`):
     - Inside `.viewport` (positioned cleanly over `#ocean`, pointer-events: none unless interactive, hidden by default, toggled via `Tab` key or button), render `<canvas id="sonar-chart" class="sonar-chart" hidden></canvas>`.
     - Track explored cavern knowledge per dive inside cockpit.js (reset on `cockpit.reset()`):
       - Record explored cells around `sub` (radius ~260px) and around every active `echoSegment` from `snapshot.echoes.echoSegments` so the chart **progressively draws the organic abyssal cavern contours you have visited or sonar-pinged**!
       - Record discovered unopened/opened `vaults`, `vents`, and `choir_heart` once within ~320px or pinged by sonar.
     - Draw a crisp, translucent Nautical Phosphor Blueprint chart of the trench (`0m–1650m`) showing:
       - Depth stratum bands (`350m`, `750m`, `1200m`, `1650m`) & crush-depth dashed red line (`stats.crushDepth`)!
       - Explored cavern wall contours in glowing phosphor teal.
       - `0m DOCK` marker (amber brass anchor icon), player Bathysphere-09 position + aim cone arrow, deployed Relay Buoys (gold diamonds), discovered Sealed Vaults (amber squares), and recent echo blips!
     - Never pauses the game when toggled (like *Subnautica* Seaglide map / *Diablo* translucent overlay) so piloting with chart open feels seamless and thrilling!

3. **Diegetic Porthole-Rim Compass Bearing Pips & Non-Blocking Telex Radio Ticker**:
   - Add a lightweight diegetic overlay layer inside `.viewport` (or rendered neatly on a small overlay/DOM markers along the porthole rim) displaying crisp, subtle directional bearing chevrons with distance in meters (`m`):
     - **Return to Dock (`↑ 船坞 340m`)**: subtle brass chevron at top/edge pointing toward `DOCK_ZONE`, automatically highlighting warm gold when cargo is full (`sub.cargo.length >= stats.cargoCapacity`), oxygen `< 35%`, hull `< 40%`, or `choir_heart` is aboard!
     - **Active Relay Buoys (`◆ 浮标 180m`)**: warm gold pip pointing to nearest deployed buoy.
     - **Choir Heart Signal (`✦ 圣咏 290m`)**: faint violet-gold harmonic pip when within `900m` (`choir` bearing active) or once discovered!
   - Add a compact, non-blocking 1-line **Mothership Telex / Atmospheric Intercept Strip** (`.telex-strip` tucked neatly along the top-inside edge of `.viewport`, fading cleanly after 4.5s, NEVER blocking controls or requiring dismissal):
     - Trigger brief, atmospheric Chinese+English bilingual 1-liners ONCE per dive milestone (reset on new dive):
       - Crossing 350m (Stratum II): `母舰电文 // 进入热泉峡谷 · 上升流可借力并掩蔽声噪`
       - Crossing 750m (Stratum III): `母舰电文 // 低语重压海沟 · 盲眼利维坦出没 · 建议静默潜航 [Q]`
       - Crossing 1200m (Stratum IV): `黑匣子截获 // 探测到深渊圣咏谐波 · 1480m 以下存在超高价值核心`
       - First Vault Breached / First Relic / Choir Heart Harvested: crisp 1-line atmospheric confirmation!

4. **Full Tactical Arsenal Controls & Keybindings**:
   - Expand #weapons-panel in cockpit.js & style.css into a compact, zero-overflow riveted tactical arsenal deck containing:
     - SONAR PING [Space] (charge ring, data-command="ping")
     - DECOY FLARE [F] (tube rack, data-command="decoy")
     - VOLTAIC EMP [X] (capacitor cooldown ring/bar + 20 BAT indicator, data-command="emp", disabled when sub.empCooldown > 0 || sub.thermalTrip > 0 || sub.battery < 20)
     - BALLAST BLOW [B] (hazard-striped brass guard button + pneumatic charge pips for sub.ballastCharges / stats.ballastCharges, active glow while sub.ballastBoostTimer > 0, data-command="ballast")
     - RELAY BUOY [G] (brass dispenser button + 3 buoy pips for sub.beacons, data-command="beacon")
   - In main.js:
     - Add bindings: KeyX: 'emp', KeyB: 'ballast', KeyG: 'beacon', Tab: 'chart' (remember event.preventDefault() on Tab while piloting!).
     - Handle 'emp' -> sim.triggerEmp(), 'ballast' -> sim.triggerBallastBlow(), 'beacon' -> sim.dropBeacon(), 'chart' -> cockpit.toggleChart().
   - Update .scope-footer key legend concisely (including `Tab` 海图, `Space` 声呐, `X` EMP, `B` 急吹, `G` 浮标) without wrapping or overflowing on 1280x720.
   - Update cockpit.js handleEvents() & alert banner for VAULT_BREACHED, EMP_BLAST, BALLAST_BLOW, BEACON_DROPPED, sub.inCurrent, sub.cuttingVault, and include CHOIR_HEART_DEF in cockpit sample lookup map!

5. **Physical Airlock Seal & 1.0s Submersion Launch Transition (main.js)**:
   - In launch(), set diveTransition = 1.0, call renderer.setDiveTransition(1), and call audio.playDiveSubmerge() instead of audio.playDockHiss().
   - Decay diveTransition over 1.0s in the main RAF loop and call renderer.setDiveTransition(diveTransition) each frame; reset to 0 on abort/exit.

6. **Drydock Mechanical Bounties Board, Field Notes, Offline Parity & Post-Dive Manifest**:
   - In drydock.js:
     - Add ballastCharges: ['压载急吹', '次'] to statLabels.
     - Add a **深渊赏金 BOUNTIES** tab (id="tab-bounties", updating keyboard tab navigation dynamically for 4 tabs) showing all 6 BOUNTY_DEFS with zhName, name, descZh, +CR reward, and brass COMPLETED stamp for profile.completedBounties.
     - Show gleaming **深渊主宰 · ABYSSAL MASTER** brass seal in `.dock-heading` when profile.abyssalMaster === true.
     - Add concise evocative 1-sentence field notes to discovered Relics & Fauna cards so discovering them feels deeply rewarding.
     - Show `压载急吹 BALLAST {stats.ballastCharges}` in `.dock-condition`.
   - In api.js:
     - Import BOUNTY_DEFS and evaluateBounties from ./engine/constants.js.
     - Send vaultsBreached, alertsTriggered, choirHeartExtracted in completeDive().
     - Mirror completedBounties, abyssalMaster, ballastCharges, newlyCompletedBounties, bountyCredits in offline localStorage mode with safe migration for existing offline profiles.
   - In main.js:
     - Display newlyCompletedBounties + bountyCredits (and Choir Master unlock) in #summary-overlay!

### Verification:
- Run node --check on all modified JS files.
- Run node --test tests/simulation.test.js tests/api.test.js (must remain 39/39 green!).
- Start node server/server.js on a free port and verify in Chromium at 1280x720 AND 1920x1080:
  - Zero console errors, zero uncaught exceptions.
  - Zero horizontal/vertical page scrollbars on Title, Playing Cockpit (with & without Tab Sonar Chart open), Overlays, and all 4 Drydock tabs.
  - Space, X, B, G, Tab, Q, L, E all trigger cleanly and update the cockpit visually.
```

---

## Prompt 2 — Phase 5 "v4.0 The Living Archive & True Hydrodynamics" (Assign to **GPT-6.2 Astra**, `high` reasoning — run AFTER Prompt 1 is committed)

```text
You are the Principal Game Architect, Simulation Engineer & Audio-Visual Director (GPT-6.2 Astra, high reasoning) executing Phase 5 (v4.0 "The Living Archive & True Hydrodynamics") for ABYSSAL ECHO: BATHYSPHERE-09.

First, read docs/GAME_DESIGN.md, docs/V3_IMMERSION_BLUEPRINT.md, docs/NEXT_PHASE_ROADMAP.md, and inspect the current codebase across public/js/engine/*, public/js/*, server/*, and tests/*.

### Mission:
Elevate ABYSSAL ECHO to unforgettable high-order immersion (代入感) paired with smooth, deeply gratifying gameplay feel—combining rich environmental landmarks, interactive sonar cartography, living cavern acoustics, and vessel identity. Before making large edits, create a git safety branch backup/v3-complete if the working tree is clean.

### 4 Core Pillars to Design, Implement & Verify:

1. **Monumental Diegetic Landmarks + Predecessor B-07 SOS Signal (1 per Stratum, Deterministic per Seed)**:
   - Extend world.js with world.landmarks (4 deterministic monuments, guaranteed collision-safe and positioned cleanly near navigable routes/chambers):
     - Stratum I (180–300m): `mooring_boom` — sunken surface mooring crane boom & swaying snapped steel cable.
     - Stratum II (500–680m): `geothermal_rig` — collapsed seabed thermal extractor frame with cracked glowing amber pipes & dying warning strobe.
     - Stratum III (920–1120m): `predecessor_b07` — crushed, scarred hull of predecessor Bathysphere-07 wedged in a canyon alcove, emitting a rhythmic **SOS Morse hydrophone signal (`... --- ...`)** (`kind: 'sos'`, range `850px`, +50% in Silent Running) and anchored near a guaranteed sealed vault or relic! Emit a one-time `LANDMARK_DISCOVERED` event when approached so the cockpit Telex strip flashes a haunting 1-line black-box intercept (e.g., `[B-07 黑匣子]: ...不要开灯...它在听我们的声呐...`).
     - Stratum IV (1480–1620m): `choir_amphitheater` — monumental fractured basalt cathedral arches surrounding `choir-heart-0`.
   - Render all 4 landmarks with rich nautical-industrial craft in renderer.js, and synthesize the subtle eerie SOS Morse acoustic ping in audio.js when in hydrophone range (magnified in Silent Running!).

2. **Engine-Backed Interactive Sonar Cartography & Click-to-Pin Waypoint**:
   - Move/upgrade fog-of-war discovery tracking into simulation.js (`snapshot.chartState`: explored coarse cells, discovered landmarks/vaults/vents, plus `sim.setNavWaypoint(x, y)` / `sim.clearNavWaypoint()`).
   - Allow clicking anywhere on the expanded `Tab` Sonar Chart to pin/clear a custom brass **Navigational Waypoint** (`navWaypoint`) that immediately appears on the porthole-rim compass with live distance (`m`) and auto-clears upon arrival (< 65px)!

3. **Cavern Acoustic Reverb, Thermocline Shimmer, Optional Buoyancy Trim & Persistent Hull Scars**:
   - Expose `sub.cavernClearance` (`world.sampleSignedDistance(sub.x, sub.y).distance`) in simulation.js and drive an adaptive lightweight Web Audio feedback-delay cavern reverb bus in audio.js (tight rocky chimneys sound crisp and echoey; vast Stratum IV vaults sound deep and hollow!).
   - Subtly refract/shimmer sonar echo segments & light beams crossing active hydrothermal plumes in renderer.js.
   - Add smooth optional **Buoyancy Trim** (`sub.buoyancyTrim` in `[-1, 1]`, adjusted via `C` sink / `V` rise / `Shift+C` neutral, auto-zeroed at Dock) giving silent vertical trim force (`±140` px/s²) to help balance heavy cargo without noisy thrusters.
   - Track persistent **Hull Battle Scars** (`profile.hullScars` 0..6, incremented when extracting after severe hull damage < 40% or >= 2 breaches, cleared on Drydock `repair`/`full` service) and render riveted brass weld patch plates on the bathysphere hull in renderer.js!

4. **Comprehensive Verification & Polish**:
   - Add thorough tests in tests/simulation.test.js and tests/api.test.js covering all 4 landmarks, SOS Morse bearings, `LANDMARK_DISCOVERED`, `chartState` & `navWaypoint`, `cavernClearance`, `buoyancyTrim`, and `hullScars` persistence/clearing.
   - Verify 100% test pass rate and run full Chromium visual & interactive check at 1280x720 and 1920x1080 (zero errors, zero scrollbars, smooth 60fps).
```
