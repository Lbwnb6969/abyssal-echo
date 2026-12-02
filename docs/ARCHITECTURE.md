# ABYSSAL ECHO: BATHYSPHERE-09 — Technical Architecture & Module Contracts

## 1. Runtime Stack
- **Frontend**: Vanilla ES2022 Modules (`public/js/`), HTML5 Canvas 2D (60fps layered lighting/sonar/particle renderer), SVG/Canvas diegetic brass gauges, Web Audio API procedural sound synthesizer. Zero build step required — runs directly from Node.js server.
- **Backend**: Zero-dependency Node.js (`server/server.js` + `server/storage.js`) serving `public/` static files and REST JSON API with atomic file persistence (`data/store.json`).
- **Dual-Environment Engine**: Every file under `public/js/engine/` is **100% pure ES module JavaScript with ZERO DOM/Window dependencies**, so it runs identically in both the browser and Node.js automated tests (`node --test`).

---

## 2. Directory Layout
```text
abyssal-echo/
├── package.json                  # "type": "module", scripts: start, test
├── docs/
│   ├── GAME_DESIGN.md
│   └── ARCHITECTURE.md
├── data/                         # Runtime persistence (gitignored)
│   └── store.json
├── server/
│   ├── storage.js                # Atomic JSON datastore, profile/upgrade/relic/dive/daily logic
│   └── server.js                 # HTTP static server + REST API (/api/*)
├── public/
│   ├── index.html                # Title, Active Bathysphere Cockpit, Surface Drydock, Vault
│   ├── css/style.css             # Nautical Brass & Bioluminescent Abyss styling
│   ├── assets/                   # Bespoke generated art PNGs
│   └── js/
│       ├── engine/               # [GPT-6.2 ASTRA HIGH] Pure simulation engine (zero DOM)
│       │   ├── constants.js      # Strata, upgrades, relics, creature configs, mulberry32 PRNG
│       │   ├── world.js          # Seeded cavern trench generator, segments, vents, nodes, wrecks
│       │   ├── physics.js        # Hydrodynamics, buoyancy, bilge weight, plumes, terrain collision
│       │   ├── lighting.js       # Real-time 2D raycast volumetric floodlight visibility polygon
│       │   ├── acoustics.js      # Active sonar waves, phosphor echo decay, dB noise & bearings
│       │   ├── subsystems.js     # Reactor power bus, heat, crush pressure, breaches, cutter, decoys
│       │   ├── ecology.js        # Sensory-only creature AI (Stalker, Eel, Leviathan, Mimic, Jellies)
│       │   └── simulation.js     # Fixed-timestep AbyssSimulation orchestrator & event emitter
│       ├── audio.js              # [GPT-6.2 SOL HIGH] Web Audio procedural soundscape & SFX
│       ├── renderer.js           # [GPT-6.2 SOL HIGH] 60fps Canvas viewport, lighting, sonar, creatures
│       ├── cockpit.js            # [GPT-6.2 SOL HIGH] Diegetic brass gauges, levers, switches, HUD
│       ├── drydock.js            # [GPT-6.2 SOL HIGH] Drydock upgrade bench, relic vault, telemetry chart
│       ├── api.js                # [GPT-6.2 SOL HIGH] Backend REST client with graceful offline fallback
│       └── main.js               # [GPT-6.2 SOL HIGH] App lifecycle, input bindings, RAF loop
└── tests/
    ├── simulation.test.js        # Automated engine verification (node --test)
    └── api.test.js               # Automated backend HTTP API tests
```

---

## 3. Exact Module Interface Contracts (Strict Single Source of Truth)

### 3.1 Coordinate & Scale Conventions
- World width: `WORLD_WIDTH = 2400` px (`x in [0, 2400]`).
- World depth: `WORLD_HEIGHT = 16500` px (`y in [0, 16500]`).
- Depth conversion: **`10 px = 1 meter`** (`depthMeters = Math.max(0, y / 10)`), so `y = 0` is surface (`0m`) and `y = 16500` is `1650m`.
- Surface Docking Collar sits at `{ x: 1200, y: 90, radius: 110 }` inside an open sunlit launch basin (`y < 260`).

### 3.2 `constants.js` Exports
- `WORLD_WIDTH`, `WORLD_HEIGHT`, `PX_PER_METER`, `DOCK_ZONE`, `FIXED_DT = 1 / 60`
- `STRATA`: array of 4 stratum objects `{ id, name, minDepth, maxDepth, waterTop, waterBottom, rockColor, accentColor, ambientLight }`
- `UPGRADE_DEFS`: object keyed by `hull | drive | light | sonar | cutter | reactor | bay`, each with `{ id, name, shortLabel, maxTier: 4, costs: [0, c1, c2, c3], stats: [tier1Obj, tier2Obj, tier3Obj, tier4Obj] }`
- `SALVAGE_TYPES`: definitions for ore/crate/crystal/heart items `{ id, name, value, mass, radius, color, minDepth, maxDepth, mineTime }`
- `RELIC_DEFS`: 6 unique Abyssal Relics `{ id, name, asset, value, minDepth, maxDepth, harmonicFreq }`
- `CREATURE_TYPES`: `{ JELLY, STALKER, EEL_SWARM, LEVIATHAN, MIMIC }` with sensory thresholds, speeds, damage, radii
- `createRng(seed)` -> deterministic PRNG function returning `[0, 1)`
- `getUpgradeStats(upgrades)` -> merged computed vessel stats object `{ crushDepth, maxHull, thrustForce, noiseMult, lightRange, lightHalfAngle, sonarRange, sonarCooldown, detectMimics, cutterRange, cutterRate, maxBattery, maxPowerBudget, coolingRate, cargoCapacity, maxDecoys, pumpRate }`
- `getStratumAtDepth(depthMeters)` -> stratum object

### 3.3 `world.js` Exports
- `generateWorld(seed)`: returns `world` object:
  - `seed`, `width`, `height`, `cellSize` (`40`), `cols`, `rows`
  - `grid`: `Uint8Array` (`1 = solid rock`, `0 = open water`)
  - `isSolid(wx, wy)`: fast bounds-checked lookup
  - `sampleSignedDistance(wx, wy)`: smooth approximate distance/normal for sliding collision
  - `segments`: pre-extracted rock boundary line segments `{ x1, y1, x2, y2 }` indexed into spatial buckets (`getSegmentsInBounds(minX, minY, maxX, maxY)`) for fast 2D raycasting & sonar echo contours!
  - `vents`: array of `{ id, x, y, width, plumeHeight, force, heatRate, noiseDb }`
  - `nodes`: array of harvestable salvage & relic nodes `{ id, kind: 'salvage'|'relic', typeId, name, x, y, radius, value, mass, color, mineProgress, mineTime, harvested, isMimic?: false }`
  - `wrecks`: decorative/atmospheric sunken hull silhouettes `{ x, y, angle, scale, kind }`
  - `spawnPoint`: `{ x: 1200, y: 120 }`

### 3.4 `simulation.js` (`AbyssSimulation`) Public API
```js
export class AbyssSimulation {
  constructor({ seed, upgrades, hull, decoys, mode })
  setInput(input)        // { moveX, moveY, aimAngle, firingCutter, wantPing, wantDecoy, toggleSilent, toggleLight, togglePump, powerAlloc: { thrust, light, sonar, pump } }
  triggerPing()          // immediate sonar ping request
  launchDecoy(targetAngle)
  toggleSilentRunning()
  toggleFloodlight()
  toggleBilgePump()
  setPowerAllocation(channel, value0to100)
  step(dt)               // advances simulation using fixed accumulator; returns array of frame events
  getStateSnapshot()     // serializable render/HUD snapshot (sub, camera, lightPolygon, sonarWaves, echoes, bearings, creatures, decoys, nodes, vents, particles, telemetry, status)
  canDock()              // boolean: true when inside DOCK_ZONE and alive
  extractAndFinish()     // returns diveSummary { outcome: 'EXTRACTED', maxDepth, durationSec, creditsEarned, cargo, relicsFound, telemetrySamples, seed, mode }
}
```
- **Event Bus Items returned from `step(dt)`** (consumed directly by `AbyssAudioEngine` & `Renderer`):
  - `{ type: 'SONAR_PING', x, y, range, db }`
  - `{ type: 'SONAR_ECHO_RETURN', distance, kind, isHostile }`
  - `{ type: 'HULL_IMPACT', intensity, depth }`
  - `{ type: 'HULL_CREAK', stressRatio }`
  - `{ type: 'BREACH_OPENED', x, y, count }`
  - `{ type: 'BREACH_SEALED', remaining }`
  - `{ type: 'HARVEST_COMPLETE', node }`
  - `{ type: 'DECOY_LAUNCHED', x, y }`
  - `{ type: 'THERMAL_TRIP' }`
  - `{ type: 'CREATURE_ALERT', creatureType, distance }`
  - `{ type: 'LEVIATHAN_ROAR', distance, bearing }`
  - `{ type: 'EEL_ZAP', intensity }`
  - `{ type: 'SWITCH_CLICK', name, active }`
  - `{ type: 'SUB_DESTROYED', cause }`

### 3.5 Backend REST API (`server/server.js`, default port `3000`, env `PORT`)
- `GET /api/health` -> `{ ok: true, version: "1.0.0", time }`
- `GET /api/profile` -> `{ profile: { credits, upgrades, hull, maxHull, decoys, maxDecoys, discoveredRelics, totalDives, deepestMeters, bestHaul } }`
- `POST /api/profile/reset` -> resets profile to fresh campaign
- `POST /api/upgrades/buy` `{ systemId }` -> validates cost & tier, deducts credits, persists, returns updated `profile`
- `POST /api/drydock/service` `{ action: "repair" | "restock" | "full" }` -> calculates cost, repairs hull / refills decoys, persists, returns updated `profile`
- `GET /api/daily` -> `{ dateKey, seed, leaderboard: [...] }`
- `POST /api/dives/complete` `{ outcome, mode, seed, maxDepth, durationSec, creditsEarned, cargoCount, relicsFound, causeOfLoss, hullRemaining, decoysUsed, telemetrySamples }` -> updates profile credits/hull/decoys/relics/records, stores black-box log, updates daily leaderboard if `mode === 'daily'`, returns `{ profile, diveRecord }`
- `GET /api/dives/history` -> `{ dives: [...], records: { deepestMeters, bestHaul, totalExtracted } }`
