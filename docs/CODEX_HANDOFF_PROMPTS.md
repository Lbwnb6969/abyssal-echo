# Codex Handoff Prompts — ABYSSAL ECHO: BATHYSPHERE-09

> **Model Delegation Rule**:
> - **Prompt 1 → `gpt-6.2-sol` (`model_reasoning_effort="high"`)**: Pure, 100%-specified execution of **Phase 4** (wiring the already-complete v3.0 engine, renderer, spatial audio, and backend into the physical brass cockpit, CRT hydrophone oscilloscope, tactical arsenal controls, airlock launch transition, and Drydock Bounties).
> - **Prompt 2 → `gpt-6.2-astra` (`model_reasoning_effort="high"`)**: Deep-thinking systems, spatial worldbuilding, DSP acoustics, and hydrodynamics for **Phase 5 (v4.0 "The Living Archive & True Hydrodynamics")**, run *after* Prompt 1 is verified and committed.

---

## Prompt 1 — Phase 4 Execution (Assign to **GPT-6.2 Sol**, `high` reasoning)

```text
You are the Senior UI, Cockpit & Frontend Integration Engineer (GPT-6.2 Sol, high reasoning) executing Phase 4 of ABYSSAL ECHO: BATHYSPHERE-09.

First, read:
- docs/V3_IMMERSION_BLUEPRINT.md (especially Section 4)
- docs/NEXT_PHASE_ROADMAP.md
- public/js/engine/simulation.js (exact snapshot & summary fields + triggerEmp / triggerBallastBlow / dropBeacon)
- public/js/engine/constants.js (BOUNTY_DEFS, evaluateBounties, CHOIR_HEART_DEF, UPGRADE_DEFS.bay.stats.ballastCharges)
- public/js/renderer.js (setDiveTransition(progress) & handleEvents)
- public/js/audio.js (playDiveSubmerge() & handleEvents)
- server/storage.js (completeDive response: { profile, diveRecord, newlyCompletedBounties, bountyCredits })
- public/index.html, public/css/style.css, public/js/cockpit.js, public/js/drydock.js, public/js/main.js, public/js/api.js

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
     - Apply subtle GPU-composited transform: translate3d(var(--cabin-shake-x, 0px), var(--cabin-shake-y, 0px), 0) rotate(var(--cabin-tilt, 0deg)) to #cockpit (never causing scrollbars; keep #play-screen overflow: hidden!).
     - During .brownout, dim gauge faces and panel lamps smoothly (filter brightness driven by --cabin-power, emergency crimson glow on critical indicators, subtle flicker keyframe when thermalTrip > 0).
     - Upgrade .viewport-frame and .viewport into a heavier riveted cast-iron & tarnished-brass porthole bezel with subtle depth-reactive outer rim tint and thermal amber glow when --cabin-thermal rises.
     - Upgrade .vital .bar into recessed glass sight-tubes with brass end-caps, graduated tick marks, liquid meniscus specular highlight, and critical red pulse.

2. **Live CRT Phosphor Acoustic Oscilloscope & Passive Bearing Scope**:
   - Add a compact diegetic CRT instrument inside #noise-panel (or cleanly integrated beneath the Noise needle dial without breaking 1280x720 zero-scroll fit): <canvas id="hydroscope" class="hydroscope" aria-label="声学示波器与水听器"></canvas>.
   - In cockpit.js, render #hydroscope every frame using ONLY real simulation data:
     - Left ~68%: Phosphor green/cyan CRT waveform plotting snapshot.noiseHistory (last 64 entries of { db, spike, predator }) with subtle horizontal dB graticule lines, glowing phosphor trace, and crimson peak flashes on predator/spike events.
     - Right ~32%: Miniature 360-degree circular passive hydrophone bearing radar synced to snapshot.bearings (vent=#ff9749, relic/choir=#ffe386, beacon=#ffcf66, predator/leviathan_ping=#ff384c, decoy=#3cf2d8, harmonic=#d394ff).
     - Respect .silent emerald phosphor shift and .brownout dimness!

3. **Full Tactical Arsenal Controls & Keybindings**:
   - Expand #weapons-panel in cockpit.js & style.css into a compact, zero-overflow riveted tactical arsenal deck containing:
     - SONAR PING [Space] (existing charge ring button, data-command="ping")
     - DECOY FLARE [F] (existing tube-rack button, data-command="decoy")
     - VOLTAIC EMP [X] (data-command="emp", displays capacitor cooldown ring/bar + "20 BAT" indicator, disabled when sub.empCooldown > 0 || sub.thermalTrip > 0 || sub.battery < 20)
     - BALLAST BLOW [B] (data-command="ballast", red-black hazard-striped brass guard button with pneumatic charge pips for sub.ballastCharges / stats.ballastCharges, active glow while sub.ballastBoostTimer > 0, disabled when sub.ballastCharges <= 0)
     - RELAY BUOY [G] (data-command="beacon", brass dispenser button with 3 buoy pips for sub.beacons, disabled when sub.beacons <= 0)
   - In main.js:
     - Add bindings: KeyX: 'emp', KeyB: 'ballast', KeyG: 'beacon'.
     - Handle commands 'emp' -> sim.triggerEmp(), 'ballast' -> sim.triggerBallastBlow(), 'beacon' -> sim.dropBeacon().
   - Update .scope-footer key legend concisely so new tactical keys (Space / X / B / G) are discoverable without clutter or line wrapping.
   - Update cockpit.js handleEvents() & alert banner for new events:
     - VAULT_BREACHED -> flash '密封舱已切开 · VAULT BREACHED'
     - EMP_BLAST -> flash '伏特脉冲释放 · EMP DISCHARGE'
     - BALLAST_BLOW -> flash '应急压载急吹 · BALLAST BLOW'
     - BEACON_DROPPED -> flash '中继浮标已布放 · BUOY DEPLOYED'
     - Show sub.inCurrent subtle status ('深海潜流 · ABYSSAL CURRENT') and sub.cuttingVault feedback when idle/non-urgent.
     - Also support CHOIR_HEART_DEF in the cockpit sample lookup map (so harvesting Choir Heart shows '+ 深渊圣咏核心 · 900 CR' and renders a gleaming gold slot in the cargo bay!).

4. **Physical Airlock Seal & 1.0s Submersion Launch Transition (main.js)**:
   - When launching a dive in launch(), set a diveTransition timer = 1.0, call renderer.setDiveTransition(1), and call audio.playDiveSubmerge() instead of audio.playDockHiss()!
   - In the main requestAnimationFrame loop, while diveTransition > 0, decay diveTransition = Math.max(0, diveTransition - dt / 1.0) and pass renderer.setDiveTransition(diveTransition) before renderer.render(sim, snapshot). Reset diveTransition = 0 on abort/exit.

5. **Drydock Mechanical Bounties Board, Stat Labels, Offline Parity & Post-Dive Manifest**:
   - In drydock.js:
     - Add ballastCharges: ['压载急吹', '次'] to statLabels so Tier-3 Bay upgrade displays properly without undefined error!
     - Add a 4th tab or clean integrated section in Drydock: **深渊赏金 BOUNTIES** (either a 4th tab id="tab-bounties" or a prominent panel in Vault & Bounties — update keyboard tab navigation dynamically based on tabs.length!). Show all 6 BOUNTY_DEFS from constants.js with zhName, name, descZh, reward (+CR), and brass COMPLETED stamp when id is in profile.completedBounties.
     - Display a gleaming **深渊主宰 · ABYSSAL MASTER** brass insignia in the Drydock header (.dock-heading) when profile.abyssalMaster === true!
     - Update .dock-condition to also show 压载急吹 BALLAST {stats.ballastCharges}.
   - In api.js:
     - Import BOUNTY_DEFS and evaluateBounties from ./engine/constants.js.
     - Include vaultsBreached, alertsTriggered, choirHeartExtracted in completeDive() POST payload!
     - Mirror completedBounties, abyssalMaster, ballastCharges, newlyCompletedBounties, and bountyCredits in offline localStorage mode (with safe migration for existing stored offline profiles).
   - In main.js:
     - Capture { profile, newlyCompletedBounties, bountyCredits } from api.completeDive(manifest) in saveManifest(), and display newly completed bounties + bonus CR (and Choir Master crown if unlocked!) inside #manifest-relics / a dedicated #manifest-bounties line in #summary-overlay!

### Verification:
- Run node --check on all modified JS files.
- Run node --test tests/simulation.test.js tests/api.test.js (must remain 39/39 green!).
- Start the local server (node server/server.js on a free port) and verify in headless/real Chromium at 1280x720 AND 1920x1080:
  - Zero console errors or uncaught exceptions.
  - Zero horizontal/vertical page scrollbars on Title, Playing Cockpit, Pause/Summary Overlays, and all Drydock tabs.
  - Clicking/pressing Space, X, B, G, Q, L, E triggers simulation + cockpit feedback cleanly.
  - Extracting with qualifying stats displays newly completed bounties and updates Drydock.
```

---

## Prompt 2 — Phase 5 "v4.0 The Living Archive & True Hydrodynamics" (Assign to **GPT-6.2 Astra**, `high` reasoning — run AFTER Prompt 1 is committed)

```text
You are the Principal Game Architect, Simulation Engineer & Audio-Visual Director (GPT-6.2 Astra, high reasoning) executing Phase 5 (v4.0 "The Living Archive & True Hydrodynamics") for ABYSSAL ECHO: BATHYSPHERE-09.

First, read docs/GAME_DESIGN.md, docs/V3_IMMERSION_BLUEPRINT.md, docs/NEXT_PHASE_ROADMAP.md, and inspect the current codebase across public/js/engine/*, public/js/*, server/*, and tests/*.

### Mission:
Push ABYSSAL ECHO to true masterpiece-grade high-order presence (代入感 — Gordon Calleja's Incorporation + Subnautica / Rain World / Barotrauma / HighFleet craft) with ZERO narrative bloat or dialogue trees. Before editing, create a git safety branch backup/v3-complete if the working tree is clean.

### 4 Core Pillars to Design, Implement & Verify:

1. **Monumental Diegetic Landmarks (1 per Stratum, Deterministic per Seed — Zero Text Logs)**:
   - Extend world.js with world.landmarks (4 deterministic architectural/geological monuments, one per Stratum, guaranteed collision-safe and visible along or adjacent to main/side chambers):
     - Stratum I (180–300m): `mooring_boom` — sunken steel crane boom & swaying snapped mooring cable descending from rock shelf.
     - Stratum II (500–680m): `geothermal_rig` — collapsed seabed thermal extractor frame with cracked glowing amber pressure pipes & dying warning strobe.
     - Stratum III (920–1120m): `predecessor_b07` — crushed, scarred hull of predecessor Bathysphere-07 wedged into a canyon wall, emitting a rhythmic **SOS Morse hydrophone signal (`... --- ...`)** detectable on Passive Hydrophone (`kind: 'sos'`, range `850px`, +50% in Silent Running) and anchored near a sealed vault or relic!
     - Stratum IV (1480–1620m): `choir_amphitheater` — monumental fractured basalt columns & resonant golden arches surrounding `choir-heart-0`.
   - Render all 4 landmarks with rich, atmospheric nautical-industrial silhouette craft in renderer.js, and synthesize the subtle eerie SOS Morse acoustic ping in audio.js when within hydrophone range (magnified in Silent Running!).

2. **Cavern Acoustic Reverb & Thermocline Sonar Shimmer**:
   - In acoustics.js / simulation.js: expose `sub.cavernClearance` (local `world.sampleSignedDistance(sub.x, sub.y).distance`) and `thermocline` shimmer metadata when sonar waves cross active thermal vents.
   - In audio.js: add a lightweight procedural Web Audio feedback-delay cavern reverb bus whose wet mix & decay time adapt continuously to `sub.cavernClearance` (tight rocky chimneys = sharp claustrophobic echoes; vast Stratum IV abyss = deep hollow resonance).
   - In renderer.js: subtly refract/shimmer sonar echo segments & floodlight dust passing through superheated hydrothermal vent plumes.

3. **Buoyancy Trim Valve & Persistent Hull Battle Scars**:
   - In physics.js / subsystems.js / simulation.js:
     - Add subtle manual **Buoyancy Trim** (`sub.buoyancyTrim` in `[-1, 1]`, default `0`, adjusted by `C` heavier / `V` lighter or zeroed automatically at Dock) that applies a gentle vertical trim force (`±140` px/s² equivalent) to help skilled pilots counteract heavy cargo mass or float silently without firing noisy vertical thrusters!
     - Track severe breach scars: when a dive extracts after dropping below 40% hull or suffering >= 2 breaches, emit `hullScarsAdded` in `getDiveSummary()`.
   - In server/storage.js & api.js: persist `profile.hullScars` (0..6, cleared to 0 on Drydock `repair` or `full` service) and pass `hullScars` into `AbyssSimulation` so renderer.js draws subtle riveted brass patch plates on the bathysphere hull reflecting the vessel's lived history!
   - Wire minimal diegetic Buoyancy Trim indicator + `C`/`V` keys in cockpit.js & main.js without cluttering the cockpit.

4. **Comprehensive Verification & Polish**:
   - Add unit tests in tests/simulation.test.js and tests/api.test.js covering landmarks, SOS Morse hydrophone bearings, cavernClearance, buoyancyTrim silent vertical control, and hullScars persistence/clearing.
   - Ensure ALL tests pass 100%, run full Chromium visual & interactive check at 1280x720 and 1920x1080, and audit frame time (< 8ms/frame).
```
