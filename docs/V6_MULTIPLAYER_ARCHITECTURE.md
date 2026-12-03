# ABYSSAL ECHO: BATHYSPHERE-09 — v6.0 Multiplayer Co-op Fleet Architecture
## "Bathysphere Fleet Operations · 2–4 Player Authoritative Deep-Sea Co-op"

This specification defines the zero-dependency authoritative multiplayer co-op architecture built cleanly atop v5.0 (`backup/v5-singleplayer`, `9dde3bf`, 55/55 passing tests). Singleplayer remains 100% intact and backwards compatible.

---

## 1. Core Co-op Gameplay Design (Pure Immersion, Zero Dialogue Bloat)

- **Multi-Bathysphere Fleet (`2–4` Pilots)**: Each player pilots their own brass bathysphere (`B-09` Gold, `B-10` Teal, `B-11` Copper, `B-12` Cobalt) in the **exact same physical trench**.
- **Shared Reality, Shared Sensory Rules**:
  - **Shared Darkness & Volumetric Light**: Every active bathysphere's real raycasted `lightPolygon` illuminates the shared ocean for all players.
  - **Shared Acoustics & Non-Cheating Predators**: Active sonar pings, vault cutting, EMP blasts, decoy flares, and jettisoned canisters feed a single shared `acoustics` soundscape. Blind Leviathans & Silt Stalkers react to whichever pilot or decoy makes the loudest received sound—enabling authentic bait-and-rescue tactics!
  - **Shared World Entities & Cartography**: Salvage nodes, Relics, the Abyssal Choir Heart, Sealed Vaults, Landmarks, Jettisoned Canisters, and explored Fog-of-War (`chartState`) are 100% shared across the fleet.
- **Emergency Lockdown & Field-Weld Rescue (`DOWNED` / `SOS_ADRIFT`)**:
  - In a multi-pilot dive (`pilots.length >= 2`), if a pilot's `hull <= 0` or `oxygen <= 0` while at least one other pilot is still `ACTIVE`, the vessel enters `status: 'DOWNED'` with `downedTimer = 60`s emergency reserve (lights/thrusters/cutter disabled, emitting a global `'ally_sos'` hydrophone bearing).
  - Any active teammate within `115px` holding LMB (Plasma Cutter) or enabling Bilge/Weld (`E`) charges `rescueProgress` (`+0.35/s`, ~2.85s full weld) with welding sparks & `42 dB` noise, reviving the teammate to `40%` maxHull, `50%` O₂, `0` breaches, `0` bilge water (`ALLY_RESCUED` event)!
  - If `downedTimer` reaches `0` (or no active pilots remain to rescue), all remaining `DOWNED` vessels become `DESTROYED`.
- **Tactical Radio Pings (`sendFleetPing`)**:
  - Pilots can emit 4 diegetic tactical signals (`gather`, `danger`, `salvage`, `return`) at world coordinates `(x, y)` (lifetime `6.5s`, rate-limited 1.5s), rendered as pulsing world/chart markers + concise fleet Telex flashes (`[B-10] ⚠ 危险警报 · 640m`).
- **Fleet Extraction & +25% Co-op Haul Bonus**:
  - Any pilot inside `DOCK_ZONE` pressing `R` locks in `status: 'EXTRACTED'` (preserving their hull/decoys/cargo).
  - Once every pilot is either `'EXTRACTED'` or `'DESTROYED'`, the fleet dive completes (`status: 'FINISHED'`). Each extracted pilot receives their own cargo value PLUS a **+25% Co-op Fleet Synergy Bonus** computed from teammates' extracted cargo value!

---

## 2. Phase 1 — Core Engine, Pure-Node WebSocket & Room Server (**GPT-6.2 Astra**, `high` reasoning)

### 2.1 Multi-Pilot Ecology Support (`public/js/engine/ecology.js`)
- Preserve `stepEcology(creatures, world, sub, lightState, ac, decoys, stats, dt, events)` 100% unchanged for singleplayer.
- Export `stepVeilContactsMulti(creatures, pilots, dt, events)` and `stepEcologyMulti(creatures, world, pilots, ac, decoys, dt, events)`:
  - `pilots`: array of active `{ id, sub, lightState, stats }` objects.
  - Predators evaluate ALL active pilots (sound via `loudest`, floodlight via `isPointInFloodlight`, electric load via `sub.totalLoad > 65`, mimic proximity/cut), attacking the triggering pilot and attributing `HULL_IMPACT` / `EEL_ZAP` / `CREATURE_ALERT` / `LEVIATHAN_ROAR` with `pilotId`!
  - Jellies scatter from any rushing predator or any moving pilot wake.

### 2.2 Authoritative Co-op Simulation (`public/js/engine/coop-simulation.js`)
- Export `FLEET_LIVERIES` (`B-09` `#e5bd68`, `B-10` `#68d6c2`, `B-11` `#e08658`, `B-12` `#93b8e8`) and `class CoopAbyssSimulation`:
  - `constructor({ seed, mode = 'standard', pilots = [] })`:
    - `pilots`: array of `{ id, name, callsign, color, upgrades, hull, hullScars, decoys }` (1–4 pilots).
    - Uses `generateWorld(seed)`, `spawnEcology(this.world)`, shared `createAcousticsState()`, shared `chartState`, shared `particles` (capped safely at `280`), shared `fleetPings`, deterministic `seismicCooldown`.
    - Spawns pilots spaced cleanly inside `DOCK_ZONE` (`x = 1200 + offset`, `y = 115`, no overlap).
  - Per-pilot methods:
    - `setPilotInput(pilotId, input)`
    - `setPilotPower(pilotId, channel, value)`
    - `setPilotTrim(pilotId, value)`
    - `setPilotWaypoint(pilotId, x, y)` / `clearPilotWaypoint(pilotId)`
    - `queuePilotCommand(pilotId, cmd, payload)` (`ping`, `decoy`, `emp`, `ballast`, `beacon`, `jettison`, `silent`, `light`, `pump`, `dock`, `fleetPing`)
    - `disconnectPilot(pilotId)` (marks `connected = false`, zeroes move input/cutter)
  - `tick()` (runs at `FIXED_DT = 1/60`):
    - Steps each `ACTIVE` pilot's physics, soft sub-to-sub elastic separation (`minDist = 44px`), subsystems, shared acoustics, multi-pilot veil contacts & ecology, field-weld rescue progress for `DOWNED` pilots, seismic tremors, shared fog-of-war (`exploredCells` + incremental `exploredDelta`), and fleet pings.
    - Returns `{ events, exploredDelta }`.
  - `step(dt)`: fixed-step accumulator returning `{ events, exploredDelta }`.
  - `getPilotSnapshot(pilotId, { fullChart = false, exploredDelta = [] } = {})`:
    - Returns a compact, JSON-serializable snapshot tailored for `pilotId` with:
      - `seed`, `mode`, `time`, `status` (`'ACTIVE' | 'FINISHED'`), `seaState`, `stratum`, `stats` (local pilot's stats), `sub` (local pilot's sub), `camera` (local pilot's camera), `lightState`, `lightPolygon`, `canDock`, `navWaypoint`
      - `peers`: array of ALL pilots `{ id, name, callsign, color, status, connected, x, y, vx, vy, aimAngle, tilt, hull, maxHull, oxygen, depthMeters, silentRunning, lightActive, cutterActive, cutterTarget, cutterSparks, cuttingVault, ballastBoostTimer, empCooldown, hullScars, breaches, cargoCount, cargoCapacity, rescueProgress, downedTimer, rescuingTargetId, lightState, lightPolygon }`
      - `fleetPings`: active tactical signals
      - Shared world state: `landmarks`, `vaults`, `vents`, `currents`, `nodes` (only `!harvested`), `creatures`, `decoys`, `beacons`, `empWaves`, `leviathanWaves`, `reelingLoot`, `sonarWaves`, `echoes`, `particles`, `bearings` (local pilot's bearings including `'ally'` & `'ally_sos'`), `noiseHistory` (local pilot's 64-sample ring), `sonarCooldown` (local pilot's cooldown)
      - `chartState`: `{ exploredCells: fullChart ? all : undefined, exploredDelta, totalExplored, discoveredLandmarks, discoveredVaults, discoveredVents, discoveredChoirHeart }`
  - `getPilotSummary(pilotId)`: returns a singleplayer-compatible `DiveSummary` + `coopBonusCredits`, `fleetSummaries` (all pilots' outcomes/hauls/depths) ready for `/api/dives/complete` and Post-Dive Manifest!

### 2.3 Zero-Dependency RFC 6455 WebSocket Server (`server/ws.js`)
- Pure Node.js (`node:crypto`, `EventEmitter`), ZERO external packages.
- Exports `createWebSocketServer({ maxPayloadBytes = 256 * 1024, pingIntervalMs = 20000 })`:
  - `attach(httpServer, path = '/ws')` handles HTTP `upgrade` on matching path.
  - Emits `'connection'` with a `ws` socket wrapper supporting `ws.sendJson(obj)`, `ws.send(text)`, `ws.close(code, reason)`, `ws.readyState`, and events `'message'`, `'close'`, `'error'`.
  - Properly handles masked frames, 7-bit / 16-bit / 64-bit payload lengths, fragmented messages, ping/pong keepalive, close frames, and invalid-frame rejection (`1002` / `1009`).

### 2.4 Authoritative Co-op Room Manager (`server/coop-rooms.js` & `server/server.js`)
- Exports `createCoopManager({ store })`:
  - Manages rooms (`Map<code, Room>`), 4-char uppercase room codes (`A-Z2-9` avoiding ambiguous `0/O/1/I`), max 4 players per room, auto-cleanup of empty rooms.
  - HTTP REST endpoints added in `server/server.js`:
    - `GET /api/coop/rooms` — list open lobby rooms `{ rooms: [{ code, hostName, mode, seaState, playerCount, maxPlayers, status }] }`.
  - WebSocket protocol (`/ws`) JSON messages:
    - Client → Server:
      - `create_room`: `{ name, mode, seed, upgrades, hull, hullScars, decoys }`
      - `join_room`: `{ code, name, upgrades, hull, hullScars, decoys }`
      - `leave_room`: `{}`
      - `set_ready`: `{ ready }`
      - `update_room`: `{ mode, seed }` (host only, lobby only)
      - `sync_loadout`: `{ upgrades, hull, hullScars, decoys, name }` (lobby only)
      - `start_dive`: `{}` (host only, requires `>= 1` player so solo testing works too, or `>= 2` recommended; allow `>= 1` so players can also test co-op server solo!)
      - `input`: `{ moveX, moveY, aimAngle, firingCutter, powerAlloc }`
      - `command`: `{ name, channel, value, index, x, y, kind }`
      - `return_lobby`: `{}` (after dive finishes, resets room back to `LOBBY`!)
    - Server → Client:
      - `welcome`: `{ clientId }`
      - `room_state`: `{ room: { code, status, hostId, mode, seed, seaState, players: [...] }, you: clientId }`
      - `dive_started`: `{ seed, mode, seaState, snapshot }` (full initial snapshot)
      - `state`: `{ snapshot, events }` (20Hz authoritative tick updates with incremental `exploredDelta`)
      - `dive_finished`: `{ summary, fleetSummaries, room }`
      - `error`: `{ code, message }`
  - Server simulation ticks at **30Hz** (`2 × 1/60s` fixed steps per 33.3ms interval) and broadcasts personalized `state` at **20Hz** (every 50ms), accumulating events and `exploredDelta` between broadcasts so zero events or explored cells are ever lost!

---

## 3. Phase 2 — Frontend Co-op Client, Multi-Vessel Renderer, Lobby UI & Fleet HUD (**Antigravity**)

1. **`public/js/coop-client.js`**: WebSocket client with local `generateWorld(seed)` terrain hydration, smooth 60fps remote-entity interpolation, input throttling, and reliable command dispatch.
2. **Co-op Fleet Lobby (`#coop-screen` in `index.html`, `style.css`, `public/js/coop-ui.js`)**:
   - Title & Drydock entry button (`联机编队 · CO-OP FLEET`).
   - Create/Join by 4-char Room Code + Live Server Room Browser + 4-Berth Fleet Roster (`B-09..B-12`) with Ready switches, Sea State preview, and Host Launch button.
3. **Multi-Vessel Renderer & Spatial Audio (`public/js/renderer.js`, `public/js/audio.js`)**:
   - Render all peer bathyspheres with distinct livery stripes, callsign badges, real shared volumetric floodlights cutting through the darkness mask, plasma beams, rescue weld beams, `SOS_ADRIFT` strobes, and tactical `fleetPings`.
   - Add `'ally'` & `'ally_sos'` hydrophone arcs and crisp radio ping / ally-rescued / ally-downed procedural Web Audio SFX.
4. **Co-op Cockpit & Sonar Chart Integration (`public/js/cockpit.js`, `public/js/main.js`, `public/index.html`, `public/css/style.css`)**:
   - Compact **Fleet Telemetry Strip** showing squadmates' callsigns, depth, hull bars, and `SOS` pulse.
   - Tactical Radio Signal bar (`T` quick ping + `集结/危险/发现/返航`) & `SOS` teammate rim-compass pip.
   - Live allied bathysphere cones & fleet pings on the `Tab` Sonar Cartography Chart & minimap.
   - Spectate-teammate camera toggle when extracted while squadmates are still diving!
