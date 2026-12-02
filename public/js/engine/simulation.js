import { FIXED_DT, DEFAULT_UPGRADES, clamp, createRng, getUpgradeStats, getStratumAtDepth } from './constants.js';
import { generateWorld } from './world.js';
import { stepSubmarinePhysics } from './physics.js';
import { computeFloodlightPolygon } from './lighting.js';
import { createAcousticsState, stepAcoustics, triggerSonarPing } from './acoustics.js';
import { createSubmarineState, stepSubsystems, insideDock, launchFlare, detectLoss } from './subsystems.js';
import { spawnEcology, stepEcology } from './ecology.js';

export class AbyssSimulation {
  constructor({ seed = 0, upgrades = DEFAULT_UPGRADES, hull, decoys, mode = 'standard' } = {}) {
    this.seed = seed;
    this.mode = mode;
    this.stats = getUpgradeStats(upgrades);
    this.world = generateWorld(seed);
    this.sub = createSubmarineState(upgrades, this.world.spawnPoint);
    this.sub.hull = clamp(hull ?? this.stats.maxHull, 0, this.stats.maxHull);
    this.sub.decoys = clamp(Math.trunc(decoys ?? this.stats.maxDecoys), 0, this.stats.maxDecoys);
    this.creatures = spawnEcology(this.world);
    this.acoustics = createAcousticsState();
    this.input = { moveX: 0, moveY: 0, aimAngle: this.sub.aimAngle, firingCutter: false };
    this.camera = { x: this.sub.x, y: this.sub.y, shake: 0, shakeX: 0, shakeY: 0 };
    this.rng = createRng(String(seed) + '/particles');
    this.particles = [];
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
    this.recordTelemetry();
  }

  setInput(input = {}) {
    if (this.status !== 'ACTIVE') return;
    for (const axis of ['moveX', 'moveY']) if (Number.isFinite(input[axis])) this.input[axis] = clamp(input[axis], -1, 1);
    if (Number.isFinite(input.aimAngle)) this.input.aimAngle = input.aimAngle;
    if ('firingCutter' in input) this.input.firingCutter = !!input.firingCutter;
    for (const [channel, value] of Object.entries(input.powerAlloc ?? {})) this.setPowerAllocation(channel, value);
    for (const cmd of ['toggleSilent', 'toggleLight', 'togglePump', 'wantPing', 'wantDecoy']) {
      if (input[cmd]) this.commands.push({ cmd, angle: this.input.aimAngle });
    }
  }

  triggerPing() {
    return this.status === 'ACTIVE' && triggerSonarPing(this.acoustics, this.sub, this.stats, this.world);
  }

  launchDecoy(angle = this.input.aimAngle) {
    return this.status === 'ACTIVE' && launchFlare(this.sub, Number.isFinite(angle) ? angle : this.sub.aimAngle, this.pending);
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

  updateEffects(events) {
    const sub = this.sub, cam = this.camera, dt = FIXED_DT;
    const follow = 1 - Math.exp(-3.8 * dt);
    cam.x += (sub.x + 45 * Math.cos(sub.aimAngle) - cam.x) * follow;
    cam.y += (sub.y + 34 * Math.sin(sub.aimAngle) - cam.y) * follow;
    cam.shake *= Math.exp(-6 * dt);
    for (const e of events) {
      if (e.type === 'HULL_IMPACT') cam.shake += e.intensity * 5;
      if (e.type === 'HULL_CREAK') cam.shake += Math.min(2, e.stressRatio);
      if (e.type === 'LEVIATHAN_ROAR') cam.shake += 3 * Math.max(0, 1 - e.distance / 1200);
    }
    cam.shake = Math.min(8, cam.shake);
    cam.shakeX = cam.shake ? cam.shake * Math.sin(this.time * 83) : 0;
    cam.shakeY = cam.shake ? cam.shake * Math.sin(this.time * 67) : 0;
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
    if (sub.throttle > 0 && this.ticks % 5 === 0) add('bubbles', sub.x, sub.y, -sub.vx * 0.12, -35, 1.6);
    if (sub.cutterSparks && this.ticks % 2 === 0) add('sparks', sub.cutterTarget.x, sub.cutterTarget.y, (this.rng() - 0.5) * 80, -18, 0.35);
    if (this.ticks % 3 === 0) for (const b of sub.breaches) add('waterJets', sub.x + b.x, sub.y + b.y, b.x * 1.5, b.y - 20, 0.6);
    if (this.ticks % 4 === 0) for (const v of this.world.vents) {
      if (Math.abs(v.y - cam.y) < 520 && Math.abs(v.x - cam.x) < 700) add('ventEmbers', v.x, v.y - 2, (this.rng() - 0.5) * 20, -65, v.plumeHeight / 65);
    }
  }

  tick() {
    for (const { cmd, angle } of this.commands) {
      if (cmd === 'wantPing') this.triggerPing();
      if (cmd === 'wantDecoy') this.launchDecoy(angle);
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
    const env = stepSubmarinePhysics(sub, this.world, this.input, this.stats, { time: this.time }, dt);
    sub.inVent = env.inVent;
    sub.ventMaskDb = env.ventMaskDb;
    stepSubsystems(sub, this.world, this.input, this.stats, env, ac, this.creatures, dt, events);
    stepAcoustics(ac, sub, this.world, this.creatures, sub.activeDecoys, this.stats, env, dt);
    events.push(...ac.events.splice(0));
    if (!sub.destroyed) stepEcology(this.creatures, this.world, sub, this.lightState, ac, sub.activeDecoys, this.stats, dt, events);
    detectLoss(sub, events);
    this.maxDepth = Math.max(this.maxDepth, sub.depthMeters);
    if (this.ticks % 120 === 0) this.recordTelemetry();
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
    return structuredClone({ outcome: this.status, seed: this.seed, mode: this.mode, maxDepth: this.maxDepth,
      durationSec: this.time, cargo: sub.cargo, cargoCount: sub.cargo.length, hullRemaining: sub.hull,
      decoysUsed: sub.decoysUsed, causeOfLoss: sub.causeOfLoss, telemetrySamples: this.telemetry,
      creditsEarned: recovered ? sub.cargo.reduce((sum, n) => sum + n.value, 0) : 0,
      relicsFound: recovered ? sub.cargo.filter(n => n.kind === 'relic').map(n => n.typeId) : [] });
  }

  getStateSnapshot() {
    const light = this.lightState, ac = this.acoustics, sub = this.sub;
    const lightPolygon = light.active ? computeFloodlightPolygon(this.world, sub.x, sub.y, sub.aimAngle, light.range, light.halfAngle) : [];
    return structuredClone({ seed: this.seed, mode: this.mode, time: this.time, maxDepth: this.maxDepth, stats: this.stats,
      sub, camera: this.camera, lightState: light, lightPolygon, stratum: getStratumAtDepth(sub.depthMeters),
      sonarWaves: ac.waves.map(({ id, x, y, range, radius }) => ({ id, x, y, range, radius })),
      echoes: { echoSegments: ac.echoSegments, echoBlips: ac.echoBlips }, bearings: ac.bearings, sonarCooldown: ac.cooldown,
      creatures: this.creatures, decoys: sub.activeDecoys, nodes: this.world.nodes, vents: this.world.vents,
      wrecks: this.world.wrecks, flora: this.world.flora, particles: this.particles, telemetry: this.telemetry, status: this.status });
  }
}
