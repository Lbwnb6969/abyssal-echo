# ABYSSAL ECHO: BATHYSPHERE-09 (《深渊回响：潜钟09》)
## Game Design & Immersion Architecture Specification

### 1. Core Design Philosophy: Pure Gameplay Immersion (0% Story Bloat)
- **Single Essence**: **Presence & Incorporation (代入感)** — the player is not watching a character; the player *is* inside a riveted brass-and-steel deep-sea bathysphere operating under strict, unyielding underwater laws.
- **Zero Narrative Bloat**: No cutscenes, no dialogue trees, no lore paragraphs, no floating quest markers. Every piece of information is communicated through **physical gauges, phosphor sonar echoes, volumetric light shadows, acoustic ripples, and procedural sound**.
- **Fun-First Loop**: Immediate, tactile, high-tension **Dive → Sense → Harvest → Survive → Extract → Upgrade** gameplay loop combining the sensory dread of *Iron Lung / Subnautica*, the tactile instrument craft of *HighFleet / Barotrauma*, and the addictive risk-reward extraction loop of *Dome Keeper / Dredge*.

---

### 2. World Rules (The Immutable Laws of the Abyss)
1. **Hydrostatic Pressure & Crush Depth**:
   - Ambient pressure increases continuously with depth: `pressureBar = 1 + depthMeters / 10`.
   - Every hull tier has a `crushDepth` (starting at `420m`, upgradable up to `1650m`).
   - Exceeding `85%` of `crushDepth` triggers hull stress creaks and needle tremble; exceeding `100%` inflicts progressive structural damage, spawns localized **Hull Breaches**, cracks the porthole glass, and floods the bilge.
2. **Fluid Hydrodynamics & Flooding Physics**:
   - Submarine has real mass, quadratic water drag, directional thruster impulse, neutral buoyancy trim, and cargo mass penalty.
   - Active **Hull Breaches** take on water proportional to external depth pressure. Bilge water adds real downward weight, dragging the vessel toward crush depth unless the player powers the **Bilge Pump & Hull Weld** bus!
   - **Hydrothermal Vents** project vertical superheated plumes: entering a plume blasts the submarine upward (free ascent boost!), raises reactor temperature rapidly, AND creates a loud **acoustic curtain** that masks submarine noise from nearby predators.
3. **Real Acoustic Propagation & Stealth**:
   - Every action generates measurable acoustic output (`0–130 dB`):
     - Idle / Silent Running: `4–8 dB`
     - Floodlight hum: `+6 dB`
     - Cavitation Thrusters: `+12 to +52 dB` proportional to throttle & thrust power
     - Plasma Tether Cutter: `+48 dB`
     - Hull Scrape / Impact: `+65 to +95 dB`
     - Active Sonar Ping: **`118 dB` instantaneous pulse**
     - Acoustic Decoy Flare: **`124 dB` sustained lure**
   - Sound propagates radially with water attenuation. Predators do NOT cheat—they detect only acoustic events exceeding their hearing threshold at their distance, or visual floodlight exposure.
4. **Power Bus & Thermal Management**:
   - The compact fission reactor supplies a finite power budget (`100` base units, scaling with upgrades) distributed dynamically across 4 physical channels:
     - `THRUST` (propulsion acceleration & top speed)
     - `LIGHT` (volumetric floodlight range, angle & brightness)
     - `SONAR` (ping cooldown speed & echo range)
     - `PUMP` (bilge pump rate, hull auto-weld & plasma cutter recharge)
   - Running total draw above safe continuous rating builds **Reactor Heat**. Overheating (`>= 100°C`) triggers a brief **Thermal Breaker Trip** (lights flicker out, thrusters sputter) until cooled.
   - **Silent Running (`Q`)**: One-switch emergency stealth mode—drops Thrusters to whisper-mode, kills Floodlight, dims cockpit to emerald phosphor, drops noise floor to ~5 dB, boosts passive hydrophone sensitivity by 50%!
5. **Active vs. Passive Perception**:
   - **Floodlight**: Real 2D raycasted visibility cone casting crisp dark shadows behind cavern rock. Reveals colors, crystal veins, and silhouettes—but attracts Sight hunters.
   - **Active Sonar (`Space`)**: Expanding physical sound ring illuminating cavern edges, ore veins, sunken wrecks, and moving silhouettes as decaying phosphor-cyan echoes on the scope—but alerts Sound hunters!
   - **Passive Hydrophone**: Always listening; renders subtle curved directional arcs around the viewport perimeter showing incoming sound bearings (amber = thermal vents, crimson = predator calls/movement, gold = resonant relics).

---

### 3. The Four Vertical Strata (0m – 1650m)
| Stratum | Depth | Ambient Light & Palette | Physical Hazard | Salvage & Relics | Apex Fauna |
|---|---|---|---|---|---|
| **I. Twilight Silt Shelf** | `0m – 350m` | Sunlit teal caustics fading to Prussian indigo | Rock arches, silt currents | Copper Alloy, Quartz Shards, Sunken Crates | Bioluminescent Jellies, Silt Stalkers |
| **II. Thermal Vent Canyon** | `350m – 750m` | Deep cobalt + glowing amber magma fissures | Superheated updraft plumes (heat + lift + noise mask) | Thermal Cores, Titanium Scrap, Relic: *Brass Astrolabe* | Silt Stalkers, Voltaic Eel Swarms |
| **III. Whispering Pressure Trench** | `750m – 1200m` | Pitch-black abyssal ink + cyan bioluminescent veins | Crushing pressure, narrow chimneys | Abyssal Crystals, Resonant Relics (*Pressure Chronometer*) | Voltaic Swarms, **Goliath Echolocation Leviathan**, Abyssal Mimics |
| **IV. The Abyssal Choir** | `1200m – 1650m` | Absolute void + harmonic violet/gold luminescence | Extreme crush pressure, dense thermal fissures | Abyssal Hearts, *Singularity Pearl*, *Leviathan Fang* | Goliath Leviathans, Mimic Clusters |

---

### 4. Sensory-Driven Predator Ecology (Zero Cheating AI)
1. **Bioluminescent Jellies (Ambient)**: Gentle pulsing drifters; react to water wake, emit faint cyan light.
2. **Silt Stalker (Sight + Mid-Sound Hunter)**: Patrols ledges. Locks onto bright Floodlight cones or mid-range noise. Counterplay: kill floodlight, drift past, or distract with decoy.
3. **Voltaic Eel Swarm (Electrical Hunter)**: Drawn to high reactor power draw (`> 65%` bus load). Latches near hull to drain battery & spark instruments. Counterplay: drop power / hit Silent Running (`Q`) or lure with Decoy.
4. **Goliath Echolocation Leviathan (Pure Acoustic Apex Predator)**: Massive, completely blind! Emits periodic low-frequency sonar clicks (visible on passive hydrophone!). Ignores floodlights entirely; hunts **exclusively** by sound above its threshold. Charges last heard acoustic coordinate! Counterplay: freeze in Silent Running, hide in thermal vent noise, or fire an Acoustic Decoy Flare (`F` / Right-Click) to bait it into a dead-end cavern!
5. **Abyssal Mimic (Deceptive Node)**: Appears on sonar as a gleaming high-value Crystal Core, with a subtle irregular acoustic pulse (detectable with upgraded Sonar or careful listening). Springs out if approached carelessly!

---

### 5. Core Controls & Tactile Diegetic Ergonomics
- `W A S D` / Arrow Keys: Directional Cavitation Thrusters (smooth underwater inertia)
- `Mouse Aim`: Rotates directional Floodlight cone & Plasma Tether Cutter turret
- `Left-Click (Hold)`: Fire Plasma Tether Cutter to carve & reel Crystal Veins / Salvage Pods / Relics into Cargo Bay
- `Space`: Fire Active Sonar Ping
- `Right-Click` or `F`: Launch Acoustic Decoy Flare toward cursor (emits 124 dB lure + bright flare for 7 seconds)
- `Q`: Toggle **Silent Running** (instant stealth posture)
- `L`: Toggle Floodlight independently
- `E`: Toggle Emergency Bilge Pump & Hull Weld boost
- `1 / 2 / 3 / 4` (or drag brass sliders on console): Adjust power distribution across `THRUST`, `LIGHT`, `SONAR`, `PUMP`
- `R` (at 0m Docking Collar): Dock with Surface Mothership Drydock

---

### 6. Progression & Drydock Upgrades (7 Systems × 4 Tiers)
Every dive extracted at the `0m` Docking Collar converts cargo into **Abyssal Credits (CR)** and registers any rare **Abyssal Relics** in the permanent Salvage Vault.
1. **Titanium Pressure Hull**: Crush Depth `420m → 760m → 1180m → 1680m` & Max Integrity `100 → 145 → 200 → 270`
2. **Silent Cavitation Drive**: Faster acceleration & `-18% / -34% / -50%` thruster decibel signature
3. **Xenon Floodlight Array**: Longer range (`260 → 340 → 430 → 540 px`), wider beam, sharper clarity
4. **Phosphor-Array Sonar**: Longer ping radius (`460 → 620 → 800 → 1020 px`), faster cooldown, Mimic harmonic signature detection at Tier 2+
5. **Plasma Tether Cutter**: Faster harvest rate, longer beam range, lower mining noise
6. **Fission Core & Vanes**: Larger battery capacity, faster cooling rate, higher safe power threshold
7. **Cargo Bay & Decoy Tubes**: Cargo capacity (`5 → 8 → 12 → 16` slots), max Decoys (`3 → 5 → 7 → 10`), stronger bilge pump

---

### 7. Visual Style: "Nautical Brass & Bioluminescent Abyss"
- Palette: Aged tarnished brass (`#c99b49`, `#7d5b24`), oil-rubbed cast iron (`#141920`, `#1f2833`), cream vintage dial faces (`#e8dec6`), phosphor sonar cyan (`#3cf2d8`), thermal ember amber (`#ff7a2f`), predator warning crimson (`#ff3547`), abyssal water gradients (`#0c3b4a` → `#051320` → `#02050a`).
- Bespoke generated art assets integrated in Title backdrop, Drydock cutaway schematic, Salvage Vault relics, and metallic textures.
- Procedural Web Audio synthesizer delivering 100% self-contained deep-sea acoustics without broken external sound links.
