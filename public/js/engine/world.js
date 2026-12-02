import { WORLD_WIDTH as width, WORLD_HEIGHT as height, PX_PER_METER, SALVAGE_TYPES, RELIC_DEFS, clamp, createRng } from './constants.js';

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
    const x = 1200 + Math.min(1, y / 1000) * bend;
    centers.push(x);
    const half = 181 + 20 * Math.sin(y / 420 + phases[2]) + 16 * Math.cos(y / 710 + phases[3]);
    ellipse(x, y, half, 20, true);
    if (y < 520) {
      const blend = clamp((y - 280) / 240, 0, 1);
      ellipse(1200 + (x - 1200) * blend, y, 450 * (1 - blend) + half * blend, 20, true);
    }
  }
  // Corridors meet the shaft before flaring into side vaults. A rock rib in
  // the outer half of larger vaults divides the horizontal route into two.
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
    ellipse(cx, cy, 186, 150, true);
    ellipse(cx, cy, 215 + rng() * 42, 178, false);
    ellipse(cx + side * 189, cy + 40, 107, 67, true);
    if (reach > 390) {
      const c = Math.floor((cx + side * 25) / cellSize);
      const r = Math.floor(cy / cellSize);
      for (let k = -1; k <= 1; k++) {
        protectedWater[(r + k) * cols + c] = 0;
        pillars[(r + k) * cols + c] = 1;
        grid[(r + k) * cols + c] = 1;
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
  return { grid, centers };
}

function terrainQueries(grid) {
  const segments = [];
  const buckets = Array.from({ length: rows }, () => []);
  function add(x1, y1, x2, y2, nx, ny) {
    const s = { x1, y1, x2, y2, nx, ny };
    segments.push(s);
    buckets[Math.min(rows - 1, Math.floor(y1 / cellSize))].push(s);
  }
  function isSolid(x, y) {
    return x < 0 || x >= width || y < 0 || y >= height ||
      grid[Math.floor(y / cellSize) * cols + Math.floor(x / cellSize)] === 1;
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (grid[r * cols + c]) continue;
    const x = c * cellSize, y = r * cellSize;
    if (isSolid(x - 1, y + 1)) add(x, y, x, y + cellSize, 1, 0);
    if (isSolid(x + cellSize, y + 1)) add(x + cellSize, y, x + cellSize, y + cellSize, -1, 0);
    if (isSolid(x + 1, y - 1)) add(x, y, x + cellSize, y, 0, 1);
    if (isSolid(x + 1, y + cellSize)) add(x, y + cellSize, x + cellSize, y + cellSize, 0, -1);
  }
  function getSegmentsInBounds(minX, minY, maxX, maxY) {
    const result = [];
    for (let r = Math.max(0, Math.ceil(minY / cellSize) - 1); r <= Math.min(rows - 1, Math.floor(maxY / cellSize)); r++) {
      for (const s of buckets[r]) if (s.x2 >= minX && s.x1 <= maxX && s.y2 >= minY && s.y1 <= maxY) result.push(s);
    }
    return result;
  }
  function nearest(x, y, candidates) {
    let square = Infinity, wall, dx, dy;
    for (const s of candidates) {
      const vx = x - clamp(x, s.x1, s.x2), vy = y - clamp(y, s.y1, s.y2);
      const d = vx * vx + vy * vy;
      if (d < square) { square = d; wall = s; dx = vx; dy = vy; }
    }
    if (!wall) return null;
    const sign = isSolid(x, y) ? -1 : 1;
    const distance = sign * Math.sqrt(square);
    return { distance, nx: distance ? dx / distance : wall.nx, ny: distance ? dy / distance : wall.ny };
  }
  function sampleSignedDistance(x, y) {
    for (let reach = cellSize; ; reach *= 2) {
      const contact = nearest(x, y, getSegmentsInBounds(x - reach, y - reach, x + reach, y + reach));
      if (contact && Math.abs(contact.distance) <= reach) return contact;
    }
  }
  function sampleCollision(x, y, radius) {
    const solid = isSolid(x, y);
    const result = solid ? sampleSignedDistance(x, y) :
      nearest(x, y, getSegmentsInBounds(x - radius, y - radius, x + radius, y + radius));
    if (result && result.distance < radius) return { collided: true, nx: result.nx, ny: result.ny, penetration: radius - result.distance };
    return { collided: false, nx: 0, ny: 0, penetration: 0 };
  }
  return { segments, isSolid, getSegmentsInBounds, sampleSignedDistance, sampleCollision };
}

export function generateWorld(seed = 0) {
  const rng = createRng(seed);
  const { grid, centers } = carveTerrain(rng);
  const terrain = terrainQueries(grid);
  const { segments, sampleCollision } = terrain;
  const nodes = [], vents = [], wrecks = [], flora = [];
  const faces = segments.filter(s => s.y1 > 100 && s.y1 < height - 80);
  const floors = faces.filter(s => s.ny === -1);
  const ventFloors = floors.filter(s => {
    const x = (s.x1 + s.x2) / 2;
    return [24, 55, 85, 115].every(rise => !sampleCollision(x, s.y1 - rise, 22).collided);
  });
  const used = new Set();
  const nodeRows = Array.from({ length: rows }, () => []);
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
    used.add(point.s);
    return point;
  }
  const ventCount = 14 + Math.floor(rng() * 9);
  for (let i = 0; i < ventCount; i++) {
    const band = i % 3;
    const { x, y } = anchor(ventFloors, [350, 750, 1200][band], [750, 1200, 1625][band]);
    const targetHeight = 135 + rng() * 115;
    let ceiling = cellSize;
    while (ceiling < targetHeight && !terrain.isSolid(x, y - ceiling)) ceiling += cellSize;
    vents.push({ id: 'vent-' + i, x, y: y + 1, width: 75 + rng() * 45, plumeHeight: Math.min(ceiling, targetHeight),
      force: 430 + rng() * 170, heatRate: 12 + rng() * 6, noiseDb: 78 + rng() * 11 });
  }
  function place(def, kind, min = def.minDepth, max = def.maxDepth) {
    const radius = def.radius ?? 12;
    const { x, y } = anchor(faces, min, max, radius + 2, kind === 'relic' || def.value >= 150);
    nodes.push({ ...def, id: kind + '-' + nodes.length, typeId: def.id, kind, x, y, radius,
      mineTime: def.mineTime ?? 2.8, mineProgress: 0, harvested: false, isMimic: false });
    nodeRows[Math.floor(y / cellSize)].push(nodes.at(-1));
  }
  const count = 55 + Math.floor(rng() * 21);
  for (let i = 0; i < count; i++) {
    const def = SALVAGE_TYPES[i % SALVAGE_TYPES.length];
    if (i < 3) place(def, 'salvage', def.minDepth, 65);
    else place(def, 'salvage');
  }
  for (const def of RELIC_DEFS) place(def, 'relic');
  const wreckCount = 10 + Math.floor(rng() * 5);
  for (let i = 0; i < wreckCount; i++) {
    const { x, y } = anchor(floors, 30, 1620);
    wrecks.push({ id: 'wreck-' + i, x, y, angle: (rng() - 0.5) * 0.55, scale: 0.6 + rng() * 0.8, kind: ['trawler', 'capsule', 'freighter'][i % 3] });
  }
  for (let i = 0; i < 170; i++) {
    const s = faces[Math.floor(rng() * faces.length)];
    flora.push({ x: (s.x1 + s.x2) / 2, y: (s.y1 + s.y2) / 2, nx: s.nx, ny: s.ny,
      kind: s.ny === -1 ? 'kelp' : 'coral', scale: 0.4 + rng(), phase: rng() * Math.PI * 2 });
  }
  return { seed, width, height, cellSize, cols, rows, grid, ...terrain, vents, nodes, wrecks, flora, spawnPoint: { x: 1200, y: 120 } };
}
