import { DOCK_ZONE, STRATA, clamp, getStratumAtDepth } from './engine/constants.js';

import { ventStrengthAt } from './engine/physics.js';
import { sosPulseAt } from './engine/acoustics.js';

const TAU = Math.PI * 2;
const fract = n => n - Math.floor(n);
const grain = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const mix = (a, b, t) => a + (b - a) * t;
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const water = STRATA.map(s => ({ ...s, top: rgb(s.waterTop), bottom: rgb(s.waterBottom) }));
const hydrophones = { veil: '#6be8c9', sos: '#f2bca2', vent: '#ff9749', relic: '#ffe386', predator: '#ff384c',
  leviathan_ping: '#ff384c', decoy: '#3cf2d8', harmonic: '#d394ff', beacon: '#ffcf66', choir: '#ffe68c',
  ally: '#68d6c2', ally_sos: '#ff495c' };
const echoColors = { SIPHONOPHORE: hydrophones.veil, relic: '#ffe28d', choir_heart: hydrophones.choir, vault: '#dbac6c', beacon: hydrophones.beacon };

const serene = rgb('#5cf0d0'), agitated = rgb('#ff68b4');
const veilColor = level => serene.map((v, i) => Math.round(mix(v, agitated[i], level))).join(',');
const locatorPulse = t => Math.max(0, Math.cos(t * 2.7)) ** 8;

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
    this.diveTransition = 0;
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
      if (event.type === 'SIPHONOPHORE_STING') this.glitchUntil = Math.max(this.glitchUntil, time + 0.15 + 0.13 * event.intensity);
    }
  }

  setDiveTransition(progress) {
    this.diveTransition = Number.isFinite(progress) ? clamp(progress, 0, 1) : 0;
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
    for (const c of snapshot.currents ?? []) {
      if (this.visible(c, Math.max(c.width, c.height) / 2)) this.current(ctx, c, sub, time);
    }
    this.plumes = vents.filter(v => this.visible(v, 140, v.plumeHeight + 40));
    for (const v of this.plumes) this.vent(ctx, v, time);
    for (const site of snapshot.landmarks) if (this.visible(site, site.radius)) this.landmark(ctx, site, time);
    for (const w of wrecks) if (this.visible(w, 120)) this.wreck(ctx, w);
    for (const f of flora) if (this.visible(f, 65)) this.flora(ctx, f, time);
    this.terrain(ctx, sim.world, snapshot.stratum);
    if (this.visible(DOCK_ZONE, 165)) this.gantry(ctx, time);
    for (const v of snapshot.vaults ?? []) if (this.visible(v, 65)) this.vault(ctx, v, time);
    for (const b of snapshot.beacons ?? []) if (this.visible(b, 92)) this.beacon(ctx, b);
    for (const n of nodes) if (!n.harvested && this.visible(n, n.kind === 'choir_heart' ? 100 : 60)) this.node(ctx, n, time);
    for (const c of creatures) if (this.visible(c, c.type === 'LEVIATHAN' ? 240 : 60)) this.creature(ctx, c, time);
    for (const d of decoys) if (this.visible(d, 140)) this.flare(ctx, d, time);
    this.reel(ctx, snapshot);
    const peers = snapshot.peers ?? [];
    const myPeer = snapshot.myPeer ?? peers.find(p => p.id === snapshot.myPilotId);
    for (const peer of peers) {
      if (peer.id === snapshot.myPilotId || peer.status === 'EXTRACTED' || peer.status === 'DESTROYED') continue;
      if (!this.visible(peer, 90)) continue;
      const peerCutVault = peer.cuttingVault && snapshot.vaults?.find(v => v.id === peer.cutterTarget?.id);
      this.vessel(ctx, { ...peer, throttle: Math.min(1, Math.hypot(peer.vx || 0, peer.vy || 0) / 140) }, time, peerCutVault,
        { accent: peer.color, callsign: peer.callsign, downed: peer.status === 'DOWNED', rescueProgress: peer.rescueProgress, downedTimer: peer.downedTimer });
    }
    if (!myPeer || (myPeer.status !== 'EXTRACTED' && myPeer.status !== 'DESTROYED')) {
      const cutVault = sub.cuttingVault && snapshot.vaults?.find(v => v.id === sub.cutterTarget?.id);
      this.vessel(ctx, sub, time, cutVault, myPeer
        ? { accent: myPeer.color, callsign: peers.length > 1 ? myPeer.callsign : null, downed: myPeer.status === 'DOWNED', rescueProgress: myPeer.rescueProgress, downedTimer: myPeer.downedTimer }
        : null);
    }
    this.rescueBeams(ctx, peers, time);
    this.particles(ctx, particles);
    this.lighting(ctx, snapshot);
    this.discharges(ctx, snapshot);
    this.sonar(ctx, snapshot);
    if (snapshot.fleetPings?.length) this.fleetPings(ctx, snapshot.fleetPings, time);
    if (sub.aimTarget && (!myPeer || myPeer.status === 'ACTIVE')) this.targetLock(ctx, sub.aimTarget, time);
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

  landmark(ctx, site, t) {
    ctx.save();
    ctx.translate(site.x, site.y);
    ctx.rotate(site.angle);
    const spar = (a, b, width = 5) => {
      line(ctx, '#18272a', width + 3, a, b);
      line(ctx, '#7e6547', width, a, b);
      line(ctx, '#b9a374', 0.9, [a[0] - 1, a[1] - 1], [b[0] - 1, b[1] - 1]);
    };
    if (site.kind === 'mooring_boom') {
      shape(ctx, '#3a4642', [-52, 65], [-18, 69], [-12, 86], [-47, 84]);
      spar([-37, 69], [-31, 18], 10);
      spar([-32, 20], [62, -56], 6);
      spar([-41, 10], [62, -56], 4);
      for (let i = 0; i < 7; i++) {
        const x = -36 + i * 13, y = 14 - i * 10;
        line(ctx, '#95907c', 1.6, [x - 2, y - 5], [x + 10, y - 4], [x + 11, y - 14]);
      }
      circle(ctx, -32, 16, 11, '#4e5146', '#b09866', 2);
      circle(ctx, 62, -56, 6, '#253940', '#a79470', 2);
      const sway = 7 * Math.sin(t * 0.85 + site.x);
      ctx.beginPath();
      ctx.moveTo(63, -52);
      ctx.quadraticCurveTo(61 + sway, -32, 60 + sway, -8);
      ctx.strokeStyle = '#b6afa0';
      ctx.lineWidth = 1.9;
      ctx.stroke();
      for (let i = -1; i <= 1; i++) line(ctx, '#abaab1', 0.9, [60 + sway, -9], [60 + sway + i * 4, -3 + i]);
    } else if (site.kind === 'geothermal_rig') {
      for (const side of [-1, 1]) {
        spar([side * 52, 52], [side * 30 - 11, -42], 6);
        spar([side * 40, 22], [-side * 30 - 8, -32], 3);
        shape(ctx, '#495345', [side * 52 - 7, 49], [side * 52 + 6, 49], [side * 52 + 4, 57]);
      }
      spar([-43, -43], [42, -29], 7);
      for (let i = 0; i < 3; i++) {
        const x = -24 + i * 14;
        const pipe = [[x - 3, 49], [x - 4, 15], [x + 8, 6], [x + 9, -28]];
        line(ctx, '#4c3626', 7, ...pipe);
        line(ctx, '#b17740', 4, ...pipe);
        line(ctx, '#ffb358', 1.6, [x - 1, 24], [x - 5, 19], [x, 16]);
      }
      const flash = Math.sin(t * 4.7) > 0.92 || Math.sin(t * 4.7 + 0.82) > 0.98;
      glow(ctx, 36, -35, flash ? 21 : 8, flash ? '#ffd69cc9' : '#a66b4055', '#fc782322');
      circle(ctx, 36, -35, 3.2, flash ? '#fff0b2' : '#8e492e');
    } else if (site.kind === 'predecessor_b07') {
      spar([-39, 21], [-19, 27], 4);
      spar([20, 25], [40, 17], 4);
      ellipse(ctx, -2, 0, 42, 24, '#263739', -0.18);
      shape(ctx, '#706345', [-40, 9], [-38, -7], [-19, -22], [-2, -16], [11, -23], [35, -18], [41, -2], [25, 14], [8, 22], [-16, 22]);
      for (const x of [-28, -17, 16, 26]) {
        line(ctx, '#333c36', 2.5, [x, -13], [x - 3, 3], [x + 2, 14]);
        bolt(ctx, x - 2, 9, 1.4);
      }
      circle(ctx, -9, -1, 12, '#222e30', '#af9663', 2.6);
      line(ctx, '#a4c0af', 1, [-16, -10], [-10, -3], [-12, 1], [-5, 7]);
      line(ctx, '#241f21', 2.3, [8, -20], [2, -8], [8, -3], [3, 5]);
      ctx.font = 'bold 8px monospace';
      ctx.fillStyle = '#dfd2a8';
      ctx.fillText('B-07', 10, 7);
      if (sosPulseAt(t)) glow(ctx, 27, -13, 13, '#ffe0b8', '#db725653');
    } else {
      // Broken voussoirs retain the pointed outline; the core sits between the piers.
      for (const side of [-1, 1]) {
        for (let i = 0; i < 7; i++) {
          const y = 61 - i * 15;
          const x = side * (51 - Math.max(0, i - 3) ** 1.6 * 4.5);
          const next = side * (51 - Math.max(0, i - 2) ** 1.6 * 4.5);
          shape(ctx, i % 2 ? '#414451' : '#54505a', [x - 7, y], [x + 8, y - 1],
            [next + 6, y - 14], [next - 6, y - 12]);
          line(ctx, '#a38b83', 1.2, [x - side * 6, y - 1], [next - side * 5, y - 13]);
        }
        const flicker = 0.45 + 0.2 * Math.sin(t * 0.9 + side);
        ctx.globalAlpha = flicker;
        line(ctx, '#d19be5', 1.8, [side * 50, 34], [side * 47, 14], [side * 51, 8], [side * 48, -13]);
        ctx.globalAlpha = 1;
      }
      shape(ctx, '#746371', [-5, -49], [3, -54], [7, -43], [0, -38]);
    }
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
    const { base, beds, bands, faults, veins, bevel, rim, chips } = this.rockCache;
    const top = Math.max(0, b.top);
    const stone = ctx.createLinearGradient(0, top, 0, Math.max(top + 1, b.bottom));
    stone.addColorStop(0, stratum.rockColor);
    stone.addColorStop(1, '#0b1421');
    ctx.fillStyle = stone;
    ctx.fill(base);
    ctx.save();
    ctx.clip(base);
    ctx.fillStyle = '#040a115e';
    ctx.fill(beds);
    ctx.strokeStyle = stratum.rockHighlight + '38';
    ctx.lineWidth = 0.85;
    ctx.stroke(bands);
    ctx.strokeStyle = '#050a10b0';
    ctx.lineWidth = 1.35;
    ctx.stroke(faults);
    if (stratum.id === 2 || stratum.id === 4) {
      ctx.strokeStyle = stratum.id === 2 ? '#dc6f2d45' : '#997dc85c';
      ctx.lineWidth = 3.4;
      ctx.stroke(veins);
      ctx.strokeStyle = stratum.id === 2 ? '#e5a75f99' : '#d3b5938c';
      ctx.lineWidth = 0.75;
      ctx.stroke(veins);
    }
    ctx.fillStyle = stratum.rockHighlight + '8c';
    ctx.fill(bevel);
    ctx.strokeStyle = stratum.rockHighlight + 'c9';
    ctx.lineWidth = 1.25;
    ctx.stroke(rim);
    ctx.strokeStyle = '#070f16b6';
    ctx.lineWidth = 0.85;
    ctx.stroke(chips);
    ctx.restore();
  }

  rockPaths(world, fromX, toX, fromY, toY) {
    const s = world.cellSize;
    const base = new Path2D(), beds = new Path2D(), bands = new Path2D();
    const faults = new Path2D(), veins = new Path2D();
    for (let y = fromY; y <= toY; y++) {
      // Continuous folded bedding crosses cell boundaries at the same elevation.
      const bedY = x => y * s + 17 * Math.sin(x * 0.33 + y * 0.13) + 6 * Math.sin(x * 0.81 + y * 0.29);
      beds.moveTo(fromX * s, bedY(fromX));
      for (let x = fromX; x <= toX; x++) beds.lineTo((x + 1) * s, bedY(x + 1));
      for (let x = toX + 1; x >= fromX; x--) beds.lineTo(x * s, bedY(x) + 4 + grain(x, y) * 8);
      beds.closePath();
      for (let x = fromX; x <= toX; x++) {
        const polygons = world.getCellRockPolygons(x, y);
        if (!polygons.length) continue;
        for (const poly of polygons) {
          base.moveTo(...poly[0]);
          for (let i = 1; i < poly.length; i++) base.lineTo(...poly[i]);
          base.closePath();
        }
        const px = x * s, py = y * s;
        const n = grain(x, y);
        for (let j = 0; j < 3; j++) {
          const layer = 2 + j * s * 0.29;
          bands.moveTo(px, bedY(x) + layer);
          bands.quadraticCurveTo(px + s * 0.52, bedY(x + 0.5) + layer + (n - 0.5) * 4, px + s, bedY(x + 1) + layer);
        }
        if (n > 0.78) {
          const ox = px + s * grain(x + 4, y), oy = py + s * grain(x, y + 6);
          const dip = (grain(x - 3, y) - 0.5) * s;
          const tip = [ox + dip * 0.8, oy + s * (0.45 + grain(x, y + 3))];
          const joint = [ox + dip, oy + s * 0.41];
          faults.moveTo(ox, oy);
          faults.lineTo(...joint);
          faults.lineTo(...tip);
          if (n > 0.9) {
            veins.moveTo(mix(ox, joint[0], 0.3), mix(oy, joint[1], 0.3));
            veins.lineTo(...joint);
            veins.lineTo(mix(joint[0], tip[0], 0.72), mix(joint[1], tip[1], 0.72));
            veins.moveTo(...joint);
            veins.lineTo(joint[0] - dip * 0.72, joint[1] + s * 0.14);
          }
        }
      }
    }
    const rim = new Path2D(), bevel = new Path2D(), chips = new Path2D();
    const edges = world.getSegmentsInBounds(fromX * s, fromY * s, (toX + 1) * s, (toY + 1) * s);
    for (const edge of edges) {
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
    return { base, beds, bands, faults, veins, rim, bevel, chips, edges };
  }

  current(ctx, c, sub, t, xenon = null) {
    const rx = c.width / 2, ry = c.height / 2;
    const flow = Math.hypot(c.vx / rx, c.vy / ry);
    if (!flow) return;
    const dx = c.vx / rx / flow, dy = c.vy / ry / flow;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.globalAlpha = sub.inCurrent && Math.abs(sub.x - c.x) < rx && Math.abs(sub.y - c.y) < ry ? 1 : 0.65;
    for (let i = 0; i < 11; i++) {
      const offset = (i - 5) * 0.17;
      const reach = Math.sqrt(1 - offset * offset) * 0.92;
      const point = u => {
        const cross = offset + 0.033 * Math.sin(4 * u - t * flow + i * 0.3);
        return [rx * (dx * u - dy * cross), ry * (dy * u + dx * cross)];
      };
      if (!xenon) {
        const start = point(-reach), end = point(reach);
        const filament = ctx.createLinearGradient(...start, ...end);
        filament.addColorStop(0, '#87bdb700');
        filament.addColorStop(0.52, '#87bdb728');
        filament.addColorStop(1, '#87bdb700');
        ctx.beginPath();
        ctx.moveTo(...start);
        for (let j = 1; j <= 14; j++) ctx.lineTo(...point(reach * (j / 7 - 1)));
        ctx.strokeStyle = filament;
        ctx.lineWidth = 0.7 + grain(i, c.y) * 1.5;
        ctx.stroke();
      }
      const phase = fract(t * flow / (2 * reach) + grain(i, c.x));
      const u = reach * (1.9 * phase - 0.95);
      const strength = Math.sin(phase * Math.PI);
      const pigment = xenon ? 'rgba(255,221,156,' + strength * xenon.brightness * 0.74 + ')' : 'rgba(170,200,193,' + strength * 0.55 + ')';
      line(ctx, pigment, 0.9, point(u - 0.05), point(u));
    }
    ctx.restore();
  }

  vault(ctx, v, t) {
    ctx.save();
    ctx.translate(v.x, v.y);
    const plate = ctx.createLinearGradient(-20, -24, 16, 26);
    plate.addColorStop(0, '#857868');
    plate.addColorStop(0.38, '#42494a');
    plate.addColorStop(1, '#24252a');
    shape(ctx, '#292b2b', [-32, -17], [-22, -30], [23, -29], [32, -19], [31, 21], [18, 29], [-27, 25]);
    shape(ctx, plate, [-26, -17], [-17, -24], [17, -24], [26, -15], [25, 18], [15, 24], [-25, 22]);
    for (const x of [-21, 21]) for (const y of [-16, 0, 17]) bolt(ctx, x, y, 1.7);
    circle(ctx, 0, 0, 18.5, '#0a1012', '#a18864', 1.8);
    if (v.opened) {
      circle(ctx, 1, 1, 15, '#03090d', '#352d27', 2);
      shape(ctx, '#564d40', [-17, -7], [-12, -11], [-14, 1], [-8, 7], [-13, 14], [-18, 8]);
      for (let i = 0; i < 8; i++) {
        const p = fract(t * 0.65 + i / 8);
        ctx.globalAlpha = Math.sin(Math.PI * p) * 0.65;
        circle(ctx, (grain(i, v.x) - 0.5) * 18 + Math.sin(5 * p + i) * 3, -p * 55, 1 + 1.7 * p, null, '#b3d6d3', 0.65);
      }
    } else {
      circle(ctx, 0, 0, 16, plate, '#252723', 1.5);
      for (let i = 0; i < 5; i++) {
        const a = i * TAU / 5;
        line(ctx, '#ac8960', 2, [0, 0], [9 * Math.cos(a), 9 * Math.sin(a)]);
      }
      circle(ctx, 0, 0, 9, null, '#b49168', 2);
      bolt(ctx, 0, 0, 2.5);
      circle(ctx, 13, -19, 1.7, Math.sin(t * 2.1 + v.x) > 0.35 ? '#ffca65' : '#784b27');
      if (v.cutProgress > 0) {
        ctx.beginPath();
        ctx.arc(0, 0, 18, -Math.PI / 2, -Math.PI / 2 + TAU * v.cutProgress);
        ctx.strokeStyle = '#ff772e';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.strokeStyle = '#fff0c4';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  beacon(ctx, b) {
    const bob = 2.3 * Math.sin(b.age * 1.9);
    ctx.save();
    ctx.translate(b.x, b.y + bob);
    line(ctx, '#111e22', 2.4, [0, 6], [1, 21], [-2, 37], [0, 54 - bob]);
    line(ctx, '#726f595c', 0.7, [0, 7], [0, 21], [-3, 37], [-1, 54 - bob]);
    ellipse(ctx, 0, 54 - bob, 5, 2.4, '#323735');
    ellipse(ctx, 0, 0, 7, 10, '#a2814e');
    line(ctx, '#e2bf80', 1.6, [-6, -1], [6, -1]);
    line(ctx, '#3a3a33', 3, [-5, 6], [5, 6]);
    circle(ctx, 0, -9, 3.2, '#ffce7a', '#634e31');
    ctx.restore();
  }

  choirHeart(ctx, r, t) {
    const breath = 0.9 + 0.1 * Math.sin(t * 1.7);
    glow(ctx, 0, -r * 1.3, r * 4.4 * breath, '#fff0b16b', '#e0b46924', '#bc8ce000');
    const facet = ctx.createLinearGradient(-14, -r * 3.85, 16, 9);
    facet.addColorStop(0, '#f6eac6');
    facet.addColorStop(0.36, '#d0b48d');
    facet.addColorStop(0.72, '#7c6d95');
    facet.addColorStop(1, '#37304e');
    shape(ctx, '#3b3648', [-26, 3], [-16, -6], [12, -9], [25, 4], [18, 13], [-19, 15]);
    for (let i = -2; i <= 2; i++) {
      const x = i * r * 0.45, foot = 6 - Math.abs(i) * 1.8;
      const tip = -r * (3.9 - Math.abs(i) * 0.99 + 0.13 * Math.sin(i));
      const lean = x * 0.53 + 2.5;
      shape(ctx, '#594d7b', [x - 6, foot], [x - 6 + lean, tip + 11], [x + lean, tip], [x + 7 + lean, tip + 13], [x + 7, foot - 2]);
      shape(ctx, facet, [x - 6, foot], [x - 6 + lean, tip + 11], [x + lean, tip], [x + 1, foot + 3]);
      line(ctx, '#fae5bd', 0.85, [x + 1, foot + 3], [x + lean, tip], [x + 7 + lean, tip + 13]);
      for (let j = 1; j < 5; j++) {
        const h = fract(t * 0.12 + j / 4 + i * 0.14);
        const u = x + h * lean, y = mix(foot - 3, tip + 15, h);
        line(ctx, 'rgba(255,223,154,' + breath * Math.sin(Math.PI * h) * 0.75 + ')', 0.8, [u - 4, y + 2], [u, y - 1], [u + 4, y]);
      }
    }
    for (let i = 0; i < 3; i++) {
      const a = t * 0.32 + i * 1.1;
      ctx.beginPath();
      ctx.ellipse(0, -r, r * (1.12 + i * 0.39), r * (0.23 + i * 0.11), Math.sin(a) * 0.45, a, a + TAU * 0.92);
      ctx.strokeStyle = i % 2 ? '#c3a4f99c' : '#f4dba3a3';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    for (let i = 0; i < 16; i++) {
      const p = fract(t * 0.19 + grain(i, 9));
      ctx.globalAlpha = Math.sin(Math.PI * p) * breath;
      circle(ctx, (grain(i, 5) - 0.5) * r * 2.8 + 3 * Math.sin(t + i), -r * p * 4.2, 0.6 + grain(i, 3), '#ffe7aa');
    }
    ctx.globalAlpha = 1;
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
    if (n.dropped) {
      const metal = ctx.createLinearGradient(-r, 0, r, 0);
      metal.addColorStop(0, '#253436'); metal.addColorStop(0.38, '#84918b'); metal.addColorStop(1, '#263237');
      ctx.fillStyle = metal;
      ctx.fillRect(-r * 0.78, -r * 0.72, r * 1.56, r * 1.44);
      for (const h of [-0.72, 0.55]) {
        ctx.fillStyle = '#b89a60';
        ctx.fillRect(-r * 0.85, r * h, r * 1.7, r * 0.2);
        line(ctx, '#f4d499', 0.75, [-r * 0.85, r * h], [r * 0.85, r * h]);
      }
      circle(ctx, 0, -r * 0.8, 2.1, '#6e4623');
      ctx.globalAlpha = locatorPulse(t);
      glow(ctx, 0, -r * 0.8, 16, '#ffc063bb', '#ff984230', '#ff984200');
      circle(ctx, 0, -r * 0.8, 1.6, '#ffe5a4');
      ctx.globalAlpha = 1;
    } else if (n.kind === 'choir_heart') {
      this.choirHeart(ctx, r, t);
    } else if (n.kind === 'relic') {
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
    if (c.type === 'SIPHONOPHORE') {
      const tint = veilColor(c.agitated), beat = t * (1.15 + c.agitated) + c.phase * 0.3;
      for (const strand of c.tendrils) {
        const x = strand.offset, y = -19 + 0.012 * x * x;
        const wave = Math.sin(beat + strand.phase), tip = x + 9 * wave;
        const ribbon = ctx.createLinearGradient(0, y, 0, y + strand.length);
        ribbon.addColorStop(0, 'rgba(' + tint + ',0.64)');
        ribbon.addColorStop(0.45, 'rgba(' + tint + ',0.22)');
        ribbon.addColorStop(1, 'rgba(' + tint + ',0.03)');
        ctx.beginPath();
        ctx.moveTo(x - 3, y);
        ctx.bezierCurveTo(x + 13 * wave, y + 19, tip - 14, y + 33, tip, y + strand.length);
        ctx.bezierCurveTo(tip - 5, y + 28, x + 18 * wave, y + 14, x + 3, y);
        ctx.closePath();
        ctx.fillStyle = ribbon; ctx.fill();
        ctx.lineWidth = 0.65; ctx.strokeStyle = 'rgba(' + tint + ',0.52)'; ctx.stroke();
        ellipse(ctx, x, y, 4.8, 3 + 0.7 * wave, 'rgba(' + tint + ',0.8)', 0.02 * x);
        circle(ctx, x - 1, y - 1, 1.1, '#d7fff0');
      }
    } else if (c.type === 'JELLY') {
      for (const m of c.members) {
        const x = m.dx * 1.7 + Math.sin(t * 1.3 + m.phase) * 7;
        const y = m.dy * 1.6 + Math.cos(t * 1.5 + m.phase) * 6;
        const r = 3 + m.radius * 1.5 + Math.sin(t * 3.25 + m.phase);
        glow(ctx, x, y, r * 3, '#54f8df8a', '#728efa35', '#65bcff00');
        const alarm = c.panicTimer > 0 && Math.sin(t * 13 + m.phase) > -0.3;
        if (alarm) glow(ctx, x, y, r * 3.8, '#b5fff2cc', '#4df2d84a', '#54eade00');
        const bell = ctx.createLinearGradient(x, y - r, x, y + r);
        bell.addColorStop(0, '#c4fff2d9');
        bell.addColorStop(0.58, alarm ? '#88ffe2ea' : '#67c6ffa0');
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
      if (c.tremor > 0) {
        const breath = Math.sin(t * 4.8 + c.phase) * c.tremor * 0.085;
        ctx.scale(1 - breath * 0.6, 1 + breath);
        const p = fract(t * 0.62 + c.phase);
        ctx.globalAlpha = Math.sin(p * Math.PI) * c.tremor;
        circle(ctx, 4 + Math.sin(t * 1.3) * 2, -12 - p * 12, 1.4, '#bde8ba');
        ctx.globalAlpha = 1;
      }
      crystal(ctx, 13, '#68d7ff', t + c.phase);
      if (c.mimicDetected) {
        ctx.globalAlpha = 0.34 + Math.sin(t * 11) * 0.24;
        circle(ctx, 0, 0, 23 + Math.sin(t * 6) * 4, null, '#eab3ff', 1.3);
        ctx.globalAlpha = 1;
      }
    } else {
      ctx.rotate(c.heading);
      const mimic = c.type === 'MIMIC';
      const fleeing = c.type === 'STALKER' && c.state === 'flee';
      const wag = Math.sin(t * (c.state === 'lunge' || fleeing ? 14 : 7) + c.phase) * 6;
      if (fleeing) for (let i = 0; i < 12; i++) {
        const p = fract(t * 1.6 + i / 12);
        ctx.globalAlpha = (1 - p) * 0.65;
        circle(ctx, -26 - 43 * p, wag * (1 - p) + (grain(i, c.phase) - 0.5) * 24 * p, 0.7 + p * 1.6, null, '#b4cbc7', 0.7);
      }
      ctx.globalAlpha = 1;
      shape(ctx, '#263842', [-8, -3], [-23, wag - 2], [-38, wag - 13], [-33, wag + 1], [-41, wag + 8], [-22, wag + 4], [-8, 4]);
      shape(ctx, '#51616a', [-8, 2], fleeing ? [-22, 8] : [-12, 18], [7, 8], [12, 3]);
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
        shape(ctx, '#414d51', [x, -5 - i], fleeing ? [x - 10, -9 - i] : [x - 5, -15 - i * 2], [x + 6, -7 - i]);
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

  reel(ctx, { sub, reelingLoot = [], time }) {
    const roll = sub.tilt || 0;
    const hatch = [sub.x - 24 * Math.sin(roll), sub.y + 24 * Math.cos(roll)];
    for (const item of reelingLoot) {
      const point = [item.x, item.y];
      line(ctx, '#a17855', 2.4, hatch, point);
      arcWire(ctx, ...hatch, ...point, Math.floor(time * 36), 3);
      ctx.strokeStyle = '#ffe2aa';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.save();
      ctx.translate(...point);
      ctx.rotate(item.age * 4);
      if (item.kind === 'relic') {
        circle(ctx, 0, 0, item.radius * 0.6, '#97754d', '#ffdaa1', 1.3);
        bolt(ctx, 0, 0, 2);
      } else crystal(ctx, item.radius * 0.64, item.color, time);
      ctx.restore();
    }
  }

  vessel(ctx, sub, t, cutVault, fleet = null) {
    const { x, y, aimAngle: a, throttle, silentRunning, lightActive, cutterTarget } = sub;
    ctx.save();
    ctx.translate(x, y);
    ctx.save();
    ctx.rotate(sub.tilt || 0);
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
    for (const side of [-1, 1]) {
      const nozzle = side * 10;
      line(ctx, '#a08458', 2.4, [nozzle - 2, 24], [nozzle + 2, 24]);
      if (sub.ballastBoostTimer > 0) {
        const power = Math.min(1, sub.ballastBoostTimer * 3);
        for (let i = 0; i < 22; i++) {
          const p = fract(t * 3.5 + i / 22);
          const bx = nozzle + side * 12 * p + (grain(i, side) - 0.5) * p * 16;
          const by = 24 + p * power * 51;
          ctx.globalAlpha = (1 - p) * power;
          line(ctx, '#d8fff7', 1.6, [bx, by], [bx + side * p, by + 5]);
          circle(ctx, bx, by + 3, 0.8 + p * 2.4, '#b7e9e844', '#c5f4ff', 0.6);
        }
        ctx.globalAlpha = 1;
      }
    }
    const hull = ctx.createRadialGradient(-8, -10, 2, 1, 4, 25);
    hull.addColorStop(0, '#e5bd68');
    hull.addColorStop(0.41, '#a27b3e');
    hull.addColorStop(0.78, '#695335');
    hull.addColorStop(1, '#2b2924');
    circle(ctx, 0, 0, 22, hull, '#251e17', 2.7);
    circle(ctx, 0, 0, 20.3, null, fleet?.accent || '#dfb065', fleet?.accent ? 1.7 : 0.8);
    line(ctx, '#443726', 0.85, [-19, 5], [-13, 11], [12, 11], [20, 5]);
    for (let i = 0; i < 14; i++) {
      const angle = i * TAU / 14;
      bolt(ctx, Math.cos(angle) * 18.4, Math.sin(angle) * 18.4, 1.1);
      if (sub.empCooldown > 7.4 && grain(i, Math.floor(t * 21)) > 0.61) {
        arcWire(ctx, Math.cos(angle) * 18.4, Math.sin(angle) * 18.4,
          Math.cos(angle + TAU / 14) * 18.4, Math.sin(angle + TAU / 14) * 18.4, i + Math.floor(t * 30), 3);
        ctx.strokeStyle = '#c8edff';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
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
    for (let i = 0; i < sub.hullScars; i++) {
      ctx.save();
      ctx.rotate(1.3 + i * TAU / 6);
      shape(ctx, '#b18b53', [12, -3.5], [18.5, -4.5], [19.8, 2.7], [13, 4.3]);
      line(ctx, '#e5bf79', 0.85, [12, -3.5], [13, 4.3], [19.8, 2.7]);
      bolt(ctx, 15, -1.9, 0.9);
      bolt(ctx, 17.3, 1.5, 0.9);
      ctx.restore();
    }
    ctx.restore(); // The independent turret tracks the world-space bearing.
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
      const seam = cutVault ? TAU * cutVault.cutProgress - Math.PI / 2 : 0;
      const tx = cutterTarget.x - x + (cutVault ? 18 * Math.cos(seam) : 0);
      const ty = cutterTarget.y - y + (cutVault ? 18 * Math.sin(seam) : 0);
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
      glow(ctx, sx, sy, 9, '#fff5d7ee', '#ffbd7159');
      circle(ctx, tx, ty, 2.6, '#fffbe9');
    }
    ctx.rotate(sub.tilt || 0);
    for (const b of sub.breaches) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      line(ctx, '#291b1b', 3.5, [-1, -5], [-3, -1], [1, 0], [-2, 4]);
      circle(ctx, 0, 0, 1.35, '#ffa464');
      if (sub.pumpActive && b === sub.breaches[0]) {
        glow(ctx, 0, 0, 9, '#fff2cddd', '#ffa34d3c');
        for (let i = 0; i < 5; i++) {
          const p = fract(t * 3.6 + i / 5);
          line(ctx, '#ffdc9c', 1, [p * 8, p * (i - 2) * 3], [p * 11, p * (i - 2) * 4]);
        }
      }
      for (let i = 0; i < 6; i++) {
        const p = fract(t * 5 + i / 6);
        ctx.globalAlpha = (1 - p) * (1 - b.weld);
        line(ctx, '#c4fffc', 0.8, [p * 21, p * Math.sin(i * 7) * 7], [p * 27 + 2, p * Math.sin(i * 7) * 9]);
      }
      ctx.restore();
    }
    if (fleet?.callsign || fleet?.downed) {
      ctx.save();
      ctx.rotate(-(sub.tilt || 0));
      if (fleet.downed) {
        const sosOn = Math.sin(t * 9) > -0.2;
        if (sosOn) glow(ctx, 0, 0, 42, '#ff495c78', '#ff7b3d28', '#ff384c00');
        circle(ctx, 0, 0, 28, null, sosOn ? '#ff6370' : '#852e3a', 1.6);
        if (fleet.rescueProgress > 0) {
          ctx.beginPath();
          ctx.arc(0, 0, 32, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(fleet.rescueProgress, 0, 1));
          ctx.strokeStyle = '#ffdf86';
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }
      const tag = fleet.downed
        ? (fleet.callsign || 'SOS') + ' · SOS ' + Math.ceil(fleet.downedTimer || 0) + 's'
        : fleet.callsign;
      ctx.font = 'bold 9px Consolas, monospace';
      const tw = ctx.measureText(tag).width + 10;
      ctx.fillStyle = fleet.downed ? 'rgba(42, 10, 16, 0.9)' : 'rgba(9, 20, 24, 0.84)';
      ctx.fillRect(-tw / 2, -41, tw, 13);
      ctx.strokeStyle = fleet.downed ? '#ff6370aa' : (fleet.accent || '#dfb065') + 'aa';
      ctx.lineWidth = 1;
      ctx.strokeRect(-tw / 2 + 0.5, -40.5, tw - 1, 12);
      ctx.fillStyle = fleet.downed ? '#ffb3ba' : (fleet.accent || '#f4d58d');
      ctx.textAlign = 'center';
      ctx.fillText(tag, 0, -31.5);
      ctx.textAlign = 'left';
      ctx.restore();
    }
    ctx.restore();
  }

  rescueBeams(ctx, peers, t) {
    if (!peers?.length) return;
    const byId = new Map(peers.map(p => [p.id, p]));
    for (const p of peers) {
      if (!p.rescuingTargetId) continue;
      const target = byId.get(p.rescuingTargetId);
      if (!target) continue;
      ctx.save();
      arcWire(ctx, p.x, p.y, target.x, target.y, Math.floor(t * 42), 5);
      ctx.strokeStyle = '#ffbe5566';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = '#fff0b8';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      glow(ctx, target.x, target.y, 24, '#ffe9a8cc', '#ff9d3b44', '#ff852800');
      ctx.restore();
    }
  }

  fleetPings(ctx, pings, t) {
    const palette = {
      gather: ['#63ead4', '集结'],
      danger: ['#ff4e62', '危险'],
      salvage: ['#ffd77a', '发现'],
      return: ['#ffb35c', '返航'],
    };
    ctx.save();
    for (const p of pings) {
      if (!this.visible(p, 95)) continue;
      const [color, zh] = palette[p.kind] ?? palette.gather;
      const fade = clamp(1 - p.age / p.maxAge, 0, 1);
      const pulse = fract(p.age * 1.15);
      ctx.globalAlpha = fade;
      circle(ctx, p.x, p.y, 12 + pulse * 48, null, color + '88', 1.5);
      circle(ctx, p.x, p.y, 11, 'rgba(7, 19, 24, 0.72)', color, 1.8);
      if (p.kind === 'danger') {
        line(ctx, color, 1.8, [p.x, p.y - 7], [p.x + 6.5, p.y + 5], [p.x - 6.5, p.y + 5], [p.x, p.y - 7]);
      } else {
        line(ctx, color, 1.5, [p.x, p.y - 6], [p.x + 6, p.y], [p.x, p.y + 6], [p.x - 6, p.y], [p.x, p.y - 6]);
      }
      const label = (p.callsign || 'B-09') + ' · ' + zh;
      ctx.font = 'bold 9px Consolas, monospace';
      const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = 'rgba(7, 19, 24, 0.88)';
      ctx.fillRect(p.x - w / 2, p.y - 29, w, 13);
      ctx.strokeStyle = color + 'aa';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x - w / 2 + 0.5, p.y - 28.5, w - 1, 12);
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.fillText(label, p.x, p.y - 19.5);
      ctx.textAlign = 'left';
    }
    ctx.restore();
  }

  particles(ctx, particles, light = null) {
    for (const p of particles) {
      if (!this.visible(p, 9)) continue;
      const a = p.life / p.maxLife;
      const xenon = light ? light.lightState.brightness *
        Math.max(0, 1 - Math.hypot(p.x - light.sub.x, p.y - light.sub.y) / light.lightState.range) ** 0.65 : 0;
      if (light && !xenon) continue;
      if (p.kind === 'silt') {
        ctx.globalAlpha = a * (xenon || 0.38);
        ellipse(ctx, p.x, p.y, 1.5 + a, 0.85 + a, xenon ? '#d4c5a3' : '#a6a296', p.vx * 0.08);
      } else if (p.kind === 'marineSnow') {
        ctx.globalAlpha = a * (xenon || 0.48);
        circle(ctx, p.x, p.y, 0.65 + grain(p.vx, p.maxLife) * 0.57, xenon ? '#ffe3a4' : '#91abae');
      } else if (p.kind === 'bubbles') {
        ctx.globalAlpha = a * (xenon || 0.43);
        const r = 1.45 + (1 - a) * 2.5;
        circle(ctx, p.x, p.y, r, xenon ? '#e8bd6518' : '#7aa5b01f', xenon ? '#f7d9a0' : '#93b9c3', 0.68);
        if (xenon) circle(ctx, p.x - 0.38 * r, p.y - 0.52 * r, 0.6, '#fff0c4');
      } else if (xenon) {
        continue;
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
    if (lightState.active && lightPolygon.length > 1) {
      const falloff = dark.createRadialGradient(sub.x, sub.y, 9, sub.x, sub.y, lightState.range);
      falloff.addColorStop(0, 'rgba(0,0,0,' + (0.77 + lightState.brightness * 0.22) + ')');
      falloff.addColorStop(0.42, 'rgba(0,0,0,' + lightState.brightness * 0.92 + ')');
      falloff.addColorStop(0.79, 'rgba(0,0,0,' + lightState.brightness * 0.36 + ')');
      falloff.addColorStop(1, 'rgba(0,0,0,0)');
      this.beamPath(dark, snapshot);
      dark.fillStyle = falloff;
      dark.fill();
    }
    const peerLights = (snapshot.peers ?? []).filter(p => p.id !== snapshot.myPilotId && p.status === 'ACTIVE' && p.lightState?.active && p.lightPolygon?.length > 1);
    for (const peer of peerLights) {
      const falloff = dark.createRadialGradient(peer.x, peer.y, 9, peer.x, peer.y, peer.lightState.range);
      falloff.addColorStop(0, 'rgba(0,0,0,' + (0.74 + peer.lightState.brightness * 0.2) + ')');
      falloff.addColorStop(0.45, 'rgba(0,0,0,' + peer.lightState.brightness * 0.85 + ')');
      falloff.addColorStop(1, 'rgba(0,0,0,0)');
      dark.beginPath();
      dark.moveTo(peer.x, peer.y);
      for (const pt of peer.lightPolygon) dark.lineTo(pt.x, pt.y);
      dark.closePath();
      dark.fillStyle = falloff;
      dark.fill();
    }
    const lamps = [{ x: sub.x, y: sub.y, r: 66, inner: 0.96, outer: 0.68, color: '255,166,75' }];
    for (const peer of snapshot.peers ?? []) {
      if (peer.id === snapshot.myPilotId || peer.status === 'EXTRACTED' || peer.status === 'DESTROYED') continue;
      if (!this.visible(peer, 110)) continue;
      if (peer.status === 'DOWNED') {
        const pulse = Math.sin(time * 9) > -0.2 ? 0.92 : 0.35;
        lamps.push({ x: peer.x, y: peer.y, r: 64, inner: pulse, outer: pulse * 0.45, color: '255,73,92' });
      } else {
        lamps.push({ x: peer.x, y: peer.y, r: 62, inner: 0.9, outer: 0.56, color: '140,224,205' });
      }
    }
    if (this.visible(DOCK_ZONE, 170)) {
      for (const off of [-68, 68]) lamps.push({ x: DOCK_ZONE.x + off, y: DOCK_ZONE.y + 10, r: 104, inner: 0.68, outer: 0.32, color: '255,165,69' });
    }
    for (const site of snapshot.landmarks) if (this.visible(site, site.radius)) {
      const amber = site.kind === 'geothermal_rig';
      lamps.push({ x: site.x, y: site.y, r: site.radius * 1.6, inner: amber ? 0.75 : 0.55, outer: 0.37,
        color: amber ? '236,138,63' : site.kind === 'choir_amphitheater' ? '166,130,221' : '111,159,166' });
    }
    for (const v of vents) if (this.visible(v, 142)) lamps.push({ x: v.x, y: v.y - 14, r: 112, inner: 0.97, outer: 0.53, color: '255,102,38' });
    for (const n of nodes) if (!n.harvested && n.kind === 'relic' && this.visible(n, 65)) {
      lamps.push({ x: n.x, y: n.y, r: 53, inner: 0.92, outer: 0.57 + Math.sin(time * 3) * 0.13, color: '255,191,71' });
    }
    for (const n of nodes) if (!n.harvested && n.kind === 'choir_heart' && this.visible(n, 110)) {
      lamps.push({ x: n.x, y: n.y - 19, r: 105, inner: 0.98, outer: 0.61 + 0.09 * Math.sin(time * 1.7), color: '225,196,138' });
    }
    for (const b of snapshot.beacons ?? []) if (this.visible(b, 92)) {
      lamps.push({ x: b.x, y: b.y - 8, r: 40 + 34 * (1 - fract(b.age / 3.2)), inner: 0.94, outer: 0.36, color: '252,197,107' });
    }
    for (const v of snapshot.vaults ?? []) if (!v.opened && this.visible(v, 50)) {
      const cutting = v.cutProgress > 0;
      lamps.push({ x: v.x + (cutting ? 0 : 13), y: v.y - (cutting ? 0 : 19), r: cutting ? 40 : 14,
        inner: cutting ? 0.95 : 0.47 + 0.32 * Math.sin(time * 2.1 + v.x), outer: 0.24, color: '245,157,82' });
    }
    for (const item of snapshot.reelingLoot ?? []) lamps.push({ x: item.x, y: item.y, r: 35, inner: 0.93, outer: 0.5, color: '236,206,147' });
    if (sub.cutterActive && sub.cutterTarget) lamps.push({ ...sub.cutterTarget, r: 54, inner: 1, outer: 0.71, color: '255,162,85' });
    for (const d of decoys) if (this.visible(d, 115)) lamps.push({ x: d.x, y: d.y, r: 101, inner: 0.99, outer: 0.62, color: '255,137,44' });
    for (const c of creatures) {
      if (c.type === 'JELLY' && this.visible(c, 70)) lamps.push({ x: c.x, y: c.y, r: 43, inner: 0.78, outer: 0.47, color: '85,209,245' });
      if (c.type === 'SIPHONOPHORE' && this.visible(c, 95)) lamps.push({ x: c.x, y: c.y + 7, r: 88, inner: 0.86, outer: 0.43, color: veilColor(c.agitated) });
    }
    for (const n of nodes) if (n.dropped && !n.harvested && this.visible(n, 30)) {
      lamps.push({ x: n.x, y: n.y - n.radius * 0.8, r: 24, inner: 0.3 + 0.65 * locatorPulse(time), outer: 0.16, color: '255,177,73' });
    }
    for (const l of lamps) glow(dark, l.x, l.y, l.r, 'rgba(0,0,0,' + l.inner + ')', 'rgba(0,0,0,' + l.outer + ')', 'rgba(0,0,0,0)');
    dark.globalCompositeOperation = 'source-over';
    this.screen(ctx);
    ctx.drawImage(mask, 0, 0, width, height);
    this.world(ctx, camera);
    ctx.globalCompositeOperation = 'lighter';
    if (lightState.active && lightPolygon.length > 1) {
      ctx.save();
      this.beamPath(ctx, snapshot);
      ctx.clip();
      const beam = ctx.createRadialGradient(sub.x, sub.y, 8, sub.x, sub.y, lightState.range);
      beam.addColorStop(0, 'rgba(255,223,141,' + lightState.brightness * 0.28 + ')');
      beam.addColorStop(0.39, 'rgba(219,204,148,' + lightState.brightness * 0.12 + ')');
      beam.addColorStop(1, 'rgba(255,205,108,0)');
      ctx.fillStyle = beam;
      ctx.fill();
      const { aimAngle, halfAngle, range } = lightState;
      const thermal = this.plumes.filter(v => Math.hypot(v.x - sub.x, v.y - sub.y) <= range + v.plumeHeight + v.width);
      for (let i = 0; i < 8; i++) {
        const a = aimAngle + halfAngle * ((i + 0.5) / 4 - 1 + Math.sin(time * 0.53 + i) * 0.042);
        const spread = 0.012 + 0.015 * grain(i, 3);
        ctx.globalAlpha = 0.2 + 0.11 * Math.sin(time * 0.8 + i);
        if (thermal.length) {
          ctx.beginPath();
          ctx.moveTo(sub.x, sub.y);
          const steps = Math.ceil(range / 22);
          for (const side of [-1, 1]) for (let j = 0; j < steps; j++) {
            const distance = range * (side < 0 ? j + 1 : steps - j) / steps;
            const x = sub.x + distance * Math.cos(a + side * spread), y = sub.y + distance * Math.sin(a + side * spread);
            ctx.lineTo(x + this.shimmer(thermal, x, y, time), y);
          }
          ctx.closePath();
          ctx.fillStyle = beam;
          ctx.fill();
        } else shape(ctx, beam, [sub.x, sub.y], [sub.x + range * Math.cos(a - spread), sub.y + range * Math.sin(a - spread)],
          [sub.x + range * Math.cos(a + spread), sub.y + range * Math.sin(a + spread)]);
      }
      this.specular(ctx, sub, lightState, time);
      this.particles(ctx, snapshot.particles, snapshot);
      for (const c of snapshot.currents ?? []) {
        if (Math.hypot(c.x - sub.x, c.y - sub.y) < range + Math.hypot(c.width, c.height) / 2) this.current(ctx, c, sub, time, lightState);
      }
      ctx.restore();
    }
    for (const peer of peerLights) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(peer.x, peer.y);
      for (const pt of peer.lightPolygon) ctx.lineTo(pt.x, pt.y);
      ctx.closePath();
      ctx.clip();
      const beam = ctx.createRadialGradient(peer.x, peer.y, 8, peer.x, peer.y, peer.lightState.range);
      beam.addColorStop(0, 'rgba(210,248,232,' + peer.lightState.brightness * 0.24 + ')');
      beam.addColorStop(0.44, 'rgba(182,226,216,' + peer.lightState.brightness * 0.1 + ')');
      beam.addColorStop(1, 'rgba(160,218,205,0)');
      ctx.fillStyle = beam;
      ctx.fill();
      ctx.restore();
    }
    for (const l of lamps) glow(ctx, l.x, l.y, l.r * 0.78, 'rgba(' + l.color + ',0.15)', 'rgba(' + l.color + ',0.04)', 'rgba(' + l.color + ',0)');
    ctx.globalCompositeOperation = 'source-over';
  }

  specular(ctx, sub, light, t) {
    const dx = Math.cos(light.aimAngle), dy = Math.sin(light.aimAngle);
    const cos = Math.cos(light.halfAngle), sin = Math.sin(light.halfAngle);
    for (const { x1, y1, x2, y2, nx, ny } of this.rockCache.edges) {
      if (y1 === 0 && y2 === 0) continue;
      const x = (x1 + x2) / 2 - sub.x, y = (y1 + y2) / 2 - sub.y;
      const d = Math.hypot(x, y), half = Math.hypot(x2 - x1, y2 - y1) / 2;
      // Broad phase includes partly lit edges. The ray fan clips the stroke to its visible portion.
      if (d - half >= light.range || Math.abs(dx * y - dy * x) * cos - (dx * x + dy * y) * sin > half) continue;
      const incidence = -(nx * x + ny * y) / Math.max(1, d);
      if (incidence <= 0) continue;
      const shimmer = 0.74 + 0.22 * Math.sin(t * 1.6 + x1 * 0.06 + y1 * 0.03);
      ctx.globalAlpha = clamp(1 - (d - half) / light.range, 0, 1) * incidence * light.brightness * shimmer;
      line(ctx, '#f5d69e', 1.8, [x1, y1], [x2, y2]);
      // A travelling caustic gathers on the water-facing edge of each wet facet.
      const focus = 0.5 + 0.32 * Math.sin(t * 0.92 + x1 * 0.021 + y1 * 0.019);
      line(ctx, '#fff6cf', 0.85, [mix(x1, x2, focus - 0.12) + nx * 0.5, mix(y1, y2, focus - 0.12) + ny * 0.5],
        [mix(x1, x2, focus + 0.12) + nx * 0.5, mix(y1, y2, focus + 0.12) + ny * 0.5]);
    }
    ctx.globalAlpha = 1;
  }

  discharges(ctx, { creatures, beacons = [], empWaves = [], leviathanWaves = [], time }) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const tick = Math.floor(time * 28);
    for (const b of beacons) if (this.visible(b, 92)) {
      const p = fract(b.age / 3.2);
      ctx.globalAlpha = (1 - p) ** 2;
      circle(ctx, b.x, b.y - 9 + 2.3 * Math.sin(b.age * 1.9), 5 + p * 82, null, '#efc07582', 0.9);
    }
    for (const w of empWaves) {
      const r = w.radius;
      if (!r || !this.visible(w, r + 10)) continue;
      ctx.globalAlpha = 1 - clamp(w.age / w.maxAge, 0, 1);
      const halo = ctx.createRadialGradient(w.x, w.y, r * 0.79, w.x, w.y, r + 5);
      halo.addColorStop(0, '#887be300');
      halo.addColorStop(0.75, '#817bdc3f');
      halo.addColorStop(1, '#adeefa00');
      circle(ctx, w.x, w.y, r + 5, halo);
      circle(ctx, w.x, w.y, r * 0.91, null, '#a696eea6', 1.35);
      for (let j = 0; j < 36; j++) {
        const a = TAU * j / 36, b = TAU * (j + 1) / 36;
        arcWire(ctx, w.x + r * Math.cos(a), w.y + r * Math.sin(a), w.x + r * Math.cos(b), w.y + r * Math.sin(b),
          tick + j, Math.min(r * 0.08, 5));
        ctx.strokeStyle = '#a8efff';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    for (const c of creatures) if (c.stunTimer > 0 && this.visible(c, 70)) {
      ctx.globalAlpha = Math.min(1, c.stunTimer * 3);
      for (let j = 0; j < 3; j++) {
        const a = grain(tick + j, c.phase) * TAU;
        const x = c.x + c.radius * Math.cos(a), y = c.y + c.radius * Math.sin(a);
        arcWire(ctx, x, y, c.x + c.radius * Math.cos(a + 1.7), c.y + c.radius * Math.sin(a + 1.7), tick + j, 7);
        ctx.strokeStyle = '#80c6ff';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        circle(ctx, x, y, 1.4, '#daefff');
      }
    }
    for (const w of leviathanWaves) if (this.visible(w, w.radius + 12)) {
      ctx.globalAlpha = w.alpha;
      circle(ctx, w.x, w.y, w.radius, null, '#8e3a622e', 9);
      circle(ctx, w.x, w.y, w.radius, null, '#d86a8099', 1.4);
      circle(ctx, w.x, w.y, Math.max(0, w.radius - 7), null, '#9c76b86e', 0.85);
    }
    ctx.restore();
  }

  shimmer(plumes, x, y, t) {
    let offset = 0;
    for (const vent of plumes) offset += ventStrengthAt(vent, x, y) * 3.8 * Math.sin(y * 0.12 + t * 5 + vent.x);
    return offset;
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
      if (Math.max(s.x1, s.x2) < b.left || Math.min(s.x1, s.x2) > b.right || s.y2 < b.top || s.y1 > b.bottom) continue;
      const path = bands[Math.round(clamp(s.alpha, 0, 1) * 8)];
      const x = (s.x1 + s.x2) / 2, y = (s.y1 + s.y2) / 2;
      path.moveTo(s.x1 + this.shimmer(this.plumes, s.x1, s.y1, time), s.y1);
      if (this.plumes.length) path.lineTo(x + this.shimmer(this.plumes, x, y, time), y);
      path.lineTo(s.x2 + this.shimmer(this.plumes, s.x2, s.y2, time), s.y2);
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
      const color = mimic ? '#ff9cce' : e.isHostile ? '#ff384c' : echoColors[e.kind] ?? '#3cf2d8';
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
      } else if (e.kind === 'vault') {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.strokeRect(-r, -r, 2 * r, 2 * r);
        for (const x of [-1, 1]) for (const y of [-1, 1]) circle(ctx, x * r * 0.7, y * r * 0.7, 0.9, color);
        circle(ctx, 0, 0, 3, null, color);
      } else if (e.kind === 'choir_heart') {
        for (let i = 0; i < 8; i++) {
          const a = i * TAU / 8, length = r * (i % 2 ? 0.72 : 1.4);
          line(ctx, color, 1.4, [0, 0], [length * Math.cos(a), length * Math.sin(a)]);
        }
        circle(ctx, 0, 0, r * 0.52, null, color);
      } else if (e.kind === 'beacon') {
        line(ctx, color, 1.2, [0, -r], [r, 0], [0, r], [-r, 0], [0, -r]);
        circle(ctx, 0, 0, 2, color);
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

  targetLock(ctx, target, time) {
    const r = target.radius + 8, warning = target.blockedFull;
    ctx.save();
    ctx.translate(target.x, target.y);
    ctx.rotate(time * 0.24);
    for (let i = 0; i < 4; i++) {
      line(ctx, '#18292bd9', 3.1, [r - 6, -r], [r, -r], [r, -r + 6]);
      line(ctx, warning ? '#ff9649' : i % 2 ? '#dfbc78' : '#88f5e3', 1.4, [r - 6, -r], [r, -r], [r, -r + 6]);
      ctx.rotate(Math.PI / 2);
    }
    if (warning) {
      circle(ctx, 0, 0, r + 2, null, '#ff964967');
      line(ctx, '#ff9649aa', 1, [-3, -3], [3, 3]);
      line(ctx, '#ff9649aa', 1, [-3, 3], [3, -3]);
    }
    ctx.restore();
  }

  glass(ctx, { sub, stats, bearings, time, myPeer }, canDock) {
    const { width: w, height: h } = this, x = w / 2, y = h / 2;
    const rx = x * 0.981, ry = y * 0.953;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.clip();
    const vignette = ctx.createRadialGradient(x, y, h * 0.21, x, y, Math.hypot(x, y) * 1.05);
    vignette.addColorStop(0, '#03141a00');
    vignette.addColorStop(0.65, '#01070d21');
    vignette.addColorStop(1, '#020709e8');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    if (sub.seismicIntensity > 0) {
      const dust = ctx.createLinearGradient(0, 0, w * 0.2, h);
      dust.addColorStop(0, '#96938200');
      dust.addColorStop(1, 'rgba(173,158,128,' + 0.14 * sub.seismicIntensity + ')');
      ctx.fillStyle = dust;
      ctx.fillRect(0, 0, w, h);
    }
    if (sub.silentRunning) {
      ctx.fillStyle = '#0b724234';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const edgeTint = (color, amount, inner) => {
      const haze = ctx.createRadialGradient(0, 0, inner, 0, 0, 1);
      haze.addColorStop(0, 'rgba(' + color + ',0)');
      haze.addColorStop(0.74, 'rgba(' + color + ',' + amount * 0.28 + ')');
      haze.addColorStop(1, 'rgba(' + color + ',' + amount + ')');
      ctx.fillStyle = haze;
      ctx.fillRect(-1, -1, 2, 2);
    };
    if (sub.depthMeters > 550) {
      const cold = clamp((sub.depthMeters - 550) / 850, 0, 1);
      edgeTint('159,190,193', cold * 0.42, 0.69);
      for (let i = 0; i < 65; i++) {
        const a = grain(i, 31) * TAU, d = 0.92 + grain(i, 32) * 0.08;
        ellipse(ctx, d * Math.cos(a), d * Math.sin(a), 0.0018, 0.004 + grain(i, 33) * 0.006,
          'rgba(198,221,219,' + cold * 0.25 + ')');
      }
    }
    if (sub.inVent || sub.heat > 82) edgeTint('214,125,48', 0.21 + 0.045 * Math.sin(time * 2.8), 0.66);
    if (sub.cabinPower < 0.95) {
      const sag = (1 - sub.cabinPower) * (0.72 + 0.2 * Math.sin(time * 19) + 0.08 * Math.sin(time * 37));
      edgeTint('0,2,5', sag * 0.9, 0.12);
      glow(ctx, -0.73, -0.65, 0.58, 'rgba(184,49,29,' + sag * 0.28 + ')', 'rgba(145,39,25,' + sag * 0.12 + ')');
    }
    if (myPeer?.status === 'DOWNED') {
      edgeTint('195,30,48', 0.34 + 0.18 * Math.abs(Math.sin(time * 5)), 0.35);
    }
    ctx.restore();
    ctx.beginPath();
    ctx.ellipse(x, y, rx * 0.975, ry * 0.962, 0, 3.48, 4.39);
    ctx.strokeStyle = '#d9e8d929';
    ctx.lineWidth = 1.65;
    ctx.stroke();
    const nearest = {};
    for (const b of bearings) if ((b.kind === 'beacon' || b.kind === 'choir') &&
      (!nearest[b.kind] || b.distance < nearest[b.kind].distance)) nearest[b.kind] = b;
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
      if (b === nearest[b.kind]) {
        ctx.save();
        ctx.translate(x + x * 0.953 * Math.cos(angle), y + y * 0.91 * Math.sin(angle));
        ctx.rotate(b.angle);
        line(ctx, hydrophones[b.kind], 1.2, [-5, -2.5], [0, 0], [-5, 2.5]);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    if (sub.bilgeWater > 2) {
      const level = h - Math.min(h * 0.52, sub.bilgeWater * h * 0.0063);
      const flood = ctx.createLinearGradient(0, level - 9, 0, h);
      flood.addColorStop(0, '#30c9c24c');
      flood.addColorStop(1, '#092b377f');
      ctx.beginPath();
      const slosh = sub.bilgeSlosh || 0;
      const slope = slosh * Math.min(h * 0.18, (h - level) * 0.95);
      for (let i = 0; i <= w + 8; i += 8) {
        const surface = level + slope * (i / x - 1) + Math.sin(i / 48 + time * 2) * (1.6 + 3 * Math.abs(slosh))
          + Math.cos(i / 103 - time) * 1.8;
        if (i === 0) ctx.moveTo(i, surface); else ctx.lineTo(i, surface);
      }
      ctx.strokeStyle = '#e2fbf4b0';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.lineTo(w + 8, h);
      ctx.lineTo(0, h);
      ctx.fillStyle = flood;
      ctx.fill();
    }
    if (sub.crushRatio > 0.92 || sub.hull / stats.maxHull < 0.35) this.cracks(ctx, sub, stats);
    if (this.diveTransition > 0) this.submersion(ctx);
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
    ctx.restore();
    // Cast iron outside the sight glass, with a brass retaining lip and recessed fasteners.
    const metal = ctx.createLinearGradient(0, 0, w * 0.35, h);
    metal.addColorStop(0, '#4e4c3f');
    metal.addColorStop(0.32, '#222a2a');
    metal.addColorStop(0.68, '#11191b');
    metal.addColorStop(1, '#37352f');
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = metal;
    ctx.fill('evenodd');
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.strokeStyle = '#161b1b';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = '#8b7955';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x, y, rx + 3.8, ry + 3.8, 0, 0, TAU);
    ctx.strokeStyle = '#090e10a1';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    for (let i = 0; i < 16; i++) {
      const a = (i + 0.5) * TAU / 16;
      bolt(ctx, x + (rx + 7) * Math.cos(a), y + (ry + 7) * Math.sin(a), 2.4);
    }
  }

  submersion(ctx) {
    const p = this.diveTransition, w = this.width, h = this.height;
    const front = h * (1.45 * p - 0.08);
    ctx.save();
    ctx.globalAlpha = clamp((1 - p) * 3.8, 0.025, 1);
    const wash = ctx.createLinearGradient(0, front - h, 0, front + 15);
    wash.addColorStop(0, '#237d8140');
    wash.addColorStop(0.8, '#178e9690');
    wash.addColorStop(1, '#b9e7dcb3');
    ctx.beginPath();
    ctx.moveTo(-2, -2);
    ctx.lineTo(w + 2, -2);
    for (let i = 32; i >= 0; i--) {
      const u = i / 32;
      ctx.lineTo(w * u, front + (0.5 - u) ** 2 * h * 0.24 + 7 * Math.sin(15 * u + p * 11) + 3 * Math.cos(32 * u - p * 9));
    }
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) {
      const u = grain(i, 47);
      const y = front - fract(grain(i, 38) + p * 0.8) * h;
      const x = w * u + 4 * Math.sin(p * 9 + i);
      ellipse(ctx, x, y, 0.9 + grain(i, 12) * 2.1, 2 + grain(i, 7) * 3.8, '#b0e0dc78');
      circle(ctx, x - 0.5, y - 1.2, 0.7, '#edf9edc7');
    }
    ctx.restore();
  }

  cracks(ctx, sub, stats) {
    const { width: w, height: h } = this;
    ctx.globalAlpha = clamp(0.26 + (sub.crushRatio - 0.92) * 0.62 + (0.35 - sub.hull / stats.maxHull) * 0.61, 0.26, 0.76);
    const spread = clamp(0.33 + Math.max(sub.crushRatio - 0.92, 0.35 - sub.hull / stats.maxHull) * 2.1, 0.33, 1.65);
    for (const angle of [2.83, 5.82, 0.95]) {
      const x = w * (0.5 + 0.49 * Math.cos(angle)), y = h * (0.5 + 0.475 * Math.sin(angle));
      const side = Math.cos(angle) < 0 ? 1 : -1;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(spread, spread);
      ctx.translate(-x, -y);
      line(ctx, '#04222a', 3, [x, y], [x + side * 24, y - 12], [x + side * 43, y - 2], [x + side * 69, y - 13], [x + side * 91, y - 8]);
      line(ctx, '#c1f0f0', 0.85, [x, y], [x + side * 24, y - 12], [x + side * 43, y - 2], [x + side * 69, y - 13], [x + side * 91, y - 8]);
      line(ctx, '#b1d2d7', 0.82, [x + side * 24, y - 12], [x + side * 28, y - 32], [x + side * 58, y - 47]);
      line(ctx, '#a5d0d7', 0.75, [x + side * 43, y - 2], [x + side * 51, y + 23], [x + side * 68, y + 36]);
      line(ctx, '#8dbfc9', 0.7, [x + side * 10, y - 5], [x + side * 18, y + 21], [x + side * 51, y + 23], [x + side * 74, y + 10], [x + side * 69, y - 13]);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
}
