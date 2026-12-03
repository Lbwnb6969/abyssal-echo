import { WORLD_WIDTH as width, WORLD_HEIGHT as height, DOCK_ZONE, PX_PER_METER, CHOIR_HEART_DEF, SALVAGE_TYPES, RELIC_DEFS, clamp, createRng, getSeaStateForSeed } from './constants.js';

import { contourField, smoothField } from './terrain.js';
import { hasLineOfSight } from './lighting.js';

const cellSize = 40;
const cols = Math.ceil(width / cellSize);
const rows = Math.ceil(height / cellSize);

function carveTerrain(rng) {
  let grid = new Uint8Array(cols * rows).fill(1);
  const protectedWater = new Uint8Array(grid.length);
  const pillars = new Uint8Array(grid.length);
  const centers = [];
  const phases = Array.from({ length: 4 }, () => rng() * Math.PI * 2);
  function ellipse(x, y, rx, ry, protect = false) {
    for (let r = Math.max(0, Math.floor((y - ry) / cellSize)); r <= Math.min(rows - 2, Math.floor((y + ry) / cellSize)); r++) {
      const dy = ((r + 0.5) * cellSize - y) / ry;
      if (Math.abs(dy) > 1) continue;
      const half = rx * Math.sqrt(1 - dy * dy);
      for (let c = Math.max(1, Math.ceil((x - half) / cellSize - 0.5)); c <= Math.min(cols - 2, Math.floor((x + half) / cellSize - 0.5)); c++) {
        const i = r * cols + c;
        grid[i] = 0;
        if (protect) protectedWater[i] = 1;
      }
    }
  }
  for (let r = 0; r < rows - 2; r++) {
    const y = (r + 0.5) * cellSize;
    const bend = 330 * Math.sin(y / 1030 + phases[0]) + 165 * Math.sin(y / 487 + phases[1]);
    // A vertical approach through 160 m blends continuously into the winding shaft.
    const blend = clamp((y - 1600) / 1100, 0, 1);
    const x = DOCK_ZONE.x + blend * blend * (3 - 2 * blend) * bend;
    centers.push(x);
    const half = 181 + 20 * Math.sin(y / 420 + phases[2]) + 16 * Math.cos(y / 710 + phases[3]);
    ellipse(x, y, half, 20, true);
    if (y < 950) {
      const taper = clamp((y - 280) / 670, 0, 1);
      ellipse(x, y, half + (450 - half) * (1 - taper * taper * (3 - 2 * taper)), 20, true);
    }
  }
  // Corridors meet the shaft before flaring into side vaults. A rock rib in
  // the outer half of larger vaults divides the horizontal route into two.
  let deepestChamber;
  for (let y = 440; y < height - 490; y += 290 + rng() * 240) {
    const x = centers[Math.floor(y / cellSize)];
    const side = rng() < 0.5 ? -1 : 1;
    const reach = 315 + rng() * 270;
    const rise = (rng() - 0.5) * 240;
    const cx = x + side * reach;
    for (let t = 0; t <= 1; t += 0.045) {
      ellipse(x + side * reach * t, y + rise * t + 65 * Math.sin(Math.PI * t), 77, 68, true);
    }
    const cy = y + rise;
    deepestChamber = { x: cx, y: cy };
    ellipse(cx, cy, 186, 150, true);
    ellipse(cx, cy, 215 + rng() * 42, 178, false);
    ellipse(cx + side * 189, cy + 40, 107, 67, true);
    if (reach > 390) {
      const c = Math.floor((cx + side * 25) / cellSize);
      const r = Math.floor(cy / cellSize);
      for (let k = -1; k <= 1; k++) for (let j = 0; j < 2; j++) {
        const i = (r + k) * cols + c + j;
        protectedWater[i] = 0;
        pillars[i] = 1;
        grid[i] = 1;
      }
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = grid.slice();
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) {
      const i = r * cols + c;
      if (pillars[i]) { next[i] = 1; continue; }
      if (protectedWater[i]) continue;
      let solid = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) solid += grid[i + dy * cols + dx];
      if (solid >= 6) next[i] = 1;
      else if (solid <= 3) next[i] = 0;
    }
    grid = next;
  }
  return { grid, centers, protectedWater, deepestChamber };
}

// Use the same deterministic placement check when seating a hatch and when
// opening it. Other hatches occupy disjoint depth bands.
export function vaultSalvage(world, vault) {
  const def = SALVAGE_TYPES.find(t => t.id === (vault.lootTier >= 3 ? 'abyssal_heart' : 'abyssal_crystal'));
  const rewards = [];
  const normal = world.sampleSignedDistance(vault.x, vault.y);
  const facing = Math.atan2(normal.ny, normal.nx);
  for (const reach of [36, 68, 100]) for (let i = 0; i < 16; i++) {
    const angle = facing + i * Math.PI / 8;
    const x = vault.x + reach * Math.cos(angle), y = vault.y + reach * Math.sin(angle);
    if (world.sampleCollision(x, y, def.radius + 2).collided || !hasLineOfSight(world, vault.x, vault.y, x, y)) continue;
    const overlaps = n => !n.harvested && Math.hypot(n.x - x, n.y - y) <= n.radius + def.radius;
    if (world.nodes.some(overlaps) || rewards.some(overlaps)) continue;
    rewards.push({ ...def, id: vault.id + '-loot-' + rewards.length, typeId: def.id, kind: 'salvage',
      x, y, mineProgress: 0, harvested: false, isMimic: false });
    if (rewards.length === vault.rewardCount) return rewards;
  }
  return rewards;
}

export function generateWorld(seed = 0) {
  const rng = createRng(seed);
  const seaState = getSeaStateForSeed(seed);
  const { grid, centers, protectedWater, deepestChamber } = carveTerrain(rng);
  const field = smoothField(grid, protectedWater, cols, rows, createRng(String(seed) + '/rock'));
  const terrain = contourField(field, cols, rows, cellSize, width, height);
  const { segments, sampleCollision } = terrain;
  const nodes = [], vents = [], wrecks = [], flora = [];
  const faces = segments.filter(s => s.y1 > 100 && s.y1 < height - 80);
  const floors = faces.filter(s => s.ny < -0.7);
  const ventSeats = new Map();
  const ventFloors = floors.filter(s => {
    const x = (s.x1 + s.x2) / 2;
    // At this x the bilinear field is linear in y within the cell.
    const top = Math.floor((s.y1 + s.y2) / (2 * cellSize)) * cellSize;
    const a = terrain.sampleField(x, top), b = terrain.sampleField(x, top + cellSize);
    if (a >= 0 || b <= 0) return false;
    const y = top - cellSize * a / (b - a);
    if (terrain.isSolid(x, y - 1) || !terrain.isSolid(x, y + 1)) return false;
    if ([24, 55, 85, 115].some(rise => sampleCollision(x, y - rise, 22).collided)) return false;
    ventSeats.set(s, { x, y });
    return true;
  });
  const used = new Set();
  const nodeRows = Array.from({ length: rows }, () => []);
  // Seat the monument's full disk against a wall facing into navigable water.
  // Its local +Y points toward the anchoring cliff, even along vertical faults.
  function monumentSeat(s, radius) {
    const x = (s.x1 + s.x2) / 2 + s.nx * (radius + 2);
    const y = (s.y1 + s.y2) / 2 + s.ny * (radius + 2);
    return { x, y, radius, angle: Math.atan2(s.nx, -s.ny) };
  }
  function suitableSeats(pool, radius, low, high) {
    return pool.filter(s => {
      const p = monumentSeat(s, radius);
      return p.y >= low * PX_PER_METER && p.y <= high * PX_PER_METER && !sampleCollision(p.x, p.y, radius).collided;
    });
  }
  function anchor(pool, minDepth, maxDepth, clearance = 0, alcove = false) {
    const candidates = [];
    const preferred = [];
    for (const s of pool) {
      if (used.has(s)) continue;
      const x = (s.x1 + s.x2) / 2 + s.nx * (clearance + 1);
      const y = (s.y1 + s.y2) / 2 + s.ny * (clearance + 1);
      if (y < minDepth * PX_PER_METER || y > maxDepth * PX_PER_METER || sampleCollision(x, y, clearance).collided) continue;
      if (clearance > 0) {
        const row = Math.floor(y / cellSize);
        let occupied = false;
        for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
          if (nodeRows[r].some(n => Math.hypot(n.x - x, n.y - y) < n.radius + clearance)) occupied = true;
        }
        if (occupied) continue;
      }
      const point = { x, y, s };
      candidates.push(point);
      if (alcove && Math.abs(x - centers[Math.floor(y / cellSize)]) > 400) preferred.push(point);
    }
    const choices = preferred.length ? preferred : candidates;
    const point = choices[Math.floor(rng() * choices.length)];
    if (!point) return null;
    used.add(point.s);
    return point;
  }
  const baseVents = 14 + Math.floor(rng() * 9);
  const ventCount = baseVents + (seaState.id === 'thermal_surge' ? 3 : 0);
  for (let i = 0; i < ventCount; i++) {
    const band = i >= baseVents ? 0 : i % 3;
    const { s } = anchor(ventFloors, [350, 750, 1200][band], [750, 1200, 1625][band]);
    const { x, y } = ventSeats.get(s);
    const targetHeight = 135 + rng() * 115;
    let ceiling = cellSize;
    while (ceiling < targetHeight && !terrain.isSolid(x, y - ceiling)) ceiling += cellSize;
    vents.push({ id: 'vent-' + i, x, y, width: 75 + rng() * 45, plumeHeight: Math.min(ceiling, targetHeight),
      force: (430 + rng() * 170) * seaState.ventMult, heatRate: (12 + rng() * 6) * seaState.ventMult, noiseDb: 78 + rng() * 11 });
  }
  function place(def, kind, min = def.minDepth, max = def.maxDepth, pool = faces, preferAlcove = false) {
    const radius = def.radius ?? 12;
    const point = anchor(pool, min, max, radius + 2, preferAlcove || kind === 'relic' || def.value >= 150);
    if (!point) return null;
    const { x, y } = point;
    nodes.push({ ...def, id: kind === 'choir_heart' ? 'choir-heart-0' : kind + '-' + nodes.length, typeId: def.id, kind, x, y, radius,
      mineTime: def.mineTime ?? 2.8, mineProgress: 0, harvested: false, isMimic: false });
    nodeRows[Math.floor(y / cellSize)].push(nodes.at(-1));
    return point.s;
  }
  const count = 55 + Math.floor(rng() * 20);
  for (let i = 0; i < count; i++) {
    const def = SALVAGE_TYPES[i % SALVAGE_TYPES.length];
    if (i < 3) place(def, 'salvage', def.minDepth, 35);
    else place(def, 'salvage');
  }
  for (const def of RELIC_DEFS) place(def, 'relic');
  for (const typeId of seaState.bonusSalvage) {
    const def = SALVAGE_TYPES.find(n => n.id === typeId);
    const bloom = seaState.id === 'bio_bloom';
    // Bloom crystals can also form in the thermal canyon.
    const deposit = bloom ? { ...def, minDepth: 350, maxDepth: 1200 } : def;
    place(deposit, 'salvage', deposit.minDepth, deposit.maxDepth, faces, true);
  }
  const chamberFaces = faces.filter(s => Math.hypot((s.x1 + s.x2)/2 - deepestChamber.x, (s.y1 + s.y2)/2 - deepestChamber.y) < 320);
  const choirSeats = suitableSeats(chamberFaces, 88, 1480, 1620);
  const choirFace = place(CHOIR_HEART_DEF, 'choir_heart', 1480, 1620, choirSeats)
    ?? place(CHOIR_HEART_DEF, 'choir_heart', 1480, 1620, suitableSeats(faces, 88, 1480, 1620));
  const landmarks = [];
  function monument(kind, seat, targetId = null) {
    landmarks.push({ id: kind, kind, ...seat, targetId });
  }
  for (const [kind, low, high, radius] of [['mooring_boom', 180, 300, 98], ['geothermal_rig', 500, 680, 79]]) {
    const seats = suitableSeats(faces, radius, low, high);
    const seat = seats[Math.floor(rng() * seats.length)];
    monument(kind, monumentSeat(seat, radius));
  }
  // Keep the black-box hull beside its hatch so the wheel remains visible and cuttable.
  const wreckSeats = new Map();
  for (const face of suitableSeats(faces, 55, 920, 1120)) {
    const base = monumentSeat(face, 55);
    for (const along of [80, -80]) {
      const x = base.x - face.ny * along, y = base.y + face.nx * along;
      if (y >= 9200 && y <= 11200 && !sampleCollision(x, y, base.radius).collided) {
        wreckSeats.set(face, { ...base, x, y });
        break;
      }
    }
  }
  const vaults = [], currents = [];
  for (let i = 0; i < 8; i++) {
    const min = 70 + 190 * i;
    const vault = { id: 'vault-' + i, radius: 22, cutProgress: 0, cutTime: 3.2, opened: false,
      lootTier: 1 + Math.floor(i / 2), rewardCount: 2 + Math.floor(rng() * 2) };
    const seats = i === 5 ? [...wreckSeats.keys()] : faces;
    let point;
    do {
      point = anchor(seats, min, i === 5 ? 1120 : min + 175, 24, true);
      vault.x = point.x;
      vault.y = point.y;
    } while (vaultSalvage({ ...terrain, cols, rows, cellSize, nodes }, vault).length < vault.rewardCount);
    vaults.push(vault);
    if (i === 5) monument('predecessor_b07', wreckSeats.get(point.s), vault.id);
    nodeRows[Math.floor(vault.y / cellSize)].push(vault);
  }
  for (let i = 0; i < 12; i++) {
    const y = (90 + i * 130 + rng() * 55) * PX_PER_METER;
    const x = centers[Math.floor(y / cellSize)];
    const clearance = terrain.sampleSignedDistance(x, y).distance;
    const halfWidth = Math.min(85, clearance * 0.5), halfHeight = Math.min(160, clearance * 0.8);
    const angle = rng() * 2 * Math.PI, strength = (48 + rng() * 40) * seaState.currentMult;
    // Center-based bounds. The whole rectangle lies in the clear shaft disk.
    currents.push({ id: 'current-' + i, x, y, width: 2 * halfWidth, height: 2 * halfHeight,
      vx: Math.cos(angle) * strength, vy: Math.sin(angle) * strength, strength });
  }
  const wreckCount = 10 + Math.floor(rng() * 5);
  for (let i = 0; i < wreckCount; i++) {
    const { x, y } = anchor(floors, 30, 1620);
    wrecks.push({ id: 'wreck-' + i, x, y, angle: (rng() - 0.5) * 0.55, scale: 0.6 + rng() * 0.8, kind: ['trawler', 'capsule', 'freighter'][i % 3] });
  }
  for (let i = 0; i < 170; i++) {
    const s = faces[Math.floor(rng() * faces.length)];
    flora.push({ x: (s.x1 + s.x2) / 2, y: (s.y1 + s.y2) / 2, nx: s.nx, ny: s.ny,
      kind: s.ny < -0.7 ? 'kelp' : 'coral', scale: 0.4 + rng(), phase: rng() * Math.PI * 2 });
  }
  monument('choir_amphitheater', monumentSeat(choirFace, 88), 'choir-heart-0');
  return { seed, seaState, width, height, cellSize, cols, rows, grid, ...terrain, landmarks, currents, vaults, vents, nodes, wrecks, flora, spawnPoint: { x: DOCK_ZONE.x, y: 120 } };
}
