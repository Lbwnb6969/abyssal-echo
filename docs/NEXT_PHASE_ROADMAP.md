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
| **Diegetic Physical Cockpit, Live Oscilloscope & Drydock Bounties** (`index.html`, `style.css`, `cockpit.js`, `drydock.js`, `main.js`, `api.js`) | **Next → GPT-6.2 Sol (high)** | ⏳ Ready for Execution | Wire all already-built v3.0 engine/renderer/audio/server APIs into physical cabin coupling, live CRT hydrophone oscilloscope, `X`/`B`/`G` arsenal switches, 1.0s airlock submersion launch, and Drydock Bounty Board |

---

## 2. Deep Research & Design Trade-Off Analysis (High-Order Presence / 代入感)

Synthesizing Gordon Calleja's **Incorporation Model** (*In-Game: From Immersion to Incorporation*) and the non-verbal design craft of ***HighFleet*, *Iron Lung*, *Subnautica*, *Rain World*, *Nauticrawl*, *Barotrauma*, and *Dredge*** yields four non-negotiable laws for transcendent immersion:

1. **The Interface *Is* Your Body**: The player should never feel like they are clicking a webpage wrapped around a canvas. Every hull scrape, Leviathan roar, voltage brownout, and thermal trip must physically jolt, dim, and fog the *entire* brass instrument console.
2. **Constraint & Calibrated Sensory Friction**: Never add an arcade minimap, floating HP numbers, or glowing quest arrows. Replacing convenience with physical tools (Relay Buoys, Passive Hydrophone Bearings, CRT Noise Oscilloscope, Power Bus trade-offs) eliminates "autopilot gaming" and forces cognitive incorporation.
3. **Ecological Autonomy (The World Does Not Care About You)**: Creatures must interact with currents, vents, and each other regardless of player proximity. Watching a school of jellies suddenly panic or a Stalker flee in terror *before* you hear the Leviathan click creates genuine ontological transportation.
4. **Let Geometry & Sound Echo History (Zero Text Exposition)**: Storytelling belongs in broken architecture, spatial landmarks, and acoustic ghosts—never in dialogue boxes or lore paragraphs.

### Key Architectural Trade-Offs (What We Commit To vs. What We Deliberately Reject)

| Design Choice | Chosen Approach (High Presence) | Rejected Alternative (Immersion Breaker) | Rationale |
|---|---|---|---|
| **Navigation in Dark Caverns** | Moored brass **Sonar Relay Buoys (`G`)** + **Passive Hydrophone Bearing Arcs** + **Distinct Architectural Landmarks** | Top-right minimap / fog-of-war radar map / glowing objective waypoints | Minimaps collapse spatial memory into staring at a corner icon; landmarks + buoys make the player *inhabit* the cavern geometry. |
| **Acoustic Feedback** | Live **64-sample CRT Phosphor Oscilloscope + 360° Bearing Scope** driven directly by `snapshot.noiseHistory` & `snapshot.bearings` | Floating numerical threat indicators or enemy alert icons above creatures | Forces the player to read instruments like a real submariner, turning sound into tactile tension. |
| **Vessel Movement Feel** | **Hydrodynamic inertia + cargo mass drag + optional Neutral Buoyancy Trim valve** (v4.0) | Instant crisp arcade 8-way twin-stick movement | Calibrated friction makes ascending from 1,500m with a heavy Choir Heart feel physically desperate and heroic. |
| **Environmental Storytelling** | **Silent Physical Monuments**: Predecessor *Bathysphere-07* crushed hull emitting rhythmic Morse SOS on passive hydrophone; snapped mooring cables; collapsed geothermal rig; Choir basalt columns | Pop-up PDA audio logs, NPC radio chatter, quest journal text | Zero story bloat; lets geometry and sound evoke awe, dread, and curiosity directly. |
| **Visual Post-Processing** | Pure **2D Canvas layered optics** (curved glass vignette, condensation, sloshing bilge meniscus, Tyndall particle lighting, CSS cabin shake/brownout) | Rewriting entire renderer into WebGL/Three.js | Preserves 60fps deterministic rendering, zero build/bundler complexity, crisp Nautical Brass hand-crafted aesthetic, and instant browser loading. |

---

## 3. Execution Roadmap for Upcoming Codex Sessions

### Phase 4 — Complete v3.0 Diegetic Cockpit & Drydock Wiring (**Assign to GPT-6.2 Sol, high**)
**Why Sol?** Every single engine field, renderer method (`setDiveTransition`), audio cue (`playDiveSubmerge`), and API response (`newlyCompletedBounties`, `bountyCredits`, `abyssalMaster`) is ALREADY implemented and tested. Phase 4 is a 100% explicitly specified frontend wiring & tactile CSS/DOM execution task.
- Wire `#cockpit` physical body coupling (`--cabin-shake-x/y`, `--cabin-tilt`, `--cabin-power`, `--cabin-stress`, `--cabin-thermal`, `--cabin-depth`).
- Upgrade `HULL / O₂ / BATTERY` bars into riveted backlit glass sight-tubes with meniscus highlights and brownout flicker.
- Embed live `<canvas id="hydroscope">` CRT Phosphor Acoustic Oscilloscope + 360° miniature passive bearing ring.
- Add guarded tactical brass buttons & keybindings for **EMP (`X`)**, **BALLAST BLOW (`B`)**, and **RELAY BUOY (`G`)**.
- Wire the **1.0s Airlock Seal & Ballast Submersion Sequence** (`renderer.setDiveTransition` + `audio.playDiveSubmerge()`) on dive launch.
- Add the **Mechanical Bounties Board (深渊赏金 / BOUNTIES)** + **Abyssal Master Brass Seal** to Drydock, mirror bounty logic in `api.js` offline fallback, and display `newlyCompletedBounties` + bonus CR in the Post-Dive Manifest.
- Verify responsive fit with **zero vertical scroll / zero clipping** at `1280×720`, `1440×900`, and `1920×1080`.

### Phase 5 — v4.0 "The Living Archive & True Hydrodynamics" (**Assign to GPT-6.2 Astra, high**)
**Why Astra?** Requires deep systemic, procedural-generation, acoustic DSP, and emergent gameplay reasoning.
1. **Monumental Diegetic Landmarks (1 per Stratum, Deterministic per Seed)**:
   - *Stratum I (`180–300m`)*: **Snapped Surface Mooring Cable & Sunken Crane Boom** swaying gently in the upper current.
   - *Stratum II (`500–680m`)*: **Collapsed Geothermal Extractor Rig** with cracked amber pressure pipes, sputtering vent jets, and a dying warning strobe.
   - *Stratum III (`920–1120m`)*: **Crushed Hull of Predecessor *Bathysphere-07*** wedged in a narrow canyon ledge — emits a faint, haunting **SOS Morse hydrophone pulse (`... --- ...`)** detectable in Silent Running (`Q`) from `850px` away, guarding a guaranteed sealed vault or relic!
   - *Stratum IV (`1480–1620m`)*: **The Choir Amphitheater** — monumental fractured basalt cathedral arches framing the **Abyssal Choir Heart**, where ambient pressure acoustics swell into an eerie harmonic resonance.
2. **Hydrodynamic Buoyancy Trim & Persistent Hull Battle Scars**:
   - Subtle **Ballast Trim Valve** (`C` sink heavier / `V` trim lighter, or subtle automatic neutral-trim gauge needle) interacting with heavy cargo mass so deep extraction is a real piloting skill.
   - **Persistent Weld Scars** recorded on `profile.hullScars` when surviving severe breaches (`hull < 40%`), rendered visibly as riveted brass patch plates on your bathysphere until cleared by a Drydock Full Service!
3. **Acoustic Space & Thermocline Physics**:
   - **Corridor Acoustic Reverb**: Dynamically scale a lightweight Web Audio feedback delay/reverb send inversely with local cavern clearance (`world.sampleSignedDistance(sub.x, sub.y).distance`) — tight rocky chimneys sound claustrophobic and echoey, while wide Stratum IV abyssal vaults sound vast and hollow!
   - **Thermocline Sonar Shimmer**: Sonar waves passing through superheated hydrothermal plumes slightly warp/shimmer their echo returns, adding physical realism without hurting playability.
4. **End-to-End Automated + Live Browser QA Pass**:
   - Expand unit/API tests, run live headless/real browser soak verification across Title → Launch Submersion → Dive → Silent Running → Vault Cut → EMP/Ballast/Beacon → Extraction → Drydock Bounties & Refit.
