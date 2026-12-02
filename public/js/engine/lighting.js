// Traverse cells in ray order; the first occupied cell may still contain
// open water or two distinct saddle edges. Test both before advancing.
function cast(world, x, y, dx, dy, range) {
  const size = world.cellSize;
  let col = Math.floor(x / size), row = Math.floor(y / size);
  const sx = Math.sign(dx), sy = Math.sign(dy);
  const stepX = dx ? size / Math.abs(dx) : Infinity;
  const stepY = dy ? size / Math.abs(dy) : Infinity;
  let tx = dx ? ((col + (sx > 0 ? 1 : 0)) * size - x) / dx : Infinity;
  let ty = dy ? ((row + (sy > 0 ? 1 : 0)) * size - y) / dy : Infinity;
  const blocked = (c, r) => c < 0 || r < 0 || c >= world.cols || r >= world.rows || world.grid[r * world.cols + c] === 1;
  while (true) {
    if (world.cellSegments) {
      const edges = world.cellSegments[row * world.cols + col];
      let closest = Infinity;
      if (edges) for (const s of edges) {
        const ex = s.x2 - s.x1, ey = s.y2 - s.y1;
        const qx = s.x1 - x, qy = s.y1 - y;
        const det = dx * ey - dy * ex;
        if (Math.abs(det) < 1e-12) {
          if (Math.abs(qx * dy - qy * dx) < 1e-9) {
            const a = qx * dx + qy * dy, b = a + ex * dx + ey * dy;
            if (Math.max(a, b) >= 0) closest = Math.min(closest, Math.max(0, Math.min(a, b)));
          }
          continue;
        }
        const t = (qx * ey - qy * ex) / det, u = (qx * dy - qy * dx) / det;
        if (t >= 0 && u >= -1e-12 && u <= 1 + 1e-12 && t < closest) closest = t;
      }
      if (closest <= range) return closest;
    }
    const entry = Math.min(tx, ty);
    if (entry > range) return Infinity;
    if (!world.cellSegments && Math.abs(tx - ty) < 1e-9 && (blocked(col + sx, row) || blocked(col, row + sy))) return entry;
    if (tx <= entry) { col += sx; tx += stepX; }
    if (ty <= entry) { row += sy; ty += stepY; }
    if (world.cellSegments ? col < 0 || row < 0 || col >= world.cols || row >= world.rows : blocked(col, row)) return entry;
  }
}

function insideRock(world, x, y) {
  return world.insideContour?.(x, y) ?? world.isSolid(x, y);
}

export function computeFloodlightPolygon(world, ox, oy, aimAngle, range, halfAngle, rayCount = 60) {
  const vertices = [];
  const solid = insideRock(world, ox, oy);
  for (let i = 0; i < rayCount; i++) {
    const angle = aimAngle + (rayCount === 1 ? 0 : 2 * i / (rayCount - 1) - 1) * halfAngle;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const wall = solid ? 0 : cast(world, ox, oy, dx, dy, range);
    const dist = Math.min(range, wall);
    vertices.push({ x: ox + dx * dist, y: oy + dy * dist, dist, hit: wall <= range });
  }
  return vertices;
}

export function hasLineOfSight(world, ox, oy, x, y) {
  const dx = x - ox, dy = y - oy, d = Math.hypot(dx, dy);
  if (insideRock(world, ox, oy) || insideRock(world, x, y)) return false;
  return !d || cast(world, ox, oy, dx / d, dy / d, d) > d;
}

export function isPointInFloodlight(world, sub, lightState, px, py) {
  if (!lightState.active || sub.silentRunning || sub.thermalTrip > 0) return false;
  const dx = px - sub.x, dy = py - sub.y, d = Math.hypot(dx, dy);
  const aim = lightState.aimAngle ?? sub.aimAngle;
  return d <= lightState.range && dx * Math.cos(aim) + dy * Math.sin(aim) >= d * Math.cos(lightState.halfAngle)
    && hasLineOfSight(world, sub.x, sub.y, px, py);
}
