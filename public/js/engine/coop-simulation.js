import { DOCK_ZONE, FIXED_DT, clamp, createRng, getUpgradeStats, getStratumAtDepth, hullScarCount } from './constants.js';
import { generateWorld } from './world.js';
import { moveCircle, stepSubmarinePhysics } from './physics.js';
import { computeFloodlightPolygon } from './lighting.js';
import { createAcousticsState, emitNoiseEvent, stepAcousticReceiver, stepAcousticWaves, ageNoiseEvents } from './acoustics.js';
import { createSubmarineState, stepSubsystems } from './subsystems.js';
import { spawnEcology, stepEcologyMulti, stepVeilContactsMulti } from './ecology.js';
import { AbyssSimulation } from './simulation.js';

export const FLEET_LIVERIES = [
  { callsign: 'B-09', color: '#e5bd68', trim: '#f4d58d' },
  { callsign: 'B-10', color: '#68d6c2', trim: '#a6f4e6' },
  { callsign: 'B-11', color: '#e08658', trim: '#f5b792' },
  { callsign: 'B-12', color: '#93b8e8', trim: '#c5ddfa' },
];

const signals = new Set(['gather', 'danger', 'salvage', 'return']);
const actions = new Map(Object.entries({
  ping: 'triggerPing', decoy: 'launchDecoy', emp: 'triggerEmp', ballast: 'triggerBallastBlow',
  beacon: 'dropBeacon', jettison: 'jettisonCargo', silent: 'toggleSilentRunning',
  light: 'toggleFloodlight', pump: 'toggleBilgePump',
}));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const devices = ['activeBeacons', 'activeDecoys', 'empWaves'];

// Bind the existing vessel controls, navigation and summary to a fleet-owned
// world. Only the fleet scheduler advances time, devices, waves and fauna.
function createPilot(fleet, spec, slot, count) {
  const stats = getUpgradeStats(spec.upgrades);
  const sub = createSubmarineState(spec.upgrades, {
    x: DOCK_ZONE.x + (slot - (count - 1) / 2) * 56, y: 115, depthMeters: 11.5,
    hull: clamp(spec.hull ?? stats.maxHull, 0, stats.maxHull),
    decoys: clamp(Math.trunc(spec.decoys ?? stats.maxDecoys), 0, stats.maxDecoys),
    hullScars: hullScarCount(spec.hullScars),
  });
  const p = Object.assign(Object.create(AbyssSimulation.prototype), FLEET_LIVERIES[slot], {
    id: spec.id ?? String(slot + 1), callsign: spec.callsign ?? FLEET_LIVERIES[slot].callsign,
    color: spec.color ?? FLEET_LIVERIES[slot].color, trim: spec.trim ?? FLEET_LIVERIES[slot].trim,
    name: spec.name ?? spec.callsign ?? FLEET_LIVERIES[slot].callsign,
    world: fleet.world, chartState: fleet.chartState, surveyed: fleet.surveyed, seenEchoes: fleet.seenEchoes,
    creatures: fleet.creatures, seed: fleet.seed, mode: fleet.mode, sub, stats,
    acoustics: fleet.acoustics, status: 'ACTIVE', connected: true, time: 0, ticks: 0,
    input: { moveX: 0, moveY: 0, aimAngle: sub.aimAngle, firingCutter: false }, commands: [], pending: [],
    camera: { x: sub.x, y: sub.y, shake: 0, shakeX: 0, shakeY: 0 }, navWaypoint: null, trimTarget: 0,
    sonarCooldown: 0, pingSpike: 0, radioCooldown: 0, downedTimer: 0, rescueProgress: 0, rescuingTargetId: null,
    noiseHistory: Array.from({ length: 64 }, () => ({ db: 5, spike: 0, predator: 0 })),
    bearings: [], listenTime: 0, maxDepth: sub.depthMeters, telemetry: [], landmarksDiscovered: [],
    rng: createRng(String(fleet.seed) + '/particles/' + slot), particles: [], surveyOrigin: null,
  });
  p.recordTelemetry();
  p.updateNavigation(p.pending);
  return p;
}

function shutdownSystems(p) {
  Object.assign(p.input, { moveX: 0, moveY: 0, firingCutter: false });
  Object.assign(p.sub, { throttle: 0, lightActive: false, cutterActive: false, pumpActive: false,
    cutterSparks: false, cuttingVault: false, cutterTarget: null, noiseDb: 0, continuousNoiseDb: 0 });
  p.commands.length = 0;
  p.rescuingTargetId = null;
}

function separate(pilots, world) {
  for (let i = 0; i < pilots.length; i++) for (let j = i + 1; j < pilots.length; j++) {
    const a = pilots[i].sub, b = pilots[j].sub, d = distance(a, b);
    if (d >= 44) continue;
    const nx = d ? (b.x - a.x) / d : 1, ny = d ? (b.y - a.y) / d : 0;
    const push = (44 - d) * 0.35;
    const impulse = push + Math.max(0, (a.vx - b.vx) * nx + (a.vy - b.vy) * ny) * 0.55;
    for (const [sub, sign] of [[a, -1], [b, 1]]) {
      sub.x += sign * nx * push;
      sub.y += sign * ny * push;
      sub.vx += sign * nx * impulse;
      sub.vy += sign * ny * impulse;
      moveCircle(sub, world, 0);
    }
  }
}

export class CoopAbyssSimulation {
  constructor({ seed = 0, mode = 'standard', pilots = [] } = {}) {
    if (!pilots.length) pilots = [{}];
    if (pilots.length > 4) throw new RangeError('A fleet has at most four berths.');
    this.seed = seed;
    this.mode = mode;
    this.world = generateWorld(seed);
    this.creatures = spawnEcology(this.world);
    this.acoustics = createAcousticsState();
    this.chartState = { exploredCells: [], discoveredLandmarks: [], discoveredVaults: [], discoveredVents: [], discoveredChoirHeart: false };
    this.seenEchoes = new WeakSet();
    this.surveyed = new Uint8Array(this.world.cols * this.world.rows);
    this.particles = [];
    this.fleetPings = [];
    this.seismicRng = createRng(String(seed) + '/seismic');
    this.seismicCooldown = 50 + 25 * this.seismicRng();
    this.seismicTimer = this.time = this.ticks = this.accumulator = this.sequence = 0;
    this.status = 'ACTIVE';
    this.pending = [];
    this.pilots = pilots.map((spec, i) => createPilot(this, spec, i, pilots.length));
    this.byId = new Map(this.pilots.map(p => [p.id, p]));
    if (this.byId.size !== pilots.length) throw new Error('Pilot IDs must be unique.');
    this.gear = { activeBeacons: [], activeDecoys: [], empWaves: [] };
    this.resolveLosses();
    this.updateAllies();
  }

  setPilotInput(id, input = {}) {
    const p = this.byId.get(id);
    if (p?.connected && input) {
      const { moveX, moveY, aimAngle, powerAlloc } = input;
      p.setInput({ moveX, moveY, aimAngle, powerAlloc, firingCutter: input.firingCutter ?? p.input.firingCutter });
    }
  }
  setPilotPower(id, channel, value) { this.byId.get(id)?.setPowerAllocation(channel, value); }
  setPilotTrim(id, value) { this.byId.get(id)?.setBuoyancyTrim(value); }
  setPilotWaypoint(id, x, y) { return this.byId.get(id)?.setNavWaypoint(x, y) ?? false; }
  clearPilotWaypoint(id) { this.byId.get(id)?.clearNavWaypoint(); }
  canPilotDock(id) { return this.byId.get(id)?.canDock() ?? false; }

  disconnectPilot(id) {
    const p = this.byId.get(id);
    if (!p) return;
    p.connected = false;
    Object.assign(p.input, { moveX: 0, moveY: 0, firingCutter: false });
    p.commands.length = 0;
    p.sub.bilgePumpActive = false;
  }

  queuePilotCommand(id, cmd, payload = {}) {
    const p = this.byId.get(id);
    if (!p?.connected || p.status !== 'ACTIVE' || p.commands.length >= 32) return false;
    if (!actions.has(cmd) && cmd !== 'fleetPing' && cmd !== 'dock') return false;
    p.commands.push({ cmd, payload });
    return true;
  }

  sendFleetPing(id, kind = 'gather', x, y) {
    const p = this.byId.get(id);
    if (!p?.connected || p.status !== 'ACTIVE' || p.radioCooldown > 1e-9 || !signals.has(kind)) return false;
    const signal = { pilotId: id, callsign: p.callsign, color: p.color, kind,
      x: clamp(Number.isFinite(x) ? x : p.sub.x, 0, this.world.width),
      y: clamp(Number.isFinite(y) ? y : p.sub.y, 0, this.world.height) };
    this.fleetPings.push({ id: ++this.sequence, ...signal, age: 0, maxAge: 6.5 });
    this.pending.push({ type: 'FLEET_PING', ...signal });
    p.radioCooldown = 1.5;
    return true;
  }

  extractPilot(id) {
    if (!this.canPilotDock(id)) return false;
    const p = this.byId.get(id);
    p.status = 'EXTRACTED';
    shutdownSystems(p);
    this.pending.push({ type: 'ALLY_EXTRACTED', pilotId: id, callsign: p.callsign });
    this.finishIfEmpty();
    return true;
  }

  destroyPilot(p) {
    p.status = 'DESTROYED';
    p.sub.destroyed = true;
    p.sub.hull = p.downedTimer = p.rescueProgress = 0;
    shutdownSystems(p);
    this.pending.push({ type: 'SUB_DESTROYED', pilotId: p.id, cause: p.sub.causeOfLoss });
  }

  finishIfEmpty() {
    if (this.pilots.some(p => p.status === 'ACTIVE')) return;
    for (const p of this.pilots) if (p.status === 'DOWNED') this.destroyPilot(p);
    this.status = 'FINISHED';
  }

  resolveLosses() {
    const healthy = this.pilots.some(p => p.status === 'ACTIVE' && p.sub.hull > 0 && p.sub.oxygen > 0);
    for (const p of this.pilots) {
      const s = p.sub;
      if (p.status !== 'ACTIVE' || (s.hull > 0 && s.oxygen > 0)) continue;
      s.causeOfLoss ??= s.oxygen <= 0 ? 'OXYGEN_DEPLETED' : 'HULL_BREACHED';
      if (!healthy) { this.destroyPilot(p); continue; }
      shutdownSystems(p);
      p.status = 'DOWNED';
      p.downedTimer = 60;
      p.rescueProgress = s.hull = 0;
      s.destroyed = false;
      this.pending.push({ type: 'ALLY_DOWNED', pilotId: p.id, callsign: p.callsign, x: s.x, y: s.y });
    }
    this.finishIfEmpty();
  }

  runCommands(p) {
    const ac = this.acoustics;
    p.creatures = this.creatures;
    Object.assign(p.sub, this.gear);
    for (const { cmd, payload } of p.commands.splice(0)) {
      if (p.status !== 'ACTIVE') break;
      if (cmd === 'fleetPing') { this.sendFleetPing(p.id, payload.kind, payload.x, payload.y); continue; }
      if (cmd === 'dock') { this.extractPilot(p.id); continue; }
      ac.cooldown = p.sonarCooldown;
      ac.pingSpike = p.pingSpike;
      const noiseStart = ac.noiseEvents.length;
      p.effectSeq = this.sequence;
      const success = p[actions.get(cmd)](cmd === 'jettison' ? payload.index : payload.angle);
      this.sequence = p.effectSeq;
      if (success && cmd === 'ping') {
        p.sonarCooldown = ac.cooldown;
        p.pingSpike = ac.pingSpike;
        ac.waves.at(-1).pilotId = p.id;
      }
      if (success && cmd === 'decoy') Object.assign(p.sub.activeDecoys.at(-1), { id: 'flare-' + ++this.sequence, pilotId: p.id });
      for (const event of ac.events.splice(0)) this.pending.push({ ...event, pilotId: p.id });
      for (let i = noiseStart; i < ac.noiseEvents.length; i++) ac.noiseEvents[i].pilotId = p.id;
    }
    for (const e of p.pending.splice(0)) this.pending.push({ ...e, pilotId: p.id });
  }

  stepRescue(downed) {
    for (const target of downed) {
      target.time = this.time;
      target.downedTimer = Math.max(0, target.downedTimer - FIXED_DT);
      if (target.downedTimer < 1e-9) this.destroyPilot(target);
    }
    for (const p of this.pilots) {
      p.rescuingTargetId = null;
      if (p.status !== 'ACTIVE' || !p.connected) continue;
      const target = downed.find(q => {
        if (q.status !== 'DOWNED' || distance(q.sub, p.sub) > 115) return false;
        const angle = Math.atan2(q.sub.y - p.sub.y, q.sub.x - p.sub.x);
        return p.sub.bilgePumpActive || (p.input.firingCutter && Math.cos(angle - p.input.aimAngle) >= Math.cos(0.75));
      });
      if (!target) continue;
      p.rescuingTargetId = target.id;
      target.rescueProgress += 0.35 * FIXED_DT;
      emitNoiseEvent(this.acoustics, { kind: 'weld', pilotId: p.id, x: p.sub.x, y: p.sub.y, db: 42, remaining: FIXED_DT });
      p.sub.noiseDb = Math.min(130, p.sub.noiseDb + 42);
      p.sub.continuousNoiseDb = Math.min(130, p.sub.continuousNoiseDb + 42);
      p.noiseHistory.at(-1).db = p.sub.noiseDb;
      if (this.ticks % 2 === 0) p.particles.push({ kind: 'sparks', x: target.sub.x, y: target.sub.y,
        vx: (target.sub.x - p.sub.x) * 0.35, vy: (target.sub.y - p.sub.y) * 0.35, life: 0.3, maxLife: 0.3 });
      if (target.rescueProgress + 1e-12 < 1) continue;
      Object.assign(target, { status: 'ACTIVE', rescueProgress: 0, downedTimer: 0 });
      Object.assign(target.sub, { hull: Math.ceil(target.stats.maxHull * 0.4), oxygen: Math.max(50, target.sub.oxygen),
        breaches: [], bilgeWater: 0, causeOfLoss: null });
      p.rescuingTargetId = null;
      this.pending.push({ type: 'ALLY_RESCUED', pilotId: target.id, rescuerId: p.id,
        callsign: target.callsign, rescuerCallsign: p.callsign });
    }
  }

  updateAllies() {
    for (const p of this.pilots) {
      p.bearings = p.bearings.filter(b => b.kind !== 'ally' && b.kind !== 'ally_sos');
      for (const q of this.pilots) {
        if (q === p) continue;
        const sos = q.status === 'DOWNED', d = distance(p.sub, q.sub);
        if (!sos && (q.status !== 'ACTIVE' || d > 1600)) continue;
        p.bearings.push({ kind: sos ? 'ally_sos' : 'ally', label: q.callsign + (sos ? ' SOS' : ''),
          pilotId: q.id, distance: d, strength: sos ? 1 : 1 - d / 1600, angle: Math.atan2(q.sub.y - p.sub.y, q.sub.x - p.sub.x) });
      }
    }
  }

  stepVessels(active) {
    const world = this.world, ac = this.acoustics;
    for (const p of active) {
      const s = p.sub;
      s.aimAngle = p.input.aimAngle;
      s.buoyancyTrim += (p.trimTarget - s.buoyancyTrim) * (1 - Math.exp(-5 * FIXED_DT));
      p.env = stepSubmarinePhysics(s, world, p.input, p.stats, { time: this.time }, FIXED_DT);
      s.inVent = p.env.inVent;
      s.ventMaskDb = p.env.ventMaskDb;
    }
    separate(this.pilots.filter(p => p.status === 'DOWNED' || p.status === 'ACTIVE'), world);
    // The single-vessel subsystem integrates pods before mining. Replay each
    // unharvested pod from the same tick origin so every cutter sees one step.
    const pods = world.nodes.filter(n => n.dropped && !n.harvested).map(n => [n, { x: n.x, y: n.y, vx: n.vx, vy: n.vy }]);
    for (const [i, p] of active.entries()) {
      if (i) for (const [pod, origin] of pods) if (!pod.harvested) Object.assign(pod, origin);
      for (const key of devices) p.sub[key] = i ? [] : this.gear[key];
      ac.pingSpike = p.pingSpike;
      const local = [], start = ac.noiseEvents.length;
      stepSubsystems(p.sub, world, p.input, p.stats, p.env, ac, this.creatures, FIXED_DT, local);
      if (!i) for (const key of devices) this.gear[key] = p.sub[key];
      for (let j = start; j < ac.noiseEvents.length; j++) ac.noiseEvents[j].pilotId = p.id;
      for (const e of local) if (e.type !== 'SUB_DESTROYED') this.pending.push({ ...e, pilotId: p.id });
      p.maxDepth = Math.max(p.maxDepth, p.sub.depthMeters);
    }
    for (const p of this.pilots) Object.assign(p.sub, this.gear);
  }

  tick() {
    const start = this.chartState.exploredCells.length;
    if (this.status === 'FINISHED') return { events: this.pending.splice(0), exploredDelta: [] };
    this.time = ++this.ticks * FIXED_DT;
    const downed = this.pilots.filter(p => p.status === 'DOWNED');
    for (const p of downed) {
      const drag = Math.exp(-1.3 * FIXED_DT);
      p.sub.vx *= drag;
      p.sub.vy *= drag;
      moveCircle(p.sub, this.world, FIXED_DT);
    }
    this.resolveLosses();
    for (const p of this.pilots) {
      if (p.status !== 'ACTIVE') continue;
      p.time = this.time;
      p.ticks = this.ticks;
      p.radioCooldown = Math.max(0, p.radioCooldown - FIXED_DT);
      this.runCommands(p);
    }
    const active = this.pilots.filter(p => p.status === 'ACTIVE');
    this.stepVessels(active);
    this.seismicTimer = Math.max(0, this.seismicTimer - FIXED_DT);
    if (active.some(p => p.sub.depthMeters >= 360)) {
      this.seismicCooldown -= FIXED_DT;
      if (this.seismicCooldown <= 0) {
        this.seismicCooldown = 50 + 25 * this.seismicRng();
        this.seismicTimer = 4.5;
        this.pending.push({ type: 'SEISMIC_TREMOR', depth: Math.max(...active.map(p => p.sub.depthMeters)), intensity: 1 });
      }
    }
    const ac = this.acoustics;
    this.resolveLosses();
    const listeners = active.filter(p => p.status === 'ACTIVE');
    stepVeilContactsMulti(this.creatures, listeners, FIXED_DT, this.pending);
    const first = this.pilots[0];
    stepAcousticWaves(ac, first.sub, this.creatures, first.stats, FIXED_DT, wave => this.byId.get(wave.pilotId));
    this.pending.push(...ac.events.splice(0));
    ageNoiseEvents(ac, FIXED_DT);
    for (const p of listeners) {
      p.sub.seismicTimer = this.seismicTimer;
      p.sub.seismicIntensity = Math.sin(Math.PI * this.seismicTimer / 4.5) ** 2;
      p.cooldown = p.sonarCooldown;
      stepAcousticReceiver(p, p.sub, this.world, this.creatures, this.gear.activeDecoys, p.stats, p.env, FIXED_DT);
      p.sonarCooldown = p.cooldown;
    }
    this.resolveLosses();
    this.stepRescue(downed.filter(p => p.status === 'DOWNED'));
    stepEcologyMulti(this.creatures, this.world, this.pilots.filter(p => p.status === 'ACTIVE'), ac, this.gear.activeDecoys, FIXED_DT, this.pending);
    this.resolveLosses();
    for (const p of active) {
      const local = this.pending.filter(e => e.pilotId === p.id);
      p.sub.alertsTriggered += local.filter(e => e.type === 'CREATURE_ALERT').length;
      if (this.ticks % 120 === 0) p.recordTelemetry();
      p.updateNavigation(p.pending);
      for (const e of p.pending.splice(0)) this.pending.push({ ...e, pilotId: p.id });
      p.updateEffects(local);
      const budget = Math.floor(280 / active.length);
      if (p.particles.length > budget) p.particles.splice(0, p.particles.length - budget);
    }
    this.particles = this.pilots.flatMap(p => {
      if (p.status !== 'ACTIVE') p.particles.length = 0;
      return p.particles;
    }).slice(-280);
    this.updateAllies();
    this.fleetPings = this.fleetPings.filter(s => (s.age += FIXED_DT) < s.maxAge - 1e-9);
    return { events: this.pending.splice(0), exploredDelta: this.chartState.exploredCells.slice(start) };
  }

  step(dt) {
    const events = [], exploredDelta = [];
    if (this.status === 'FINISHED') return { events: this.pending.splice(0), exploredDelta };
    if (Number.isFinite(dt)) this.accumulator += clamp(dt, 0, 0.1);
    while (this.accumulator + 1e-12 >= FIXED_DT && this.status === 'ACTIVE') {
      this.accumulator = Math.max(0, this.accumulator - FIXED_DT);
      const batch = this.tick();
      events.push(...batch.events);
      exploredDelta.push(...batch.exploredDelta);
    }
    return { events, exploredDelta };
  }

  getPilotSummary(id) {
    const p = this.byId.get(id);
    if (!p) return null;
    const summary = p.getDiveSummary();
    const fleetSummaries = this.pilots.map(q => ({
      id: q.id, name: q.name, callsign: q.callsign, color: q.color, outcome: q.status, maxDepth: q.maxDepth,
      cargoCount: q.sub.cargo.length, cargoValue: q.status === 'EXTRACTED' ? q.sub.cargo.reduce((sum, n) => sum + n.value, 0) : 0,
    }));
    const otherCargo = fleetSummaries.reduce((sum, q) => sum + (q.id === id ? 0 : q.cargoValue), 0);
    const coopBonusCredits = p.status === 'EXTRACTED' ? Math.floor(otherCargo * 0.25) : 0;
    return { ...summary, fleetSummaries, coopBonusCredits, creditsEarned: summary.creditsEarned + coopBonusCredits };
  }

  getPilotSnapshot(id, { fullChart = false, exploredDelta = [] } = {}) {
    const p = this.byId.get(id);
    if (!p) return null;
    const { world, acoustics: ac, gear } = this;
    const peers = this.pilots.map(q => {
      const { sub, stats } = q, lightState = q.lightState;
      lightState.active &&= q.status === 'ACTIVE';
      const lightPolygon = lightState.active ? computeFloodlightPolygon(world, sub.x, sub.y, sub.aimAngle, lightState.range, lightState.halfAngle) : [];
      const { x, y, vx, vy, aimAngle, tilt, hull, oxygen, depthMeters, silentRunning, cutterActive, cutterTarget,
        cutterSparks, cuttingVault, ballastBoostTimer, empCooldown, hullScars, breaches } = sub;
      const { id, name, callsign, color, status, connected, rescueProgress, downedTimer, rescuingTargetId } = q;
      return { id, name, callsign, color, trim: q.trim, status, connected, x, y, vx, vy, aimAngle, tilt, hull, maxHull: stats.maxHull,
        oxygen, depthMeters, silentRunning, cutterActive, cutterTarget, cutterSparks, cuttingVault, ballastBoostTimer, empCooldown,
        hullScars, breaches, cargoCount: sub.cargo.length, cargoCapacity: stats.cargoCapacity, rescueProgress, downedTimer,
        rescuingTargetId, lightActive: lightState.active, lightState, lightPolygon };
    });
    const { lightState, lightPolygon } = peers.find(peer => peer.id === id);
    return structuredClone({ seed: this.seed, mode: this.mode, time: this.time, status: this.status, seaState: world.seaState,
      stratum: getStratumAtDepth(p.sub.depthMeters), stats: p.stats, sub: p.sub, camera: p.camera, maxDepth: p.maxDepth,
      lightState, lightPolygon, canDock: this.canPilotDock(id), navWaypoint: p.navWaypoint, peers, fleetPings: this.fleetPings,
      landmarks: world.landmarks, vaults: world.vaults, vents: world.vents, currents: world.currents, nodes: world.nodes.filter(n => !n.harvested),
      creatures: this.creatures, decoys: gear.activeDecoys, beacons: gear.activeBeacons, empWaves: gear.empWaves, leviathanWaves: ac.leviathanWaves,
      reelingLoot: this.pilots.flatMap(q => q.sub.reelingLoot), sonarWaves: ac.waves.map(({ id, x, y, radius, range, pilotId }) => ({ id, x, y, radius, range, pilotId })),
      echoes: { echoSegments: ac.echoSegments, echoBlips: ac.echoBlips }, particles: this.particles, bearings: p.bearings,
      noiseHistory: p.noiseHistory, sonarCooldown: p.sonarCooldown, chartState: { ...this.chartState,
        exploredCells: fullChart ? this.chartState.exploredCells : undefined, exploredDelta, totalExplored: this.chartState.exploredCells.length } });
  }
}
