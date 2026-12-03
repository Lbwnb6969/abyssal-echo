import test from 'node:test';
import assert from 'node:assert/strict';
import { CREATURE_TYPES, DEFAULT_UPGRADES, DOCK_ZONE, FIXED_DT as dt, RELIC_DEFS, SALVAGE_TYPES,
  BOUNTY_DEFS, CHOIR_HEART_DEF, LANDMARK_IDS, LANDMARK_META, SEA_STATES, UPGRADE_DEFS,
  createRng, evaluateBounties, getSeaStateForSeed, getStratumAtDepth, getUpgradeStats } from '../public/js/engine/constants.js';
import { generateWorld } from '../public/js/engine/world.js';
import { stepSubmarinePhysics } from '../public/js/engine/physics.js';
import { computeFloodlightPolygon, isPointInFloodlight } from '../public/js/engine/lighting.js';
import { createAcousticsState, stepAcoustics, triggerSonarPing, sosPulseAt } from '../public/js/engine/acoustics.js';
import { contourField } from '../public/js/engine/terrain.js';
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
  for (const site of w.landmarks) {
    const cell = Math.floor(site.y / w.cellSize) * w.cols + Math.floor(site.x / w.cellSize);
    assert.ok(visited[cell], site.id + ' unreachable from dock on seed ' + w.seed);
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
    const baseVents = w.vents.length - (w.seaState.id === 'thermal_surge' ? 3 : 0);
    assert.ok(baseVents >= 14 && baseVents <= 22);
    assert.ok(w.wrecks.length >= 10 && w.wrecks.length <= 14);
    for (const v of w.vents) {
      assert.equal(w.isSolid(v.x, v.y - 1), false);
      assert.equal(w.isSolid(v.x, v.y + 1), true);
    }
    const relics = w.nodes.filter(n => n.kind === 'relic');
    assert.equal(relics.length, 6);
    assert.equal(new Set(relics.map(n => n.typeId)).size, 6);
    const baseNodes = w.nodes.length - 6 - w.seaState.bonusSalvage.length;
    assert.ok(baseNodes >= 55 && baseNodes <= 75);
    for (const n of w.nodes) {
      assert.ok(n.y / 10 >= n.minDepth && n.y / 10 <= n.maxDepth);
      assert.ok(!w.sampleCollision(n.x, n.y, n.radius).collided);
      assert.ok(w.sampleSignedDistance(n.x, n.y).distance <= n.radius + 4);
      assert.ok(w.nodes.every(other => other === n || Math.hypot(n.x - other.x, n.y - other.y) >= n.radius + other.radius));
    }
    const bounds = [680, 4190, 1620, 4660];
    assert.deepEqual(new Set(w.getSegmentsInBounds(...bounds)), new Set(w.segments.filter(s =>
      Math.max(s.x1, s.x2) >= bounds[0] && s.y2 >= bounds[1] &&
      Math.min(s.x1, s.x2) <= bounds[2] && s.y1 <= bounds[3])));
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
    for (const [type, count] of Object.entries({ JELLY: Math.round(24 * w.seaState.jellyMult), STALKER: 10, EEL_SWARM: 8, LEVIATHAN: 5, MIMIC: 6 })) {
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

test('organic contours share polygon edges, unit normals and exact closed query bounds', () => {
  for (const seed of [7, 187, 'choir']) {
    const w = generateWorld(seed), size = w.cellSize;
    assert.ok(w.field instanceof Float32Array);
    assert.equal(w.field.length, (w.cols + 1) * (w.rows + 1));
    assert.ok(reachableDepth(w) > 1610);
    assert.ok(w.sampleField(w.spawnPoint.x, w.spawnPoint.y) <= -0.35);
    for (const v of w.vents) {
      assert.equal(w.isSolid(v.x, v.y - 1), false);
      assert.equal(w.isSolid(v.x, v.y + 1), true);
    }
    const diagonal = w.segments.filter(s => Math.abs(s.x2 - s.x1) > 2 && Math.abs(s.y2 - s.y1) > 2);
    assert.ok(diagonal.length > 100);
    for (const s of diagonal.filter((_, i) => i % 17 === 0)) {
      const x = (s.x1 + s.x2) / 2, y = (s.y1 + s.y2) / 2;
      close(Math.hypot(s.nx, s.ny), 1);
      const polygons = w.getCellRockPolygons(Math.floor(x / size), Math.floor(y / size));
      const matches = (p, a, b) => p[0] === a && p[1] === b;
      assert.ok(polygons.some(poly => poly.some((p, j) => j > 0 && (
        (matches(p, s.x1, s.y1) && matches(poly[j-1], s.x2, s.y2)) ||
        (matches(p, s.x2, s.y2) && matches(poly[j-1], s.x1, s.y1))))));
      close(w.sampleField(s.x1, s.y1), 0);
      close(w.sampleSignedDistance(x + s.nx, y + s.ny).distance, 1);
      close(w.sampleSignedDistance(x - s.nx, y - s.ny).distance, -1);
      assert.ok(w.sampleCollision(x + s.nx, y + s.ny, 1.5).collided);
      const ray = computeFloodlightPolygon(w, x + 2 * s.nx, y + 2 * s.ny,
        Math.atan2(-s.ny, -s.nx), 4, 0, 1)[0];
      close(ray.dist, 2);
    }
    const random = createRng(seed);
    const bounds = [[0, -40, w.width, 0], [0, w.height + 40, w.width, w.height + 100]];
    for (let i = 0; i < 35; i++) {
      const r = Math.floor(random() * w.rows) * size, x = random() * w.width;
      bounds.push([0, r, w.width, r], [x, r - 1, x + 73, r + 18]);
    }
    for (const [l, t, r, b] of bounds) {
      assert.deepEqual(w.getSegmentsInBounds(l, t, r, b), w.segments.filter(s =>
        Math.min(s.x1, s.x2) <= r && Math.max(s.x1, s.x2) >= l &&
        Math.min(s.y1, s.y2) <= b && Math.max(s.y1, s.y2) >= t));
    }
    assert.ok(w.currents.length >= 10 && w.currents.length <= 14);
    for (const z of w.currents) for (const dx of [-0.5, 0.5]) for (const dy of [-0.5, 0.5]) {
      assert.ok(!w.isSolid(z.x + dx * z.width, z.y + dy * z.height));
    }
    assert.ok(w.vaults.length >= 6 && w.vaults.length <= 9);
    for (const v of w.vaults) assert.ok(!w.sampleCollision(v.x, v.y, v.radius).collided);
    const hearts = w.nodes.filter(n => n.kind === 'choir_heart');
    assert.equal(hearts.length, 1);
    const [heart] = hearts;
    for (const key of ['kind', 'value', 'mass', 'radius', 'color', 'mineTime']) assert.equal(heart[key], CHOIR_HEART_DEF[key]);
    assert.equal(heart.id, 'choir-heart-0');
    assert.equal(heart.typeId, 'choir_heart');
    assert.ok(heart.y >= 14800 && heart.y <= 16200 && !w.sampleCollision(heart.x, heart.y, 20).collided);
  }
});

test('current drift is silent, rolls the vessel and sloshes the bilge; a flare recoils opposite its launch', () => {
  const sim = new AbyssSimulation({ seed: 33 });
  sim.creatures = [];
  const { sub, world } = sim, z = world.currents[0];
  Object.assign(sub, { x: z.x, y: z.y });
  ticks(sim, 1);
  assert.equal(sub.inCurrent, true);
  close(sub.currentVx, z.vx); close(sub.currentVy, z.vy);
  close(sub.vx, z.vx * dt); close(sub.vy, z.vy * dt);
  const idle = createSubmarineState();
  stepSubsystems(idle, world, {}, stats, {}, createAcousticsState(), [], dt, []);
  stepAcoustics(createAcousticsState(), idle, world, [], [], stats, {}, dt);
  close(sub.noiseDb, idle.noiseDb);
  assert.equal(sub.throttle, 0);
  assert.ok(sub.tilt * z.vx > 0 && sub.bilgeSlosh * z.vx < 0);
  const { vx, tilt } = sub;
  assert.ok(sim.launchDecoy(0));
  assert.ok(sub.vx < vx && sub.tilt < tilt);
  assert.ok(Math.abs(sub.tilt) <= 0.24 && Math.abs(sub.bilgeSlosh) <= 1);
  Object.assign(sub, world.spawnPoint);
  ticks(sim, 1);
  assert.deepEqual([sub.inCurrent, sub.currentVx, sub.currentVy], [false, 0, 0]);
});

test('cutting a generated vault releases open-water salvage, real breach noise and a physical reel', () => {
  const sim = new AbyssSimulation({ seed: 123, upgrades: { cutter: 4 } });
  const { world, sub, acoustics } = sim, vault = world.vaults[0], before = world.nodes.length;
  sim.creatures = [];
  // The hatch is seated with hull clearance in its alcove.
  Object.assign(sub, { x: vault.x, y: vault.y });
  sim.setInput({ firingCutter: true });
  assert.ok(!has(ticks(sim, 1), 'VAULT_BREACHED'));
  assert.ok(vault.cutProgress > 0 && sub.cuttingVault && sub.noiseDb >= 88);
  let events;
  for (let i = 0; i < 200 && !vault.opened; i++) events = ticks(sim, 1);
  assert.deepEqual(events.find(e => e.type === 'VAULT_BREACHED'),
    { type: 'VAULT_BREACHED', id: vault.id, x: vault.x, y: vault.y });
  assert.ok(acoustics.noiseEvents.some(e => e.kind === 'vault_breach' && e.db === 120 && e.x === vault.x && e.y === vault.y));
  assert.equal(sub.vaultsBreached, 1);
  assert.equal(sim.getDiveSummary().vaultsBreached, 1);
  assert.ok(sim.camera.shake > 0);
  const loot = world.nodes.slice(before);
  assert.equal(loot.length, vault.rewardCount);
  assert.ok(loot.length === 2 || loot.length === 3);
  for (const item of loot) {
    assert.ok(!world.isSolid(item.x, item.y) && !world.sampleCollision(item.x, item.y, item.radius).collided);
    assert.ok(!item.harvested && item.value > 0);
  }
  const node = loot[0];
  sim.setInput({ aimAngle: Math.atan2(node.y - sub.y, node.x - sub.x) });
  for (let i = 0; i < 200 && !node.harvested; i++) events = ticks(sim, 1);
  assert.ok(has(events, 'HARVEST_COMPLETE'));
  assert.equal(sub.cargo[0].id, node.id);
  const [item] = sub.reelingLoot;
  assert.deepEqual(item, { id: node.id, x: node.x, y: node.y, startX: node.x, startY: node.y,
    color: node.color, radius: node.radius, kind: node.kind, age: 0, maxAge: 0.42 });
  sim.setInput({ firingCutter: false, moveX: 0.25 });
  ticks(sim, 10);
  close(item.x, node.x + (sub.x - node.x) * (item.age / item.maxAge) ** 2);
  close(item.y, node.y + (sub.y - node.y) * (item.age / item.maxAge) ** 2);
  assert.deepEqual(sim.getStateSnapshot().reelingLoot, [item]);
  assert.deepEqual(ticks(sim, 30).filter(e => e.type === 'REEL_LOCK'), [{ type: 'REEL_LOCK', kind: node.kind }]);
  assert.equal(sub.reelingLoot.length, 0);
  assert.equal(world.nodes.length, before + loot.length);
});

test('EMP discharges once, detaches eels and disables each predator for its stun duration', () => {
  const sim = new AbyssSimulation({ seed: 98 }), { sub, world, acoustics } = sim;
  const durations = { EEL_SWARM: 4.5, STALKER: 3.8, MIMIC: 3.8, LEVIATHAN: 2.2 };
  const group = Object.keys(durations).map(type => sim.creatures.find(c => c.type === type));
  const outside = sim.creatures.find(c => c.type === 'STALKER' && !group.includes(c));
  Object.assign(outside, { x: sub.x + 231, y: sub.y });
  sim.creatures = [...group, outside];
  for (const c of group) Object.assign(c, { x: sub.x + (c.type === 'MIMIC' ? 230 : 12), y: sub.y,
    vx: 30, vy: -12, state: c.type === 'EEL_SWARM' ? 'latched' : 'lunge', target: { kind: 'sub', x: sub.x, y: sub.y } });
  sub.battery = 19.99;
  assert.equal(sim.triggerEmp(), false);
  sub.battery = 20;
  sub.thermalTrip = 0.1;
  assert.equal(sim.triggerEmp(), false);
  sub.thermalTrip = 0;
  const heat = sub.heat;
  assert.ok(sim.triggerEmp());
  assert.deepEqual([sub.battery, sub.heat, sub.empCooldown], [0, heat + 24, 8]);
  assert.ok(acoustics.noiseEvents.some(n => n.db === 122 && n.x === sub.x && n.y === sub.y));
  assert.deepEqual(sub.empWaves, [{ id: 1, x: sub.x, y: sub.y, radius: 0, maxRadius: 230, age: 0, maxAge: 0.55 }]);
  assert.equal(outside.stunTimer, 0);
  sub.battery = 30;
  assert.equal(sim.triggerEmp(), false);
  sim.creatures = group;
  sub.totalLoad = 100;
  const events = [], hull = sub.hull;
  stepEcology(group, world, sub, sim.lightState, acoustics, [], stats, dt, events);
  for (const c of group) {
    close(c.stunTimer, durations[c.type] - dt);
    close(c.vx, 30 * Math.exp(-3 * dt));
    close(c.vy, -12 * Math.exp(-3 * dt));
    assert.equal(c.state, 'cooldown');
    assert.equal(c.target, null);
  }
  assert.deepEqual(events, []);
  assert.deepEqual([sub.hull, sub.battery], [hull, 30]);
  assert.ok(has(ticks(sim, 1), 'EMP_BLAST'));
  close(sim.getStateSnapshot().empWaves[0].radius, 230 * dt / 0.55);
  sim.creatures = [];
  ticks(sim, 32);
  assert.equal(sub.empWaves.length, 0);
  ticks(sim, 447);
  assert.equal(sub.empCooldown, 0);
  sub.heat = 99;
  assert.ok(sim.triggerEmp());
  assert.equal(sub.heat, 112);
});

test('ballast purges flooding and queued arsenal commands survive partial frames exactly once', () => {
  const sim = new AbyssSimulation({ seed: 7, upgrades: { bay: 3 } });
  sim.creatures = [];
  const { sub, acoustics } = sim;
  assert.deepEqual(UPGRADE_DEFS.bay.stats.map(s => s.ballastCharges), [1, 1, 2, 2]);
  sub.bilgeWater = 68;
  assert.ok(sim.triggerBallastBlow());
  assert.equal(sub.bilgeWater, 0);
  close(sub.ballastBoostTimer, 2.4);
  assert.equal(sub.ballastCharges, 1);
  assert.ok(acoustics.noiseEvents.some(n => n.db === 126));
  assert.ok(has(ticks(sim, 1), 'BALLAST_BLOW'));
  close(sub.vy, -580 * dt);
  close(sub.ballastBoostTimer, 2.4 - dt);
  assert.ok(sim.particles.filter(p => p.kind === 'bubbles' && p.vy < -90).length >= 3);
  sim.setInput({ wantEmp: true, wantBallast: true, wantBeacon: true });
  assert.deepEqual(sim.step(dt / 3), []);
  sim.setInput({ wantEmp: false, wantBallast: false, wantBeacon: false });
  const events = sim.step(0.1);
  for (const type of ['EMP_BLAST', 'BEACON_DROPPED', 'BALLAST_BLOW']) assert.equal(events.filter(e => e.type === type).length, 1);
  assert.equal(sub.ballastCharges, 0);
  assert.equal(sub.beacons, 2);
  const snapshot = sim.getStateSnapshot();
  for (const [key, live] of Object.entries({ vaults: sim.world.vaults, currents: sim.world.currents,
    beacons: sub.activeBeacons, empWaves: sub.empWaves, leviathanWaves: acoustics.leviathanWaves,
    reelingLoot: sub.reelingLoot, noiseHistory: acoustics.noiseHistory })) {
    assert.deepEqual(snapshot[key], live);
    assert.notEqual(snapshot[key], live);
  }
  assert.ok(sub.vy < -55 && sim.camera.shake > 0);
  assert.equal(sim.triggerBallastBlow(), false);
  ticks(sim, 145);
  assert.equal(sub.ballastBoostTimer, 0);
  Object.assign(sub, sim.world.spawnPoint);
  assert.ok(sim.extractAndFinish());
  for (const op of ['triggerEmp', 'triggerBallastBlow', 'dropBeacon']) assert.equal(sim[op](), false);
});

test('moored beacons and the Choir have range-limited bearings; active echoes use the receiver position', () => {
  const sim = new AbyssSimulation({ seed: 12 }), { sub, world, acoustics: ac } = sim;
  sim.creatures = [];
  const { x, y } = sub;
  assert.ok(sim.dropBeacon());
  assert.deepEqual(sub.activeBeacons[0], { id: 'beacon-1', x, y, age: 0 });
  const heart = world.nodes.find(n => n.kind === 'choir_heart');
  Object.assign(heart, { x: x + 500, y });
  sub.x = x + 1400;
  const listen = () => stepAcoustics(ac, sub, world, [], [], stats, {}, dt);
  listen();
  for (const [kind, label, distance] of [['beacon', 'Relay buoy', 1400], ['choir', 'Abyssal Choir', 900]]) {
    const b = ac.bearings.find(b => b.kind === kind);
    assert.equal(b.label, label); close(b.distance, distance); close(b.angle, Math.PI);
  }
  sub.x++;
  listen();
  assert.ok(ac.bearings.every(b => b.kind !== 'beacon' && b.kind !== 'choir'));
  sub.x -= 2;
  heart.harvested = true;
  listen();
  assert.ok(!ac.bearings.some(b => b.kind === 'choir'));
  sub.x = x + 85;
  const [sealed, opened] = world.vaults;
  Object.assign(sealed, { x: sub.x + 30, y: y + 40 });
  Object.assign(opened, { x: sub.x + 10, y, opened: true });
  assert.ok(sim.triggerPing());
  sub.x += 30;
  const events = ticks(sim, 12);
  const echoes = events.filter(e => e.type === 'SONAR_ECHO_RETURN');
  assert.deepEqual(echoes.filter(e => e.kind === 'vault').map(e => [e.distance, e.bearing]), [[50, Math.PI / 2]]);
  assert.ok(echoes.some(e => e.kind === 'beacon' && e.distance === 85 && e.bearing === Math.PI));
  assert.ok(!ac.echoBlips.some(e => e.id === opened.id));
  assert.ok(has(events, 'BEACON_DROPPED'));
  assert.equal(sub.activeBeacons[0].x, x);
  assert.ok(sim.dropBeacon() && sim.dropBeacon());
  assert.equal(sim.dropBeacon(), false);
  assert.equal(new Set(sub.activeBeacons.map(b => b.id)).size, 3);
});

test('stalkers hunt the nearest jelly, splashes lure blind leviathans and clicks interrupt pursuit', () => {
  const sim = new AbyssSimulation({ seed: 91 }), { sub, world, acoustics: ac } = sim;
  const [stalker, leviathan, jelly] = ['STALKER', 'LEVIATHAN', 'JELLY'].map(t => sim.creatures.find(c => c.type === t));
  const { x, y } = sub;
  sub.silentRunning = true;
  const farJelly = { ...jelly, id: 'far-jelly', x: x + 180, y };
  Object.assign(stalker, { x: x + 50, y, state: 'patrol', timer: 0 });
  Object.assign(jelly, { x: x + 140, y });
  Object.assign(leviathan, { x: x + 240, y, roarTimer: 10 });
  sim.creatures = [stalker, leviathan, farJelly, jelly];
  const run = () => stepEcology(sim.creatures, world, sub, sim.lightState, ac, [], stats, dt, []);
  run();
  assert.deepEqual(stalker.target, { kind: 'jelly', x: x + 140, y });
  assert.equal(jelly.panicTimer, 2.2);
  assert.ok(jelly.vx > 0);
  jelly.x = stalker.x + 20;
  const hunt = ticks(sim, 1);
  assert.equal(stalker.state, 'cooldown'); close(stalker.timer, 1.6);
  assert.ok(!has(hunt, 'CREATURE_ALERT') && sub.alertsTriggered === 0);
  const splash = ac.noiseEvents.find(n => n.kind === 'fauna');
  assert.equal(splash.db, 74); close(splash.remaining, 0.3);
  assert.equal(leviathan.target.kind, 'fauna');
  assert.ok(!has(ticks(sim, 2), 'CREATURE_ALERT'));
  assert.equal(ac.noiseEvents.filter(n => n.kind === 'fauna').length, 1);
  leviathan.x = stalker.x + 400;
  leviathan.roarTimer = 0;
  stalker.vx = 0;
  // This is outside the lingering click range. Only the new roar reaches it.
  const roar = ticks(sim, 1).find(e => e.type === 'LEVIATHAN_ROAR');
  assert.ok(roar);
  assert.equal(stalker.state, 'flee'); assert.equal(stalker.target, null);
  close(stalker.timer, 3.2); assert.ok(stalker.vx < 0);
  const [wave] = ac.leviathanWaves;
  assert.deepEqual(wave, { id: wave.id, x: roar.x, y: roar.y, radius: 18, maxRadius: 720, alpha: 1 });
  sim.triggerPing();
  ticks(sim, 1);
  close(wave.radius, 18 + 480 * dt);
  close(wave.alpha, 1 - wave.radius / 720);
  assert.deepEqual(ac.noiseHistory.at(-1), { db: sub.noiseDb, spike: 1, predator: 1 });
  ticks(sim, 90);
  assert.equal(ac.leviathanWaves.length, 0);
  assert.equal(ac.noiseHistory.length, 64);
  assert.deepEqual(ac.noiseHistory.at(-1), { db: sub.noiseDb, spike: 0, predator: 0 });
  assert.ok(ac.noiseHistory.some(n => n.predator));
  assert.deepEqual(sim.getStateSnapshot().noiseHistory, ac.noiseHistory);
});

test('jellies respond to local flow and vent lift without a predator or player wake', () => {
  const sim = new AbyssSimulation({ seed: 199 }), { sub, world, acoustics } = sim;
  const template = sim.creatures.find(c => c.type === 'JELLY');
  Object.assign(template, { x: sub.x + 100, y: sub.y, homeX: sub.x + 100, homeY: sub.y });
  const advance = (currents, vents) => {
    const c = structuredClone(template);
    stepEcology([c], { ...world, currents, vents }, sub, sim.lightState, acoustics, [], stats, dt, []);
    assert.equal(c.panicTimer, 0);
    return c;
  };
  const idle = advance([], []);
  const flow = advance([{ x: template.x, y: template.y, vx: 70, vy: 10, width: 100, height: 100 }], []);
  assert.ok(flow.x > idle.x && flow.y > idle.y);
  const lifted = advance([], [{ x: template.x, y: template.y + 30, force: 500, width: 80, plumeHeight: 100 }]);
  assert.ok(lifted.vy < idle.vy);
});

test('cabin voltage follows reserve, breaker trips and eel zaps; mimic tremor precedes an alert', () => {
  const sim = new AbyssSimulation({ seed: 21 }), { sub, world } = sim;
  const [eel, mimic] = ['EEL_SWARM', 'MIMIC'].map(t => sim.creatures.find(c => c.type === t));
  sim.creatures = [mimic];
  Object.assign(mimic, { x: sub.x + 125, y: sub.y });
  ticks(sim, 1);
  assert.equal(sub.cabinPower, 1);
  close(mimic.tremor, 1 - 125 / 210);
  mimic.x = sub.x + 50;
  assert.ok(has(ticks(sim, 1), 'CREATURE_ALERT'));
  assert.equal(mimic.tremor, 0);
  assert.equal(sim.getDiveSummary().alertsTriggered, 1);
  Object.assign(eel, { x: sub.x + 28, y: sub.y });
  sub.totalLoad = 80;
  const events = [];
  stepEcology([eel], world, sub, sim.lightState, sim.acoustics, [], stats, dt, events);
  assert.ok(has(events, 'EEL_ZAP') && sub.cabinPower < 1);
  sim.creatures = [];
  ticks(sim, 30);
  close(sub.cabinPower, 1);
  sub.battery = 9;
  ticks(sim, 1);
  assert.ok(sub.cabinPower > 0.35 && sub.cabinPower < 0.8);
  sub.heat = 100;
  ticks(sim, 1);
  assert.equal(sub.cabinPower, 0.15);
});

test('mechanical bounty thresholds are independent and Choir credit requires extraction', () => {
  assert.deepEqual([CHOIR_HEART_DEF.value, CHOIR_HEART_DEF.mass, CHOIR_HEART_DEF.radius,
    CHOIR_HEART_DEF.color, CHOIR_HEART_DEF.mineTime], [900, 14, 20, '#ffdf7a', 4]);
  const summary = { outcome: 'EXTRACTED', creditsEarned: 100, maxDepth: 420, vaultsBreached: 1,
    alertsTriggered: 0, relicsFound: ['abyssal_bell'], choirHeartExtracted: true };
  const ids = ['first_haul', 'thermal_diver', 'vault_breacher', 'ghost_pilot', 'relic_hunter', 'abyssal_choir'];
  assert.deepEqual(BOUNTY_DEFS.map(b => b.id), [...ids, 'b07_witness', 'trench_surveyor', 'veil_drifter']);
  assert.deepEqual(BOUNTY_DEFS.map(b => b.reward), [90, 160, 180, 220, 240, 600, 260, 300, 210]);
  assert.deepEqual(evaluateBounties(Object.freeze(summary)), ids);
  for (const [i, delta] of [{ creditsEarned: 99 }, { maxDepth: 419 }, { vaultsBreached: 0 },
    { alertsTriggered: 1 }, { relicsFound: [] }, { choirHeartExtracted: false }].entries()) {
    assert.deepEqual(evaluateBounties({ ...summary, ...delta }), ids.filter(id => id !== ids[i]));
  }
  for (const depth of [299, 300]) assert.equal(evaluateBounties({ ...summary, maxDepth: depth }).includes('ghost_pilot'), depth === 300);
  for (const outcome of ['ACTIVE', 'DESTROYED']) assert.deepEqual(evaluateBounties({ ...summary, outcome }), []);
  const sim = new AbyssSimulation({ seed: 81 });
  const heart = sim.world.nodes.find(n => n.kind === 'choir_heart');
  sim.sub.cargo.push(heart);
  assert.equal(sim.getDiveSummary().choirHeartExtracted, false);
  const extracted = sim.extractAndFinish();
  assert.equal(extracted.creditsEarned, 900);
  assert.ok(sim.sub.choirHeartExtracted && extracted.choirHeartExtracted);
  assert.deepEqual(evaluateBounties(extracted), ['first_haul', 'abyssal_choir']);
});

test('saddle cells resolve both topologies and sonar measures perpendicular distance to a diagonal cliff', () => {
  for (const [rock, water, patches] of [[1, -2, 2], [2, -1, 1]]) {
    const w = contourField(Float32Array.of(rock, water, water, rock), 1, 1, 40, 40, 40);
    assert.equal(w.getCellRockPolygons(0, 0).length, patches);
    close(w.sampleField(10, 20), (rock + water) / 2);
    assert.equal(w.isSolid(20, 20), patches === 1);
    assert.equal(w.insideContour(20, 20), patches === 1);
    assert.deepEqual(w.getCellRockPolygons(-1, 0), []);
  }
  const diagonal = { x1: 40, y1: 0, x2: 0, y2: 40, nx: -Math.SQRT1_2, ny: -Math.SQRT1_2 };
  const world = { getSegmentsInBounds: () => [diagonal], nodes: [], wrecks: [], vents: [] };
  const sub = createSubmarineState({}, { x: 5, y: 5 }), ac = createAcousticsState();
  assert.ok(triggerSonarPing(ac, sub, stats, world));
  close(ac.waves[0].contacts[0].distance, Math.hypot(15, 15));
  for (let i = 0; i < 2; i++) stepAcoustics(ac, sub, world, [], [], stats, {}, dt);
  assert.equal(ac.echoSegments.length, 0);
  stepAcoustics(ac, sub, world, [], [], stats, {}, dt);
  assert.equal(ac.echoSegments.length, 1);
});

test('all four seeded monuments fit navigable water and frame real salvage', () => {
  const expected = [['mooring_boom', 180, 300], ['geothermal_rig', 500, 680],
    ['predecessor_b07', 920, 1120], ['choir_amphitheater', 1480, 1620]];
  for (const seed of [5, 91, 153, 'monuments']) {
    const world = generateWorld(seed);
    assert.deepEqual(world.landmarks, generateWorld(seed).landmarks);
    assert.ok(reachableDepth(world) > 1610);
    assert.deepEqual(world.landmarks.map(l => l.kind), expected.map(e => e[0]));
    for (const [index, site] of world.landmarks.entries()) {
      const [, low, high] = expected[index];
      assert.ok(site.y >= low * 10 && site.y <= high * 10);
      assert.ok(!world.sampleCollision(site.x, site.y, site.radius).collided);
      if (site.targetId) {
        const target = [...world.vaults, ...world.nodes].find(n => n.id === site.targetId);
        assert.ok(target && !target.opened && !target.harvested);
        const separation = Math.hypot(target.x - site.x, target.y - site.y);
        if (site.kind === 'predecessor_b07') assert.ok(separation > site.radius + target.radius && separation < 120);
        else assert.ok(separation < site.radius);
      }
    }
  }
});

test('B-07 sends true SOS dot/dash timing and a directional contact out to 850/1275 px', () => {
  const world = generateWorld(91), site = world.landmarks[2];
  world.seaState = SEA_STATES.find(state => state.id === 'calm_abyss');
  const ac = createAcousticsState(), sub = createSubmarineState();
  const pattern = '1010100011101110111000101010000000';
  for (let i = 0; i < 2 * pattern.length; i++) assert.equal(sosPulseAt((i + 0.5) * 0.14), pattern[i % pattern.length] === '1');
  for (const [silentRunning, distance, heard] of [[false, 849, true], [false, 851, false], [true, 1274, true], [true, 1276, false]]) {
    Object.assign(sub, { x: site.x - 0.6 * distance, y: site.y + 0.8 * distance, silentRunning });
    stepAcoustics(ac, sub, world, [], [], stats, {}, dt);
    const signal = ac.bearings.find(b => b.kind === 'sos');
    assert.equal(!!signal, heard);
    if (signal) {
      close(signal.angle, Math.atan2(-0.8, 0.6));
      close(signal.distance, distance);
      assert.equal(signal.pulse, sosPulseAt(ac.listenTime));
    }
  }
});

test('sonar charts unexplored remote contacts; first approach transmits only once per dive', () => {
  const sim = new AbyssSimulation({ seed: 37, upgrades: { hull: 4, sonar: 4 } });
  const site = sim.world.landmarks[2], initial = sim.getStateSnapshot().chartState;
  assert.ok(initial.exploredCells.length > 0);
  assert.deepEqual(initial.discoveredLandmarks, []);
  const listening = sim.world.currents.map(z => ({ ...z, range: Math.hypot(site.x - z.x, site.y - z.y) }));
  const seat = listening.find(z => z.range > 320 && z.range < 1000);
  // A clear spot outside the passive survey radius, still within ping range.
  let start = seat;
  for (let angle = 0; !start && angle < 2 * Math.PI; angle += 0.05) {
    const x = site.x + 400 * Math.cos(angle), y = site.y + 400 * Math.sin(angle);
    if (!sim.world.sampleCollision(x, y, 25).collided) start = { x, y };
  }
  assert.ok(start);
  Object.assign(sim.sub, { x: start.x, y: start.y });
  sim.creatures = [];
  ticks(sim, 1);
  assert.ok(!sim.chartState.discoveredLandmarks.includes(site.id));
  assert.ok(sim.triggerPing());
  const returns = ticks(sim, 120);
  assert.ok(sim.chartState.discoveredLandmarks.includes(site.id));
  assert.ok(returns.some(e => e.type === 'SONAR_ECHO_RETURN' && e.kind === 'landmark'));
  assert.ok(!returns.some(e => e.type === 'LANDMARK_DISCOVERED' && e.id === site.id));
  const charted = sim.chartState.exploredCells.length;
  for (const point of [site, sim.world.vents[0], sim.world.nodes.find(n => n.kind === 'choir_heart')]) {
    const normal = sim.world.sampleSignedDistance(point.x, point.y);
    Object.assign(sim.sub, { x: point.x + normal.nx * 30, y: point.y + normal.ny * 30 });
    const visited = ticks(sim, 2);
    if (point === site) assert.equal(visited.filter(e => e.type === 'LANDMARK_DISCOVERED' && e.id === site.id).length, 1);
  }
  Object.assign(sim.sub, { x: site.x, y: site.y });
  assert.ok(!ticks(sim, 2).some(e => e.type === 'LANDMARK_DISCOVERED'));
  const chart = sim.getStateSnapshot().chartState;
  assert.ok(chart.discoveredVaults.includes(site.targetId));
  assert.ok(chart.discoveredVents.includes(sim.world.vents[0].id));
  assert.ok(chart.discoveredChoirHeart && chart.exploredCells.length >= charted);
  assert.equal(chart.exploredCells.length, new Set(chart.exploredCells).size);
  chart.exploredCells.length = 0;
  assert.ok(sim.chartState.exploredCells.length >= charted);
});

test('waypoints clamp, replace, clear and retire only inside the arrival radius', () => {
  const sim = new AbyssSimulation({ seed: 53 });
  assert.equal(sim.setNavWaypoint(NaN, 10), false);
  assert.ok(sim.setNavWaypoint(-1, Infinity) === false);
  sim.setNavWaypoint(-40, 1e6);
  assert.deepEqual(sim.getStateSnapshot().navWaypoint, { x: 0, y: sim.world.height });
  sim.clearNavWaypoint();
  assert.equal(sim.navWaypoint, null);
  sim.setNavWaypoint(sim.sub.x + 65, sim.sub.y);
  ticks(sim, 1);
  assert.ok(sim.navWaypoint);
  sim.setNavWaypoint(sim.sub.x + 64.9, sim.sub.y);
  ticks(sim, 1);
  assert.equal(sim.getStateSnapshot().navWaypoint, null);
});

test('smooth silent buoyancy trim adds up to ±140 acceleration, tracks clearance, and resets at dock', () => {
  const sim = new AbyssSimulation({ seed: 55 });
  const site = sim.world.landmarks[0];
  Object.assign(sim.sub, { x: site.x, y: site.y });
  sim.setBuoyancyTrim(5);
  ticks(sim, 1);
  assert.equal(sim.trimTarget, 1);
  assert.ok(sim.sub.buoyancyTrim > 0 && sim.sub.buoyancyTrim < 0.1);
  close(sim.sub.cavernClearance, sim.world.sampleSignedDistance(sim.sub.x, sim.sub.y).distance);
  sim.setBuoyancyTrim(-3);
  ticks(sim, 20);
  assert.ok(sim.sub.buoyancyTrim < 0);
  for (const sign of [-1, 1]) {
    const sub = createSubmarineState({}, { x: site.x, y: site.y, buoyancyTrim: sign });
    const baseline = { ...sub, buoyancyTrim: 0 };
    stepSubmarinePhysics(sub, sim.world, {}, stats, {}, dt);
    stepSubmarinePhysics(baseline, sim.world, {}, stats, {}, dt);
    close((sub.vy - baseline.vy) / dt, sign * 140);
    assert.equal(sub.throttle, baseline.throttle);
    const noise = createAcousticsState();
    for (const s of [sub, baseline]) stepAcoustics(noise, s, sim.world, [], [], stats, {}, dt);
    close(sub.noiseDb, baseline.noiseDb);
  }
  Object.assign(sim.sub, { x: DOCK_ZONE.x, y: DOCK_ZONE.y });
  ticks(sim, 1);
  assert.equal(sim.sub.buoyancyTrim, 0);
  assert.equal(sim.trimTarget, 0);
  sim.sub.breachSerial = 2;
  assert.equal(sim.extractAndFinish().breachesSustained, 2);
});

test('seeded conditions open the dock funnel, populate clear veils and place three regional bonus deposits', () => {
  const seeds = new Map();
  for (let seed = 0; seed < 100; seed++) seeds.set(getSeaStateForSeed(seed).id, seed);
  assert.deepEqual([...seeds.keys()].sort(), ['acoustic_inversion', 'bio_bloom', 'calm_abyss', 'pressure_squall', 'thermal_surge']);
  assert.equal(getSeaStateForSeed('daily-2026-12-03'), getSeaStateForSeed('daily-2026-12-03'));
  for (const [id, seed] of seeds) {
    const world = generateWorld(seed), state = world.seaState;
    assert.equal(state.id, id);
    assert.deepEqual(state, getSeaStateForSeed(seed));
    assert.equal(state.jellyMult, id === 'bio_bloom' ? 1.55 : 1);
    assert.equal(state.ventMult, id === 'thermal_surge' ? 1.32 : 1);
    assert.equal(state.currentMult, id === 'pressure_squall' ? 1.45 : 1);
    assert.equal(state.acousticMult, id === 'acoustic_inversion' ? 1.25 : 1);
    for (let y = 120; y <= 1600; y += 8) assert.ok(!world.sampleCollision(DOCK_ZONE.x, y, 65).collided);
    assert.ok(reachableDepth(world) > 1610);
    const creatures = spawnEcology(world), colonies = creatures.filter(c => c.type === 'SIPHONOPHORE');
    assert.equal(creatures.filter(c => c.type === 'JELLY').length, Math.round(24 * state.jellyMult));
    assert.ok(colonies.length === 5 || colonies.length === 6);
    for (const c of colonies) {
      assert.ok(c.y >= 4600 && c.y <= 15600 && !world.sampleCollision(c.x, c.y, c.radius + 10).collided);
      assert.ok(c.tendrils.length >= 6 && c.tendrils.length <= 8);
      assert.deepEqual([c.agitated, c.stingClock], [0, 0]);
    }
    for (const v of world.vents) assert.ok(v.heatRate >= 12 * state.ventMult && v.force >= 430 * state.ventMult);
    for (const z of world.currents) close(Math.hypot(z.vx, z.vy), z.strength);
    assert.ok(world.currents.every(z => z.strength >= 48 * state.currentMult && z.strength <= 88 * state.currentMult));
    const bonus = world.nodes.slice(world.nodes.findLastIndex(n => n.kind === 'relic') + 1, -1);
    const expected = { thermal_surge: ['thermal_core', 'thermal_core', 'thermal_core'],
      bio_bloom: ['abyssal_crystal', 'abyssal_crystal', 'abyssal_crystal'],
      pressure_squall: ['sunken_crate', 'titanium_scrap', 'sunken_crate'] };
    assert.deepEqual(bonus.map(n => n.typeId), expected[id] ?? []);
    for (const n of bonus) assert.ok(n.y >= n.minDepth * 10 && n.y <= n.maxDepth * 10);
  }
});

test('inversion extends sonar, passive veil bearings and predator hearing by 25 percent', () => {
  const sim = new AbyssSimulation({ seed: 9 }), { world, sub } = sim;
  const veil = sim.creatures.find(c => c.type === 'SIPHONOPHORE');
  const stalker = sim.creatures.find(c => c.type === 'STALKER');
  Object.assign(veil, { x: sub.x + 300, y: sub.y });
  for (const state of SEA_STATES.filter(s => ['calm_abyss', 'acoustic_inversion'].includes(s.id))) {
    world.seaState = state;
    const ac = createAcousticsState(), inversion = state.acousticMult > 1;
    assert.ok(triggerSonarPing(ac, sub, sim.stats, world));
    close(ac.waves[0].range, sim.stats.sonarRange * state.acousticMult);
    const hunter = { ...stalker, x: sub.x + 550, y: sub.y };
    stepEcology([hunter], world, sub, { active: false }, ac, [], sim.stats, dt, []);
    assert.equal(hunter.target?.kind === 'sonar', inversion);
    for (let i = 0; i < 60; i++) stepAcoustics(ac, sub, world, [veil], [], sim.stats, {}, dt);
    const bearing = ac.bearings.find(b => b.kind === 'veil');
    assert.equal(!!bearing, inversion);
    if (bearing) assert.equal(bearing.label, 'Siphonophore veil');
    const echo = ac.echoBlips.find(b => b.id === veil.id);
    assert.equal(echo.kind, 'SIPHONOPHORE');
    assert.equal(echo.isHostile, false);
  }
});

test('jettison protects artifacts, preserves cargo value through recovery and queues exactly once', () => {
  const sim = new AbyssSimulation({ seed: 'hatch' }), { sub, world } = sim;
  world.nodes = [];
  sim.creatures = [];
  const item = (kind, typeId, value, mass) => ({ id: typeId, typeId, kind, name: typeId, value, mass });
  const relic = item('relic', 'abyssal_bell', 1, 12), heart = item('choir_heart', 'choir_heart', 900, 14);
  const crate = item('salvage', 'sunken_crate', 68, 10), alloy = item('salvage', 'copper_alloy', 34, 5);
  Object.assign(sub, { cargo: [relic, crate, heart, alloy], cargoMass: 41, vx: 8 });
  assert.ok(sim.jettisonCargo(99));
  const [pod] = world.nodes;
  assert.deepEqual([pod.typeId, pod.x, pod.y, pod.vx, pod.vy, pod.mineTime, pod.mineProgress, pod.harvested, pod.dropped],
    [alloy.typeId, sub.x, sub.y + sub.radius + 14, 2, 36, 0.65, 0, false, true]);
  assert.equal(sub.cargoMass, 36); assert.equal(sub.vy, -14);
  assert.ok(sim.acoustics.noiseEvents.some(e => e.kind === 'jettison' && e.db === 68));
  const [e] = ticks(sim, 1);
  assert.equal(e.type, 'CARGO_JETTISONED'); assert.deepEqual(e.item, alloy);
  assert.ok(pod.y > e.y && pod.vx < 2);
  // The pilot can point at a drifting pod before enabling the cutter.
  sim.setInput({ aimAngle: Math.PI / 2 });
  ticks(sim, 1);
  assert.equal(sub.aimTarget.id, pod.id);
  assert.equal(sub.cutterTarget, null);
  sim.stats.cargoCapacity = 3;
  sim.setInput({ firingCutter: true });
  ticks(sim, 1);
  assert.ok(sub.aimTarget.blockedFull && sub.cutterBlockedFull);
  assert.equal(pod.mineProgress, 0);
  sim.stats.cargoCapacity = 5;
  assert.ok(has(ticks(sim, 43), 'HARVEST_COMPLETE'));
  assert.ok(pod.harvested && !sub.cutterBlockedFull);
  assert.deepEqual([sub.cargoMass, sub.cargo.at(-1).value], [41, 34]);
  sim.setInput({ wantJettison: true, jettisonIndex: 2, firingCutter: false });
  assert.deepEqual(sim.step(dt / 3), []);
  sim.setInput({ wantJettison: false, jettisonIndex: 0 });
  const dropped = sim.step(0.1).filter(e => e.type === 'CARGO_JETTISONED');
  assert.deepEqual(dropped.map(e => e.item), [heart]);
  for (const expected of [alloy, crate, relic]) {
    assert.ok(sim.jettisonCargo());
    assert.equal(world.nodes.at(-1).typeId, expected.typeId);
  }
  assert.equal(sim.jettisonCargo(), false);
  assert.equal(sub.cargoMass, 0);
  assert.equal(new Set(world.nodes.map(n => n.id)).size, world.nodes.length);
  assert.ok(sim.extractAndFinish());
  sub.cargo.push(crate);
  assert.equal(sim.jettisonCargo(0), false);
});

test('a dropped canister settles on a rock floor and full cargo leaves a vault cuttable', () => {
  const sim = new AbyssSimulation({ seed: 'floor' }), { sub, world } = sim;
  const floor = sub.y + 65, pod = { ...world.nodes[0], y: sub.y + 30, x: sub.x, dropped: true, vx: 0, vy: 36 };
  const vault = { ...world.vaults[0], x: sub.x + 65, y: sub.y };
  const chamber = { ...world, nodes: [pod], vaults: [vault], sampleCollision(x, y, radius) {
    return { collided: y + radius > floor, penetration: y + radius - floor, nx: 0, ny: -1 };
  } };
  sub.aimAngle = 0;
  sub.cargo = Array(sim.stats.cargoCapacity).fill(pod);
  for (let i = 0; i < 240; i++) stepSubsystems(sub, chamber, {}, sim.stats, {}, sim.acoustics, [], dt, []);
  close(pod.y + pod.radius, floor, 0.03); assert.ok(Math.abs(pod.vy) < 1);
  assert.equal(sub.aimTarget.id, vault.id);
  assert.ok(sub.aimTarget.isVault && !sub.aimTarget.blockedFull);
  stepSubsystems(sub, chamber, { firingCutter: true }, sim.stats, {}, sim.acoustics, [], dt, []);
  assert.ok(vault.cutProgress > 0 && sub.aimTarget.progress === vault.cutProgress && !sub.cutterBlockedFull);
});

test('veil shelter masks the current tick, stacks with vents and persists after leaving', () => {
  const sim = new AbyssSimulation({ seed: 'veil-mask' }), { sub, world } = sim;
  const colony = sim.creatures.find(c => c.type === 'SIPHONOPHORE');
  sim.creatures = [colony];
  Object.assign(colony, { x: sub.x + 24, y: sub.y, homeX: sub.x, homeY: sub.y });
  sim.toggleFloodlight();
  sim.setInput({ moveY: 1 });
  ticks(sim, 1);
  assert.ok(sub.inSiphonophore && sub.veilUsed);
  const masked = sub.noiseDb;
  assert.equal(sub.veilMaskDb, 20);
  stepAcoustics(sim.acoustics, sub, world, [colony], [], sim.stats, { ventMaskDb: 7 }, dt);
  close(sub.noiseDb, masked - 7);
  colony.y += 350;
  ticks(sim, 1);
  assert.ok(!sub.inSiphonophore && sub.veilUsed);
  close(sub.noiseDb, masked + 20);
  Object.assign(colony, { x: sub.x, y: sub.y });
  sim.toggleSilentRunning();
  sub.vx = 100;
  ticks(sim, 1);
  assert.ok(sub.inSiphonophore && !colony.agitated);
  assert.equal(sim.getDiveSummary().veilUsed, true);
});

test('disturbed veils sting at 0.75 s intervals, stop under EMP, and attribute a fatal sting', () => {
  const sim = new AbyssSimulation({ seed: 'veil-sting' }), { sub } = sim;
  const colony = sim.creatures.find(c => c.type === 'SIPHONOPHORE');
  sim.creatures = [colony];
  Object.assign(colony, { x: sub.x, y: sub.y + 35, homeX: sub.x, homeY: sub.y });
  const hits = [], heat = sub.heat;
  for (let i = 0; i < 98; i++) {
    if (has(ticks(sim, 1), 'SIPHONOPHORE_STING')) hits.push(i);
  }
  assert.equal(hits.length, 2);
  assert.equal(hits[1] - hits[0], 45);
  close(sub.hull, 100 - (98 - hits[0]) * 3.5 * dt);
  assert.ok(sub.heat > heat && colony.agitated === 1 && !sub.inSiphonophore && !sub.veilUsed);
  assert.ok(sim.triggerEmp());
  assert.equal(colony.stunTimer, 4); assert.equal(colony.agitated, 0);
  const hull = sub.hull;
  assert.ok(!has(ticks(sim, 240), 'SIPHONOPHORE_STING'));
  close(sub.hull, hull);
  // A dark, fast pass is also disturbing even with the beam off.
  sim.toggleFloodlight();
  Object.assign(colony, { x: sub.x, y: sub.y, agitated: 0.5, stunTimer: 0 });
  Object.assign(sub, { hull: 0.01, vx: 90 });
  assert.ok(has(ticks(sim, 1), 'SIPHONOPHORE_STING'));
  assert.equal(sim.getDiveSummary().causeOfLoss, 'PREDATOR_ATTACK');
  assert.equal(sim.status, 'DESTROYED');
});

test('deep-only tremors follow a seeded clock, peak smoothly and mask propulsion for predators', () => {
  const sim = new AbyssSimulation({ seed: 'tremors', upgrades: { hull: 4 } });
  const twin = new AbyssSimulation({ seed: 'tremors' }), { sub, world, acoustics } = sim;
  const initial = sim.seismicCooldown;
  assert.equal(initial, twin.seismicCooldown);
  assert.ok(initial >= 50 && initial <= 75);
  ticks(sim, 6);
  assert.equal(sim.seismicCooldown, initial);
  const site = world.landmarks[1], stalker = sim.creatures.find(c => c.type === 'STALKER');
  sim.creatures = []; world.vents = []; world.currents = [];
  Object.assign(sub, { x: site.x, y: site.y });
  sim.seismicCooldown = dt;
  const event = ticks(sim, 1).find(e => e.type === 'SEISMIC_TREMOR');
  assert.deepEqual(event, { type: 'SEISMIC_TREMOR', depth: sub.depthMeters, intensity: 1 });
  assert.equal(sub.seismicTimer, 4.5);
  assert.ok(sim.seismicCooldown >= 50 && sim.seismicCooldown <= 75);
  ticks(sim, 67); close(sub.seismicIntensity, 0.5, 0.01);
  ticks(sim, 68); close(sub.seismicIntensity, 1);
  assert.ok(sim.particles.some(p => p.kind === 'silt' && p.vy < 0));
  assert.ok(Math.hypot(sim.camera.shakeX, sim.camera.shakeY) > 0);
  sub.throttle = 0.7; sub.lightActive = false;
  const heard = intensity => {
    sub.seismicIntensity = intensity;
    stepAcoustics(acoustics, sub, world, [], [], sim.stats, {}, dt);
    const listener = { ...stalker, x: sub.x + 22, y: sub.y };
    stepEcology([listener], world, sub, { active: false }, acoustics, [], sim.stats, dt, []);
    return listener.target?.kind === 'sub';
  };
  assert.ok(heard(0)); const loud = sub.noiseDb;
  assert.equal(heard(1), false);
  close(sub.noiseDb, loud - 18); close(sub.seismicMaskDb, 18);
  assert.ok(acoustics.noiseHistory.at(-1).db > sub.noiseDb);
  ticks(sim, 136);
  assert.deepEqual([sub.seismicTimer, sub.seismicIntensity, sub.seismicMaskDb], [0, 0, 0]);
});

test('only first approaches count in the dive summary and archive metadata matches the monuments', () => {
  const sim = new AbyssSimulation({ seed: 'archive', upgrades: { hull: 4 } });
  sim.creatures = [];
  assert.deepEqual(sim.getStateSnapshot().seaState, getSeaStateForSeed(sim.seed));
  assert.deepEqual(LANDMARK_IDS, sim.world.landmarks.map(l => l.id));
  for (const [i, site] of sim.world.landmarks.entries()) {
    const meta = LANDMARK_META[i];
    assert.ok(meta.name && meta.zhName && meta.noteZh && meta.stratum === i + 1);
    assert.ok(site.y / 10 >= meta.depthBand[0] && site.y / 10 <= meta.depthBand[1]);
  }
  sim.acoustics.echoBlips.push({ id: 'mooring_boom', remaining: 2 });
  ticks(sim, 1);
  assert.deepEqual(sim.chartState.discoveredLandmarks, ['mooring_boom']);
  assert.deepEqual(sim.getDiveSummary().landmarksDiscovered, []);
  for (const site of sim.world.landmarks.slice(1, 3)) {
    Object.assign(sim.sub, { x: site.x, y: site.y });
    assert.equal(ticks(sim, 3).filter(e => e.type === 'LANDMARK_DISCOVERED').length, 1);
  }
  Object.assign(sim.sub, sim.world.spawnPoint);
  const summary = sim.extractAndFinish();
  assert.deepEqual(summary.landmarksDiscovered, ['geothermal_rig', 'predecessor_b07']);
  assert.equal(summary.seaStateId, sim.world.seaState.id);
  assert.equal(summary.veilUsed, false);
  assert.ok(evaluateBounties(summary).includes('trench_surveyor'));
  summary.landmarksDiscovered.pop();
  assert.equal(sim.landmarksDiscovered.length, 2);
});
