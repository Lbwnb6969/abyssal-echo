import { clamp } from './constants.js';
import { segmentFraction } from './terrain.js';

// One Morse unit per dot, three per dash, seven between transmissions.
const SOS_UNITS = '10101' + '000' + '11101110111' + '000' + '10101' + '0000000';
export const sosPulseAt = time => SOS_UNITS[Math.floor(time / 0.14 + 1e-8) % SOS_UNITS.length] === '1';

const ECHO_LIFE = 4.8;
export function createAcousticsState() {
  return { waves: [], echoSegments: [], echoBlips: [], bearings: [], noiseEvents: [], events: [],
    listenTime: 0, leviathanWaves: [], noiseHistory: [], cooldown: 0, pingSpike: 0, sequence: 0 };
}

export function emitLeviathanWave(acoustics, x, y) {
  acoustics.leviathanWaves.push({ id: ++acoustics.sequence, x, y, radius: 18, maxRadius: 720, alpha: 1 });
}

export function emitNoiseEvent(acoustics, event) {
  acoustics.noiseEvents.push({ kind: 'noise', remaining: 0.2, ...event });
}

export function triggerSonarPing(acoustics, sub, stats, world) {
  if (acoustics.cooldown > 0 || sub.thermalTrip > 0 || sub.battery < 1 || sub.powerAlloc.sonar <= 0 || sub.destroyed) return false;
  const gain = Math.sqrt(sub.powerAlloc.sonar / 50);
  const range = stats.sonarRange * gain * (world.seaState?.acousticMult ?? 1);
  const { x, y } = sub;
  const contacts = [];
  function add(object, kind, dx, dy) {
    const distance = Math.hypot(dx, dy);
    if (distance <= range) contacts.push({ object, kind, distance });
  }
  for (const s of world.getSegmentsInBounds(x - range, y - range, x + range, y + range)) {
    const t = segmentFraction(s, x, y);
    add(s, 'terrain', s.x1 + t * (s.x2 - s.x1) - x, s.y1 + t * (s.y2 - s.y1) - y);
  }
  for (const node of world.nodes) if (!node.harvested) add(node, node.kind, node.x - x, node.y - y);
  for (const landmark of world.landmarks ?? []) add(landmark, 'landmark', landmark.x - x, landmark.y - y);
  for (const vent of world.vents ?? []) add(vent, 'vent', vent.x - x, vent.y - y);
  for (const wreck of world.wrecks) add(wreck, 'wreck', wreck.x - x, wreck.y - y);
  for (const v of world.vaults ?? []) if (!v.opened) add(v, 'vault', v.x - x, v.y - y);
  for (const b of sub.activeBeacons ?? []) add(b, 'beacon', b.x - x, b.y - y);
  contacts.sort((a, b) => a.distance - b.distance);
  acoustics.waves.push({ id: ++acoustics.sequence, x, y, range, radius: 0, contacts, cursor: 0, heard: new Set() });
  acoustics.cooldown = stats.sonarCooldown / gain;
  acoustics.pingSpike = 0.22;
  sub.battery -= 1;
  acoustics.events.push({ type: 'SONAR_PING', x, y, range, db: 118 });
  emitNoiseEvent(acoustics, { x, y, db: 118 - maskingDb(sub, sub.ventMaskDb), kind: 'sonar', remaining: 0.22 });
  return true;
}

function decayEchoes(list, dt) {
  let count = 0;
  for (const echo of list) {
    echo.remaining -= dt;
    if (echo.remaining <= 0) continue;
    const t = echo.remaining / ECHO_LIFE;
    echo.alpha = t * t * (3 - 2 * t);
    list[count++] = echo;
  }
  list.length = count;
}

function deposit(ac, sub, object, kind, distance, hostile) {
  const fade = { remaining: ECHO_LIFE, alpha: 1 };
  if (kind === 'terrain') {
    ac.echoSegments.push({ ...object, ...fade });
  } else {
    ac.echoBlips.push({ id: object.id, x: object.x, y: object.y, kind, isHostile: hostile, ...fade });
    ac.events.push({ type: 'SONAR_ECHO_RETURN', distance, kind, isHostile: hostile,
      bearing: Math.atan2(object.y - sub.y, object.x - sub.x) });
  }
}

function sweep(ac, sub, creatures, stats, dt, receiverForWave) {
  for (const wave of ac.waves) {
    const receiver = receiverForWave?.(wave);
    const listener = receiver?.sub ?? sub;
    const before = ac.events.length;
    const previous = wave.radius;
    wave.radius = Math.min(wave.range, previous + 560 * dt);
    while (wave.cursor < wave.contacts.length && wave.contacts[wave.cursor].distance <= wave.radius) {
      const c = wave.contacts[wave.cursor++];
      if (!c.object.harvested && !c.object.opened) deposit(ac, listener, c.object, c.kind, c.distance, false);
    }
    for (const c of creatures) {
      if (wave.heard.has(c.id)) continue;
      const d = Math.hypot(c.x - wave.x, c.y - wave.y);
      if (d - c.radius > wave.radius || d + c.radius < previous) continue;
      wave.heard.add(c.id);
      if (c.type === 'MIMIC' && (receiver?.stats ?? stats).detectMimics) c.mimicDetected = true;
      const masked = c.state === 'disguised' && !c.mimicDetected;
      deposit(ac, listener, c, masked ? 'salvage' : c.type, d, !masked && c.type !== 'JELLY' && c.type !== 'SIPHONOPHORE');
    }
    if (receiver) for (let i = before; i < ac.events.length; i++) ac.events[i].pilotId = receiver.id;
  }
  ac.waves = ac.waves.filter(w => w.radius < w.range);
}

// Receiver level in game dB, referenced to 24 px (~one hull radius).
export function receivedDb(db, distance) {
  return db - 20 * Math.log10(1 + distance / 24) - distance * 0.012;
}

function listen(sub, world, creatures, decoys, time) {
  const bearings = [];
  function source(obj, range, kind, label, details = {}) {
    const dx = obj.x - sub.x, dy = obj.y - sub.y, distance = Math.hypot(dx, dy);
    const reach = range * (sub.silentRunning ? 1.5 : 1) * (world.seaState?.acousticMult ?? 1);
    if (distance <= reach) bearings.push({ angle: Math.atan2(dy, dx), strength: 1 - distance / reach, kind, distance, label, ...details });
  }
  const wreck = world.landmarks?.find(l => l.kind === 'predecessor_b07');
  if (wreck) source(wreck, 850, 'sos', 'B-07 · ... --- ...', { pulse: sosPulseAt(time) });
  for (const vent of world.vents) source(vent, 580, 'vent', 'Thermal vent');
  for (const n of world.nodes) if (n.kind === 'relic' && !n.harvested) source(n, 360, 'relic', n.name);
  for (const n of world.nodes) if (n.kind === 'choir_heart' && !n.harvested) source(n, 900, 'choir', 'Abyssal Choir');
  for (const b of sub.activeBeacons ?? []) source(b, 1400, 'beacon', 'Relay buoy');
  for (const c of creatures) {
    if (c.type === 'JELLY') continue;
    if (c.type === 'SIPHONOPHORE') source(c, 260, 'veil', 'Siphonophore veil');
    else if (c.state === 'disguised') source(c, 175, 'harmonic', 'Irregular harmonic');
    else if (c.type === 'LEVIATHAN' && c.clickTime > 0) source(c, 1200, 'leviathan_ping', 'Low-frequency click');
    else source(c, c.type === 'LEVIATHAN' ? 600 : 330, 'predator', c.type);
  }
  for (const flare of decoys) source(flare, 650, 'decoy', 'Acoustic flare');
  return bearings;
}

function maskingDb(sub, ventMaskDb) {
  return (ventMaskDb ?? 0) + (sub.veilMaskDb ?? 0) + (sub.seismicMaskDb ?? 0);
}

export function stepAcousticWaves(ac, sub, creatures, stats, dt, receiverForWave) {
  decayEchoes(ac.echoSegments, dt);
  decayEchoes(ac.echoBlips, dt);
  sweep(ac, sub, creatures, stats, dt, receiverForWave);
  ac.leviathanWaves = ac.leviathanWaves.filter(wave => {
    wave.radius += 480 * dt;
    wave.alpha = clamp(1 - wave.radius / wave.maxRadius, 0, 1);
    return wave.radius < wave.maxRadius;
  });
}

export function stepAcousticReceiver(ac, sub, world, creatures, decoys, stats, env, dt) {
  const propulsion = sub.throttle * (12 + 40 * Math.min(1, sub.powerAlloc.thrust / 60)) * stats.noiseMult;
  const machinery = 5 + propulsion + sub.totalLoad * 0.045 + (sub.lightActive ? 6 : 0)
    + (sub.cutterActive ? stats.cutterNoise : 0) + (sub.pumpActive ? 12 : 0);
  let db = sub.silentRunning ? 4 + Math.min(4, machinery * 0.045) : machinery;
  if (sub.cuttingVault) db = Math.max(db, 88);
  if (sub.scrapeIntensity > 0.01 || env.impactSpeed > 32) {
    db = Math.max(db, 65 + 30 * Math.min(1, Math.max(sub.scrapeIntensity, (env.impactSpeed ?? 0) / 160)));
  }
  sub.seismicMaskDb = 18 * (sub.seismicIntensity ?? 0);
  const mask = maskingDb(sub, env.ventMaskDb);
  sub.continuousNoiseDb = clamp(db - mask, 0, 130);
  sub.noiseDb = sub.continuousNoiseDb;
  if (ac.pingSpike > 0) sub.noiseDb = Math.max(sub.noiseDb, 118 - mask);
  ac.listenTime += dt;
  ac.bearings = listen(sub, world, creatures, decoys, ac.listenTime);
  ac.noiseHistory.push({ db: sub.noiseDb + sub.seismicMaskDb * 0.45, spike: ac.pingSpike > 0 ? 1 : 0,
    predator: ac.bearings.some(b => b.kind === 'leviathan_ping') ? 1 : 0 });
  if (ac.noiseHistory.length > 64) ac.noiseHistory.shift();
  ac.cooldown = Math.max(0, ac.cooldown - dt);
  ac.pingSpike = Math.max(0, ac.pingSpike - dt);
}

export function ageNoiseEvents(ac, dt) {
  for (const source of ac.noiseEvents) source.remaining -= dt;
  ac.noiseEvents = ac.noiseEvents.filter(s => s.remaining > 0);
}

export function stepAcoustics(ac, sub, world, creatures, decoys, stats, env, dt) {
  stepAcousticWaves(ac, sub, creatures, stats, dt);
  stepAcousticReceiver(ac, sub, world, creatures, decoys, stats, env, dt);
  ageNoiseEvents(ac, dt);
}
