import test from 'node:test';
import assert from 'node:assert/strict';
import { CREATURE_TYPES, DEFAULT_UPGRADES, DOCK_ZONE, FIXED_DT as dt, RELIC_DEFS, SALVAGE_TYPES,
  UPGRADE_DEFS, createRng, getStratumAtDepth, getUpgradeStats } from '../public/js/engine/constants.js';
import { generateWorld } from '../public/js/engine/world.js';
import { stepSubmarinePhysics } from '../public/js/engine/physics.js';
import { computeFloodlightPolygon, isPointInFloodlight } from '../public/js/engine/lighting.js';
import { createAcousticsState, stepAcoustics } from '../public/js/engine/acoustics.js';
import { createSubmarineState, stepSubsystems } from '../public/js/engine/subsystems.js';
import { spawnEcology, stepEcology } from '../public/js/engine/ecology.js';
import { AbyssSimulation } from '../public/js/engine/simulation.js';

const stats = getUpgradeStats();
const close = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, a + ' should equal ' + b);
const has = (events, type) => events.some(e => e.type === type);
function ticks(sim, count) {
  const events = [];
  for (let i = 0; i < count; i++) events.push(...sim.step(dt));
  return events;
}
function pressureStep(sub, world, count) {
  const ac = createAcousticsState(), events = [];
  for (let i = 0; i < count; i++) stepSubsystems(sub, world, {}, stats, {}, ac, [], dt, events);
  return events;
}

// Flood-fill circle-clear cell centers. Check edge midpoints too: the hull
// protrudes beyond a cell even when centered, particularly at rock corners.
function reachableDepth(w) {
  const start = Math.floor(DOCK_ZONE.y / 40) * w.cols + Math.floor(DOCK_ZONE.x / 40);
  const queue = [start], visited = new Uint8Array(w.grid.length);
  visited[start] = 1;
  let deepest = 0;
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k], x = (i % w.cols + 0.5) * 40, y = (Math.floor(i / w.cols) + 0.5) * 40;
    deepest = Math.max(deepest, y / 10);
    for (const [di, dx, dy] of [[1, 40, 0], [-1, -40, 0], [w.cols, 0, 40], [-w.cols, 0, -40]]) {
      const j = i + di;
      if (j < 0 || j >= visited.length || visited[j] || w.isSolid(x + dx, y + dy)) continue;
      if (w.sampleCollision(x + dx, y + dy, 22).collided || w.sampleCollision(x + dx / 2, y + dy / 2, 22).collided) continue;
      visited[j] = 1;
      queue.push(j);
    }
  }
  return deepest;
}

test('seeded terrain, placements and radius-clear route past 1610 m', () => {
  const a = generateWorld(917), b = generateWorld(917);
  for (const key of ['grid', 'segments', 'vents', 'nodes', 'wrecks', 'flora']) assert.deepEqual(a[key], b[key]);
  assert.notDeepEqual(generateWorld(918).grid, a.grid);
  for (const seed of [0, 1, 42, 917, 0xffffffff, 'daily-2026-12-02']) {
    const w = generateWorld(seed);
    assert.ok(w.grid instanceof Uint8Array);
    assert.deepEqual([w.cols, w.rows, w.cellSize, w.grid.length], [60, 413, 40, 60 * 413]);
    assert.ok(reachableDepth(w) >= 1610, 'sealed route for ' + seed);
    for (let y = 30; y < 280; y += 20) for (let x = 1090; x <= 1310; x += 20) assert.ok(!w.sampleCollision(x, y, 22).collided);
    assert.ok(w.vents.length >= 14 && w.vents.length <= 22);
    assert.ok(w.wrecks.length >= 10 && w.wrecks.length <= 14);
    for (const v of w.vents) {
      assert.equal(w.isSolid(v.x, v.y - 1), false);
      assert.equal(w.isSolid(v.x, v.y + 1), true);
    }
    const relics = w.nodes.filter(n => n.kind === 'relic');
    assert.equal(relics.length, 6);
    assert.equal(new Set(relics.map(n => n.typeId)).size, 6);
    assert.ok(w.nodes.length - 6 >= 55 && w.nodes.length - 6 <= 75);
    for (const n of w.nodes) {
      assert.ok(n.y / 10 >= n.minDepth && n.y / 10 <= n.maxDepth);
      assert.ok(!w.sampleCollision(n.x, n.y, n.radius).collided);
      assert.ok(w.sampleSignedDistance(n.x, n.y).distance <= n.radius + 4);
      assert.ok(w.nodes.every(other => other === n || Math.hypot(n.x - other.x, n.y - other.y) >= n.radius + other.radius));
    }
    const bounds = [680, 4190, 1620, 4660];
    assert.deepEqual(new Set(w.getSegmentsInBounds(...bounds)), new Set(w.segments.filter(s =>
      s.x2 >= bounds[0] && s.y2 >= bounds[1] && s.x1 <= bounds[2] && s.y1 <= bounds[3])));
  }
});

test('upgrade tiers, early haul, depth bands and named relic atlas', () => {
  assert.equal(Object.keys(DEFAULT_UPGRADES).length, 7);
  assert.deepEqual(RELIC_DEFS.map(r => r.atlasIndex), [0, 1, 2, 3, 4, 5]);
  assert.equal(new Set(SALVAGE_TYPES.map(s => s.id)).size, 7);
  assert.deepEqual([0, 350, 750, 1200, 1650].map(d => getStratumAtDepth(d).id), [1, 2, 3, 4, 4]);
  for (const def of Object.values(UPGRADE_DEFS)) {
    assert.equal(def.stats.length, 4);
    assert.ok(def.costs[1] >= 150 && def.costs[1] <= 350);
  }
  assert.equal(stats.crushDepth, 420);
  assert.equal(getUpgradeStats({ hull: 4 }).crushDepth, 1680);
  assert.equal(getUpgradeStats({ sonar: 2 }).detectMimics, true);
  close(createRng(1)(), 0.6270739405881613);
});

test('hydrodynamics preserve inertia, penalize mass and slide a full hull against rock', () => {
  const w = generateWorld(72);
  const light = createSubmarineState(), heavy = createSubmarineState({}, { cargoMass: 65 });
  for (const sub of [light, heavy]) stepSubmarinePhysics(sub, w, { moveX: 1 }, stats, {}, dt);
  assert.ok(light.vx > heavy.vx && heavy.vx > 0);
  const previous = light.vx;
  stepSubmarinePhysics(light, w, {}, stats, {}, dt);
  assert.ok(light.vx > 0 && light.vx < previous);
  const dry = createSubmarineState(), wet = createSubmarineState({}, { bilgeWater: 30 });
  for (const sub of [dry, wet]) stepSubmarinePhysics(sub, w, {}, stats, {}, dt);
  assert.equal(dry.vy, 0);
  assert.ok(wet.vy > 0);
  assert.equal(wet.totalMass, stats.baseMass + 48);
  const wall = w.segments.find(s => s.nx === -1 && s.y1 > 300 && !w.sampleCollision(s.x1 - 32, s.y1 + 20, 22).collided);
  const sub = createSubmarineState({}, { x: wall.x1 - 23, y: wall.y1 + 20, vx: 155, vy: 48 });
  const contact = stepSubmarinePhysics(sub, w, {}, stats, {}, dt);
  assert.ok(contact.impactSpeed > 100 && contact.scrapeIntensity > 0 && sub.vy > 0);
  for (let i = 0; i < 180; i++) {
    stepSubmarinePhysics(sub, w, { moveX: 1, moveY: 0.25 }, stats, {}, dt);
    assert.ok(!w.sampleCollision(sub.x, sub.y, sub.radius).collided);
  }
});

test('floor-anchored vent simultaneously lifts, heats and masks a submarine', () => {
  const w = generateWorld(9);
  const v = w.vents.find(v => !w.sampleCollision(v.x, v.y - 32, 22).collided);
  const sub = createSubmarineState({}, { x: v.x, y: v.y - 32 });
  const ac = createAcousticsState();
  const env = stepSubmarinePhysics(sub, w, {}, stats, {}, dt);
  assert.ok(sub.vy < 0 && env.inVent && env.ventMaskDb > 20);
  stepSubsystems(sub, w, {}, stats, env, ac, [], dt, []);
  assert.ok(sub.heat > 24);
  stepAcoustics(ac, sub, w, [], [], stats, {}, dt);
  const unmasked = sub.noiseDb;
  stepAcoustics(ac, sub, w, [], [], stats, env, dt);
  assert.ok(sub.noiseDb < unmasked);
});

test('DDA returns exact entry face and enforces range, angle and pillar occlusion', () => {
  const grid = new Uint8Array(100);
  grid[45] = 1;
  const w = { grid, cols: 10, rows: 10, cellSize: 40, isSolid: (x, y) => x < 0 || y < 0 || x >= 400 || y >= 400 || !!grid[Math.floor(y / 40) * 10 + Math.floor(x / 40)] };
  const sub = { x: 110, y: 180, aimAngle: 0 }, beam = { active: true, range: 260, halfAngle: 0.5 };
  const polygon = computeFloodlightPolygon(w, sub.x, sub.y, 0, 260, 0.5, 61);
  assert.deepEqual(polygon[30], { x: 200, y: 180, dist: 90, hit: true });
  assert.ok(isPointInFloodlight(w, sub, beam, 190, 180));
  assert.ok(!isPointInFloodlight(w, sub, beam, 270, 180));
  assert.ok(isPointInFloodlight(w, sub, beam, 270, 225));
  assert.ok(!isPointInFloodlight(w, sub, beam, 100, 180));
  assert.ok(!isPointInFloodlight(w, sub, beam, 380, 265));
  assert.ok(!isPointInFloodlight(w, sub, { ...beam, active: false }, 160, 180));
  const clear = computeFloodlightPolygon(w, 110, 180, Math.PI / 2, 100, 0, 1)[0];
  assert.equal(clear.hit, false);
  assert.equal(clear.dist, 100);
});

test('sonar sweeps over contacts at 560 px/s, emits one delayed return and fades echoes', () => {
  const sim = new AbyssSimulation({ seed: 27 });
  sim.creatures = [];
  const { sub, acoustics: ac } = sim;
  const node = sim.world.nodes[0];
  Object.assign(node, { x: sub.x + 140, y: sub.y });
  assert.ok(sim.triggerPing());
  assert.equal(sim.triggerPing(), false);
  assert.equal(ac.echoBlips.length, 0);
  const events = ticks(sim, 1);
  assert.equal(sub.noiseDb, 118);
  close(ac.waves[0].radius, 560 * dt);
  assert.ok(has(events, 'SONAR_PING'));
  ticks(sim, 13);
  assert.ok(!ac.echoBlips.some(e => e.id === node.id));
  const returns = ticks(sim, 2);
  assert.ok(returns.some(e => e.type === 'SONAR_ECHO_RETURN' && e.kind === 'salvage' && e.distance === 140));
  assert.equal(ac.echoBlips.filter(e => e.id === node.id).length, 1);
  ticks(sim, 64);
  assert.equal(ac.waves.length, 0);
  assert.ok(ac.echoSegments.length > 0);
  assert.ok(ac.echoBlips.find(e => e.id === node.id).alpha < 1);
  ticks(sim, 300);
  assert.equal(ac.echoBlips.length + ac.echoSegments.length, 0);
  sim.setInput({ moveX: 1, firingCutter: true });
  ticks(sim, 1);
  const noisy = sub.noiseDb;
  sim.toggleSilentRunning();
  ticks(sim, 1);
  assert.ok(noisy > 80 && sub.noiseDb <= 8 && !sim.lightState.active && !sub.cutterActive);
});

test('passive hydrophone gains 50% listening range in Silent Running', () => {
  const w = generateWorld(88), sub = createSubmarineState(), ac = createAcousticsState();
  w.nodes = [{ x: sub.x + 450, y: sub.y, kind: 'relic', name: 'Thermal Heart' }];
  stepAcoustics(ac, sub, w, [], [], stats, {}, dt);
  assert.ok(!ac.bearings.some(b => b.kind === 'relic'));
  sub.silentRunning = true;
  stepAcoustics(ac, sub, w, [], [], stats, {}, dt);
  const b = ac.bearings.find(b => b.kind === 'relic');
  assert.equal(b.angle, 0);
  assert.equal(b.distance, 450);
  close(b.strength, 1 - 450 / 540);
});

test('creak threshold, progressive crush, pressure flooding and powered welds', () => {
  const w = generateWorld(3), sub = createSubmarineState({}, { y: 3500 });
  assert.equal(has(pressureStep(sub, w, 1), 'HULL_CREAK'), false);
  sub.y = 3700;
  assert.ok(has(pressureStep(sub, w, 1), 'HULL_CREAK'));
  assert.equal(sub.pressureBar, 38);
  assert.equal(sub.hull, stats.maxHull);
  sub.y = 4900;
  assert.ok(has(pressureStep(sub, w, 120), 'BREACH_OPENED'));
  assert.ok(sub.hull < stats.maxHull && sub.bilgeWater > 0);
  close(Math.hypot(sub.breaches[0].x, sub.breaches[0].y), sub.radius);
  sub.y = 900;
  sub.powerAlloc.pump = 90;
  assert.ok(has(pressureStep(sub, w, 320), 'BREACH_SEALED'));
  assert.equal(sub.breaches.length, 0);
  assert.equal(sub.bilgeWater, 0);
});

test('oxygen endurance, dock service, thermal breaker duration and exact loss causes', () => {
  const w = generateWorld(21), sub = createSubmarineState({}, { y: 500, heat: 100 });
  assert.ok(has(pressureStep(sub, w, 1), 'THERMAL_TRIP'));
  assert.equal(sub.thermalTrip, 3.5);
  assert.equal(sub.lightActive, false);
  pressureStep(sub, w, 209);
  assert.ok(sub.thermalTrip > 0);
  pressureStep(sub, w, 2);
  assert.equal(sub.thermalTrip, 0);
  assert.equal(sub.lightActive, true);
  const endurance = createSubmarineState({}, { y: 500 });
  pressureStep(endurance, w, 10800);
  close(endurance.oxygen, 50);
  Object.assign(endurance, DOCK_ZONE, { radius: 22, battery: 20 });
  pressureStep(endurance, w, 60);
  assert.ok(endurance.oxygen > 58 && endurance.battery > 20);
  for (const [overrides, cause] of [
    [{ y: 900, oxygen: 0.001 }, 'OXYGEN_DEPLETED'],
    [{ y: 8400, hull: 0.001 }, 'CRUSHED_BY_PRESSURE'],
    [{ y: 900, bilgeWater: 100, hull: 0.001 }, 'HULL_BREACHED'],
  ]) {
    const damaged = createSubmarineState({}, overrides);
    assert.deepEqual(pressureStep(damaged, w, 4).filter(e => e.type === 'SUB_DESTROYED'), [{ type: 'SUB_DESTROYED', cause }]);
  }
});

test('blind leviathan hears only received sound, charges a moving physical decoy', () => {
  const sim = new AbyssSimulation({ seed: 12 });
  const c = sim.creatures.find(c => c.type === 'LEVIATHAN');
  const { sub, acoustics: ac } = sim;
  Object.assign(c, { x: sub.x + 145, y: sub.y, homeX: sub.x + 145, homeY: sub.y });
  for (const joint of c.segments) Object.assign(joint, { x: c.x, y: c.y });
  sim.creatures = [c];
  sub.silentRunning = true;
  sub.noiseDb = 5;
  const lit = { active: true, range: 400, halfAngle: 0.6, aimAngle: 0 };
  const advance = () => stepEcology([c], sim.world, sub, lit, ac, sub.activeDecoys, sim.stats, dt, []);
  advance();
  sub.silentRunning = false;
  assert.ok(isPointInFloodlight(sim.world, sub, lit, c.x, c.y));
  advance();
  assert.equal(c.state, 'patrol');
  assert.equal(c.target, null);
  sub.noiseDb = 65;
  advance();
  assert.equal(c.target.kind, 'sub');
  assert.equal(c.state, 'lunge');
  sub.noiseDb = 5;
  sim.triggerPing();
  advance();
  assert.equal(c.target.kind, 'sonar');
  assert.ok(sim.launchDecoy(0));
  const flare = sub.activeDecoys[0], start = flare.x;
  assert.equal(flare.db, 124);
  ticks(sim, 12);
  assert.ok(flare.x > start && flare.vx < 235);
  assert.equal(c.target.kind, 'decoy');
  assert.equal(c.target.x, flare.x);
  assert.ok(c.x < sub.x + 145);
  c.roarTimer = 0;
  assert.ok(has(ticks(sim, 1), 'LEVIATHAN_ROAR'));
  ticks(sim, 1);
  assert.ok(ac.bearings.some(b => b.kind === 'leviathan_ping'));
  ticks(sim, 435);
  assert.equal(sub.activeDecoys.length, 1);
  ticks(sim, 1);
  assert.equal(sub.activeDecoys.length, 0);
});

test('stalker, eel, mimic and predator destruction follow sensory triggers', () => {
  const sim = new AbyssSimulation({ seed: 100, upgrades: { sonar: 2 } });
  const { sub, world, acoustics: ac } = sim;
  const [eel, stalker, mimic] = ['EEL_SWARM', 'STALKER', 'MIMIC'].map(t => sim.creatures.find(c => c.type === t));
  const act = (c, light = false) => stepEcology([c], world, sub, { active: light, aimAngle: 0, halfAngle: 0.5, range: 350 }, ac, [], stats, dt, []);
  for (const c of [eel, stalker, mimic]) Object.assign(c, { x: sub.x + 115, y: sub.y, homeX: sub.x + 115, homeY: sub.y });
  act(stalker, false);
  assert.equal(stalker.target, null);
  act(stalker, true);
  assert.equal(stalker.state, 'lunge');
  eel.x = sub.x + 40;
  sub.totalLoad = 66;
  const before = sub.battery;
  act(eel);
  assert.ok(eel.state === 'latched' && sub.battery < before);
  sub.totalLoad = 20;
  act(eel);
  assert.equal(eel.state, 'cooldown');
  sim.creatures = [mimic];
  sim.triggerPing();
  ticks(sim, 16);
  assert.ok(mimic.mimicDetected && mimic.state === 'disguised');
  world.nodes = [];
  sim.setInput({ firingCutter: true, aimAngle: 0 });
  assert.ok(has(ticks(sim, 1), 'CREATURE_ALERT'));
  assert.equal(mimic.state, 'lunge');
  Object.assign(mimic, { x: sub.x + 10, y: sub.y });
  sub.hull = 1;
  assert.deepEqual(ticks(sim, 2).find(e => e.type === 'SUB_DESTROYED'), { type: 'SUB_DESTROYED', cause: 'PREDATOR_ATTACK' });
  assert.equal(sim.status, 'DESTROYED');
  assert.equal(sim.extractAndFinish(), null);
});

test('plasma mines aimed contacts into limited slots, extraction accounts for relics exactly once', () => {
  const sim = new AbyssSimulation({ seed: 'haul', mode: 'daily' });
  sim.creatures = [];
  const ore = sim.world.nodes[0], relic = sim.world.nodes.find(n => n.kind === 'relic');
  sim.world.nodes = [ore, relic];
  Object.assign(ore, { x: 1270, y: 120, mineTime: 0.3 });
  Object.assign(relic, { x: 1300, y: 120, mineTime: 0.3 });
  sim.setInput({ firingCutter: true, aimAngle: Math.PI });
  ticks(sim, 30);
  assert.equal(ore.mineProgress, 0);
  sim.setInput({ aimAngle: 0 });
  const harvest = ticks(sim, 60).filter(e => e.type === 'HARVEST_COMPLETE');
  assert.deepEqual(harvest.map(e => e.node.id), [ore.id, relic.id]);
  close(sim.sub.cargoMass, ore.mass + relic.mass);
  const extra = { ...ore, id: 'full-hold', harvested: false, mineProgress: 0 };
  sim.world.nodes.push(extra);
  sim.stats.cargoCapacity = 2;
  ticks(sim, 60);
  assert.equal(extra.harvested, false);
  sim.sub.y = 350;
  assert.equal(sim.canDock(), false);
  assert.equal(sim.extractAndFinish(), null);
  sim.sub.y = DOCK_ZONE.y;
  assert.ok(sim.canDock());
  const summary = sim.extractAndFinish();
  assert.equal(summary.outcome, 'EXTRACTED');
  assert.equal(summary.mode, 'daily');
  assert.equal(summary.creditsEarned, ore.value + relic.value);
  assert.deepEqual(summary.relicsFound, [relic.typeId]);
  assert.equal(summary.cargoCount, 2);
  ticks(sim, 60);
  assert.deepEqual(sim.extractAndFinish(), summary);
  summary.cargo.pop();
  assert.equal(sim.sub.cargo.length, 2);
});

function assertFiniteTree(root) {
  if (typeof root === 'number') assert.ok(Number.isFinite(root), 'non-finite snapshot value');
  if (root && typeof root === 'object') for (const v of Object.values(root)) assertFiniteTree(v);
}

test('600 varied fixed steps stay finite, serializable and deterministic across frame batching', () => {
  const a = new AbyssSimulation({ seed: 'stress' }), b = new AbyssSimulation({ seed: 'stress' });
  let maxParticles = 0;
  for (let k = 0; k < 200; k++) {
    const input = { moveX: Math.sin(k / 9), moveY: Math.cos(k / 21), aimAngle: k / 8,
      firingCutter: k % 12 < 5, wantPing: k % 64 === 1, wantDecoy: k % 80 === 0,
      togglePump: k % 50 === 20, toggleSilent: k % 64 === 25, toggleLight: k % 37 === 2,
      powerAlloc: { thrust: k % 101, sonar: 60, pump: (k * 3) % 101 } };
    a.setInput(input); b.setInput(input);
    const events = [];
    for (let j = 0; j < 3; j++) {
      events.push(...a.step(dt));
      const snap = a.getStateSnapshot();
      assertFiniteTree(snap);
      maxParticles = Math.max(maxParticles, snap.particles.length);
      assert.ok(!a.world.sampleCollision(snap.sub.x, snap.sub.y, snap.sub.radius).collided);
      if (k % 20 === 0) for (const c of snap.creatures) for (const p of [c, ...(c.segments ?? [])]) {
        assert.ok(!a.world.sampleCollision(p.x, p.y, p.radius).collided, c.id + ' in rock');
      }
    }
    assert.deepEqual(b.step(3 * dt), events);
  }
  assert.equal(a.status, 'ACTIVE');
  assert.deepEqual(a.telemetry.map(t => t.t), [0, 2, 4, 6, 8, 10]);
  assert.ok(maxParticles > 0 && maxParticles < 260);
  const snap = a.getStateSnapshot();
  assert.deepEqual(snap, b.getStateSnapshot());
  assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
  snap.sub.hull = -1;
  assert.ok(a.sub.hull > 0);
  a.step(42);
  assert.equal(a.ticks, 606);
});

test('populations are reproducible and stay within configured spawn depth bands', () => {
  for (const seed of [0, 11, 42, 132, 248, 499]) {
    const w = generateWorld(seed), creatures = spawnEcology(w);
    assert.deepEqual(creatures, spawnEcology(w));
    for (const [type, count] of Object.entries({ JELLY: 24, STALKER: 10, EEL_SWARM: 8, LEVIATHAN: 5, MIMIC: 6 })) {
      const group = creatures.filter(c => c.type === type);
      assert.equal(group.length, count);
      for (const c of group) {
        assert.ok(c.y / 10 >= CREATURE_TYPES[type].minDepth && c.y / 10 <= CREATURE_TYPES[type].maxDepth);
        assert.ok(!w.sampleCollision(c.x, c.y, c.radius).collided);
        if (type === 'LEVIATHAN') assert.equal(c.segments.length, 12);
      }
    }
  }
});

test('starter vessel earns an upgrade on a generated dive using only pilot controls', () => {
  const sim = new AbyssSimulation({ seed: 0 });
  function approach(point, finished, firingCutter) {
    for (let i = 0; i < 1000 && !finished(); i++) {
      const { x, y, vx, vy } = sim.sub;
      const dx = point.x - x, dy = point.y - y;
      sim.setInput({ moveX: (dx - vx * 0.8) / 120, moveY: (dy - vy * 0.8) / 120,
        aimAngle: Math.atan2(dy, dx), firingCutter });
      sim.step(dt);
    }
    assert.ok(finished(), 'pilot could not reach the contact');
  }
  for (const node of sim.world.nodes.slice(0, 3)) {
    approach(node, () => node.harvested, true);
    approach(DOCK_ZONE, () => sim.canDock(), false);
  }
  const summary = sim.extractAndFinish();
  assert.equal(summary.outcome, 'EXTRACTED');
  assert.equal(summary.cargoCount, 3);
  assert.ok(summary.creditsEarned >= UPGRADE_DEFS.light.costs[1]);
  assert.ok(summary.durationSec < 60);
});

test('one-shot inputs survive sub-frame updates and execute only once during catch-up', () => {
  const sim = new AbyssSimulation({ seed: 1 });
  sim.setInput({ wantPing: true, wantDecoy: true, togglePump: true });
  assert.deepEqual(sim.step(dt / 3), []);
  sim.setInput({ moveX: 0.3, wantPing: false, wantDecoy: false, togglePump: false });
  const events = sim.step(0.1);
  for (const type of ['SONAR_PING', 'DECOY_LAUNCHED', 'SWITCH_CLICK']) {
    assert.equal(events.filter(e => e.type === type).length, 1);
  }
  close(sim.acoustics.waves[0].radius, 6 * dt * 560);
  assert.equal(sim.sub.decoysUsed, 1);
  assert.equal(sim.sub.bilgePumpActive, true);
});
