// Amanatides & Woo traversal. Entry into a filled cell gives the exact
// intersection with its exposed face, without a fixed-distance march.
function cast(world, x, y, dx, dy, range) {
  if (world.isSolid(x, y)) return 0;
  const size = world.cellSize;
  let col = Math.floor(x / size), row = Math.floor(y / size);
  const sx = Math.sign(dx), sy = Math.sign(dy);
  const stepX = dx ? size / Math.abs(dx) : Infinity;
  const stepY = dy ? size / Math.abs(dy) : Infinity;
  let tx = dx ? ((col + (sx > 0 ? 1 : 0)) * size - x) / dx : Infinity;
  let ty = dy ? ((row + (sy > 0 ? 1 : 0)) * size - y) / dy : Infinity;
  const blocked = (c, r) => c < 0 || r < 0 || c >= world.cols || r >= world.rows || world.grid[r * world.cols + c] === 1;
  while (Math.min(tx, ty) <= range) {
    const entry = Math.min(tx, ty);
    if (Math.abs(tx - ty) < 1e-9 && (blocked(col + sx, row) || blocked(col, row + sy))) return entry;
    if (tx <= entry) { col += sx; tx += stepX; }
    if (ty <= entry) { row += sy; ty += stepY; }
    if (blocked(col, row)) return entry;
  }
  return Infinity;
}

export function computeFloodlightPolygon(world, ox, oy, aimAngle, range, halfAngle, rayCount = 60) {
  const vertices = [];
  for (let i = 0; i < rayCount; i++) {
    const angle = aimAngle + (rayCount === 1 ? 0 : 2 * i / (rayCount - 1) - 1) * halfAngle;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const wall = cast(world, ox, oy, dx, dy, range);
    const dist = Math.min(range, wall);
    vertices.push({ x: ox + dx * dist, y: oy + dy * dist, dist, hit: wall <= range });
  }
  return vertices;
}

export function hasLineOfSight(world, ox, oy, x, y) {
  const dx = x - ox, dy = y - oy, d = Math.hypot(dx, dy);
  return d ? cast(world, ox, oy, dx / d, dy / d, d) > d : !world.isSolid(x, y);
}

export function isPointInFloodlight(world, sub, lightState, px, py) {
  if (!lightState.active || sub.silentRunning || sub.thermalTrip > 0) return false;
  const dx = px - sub.x, dy = py - sub.y, d = Math.hypot(dx, dy);
  const aim = lightState.aimAngle ?? sub.aimAngle;
  return d <= lightState.range && dx * Math.cos(aim) + dy * Math.sin(aim) >= d * Math.cos(lightState.halfAngle)
    && hasLineOfSight(world, sub.x, sub.y, px, py);
}
