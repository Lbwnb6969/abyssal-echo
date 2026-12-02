import { clamp } from './constants.js';

// A two-by-two box filter converts cell densities to vertex densities. The
// noise varies at two spatial scales and is quantized to retain small facets.
export function smoothField(grid, protectedWater, cols, rows, rng) {
  const stride = cols + 1, field = new Float32Array(stride * (rows + 1));
  function octave(spacing) {
    const width = Math.ceil(cols / spacing) + 2;
    const noise = Float32Array.from({ length: width * (Math.ceil(rows / spacing) + 2) }, () => rng() * 2 - 1);
    return (c, r) => {
      const x = c / spacing, y = r / spacing, i = Math.floor(y) * width + Math.floor(x);
      const u = x % 1, v = y % 1;
      return (1-v) * ((1-u)*noise[i] + u*noise[i+1]) + v * ((1-u)*noise[i+width] + u*noise[i+width+1]);
    };
  }
  const coarse = octave(5), fine = octave(2);
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    let sum = 0, protectedVertex = false;
    for (let dy = -1; dy <= 0; dy++) for (let dx = -1; dx <= 0; dx++) {
      const i = clamp(r + dy, 0, rows - 1) * cols + clamp(c + dx, 0, cols - 1);
      sum += grid[i] ? 0.25 : -0.25;
      if (protectedWater[i]) protectedVertex = true;
    }
    const noise = Math.round(12 * coarse(c, r) + 6 * fine(c, r)) / 100;
    // Offset exact zero from lattice vertices to avoid zero-length segments.
    const value = sum + noise + 0.001;
    field[r * stride + c] = protectedVertex ? Math.min(-0.351, value) : value;
  }
  return field;
}

export function contourField(field, cols, rows, cellSize, width, height) {
  const stride = cols + 1, segments = [];
  const buckets = Array.from({ length: rows }, () => []);
  const endingAtRow = Array.from({ length: rows + 1 }, () => []);
  const cellSegments = new Array(cols * rows), polygons = new Array(cols * rows);
  const full = new Uint8Array(cols * rows);
  function add(a, b, nx, ny, c, r) {
    if (a[1] > b[1] || (a[1] === b[1] && a[0] > b[0])) [a, b] = [b, a];
    const s = { x1: a[0], y1: a[1], x2: b[0], y2: b[1], nx: nx || 0, ny: ny || 0 };
    segments.push(s);
    buckets[r].push(s);
    if (s.y2 === (r + 1) * cellSize) endingAtRow[r + 1].push(s);
    (cellSegments[r * cols + c] ??= []).push(s);
  }
  function corners(c, r) {
    const x = c * cellSize, y = r * cellSize;
    return [[x, y], [x + cellSize, y], [x + cellSize, y + cellSize], [x, y + cellSize]];
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const i = r * stride + c, cell = r * cols + c;
    const v = [field[i], field[i+1], field[i+stride+1], field[i+stride]];
    const mask = v.reduce((bits, value, j) => bits | (Number(value >= 0) << j), 0);
    if (mask === 15) { full[cell] = 1; continue; }
    if (!mask && r > 0) continue;
    const points = corners(c, r), outline = [];
    for (let j = 0; j < 4; j++) {
      const k = (j+1) % 4;
      if (v[j] >= 0) outline.push(j);
      if ((v[j] >= 0) === (v[k] >= 0)) continue;
      const t = v[j] / (v[j] - v[k]);
      points[4+j] = [points[j][0] + t*(points[k][0] - points[j][0]), points[j][1] + t*(points[k][1] - points[j][1])];
      outline.push(4+j);
    }
    // The asymptotic decider resolves the two possible saddle topologies.
    const determinant = v[0]*v[2] - v[1]*v[3];
    const split = (mask === 5 && determinant < 0) || (mask === 10 && determinant >= 0);
    const loops = split ? outline.filter(j => j < 4).map(j => [j, 4+j, 4+(j+3)%4]) : [outline];
    for (const loop of loops) {
      if (!loop.length) continue;
      const poly = loop.map(j => points[j]);
      for (let j = 0; j < loop.length; j++) {
        const k = (j+1) % loop.length;
        if (loop[j] < 4 || loop[k] < 4) continue;
        const dx = poly[k][0] - poly[j][0], dy = poly[k][1] - poly[j][1], len = Math.hypot(dx, dy);
        add(poly[j], poly[k], dy / len, -dx / len, c, r);
      }
      poly.push(poly[0]);
      (polygons[cell] ??= []).push(poly);
    }
    // The water surface is also a physical boundary for the hull and rays.
    if (r === 0 && (v[0] < 0 || v[1] < 0)) add(v[0] < 0 ? points[0] : points[4], v[1] < 0 ? points[1] : points[4], 0, 1, c, r);
  }
  function sampleField(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return 1;
    const gx = x / cellSize, gy = y / cellSize, c = Math.floor(gx), r = Math.floor(gy);
    const u = gx-c, v = gy-r, i = r*stride+c;
    return (1-v)*((1-u)*field[i] + u*field[i+1]) + v*((1-u)*field[i+stride] + u*field[i+stride+1]);
  }
  function getCellRockPolygons(c, r) {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return [];
    const i = r * cols + c;
    if (!full[i]) return polygons[i] ?? [];
    const quad = corners(c, r);
    quad.push(quad[0]);
    return [quad];
  }
  function getSegmentsInBounds(minX, minY, maxX, maxY) {
    const result = [];
    if (minX > maxX || minY > maxY) return result;
    const first = Math.max(0, Math.floor(minY / cellSize));
    const last = Math.min(rows - 1, Math.floor(maxY / cellSize));
    function collect(edges) {
      for (const s of edges) {
        if (Math.max(s.x1, s.x2) >= minX && Math.min(s.x1, s.x2) <= maxX &&
            s.y2 >= minY && s.y1 <= maxY) result.push(s);
      }
    }
    // Closed bounds include the preceding row's endpoints on this grid line.
    if (first <= rows && minY === first * cellSize) collect(endingAtRow[first]);
    for (let r = first; r <= last; r++) collect(buckets[r]);
    return result;
  }
  // Bilinear isolines can curve between crossings. Physics uses the same
  // straight chords as the rock polygons, including on the inside of a wall.
  function insideContour(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return true;
    const i = Math.floor(y/cellSize)*cols + Math.floor(x/cellSize);
    if (!polygons[i]) return !!full[i];
    return polygons[i].some(poly => {
      for (let j = 1; j < poly.length; j++) {
        const [ax, ay] = poly[j-1], [bx, by] = poly[j];
        if ((bx-ax)*(y-ay) < (by-ay)*(x-ax)) return false;
      }
      return true;
    });
  }
  function nearest(x, y, reach, solid) {
    const left = Math.max(0, Math.ceil((x-reach)/cellSize)-1), right = Math.min(cols-1, Math.floor((x+reach)/cellSize));
    const top = Math.max(0, Math.ceil((y-reach)/cellSize)-1), bottom = Math.min(rows-1, Math.floor((y+reach)/cellSize));
    let square = Infinity, wall, dx, dy;
    for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) {
      const edges = cellSegments[r*cols+c];
      if (!edges) continue;
      for (const s of edges) {
        const t = segmentFraction(s, x, y);
        const vx = x - (s.x1 + t*(s.x2-s.x1)), vy = y - (s.y1 + t*(s.y2-s.y1));
        const d = vx*vx + vy*vy;
        if (d < square) { square = d; wall = s; dx = vx; dy = vy; }
      }
    }
    if (square > reach*reach) return null;
    const distance = (solid ? -1 : 1) * Math.sqrt(square);
    return { distance, nx: distance ? dx/distance : wall.nx, ny: distance ? dy/distance : wall.ny };
  }
  function sampleSignedDistance(x, y) {
    const solid = insideContour(x, y);
    for (let reach = cellSize; ; reach *= 2) {
      const hit = nearest(x, y, reach, solid);
      if (hit) return hit;
    }
  }
  function sampleCollision(x, y, radius) {
    const hit = insideContour(x,y) ? sampleSignedDistance(x,y) : nearest(x,y,radius,false);
    if (hit && hit.distance < radius) return { collided: true, nx: hit.nx, ny: hit.ny, penetration: radius - hit.distance };
    return { collided: false, nx: 0, ny: 0, penetration: 0 };
  }
  return { field, segments, cellSegments, getCellRockPolygons, getSegmentsInBounds, sampleField,
    isSolid: (x,y) => sampleField(x,y) >= 0, sampleCollision, sampleSignedDistance, insideContour };
}

export function segmentFraction(s, x, y) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  return clamp(((x-s.x1)*dx + (y-s.y1)*dy) / (dx*dx + dy*dy), 0, 1);
}
