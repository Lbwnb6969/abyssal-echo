import { CREATURE_TYPES, clamp, createRng } from './constants.js';
import { receivedDb } from './acoustics.js';
import { hasLineOfSight, isPointInFloodlight } from './lighting.js';
import { moveCircle } from './physics.js';

const counts = { JELLY: 24, STALKER: 10, EEL_SWARM: 8, LEVIATHAN: 5, MIMIC: 6 };

export function spawnEcology(world) {
  const rng = createRng(String(world.seed) + '/fauna');
  const creatures = [];
  for (const [type, count] of Object.entries(counts)) {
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
        if (!world.isSolid(x, y) && !world.sampleCollision(x, y, def.radius + 7).collided) open.push(x);
      }
      const x = open[Math.floor(rng() * open.length)];
      const phase = rng() * Math.PI * 2;
      const c = { id: type + '-' + i, type, x, y, homeX: x, homeY: y, vx: 0, vy: 0, radius: def.radius,
        phase, heading: phase, state: type === 'MIMIC' ? 'disguised' : 'patrol', timer: 0, memory: 0,
        target: null, roarTimer: 2 + rng() * 6, clickTime: 0, zapTimer: 0, mimicDetected: false };
      if (type === 'JELLY' || type === 'EEL_SWARM') {
        const members = (type === 'JELLY' ? 3 : 5) + i % 3;
        c.members = Array.from({ length: members }, (_, j) => {
          const angle = phase + j * 2.399963;
          const offset = def.radius * 0.7 * Math.sqrt((j + 0.5) / members);
          return { dx: offset * Math.cos(angle), dy: offset * Math.sin(angle), phase: angle, radius: def.radius * 0.28 };
        });
      }
      if (type === 'MIMIC') Object.assign(c, { typeId: 'abyssal_crystal', isMimic: true, cut: false });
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

function loudest(c, def, sub, ac, decoys) {
  let best = def.hearingThreshold, target = null;
  function hear(source, db, kind) {
    const distance = Math.hypot(c.x - source.x, c.y - source.y);
    if (distance > def.sensoryRange) return;
    const level = receivedDb(db, distance);
    if (level <= best) return;
    best = level;
    target = { x: source.x, y: source.y, kind };
  }
  // The instrument includes the outgoing pulse. Its acoustic source stays
  // at the transmission coordinate even if the submarine changes course.
  hear(sub, ac.pingSpike > 0 ? sub.continuousNoiseDb ?? sub.noiseDb : sub.noiseDb, 'sub');
  for (const e of ac.noiseEvents) hear(e, e.db, e.kind);
  for (const d of decoys) hear(d, d.db, 'decoy');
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

function hunter(c, def, sub, world, light, ac, decoys, distance, dt, events) {
  const previousState = c.state;
  let sensed = loudest(c, def, sub, ac, decoys);
  if (c.type === 'STALKER' && sensed?.kind !== 'decoy' && isPointInFloodlight(world, sub, light, c.x, c.y)) {
    sensed = { x: sub.x, y: sub.y, kind: 'sub' };
  }
  if (c.type === 'LEVIATHAN') {
    c.roarTimer -= dt;
    c.clickTime = Math.max(0, c.clickTime - dt);
    if (c.roarTimer <= 0) {
      c.roarTimer = 7 + Math.cos(c.phase);
      c.clickTime = 1.3;
      if (distance <= 1200 * (sub.silentRunning ? 1.5 : 1)) {
        events.push({ type: 'LEVIATHAN_ROAR', distance, bearing: Math.atan2(c.y - sub.y, c.x - sub.x) });
      }
    }
  }
  remember(c, sensed, c.type === 'LEVIATHAN' ? 3 : 1.5);
  let destination = c.target ?? patrol(c), speed = def.speed;
  if (c.state === 'cooldown' && c.timer > 0) destination = patrol(c);
  else if (!c.target) c.state = 'patrol';
  else if (c.type === 'STALKER' && c.target.kind === 'decoy') {
    c.state = 'flee';
    destination = { x: 2 * c.x - c.target.x, y: 2 * c.y - c.target.y };
    speed = def.attackSpeed * 0.8;
  } else {
    const near = Math.hypot(destination.x - c.x, destination.y - c.y) < 150;
    c.state = c.type === 'LEVIATHAN' || near ? 'lunge' : 'stalk';
    speed = c.state === 'lunge' ? def.attackSpeed : def.speed * 1.8;
  }
  if (previousState === 'patrol' && c.target) events.push({ type: 'CREATURE_ALERT', creatureType: c.type, distance });
  steer(c, world, destination, speed, dt);
  if (c.segments) spine(c, world, dt);
}

function eels(c, def, sub, world, ac, decoys, d, dt, events) {
  const sound = loudest(c, def, sub, ac, decoys);
  const electric = !sub.silentRunning && sub.totalLoad > 65 && d <= def.sensoryRange;
  if (sound?.kind === 'decoy') { c.state = 'stalk'; c.target = sound; }
  else if (sub.silentRunning || (c.state === 'latched' && !electric)) {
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
    if (c.zapTimer <= 0) { events.push({ type: 'EEL_ZAP', intensity: 0.65 }); c.zapTimer = 0.8; }
  }
  steer(c, world, destination, c.target ? def.attackSpeed : def.speed, dt);
}

export function stepEcology(creatures, world, sub, lightState, ac, decoys, stats, dt, events) {
  for (const c of creatures) {
    const def = CREATURE_TYPES[c.type];
    const d = Math.hypot(c.x - sub.x, c.y - sub.y);
    c.phase += dt;
    c.timer = Math.max(0, c.timer - dt);
    c.memory = Math.max(0, c.memory - dt);
    if (c.type === 'JELLY') {
      const wake = d < 110 && Math.hypot(sub.vx, sub.vy) > 12;
      const target = wake ? { x: 2 * c.x - sub.x, y: 2 * c.y - sub.y } : patrol(c);
      steer(c, world, target, wake ? def.attackSpeed : def.speed, dt);
    } else if (c.type === 'EEL_SWARM') {
      eels(c, def, sub, world, ac, decoys, d, dt, events);
    } else if (c.type === 'MIMIC') {
      if (c.state === 'disguised') {
        if (!c.cut && (d >= def.sensoryRange || !hasLineOfSight(world, c.x, c.y, sub.x, sub.y))) continue;
        events.push({ type: 'CREATURE_ALERT', creatureType: c.type, distance: d });
        c.state = 'lunge'; c.timer = 1.4;
        c.target = { x: sub.x, y: sub.y, kind: 'sub' };
      }
      if (c.timer <= 0) {
        c.state = 'patrol';
        if (d < def.sensoryRange) { c.state = 'lunge'; c.target = { x: sub.x, y: sub.y, kind: 'sub' }; c.timer = 1; }
      }
      steer(c, world, c.state === 'lunge' ? c.target : patrol(c), c.state === 'lunge' ? def.attackSpeed : def.speed, dt);
    } else hunter(c, def, sub, world, lightState, ac, decoys, d, dt, events);

    if (c.state === 'lunge' && c.target?.kind !== 'decoy' && Math.hypot(c.x - sub.x, c.y - sub.y) <= c.radius + sub.radius && sub.hull > 0) {
      sub.hull = Math.max(0, sub.hull - def.damage);
      if (sub.hull === 0) sub.causeOfLoss = 'PREDATOR_ATTACK';
      events.push({ type: 'HULL_IMPACT', intensity: def.damage / 35, depth: sub.depthMeters });
      c.state = 'cooldown'; c.timer = 2.6;
    }
  }
}
