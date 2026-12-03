import {
  CHOIR_HEART_DEF, DOCK_ZONE, PX_PER_METER, RELIC_DEFS, SALVAGE_TYPES, STRATA, WORLD_HEIGHT, WORLD_WIDTH, clamp,
} from './engine/constants.js';

const keys = ['thrust', 'light', 'sonar', 'pump'];
const samples = new Map([...SALVAGE_TYPES, ...RELIC_DEFS, CHOIR_HEART_DEF].map(def => [def.id, def]));
const bearingColors = {
  sos: '#f2bca2', vent: '#ff9749', relic: '#ffe386', choir: '#ffe386', beacon: '#ffcf66', predator: '#ff384c',
  leviathan_ping: '#ff384c', decoy: '#3cf2d8', harmonic: '#d394ff', veil: '#6be8c9',
  ally: '#68d6c2', ally_sos: '#ff495c',
};
const fleetPingLabels = { gather: '集结', danger: '危险警报', salvage: '发现目标', return: '建议返航' };
const landmarkMessages = {
  mooring_boom: ['母舰电文 // 发现系泊吊臂遗址 · 旧表层缆绳已断落', 'MOORING BOOM'],
  geothermal_rig: ['黑匣子截获 // 废弃地热钻台 · 裂管仍在排放高温蒸流', 'GEOTHERMAL RIG'],
  predecessor_b07: ['[B-07 黑匣子] …不要开灯…它在听我们的声呐…', 'SOS · B-07'],
  choir_amphitheater: ['黑匣子截获 // 抵达圣咏环形剧场 · 谐波共振极强', 'CHOIR AMPHITHEATER'],
};
const depthMessages = [
  [350, '母舰电文 // 进入热泉峡谷 · 上升流可借力并掩蔽声噪', 'THERMAL VENT CANYON'],
  [750, '母舰电文 // 低语重压海沟 · 盲眼利维坦出没 · 建议静默潜航 [Q]', 'PRESSURE TRENCH'],
  [1200, '黑匣子截获 // 探测到深渊圣咏谐波 · 1480m 以下存在超高价值核心', 'CHOIR HARMONICS'],
];
const chartBandRows = 16;
const dialAngle = t => -122 + t * 244;
const dialPoint = (degrees, radius) => {
  const radians = degrees * Math.PI / 180;
  return [65 + Math.sin(radians) * radius, 62 - Math.cos(radians) * radius];
};
const dialPath = (from, to, radius = 48) =>
  'M' + dialPoint(dialAngle(from), radius).join(' ') + ' A' + radius + ' ' + radius + ' 0 ' +
  (to - from > 180 / 244 ? 1 : 0) + ' 1 ' + dialPoint(dialAngle(to), radius).join(' ');

const assign = (el, value) => {
  if (el.textContent !== value) el.textContent = value;
};

function heading(zh, en, extra = '') {
  return '<h2 class="instrument-heading"><span>' + zh + ' <small>' + en + '</small></span>' + extra + '</h2>';
}

class NeedleGauge {
  constructor(panel, { id, name, en, unit, minimum, maximum, labels, zones, footer = '' }) {
    this.minimum = minimum;
    this.maximum = maximum;
    this.position = 0;
    this.velocity = 0;
    const ticks = Array.from({ length: 33 }, (_, i) => {
      const major = i % 8 === 0;
      const angle = dialAngle(i / 32);
      const [x1, y1] = dialPoint(angle, 44);
      const [x2, y2] = dialPoint(angle, major ? 38 : 41);
      return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" class="' + (major ? 'major-tick' : '') + '"/>';
    }).join('');
    const numerals = labels.map(([t, value]) => {
      const [x, y] = dialPoint(dialAngle(t), 30.5);
      return '<text x="' + x + '" y="' + (y + 2) + '">' + value + '</text>';
    }).join('');
    panel.innerHTML = heading(name, en, '<span class="instrument-unit mono">' + unit + '</span>') +
      '<div class="gauge-body">' +
      '<svg viewBox="0 0 130 115" class="dial" aria-hidden="true">' +
      '<defs><radialGradient id="face-' + id + '" cx="35%" cy="27%" r="75%"><stop stop-color="#f2ead4"/>' +
      '<stop offset=".64" stop-color="#ddcfaa"/><stop offset="1" stop-color="#a89773"/></radialGradient>' +
      '<linearGradient id="edge-' + id + '" x2=".72" y2="1"><stop stop-color="#f3cc7e"/><stop offset=".4" stop-color="#8c6232"/><stop offset=".73" stop-color="#30251a"/><stop offset="1" stop-color="#be914d"/></linearGradient></defs>' +
      '<circle cx="65" cy="62" r="55.5" fill="#080c0e"/><circle cx="65" cy="61" r="53.5" fill="url(#edge-' + id + ')"/>' +
      '<circle cx="65" cy="61" r="49.8" fill="url(#face-' + id + ')" stroke="#3c2b1a" stroke-width="1.55"/>' +
      '<circle cx="65" cy="61" r="47.5" fill="none" stroke="#8c7659" opacity=".52"/>' +
      '<g class="dial-zones">' + zones.map(([a, b, color]) => '<path d="' + dialPath(a, b) + '" stroke="' + color + '"/>').join('') +
      (id === 'depth' ? '<path class="crush-zone" stroke="#ac2738"/><path class="crush-tick" stroke="#931d2d"/>' : '') +
      '</g><g class="dial-ticks">' + ticks + '</g><g class="dial-numbers">' + numerals + '</g>' +
      '<g class="needle"><path d="M65 20 L68 67 L65 74 L62 67 Z" fill="#9d302c" stroke="#4a2924" stroke-width=".5"/></g>' +
      '<circle cx="65" cy="62" r="5.1" fill="#352e23" stroke="#aa854b"/><circle cx="64" cy="61" r="1.7" fill="#d7b174"/>' +
      '</svg><div class="gauge-readout"><output class="gauge-value mono"></output><small>' + unit + '</small>' + footer + '</div></div>';
    this.needle = panel.querySelector('.needle');
    this.value = panel.querySelector('.gauge-value');
    this.crushZone = panel.querySelector('.crush-zone');
    this.crushTick = panel.querySelector('.crush-tick');
  }

  update(value, dt, tremble = 0) {
    const target = clamp((value - this.minimum) / (this.maximum - this.minimum), 0, 1);
    if (!this.initialized) {
      this.position = target;
      this.velocity = 0;
      this.initialized = true;
    }
    // Closed-form critically damped spring, stable across variable frame times.
    const offset = this.position - target;
    const damping = 13;
    const impulse = this.velocity + damping * offset;
    const decay = Math.exp(-damping * dt);
    this.position = target + (offset + impulse * dt) * decay;
    this.velocity = (this.velocity - damping * impulse * dt) * decay;
    this.needle.setAttribute('transform', 'rotate(' + (dialAngle(this.position) + tremble).toFixed(2) + ' 65 62)');
    assign(this.value, String(Math.round(value)));
  }

  setCrushDepth(crushDepth) {
    if (this.crushDepth === crushDepth) return;
    this.crushDepth = crushDepth;
    const start = clamp(crushDepth / this.maximum, 0, 1);
    this.crushZone.setAttribute('d', dialPath(start, 1));
    const angle = dialAngle(start);
    this.crushTick.setAttribute('d', 'M' + dialPoint(angle, 50).join(' ') + 'L' + dialPoint(angle, 40).join(' '));
  }
}

function bar(id, zh, en, extra = '') {
  return '<div class="vital vital-' + id + '"><div><span>' + zh + ' <small>' + en + '</small></span>' + extra +
    '<output id="vital-' + id + '" class="mono">—</output></div><div class="bar" aria-hidden="true"><i></i></div></div>';
}

function fitInstrument(canvas, ctx) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { width, height };
}

function drawHydroscope(canvas, ctx, { noiseHistory, bearings, sub }) {
  const size = fitInstrument(canvas, ctx);
  if (!size) return;
  const { width, height } = size;
  const divide = Math.round(width * 0.65);
  const left = 24, right = divide - 5, top = 16, bottom = height - 7;
  const samples = noiseHistory.slice(-64);
  ctx.fillStyle = '#041719';
  ctx.fillRect(0, 0, width, height);
  if (right <= left || bottom <= top) return;
  ctx.font = '8px Consolas, monospace';
  ctx.fillStyle = '#a8d6c6';
  ctx.fillText('ACOUSTIC dB', 5, 10);
  ctx.fillText('PASSIVE', divide + 5, 10, width - divide - 8);
  ctx.lineWidth = 1;
  const plotY = db => bottom - (bottom - top) * clamp(db / 130, 0, 1);
  const plotX = i => right - (samples.length - 1 - i) * (right - left) / 63;
  ctx.beginPath();
  for (const db of [0, 40, 80, 120]) {
    const y = plotY(db);
    ctx.fillStyle = '#77a498';
    ctx.fillText(db, 4, y + 2);
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
  }
  for (let i = 0; i <= 6; i++) {
    const x = left + i / 6 * (right - left);
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
  }
  ctx.moveTo(divide + 0.5, 3);
  ctx.lineTo(divide + 0.5, height - 3);
  ctx.strokeStyle = '#54897e55';
  ctx.stroke();
  samples.forEach(({ spike, predator }, i) => {
    if (!spike && !predator) return;
    ctx.fillStyle = spike ? '#ff384c50' : '#ff425d2e';
    ctx.fillRect(plotX(i), top, Math.max(1, (right - left) / 63), bottom - top);
  });
  if (samples.length) {
    ctx.beginPath();
    samples.forEach(({ db }, i) => {
      if (i === 0) ctx.moveTo(plotX(i), plotY(db));
      else ctx.lineTo(plotX(i), plotY(db));
    });
    ctx.strokeStyle = samples.at(-1).spike ? '#ff6674' : '#7bffd7';
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 4;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  const x = (divide + width) / 2, y = (top + height) / 2;
  const radius = Math.min((width - divide) / 2 - 4, (height - top) / 2 - 4);
  if (radius <= 2) return;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.moveTo(x + radius / 2, y);
  ctx.arc(x, y, radius / 2, 0, Math.PI * 2);
  ctx.moveTo(x - radius, y);
  ctx.lineTo(x + radius, y);
  ctx.moveTo(x, y - radius);
  ctx.lineTo(x, y + radius);
  ctx.strokeStyle = '#73bdae60';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + Math.cos(sub.aimAngle) * radius, y + Math.sin(sub.aimAngle) * radius);
  ctx.strokeStyle = '#85f0c869';
  ctx.stroke();
  for (const { angle, strength, kind } of bearings) {
    const distance = radius * (0.37 + 0.57 * (1 - strength));
    ctx.fillStyle = bearingColors[kind] ?? '#8af7d8';
    ctx.globalAlpha = 0.48 + 0.52 * strength;
    ctx.beginPath();
    ctx.arc(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance, 1.7 + strength, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

class SonarChart {
  constructor(canvas, miniature) {
    this.canvas = canvas;
    this.miniature = miniature;
    this.context = canvas.getContext('2d');
    this.miniContext = miniature.getContext('2d');
  }

  reset(world) {
    this.world = world;
    this.drawnCells = 0;
    this.bands = [];
    this.projections = [];
    this.plot = null;
  }

  syncTerrain({ exploredCells }) {
    const { cols, cellSize, cellSegments } = this.world;
    for (; this.drawnCells < exploredCells.length; this.drawnCells++) {
      const index = exploredCells[this.drawnCells];
      const column = index % cols, row = Math.floor(index / cols);
      const band = this.bands[Math.floor(row / chartBandRows)] ??= { cells: new Path2D(), contours: new Path2D() };
      band.cells.rect(column * cellSize, row * cellSize, cellSize, cellSize);
      for (const { x1, y1, x2, y2 } of cellSegments[index] ?? []) {
        band.contours.moveTo(x1, y1);
        band.contours.lineTo(x2, y2);
      }
    }
  }

  selectWaypoint(event, onCommand) {
    if (!this.plot) return;
    const { left, top, sx, sy, navWaypoint } = this.plot;
    const x = clamp((event.offsetX - left) / sx, 0, WORLD_WIDTH);
    const y = clamp((event.offsetY - top) / sy, 0, WORLD_HEIGHT);
    const hitsPin = navWaypoint && Math.hypot((navWaypoint.x - x) * sx, (navWaypoint.y - y) * sy) <= 9;
    if (hitsPin || event.type === 'contextmenu') onCommand('clearWaypoint');
    else onCommand('waypoint', x, y);
  }

  projectTerrain(miniature, minY, range, sx, sy, x0, y0) {
    const view = Number(miniature);
    const projection = this.projections[view];
    const key = [sx, sy, x0, y0, this.drawnCells].join(':');
    if (projection?.key === key) return projection;
    const cells = new Path2D(), contours = new Path2D();
    const transform = new DOMMatrix([sx, 0, 0, sy, x0, y0]);
    const bandHeight = chartBandRows * this.world.cellSize;
    const end = Math.floor((minY + range) / bandHeight);
    for (let index = Math.floor(minY / bandHeight); index <= end; index++) {
      const band = this.bands[index];
      if (!band) continue;
      cells.addPath(band.cells, transform);
      contours.addPath(band.contours, transform);
    }
    const result = { key, cells, contours };
    this.projections[view] = result;
    return result;
  }

  draw(snapshot, miniature = false) {
    const canvas = miniature ? this.miniature : this.canvas;
    const ctx = miniature ? this.miniContext : this.context;
    const size = fitInstrument(canvas, ctx);
    if (!size) return;
    const { width, height } = size;
    const { sub, stats, echoes, beacons } = snapshot;
    const top = miniature ? 15 : 70;
    const bottom = height - (miniature ? 4 : 45);
    const left = miniature ? 4 : Math.min(115, width * 0.23);
    const right = width - (miniature ? 4 : Math.min(135, width * 0.16));
    const range = miniature ? 1100 : WORLD_HEIGHT;
    const minY = miniature ? Math.max(0, Math.min(sub.y - range / 2, WORLD_HEIGHT - range)) : 0;
    const minX = miniature ? Math.max(0, Math.min(sub.x - range / 2, WORLD_WIDTH - range)) : 0;
    if (bottom <= top || right <= left) return;
    const sx = (right - left) / (miniature ? range : WORLD_WIDTH);
    const sy = (bottom - top) / range;
    const px = x => left + (x - minX) * sx;
    const py = y => top + (y - minY) * sy;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = miniature ? '#061b21e6' : '#071e28d6';
    ctx.fillRect(0, 0, width, height);
    ctx.font = miniature ? '8px Consolas, monospace' : '11px Consolas, monospace';
    ctx.fillStyle = '#a8eddf';
    const seaTitle = snapshot.seaState?.zhName ? '声呐海图  /  ' + snapshot.seaState.zhName : '声呐海图  /  SONAR CARTOGRAPHY';
    ctx.fillText(miniature ? 'SONAR / LOCAL' : seaTitle, miniature ? 6 : left, miniature ? 10 : top - 17);
    if (!miniature) {
      const exploredPct = Math.min(100, Math.round(snapshot.chartState.exploredCells.length / (this.world.cols * this.world.rows) * 100));
      ctx.textAlign = 'right';
      ctx.fillStyle = '#89c7ba';
      ctx.fillText('已探明 ' + exploredPct + '%', right, top - 17);
      ctx.textAlign = 'left';
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.clip();
    for (const stratum of STRATA) {
      ctx.fillStyle = stratum.accentColor + '12';
      const y = py(stratum.minDepth * PX_PER_METER);
      ctx.fillRect(left, y, right - left, py(stratum.maxDepth * PX_PER_METER) - y);
    }
    ctx.beginPath();
    for (let x = 0; x <= WORLD_WIDTH; x += 200) {
      ctx.moveTo(px(x), top);
      ctx.lineTo(px(x), bottom);
    }
    for (let y = 0; y <= WORLD_HEIGHT; y += 500) {
      ctx.moveTo(left, py(y));
      ctx.lineTo(right, py(y));
    }
    ctx.strokeStyle = '#80cfbb27';
    ctx.lineWidth = 1;
    ctx.stroke();
    const { cells, contours } = this.projectTerrain(miniature, minY, range, sx, sy, px(0), py(0));
    ctx.fillStyle = '#53dcc229';
    ctx.fill(cells);
    ctx.strokeStyle = '#83f4da';
    ctx.shadowColor = '#53e8c4';
    ctx.shadowBlur = miniature ? 1 : 5;
    ctx.lineWidth = miniature ? 1 : 1.25;
    ctx.stroke(contours);
    ctx.shadowBlur = 0;
    const crushY = py(Math.min(stats.crushDepth * PX_PER_METER, WORLD_HEIGHT) - 12);
    ctx.beginPath();
    ctx.setLineDash([5, 4]);
    ctx.moveTo(left, crushY);
    ctx.lineTo(right, crushY);
    ctx.strokeStyle = '#ff536a';
    ctx.stroke();
    ctx.setLineDash([]);
    for (const echo of echoes.echoBlips) {
      ctx.globalAlpha = echo.alpha;
      ctx.fillStyle = echo.isHostile ? '#ff6172' : '#eaf5c5';
      ctx.fillRect(px(echo.x) - 1, py(echo.y) - 1, 2, 2);
    }
    ctx.globalAlpha = 1;
    const { chartState, landmarks, vaults, vents, nodes, navWaypoint } = snapshot;
    for (const [objects, ids, kind] of [[landmarks, chartState.discoveredLandmarks, 'landmark'],
      [vaults, chartState.discoveredVaults, 'vault'], [vents, chartState.discoveredVents, 'vent']]) {
      for (const point of objects) if (ids.includes(point.id)) {
        this.drawMark(ctx, kind, px(point.x), py(point.y), miniature ? 2 : 3.6, point.opened);
      }
    }
    const heart = chartState.discoveredChoirHeart && nodes.find(n => n.kind === 'choir_heart' && !n.harvested);
    if (heart) this.drawMark(ctx, 'choir', px(heart.x), py(heart.y), miniature ? 2 : 3.6);
    if (navWaypoint) this.drawMark(ctx, 'waypoint', px(navWaypoint.x), py(navWaypoint.y), miniature ? 3 : 6);
    if (!miniature) this.plot = { left, top, sx, sy, navWaypoint };
    for (const buoy of beacons) this.drawMark(ctx, 'beacon', px(buoy.x), py(buoy.y), miniature ? 2.8 : 4.8);
    for (const signal of snapshot.fleetPings ?? []) {
      const sxp = px(signal.x), syp = py(signal.y);
      ctx.save();
      ctx.globalAlpha = clamp(1 - signal.age / signal.maxAge, 0.2, 1);
      ctx.strokeStyle = signal.kind === 'danger' ? '#ff4e62' : '#63ead4';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sxp, syp, miniature ? 4 : 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    for (const peer of snapshot.peers ?? []) {
      if (peer.id === snapshot.myPilotId || peer.status === 'EXTRACTED' || peer.status === 'DESTROYED') continue;
      const peerX = px(peer.x), peerY = py(peer.y);
      ctx.save();
      ctx.translate(peerX, peerY);
      if (peer.status === 'DOWNED') {
        ctx.strokeStyle = '#ff495c';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, miniature ? 4.5 : 8, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = peer.status === 'DOWNED' ? '#ff6172' : (peer.color || '#68d6c2');
      ctx.beginPath();
      ctx.arc(0, 0, miniature ? 2.2 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      if (!miniature) {
        ctx.fillText(peer.callsign || 'B-10', 6, 3);
      }
      ctx.restore();
    }
    const dockX = px(DOCK_ZONE.x), dockY = Math.max(top + 7, py(DOCK_ZONE.y));
    if (py(DOCK_ZONE.y) >= top - 7) this.drawMark(ctx, 'dock', dockX, dockY, 5);
    if (!miniature) {
      const dockText = '0m DOCK';
      const dockW = ctx.measureText(dockText).width + 10;
      const pillX = dockX + 8, pillY = Math.max(top + 2, dockY - 7);
      ctx.fillStyle = 'rgba(7, 24, 30, 0.88)';
      ctx.fillRect(pillX, pillY, dockW, 14);
      ctx.strokeStyle = '#ffcf7566';
      ctx.lineWidth = 1;
      ctx.strokeRect(pillX + 0.5, pillY + 0.5, dockW - 1, 13);
      ctx.fillStyle = '#ffcf75';
      ctx.fillText(dockText, pillX + 5, pillY + 10.5);
    }
    const playerX = px(sub.x), playerY = py(sub.y);
    const length = miniature ? 8 : 18;
    const aim = Math.atan2(Math.sin(sub.aimAngle) * sy, Math.cos(sub.aimAngle) * sx);
    ctx.save();
    ctx.translate(playerX, playerY);
    ctx.rotate(aim);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, length, -0.4, 0.4);
    ctx.closePath();
    ctx.fillStyle = '#afffe146';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(length, 0);
    ctx.strokeStyle = '#d1ffed';
    ctx.stroke();
    ctx.fillStyle = '#d1ffed';
    ctx.beginPath();
    ctx.arc(0, 0, miniature ? 2.3 : 3.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.restore();
    ctx.strokeStyle = '#67b6a489';
    ctx.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1);
    if (miniature) return;
    ctx.fillStyle = '#b4dbcf';
    ctx.textAlign = 'right';
    for (const depth of [0, ...STRATA.map(layer => layer.maxDepth)]) {
      ctx.fillText(depth + 'm', left - 10, py(depth * PX_PER_METER) + 4);
    }
    ctx.textAlign = 'right';
    const crushLabel = '压溃 CRUSH ' + stats.crushDepth + 'm';
    const crushW = ctx.measureText(crushLabel).width + 12;
    const crushPillX = Math.max(left + 4, right - crushW - 6);
    const crushPillY = clamp(crushY - 17, top + 4, bottom - 18);
    ctx.fillStyle = 'rgba(18, 10, 16, 0.9)';
    ctx.fillRect(crushPillX, crushPillY, crushW, 15);
    ctx.strokeStyle = '#ff536a8c';
    ctx.lineWidth = 1;
    ctx.strokeRect(crushPillX + 0.5, crushPillY + 0.5, crushW - 1, 14);
    ctx.fillStyle = '#ff8b98';
    ctx.fillText(crushLabel, crushPillX + crushW - 6, crushPillY + 11);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b9e3d7';
    ctx.fillText('B–09  /  ' + Math.round(sub.depthMeters) + 'm', left, bottom + 18);
    ctx.textAlign = 'right';
    ctx.fillText('点击标点 · 再点或右键清除', right, bottom + 18);
    ctx.textAlign = 'left';
    const legend = [['landmark', '遗址'], ['waypoint', '航标'], ['dock', '船坞'], ['beacon', '浮标'], ['vault', '密封舱'], ['vent', '热泉'], ['choir', '圣咏']];
    if (width >= 430) legend.forEach(([kind, title], index) => {
      const x = left - 96, y = top + 30 + index * 19;
      this.drawMark(ctx, kind, x, y, 3);
      ctx.fillStyle = '#a9c8be';
      ctx.fillText(title, x + 8, y + 4);
    });
  }

  drawMark(ctx, kind, x, y, r, opened = false) {
    ctx.strokeStyle = { dock: '#ffcf75', beacon: '#ffcf66', vault: opened ? '#d0ae71' : '#ffbc6e',
      vent: bearingColors.vent, choir: '#d6a1ff', landmark: '#a0c8ed', waypoint: '#ffce71' }[kind];
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (kind === 'dock') {
      ctx.moveTo(x, y - r);
      ctx.lineTo(x, y + r);
      ctx.moveTo(x - r / 2, y - r / 3);
      ctx.lineTo(x + r / 2, y - r / 3);
      ctx.moveTo(x - r, y + 1);
      ctx.quadraticCurveTo(x, y + r * 1.7, x + r, y + 1);
    } else if (kind === 'waypoint') {
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.moveTo(x - r * 1.6, y);
      ctx.lineTo(x + r * 1.6, y);
      ctx.moveTo(x, y - r * 1.6);
      ctx.lineTo(x, y + r * 1.6);
    } else if (kind === 'landmark') {
      ctx.moveTo(x - r, y + r);
      ctx.lineTo(x - r, y - r * 0.3);
      ctx.lineTo(x, y - r);
      ctx.lineTo(x + r, y - r * 0.3);
      ctx.lineTo(x + r, y + r);
    } else if (kind === 'vault') {
      ctx.rect(x - r, y - r, r * 2, r * 2);
      if (opened) {
        ctx.moveTo(x - r, y + r);
        ctx.lineTo(x + r, y - r);
      }
    } else if (kind === 'vent') {
      ctx.moveTo(x - r, y + r);
      ctx.lineTo(x, y - r);
      ctx.lineTo(x + r, y + r);
      ctx.closePath();
    } else {
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.closePath();
      if (kind === 'beacon') ctx.fill();
    }
    ctx.stroke();
  }
}

function updatePips(rack, count, capacity) {
  if (rack.childElementCount !== capacity) rack.innerHTML = '<i></i>'.repeat(capacity);
  [...rack.children].forEach((pip, index) => pip.classList.toggle('loaded', index < count));
  rack.setAttribute('aria-label', count + '/' + capacity);
}

export class CockpitController {
  constructor(root, onCommand) {
    this.root = root;
    const get = selector => root.querySelector(selector);
    this.depth = new NeedleGauge(get('#depth-panel'), { id: 'depth', name: '深度', en: 'DEPTH', unit: 'm',
      minimum: 0, maximum: 1800, labels: [[0, 0], [0.25, 450], [0.5, 900], [0.75, 1350], [1, 1800]], zones: [[0, 1, '#517c69']],
      footer: '<span id="crush-limit" class="gauge-caption"></span>' });
    this.noise = new NeedleGauge(get('#noise-panel'), { id: 'noise', name: '声噪', en: 'NOISE', unit: 'dB',
      minimum: 0, maximum: 130, labels: [[0, 0], [0.25, 33], [0.5, 65], [0.75, 98], [1, 130]],
      zones: [[0, 0.3, '#487851'], [0.3, 0.63, '#a16b24'], [0.63, 1, '#a93640']] });
    get('#noise-panel').insertAdjacentHTML('beforeend',
      '<div class="hydroscope-frame"><canvas id="hydroscope" class="hydroscope" aria-label="声学示波器与水听器"></canvas></div>');
    this.hydroscope = get('#hydroscope');
    this.hydroContext = this.hydroscope.getContext('2d', { alpha: false });
    this.core = new NeedleGauge(get('#core-panel'), { id: 'core', name: '反应堆', en: 'CORE', unit: '°C',
      minimum: 16, maximum: 112, labels: [[0, 16], [0.25, 40], [0.5, 64], [0.75, 88], [1, 112]],
      zones: [[0, 0.65, '#4b7760'], [0.65, 0.875, '#a16b24'], [0.875, 1, '#a93640']],
      footer: '<span class="gauge-caption">母线 LOAD <b id="core-load">—</b></span>' });

    get('#vitals-panel').innerHTML = heading('生命维持', 'VITALS') +
      bar('hull', '船体', 'HULL', '<span class="breach-lamps" aria-label="破口计数">' + '<i class="led"></i>'.repeat(4) + '</span>') +
      bar('oxygen', '氧气', 'O₂') + bar('battery', '电池', 'BATTERY');
    get('#switches-panel').innerHTML = heading('系统开关', 'SYSTEMS') +
      '<div class="switch-bank">' + [['silent', '静默', 'SILENT', 'Q'], ['light', '照明', 'LIGHT', 'L'], ['pump', '排水', 'PUMP', 'E']]
        .map(([id, zh, en, key]) => '<button type="button" class="physical-switch" data-command="' + id +
          '" aria-label="' + zh + ' ' + en + ' [' + key + ']" aria-pressed="false"><i class="led"></i><b class="toggle-lever"></b>' +
          '<span>' + zh + ' <small>' + en + '</small></span><kbd>' + key + '</kbd></button>').join('') + '</div>';
    get('#bus-panel').innerHTML = heading('反应堆母线', 'POWER BUS',
      '<i id="overload" class="led" title="母线过载 · OVER BUDGET"></i>') +
      '<div class="bus-sliders">' + keys.map((key, i) => '<label class="bus-channel" for="bus-' + key + '">' +
        '<span><strong>' + ['推进', '照明', '声呐', '排水'][i] + '</strong> <small>' + key.toUpperCase() + '</small></span>' +
        '<input type="range" id="bus-' + key + '" data-channel="' + key + '" min="0" max="100" step="1">' +
        '<output class="mono" for="bus-' + key + '"></output></label>').join('') + '</div>' +
      '<div class="presets">' + [['balanced', '均衡', 'BAL'], ['full', '全速', 'FULL'], ['stealth', '静默', 'STEALTH']]
        .map(([id, zh, en], i) => '<button type="button" class="trim-button" data-command="' + id + '" aria-pressed="false"><kbd>' + (i + 1) +
          '</kbd> ' + zh + ' <small>' + en + '</small></button>').join('') + '</div>';
    get('#weapons-panel').innerHTML = heading('战术甲板', 'TACTICAL') + '<div class="weapon-bank">' +
      '<button type="button" class="ping-button" data-command="ping" aria-label="主动声呐 SONAR PING [Space]">' +
      '<span class="ping-ring" aria-hidden="true"><i>◉</i></span><span>声呐 <small>PING</small></span><kbd>SPACE</kbd></button>' +
      '<button type="button" class="decoy-button" data-command="decoy" aria-label="诱饵弹 DECOY FLARE [F 或右键]">' +
      '<span>诱饵 <small>DECOY</small></span><kbd>F</kbd><span class="tube-rack"></span></button>' +
      '<button type="button" class="emp-button" data-command="emp" aria-label="伏打电磁脉冲 VOLTAIC EMP [X]，消耗 20 电池">' +
      '<span class="ping-ring" aria-hidden="true"><i>ϟ</i></span><span>EMP <small>20 BAT</small></span><kbd>X</kbd></button>' +
      '<button type="button" class="ballast-button" data-command="ballast" aria-label="压载急吹 BALLAST BLOW [B]">' +
      '<span>急吹 <small>BLOW</small></span><kbd>B</kbd><span class="tube-rack"></span></button>' +
      '<button type="button" class="beacon-button" data-command="beacon" aria-label="中继浮标 RELAY BUOY [G]">' +
      '<span>浮标 <small>BUOY</small></span><kbd>G</kbd><span class="tube-rack"></span></button></div>';
    get('#cargo-panel').innerHTML = heading('打捞舱', 'CARGO') + '<span id="cargo-count" class="cargo-count mono"></span>' +
      '<div class="cargo-grid"></div><div class="haul-total"><small>估值 HAUL</small> <strong class="mono"></strong> <span>CR</span></div>';

    this.vitals = ['hull', 'oxygen', 'battery'].map(id => ({ value: get('#vital-' + id), bar: get('.vital-' + id + ' .bar i') }));
    this.breachLamps = [...root.querySelectorAll('.breach-lamps .led')];
    this.channels = keys.map(key => ({ key, input: get('#bus-' + key), value: get('#bus-' + key + ' + output') }));
    this.switches = [...root.querySelectorAll('.physical-switch')];
    this.presetButtons = [...root.querySelectorAll('.presets button')];
    this.pressure = get('#pressure');
    this.crushLimit = get('#crush-limit');
    this.load = get('#core-load');
    this.overload = get('#overload');
    this.ping = get('.ping-button');
    this.decoy = get('.decoy-button');
    this.emp = get('.emp-button');
    this.ballast = get('.ballast-button');
    this.beacon = get('.beacon-button');
    this.chartButton = get('#chart-button');
    this.chart = new SonarChart(get('#sonar-chart'), get('#sonar-mini'));
    for (const type of ['click', 'contextmenu']) this.chart.canvas.addEventListener(type, event => {
      event.preventDefault();
      this.chart.selectWaypoint(event, onCommand);
    });
    this.rim = get('#rim-compass');
    this.rimPips = [...this.rim.children];
    this.telex = get('#telex-strip');
    this.fleetStrip = document.querySelector('#fleet-strip');
    this.fleetRadio = get('#fleet-radio');
    this.cargo = get('.cargo-grid');
    this.cargoCount = get('#cargo-count');
    this.haul = get('.haul-total strong');
    this.stratum = get('#stratum');
    this.dock = get('#dock-button');
    this.alert = get('#dive-alert');
    this.scopeReadout = get('#scope-readout');
    this.cooldown = 0;
    this.cooldownMax = 0;

    root.addEventListener('click', event => {
      const button = event.target.closest('[data-command]');
      if (!button) return;
      if (button.dataset.command === 'jettison') onCommand('jettison', Number(button.dataset.index));
      else if (button.dataset.command === 'fleetPing') onCommand('fleetPing', button.dataset.kind);
      else onCommand(button.dataset.command);
    });
    this.fleetStrip?.addEventListener('click', event => {
      const btn = event.target.closest('[data-spectate]');
      if (btn) onCommand('spectate', btn.dataset.spectate);
    });
    root.addEventListener('input', event => {
      if (event.target.dataset.channel) onCommand('power', event.target.dataset.channel, event.target.valueAsNumber);
    });
  }

  reset(world) {
    for (const gauge of [this.depth, this.noise, this.core]) gauge.initialized = false;
    this.cooldown = this.cooldownMax = 0;
    this.flash = null;
    this.milestones = new Set();
    this.telexQueue = [];
    this.telexUntil = 0;
    this.telex.classList.remove('visible');
    this.telex.replaceChildren();
    this.chart.reset(world);
    this.toggleChart(false);
    this.tiltDegrees = 0;
    for (const property of ['shake-x', 'shake-y', 'tilt']) this.root.style.removeProperty('--cabin-' + property);
    this.setPreset('balanced');
  }

  toggleChart(open = this.chart.canvas.hidden) {
    this.chart.canvas.hidden = !open;
    this.chart.miniature.hidden = open;
    this.root.classList.toggle('chart-open', open);
    this.chartButton.setAttribute('aria-expanded', String(open));
  }

  setPreset(name) {
    for (const button of this.presetButtons) button.setAttribute('aria-pressed', String(button.dataset.command === name));
  }

  queueTelex(milestone, message, caption, priority = false) {
    if (this.milestones.has(milestone)) return;
    this.milestones.add(milestone);
    if (priority) this.telexQueue.unshift({ message, caption });
    else this.telexQueue.push({ message, caption });
  }

  updateTelex({ sub, stats, seaState, time }) {
    if (seaState && time >= 0.4) {
      this.queueTelex('sea_state', '母舰电文 // 海况：' + seaState.zhName + ' · ' + seaState.briefZh,
        seaState.name.toUpperCase() + ' · 压溃 ' + stats.crushDepth + 'm');
    }
    for (const [threshold, message, caption] of depthMessages) {
      if (sub.depthMeters >= threshold) this.queueTelex(threshold, message, caption);
    }
    if (time >= this.telexUntil) {
      const item = this.telexQueue.shift();
      if (item) {
        const caption = document.createElement('small');
        caption.textContent = item.caption;
        this.telex.replaceChildren(document.createTextNode(item.message), caption);
        this.telexUntil = time + 4.5;
      }
    }
    const remaining = this.telexUntil - time;
    this.telex.style.setProperty('--telex-opacity', clamp(remaining / 0.45, 0, 1).toFixed(3));
    this.telex.classList.toggle('visible', remaining > 0);
  }

  handleEvents(events, time) {
    for (const e of events) {
      if (e.type === 'LANDMARK_DISCOVERED' && Object.hasOwn(landmarkMessages, e.kind)) {
        const [message, caption] = landmarkMessages[e.kind];
        this.queueTelex(e.id, message, caption, true);
        this.telexUntil = time;
      }
      if (e.type === 'HARVEST_COMPLETE') {
        const def = samples.get(e.node.typeId);
        this.flash = { until: time + 2.4, text: '+ ' + (def?.zhName ?? e.node.name) + ' · ' + e.node.value + ' CR' };
        if (e.node.kind === 'relic') {
          this.queueTelex('relic', '母舰电文 // 首件遗物入舱 · 航次记录已封存', 'RELIC SECURED');
        }
        if (e.node.kind === 'choir_heart' || e.node.typeId === CHOIR_HEART_DEF.id) {
          this.queueTelex('choir', '黑匣子截获 // 圣咏核心入舱 · 母舰已为你点亮返航灯', 'CHOIR HEART ABOARD');
        }
      }
      if (e.type === 'CARGO_JETTISONED') {
        const def = samples.get(e.item?.typeId);
        this.flash = { until: time + 2.2, text: '已抛弃 ' + (def?.zhName ?? e.item?.name ?? '货物') + ' · JETTISONED' };
      }
      if (e.type === 'FLEET_PING') {
        const label = fleetPingLabels[e.kind] ?? '信号';
        const depth = Math.round((e.y ?? 0) / PX_PER_METER);
        this.telexQueue.unshift({ message: '[' + (e.callsign || 'B-09') + ' 无线电] ' + label + ' · ' + depth + 'm', caption: 'FLEET PING' });
        this.telexUntil = time;
      }
      if (e.type === 'ALLY_DOWNED') {
        this.telexQueue.unshift({ message: '[' + e.callsign + ' 紧急封舱] 船体失压 · 60s 内前往焊补救援！', caption: 'SOS · RESCUE' });
        this.telexUntil = time;
      }
      if (e.type === 'ALLY_RESCUED') {
        this.telexQueue.unshift({ message: '[' + e.rescuerCallsign + ' 救援完成] ' + e.callsign + ' 已焊补重启！', caption: 'ALLY RESCUED' });
        this.telexUntil = time;
      }
      if (e.type === 'ALLY_EXTRACTED') {
        this.telexQueue.unshift({ message: '[母舰电文] ' + e.callsign + ' 已安全对接返航', caption: 'EXTRACTED' });
        this.telexUntil = time;
      }
      if (e.type === 'SEISMIC_TREMOR') this.flash = { until: time + 3.0, text: '! 深渊微震 · 声学背景掩蔽 · SEISMIC TREMOR' };
      if (e.type === 'SIPHONOPHORE_STING') this.flash = { until: time + 2.0, text: '! 管水母灼痛 · 关灯减速 [Q] · VEIL STING' };
      if (e.type === 'BREACH_SEALED') this.flash = { until: time + 1.7, text: '破口已焊合 · BREACH SEALED' };
      if (e.type === 'VAULT_BREACHED') this.queueTelex('vault', '母舰电文 // 首座密封舱已破拆 · 打捞通道开启', 'VAULT BREACHED');
      const tactical = {
        VAULT_BREACHED: '密封舱门已切开 · VAULT BREACHED',
        EMP_BLAST: '伏打脉冲已释放 · EMP DISCHARGED',
        BALLAST_BLOW: '压载急吹 · BALLAST BLOW',
        BEACON_DROPPED: '中继浮标已释放 · RELAY DEPLOYED',
      }[e.type];
      if (tactical) this.flash = { until: time + 2.4, text: tactical };
    }
  }

  updateCabin({ sub, camera }) {
    const power = sub.cabinPower ?? 1;
    const thermalTrip = sub.thermalTrip > 0;
    this.tiltDegrees = Number(((sub.tilt || 0) * 1.8).toFixed(3));
    const levels = {
      'shake-x': (camera.shakeX * 0.65).toFixed(2) + 'px',
      'shake-y': (camera.shakeY * 0.65).toFixed(2) + 'px',
      tilt: this.tiltDegrees.toFixed(3) + 'deg',
      power: clamp(power, 0.15, 1).toFixed(3),
      stress: clamp((sub.crushRatio - 0.8) / 0.3, 0, 1).toFixed(3),
      thermal: clamp((sub.heat - 65) / 35 + (sub.inVent ? 0.35 : 0), 0, 1).toFixed(3),
      depth: clamp(sub.depthMeters / 1650, 0, 1).toFixed(3),
    };
    for (const [name, value] of Object.entries(levels)) this.root.style.setProperty('--cabin-' + name, value);
    this.root.classList.toggle('silent', sub.silentRunning);
    this.root.classList.toggle('brownout', power < 0.72 || thermalTrip);
    this.root.classList.toggle('thermal-trip', thermalTrip);
    this.root.classList.toggle('overpressure', sub.crushRatio >= 0.85);
    this.root.classList.toggle('in-current', !!sub.inCurrent);
    this.root.classList.toggle('in-veil', !!sub.inSiphonophore);
    this.root.classList.toggle('seismic', (sub.seismicIntensity || 0) > 0.05);
  }

  updateCompass({ sub, stats, bearings, beacons, nodes, navWaypoint, chartState, peers, myPilotId }, canDock) {
    const width = this.rim.clientWidth;
    const height = this.rim.clientHeight;
    const trackX = Math.max(0, width / 2 - 52);
    const trackY = Math.max(0, height / 2 - 44);
    if (!trackX || !trackY) return;
    const carryingChoir = sub.cargo.some(item => item.kind === 'choir_heart' || item.typeId === CHOIR_HEART_DEF.id);
    this.rimPips[0].classList.toggle('return-urgent',
      carryingChoir || sub.cargo.length >= stats.cargoCapacity || sub.oxygen < 35 || sub.hull / stats.maxHull < 0.4);
    const distance = point => Math.hypot(point.x - sub.x, point.y - sub.y);
    let nearest = null;
    for (const buoy of beacons) {
      if (!nearest || distance(buoy) < distance(nearest)) nearest = buoy;
    }
    const choir = nodes.find(node => node.kind === 'choir_heart' && !node.harvested);
    const heardChoir = choir && (chartState.discoveredChoirHeart || bearings.some(bearing => bearing.kind === 'choir'));
    let nearestSos = null;
    for (const peer of peers ?? []) {
      if (peer.id !== myPilotId && peer.status === 'DOWNED') {
        if (!nearestSos || distance(peer) < distance(nearestSos)) nearestSos = peer;
      }
    }
    const targets = [
      [DOCK_ZONE, '船坞'],
      [nearest, '◆ 浮标'],
      [heardChoir ? choir : null, '✦ 圣咏'],
      [navWaypoint, '⌖ 航标'],
      [nearestSos, '✚ ' + (nearestSos?.callsign ?? 'SOS') + ' 救援'],
    ];
    const mini = this.chart.miniature;
    const miniLeft = mini.hidden ? Infinity : width / 2 - mini.clientWidth - 15;
    const miniTop = height / 2 - mini.clientHeight - 14;
    const placed = [];
    targets.forEach(([target, label], index) => {
      const pip = this.rimPips[index];
      if (!pip) return;
      pip.hidden = !target;
      if (!target) return;
      const dx = target.x - sub.x, dy = target.y - sub.y;
      const angle = distance(target) < 1 ? -Math.PI / 2 : Math.atan2(dy, dx);
      const phi = Math.atan2(Math.sin(angle) / trackY, Math.cos(angle) / trackX);
      const offset = Math.min(0.5, 98 / Math.hypot(trackX * Math.sin(phi), trackY * Math.cos(phi)));
      for (const step of [0, 1, -1, 2, -2, 3, -3]) {
        const px = trackX * Math.cos(phi + step * offset), py = trackY * Math.sin(phi + step * offset);
        const dockOverlap = canDock && py > height / 2 - 60 && Math.abs(px) < 120;
        const miniOverlap = px + 45 > miniLeft && py + 11 > miniTop;
        const pipOverlap = placed.some(point => Math.abs(point.px - px) < 95 && Math.abs(point.py - py) < 22);
        if ((dockOverlap || miniOverlap || pipOverlap) && step !== -3) continue;
        placed.push({ px, py });
        pip.style.setProperty('--pip-x', px.toFixed(1) + 'px');
        pip.style.setProperty('--pip-y', py.toFixed(1) + 'px');
        break;
      }
      pip.style.setProperty('--bearing', angle.toFixed(3) + 'rad');
      assign(pip.lastElementChild, label + ' ' + Math.round(distance(target) / PX_PER_METER) + 'm');
    });
  }

  update(snapshot, canDock, dt = 1 / 60) {
    const { sub, stats, stratum, sonarCooldown, time } = snapshot;
    this.chart.syncTerrain(snapshot.chartState);
    this.chart.draw(snapshot, this.chart.canvas.hidden);
    drawHydroscope(this.hydroscope, this.hydroContext, snapshot);
    this.updateCompass(snapshot, canDock);
    this.updateFleetHud(snapshot);
    this.updateCabin(snapshot);
    this.updateTelex(snapshot);
    const stress = clamp((sub.crushRatio - 0.85) * 9, 0, 3);
    this.depth.update(sub.depthMeters, dt, Math.sin(time * 57) * stress);
    this.noise.update(sub.noiseDb, dt);
    this.core.update(sub.heat, dt, sub.thermalTrip ? Math.sin(time * 41) * 1.5 : 0);
    this.depth.setCrushDepth(stats.crushDepth);
    assign(this.crushLimit, '压溃 ' + stats.crushDepth + ' m');
    assign(this.load, Math.round(sub.totalLoad) + '%');
    this.overload.classList.toggle('alarm', sub.totalLoad > 100 || sub.thermalTrip > 0);
    const values = [[sub.hull, stats.maxHull], [sub.oxygen, 100], [sub.battery, stats.maxBattery]];
    for (const [i, { value, bar: fill }] of this.vitals.entries()) {
      const [current, limit] = values[i];
      const ratio = clamp(current / limit, 0, 1);
      assign(value, i === 1 ? Math.ceil(current) + '%' : Math.ceil(current) + '/' + limit);
      fill.style.transform = 'scaleX(' + ratio.toFixed(3) + ')';
      fill.classList.toggle('critical', ratio < 0.35);
    }
    this.breachLamps.forEach((led, i) => led.classList.toggle('alarm', i < sub.breaches.length));
    const states = [sub.silentRunning, sub.floodlightOn, sub.bilgePumpActive];
    const powered = [sub.silentRunning, sub.lightActive, sub.pumpActive];
    this.switches.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(states[i]));
      button.querySelector('.led').classList.toggle('on', powered[i]);
    });
    for (const { key, input, value } of this.channels) {
      const amount = sub.powerAlloc[key];
      if (input.valueAsNumber !== amount) input.value = amount;
      input.style.setProperty('--fill', amount + '%');
      assign(value, String(amount));
    }
    if (sonarCooldown > this.cooldown) this.cooldownMax = sonarCooldown;
    this.cooldown = sonarCooldown;
    this.ping.style.setProperty('--charge', (sonarCooldown > 0 ? 1 - sonarCooldown / this.cooldownMax : 1) * 100 + '%');
    this.ping.disabled = sonarCooldown > 0 || sub.thermalTrip > 0 || sub.battery < 1 || sub.powerAlloc.sonar <= 0;
    this.decoy.disabled = sub.decoys <= 0;
    updatePips(this.decoy.querySelector('.tube-rack'), sub.decoys, stats.maxDecoys);
    this.emp.disabled = sub.empCooldown > 0 || sub.thermalTrip > 0 || sub.battery < 20;
    this.emp.style.setProperty('--charge', clamp(1 - sub.empCooldown / 8, 0, 1) * 100 + '%');
    this.ballast.disabled = sub.ballastCharges <= 0;
    this.ballast.classList.toggle('boosting', sub.ballastBoostTimer > 0);
    updatePips(this.ballast.querySelector('.tube-rack'), sub.ballastCharges, stats.ballastCharges);
    this.beacon.disabled = sub.beacons <= 0;
    updatePips(this.beacon.querySelector('.tube-rack'), sub.beacons, 3);
    this.updateCargo(sub.cargo, stats.cargoCapacity);
    assign(this.stratum, stratum.zhName + ' / ' + stratum.name);
    assign(this.pressure, sub.pressureBar.toFixed(1) + ' BAR');
    assign(this.scopeReadout, 'BILGE ' + Math.round(sub.bilgeWater) + '% · TRIM ' + (sub.buoyancyTrim < -0.005 ? '↑' : sub.buoyancyTrim > 0.005 ? '↓' : '') + Math.round(Math.abs(sub.buoyancyTrim) * 100) + '%');
    this.dock.hidden = !canDock;
    const myStatus = snapshot.myPeer?.status;
    let alert = '';
    let state = 'urgent';
    if (myStatus === 'DOWNED') alert = '! 紧急封舱待救 · 备用氧 ' + Math.ceil(snapshot.myPeer.downedTimer || 0) + 's · 等待队友焊补';
    else if (myStatus === 'EXTRACTED') { alert = '已对接母舰 · 点击上方队友切换观战视角'; state = 'quiet'; }
    else if (sub.thermalTrip > 0) alert = '! 反应堆过载跳闸 · BREAKER TRIP';
    else if (sub.breaches.length || sub.bilgeWater > 2) alert = '! 船体进水 · FLOODING';
    else if (sub.crushRatio >= 0.85) alert = '! 逼近压溃深度 · PRESSURE';
    else if (sub.hull / stats.maxHull < 0.35) alert = '! 船体损伤 · CRITICAL HULL';
    else if (sub.oxygen < 20) alert = '! 氧气耗尽风险 · LOW O₂';
    else if (sub.cutterBlockedFull) alert = '! 货舱已满 · 点击槽位或按 [J] 抛弃';
    else if (sub.cuttingVault) { alert = '正在切割密封舱 · CUTTING VAULT'; state = 'flash'; }
    else if (this.flash?.until > time) { alert = this.flash.text; state = 'flash'; }
    else if (sub.inSiphonophore) { alert = '管水母静默帷幕 · -20 dB 声噪掩蔽'; state = 'quiet'; }
    else if (sub.inVent) { alert = '热泉上升流 · THERMAL PLUME'; state = 'flash'; }
    else if (sub.inCurrent) { alert = '进入深渊洋流 · ABYSSAL CURRENT'; state = 'quiet'; }
    else if (sub.silentRunning) { alert = '静默潜航中 · SILENT RUNNING'; state = 'quiet'; }
    this.alert.dataset.level = state;
    assign(this.alert, alert);
  }

  updateFleetHud(snapshot) {
    const peers = snapshot.peers ?? [];
    const isCoop = peers.length > 0;
    if (this.fleetRadio) this.fleetRadio.hidden = !isCoop;
    if (!this.fleetStrip) return;
    this.fleetStrip.hidden = !isCoop;
    if (!isCoop) return;
    const html = peers.map(peer => {
      const ratio = clamp(peer.hull / Math.max(1, peer.maxHull), 0, 1);
      const isMe = peer.id === snapshot.myPilotId;
      const badge = peer.status === 'DOWNED'
        ? '<em class="sos-tag">SOS ' + Math.ceil(peer.downedTimer || 0) + 's</em>'
        : peer.status === 'EXTRACTED' ? '<em class="ok-tag">已返航</em>'
        : peer.status === 'DESTROYED' ? '<em class="lost-tag">失事</em>'
        : '<span class="mono">' + Math.round(peer.depthMeters || 0) + 'm</span>';
      return '<button type="button" class="fleet-pill' + (isMe ? ' is-me' : '') + (peer.status === 'DOWNED' ? ' is-sos' : '') +
        '" data-spectate="' + peer.id + '" title="' + peer.callsign + ' · ' + peer.name + '">' +
        '<i class="berth-dot" style="--dot:' + peer.color + '"></i><b>' + peer.callsign + '</b>' + badge +
        '<span class="fleet-hp"><u style="transform:scaleX(' + ratio.toFixed(2) + ')"></u></span></button>';
    }).join('');
    if (this.fleetStripSignature !== html) {
      this.fleetStripSignature = html;
      this.fleetStrip.innerHTML = html;
    }
  }

  updateCargo(cargo, capacity) {
    const signature = capacity + ':' + cargo.map(item => item.id).join(',');
    if (signature === this.cargoSignature) return;
    this.cargoSignature = signature;
    this.cargo.replaceChildren();
    for (let i = 0; i < capacity; i++) {
      const item = cargo[i];
      const slot = document.createElement(item ? 'button' : 'span');
      slot.className = 'cargo-slot';
      if (item) {
        const def = samples.get(item.typeId);
        slot.type = 'button';
        slot.dataset.command = 'jettison';
        slot.dataset.index = String(i);
        slot.style.setProperty('--gem', def?.color ?? '#eacc79');
        slot.classList.add('filled');
        slot.title = (def?.zhName ?? item.name) + ' · ' + item.value + ' CR（点击或按 J 抛弃）';
        slot.setAttribute('aria-label', '抛弃 ' + slot.title);
      }
      this.cargo.append(slot);
    }
    assign(this.cargoCount, cargo.length + ' / ' + capacity);
    assign(this.haul, cargo.reduce((sum, item) => sum + item.value, 0).toLocaleString());
  }
}
