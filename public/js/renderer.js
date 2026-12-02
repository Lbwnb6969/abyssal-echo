import { DOCK_ZONE, STRATA, clamp, getStratumAtDepth } from './engine/constants.js';

const TAU = Math.PI * 2;
const fract = n => n - Math.floor(n);
const grain = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const mix = (a, b, t) => a + (b - a) * t;
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const water = STRATA.map(s => ({ ...s, top: rgb(s.waterTop), bottom: rgb(s.waterBottom) }));
const hydrophones = { vent: '#ff9749', relic: '#ffe386', predator: '#ff384c',
  leviathan_ping: '#ff384c', decoy: '#3cf2d8', harmonic: '#d394ff' };

function line(ctx, color, width, ...points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function circle(ctx, x, y, r, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function shape(ctx, color, ...points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function glow(ctx, x, y, r, center, mid, edge = 'transparent') {
  if (r <= 0) return;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  gradient.addColorStop(0, center);
  gradient.addColorStop(0.42, mid);
  gradient.addColorStop(1, edge);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function bolt(ctx, x, y, r = 1.8) {
  circle(ctx, x, y + 0.5, r + 0.5, '#211912');
  circle(ctx, x, y, r, '#b49a65');
  line(ctx, '#f1ce82', 0.65, [x - r * 0.5, y - r * 0.55], [x + r * 0.33, y - r * 0.55]);
  line(ctx, '#4e3822', 0.7, [x - r * 0.32, y + r * 0.42], [x + r * 0.5, y - r * 0.04]);
}

function arcWire(ctx, ax, ay, bx, by, t, spread = 6) {
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  for (let i = 1; i < 7; i++) {
    const p = i / 7;
    ctx.lineTo(mix(ax, bx, p) + (grain(i, t) - 0.5) * spread,
      mix(ay, by, p) + (grain(i + 8, t) - 0.5) * spread);
  }
  ctx.lineTo(bx, by);
}

function waterColor(depth) {
  const stratum = getStratumAtDepth(depth);
  const band = water[stratum.id - 1];
  const next = water[stratum.id];
  const fraction = clamp((depth - band.minDepth) / (band.maxDepth - band.minDepth), 0, 1);
  const end = next ? band.bottom.map((n, i) => mix(n, next.top[i], 0.6)) : band.bottom;
  const previous = water[stratum.id - 2];
  const start = previous ? band.top.map((n, i) => mix(previous.bottom[i], n, 0.6)) : band.top;
  return 'rgb(' + start.map((n, i) => Math.round(mix(n, end[i], fraction))).join(',') + ')';
}

function crystal(ctx, radius, color, time) {
  glow(ctx, 0, -5, radius * 2.2, color + '57', color + '22', color + '00');
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.translate((i - 2) * radius * 0.28, radius * 0.28);
    ctx.rotate((i - 2) * 0.28);
    const length = radius * (1.46 - Math.abs(i - 2) * 0.29);
    const w = radius * 0.29;
    shape(ctx, color, [-w, 0], [-w, -length * 0.69], [0, -length], [w, -length * 0.68], [w, -2], [0, 2]);
    shape(ctx, '#102338a8', [0, 2], [0, -length * 0.72], [0, -length], [w, -length * 0.68], [w, -2]);
    shape(ctx, '#e2ffffa0', [-w, -length * 0.69], [0, -length], [0, -length * 0.72]);
    line(ctx, '#cdfaf1a3', 0.55, [-w, -2], [-w, -length * 0.69], [0, -length]);
    ctx.restore();
  }
  circle(ctx, Math.sin(time * 2) * radius * 0.6, -radius * 0.55, 1.2, '#ecfff9');
}

export class AbyssRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.mask = document.createElement('canvas');
    this.dark = this.mask.getContext('2d');
    this.glitchUntil = 0;
    this.pointer = null;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.width === rect.width && this.height === rect.height && this.dpr === dpr) return true;
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = dpr;
    this.canvas.width = this.mask.width = Math.round(rect.width * this.dpr);
    this.canvas.height = this.mask.height = Math.round(rect.height * this.dpr);
    this.zoom = clamp(Math.min(rect.height / 470, rect.width / 610), 0.55, 1.5);
    return true;
  }

  handleEvents(events, time) {
    for (const event of events) {
      if (event.type === 'EEL_ZAP' || event.type === 'THERMAL_TRIP') this.glitchUntil = time + 0.44;
    }
  }

  project(x, y, camera) {
    return { x: this.width / 2 + (x - camera.x + (camera.shakeX ?? 0)) * this.zoom,
      y: this.height / 2 + (y - camera.y + (camera.shakeY ?? 0)) * this.zoom };
  }

  aimAngle(clientX, clientY, snapshot) {
    if (!snapshot || !this.width) return Math.PI / 2;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return snapshot.sub.aimAngle;
    const point = this.project(snapshot.sub.x, snapshot.sub.y, snapshot.camera);
    return Math.atan2(clientY - rect.top - point.y, clientX - rect.left - point.x);
  }

  screen(ctx) { ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); }

  world(ctx, camera) {
    this.screen(ctx);
    const offset = this.project(0, 0, camera);
    ctx.translate(offset.x, offset.y);
    ctx.scale(this.zoom, this.zoom);
  }

  render(sim, snapshot) {
    if (!this.width || !this.height) return;
    const { ctx, width, height, zoom } = this;
    const { camera, time, vents, wrecks, flora, sub, nodes, creatures, decoys, particles } = snapshot;
    this.bounds = { left: camera.x - width / (2 * zoom) - 10, right: camera.x + width / (2 * zoom) + 10,
      top: camera.y - height / (2 * zoom) - 10, bottom: camera.y + height / (2 * zoom) + 10 };
    this.screen(ctx);
    this.ocean(ctx, camera, time);
    this.ridges(ctx, camera);
    this.world(ctx, camera);
    for (const v of vents) if (this.visible(v, 140, v.plumeHeight + 40)) this.vent(ctx, v, time);
    for (const w of wrecks) if (this.visible(w, 120)) this.wreck(ctx, w);
    for (const f of flora) if (this.visible(f, 65)) this.flora(ctx, f, time);
    this.terrain(ctx, sim.world, snapshot.stratum);
    if (this.visible(DOCK_ZONE, 165)) this.gantry(ctx, time);
    for (const n of nodes) if (!n.harvested && this.visible(n, 60)) this.node(ctx, n, time);
    for (const c of creatures) if (this.visible(c, c.type === 'LEVIATHAN' ? 240 : 60)) this.creature(ctx, c, time);
    for (const d of decoys) if (this.visible(d, 140)) this.flare(ctx, d, time);
    this.vessel(ctx, sub, time);
    this.particles(ctx, particles);
    this.lighting(ctx, snapshot);
    this.sonar(ctx, snapshot);
    this.screen(ctx);
    this.glass(ctx, snapshot, sim.canDock());
  }

  visible({ x, y }, padding = 0, up = padding) {
    const b = this.bounds;
    return x + padding >= b.left && x - padding <= b.right && y + padding >= b.top && y - up <= b.bottom;
  }

  ocean(ctx, cam, t) {
    const { width: w, height: h, zoom } = this;
    const d = cam.y / 10;
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    for (let i = 0; i <= 4; i++) gradient.addColorStop(i / 4, waterColor(d + (i / 4 - 0.5) * h / zoom / 10));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    const sun = clamp(1 - d / 280, 0, 1);
    if (!sun) return;
    const surface = h / 2 - cam.y * zoom;
    const shafts = ctx.createLinearGradient(0, 0, 0, h);
    shafts.addColorStop(0, 'rgba(133,255,219,' + 0.24 * sun + ')');
    shafts.addColorStop(1, 'rgba(85,224,200,0)');
    for (let i = -2; i < w / 71 + 3; i++) {
      const x = i * 93 - (cam.x * 0.19 % 93) + Math.sin(t * 0.64 + i) * 31;
      const spread = 14 + grain(i, 4) * 45;
      ctx.globalAlpha = 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(i * 4 + t * 1.15));
      shape(ctx, shafts, [x, Math.min(0, surface)], [x + spread * 0.6, Math.min(0, surface)],
        [x + 166 + spread * 1.9, h], [x + 135 - spread * 0.4, h]);
    }
    ctx.globalAlpha = 1;
    if (surface > -16) {
      ctx.beginPath();
      for (let x = 0; x <= w + 8; x += 8) {
        const y = surface + Math.sin((x + cam.x) / 55 + t * 0.85) * 3 + Math.sin(x / 32 - t) * 1.5;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#bbf2d682';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.lineTo(w, 0);
      ctx.lineTo(0, 0);
      const air = ctx.createLinearGradient(0, 0, 0, Math.max(1, surface));
      air.addColorStop(0, '#101f24');
      air.addColorStop(1, '#417d78');
      ctx.fillStyle = air;
      ctx.fill();
    }
  }

  ridges(ctx, cam) {
    const { width: w, height: h } = this;
    for (const [speed, color, rise] of [[0.35, '#06192557', 0.61], [0.6, '#091a258a', 0.8]]) {
      const shift = cam.x * speed;
      const drift = cam.y * speed;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w + 28; x += 28) {
        const u = x + shift;
        const y = h * rise + Math.sin(u * 0.006 + drift * 0.003) * h * 0.25
          + Math.sin(u * 0.023 - drift * 0.004) * 27 + Math.sin(u * 0.063) * 9;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  vent(ctx, vent, t) {
    const { x, y, width, plumeHeight } = vent;
    ctx.save();
    ctx.translate(x, y - 2);
    const plume = ctx.createLinearGradient(0, 3, 0, -plumeHeight);
    plume.addColorStop(0, '#ffc062bb');
    plume.addColorStop(0.24, '#ff713957');
    plume.addColorStop(1, '#ff492500');
    for (let i = 0; i < 4; i++) {
      const n = (i - 1.5) * width * 0.12;
      const sway = Math.sin(t * 1.9 + i) * width * 0.28;
      ctx.beginPath();
      ctx.moveTo(n - 3, 2);
      ctx.bezierCurveTo(n - 16, -plumeHeight * 0.38, n + sway, -plumeHeight * 0.62, n + sway - 10, -plumeHeight);
      ctx.bezierCurveTo(n + sway + 27, -plumeHeight * 0.65, n + 12, -plumeHeight * 0.29, n + 4, 2);
      ctx.fillStyle = plume;
      ctx.fill();
    }
    glow(ctx, 0, -6, width * 0.67, '#ffae6bbe', '#df4d283d', '#ff662200');
    line(ctx, '#451b1b', 7, [-23, 1], [-14, -5], [-7, -2], [4, -8], [13, -3], [24, -4]);
    line(ctx, '#ffc176', 2, [-23, 0], [-14, -5], [-7, -2], [4, -8], [13, -3], [23, -4]);
    ctx.restore();
  }

  wreck(ctx, w) {
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.rotate(w.angle);
    ctx.scale(w.scale, w.scale);
    const length = w.kind === 'freighter' ? 72 : w.kind === 'capsule' ? 34 : 54;
    const steel = ctx.createLinearGradient(0, -30, 0, 4);
    steel.addColorStop(0, '#83745b');
    steel.addColorStop(0.42, '#493a33');
    steel.addColorStop(1, '#111921');
    shape(ctx, steel, [-length, -26], [-length * 0.8, -7], [-length * 0.5, 0], [length * 0.62, 0], [length, -23],
      [length * 0.61, -26], [10, -21], [-16, -25]);
    line(ctx, '#987254', 2, [-length, -26], [-17, -24], [-9, -30], [12, -24], [length, -23]);
    for (let x = -length + 13; x < length - 7; x += 11) {
      const breakage = grain(x, 6) * 17;
      line(ctx, '#946342', 1.5, [x - 3, -5], [x, -24], [x + 3, -32 - breakage]);
      line(ctx, '#282829', 1, [x + 2, -6], [x + 4, -22]);
      circle(ctx, x + 4, -15, 2.5, '#14242a', '#937655', 0.7);
    }
    if (w.kind !== 'capsule') {
      shape(ctx, '#50453d', [-26, -26], [-23, -46], [7, -44], [15, -24]);
      line(ctx, '#a07953', 2, [-26, -45], [9, -43]);
      line(ctx, '#5d5750', 2, [3, -45], [0, -66], [14, -67]);
      for (let x = -19; x < 6; x += 8) ctx.fillRect(x, -41, 3, 7);
    }
    ctx.restore();
  }

  flora(ctx, f, t) {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(Math.atan2(f.ny, f.nx) + Math.PI / 2);
    ctx.scale(f.scale, f.scale);
    const kelp = f.kind === 'kelp';
    for (let i = -2; i <= 2; i++) {
      const x = i * (kelp ? 8 : 10) + Math.sin(t * 1.55 + f.phase + i) * (kelp ? 8 : 2);
      const y = -34 - Math.cos(i * 1.1) * 13;
      ctx.beginPath();
      ctx.moveTo(i * 1.5, 0);
      ctx.quadraticCurveTo(x * 1.15, y * 0.47, x, y);
      ctx.strokeStyle = kelp ? '#3c8b76' : '#4869a0';
      ctx.lineWidth = kelp ? 1.8 : 0.95;
      ctx.stroke();
      for (let j = 1; j <= 4; j++) {
        const p = j / 5;
        const bx = x * p * (2.3 - 1.3 * p), by = y * p;
        const side = (j % 2 ? 1 : -1);
        if (kelp) ellipse(ctx, bx + 3 * side, by, 2.5, 6, '#4fa991a5', side * 0.72);
        else {
          line(ctx, '#6bbad1', 0.6, [bx, by], [bx + 6 * side, by - 5]);
          circle(ctx, bx + 6 * side, by - 5, 1, '#a7f5f4');
        }
      }
      circle(ctx, x, y, kelp ? 1.5 : 1, '#a2f9ce');
    }
    ctx.restore();
  }

  terrain(ctx, world, stratum) {
    const b = this.bounds, s = world.cellSize;
    const fromX = Math.max(0, Math.floor(b.left / s)), toX = Math.min(world.cols - 1, Math.floor(b.right / s));
    const fromY = Math.max(0, Math.floor(b.top / s)), toY = Math.min(world.rows - 1, Math.floor(b.bottom / s));
    const key = [fromX, toX, fromY, toY].join(':');
    if (this.rockCache?.world !== world || this.rockCache.key !== key) {
      this.rockCache = { world, key, ...this.rockPaths(world, fromX, toX, fromY, toY) };
    }
    const { base, shades, bands, faults, bevel, rim, chips } = this.rockCache;
    const top = Math.max(0, b.top);
    const stone = ctx.createLinearGradient(0, top, 0, Math.max(top + 1, b.bottom));
    stone.addColorStop(0, stratum.rockColor);
    stone.addColorStop(1, '#0b1421');
    ctx.fillStyle = stone;
    ctx.fill(base);
    ['#03080d25', '#03080d52', '#6c817624', '#78949516'].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fill(shades[i]);
    });
    ctx.strokeStyle = stratum.rockHighlight + '38';
    ctx.lineWidth = 0.85;
    ctx.stroke(bands);
    ctx.strokeStyle = '#050a10b0';
    ctx.lineWidth = 1.35;
    ctx.stroke(faults);
    ctx.fillStyle = stratum.rockHighlight + '8c';
    ctx.fill(bevel);
    ctx.strokeStyle = stratum.rockHighlight + 'c9';
    ctx.lineWidth = 1.25;
    ctx.stroke(rim);
    ctx.strokeStyle = '#070f16b6';
    ctx.lineWidth = 0.85;
    ctx.stroke(chips);
  }

  rockPaths(world, fromX, toX, fromY, toY) {
    const s = world.cellSize;
    const base = new Path2D(), shades = Array.from({ length: 4 }, () => new Path2D());
    const bands = new Path2D(), faults = new Path2D();
    for (let y = fromY; y <= toY; y++) {
      for (let x = fromX; x <= toX; x++) {
        if (!world.grid[y * world.cols + x]) continue;
        const px = x * s, py = y * s;
        const n = grain(x, y);
        base.rect(px, py, s, s);
        const shade = shades[Math.floor(n * shades.length)];
        shade.moveTo(px, py + s * n);
        shade.lineTo(px + s * 0.62, py + s * 0.31);
        shade.lineTo(px + s, py + s * (1 - n));
        shade.lineTo(px + s, py + s);
        shade.lineTo(px, py + s);
        shade.closePath();
        for (let j = 0; j < 3; j++) {
          const phase = (y * 2 + j) * 0.45;
          const level = py + 6 + j * 11;
          bands.moveTo(px, level + Math.sin(x * 0.61 + phase) * 5);
          bands.quadraticCurveTo(px + s * 0.52, level + (n - 0.5) * 13,
            px + s, level + Math.sin((x + 1) * 0.61 + phase) * 5);
        }
        if (n > 0.78) {
          faults.moveTo(px + s * 0.2, py);
          faults.lineTo(px + s * 0.59, py + s * 0.52);
          faults.lineTo(px + s * 0.48, py + s);
        }
      }
    }
    const rim = new Path2D(), bevel = new Path2D(), chips = new Path2D();
    for (const edge of world.getSegmentsInBounds(fromX * s, fromY * s, (toX + 1) * s, (toY + 1) * s)) {
      const { x1, y1, x2, y2, nx, ny } = edge;
      if (y1 === 0 && y2 === 0) continue;
      const sx = -nx, sy = -ny;
      rim.moveTo(x1 + sx, y1 + sy);
      rim.lineTo(x2 + sx, y2 + sy);
      bevel.moveTo(x1, y1);
      bevel.lineTo(mix(x1, x2, 0.35) + sx * 8, mix(y1, y2, 0.35) + sy * 8);
      bevel.lineTo(mix(x1, x2, 0.77) + sx * 4, mix(y1, y2, 0.77) + sy * 4);
      bevel.lineTo(x2, y2);
      bevel.closePath();
      for (let j = 1; j < 5; j++) {
        const p = j / 5;
        const x = mix(x1, x2, p), y = mix(y1, y2, p);
        const n = grain(x, y);
        chips.moveTo(x, y);
        chips.lineTo(x + sx * (3 + n * 9) + (x2 - x1) * n / 5, y + sy * (3 + n * 9) + (y2 - y1) * n / 5);
      }
    }
    return { base, shades, bands, faults, rim, bevel, chips };
  }

  gantry(ctx, t) {
    ctx.save();
    ctx.translate(DOCK_ZONE.x, DOCK_ZONE.y);
    const metal = ctx.createLinearGradient(0, -44, 0, 42);
    metal.addColorStop(0, '#d0ab63');
    metal.addColorStop(0.52, '#745934');
    metal.addColorStop(1, '#2b2b27');
    ctx.setLineDash([9, 13]);
    circle(ctx, 0, 0, DOCK_ZONE.radius - 4, null, '#dab47552', 0.85);
    ctx.setLineDash([]);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      line(ctx, '#211e19', 14, [68, -13], [68, -105], [97, -128]);
      line(ctx, '#977346', 5, [69, -13], [69, -105], [97, -128]);
      line(ctx, '#2f2922', 5, [36, -27], [52, -68], [68, -78]);
      shape(ctx, metal, [28, -33], [82, -39], [91, -24], [87, 14], [57, 32], [44, 29], [52, 11], [53, -10], [27, -15]);
      line(ctx, '#ddb66b', 1, [29, -30], [81, -35], [87, -23], [83, 12], [57, 27]);
      for (const [x, y] of [[37, -25], [57, -27], [78, -28], [81, 3], [62, 22]]) bolt(ctx, x, y, 2.1);
      ctx.fillStyle = '#262926';
      ctx.fillRect(55, -14, 32, 8);
      for (let i = 0; i < 4; i++) shape(ctx, '#d29342', [55 + i * 8, -6], [59 + i * 8, -14], [63 + i * 8, -14], [59 + i * 8, -6]);
      glow(ctx, 68, 10, 30, '#ffb83cdf', '#ff9e272e', '#ff8d2200');
      circle(ctx, 68, 10, 4, '#ffd58b', '#322219', 1);
      circle(ctx, 0 + (side === 1 ? 54 : 50), -50, 1.7, Math.sin(t * 4) > -0.4 ? '#ffe799' : '#80562b');
      ctx.restore();
    }
    ctx.fillStyle = metal;
    ctx.fillRect(-37, -34, 74, 14);
    line(ctx, '#e1c17d', 1, [-33, -33], [34, -33]);
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#191b18';
    ctx.fillText('B–09  /  DOCK', 0, -24);
    ctx.restore();
  }

  node(ctx, n, t) {
    ctx.save();
    ctx.translate(n.x, n.y);
    const r = n.radius;
    if (n.kind === 'relic') {
      const pulse = 0.5 + Math.sin(t * 3) * 0.25;
      glow(ctx, 0, 0, r * 3.5, '#ffc958b0', '#f0a53750', '#ffbf4900');
      circle(ctx, 0, 0, r * (1.55 + pulse * 0.3), null, '#ffd98052', 0.7);
      circle(ctx, 0, 0, r * 0.94, '#322919', '#f8c969', 2);
      circle(ctx, 0, 0, r * 0.65, n.color + '49', '#d29845', 1);
      for (let j = 0; j < 8; j++) {
        const a = j * TAU / 8 + t * 0.34;
        circle(ctx, Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78, 1, '#ffe9b0');
      }
      shape(ctx, '#ffe0a1', [0, -r * 0.54], [r * 0.23, 0], [0, r * 0.54], [-r * 0.23, 0]);
      circle(ctx, 0, 0, r * 0.15, '#fff6d9');
    } else if (n.typeId === 'sunken_crate' || n.typeId === 'titanium_scrap' || n.typeId === 'copper_alloy') {
      ctx.save();
      ctx.rotate((grain(n.x, n.y) - 0.5) * 0.6);
      const plate = ctx.createLinearGradient(0, -r, 0, r);
      plate.addColorStop(0, n.color);
      plate.addColorStop(1, '#332c29');
      shape(ctx, '#201c1b', [-r, -r * 0.55], [-r * 0.58, -r * 0.85], [r, -r * 0.75], [r * 1.1, r * 0.46], [r * 0.69, r * 0.74], [-r, r * 0.55]);
      shape(ctx, plate, [-r * 0.89, -r * 0.51], [r * 0.75, -r * 0.61], [r * 0.82, r * 0.49], [-r * 0.92, r * 0.52]);
      for (const x of [-0.59, 0.53]) {
        line(ctx, '#39302d', 3, [x * r, -r * 0.57], [x * r, r * 0.51]);
        bolt(ctx, x * r, -r * 0.38, 1.1);
        bolt(ctx, x * r, r * 0.34, 1.1);
      }
      line(ctx, '#dfb475', 0.9, [-r * 0.85, -r * 0.55], [r * 0.74, -r * 0.63], [r * 0.81, r * 0.45]);
      ctx.restore();
    } else {
      crystal(ctx, r, n.color, t + n.x);
      if (n.typeId === 'thermal_core') {
        glow(ctx, 0, -r * 0.32, r * 2.6, '#fff1a4d8', '#ff722838', '#ff642200');
        for (let i = 0; i < 4; i++) {
          const p = fract(t * 0.8 + i * 0.27);
          circle(ctx, Math.sin(t + i * 2) * r * p, -p * r * 2.45, (1 - p) * 1.8, '#ff965a');
        }
      }
    }
    if (n.mineProgress > 0) {
      circle(ctx, 0, 0, r + 8, null, '#122623b8', 3);
      ctx.beginPath();
      ctx.arc(0, 0, r + 8, -Math.PI / 2, -Math.PI / 2 + n.mineProgress * TAU);
      ctx.strokeStyle = '#ffba72';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    ctx.restore();
  }

  creature(ctx, c, t) {
    if (c.type === 'LEVIATHAN') { this.leviathan(ctx, c, t); return; }
    ctx.save();
    ctx.translate(c.x, c.y);
    if (c.type === 'JELLY') {
      for (const m of c.members) {
        const x = m.dx * 1.7 + Math.sin(t * 1.3 + m.phase) * 7;
        const y = m.dy * 1.6 + Math.cos(t * 1.5 + m.phase) * 6;
        const r = 3 + m.radius * 1.5 + Math.sin(t * 3.25 + m.phase);
        glow(ctx, x, y, r * 3, '#54f8df8a', '#728efa35', '#65bcff00');
        const bell = ctx.createLinearGradient(x, y - r, x, y + r);
        bell.addColorStop(0, '#c4fff2d9');
        bell.addColorStop(0.58, '#67c6ffa0');
        bell.addColorStop(1, '#8b69d46d');
        ellipse(ctx, x, y, r, r * 0.63, bell);
        for (let i = -2; i <= 2; i++) {
          const dx = i * r * 0.32, s = Math.sin(t * 3 + i + m.phase);
          ctx.beginPath();
          ctx.moveTo(x + dx, y + r * 0.3);
          ctx.bezierCurveTo(x + dx + s * 4, y + r * 1.15, x + dx - s * 6, y + r * 1.8, x + dx + s * 4, y + r * 2.6);
          ctx.lineWidth = 0.72;
          ctx.strokeStyle = i % 2 ? '#a77ff7b0' : '#84fcefa0';
          ctx.stroke();
        }
      }
    } else if (c.type === 'EEL_SWARM') {
      const members = c.members.map(m => ({ x: m.dx * 2.25 + Math.sin(t * 2.5 + m.phase) * 9,
        y: m.dy * 1.55 + Math.cos(t * 3.25 + m.phase) * 10, phase: m.phase }));
      for (const m of members) {
        ctx.save();
        ctx.translate(m.x, m.y);
        ctx.rotate(c.heading + Math.sin(m.phase + t * 2) * 0.35);
        ctx.beginPath();
        ctx.moveTo(6, 0);
        ctx.bezierCurveTo(0, -5, -5, 7 * Math.sin(t * 6 + m.phase), -22, 4 * Math.cos(t * 7 + m.phase));
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#161f30';
        ctx.lineWidth = 4.8;
        ctx.stroke();
        ctx.strokeStyle = '#638dc1';
        ctx.lineWidth = 0.9;
        ctx.stroke();
        circle(ctx, 5, -0.8, 0.85, '#eeffff');
        ctx.restore();
      }
      for (let i = 1; i < members.length; i++) {
        if (grain(i, Math.floor(t * 17)) < (c.state === 'latched' ? 0.22 : 0.68)) continue;
        arcWire(ctx, members[i - 1].x, members[i - 1].y, members[i].x, members[i].y, Math.floor(t * 28) + i, 8);
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#62d9ff5e';
        ctx.stroke();
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = '#aaffff';
        ctx.stroke();
      }
    } else if (c.type === 'MIMIC' && c.state === 'disguised') {
      crystal(ctx, 13, '#68d7ff', t + c.phase);
      if (c.mimicDetected) {
        ctx.globalAlpha = 0.34 + Math.sin(t * 11) * 0.24;
        circle(ctx, 0, 0, 23 + Math.sin(t * 6) * 4, null, '#eab3ff', 1.3);
        ctx.globalAlpha = 1;
      }
    } else {
      ctx.rotate(c.heading);
      const mimic = c.type === 'MIMIC';
      const wag = Math.sin(t * (c.state === 'lunge' ? 14 : 7) + c.phase) * 6;
      shape(ctx, '#263842', [-8, -3], [-23, wag - 2], [-38, wag - 13], [-33, wag + 1], [-41, wag + 8], [-22, wag + 4], [-8, 4]);
      shape(ctx, '#51616a', [-8, 2], [-12, 18], [7, 8], [12, 3]);
      const skin = ctx.createLinearGradient(0, -15, 0, 12);
      skin.addColorStop(0, mimic ? '#416963' : '#7b7f6e');
      skin.addColorStop(0.46, '#303e45');
      skin.addColorStop(1, '#151c26');
      ctx.beginPath();
      ctx.moveTo(-24, 1);
      ctx.bezierCurveTo(-17, -8, -8, -13, 6, -12);
      ctx.quadraticCurveTo(19, -13, 25, -2);
      ctx.quadraticCurveTo(17, 11, 2, 11);
      ctx.quadraticCurveTo(-13, 9, -24, 1);
      ctx.fillStyle = skin;
      ctx.fill();
      for (let i = 0; i < 4; i++) {
        const x = -16 + i * 6;
        shape(ctx, '#414d51', [x, -5 - i], [x - 5, -15 - i * 2], [x + 6, -7 - i]);
        line(ctx, '#9ba19577', 0.65, [x + 3, -4], [x, 2], [x - 2, 4]);
      }
      if (mimic) {
        line(ctx, '#558b83', 1.3, [2, -10], [5, -20], [15, -23], [22, -19]);
        glow(ctx, 22, -19, 14, '#9bffdeb7', '#37f0b953', '#3cf2d800');
        circle(ctx, 22, -19, 2.5, '#d1ffe3');
        shape(ctx, '#140e1b', [5, -2], [27, -9], [20, 3], [27, 12], [7, 9]);
        for (let i = 0; i < 5; i++) {
          const x = 8 + 3.7 * i;
          shape(ctx, '#e7ffff', [x - 1, -2 - i], [x + 2, -4 - i], [x + 1.3, 1 - i * 0.73]);
          shape(ctx, '#c1e8db', [x - 1, 8 + i * 0.52], [x + 2, 9 + i * 0.48], [x + 0.2, 4 + i * 0.48]);
        }
      } else {
        line(ctx, '#19181d', 1.05, [7, 3], [14, 5], [23, 1]);
        glow(ctx, 13.4, -3, 9, '#ffe68aa0', '#ffb94b38', '#ffcc5500');
        ellipse(ctx, 13.4, -3, 3.4, 1.7, '#ffe7a1', -0.18);
        ellipse(ctx, 14, -3, 0.75, 1.8, '#1e1713', -0.18);
      }
    }
    ctx.restore();
  }

  leviathan(ctx, c, t) {
    const joints = [c, ...c.segments];
    const pulse = c.clickTime > 0 ? 0.45 + Math.abs(Math.sin(t * 24)) * 0.55 : 0.22 + Math.sin(t * 2) * 0.08;
    for (let i = joints.length - 1; i > 0; i--) {
      const p = joints[i - 1], j = joints[i];
      line(ctx, '#111622', j.radius * 1.68, [p.x, p.y], [j.x, j.y]);
      ctx.save();
      ctx.translate(j.x, j.y);
      ctx.rotate(Math.atan2(p.y - j.y, p.x - j.x));
      const r = j.radius;
      shape(ctx, '#32334a', [-r * 0.8, 0], [-r * 0.65, -1.65 * r], [r * 0.4, -r * 0.67], [r, 0], [r * 0.48, r * 0.73], [-r * 0.4, r * 0.89]);
      const shell = ctx.createLinearGradient(0, -r, 0, r);
      shell.addColorStop(0, '#6d6978');
      shell.addColorStop(0.5, '#2e3443');
      shell.addColorStop(1, '#1a1e2c');
      ellipse(ctx, 0, 0, r * 0.58, r * 0.87, shell);
      line(ctx, '#9792a2a3', 0.85, [-r * 0.4, -r * 0.72], [r * 0.27, -r * 0.39], [r * 0.49, r * 0.15]);
      ctx.globalAlpha = pulse;
      ellipse(ctx, -1, r * 0.36, r * 0.36, Math.max(0.8, r * 0.12), i % 2 ? '#ff4969' : '#43e6f6');
      ctx.restore();
    }
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.heading);
    const head = ctx.createLinearGradient(0, -32, 0, 28);
    head.addColorStop(0, '#62596b');
    head.addColorStop(0.64, '#262b3e');
    head.addColorStop(1, '#151525');
    shape(ctx, head, [-30, -20], [-13, -34], [5, -32], [25, -22], [37, -5], [32, 14], [14, 24], [-18, 22], [-32, 11]);
    shape(ctx, '#110f1d', [7, 5], [35, 2], [31, 13], [16, 18], [-4, 13]);
    for (let i = 0; i < 7; i++) {
      const x = i * 5 + 2;
      shape(ctx, '#c8bbb3', [x, 6], [x + 3, 5], [x + 1, 11 + i % 2 * 2]);
    }
    for (let i = 0; i < 4; i++) {
      line(ctx, '#a49bac79', 1.2, [-19 + i * 8, -25], [-10 + i * 8, -15], [-15 + i * 8, -2]);
      ctx.globalAlpha = pulse;
      ellipse(ctx, -18 + i * 8, -6 + i * 0.7, 2.5, 5, i % 2 ? '#ff5473' : '#71faff', 0.24);
      ctx.globalAlpha = 1;
    }
    if (c.clickTime > 0) glow(ctx, 5, -2, 44, '#fd57754c', '#47ddfd37', '#52dcff00');
    ctx.restore();
  }

  flare(ctx, d, t) {
    const p = fract((7.5 - d.remaining) * 1.55);
    const angle = Math.atan2(d.vy, d.vx);
    const length = 10 + Math.hypot(d.vx, d.vy) * 0.19;
    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.rotate(angle);
    const flame = ctx.createLinearGradient(-length, 0, 4, 0);
    flame.addColorStop(0, '#fb5b2400');
    flame.addColorStop(0.62, '#ff682b94');
    flame.addColorStop(1, '#fff0a9');
    shape(ctx, flame, [-length, Math.sin(t * 22) * 5], [-12, -4], [4, -2], [5, 2], [-12, 4]);
    ctx.restore();
    glow(ctx, d.x, d.y, 41, '#ffb83cde', '#ff6d2939', '#ff5d2200');
    circle(ctx, d.x, d.y, 3, '#fff2b8');
    ctx.globalAlpha = (1 - p) * 0.7;
    circle(ctx, d.x, d.y, 9 + p * 103, null, '#ffb563', 1.25);
    ctx.globalAlpha = 1;
  }

  vessel(ctx, sub, t) {
    const { x, y, aimAngle: a, throttle, silentRunning, lightActive, cutterTarget } = sub;
    ctx.save();
    ctx.translate(x, y);
    for (const side of [-1, 1]) {
      const driveAngle = Math.hypot(sub.vx, sub.vy) > 6 ? Math.atan2(sub.vy, sub.vx) : 0;
      ctx.save();
      ctx.rotate(driveAngle);
      const ty = side * 10;
      shape(ctx, '#282724', [-14, ty - 5], [-25, ty - 5], [-30, ty - 7], [-30, ty + 7], [-25, ty + 5], [-14, ty + 5]);
      line(ctx, '#c69148', 1.6, [-28, ty - 5], [-28, ty + 5]);
      if (throttle > 0.03) {
        const run = silentRunning ? 0.32 : 1;
        for (let i = 0; i < 11; i++) {
          const p = fract(t * (0.95 + throttle) + i * 0.091);
          const bx = -30 - p * throttle * 72 * run;
          const by = ty + Math.sin(i * 4 + t * 6) * p * 10 - p * 5;
          ctx.globalAlpha = (1 - p) * throttle * (0.68 * run);
          circle(ctx, bx, by, 0.8 + p * 2.25, '#8cebf24a', '#bdfbf6', 0.65);
        }
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }
    shape(ctx, '#473c28', [-15, -16], [-11, -26], [7, -27], [15, -19], [16, 19], [10, 25], [-13, 25], [-17, 15]);
    line(ctx, '#a77b40', 1.5, [-12, -24], [8, -25], [14, -20]);
    const hull = ctx.createRadialGradient(-8, -10, 2, 1, 4, 25);
    hull.addColorStop(0, '#e5bd68');
    hull.addColorStop(0.41, '#a27b3e');
    hull.addColorStop(0.78, '#695335');
    hull.addColorStop(1, '#2b2924');
    circle(ctx, 0, 0, 22, hull, '#251e17', 2.7);
    circle(ctx, 0, 0, 20.3, null, '#dfb065', 0.8);
    line(ctx, '#443726', 0.85, [-19, 5], [-13, 11], [12, 11], [20, 5]);
    for (let i = 0; i < 14; i++) {
      const angle = i * TAU / 14;
      bolt(ctx, Math.cos(angle) * 18.4, Math.sin(angle) * 18.4, 1.1);
    }
    circle(ctx, -1.8, -1.7, 11.3, '#242422', '#d8a758', 1.2);
    const port = ctx.createRadialGradient(-4.5, -4, 0.5, -2, -0.5, 9.1);
    port.addColorStop(0, '#fff0b1');
    port.addColorStop(0.42, '#e7aa52');
    port.addColorStop(0.81, '#8d4d29');
    port.addColorStop(1, '#502c23');
    circle(ctx, -1.8, -1.7, 8.7, port, '#352c23', 0.9);
    line(ctx, '#ffedc288', 1, [-7, -4], [-6, -7], [-1, -8]);
    line(ctx, '#60382199', 0.8, [-1.5, -10], [-1.5, 6]);
    line(ctx, '#60382199', 0.8, [-10, -0.5], [7, -0.5]);
    ctx.save();
    ctx.rotate(a);
    shape(ctx, '#90815c', [13, -8], [20, -10], [28, -7], [31, -3], [31, 3], [27, 6], [19, 7], [15, 5]);
    line(ctx, '#2d2e28', 1.6, [21, -9], [22, 5]);
    line(ctx, lightActive ? '#fff0b0' : '#473d30', 2.8, [30, -4], [30, 3]);
    const ext = sub.cutterActive ? 1 : 0;
    line(ctx, '#25231d', 4.2, [10, 10], [19, 13 + ext * 6], [26 + ext * 9, 7]);
    line(ctx, '#c69259', 2.5, [10, 10], [19, 13 + ext * 6], [26 + ext * 9, 7]);
    bolt(ctx, 19, 13 + ext * 6, 2);
    bolt(ctx, 26 + ext * 9, 7, 1.8);
    ctx.restore();
    if (sub.cutterActive && sub.cutterSparks && cutterTarget) {
      const sx = Math.cos(a) * 35 - Math.sin(a) * 7, sy = Math.sin(a) * 35 + Math.cos(a) * 7;
      const tx = cutterTarget.x - x, ty = cutterTarget.y - y;
      arcWire(ctx, sx, sy, tx, ty, Math.floor(t * 49), 6);
      ctx.strokeStyle = '#ff6d2868';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = '#ffad59';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.strokeStyle = '#fff1c2';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      glow(ctx, tx, ty, 20, '#ffcc7dc2', '#ff721f49', '#ff671b00');
    }
    for (const b of sub.breaches) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      line(ctx, '#291b1b', 3.5, [-1, -5], [-3, -1], [1, 0], [-2, 4]);
      circle(ctx, 0, 0, 1.35, '#ffa464');
      for (let i = 0; i < 6; i++) {
        const p = fract(t * 5 + i / 6);
        ctx.globalAlpha = (1 - p) * (1 - b.weld);
        line(ctx, '#c4fffc', 0.8, [p * 21, p * Math.sin(i * 7) * 7], [p * 27 + 2, p * Math.sin(i * 7) * 9]);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  particles(ctx, particles) {
    for (const p of particles) {
      if (!this.visible(p, 9)) continue;
      const a = p.life / p.maxLife;
      if (p.kind === 'marineSnow') {
        ctx.globalAlpha = a * 0.64;
        circle(ctx, p.x, p.y, 0.65 + grain(p.x - p.vx * p.life, p.maxLife) * 0.57, '#c0e0d9');
      } else if (p.kind === 'bubbles') {
        ctx.globalAlpha = a * 0.53;
        circle(ctx, p.x, p.y, 1.45 + (1 - a) * 2.5, '#7decff23', '#b5eaf9', 0.68);
      } else if (p.kind === 'sparks' || p.kind === 'waterJets') {
        ctx.globalAlpha = a;
        line(ctx, p.kind === 'sparks' ? '#ffbd72' : '#bff8fa', p.kind === 'sparks' ? 1.35 : 0.75,
          [p.x, p.y], [p.x - p.vx * 0.067, p.y - p.vy * 0.067]);
      } else {
        ctx.globalAlpha = a * 0.73;
        circle(ctx, p.x, p.y, 1 + a, '#ff9856');
      }
    }
    ctx.globalAlpha = 1;
  }

  beamPath(ctx, snapshot) {
    ctx.beginPath();
    ctx.moveTo(snapshot.sub.x, snapshot.sub.y);
    for (const point of snapshot.lightPolygon) ctx.lineTo(point.x, point.y);
    ctx.closePath();
  }

  lighting(ctx, snapshot) {
    const { dark, mask, width, height } = this;
    const { camera, sub, lightPolygon, lightState, vents, nodes, decoys, creatures, time } = snapshot;
    const depth = Math.max(0, camera.y / 10);
    const alpha = mix(0.22, 0.995, clamp(depth / 510, 0, 1) ** 1.1);
    this.screen(dark);
    dark.globalCompositeOperation = 'source-over';
    dark.clearRect(0, 0, width + 1, height + 1);
    dark.fillStyle = 'rgba(1,' + Math.round(mix(15, 2, alpha)) + ',' + Math.round(mix(20, 6, alpha)) + ',' + alpha + ')';
    dark.fillRect(0, 0, width + 1, height + 1);
    this.world(dark, camera);
    dark.globalCompositeOperation = 'destination-out';
    if (lightPolygon.length > 1) {
      const falloff = dark.createRadialGradient(sub.x, sub.y, 9, sub.x, sub.y, lightState.range);
      falloff.addColorStop(0, 'rgba(0,0,0,' + (0.77 + lightState.brightness * 0.22) + ')');
      falloff.addColorStop(0.42, 'rgba(0,0,0,' + lightState.brightness * 0.92 + ')');
      falloff.addColorStop(0.79, 'rgba(0,0,0,' + lightState.brightness * 0.36 + ')');
      falloff.addColorStop(1, 'rgba(0,0,0,0)');
      this.beamPath(dark, snapshot);
      dark.fillStyle = falloff;
      dark.fill();
    }
    const lamps = [{ x: sub.x, y: sub.y, r: 66, inner: 0.96, outer: 0.68, color: '255,166,75' }];
    if (this.visible(DOCK_ZONE, 170)) {
      for (const off of [-68, 68]) lamps.push({ x: DOCK_ZONE.x + off, y: DOCK_ZONE.y + 10, r: 104, inner: 0.68, outer: 0.32, color: '255,165,69' });
    }
    for (const v of vents) if (this.visible(v, 142)) lamps.push({ x: v.x, y: v.y - 14, r: 112, inner: 0.97, outer: 0.53, color: '255,102,38' });
    for (const n of nodes) if (!n.harvested && n.kind === 'relic' && this.visible(n, 65)) {
      lamps.push({ x: n.x, y: n.y, r: 53, inner: 0.92, outer: 0.57 + Math.sin(time * 3) * 0.13, color: '255,191,71' });
    }
    for (const d of decoys) if (this.visible(d, 115)) lamps.push({ x: d.x, y: d.y, r: 101, inner: 0.99, outer: 0.62, color: '255,137,44' });
    for (const c of creatures) {
      if (c.type === 'JELLY' && this.visible(c, 70)) lamps.push({ x: c.x, y: c.y, r: 43, inner: 0.78, outer: 0.47, color: '85,209,245' });
    }
    for (const l of lamps) glow(dark, l.x, l.y, l.r, 'rgba(0,0,0,' + l.inner + ')', 'rgba(0,0,0,' + l.outer + ')', 'rgba(0,0,0,0)');
    dark.globalCompositeOperation = 'source-over';
    this.screen(ctx);
    ctx.drawImage(mask, 0, 0, width, height);
    this.world(ctx, camera);
    ctx.globalCompositeOperation = 'lighter';
    if (lightPolygon.length > 1) {
      this.beamPath(ctx, snapshot);
      const beam = ctx.createRadialGradient(sub.x, sub.y, 8, sub.x, sub.y, lightState.range);
      beam.addColorStop(0, 'rgba(255,223,141,' + lightState.brightness * 0.28 + ')');
      beam.addColorStop(0.39, 'rgba(219,204,148,' + lightState.brightness * 0.12 + ')');
      beam.addColorStop(1, 'rgba(255,205,108,0)');
      ctx.fillStyle = beam;
      ctx.fill();
    }
    for (const l of lamps) glow(ctx, l.x, l.y, l.r * 0.78, 'rgba(' + l.color + ',0.15)', 'rgba(' + l.color + ',0.04)', 'rgba(' + l.color + ',0)');
    ctx.globalCompositeOperation = 'source-over';
  }

  sonar(ctx, snapshot) {
    const { sonarWaves, echoes, creatures, time } = snapshot;
    ctx.globalCompositeOperation = 'lighter';
    for (const wave of sonarWaves) {
      ctx.globalAlpha = 1 - (wave.radius / wave.range) * 0.7;
      circle(ctx, wave.x, wave.y, wave.radius, null, '#3cf2d825', 14);
      circle(ctx, wave.x, wave.y, wave.radius, null, '#3cf2d85c', 4.5);
      circle(ctx, wave.x, wave.y, wave.radius, null, '#9dfff1', 1.15);
    }
    const bands = Array.from({ length: 9 }, () => new Path2D());
    const b = this.bounds;
    for (const s of echoes.echoSegments) {
      if (s.x2 < b.left || s.x1 > b.right || s.y2 < b.top || s.y1 > b.bottom) continue;
      const path = bands[Math.round(clamp(s.alpha, 0, 1) * 8)];
      path.moveTo(s.x1, s.y1);
      path.lineTo(s.x2, s.y2);
    }
    for (let i = 1; i < bands.length; i++) {
      ctx.globalAlpha = i / 8;
      ctx.strokeStyle = '#2ceacb37';
      ctx.lineWidth = 7;
      ctx.stroke(bands[i]);
      ctx.strokeStyle = '#55fad7bd';
      ctx.lineWidth = 1.45;
      ctx.stroke(bands[i]);
    }
    for (const e of echoes.echoBlips) {
      if (!this.visible(e, 30)) continue;
      const mimic = e.kind === 'MIMIC' && creatures.some(c => c.id === e.id && c.mimicDetected);
      const color = mimic ? '#ff9cce' : e.isHostile ? '#ff384c' : e.kind === 'relic' ? '#ffe28d' : '#3cf2d8';
      const r = 8 + Math.sin(time * 5 + e.x) * 1.8;
      ctx.save();
      ctx.translate(e.x, e.y);
      ctx.globalAlpha = e.alpha * (mimic ? 0.56 + Math.abs(Math.sin(time * 10)) * 0.44 : 0.9);
      glow(ctx, 0, 0, 24, color + '64', color + '28', color + '00');
      if (mimic) {
        line(ctx, color, 1.5, [0, -r], [r, r * 0.7], [-r, r * 0.7], [0, -r]);
        line(ctx, color, 1.4, [0, -3], [0, 1]);
        circle(ctx, 0, 3.8, 0.8, color);
      } else if (e.isHostile) {
        for (const x of [-r, r]) line(ctx, color, 1.6, [x * 0.53, -r * 0.75], [x, -r * 0.75], [x, r * 0.75], [x * 0.53, r * 0.75]);
        circle(ctx, 0, 0, 1.45, color);
      } else if (e.kind === 'relic') {
        circle(ctx, 0, 0, r, null, color, 1.2);
        circle(ctx, 0, 0, r * 0.57, null, color, 1);
      } else if (e.kind === 'wreck') {
        line(ctx, color, 1, [-r, -2], [-r * 0.61, 4], [r * 0.55, 4], [r, -2], [-r, -2]);
      } else if (e.kind === 'JELLY') {
        circle(ctx, 0, 0, r * 0.63, null, color, 0.9);
      } else line(ctx, color, 1.35, [0, -r], [r * 0.72, 0], [0, r], [-r * 0.72, 0], [0, -r]);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  glass(ctx, { sub, stats, bearings, time }, canDock) {
    const { width: w, height: h } = this, x = w / 2, y = h / 2;
    const vignette = ctx.createRadialGradient(x, y, h * 0.21, x, y, Math.hypot(x, y) * 1.05);
    vignette.addColorStop(0, '#03141a00');
    vignette.addColorStop(0.65, '#01070d21');
    vignette.addColorStop(1, '#020709e8');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    if (sub.silentRunning) {
      ctx.fillStyle = '#0b724234';
      ctx.fillRect(0, 0, w, h);
    }
    const rim = new Path2D();
    rim.ellipse(x, y, x * 0.958, y * 0.918, 0, 0, TAU);
    ctx.strokeStyle = '#add9d829';
    ctx.lineWidth = 1.1;
    ctx.stroke(rim);
    for (const b of bearings) {
      const hostile = b.kind === 'predator' || b.kind === 'leviathan_ping';
      const phase = hostile ? 0.38 + Math.abs(Math.sin(time * 7)) * 0.62 : 1;
      const angle = Math.atan2(Math.sin(b.angle) / y, Math.cos(b.angle) / x);
      const span = 0.071 + b.strength * 0.11;
      ctx.beginPath();
      ctx.ellipse(x, y, x * 0.953, y * 0.91, 0, angle - span, angle + span);
      ctx.strokeStyle = hydrophones[b.kind];
      ctx.lineWidth = 7;
      ctx.globalAlpha = (0.16 + b.strength * 0.67) * phase * 0.23;
      ctx.stroke();
      ctx.globalAlpha = (0.14 + b.strength * 0.78) * phase;
      ctx.lineWidth = 2.1;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (sub.bilgeWater > 2) {
      const level = h - Math.min(h * 0.52, sub.bilgeWater * h * 0.0063);
      const flood = ctx.createLinearGradient(0, level - 9, 0, h);
      flood.addColorStop(0, '#30c9c24c');
      flood.addColorStop(1, '#092b377f');
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i <= w + 8; i += 8) ctx.lineTo(i, level + Math.sin(i / 48 + time * 2) * 5 + Math.cos(i / 103 - time) * 3);
      ctx.lineTo(w, h);
      ctx.strokeStyle = '#9af9ec77';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = flood;
      ctx.fill();
    }
    if (sub.crushRatio > 0.92 || sub.hull / stats.maxHull < 0.35) this.cracks(ctx, sub, stats);
    if (this.glitchUntil > time) {
      const strength = (this.glitchUntil - time) / 0.44;
      ctx.globalAlpha = strength * (0.11 + 0.09 * Math.sin(time * 157));
      ctx.fillStyle = '#3799ff';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 5; i++) {
        const n = grain(i, Math.floor(time * 34));
        ctx.fillRect(n * w * 0.26, h * n, w * (0.25 + n * 0.6), i % 2 ? 2 : 6);
      }
      ctx.globalAlpha = 1;
    }
    if (this.pointer) {
      const { x: px, y: py } = this.pointer;
      ctx.globalAlpha = 0.68;
      circle(ctx, px, py, 8, null, '#b7e1d4', 0.75);
      line(ctx, '#b7e1d4', 0.8, [px - 12, py], [px - 6, py]);
      line(ctx, '#b7e1d4', 0.8, [px + 6, py], [px + 12, py]);
      circle(ctx, px, py, 1, '#d1fff3');
      ctx.globalAlpha = 1;
    }
    if (canDock) {
      // The interactive bezel button presents the same docking action to keyboard and pointer users.
      const dy = h - 49;
      line(ctx, '#d4b77b94', 0.9, [x - 8, dy - 4], [x, dy + 2], [x + 8, dy - 4]);
    }
  }

  cracks(ctx, sub, stats) {
    const { width: w, height: h } = this;
    ctx.globalAlpha = clamp(0.26 + (sub.crushRatio - 0.92) * 0.62 + (0.35 - sub.hull / stats.maxHull) * 0.61, 0.26, 0.76);
    for (const [x, y, side] of [[15, h * 0.66, 1], [w - 12, h * 0.23, -1], [w - 28, h - 11, -1]]) {
      line(ctx, '#04222a', 3, [x, y], [x + side * 24, y - 12], [x + side * 43, y - 2], [x + side * 69, y - 13], [x + side * 91, y - 8]);
      line(ctx, '#c1f0f0', 0.85, [x, y], [x + side * 24, y - 12], [x + side * 43, y - 2], [x + side * 69, y - 13], [x + side * 91, y - 8]);
      line(ctx, '#b1d2d7', 0.82, [x + side * 24, y - 12], [x + side * 28, y - 32], [x + side * 58, y - 47]);
      line(ctx, '#a5d0d7', 0.75, [x + side * 43, y - 2], [x + side * 51, y + 23], [x + side * 68, y + 36]);
      line(ctx, '#8dbfc9', 0.7, [x + side * 10, y - 5], [x + side * 18, y + 21], [x + side * 51, y + 23], [x + side * 74, y + 10], [x + side * 69, y - 13]);
    }
    ctx.globalAlpha = 1;
  }
}
