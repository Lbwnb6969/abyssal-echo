import { DOCK_ZONE, PX_PER_METER, clamp, getUpgradeStats } from './constants.js';
import { hasLineOfSight } from './lighting.js';
import { moveCircle } from './physics.js';
import { vaultSalvage } from './world.js';
import { emitNoiseEvent } from './acoustics.js';

export function createSubmarineState(upgrades = {}, overrides = {}) {
  const stats = getUpgradeStats(upgrades);
  return {
    x: 1200, y: 120, vx: 0, vy: 0, radius: 22, aimAngle: Math.PI / 2,
    hull: stats.maxHull, oxygen: 100, battery: stats.maxBattery, heat: 24, thermalTrip: 0,
    cargo: [], cargoMass: 0, totalMass: stats.baseMass, breaches: [], bilgeWater: 0,
    decoys: stats.maxDecoys, decoysUsed: 0, activeDecoys: [],
    ballastCharges: stats.ballastCharges, ballastBoostTimer: 0, empCooldown: 0, empWaves: [],
    beacons: 3, activeBeacons: [], vaultsBreached: 0, alertsTriggered: 0, choirHeartExtracted: false,
    inCurrent: false, currentVx: 0, currentVy: 0, cuttingVault: false,
    buoyancyTrim: 0, hullScars: 0, cavernClearance: 0,
    tilt: 0, bilgeSlosh: 0, cabinPower: 1, reelingLoot: [],
    depthMeters: 12, pressureBar: 2.2, crushRatio: 12 / stats.crushDepth,
    throttle: 0, thrustResponse: 1, totalLoad: 0, powerDraw: 0, noiseDb: 5, continuousNoiseDb: 5, scrapeIntensity: 0,
    silentRunning: false, floodlightOn: true, lightActive: true, bilgePumpActive: false, pumpActive: false,
    cutterActive: false, cutterTarget: null, cutterSparks: false, destroyed: false, causeOfLoss: null,
    breachClock: 0, breachSerial: 0, creakClock: 0, impactClock: 0, ...overrides,
    powerAlloc: { thrust: 60, light: 50, sonar: 50, pump: 15, ...overrides.powerAlloc },
  };
}

export function insideDock(sub) {
  return Math.hypot(sub.x - DOCK_ZONE.x, sub.y - DOCK_ZONE.y) <= DOCK_ZONE.radius;
}

export function launchFlare(sub, angle, events) {
  if (sub.destroyed || sub.decoys <= 0) return false;
  sub.decoys--;
  sub.decoysUsed++;
  sub.activeDecoys.push({ id: 'flare-' + sub.decoysUsed, x: sub.x, y: sub.y, radius: 5,
    vx: sub.vx + Math.cos(angle) * 235, vy: sub.vy + Math.sin(angle) * 235, remaining: 7.5, db: 124, color: '#ffb94c' });
  events.push({ type: 'DECOY_LAUNCHED', x: sub.x, y: sub.y });
  sub.vx -= 5 * Math.cos(angle);
  sub.vy -= 5 * Math.sin(angle);
  sub.tilt = clamp(sub.tilt - 0.035 * Math.cos(angle), -0.24, 0.24);
  return true;
}

function damage(sub, amount, cause) {
  if (sub.hull <= 0) return;
  sub.hull = Math.max(0, sub.hull - amount);
  if (sub.hull === 0) sub.causeOfLoss = cause;
}

export function detectLoss(sub, events) {
  if (sub.destroyed || (sub.hull > 0 && sub.oxygen > 0)) return;
  sub.destroyed = true;
  sub.causeOfLoss ??= sub.oxygen <= 0 ? 'OXYGEN_DEPLETED' : 'HULL_BREACHED';
  events.push({ type: 'SUB_DESTROYED', cause: sub.causeOfLoss });
}

function pressureHull(sub, stats, dt, events) {
  const stress = sub.crushRatio;
  sub.creakClock = Math.max(0, sub.creakClock - dt);
  if (stress > 0.85 && sub.creakClock <= 0) {
    events.push({ type: 'HULL_CREAK', stressRatio: stress });
    sub.creakClock = Math.max(0.85, 4 - (stress - 0.85) * 5);
  }
  sub.breachClock = Math.max(0, sub.breachClock - dt);
  if (stress > 1) {
    damage(sub, (0.4 + 12 * (stress - 1) ** 1.4) * dt, 'CRUSHED_BY_PRESSURE');
    if (sub.breachClock <= 0 && sub.breaches.length < 4) {
      const angle = ++sub.breachSerial * 2.399963;
      const x = sub.radius * Math.cos(angle), y = sub.radius * Math.sin(angle);
      sub.breaches.push({ x, y, angle, weld: 0 });
      sub.breachClock = Math.max(1.7, 7 / stress);
      events.push({ type: 'BREACH_OPENED', x: sub.x + x, y: sub.y + y, count: sub.breaches.length });
    }
  }
  const pump = sub.pumpActive ? stats.pumpRate * Math.max(sub.bilgePumpActive ? 0.8 : 0, sub.powerAlloc.pump / 100) : 0;
  let inflow = 0;
  for (const b of sub.breaches) inflow += (1 - b.weld) * sub.pressureBar * 0.027;
  sub.bilgeWater = clamp(sub.bilgeWater + (inflow - pump) * dt, 0, 100);
  if (sub.bilgeWater > 85) damage(sub, (sub.bilgeWater - 85) * 0.3 * dt, 'HULL_BREACHED');
  if (pump && sub.breaches.length) {
    const b = sub.breaches[0];
    b.weld += pump * dt / 20;
    if (b.weld >= 1) {
      sub.breaches.shift();
      events.push({ type: 'BREACH_SEALED', remaining: sub.breaches.length });
    }
  }
}

function mine(sub, world, creatures, stats, acoustics, dt, events) {
  sub.cutterTarget = null;
  sub.cutterSparks = false;
  sub.cuttingVault = false;
  if (!sub.cutterActive) return;
  let best = stats.cutterRange;
  let target;
  const ax = Math.cos(sub.aimAngle), ay = Math.sin(sub.aimAngle);
  function consider(obj) {
    const dx = obj.x - sub.x, dy = obj.y - sub.y, d = Math.hypot(dx, dy);
    if (d > best || dx * ax + dy * ay < d * Math.cos(0.65) || !hasLineOfSight(world, sub.x, sub.y, obj.x, obj.y)) return;
    best = d;
    target = obj;
  }
  for (const node of world.nodes) if (!node.harvested) consider(node);
  for (const vault of world.vaults ?? []) if (!vault.opened) consider(vault);
  for (const c of creatures) if (c.type === 'MIMIC' && c.state === 'disguised') consider(c);
  if (!target) return;
  sub.cutterTarget = { id: target.id, x: target.x, y: target.y };
  sub.cutterSparks = true;
  if (target.type === 'MIMIC') { target.cut = true; return; }
  if (target.cutTime !== undefined) {
    sub.cuttingVault = true;
    target.cutProgress += dt * stats.cutterRate / target.cutTime;
    if (target.cutProgress >= 1 - 1e-12) {
      target.cutProgress = 1;
      target.opened = true;
      sub.vaultsBreached++;
      world.nodes.push(...vaultSalvage(world, target));
      events.push({ type: 'VAULT_BREACHED', id: target.id, x: target.x, y: target.y });
      emitNoiseEvent(acoustics, { x: target.x, y: target.y, db: 120, kind: 'vault_breach', remaining: 0.5 });
    }
    return;
  }
  if (sub.cargo.length >= stats.cargoCapacity) return;
  target.mineProgress = Math.min(1, target.mineProgress + dt * stats.cutterRate * (0.925 + sub.powerAlloc.pump / 200) / target.mineTime);
  if (target.mineProgress < 1) return;
  target.harvested = true;
  const { id, typeId, kind, name, value, mass } = target;
  sub.cargo.push({ id, typeId, kind, name, value, mass });
  sub.cargoMass += mass;
  const { x, y, color, radius } = target;
  sub.reelingLoot.push({ id, x, y, startX: x, startY: y, color, radius, kind, age: 0, maxAge: 0.42 });
  events.push({ type: 'HARVEST_COMPLETE', node: { ...target } });
}

function reactor(sub, input, stats, env, dt, events) {
  const power = sub.powerAlloc;
  sub.thermalTrip = Math.max(0, sub.thermalTrip - dt);
  const online = sub.thermalTrip === 0 && sub.battery > 0;
  sub.lightActive = online && sub.floodlightOn && !sub.silentRunning && power.light > 0;
  sub.cutterActive = online && !sub.silentRunning && !!input.firingCutter;
  sub.pumpActive = online && (sub.bilgePumpActive || power.pump >= 65);
  const drive = power.thrust * sub.throttle * sub.thrustResponse;
  sub.powerDraw = 4 + drive + (sub.lightActive ? power.light * 0.34 : 0)
    + (online ? power.sonar * (env.pinging ? 0.65 : 0.07) : 0)
    + (sub.pumpActive ? Math.max(20, power.pump * 0.48) : 0) + (sub.cutterActive ? 36 : 0);
  sub.totalLoad = 100 * sub.powerDraw / stats.maxPowerBudget;
  const atDock = insideDock(sub);
  sub.battery = clamp(sub.battery + ((atDock ? 1.2 : 0) - sub.powerDraw * 0.0021) * dt, 0, stats.maxBattery);
  const heatRate = Math.max(0, sub.totalLoad - 82) * 0.25 + (env.ventHeatRate ?? 0)
    - stats.coolingRate * (sub.thermalTrip > 0 ? 4 : 1) * clamp((sub.heat - 18) / 16, 0, 1);
  if (sub.thermalTrip === 0 && (sub.heat >= 100 || sub.heat + heatRate * dt >= 100)) {
    sub.heat = 100;
    sub.thermalTrip = 3.5;
    sub.lightActive = sub.cutterActive = sub.pumpActive = false;
    events.push({ type: 'THERMAL_TRIP' });
  } else sub.heat = clamp(sub.heat + heatRate * dt, 16, 112);
  const voltage = 0.35 + 0.65 * Math.min(1, sub.battery / (stats.maxBattery * 0.18));
  sub.cabinPower = sub.thermalTrip > 0 ? 0.15 : Math.min(voltage, sub.cabinPower + 2 * dt);
  sub.oxygen = clamp(sub.oxygen + (atDock ? 9 : -100 / 360) * dt, 0, 100);
}

export function stepSubsystems(sub, world, input, stats, env, acoustics, creatures, dt, events) {
  if (sub.destroyed) return;
  sub.empCooldown = sub.empCooldown <= dt + 1e-12 ? 0 : sub.empCooldown - dt;
  for (const wave of sub.empWaves) {
    wave.age += dt;
    wave.radius = Math.min(1, wave.age / wave.maxAge) * wave.maxRadius;
  }
  sub.empWaves = sub.empWaves.filter(wave => wave.age < wave.maxAge - 1e-12);
  for (const buoy of sub.activeBeacons) buoy.age += dt;
  sub.depthMeters = Math.max(0, sub.y / PX_PER_METER);
  sub.pressureBar = 1 + sub.depthMeters / 10;
  sub.crushRatio = sub.depthMeters / stats.crushDepth;
  reactor(sub, input, stats, { ...env, pinging: acoustics.pingSpike > 0 }, dt, events);
  pressureHull(sub, stats, dt, events);
  sub.impactClock = Math.max(0, sub.impactClock - dt);
  if (env.impactSpeed > 48 && !sub.impactClock) {
    const intensity = clamp(env.impactSpeed / 230, 0, 1);
    damage(sub, (env.impactSpeed - 48) * 0.055, 'HULL_BREACHED');
    events.push({ type: 'HULL_IMPACT', intensity, depth: sub.depthMeters });
    sub.impactClock = 0.32;
  }
  sub.reelingLoot = sub.reelingLoot.filter(item => {
    item.age += dt;
    if (item.age >= item.maxAge) {
      events.push({ type: 'REEL_LOCK', kind: item.kind });
      return false;
    }
    const t = (item.age / item.maxAge) ** 2;
    item.x = item.startX + (sub.x - item.startX) * t;
    item.y = item.startY + (sub.y - item.startY) * t;
    return true;
  });
  mine(sub, world, creatures, stats, acoustics, dt, events);
  if (input.wantDecoy) launchFlare(sub, input.aimAngle ?? sub.aimAngle, events);
  for (const d of sub.activeDecoys) {
    const drag = Math.exp(-0.62 * dt);
    d.vx *= drag;
    d.vy = d.vy * drag + 8 * dt;
    moveCircle(d, world, dt, 0.24);
    d.remaining -= dt;
  }
  sub.activeDecoys = sub.activeDecoys.filter(d => d.remaining > 1e-9);
  detectLoss(sub, events);
}
