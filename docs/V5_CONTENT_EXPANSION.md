# ABYSSAL ECHO: BATHYSPHERE-09 — v5.0 Content & Immersion Expansion Spec
## "The Living Abyss: Sea States, Symbiotic Ecology, Ballast Jettison & Expedition Mastery"

This specification defines the v5.0 expansion built directly on the verified v4.0 baseline (`backup/v4-baseline`, `876c13b`, 46/46 passing tests). Every addition deepens **pure gameplay immersion (代入感)**, dive-to-dive replayability, and tactile cockpit control without adding narrative bloat.

---

## Phase A — Core Systems, World Content, Renderer, Audio & Backend (**GPT-6.2 Astra**, `high` reasoning)

### 1. Dynamic Trench Sea States (`public/js/engine/constants.js`, `world.js`, `physics.js`, `acoustics.js`, `ecology.js`, `simulation.js`)
- Export `SEA_STATES` (5 deterministic oceanographic conditions, selected deterministically from `seed` so Daily Trench runs share the same sea state):
  1. `calm_abyss` — **深渊静潮 / Calm Abyss**: Balanced baseline (`ventMult: 1`, `currentMult: 1`, `acousticMult: 1`, `jellyMult: 1`, `lootBonus: 0`).
  2. `thermal_surge` — **地热活跃期 / Thermal Surge**: Hydrothermal plumes burn hotter & push stronger (`ventMult: 1.32`, extra thermal vents & `+3` bonus `thermal_core` nodes in Stratum II).
  3. `bio_bloom` — **荧光水母潮 / Bioluminescent Bloom**: Dense drifting jelly blooms (`jellyMult: 1.55`) illuminate mid-depths and `+3` bonus `abyssal_crystal` nodes appear in Strata II–III.
  4. `acoustic_inversion` — **深海声道逆温 / Acoustic Inversion**: Sound travels farther (`acousticMult: 1.25` — boosts both active sonar range AND predator hearing/passive hydrophone range by `+25%`, creating an ultra-tense stealth expedition!).
  5. `pressure_squall` — **深渊暗涌 / Pressure Squall**: Abyssal currents surge faster (`currentMult: 1.45`) and `+3` bonus `sunken_crate` / `titanium_scrap` salvage nodes drift into side chambers.
- Export helper `getSeaStateForSeed(seed)` in `constants.js`.
- Attach `world.seaState` in `generateWorld(seed)` and include `seaState: this.world.seaState` in `getStateSnapshot()` and `seaStateId: this.world.seaState.id` in `getDiveSummary()`.
- **Upper Docking Funnel Clearance (`world.js`)**: Ensure the first `160m` (`y: 120..1600`) beneath `DOCK_ZONE` (`x = 1200`) smoothly guides descending pilots into the main shaft without a flat sudden rock ceiling/ledge directly under the dock at `50m`.

### 2. Physical Cargo Jettison (`public/js/engine/subsystems.js`, `simulation.js`)
- Add `sim.jettisonCargo(index = -1)` (and queued input command `{ wantJettison: true, jettisonIndex }`):
  - Requires `status === 'ACTIVE'`, `!sub.destroyed`, `sub.cargo.length > 0`.
  - If `index` is `< 0` or omitted/invalid, automatically selects the **lowest-value** item in `sub.cargo` (preferring non-`choir_heart` / non-`relic` items first; only jettisoning a relic or choir heart if explicitly selected by index or if nothing else exists).
  - Removes the item from `sub.cargo`, recalculates `sub.cargoMass`, and spawns a real physical **sinking salvage canister node** back into `world.nodes` below the ventral hatch (`x: sub.x`, `y: sub.y + sub.radius + 14`, `dropped: true`, `vy: 34`, `vx: sub.vx * 0.25`, `mineProgress: 0`, `harvested: false`, `mineTime: 0.65`) that gently sinks via `moveCircle` in `stepSubsystems` until settling on rock — and CAN be re-harvested if desired!
  - Applies a subtle upward recoil impulse (`sub.vy -= 14`) from shedding mass, emits a `68 dB` metallic clank noise event (`kind: 'jettison'`), and pushes `{ type: 'CARGO_JETTISONED', item, x: sub.x, y: sub.y + sub.radius + 14 }` into events!
- Also when `sub.cutterActive` aims at a harvestable node while `sub.cargo.length >= stats.cargoCapacity`, set `sub.cutterBlockedFull = true` (reset false otherwise) so the renderer and cockpit can cleanly show a "CARGO FULL — JETTISON [J]" indicator!

### 3. 6th Living Ecosystem Species — Abyssal Siphonophore Veil (`SIPHONOPHORE`) (`constants.js`, `ecology.js`, `acoustics.js`, `subsystems.js`)
- Add `SIPHONOPHORE` to `CREATURE_TYPES` (`minDepth: 460`, `maxDepth: 1560`, `radius: 44`, `speed: 6`, `attackSpeed: 0`, `damage: 0`, `hearingThreshold: 0`, `sensoryRange: 130`).
- Spawn 5–6 `SIPHONOPHORE` colonies in `spawnEcology(world)` in open chambers (with `tendrils` metadata for rich swaying curtain rendering and `agitated: 0`, `stingClock: 0`).
- **Symbiotic Stealth vs. Agitation Rules**:
  - When Bathysphere-09 overlaps a Siphonophore's curtain (`d < c.radius + sub.radius + 18`):
    - If `sub.silentRunning` OR (`!sub.lightActive && Math.hypot(sub.vx, sub.vy) < 50`):
      - The colony stays calm (`c.agitated` decays toward `0`), marks `sub.inSiphonophore = true`, `sub.veilMaskDb = 20` (reduces `sub.continuousNoiseDb` and `sub.noiseDb` by `-20 dB`, stacking gently with vents!), and marks `sub.veilUsed = true`!
    - Otherwise (fast speed `> 65 px/s` OR floodlight shining on it):
      - `c.agitated = Math.min(1, c.agitated + dt * 1.4)`. When `c.agitated > 0.35`, emits periodic `SIPHONOPHORE_STING` events (every `0.75s`), adds gentle bio-thermal load (`+6 * dt` heat) and mild hull abrasion (`3.5 * dt` damage), and triggers brief HUD static!
  - EMP blasts stun Siphonophores (`stunTimer = 4.0`, clearing agitation).
  - Passive hydrophone detects calm/agitated Siphonophores as soft harmonic chimes within `260px` (`kind: 'veil'`, `label: 'Siphonophore veil'`).

### 4. Deep Seismic Micro-Tremors (`simulation.js`, `acoustics.js`)
- Deterministic geological rhythm when `sub.depthMeters >= 360`:
  - `this.seismicCooldown` initialized deterministically (`50–75s` via `this.rng()`), ticks down while below `360m`.
  - When triggered, sets `sub.seismicTimer = 4.5` (exposing `sub.seismicIntensity` `0..1`), pushes `{ type: 'SEISMIC_TREMOR', depth: sub.depthMeters, intensity: 1 }`, adds gentle organic camera rumble, spawns falling rock dust / rising silt particles, and adds `+18 dB` background geological acoustic masking (`seismicMaskDb`) that raises ambient noise on the oscilloscope while partially masking submarine movement from Stalkers & Leviathans!

### 5. Expanded Mechanical Bounties (9 Contracts) & Persistent Landmark Archive (`constants.js`, `simulation.js`, `server/storage.js`)
- Keep all 6 existing `BOUNTY_DEFS` IDs intact and append 3 new pure-gameplay contracts (total **9**):
  7. `b07_witness` — **07号见证者 / B-07 Witness** (`+260 CR`): Discover predecessor Bathysphere-07 (`landmarksDiscovered.includes('predecessor_b07')`) and extract.
  8. `trench_surveyor` — **深渊测绘师 / Trench Surveyor** (`+300 CR`): Discover at least 2 monumental landmarks in a single dive (`landmarksDiscovered.length >= 2`) and extract.
  9. `veil_drifter` — **帷幕潜行者 / Veil Drifter** (`+210 CR`): Use a Siphonophore veil for stealth (`veilUsed === true`), reach `480m+`, and extract.
- Track `this.landmarksDiscovered` (array of unique landmark IDs approached this dive) and `sub.veilUsed` in `simulation.js`, exposing both in `getDiveSummary()`.
- Export `LANDMARK_IDS = ['mooring_boom', 'geothermal_rig', 'predecessor_b07', 'choir_amphitheater']` and `LANDMARK_META` in `constants.js`.
- Persist `profile.discoveredLandmarks: []` in `server/storage.js` (safely migrated for legacy saves, merged on extracted dives — or even on discovery? Merge on extracted dives to match `discoveredRelics`, or merge on any completed dive! Actually merging `discoveredLandmarks` on `EXTRACTED` keeps the extraction risk-reward loop razor sharp!).

### 6. Renderer & Spatial Audio (`public/js/renderer.js`, `public/js/audio.js`)
- **Renderer**:
  - Render **Abyssal Siphonophore Curtains** (translucent swaying multi-ribbon bioluminescent veils shifting from serene jade-cyan to agitated electric-violet/coral when disturbed!).
  - Render **Jettisoned Canister Pods** (brass-strapped canister with blinking amber locator LED).
  - Render **Diegetic Cutter Target Lock-On Brackets** in `vessel()`/`glass()` when aiming near an in-range harvestable node or unopened vault (`sub.aimTarget` exposed cleanly in snapshot: `{ id, x, y, kind, name, zhName, value, progress, isVault, inRange, blockedFull }`), drawing crisp rotating brass-cyan corner brackets (or amber warning bracket when `blockedFull`).
  - Render **Seismic Micro-Tremor** falling silt/pebble haze and subtle porthole shimmer when `sub.seismicIntensity > 0`.
  - Support `'veil'` hydrophone arc tint (`#6be8c9`).
- **Audio**:
  - Continuous gentle glass-bell bioluminescent hum when inside a calm Siphonophore veil.
  - Dedicated procedural SFX for `CARGO_JETTISONED`, `SEISMIC_TREMOR`, `SIPHONOPHORE_STING`, and `LANDMARK_DISCOVERED` (authentic nautical telex carrier chime!).

---

## Phase B — Cockpit UX, Sonar Chart Polish, Cargo Jettison Controls, Responsive Fixes & Drydock v5.0 (**GPT-6.2 Sol**, `high` reasoning)

1. **Interactive Cargo Jettison**: Click any filled `.cargo-slot` or press `J` to jettison; add `<kbd>J</kbd>抛货` to `.scope-footer`; show clear alert when `sub.cutterBlockedFull`.
2. **All 4 Landmark Telex Intercepts + Sea-State Launch Telex + Siphonophore / Seismic Status**:
   - Unique atmospheric 1-line Telex intercepts for `mooring_boom`, `geothermal_rig`, `predecessor_b07`, and `choir_amphitheater`, plus a launch Sea-State briefing telex.
   - Quiet status banner for `sub.inSiphonophore` (`管水母静默帷幕 · -20 dB 声噪掩蔽`) and warning flash for `SEISMIC_TREMOR` / `SIPHONOPHORE_STING`.
3. **Sonar Chart Visual & UX Polish**:
   - Show Sea State name and `已探明 XX%` progress in chart header.
   - Fix `压溃 CRUSH` label (placed neatly inside right edge with dark pill backing, never overflowing bezel).
   - Add crisp backing pill to `0m DOCK` label so it never clashes with cyan contour lines.
   - Keep rim compass pips cleanly out of the Sonar Chart header/footer when expanded.
4. **Drydock v5.0 & Offline Parity (`drydock.js`, `index.html`, `style.css`, `api.js`, `main.js`)**:
   - Upgrade `BOUNTIES` tab to a crisp, balanced **3×3 grid** for all 9 contracts (zero awkward empty stretching!).
   - Add **5th Fauna Card (`深渊管水母 / ABYSSAL SIPHONOPHORE`)** + **海沟遗址档案 (`X / 4` Monument Archive)** inside `VAULT & FAUNA`.
   - Show subtle hull-repair readiness indicator in Drydock if `profile.hull < profile.maxHull * 0.6`.
   - Mirror `discoveredLandmarks`, `seaStateId`, `veilUsed`, `landmarksDiscovered`, and all 9 bounties in `api.js` offline fallback.
   - Fix responsive `< 1100px` / `800px` layout overlaps on Tactical Deck buttons and Cockpit header.
