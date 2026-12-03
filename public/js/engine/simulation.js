import { FIXED_DT, DEFAULT_UPGRADES, hullScarCount, clamp, createRng, getUpgradeStats, getStratumAtDepth } from './constants.js';
import { generateWorld } from './world.js';
import { stepSubmarinePhysics } from './physics.js';
import { computeFloodlightPolygon } from './lighting.js';
import { createAcousticsState, emitNoiseEvent, stepAcoustics, triggerSonarPing } from './acoustics.js';
import { createSubmarineState, stepSubsystems, insideDock, launchFlare, jettisonCargo, detectLoss } from './subsystems.js';
import { spawnEcology, stepEcology, stepVeilContacts } from './ecology.js';

const EMP_STUN = { EEL_SWARM: 4.5, STALKER: 3.8, MIMIC: 3.8, LEVIATHAN: 2.2, SIPHONOPHORE: 4 };

export class AbyssSimulation {
  constructor({ seed = 0, upgrades = DEFAULT_UPGRADES, hull, hullScars, decoys, mode = 'standard' } = {}) {
    this.seed = seed;
    this.mode = mode;
    this.stats = getUpgradeStats(upgrades);
    this.world = generateWorld(seed);
    this.sub = createSubmarineState(upgrades, this.world.spawnPoint);
    this.sub.hull = clamp(hull ?? this.stats.maxHull, 0, this.stats.maxHull);
    this.sub.decoys = clamp(Math.trunc(decoys ?? this.stats.maxDecoys), 0, this.stats.maxDecoys);
    this.sub.hullScars = hullScarCount(hullScars);
    this.trimTarget = 0;
    this.navWaypoint = null;
    this.chartState = { exploredCells: [], discoveredLandmarks: [], discoveredVaults: [], discoveredVents: [], discoveredChoirHeart: false };
    this.surveyed = new Uint8Array(this.world.cols * this.world.rows);
    this.landmarksDiscovered = [];
    this.seenEchoes = new WeakSet();
    this.surveyOrigin = null;
    this.creatures = spawnEcology(this.world);
    this.acoustics = createAcousticsState();
    this.input = { moveX: 0, moveY: 0, aimAngle: this.sub.aimAngle, firingCutter: false };
    this.camera = { x: this.sub.x, y: this.sub.y, shake: 0, shakeX: 0, shakeY: 0 };
    this.rng = createRng(String(seed) + '/particles');
    this.seismicRng = createRng(String(seed) + '/seismic');
    this.seismicCooldown = 50 + 25 * this.seismicRng();
    this.particles = [];
    this.effectSeq = 0;
    this.pending = [];
    this.commands = [];
    this.telemetry = [];
    this.ticks = 0;
    this.time = 0;
    this.maxDepth = this.sub.depthMeters;
    this.accumulator = 0;
    this.status = 'ACTIVE';
    detectLoss(this.sub, this.pending);
    if (this.sub.destroyed) this.status = 'DESTROYED';
    this.updateNavigation(this.pending);
    this.recordTelemetry();
  }

  setNavWaypoint(x, y) {
    if (this.status !== 'ACTIVE' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.navWaypoint = { x: clamp(x, 0, this.world.width), y: clamp(y, 0, this.world.height) };
    return true;
  }

  clearNavWaypoint() { this.navWaypoint = null; }

  setBuoyancyTrim(value) {
    if (this.status === 'ACTIVE' && Number.isFinite(value)) this.trimTarget = insideDock(this.sub) ? 0 : clamp(value, -1, 1);
  }

  updateNavigation(events) {
    const { world, sub, acoustics, chartState, navWaypoint } = this;
    const { cellSize, cols, rows } = world;
    sub.cavernClearance = world.sampleSignedDistance(sub.x, sub.y).distance;
    if (navWaypoint && Math.hypot(navWaypoint.x - sub.x, navWaypoint.y - sub.y) < 65) this.clearNavWaypoint();
    if (insideDock(sub)) this.trimTarget = sub.buoyancyTrim = 0;

    const reveal = (c, r) => {
      if (c < 0 || c >= cols || r < 0 || r >= rows) return;
      const index = r * cols + c;
      if (!this.surveyed[index]) {
        this.surveyed[index] = 1;
        chartState.exploredCells.push(index);
      }
    };
    if (!this.surveyOrigin || Math.hypot(sub.x - this.surveyOrigin.x, sub.y - this.surveyOrigin.y) >= 12) {
      this.surveyOrigin = { x: sub.x, y: sub.y };
      const radius = 260;
      for (let r = Math.floor((sub.y - radius) / cellSize); r <= Math.floor((sub.y + radius) / cellSize); r++) {
        for (let c = Math.floor((sub.x - radius) / cellSize); c <= Math.floor((sub.x + radius) / cellSize); c++) {
          if (Math.hypot((c + 0.5) * cellSize - sub.x, (r + 0.5) * cellSize - sub.y) <= radius) reveal(c, r);
        }
      }
    }
    for (const echo of acoustics.echoSegments) {
      if (this.seenEchoes.has(echo)) continue;
      this.seenEchoes.add(echo);
      const c = Math.floor((echo.x1 + echo.x2) / (2 * cellSize));
      const r = Math.floor((echo.y1 + echo.y2) / (2 * cellSize));
      reveal(c, r);
      if (echo.x1 === echo.x2 && echo.x1 % cellSize === 0) reveal(c - 1, r);
      if (echo.y1 === echo.y2 && echo.y1 % cellSize === 0) reveal(c, r - 1);
    }
    const contacts = new Set(acoustics.echoBlips.map(e => e.id));
    const nearby = p => Math.hypot(p.x - sub.x, p.y - sub.y) <= 320;
    for (const [objects, discovered] of [[world.landmarks, chartState.discoveredLandmarks],
      [world.vaults, chartState.discoveredVaults], [world.vents, chartState.discoveredVents]]) {
      for (const point of objects) {
        if (!discovered.includes(point.id) && (nearby(point) || contacts.has(point.id))) discovered.push(point.id);
      }
    }
    const heart = world.nodes.find(n => n.kind === 'choir_heart');
    if (heart && (nearby(heart) || contacts.has(heart.id))) chartState.discoveredChoirHeart = true;
    for (const point of world.landmarks) {
      if (!this.landmarksDiscovered.includes(point.id) && Math.hypot(point.x - sub.x, point.y - sub.y) < 180) {
        this.landmarksDiscovered.push(point.id);
        events.push({ type: 'LANDMARK_DISCOVERED', id: point.id, kind: point.kind });
      }
    }
  }

  setInput(input = {}) {
    if (this.status !== 'ACTIVE') return;
    for (const axis of ['moveX', 'moveY']) if (Number.isFinite(input[axis])) this.input[axis] = clamp(input[axis], -1, 1);
    if (Number.isFinite(input.aimAngle)) this.input.aimAngle = input.aimAngle;
    if ('firingCutter' in input) this.input.firingCutter = !!input.firingCutter;
    for (const [channel, value] of Object.entries(input.powerAlloc ?? {})) this.setPowerAllocation(channel, value);
    if (input.wantJettison) this.commands.push({ cmd: 'wantJettison', index: input.jettisonIndex });
    for (const cmd of ['toggleSilent', 'toggleLight', 'togglePump', 'wantPing', 'wantDecoy', 'wantEmp', 'wantBallast', 'wantBeacon']) {
      if (input[cmd]) this.commands.push({ cmd, angle: this.input.aimAngle });
    }
  }

  triggerPing() {
    return this.status === 'ACTIVE' && triggerSonarPing(this.acoustics, this.sub, this.stats, this.world);
  }

  launchDecoy(angle = this.input.aimAngle) {
    return this.status === 'ACTIVE' && launchFlare(this.sub, Number.isFinite(angle) ? angle : this.sub.aimAngle, this.pending);
  }

  jettisonCargo(index = -1) {
    return this.status === 'ACTIVE' && jettisonCargo(this.sub, this.world, this.acoustics, this.pending, index);
  }

  triggerEmp() {
    const sub = this.sub;
    if (this.status !== 'ACTIVE' || sub.destroyed || sub.empCooldown > 0 || sub.thermalTrip > 0 || sub.battery < 20) return false;
    const { x, y } = sub, radius = 230;
    sub.battery -= 20;
    sub.heat = Math.min(112, sub.heat + 24);
    sub.empCooldown = 8;
    sub.empWaves.push({ id: ++this.effectSeq, x, y, radius: 0, maxRadius: radius, age: 0, maxAge: 0.55 });
    emitNoiseEvent(this.acoustics, { x, y, db: 122, kind: 'emp', remaining: 0.5 });
    this.pending.push({ type: 'EMP_BLAST', x, y, radius });
    this.camera.shake = Math.min(8, this.camera.shake + 4);
    for (const c of this.creatures) {
      if (!EMP_STUN[c.type] || Math.hypot(c.x - x, c.y - y) > radius) continue;
      c.stunTimer = EMP_STUN[c.type];
      if (c.type === 'SIPHONOPHORE') c.agitated = c.stingClock = 0;
      c.state = 'cooldown';
      c.target = null;
      c.timer = c.memory = c.clickTime = c.tremor = 0;
    }
    return true;
  }

  triggerBallastBlow() {
    const sub = this.sub;
    if (this.status !== 'ACTIVE' || sub.destroyed || sub.ballastCharges <= 0) return false;
    const { x, y } = sub;
    sub.ballastCharges--;
    sub.bilgeWater = 0;
    sub.ballastBoostTimer = 2.4;
    emitNoiseEvent(this.acoustics, { x, y, db: 126, kind: 'ballast', remaining: 0.5 });
    this.pending.push({ type: 'BALLAST_BLOW', x, y });
    this.camera.shake = Math.min(8, this.camera.shake + 5);
    return true;
  }

  dropBeacon() {
    const sub = this.sub;
    if (this.status !== 'ACTIVE' || sub.destroyed || sub.beacons <= 0) return false;
    const { x, y } = sub;
    sub.beacons--;
    sub.activeBeacons.push({ id: 'beacon-' + (++this.effectSeq), x, y, age: 0 });
    this.pending.push({ type: 'BEACON_DROPPED', x, y });
    return true;
  }

  switchSystem(key) {
    if (this.status !== 'ACTIVE') return;
    this.sub[key] = !this.sub[key];
    this.pending.push({ type: 'SWITCH_CLICK', name: key, active: this.sub[key] });
  }
  toggleSilentRunning() { this.switchSystem('silentRunning'); }
  toggleFloodlight() { this.switchSystem('floodlightOn'); }
  toggleBilgePump() { this.switchSystem('bilgePumpActive'); }
  setPowerAllocation(channel, value) {
    if (this.status === 'ACTIVE' && Object.hasOwn(this.sub.powerAlloc, channel) && Number.isFinite(value)) {
      this.sub.powerAlloc[channel] = clamp(value, 0, 100);
    }
  }

  get lightState() {
    const sub = this.sub;
    const gain = Math.sqrt(sub.powerAlloc.light / 50);
    return { active: sub.floodlightOn && !sub.silentRunning && sub.thermalTrip <= 0 && sub.battery > 0 && gain > 0,
      aimAngle: sub.aimAngle, range: this.stats.lightRange * gain, halfAngle: this.stats.lightHalfAngle * (0.85 + 0.15 * gain),
      brightness: Math.min(1, gain * 0.85) };
  }

  recordTelemetry() {
    const { depthMeters: depth, hull, noiseDb } = this.sub;
    this.telemetry.push({ t: this.time, depth, hull, noiseDb });
  }

  stepSeismic(dt, events) {
    const sub = this.sub;
    sub.seismicTimer = Math.max(0, sub.seismicTimer - dt);
    if (sub.depthMeters >= 360) {
      this.seismicCooldown -= dt;
      if (this.seismicCooldown <= 0) {
        this.seismicCooldown = 50 + 25 * this.seismicRng();
        sub.seismicTimer = 4.5;
        events.push({ type: 'SEISMIC_TREMOR', depth: sub.depthMeters, intensity: 1 });
      }
    }
    sub.seismicIntensity = Math.sin(Math.PI * sub.seismicTimer / 4.5) ** 2;
  }

  updateEffects(events) {
    const sub = this.sub, cam = this.camera, dt = FIXED_DT;
    const follow = 1 - Math.exp(-3.8 * dt);
    cam.x += (sub.x + 45 * Math.cos(sub.aimAngle) - cam.x) * follow;
    cam.y += (sub.y + 34 * Math.sin(sub.aimAngle) - cam.y) * follow;
    cam.shake *= Math.exp(-6 * dt);
    for (const e of events) {
      if (e.type === 'HULL_IMPACT') cam.shake += e.intensity * 5;
      if (e.type === 'VAULT_BREACHED') cam.shake += 4;
      if (e.type === 'HULL_CREAK') cam.shake += Math.min(2, e.stressRatio);
      if (e.type === 'LEVIATHAN_ROAR') cam.shake += 3 * Math.max(0, 1 - e.distance / 1200);
    }
    cam.shake = Math.min(8, cam.shake);
    cam.shakeX = cam.shake ? cam.shake * Math.sin(this.time * 83) : 0;
    cam.shakeY = cam.shake ? cam.shake * Math.sin(this.time * 67) : 0;
    cam.shakeX += sub.seismicIntensity * (1.4 * Math.sin(this.time * 13) + 0.7 * Math.sin(this.time * 23));
    cam.shakeY += sub.seismicIntensity * 1.7 * Math.sin(this.time * 17 + Math.sin(this.time * 3));
    const parts = this.particles;
    let alive = 0;
    for (const p of parts) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt; p.y += p.vy * dt;
      parts[alive++] = p;
    }
    parts.length = alive;
    const add = (kind, x, y, vx, vy, life) => {
      if (parts.length < 259 && !this.world.isSolid(x, y)) parts.push({ kind, x, y, vx, vy, life, maxLife: life });
    };
    if (this.ticks % 3 === 0) add('marineSnow', cam.x + (this.rng() - 0.5) * 900, cam.y + (this.rng() - 0.5) * 680, 3, 8, 4 + this.rng() * 2);
    if (sub.seismicIntensity > 0.02 && this.ticks % 3 === 0) {
      add('silt', sub.x + (this.rng() - 0.5) * 460, sub.y + this.rng() * 170,
        (this.rng() - 0.5) * 24, -10 - this.rng() * 23, 1 + 2 * this.rng());
    }
    if (sub.throttle > 0 && this.ticks % 5 === 0) add('bubbles', sub.x, sub.y, -sub.vx * 0.12, -35, 1.6);
    if (sub.ballastBoostTimer > 0) {
      for (let i = 0; i < 3; i++) add('bubbles', sub.x + (this.rng() - 0.5) * 36, sub.y + 12,
        (this.rng() - 0.5) * 75, Math.min(0, sub.vy) - 95 - this.rng() * 85, 0.55 + this.rng() * 0.35);
    }
    if (sub.cutterSparks && this.ticks % 2 === 0) add('sparks', sub.cutterTarget.x, sub.cutterTarget.y, (this.rng() - 0.5) * 80, -18, 0.35);
    if (this.ticks % 3 === 0) for (const b of sub.breaches) add('waterJets', sub.x + b.x, sub.y + b.y, b.x * 1.5, b.y - 20, 0.6);
    if (this.ticks % 4 === 0) for (const v of this.world.vents) {
      if (Math.abs(v.y - cam.y) < 520 && Math.abs(v.x - cam.x) < 700) add('ventEmbers', v.x, v.y - 2, (this.rng() - 0.5) * 20, -65, v.plumeHeight / 65);
    }
  }

  tick() {
    for (const { cmd, angle, index } of this.commands) {
      if (cmd === 'wantJettison') this.jettisonCargo(index);
      if (cmd === 'wantPing') this.triggerPing();
      if (cmd === 'wantDecoy') this.launchDecoy(angle);
      if (cmd === 'wantEmp') this.triggerEmp();
      if (cmd === 'wantBallast') this.triggerBallastBlow();
      if (cmd === 'wantBeacon') this.dropBeacon();
      if (cmd === 'toggleSilent') this.toggleSilentRunning();
      if (cmd === 'toggleLight') this.toggleFloodlight();
      if (cmd === 'togglePump') this.toggleBilgePump();
    }
    this.commands.length = 0;
    const events = this.pending.splice(0);
    const sub = this.sub, ac = this.acoustics, dt = FIXED_DT;
    events.push(...ac.events.splice(0));
    this.time = ++this.ticks * dt;
    sub.aimAngle = this.input.aimAngle;
    sub.buoyancyTrim += (this.trimTarget - sub.buoyancyTrim) * (1 - Math.exp(-5 * dt));
    const env = stepSubmarinePhysics(sub, this.world, this.input, this.stats, { time: this.time }, dt);
    sub.inVent = env.inVent;
    sub.ventMaskDb = env.ventMaskDb;
    stepSubsystems(sub, this.world, this.input, this.stats, env, ac, this.creatures, dt, events);
    this.stepSeismic(dt, events);
    stepVeilContacts(this.creatures, this.world, sub, this.lightState, dt, events);
    stepAcoustics(ac, sub, this.world, this.creatures, sub.activeDecoys, this.stats, env, dt);
    events.push(...ac.events.splice(0));
    if (!sub.destroyed) stepEcology(this.creatures, this.world, sub, this.lightState, ac, sub.activeDecoys, this.stats, dt, events);
    for (const e of events) if (e.type === 'CREATURE_ALERT') sub.alertsTriggered++;
    detectLoss(sub, events);
    this.maxDepth = Math.max(this.maxDepth, sub.depthMeters);
    if (this.ticks % 120 === 0) this.recordTelemetry();
    this.updateNavigation(events);
    this.updateEffects(events);
    if (sub.destroyed) this.status = 'DESTROYED';
    return events;
  }

  step(dt) {
    const events = [];
    if (this.status !== 'ACTIVE') return this.pending.splice(0);
    if (Number.isFinite(dt)) this.accumulator += clamp(dt, 0, 0.1);
    while (this.accumulator + 1e-12 >= FIXED_DT && this.status === 'ACTIVE') {
      this.accumulator = Math.max(0, this.accumulator - FIXED_DT);
      events.push(...this.tick());
    }
    return events;
  }

  canDock() { return this.status === 'ACTIVE' && this.sub.hull > 0 && this.sub.oxygen > 0 && insideDock(this.sub); }

  extractAndFinish() {
    if (this.status !== 'EXTRACTED') {
      if (!this.canDock()) return null;
      this.status = 'EXTRACTED';
    }
    return this.getDiveSummary();
  }

  getDiveSummary() {
    const sub = this.sub, recovered = this.status === 'EXTRACTED';
    sub.choirHeartExtracted = recovered && sub.cargo.some(n => n.kind === 'choir_heart' || n.typeId === 'choir_heart');
    return structuredClone({ outcome: this.status, seed: this.seed, mode: this.mode, maxDepth: this.maxDepth,
      landmarksDiscovered: this.landmarksDiscovered, veilUsed: sub.veilUsed, seaStateId: this.world.seaState.id,
      durationSec: this.time, cargo: sub.cargo, cargoCount: sub.cargo.length, hullRemaining: sub.hull, breachesSustained: Math.max(sub.breachSerial, sub.breaches.length),
      decoysUsed: sub.decoysUsed, causeOfLoss: sub.causeOfLoss, telemetrySamples: this.telemetry,
      vaultsBreached: sub.vaultsBreached, alertsTriggered: sub.alertsTriggered, choirHeartExtracted: sub.choirHeartExtracted,
      creditsEarned: recovered ? sub.cargo.reduce((sum, n) => sum + n.value, 0) : 0,
      relicsFound: recovered ? sub.cargo.filter(n => n.kind === 'relic').map(n => n.typeId) : [] });
  }

  getStateSnapshot() {
    const light = this.lightState, ac = this.acoustics, sub = this.sub;
    const lightPolygon = light.active ? computeFloodlightPolygon(this.world, sub.x, sub.y, sub.aimAngle, light.range, light.halfAngle) : [];
    const snapshot = structuredClone({ seed: this.seed, mode: this.mode, time: this.time, maxDepth: this.maxDepth, stats: this.stats,
      seaState: this.world.seaState,
      sub, landmarks: this.world.landmarks, navWaypoint: this.navWaypoint, camera: this.camera, lightState: light, lightPolygon, stratum: getStratumAtDepth(sub.depthMeters),
      sonarWaves: ac.waves.map(({ id, x, y, range, radius }) => ({ id, x, y, range, radius })),
      echoes: { echoSegments: ac.echoSegments, echoBlips: ac.echoBlips }, bearings: ac.bearings, sonarCooldown: ac.cooldown,
      creatures: this.creatures, decoys: sub.activeDecoys, nodes: this.world.nodes, vents: this.world.vents,
      vaults: this.world.vaults, currents: this.world.currents, beacons: sub.activeBeacons, empWaves: sub.empWaves,
      leviathanWaves: ac.leviathanWaves, reelingLoot: sub.reelingLoot, noiseHistory: ac.noiseHistory,
      wrecks: this.world.wrecks, flora: this.world.flora, particles: this.particles, telemetry: this.telemetry, status: this.status });
    // Copy compact primitive arrays directly, including the growing survey log.
    snapshot.chartState = { ...this.chartState };
    for (const [key, value] of Object.entries(this.chartState)) if (Array.isArray(value)) snapshot.chartState[key] = value.slice();
    return snapshot;
  }
}
