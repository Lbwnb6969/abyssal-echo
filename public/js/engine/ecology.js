import { CREATURE_TYPES, clamp, createRng } from './constants.js';
import { emitLeviathanWave, emitNoiseEvent, receivedDb } from './acoustics.js';
import { hasLineOfSight, isPointInFloodlight } from './lighting.js';
import { currentAt, moveCircle, ventStrengthAt } from './physics.js';

const counts = { JELLY: 24, STALKER: 10, EEL_SWARM: 8, LEVIATHAN: 5, MIMIC: 6 };
const vesselSignals = new Set(['sub', 'sonar', 'emp', 'ballast', 'jettison']);
const veilWorlds = new WeakMap();

export function spawnEcology(world) {
  const rng = createRng(String(world.seed) + '/fauna');
  const creatures = [];
  const population = { ...counts, JELLY: Math.round(counts.JELLY * (world.seaState?.jellyMult ?? 1)),
    SIPHONOPHORE: 5 + Math.floor(createRng(String(world.seed) + '/veils')() * 2) };
  for (const [type, count] of Object.entries(population)) {
    const def = CREATURE_TYPES[type];
    for (let i = 0; i < count; i++) {
      // Stratified depth sampling keeps each species spread along the dive.
      const depth = def.minDepth + (i + rng()) / count * (def.maxDepth - def.minDepth);
      const minRow = Math.ceil(def.minDepth * 10 / world.cellSize - 0.5);
      const maxRow = Math.floor(def.maxDepth * 10 / world.cellSize - 0.5);
      const row = clamp(Math.floor(depth * 10 / world.cellSize), minRow, maxRow);
      const y = (row + 0.5) * world.cellSize;
      const open = [];
      for (let col = 1; col < world.cols - 1; col++) {
        const x = (col + 0.5) * world.cellSize;
        if (!world.isSolid(x, y) && !world.sampleCollision(x, y, def.radius + (type === 'SIPHONOPHORE' ? 10 : 7)).collided) open.push(x);
      }
      const x = open[Math.floor(rng() * open.length)];
      const phase = rng() * Math.PI * 2;
      const c = { id: type + '-' + i, type, x, y, homeX: x, homeY: y, vx: 0, vy: 0, radius: def.radius,
        phase, heading: phase, state: type === 'MIMIC' ? 'disguised' : 'patrol', timer: 0, memory: 0,
        target: null, roarTimer: 2 + rng() * 6, clickTime: 0, zapTimer: 0, mimicDetected: false,
        stunTimer: 0, panicTimer: 0, tremor: 0 };
      if (type === 'JELLY' || type === 'EEL_SWARM') {
        const members = (type === 'JELLY' ? 3 : 5) + i % 3;
        c.members = Array.from({ length: members }, (_, j) => {
          const angle = phase + j * 2.399963;
          const offset = def.radius * 0.7 * Math.sqrt((j + 0.5) / members);
          return { dx: offset * Math.cos(angle), dy: offset * Math.sin(angle), phase: angle, radius: def.radius * 0.28 };
        });
      }
      if (type === 'MIMIC') Object.assign(c, { typeId: 'abyssal_crystal', isMimic: true, cut: false });
      if (type === 'SIPHONOPHORE') {
        veilWorlds.set(c, world);
        c.agitated = c.stingClock = 0;
        const strands = 6 + Math.floor(rng() * 3);
        c.tendrils = Array.from({ length: strands }, (_, j) => ({
          offset: (j / (strands - 1) - 0.5) * 60, length: 42 + rng() * 27, phase: rng() * Math.PI * 2,
        }));
      }
      if (type === 'LEVIATHAN') {
        c.segments = [];
        let previous = c;
        for (let j = 0; j < 12; j++) {
          const joint = { x: previous.x, y: previous.y, vx: -Math.cos(phase) * 15, vy: -Math.sin(phase) * 15, radius: 24 - j * 1.6 };
          moveCircle(joint, world, 1);
          c.segments.push(joint);
          previous = joint;
        }
      }
      creatures.push(c);
    }
  }
  return creatures;
}

function loudest(c, def, sub, ac, decoys, world, pilots) {
  let best = def.hearingThreshold, target = null;
  const reach = world.seaState?.acousticMult ?? 1;
  function hear(source, db, kind, pilotId) {
    const distance = Math.hypot(c.x - source.x, c.y - source.y);
    if (distance > def.sensoryRange * reach) return;
    const level = receivedDb(db, distance / reach);
    if (level <= best) return;
    best = level;
    target = { x: source.x, y: source.y, kind };
    if (pilotId !== undefined) target.pilotId = pilotId;
  }
  // The instrument includes the outgoing pulse. Its acoustic source stays
  // at the transmission coordinate even if the submarine changes course.
  if (pilots) {
    for (const p of pilots) hear(p.sub, p.pingSpike > 0 ? p.sub.continuousNoiseDb : p.sub.noiseDb, 'sub', p.id);
  } else hear(sub, ac.pingSpike > 0 ? sub.continuousNoiseDb ?? sub.noiseDb : sub.noiseDb, 'sub');
  for (const e of ac.noiseEvents) {
    if (e.kind !== 'fauna' || c.type === 'LEVIATHAN') hear(e, e.db, e.kind, e.pilotId);
  }
  for (const d of decoys) hear(d, d.db, 'decoy', d.pilotId);
  return target;
}

function remember(c, target, seconds) {
  if (target) { c.target = target; c.memory = seconds; }
  else if (c.memory <= 0) c.target = null;
}

function patrol(c) {
  return { x: c.homeX + Math.cos(c.phase * 0.24) * 105, y: c.homeY + Math.sin(c.phase * 0.34) * 88 };
}

function steer(c, world, target, speed, dt) {
  let dx = target.x - c.x, dy = target.y - c.y;
  const d = Math.max(1, Math.hypot(dx, dy));
  dx /= d; dy /= d;
  const look = Math.max(14, speed * 0.22);
  const wall = world.sampleCollision(c.x + dx * look, c.y + dy * look, c.radius + 4);
  if (wall.collided) {
    const dot = dx * wall.nx + dy * wall.ny;
    if (dot < 0) {
      dx -= dot * wall.nx; dy -= dot * wall.ny;
      if (Math.hypot(dx, dy) < 0.1) { dx += wall.ny; dy -= wall.nx; }
    }
    dx += wall.nx * 0.2; dy += wall.ny * 0.2;
  }
  const response = 1 - Math.exp(-5 * dt);
  c.vx += (dx * speed - c.vx) * response;
  c.vy += (dy * speed - c.vy) * response;
  moveCircle(c, world, dt);
  if (Math.hypot(c.vx, c.vy) > 0.1) c.heading = Math.atan2(c.vy, c.vx);
}

function spine(c, world, dt) {
  let prev = c;
  for (let j = 0; j < c.segments.length; j++) {
    const joint = c.segments[j];
    const dx = prev.x - joint.x, dy = prev.y - joint.y;
    const d = Math.hypot(dx, dy);
    const a = d > 1 ? Math.atan2(dy, dx) : c.heading;
    const reach = (d - 15) * 16;
    const swing = Math.sin(c.phase * 2.7 - j * 0.58) * 10;
    joint.vx = Math.cos(a) * reach - Math.sin(a) * swing;
    joint.vy = Math.sin(a) * reach + Math.cos(a) * swing;
    moveCircle(joint, world, dt);
    prev = joint;
  }
}

function away(c, source) {
  const dx = c.x - source.x, dy = c.y - source.y;
  if (!dx && !dy) return { x: c.x + Math.cos(c.heading), y: c.y + Math.sin(c.heading) };
  return { x: c.x + dx, y: c.y + dy };
}

function jelly(c, def, world, sub, creatures, distance, dt) {
  const predator = creatures.find(p => (p.type === 'STALKER' || p.type === 'LEVIATHAN') &&
    (p.state === 'lunge' || Math.hypot(p.vx, p.vy) > 55) && Math.hypot(p.x - c.x, p.y - c.y) < 165);
  c.panicTimer = Math.max(0, c.panicTimer - dt);
  if (predator) {
    c.panicTimer = 2.2;
    c.panicOrigin = { x: predator.x, y: predator.y };
  }
  const wake = distance < 110 && Math.hypot(sub.vx, sub.vy) > 12;
  const source = c.panicTimer ? c.panicOrigin : wake && sub;
  const flow = currentAt(world, c.x, c.y);
  c.vx += flow.currentVx * dt;
  c.vy += flow.currentVy * dt;
  for (const vent of world.vents) c.vy -= vent.force * 0.35 * ventStrengthAt(vent, c.x, c.y) * dt;
  steer(c, world, source ? away(c, source) : patrol(c), c.panicTimer ? 115 : wake ? def.attackSpeed : def.speed, dt);
}

function advanceClicks(creatures, sub, ac, dt, events, acousticMult) {
  // Resolve clicks before movement so a stalker can react on the same tick
  // regardless of creature order or the listener's distance from the click.
  const roars = events.filter(e => e.type === 'LEVIATHAN_ROAR');
  for (const c of creatures) {
    if (c.type !== 'LEVIATHAN' || c.stunTimer > 0) continue;
    c.roarTimer -= dt;
    c.clickTime = Math.max(0, c.clickTime - dt);
    if (c.roarTimer > 0) continue;
    c.roarTimer = 7 + Math.cos(c.phase);
    c.clickTime = 1.3;
    emitLeviathanWave(ac, c.x, c.y);
    const distance = Math.hypot(c.x - sub.x, c.y - sub.y);
    const roar = { type: 'LEVIATHAN_ROAR', x: c.x, y: c.y, distance, bearing: Math.atan2(c.y - sub.y, c.x - sub.x) };
    roars.push(roar);
    if (distance <= 1200 * (sub.silentRunning ? 1.5 : 1) * acousticMult) events.push(roar);
  }
  return roars;
}

function fleeLeviathan(c, creatures, roars, world, speed, dt) {
  const threat = roars.find(r => Math.hypot(c.x - r.x, c.y - r.y) <= 440) ??
    creatures.find(p => p.type === 'LEVIATHAN' && p.clickTime > 0 && !p.stunTimer && Math.hypot(c.x - p.x, c.y - p.y) <= 340);
  if (threat) {
    c.fleeOrigin = { x: threat.x, y: threat.y };
    c.state = 'flee'; c.timer = 3.2; c.memory = 0; c.target = null;
  }
  if (c.fleeOrigin && c.state === 'flee' && c.timer > 0) {
    steer(c, world, away(c, c.fleeOrigin), speed, dt);
    return true;
  }
  c.fleeOrigin = null;
  return false;
}

function huntJelly(c, creatures, ac) {
  let nearest = 180, prey;
  for (const other of creatures) {
    if (other.type !== 'JELLY') continue;
    const d = Math.hypot(other.x - c.x, other.y - c.y);
    if (d <= nearest) { nearest = d; prey = other; }
  }
  if (!prey) return;
  if (nearest < 34) {
    emitNoiseEvent(ac, { x: c.x, y: c.y, db: 74, kind: 'fauna', remaining: 0.3 });
    c.state = 'cooldown'; c.timer = 1.6;
  } else c.target = { x: prey.x, y: prey.y, kind: 'jelly' };
}

function targetsPilot(c) {
  return vesselSignals.has(c.target?.kind) || c.target?.kind === 'decoy' || c.target?.pilotId !== undefined;
}

function hunter(c, def, sub, world, light, ac, decoys, distance, dt, events, creatures, roars,
    sensed = loudest(c, def, sub, ac, decoys, world), pilotId) {
  const stalker = c.type === 'STALKER';
  if (stalker && fleeLeviathan(c, creatures, roars, world, def.attackSpeed, dt)) return;
  const wasAlert = targetsPilot(c);
  if (stalker && sensed?.kind !== 'decoy' && isPointInFloodlight(world, sub, light, c.x, c.y)) {
    sensed = { x: sub.x, y: sub.y, kind: 'sub' };
    if (pilotId !== undefined) sensed.pilotId = pilotId;
  }
  remember(c, sensed, c.type === 'LEVIATHAN' ? 3 : 1.5);
  if (stalker && !c.target && c.timer <= 0) huntJelly(c, creatures, ac);
  let destination = c.target ?? patrol(c), speed = def.speed;
  if (c.state === 'cooldown' && c.timer > 0) destination = patrol(c);
  else if (!c.target) c.state = 'patrol';
  else if (stalker && c.target.kind === 'decoy') {
    c.state = 'flee';
    destination = away(c, c.target);
    speed = def.attackSpeed * 0.8;
  } else {
    const near = Math.hypot(destination.x - c.x, destination.y - c.y) < 150;
    c.state = c.type === 'LEVIATHAN' || near ? 'lunge' : 'stalk';
    speed = c.state === 'lunge' ? def.attackSpeed : def.speed * 1.8;
  }
  if (!wasAlert && targetsPilot(c)) {
    events.push({ type: 'CREATURE_ALERT', creatureType: c.type, distance });
  }
  steer(c, world, destination, speed, dt);
  if (c.segments) spine(c, world, dt);
}

function eels(c, def, sub, world, ac, decoys, d, dt, events, sound = loudest(c, def, sub, ac, decoys, world), fleet = false) {
  const electric = !sub.silentRunning && sub.totalLoad > 65 && d <= def.sensoryRange;
  if (sound?.kind === 'decoy') { c.state = 'stalk'; c.target = sound; }
  else if ((sub.silentRunning && !(fleet && sound)) || (c.state === 'latched' && !electric)) {
    c.state = 'cooldown'; c.timer = 1.2; c.target = null;
  } else if (c.state === 'cooldown' && c.timer > 0) c.target = null;
  else if (electric || sound) {
    c.state = electric && d < 64 && hasLineOfSight(world, c.x, c.y, sub.x, sub.y) ? 'latched' : 'stalk';
    c.target = electric ? { kind: 'sub', x: sub.x, y: sub.y } : sound;
  } else { c.state = 'patrol'; c.target = null; }
  let destination = c.target ?? patrol(c);
  if (c.state === 'latched') {
    destination = { x: sub.x + 33 * Math.cos(c.phase * 2), y: sub.y + 33 * Math.sin(c.phase * 2) };
    sub.battery = Math.max(0, sub.battery - 2.5 * dt);
    c.zapTimer -= dt;
    if (c.zapTimer <= 0) {
      events.push({ type: 'EEL_ZAP', intensity: 0.65 });
      sub.cabinPower = Math.min(sub.cabinPower, 0.42);
      c.zapTimer = 0.8;
    }
  }
  steer(c, world, destination, c.target ? def.attackSpeed : def.speed, dt);
}

// Resolve contact before propagating sound so hunters hear the current tick's mask.
export function stepVeilContacts(creatures, world, sub, light, dt, events) {
  sub.inSiphonophore = false;
  const speed = Math.hypot(sub.vx, sub.vy);
  for (const c of creatures) {
    if (c.type !== 'SIPHONOPHORE' || c.stunTimer > 0) continue;
    const distance = Math.hypot(sub.x - c.x, sub.y - c.y);
    const inside = !sub.destroyed && distance < c.radius + sub.radius + 16;
    const calm = inside && (sub.silentRunning || (!sub.lightActive && speed < 55));
    const lit = inside && sub.lightActive && (distance <= c.radius || isPointInFloodlight(world, sub, light, c.x, c.y));
    const disturbed = inside && !calm && (speed > 65 || lit);
    if (calm) sub.inSiphonophore = sub.veilUsed = true;
    c.agitated = clamp(c.agitated + dt * (disturbed ? 1.4 : -0.9), 0, 1);
    c.stingClock = Math.max(0, c.stingClock - dt);
    if (!disturbed || c.agitated <= 0.35 || sub.hull <= 0) continue;
    sub.heat = Math.min(112, sub.heat + 6 * dt);
    sub.hull = Math.max(0, sub.hull - 3.5 * dt);
    if (!sub.hull) sub.causeOfLoss = 'PREDATOR_ATTACK';
    if (c.stingClock <= 1e-9) {
      events.push({ type: 'SIPHONOPHORE_STING', intensity: c.agitated });
      c.stingClock = 0.75;
    }
  }
  sub.veilMaskDb = sub.inSiphonophore ? 20 : 0;
}

export function stepVeilContactsMulti(creatures, pilots, dt, events) {
  for (const { sub } of pilots) sub.inSiphonophore = false;
  for (const veil of creatures) {
    if (veil.type !== 'SIPHONOPHORE' || veil.stunTimer > 0) continue;
    const disturbed = [];
    for (const pilot of pilots) {
      const { sub, lightState } = pilot;
      const d = Math.hypot(veil.x - sub.x, veil.y - sub.y);
      if (d >= veil.radius + sub.radius + 16) continue;
      const speed = Math.hypot(sub.vx, sub.vy);
      if (sub.silentRunning || (!sub.lightActive && speed < 55)) {
        sub.inSiphonophore = sub.veilUsed = true;
        continue;
      }
      const world = pilot.world ?? veilWorlds.get(veil);
      const facing = Math.cos(Math.atan2(veil.y - sub.y, veil.x - sub.x) - lightState.aimAngle);
      const lit = world ? isPointInFloodlight(world, sub, lightState, veil.x, veil.y)
        : lightState.active && d <= lightState.range && facing >= Math.cos(lightState.halfAngle);
      if (speed > 65 || (sub.lightActive && (d <= veil.radius || lit))) disturbed.push(pilot);
    }
    veil.agitated = clamp(veil.agitated + dt * (disturbed.length ? 1.4 : -0.9), 0, 1);
    veil.stingClock = Math.max(0, veil.stingClock - dt);
    if (veil.agitated <= 0.35) continue;
    for (const { sub, id } of disturbed) {
      if (sub.hull <= 0) continue;
      sub.heat = Math.min(112, sub.heat + 6 * dt);
      sub.hull = Math.max(0, sub.hull - 3.5 * dt);
      if (!sub.hull) sub.causeOfLoss = 'PREDATOR_ATTACK';
      if (veil.stingClock <= 1e-9) events.push({ type: 'SIPHONOPHORE_STING', pilotId: id, intensity: veil.agitated });
    }
    if (disturbed.length && veil.stingClock <= 1e-9) veil.stingClock = 0.75;
  }
  for (const { sub } of pilots) sub.veilMaskDb = sub.inSiphonophore ? 20 : 0;
}

export function stepEcology(creatures, world, sub, lightState, ac, decoys, stats, dt, events) {
  const roars = advanceClicks(creatures, sub, ac, dt, events, world.seaState?.acousticMult ?? 1);
  stepActors(creatures, world, sub, lightState, ac, decoys, dt, events, roars);
}

function nearest(c, pilots, accepts = () => true) {
  let best = Infinity, result;
  for (const pilot of pilots) {
    const d = Math.hypot(c.x - pilot.sub.x, c.y - pilot.sub.y);
    if (d < best && accepts(pilot, d)) { result = pilot; best = d; }
  }
  return result;
}

function selectListener(c, def, pilots, world, sound) {
  const owner = pilots.find(p => p.id === sound?.pilotId);
  let target;
  if (c.type === 'STALKER' && sound?.kind !== 'decoy') {
    target = nearest(c, pilots, p => isPointInFloodlight(world, p.sub, p.lightState, c.x, c.y));
  } else if (c.type === 'EEL_SWARM' && sound?.kind !== 'decoy') {
    target = nearest(c, pilots, (p, d) => !p.sub.silentRunning && p.sub.totalLoad > 65 && d <= def.sensoryRange);
  } else if (c.type === 'MIMIC') {
    target = pilots.find(p => c.cut && p.sub.cutterTarget?.id === c.id) ??
      nearest(c, pilots, (p, d) => d < def.sensoryRange && hasLineOfSight(world, c.x, c.y, p.sub.x, p.sub.y));
  } else if (c.type === 'JELLY') {
    target = nearest(c, pilots, (p, d) => d < 110 && Math.hypot(p.sub.vx, p.sub.vy) > 12);
  }
  return target ?? owner ?? nearest(c, pilots);
}

export function stepEcologyMulti(creatures, world, pilots, ac, decoys, dt, events) {
  if (!pilots.length) return;
  const reach = world.seaState?.acousticMult ?? 1;
  const roars = advanceClicks(creatures, pilots[0].sub, ac, dt, [], reach);
  for (const roar of roars) for (const { id, sub } of pilots) {
    const dx = roar.x - sub.x, dy = roar.y - sub.y, distance = Math.hypot(dx, dy);
    if (distance <= 1200 * reach * (sub.silentRunning ? 1.5 : 1)) {
      events.push({ ...roar, pilotId: id, distance, bearing: Math.atan2(dy, dx) });
    }
  }
  stepActors(creatures, world, null, null, ac, decoys, dt, events, roars, pilots);
}

function stepActors(creatures, world, sub, lightState, ac, decoys, dt, events, roars, pilots) {
  for (const c of creatures) {
    const def = CREATURE_TYPES[c.type];
    let pilot, sound;
    if (pilots) {
      if (['LEVIATHAN', 'STALKER', 'EEL_SWARM'].includes(c.type)) sound = loudest(c, def, null, ac, decoys, world, pilots);
      pilot = selectListener(c, def, pilots, world, sound);
      ({ sub, lightState } = pilot);
    }
    const before = events.length;
    const d = Math.hypot(c.x - sub.x, c.y - sub.y);
    c.phase += dt;
    c.timer = Math.max(0, c.timer - dt);
    c.memory = Math.max(0, c.memory - dt);
    if (c.stunTimer > 0) {
      c.stunTimer = Math.max(0, c.stunTimer - dt);
      const drag = Math.exp(-3 * dt);
      c.vx *= drag;
      c.vy *= drag;
      moveCircle(c, world, dt);
      if (c.segments) spine(c, world, dt);
      continue;
    }
    if (c.type === 'SIPHONOPHORE') {
      steer(c, world, patrol(c), def.speed, dt);
    } else if (c.type === 'JELLY') {
      jelly(c, def, world, sub, creatures, d, dt);
    } else if (c.type === 'EEL_SWARM') {
      eels(c, def, sub, world, ac, decoys, d, dt, events, sound, !!pilots);
    } else if (c.type === 'MIMIC') {
      c.tremor = c.state === 'disguised' ? clamp(1 - d / 210, 0, 1) : 0;
      if (c.state === 'disguised') {
        if (!c.cut && (d >= def.sensoryRange || !hasLineOfSight(world, c.x, c.y, sub.x, sub.y))) continue;
        events.push({ type: 'CREATURE_ALERT', creatureType: c.type, distance: d });
        c.state = 'lunge'; c.timer = 1.4; c.tremor = 0;
        c.target = { x: sub.x, y: sub.y, kind: 'sub' };
      }
      if (c.timer <= 0) {
        c.state = 'patrol';
        if (d < def.sensoryRange) { c.state = 'lunge'; c.target = { x: sub.x, y: sub.y, kind: 'sub' }; c.timer = 1; }
      }
      steer(c, world, c.state === 'lunge' ? c.target : patrol(c), c.state === 'lunge' ? def.attackSpeed : def.speed, dt);
    } else hunter(c, def, sub, world, lightState, ac, decoys, d, dt, events, creatures, roars, sound, pilot?.id);
    if (pilot) for (let i = before; i < events.length; i++) events[i].pilotId = pilot.id;

    if (pilots && c.state === 'lunge') {
      const contact = nearest(c, pilots, (p, dist) => p.sub.hull > 0 && dist <= c.radius + p.sub.radius);
      if (!contact) continue;
      pilot = contact;
      sub = contact.sub;
    }
    if (c.state === 'lunge' && (vesselSignals.has(c.target?.kind) || (pilots && c.target?.pilotId !== undefined)) &&
        Math.hypot(c.x - sub.x, c.y - sub.y) <= c.radius + sub.radius && sub.hull > 0) {
      sub.hull = Math.max(0, sub.hull - def.damage);
      if (sub.hull === 0) sub.causeOfLoss = 'PREDATOR_ATTACK';
      events.push({ type: 'HULL_IMPACT', intensity: def.damage / 35, depth: sub.depthMeters });
      if (pilot) events.at(-1).pilotId = pilot.id;
      c.state = 'cooldown'; c.timer = 2.6;
    }
  }
}
