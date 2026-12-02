# ABYSSAL ECHO: BATHYSPHERE-09 — v2.0 Expansion Specification
## "The Organic Abyss & Tactical Arsenal"

### 1. Smooth Organic Marching-Squares Cavern Engine (`world.js`, `lighting.js`, `physics.js`)
- Replace blocky 40px stair-step terrain boundaries with a **continuous scalar density field** `field: Float32Array` of size `(cols + 1) * (rows + 1)` (negative = open water, positive = solid rock):
  - Derived from the carved organic winding shaft, launch basin, vaulted chambers, and rock pillars, smoothed with 2D blur + deterministic rocky multi-octave value noise while strictly guaranteeing the protected main corridor and chambers remain `<= -0.35`.
  - Extract smooth diagonal/organic **Marching Squares boundary segments** `{ x1, y1, x2, y2, nx, ny }` at iso-level `0` with outward unit normals pointing into open water, indexed into row buckets (`getSegmentsInBounds(minX, minY, maxX, maxY)`).
  - Export `sampleField(wx, wy)` (bilinear interpolation) and update `isSolid(wx, wy)` to `sampleField(wx, wy) >= 0` so collision, floodlight raycasting, and sonar echo contours align 100% with the smooth organic sea cliffs!
  - Export `getCellRockPolygons(c, r)` (or pre-extracted per-cell rock polygon vertices array) so `renderer.js` can render filled organic craggy stone cliffs with ZERO 90-degree blocky staircases!
- Keep `computeFloodlightPolygon` ultra-fast (< 0.1ms/frame) using grid+segment ray intersection against the smooth Marching Squares segments!

### 2. Abyssal Currents (`world.js`, `physics.js`)
- `world.currents`: 10–14 directional underwater flow zones (`{ id, x, y, width, height, vx, vy, strength }`) placed inside open shaft & cavern channels across Strata I–IV.
- Inside a current, `stepSubmarinePhysics` applies smooth fluid drift acceleration without adding thruster noise (`noiseDb`), letting players glide silently on currents past blind predators! Expose `sub.inCurrent` and `sub.currentVx`, `sub.currentVy`.

### 3. Cuttable Derelict Sealed Vaults (`world.js`, `subsystems.js`)
- `world.vaults`: 6–8 riveted sealed bulkhead hatches placed in cavern alcoves across Strata I–IV:
  `{ id, x, y, radius: 22, cutProgress: 0, cutTime: 3.2, opened: false, lootTier, rewardCount }`.
- Holding the Plasma Tether Cutter aimed at a sealed vault advances `cutProgress` (generating sparks & `88 dB` cutting noise). Reaching `1` sets `opened = true`, emits `{ type: 'VAULT_BREACHED', x, y, id }`, increments `sub.vaultsBreached`, and dynamically spawns 2–3 unharvested high-value salvage crystal nodes right out of the breached chamber!

### 4. Tactical Emergency Arsenal (`subsystems.js`, `acoustics.js`, `ecology.js`, `simulation.js`)
1. **Voltaic EMP Pulse (`sim.triggerEmp()`, `X` key)**:
   - Requires `sub.empCooldown <= 0`, `sub.thermalTrip <= 0`, `sub.battery >= 20`, not destroyed.
   - Deducts `20` battery, adds `+24°C` heat, sets `sub.empCooldown = 8`, appends visual ring `{ x, y, radius: 0, maxRadius: 230, age: 0, maxAge: 0.55 }` to `sub.empWaves`, emits `122 dB` acoustic spike + `{ type: 'EMP_BLAST', x, y, radius: 230 }`.
   - In `ecology.js`: creatures within `230 px` get stunned (`c.stunTimer`): `EEL_SWARM` detaches immediately (`stunTimer = 4.5`), `STALKER` & `MIMIC` stunned (`3.8s`), `LEVIATHAN` staggered (`2.2s`).
2. **Emergency Ballast Blow (`sim.triggerBallastBlow()`, `B` key)**:
   - Uses `1` charge from `sub.ballastCharges` (base `1`, becomes `2` at `bay` Tier 3+).
   - Instantly purges `sub.bilgeWater = 0`, sets `sub.ballastBoostTimer = 2.4` (strong upward thrust burst in `physics.js`!), emits `126 dB` acoustic roar + `{ type: 'BALLAST_BLOW', x, y }`.
3. **Sonar Relay Buoys (`sim.dropBeacon()`, `G` key)**:
   - Uses `1` charge from `sub.beacons` (`3` per dive).
   - Drops moored glowing brass buoy into `sub.activeBeacons`: `{ id, x, y, age: 0 }`, emits `{ type: 'BEACON_DROPPED', x, y }`.
   - Passive Hydrophone (`acoustics.js`) detects active beacons up to `1400 px` with `kind: 'beacon'` so players can navigate branching caverns diegetically without any arcade minimap!

### 5. Deep Climax (`choir_heart`) & Mechanical Bounties (`constants.js`, `simulation.js`, `server/storage.js`)
- Place a unique colossal **`choir_heart`** node (`深渊圣咏核心 / Abyssal Choir Heart`, `value: 900`, `mass: 14`, `mineTime: 4.0`, `kind: 'choir_heart'`, `color: '#ffdf7a'`) in the deepest Stratum IV cavern (`1480m–1620m`).
- Export `BOUNTY_DEFS` from `constants.js`:
  - `first_haul`: 打捞初成 / First Haul (`100+ CR` extracted) -> `+90 CR`
  - `thermal_diver`: 热泉潜航 / Thermal Diver (`maxDepth >= 420` extracted) -> `+160 CR`
  - `vault_breacher`: 破壁者 / Vault Breacher (`vaultsBreached >= 1` extracted) -> `+180 CR`
  - `ghost_pilot`: 静默幽灵 / Ghost Pilot (`maxDepth >= 300 && alertsTriggered === 0` extracted) -> `+220 CR`
  - `relic_hunter`: 深海寻遗 / Relic Hunter (`relicsFound.length >= 1` extracted) -> `+240 CR`
  - `abyssal_choir`: 圣咏加冕 / Choir Master (`choirHeartExtracted === true`) -> `+600 CR` + unlocks `abyssalMaster: true`!
- `simulation.js` tracks `sub.vaultsBreached`, `sub.alertsTriggered`, `sub.choirHeartExtracted` and includes them in `getDiveSummary()` and `getStateSnapshot()`.
- `server/storage.js` persists `completedBounties: []`, `abyssalMaster: false`, awards one-time bounty CR bonuses upon `completeDive`, and returns `newlyCompletedBounties` in the response!
