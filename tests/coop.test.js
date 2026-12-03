import test from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoopAbyssSimulation, FLEET_LIVERIES } from '../public/js/engine/coop-simulation.js';
import { FIXED_DT as dt, getSeaStateForSeed } from '../public/js/engine/constants.js';
import { stepEcologyMulti, stepVeilContactsMulti } from '../public/js/engine/ecology.js';
import { createAppServer } from '../server/server.js';
import { createWebSocketServer } from '../server/ws.js';

function fleet(count = 2) {
  return new CoopAbyssSimulation({ seed: 917, pilots: Array.from({ length: count }, (_, i) => ({ id: 'abcd'[i] })) });
}
function ticks(f, count) {
  const events = [];
  for (let i = 0; i < count; i++) events.push(...f.tick().events);
  return events;
}
function event(events, type, id) {
  const found = events.find(e => e.type === type && e.pilotId === id);
  assert.ok(found, type + ' for ' + id);
  return found;
}
function crystal(value = 160) {
  return { id: 'sample', typeId: 'abyssal_crystal', kind: 'salvage', name: 'Crystal', mass: 7, value };
}

test('four fleet berths share terrain, separate elastically, and expose all raycast lights', () => {
  const f = fleet(4);
  assert.deepEqual(f.world.seaState, getSeaStateForSeed(917));
  let previous;
  for (const [i, p] of f.pilots.entries()) {
    assert.equal(p.world, f.world);
    assert.equal(p.callsign, FLEET_LIVERIES[i].callsign);
    assert.ok(f.canPilotDock(p.id));
    if (previous) assert.ok(p.sub.x - previous.x >= 44);
    previous = p.sub;
  }
  const [a, b] = f.pilots;
  b.sub.x = a.sub.x;
  ticks(f, 12);
  assert.ok(b.sub.x - a.sub.x >= 44);
  assert.equal(a.sub.hull, a.stats.maxHull);
  const snapshot = f.getPilotSnapshot('a', { fullChart: true });
  assert.equal(snapshot.peers.length, 4);
  for (const peer of snapshot.peers) {
    assert.equal(peer.lightPolygon.length, 60);
    assert.ok(peer.lightState.active);
  }
  assert.equal(snapshot.noiseHistory.length, 64);
  assert.equal(snapshot.bearings.filter(b => b.kind === 'ally').length, 3);
  assert.deepEqual(snapshot, JSON.parse(JSON.stringify(snapshot)));
});

test('identical fleet controls and shared seismic clock replay identically across frame batching', () => {
  const f = fleet(), replay = fleet();
  for (const sim of [f, replay]) {
    sim.pilots[1].sub.y = 4000;
    sim.seismicCooldown = dt;
    sim.setPilotInput('a', { moveX: 0.25, aimAngle: -0.2 });
    sim.setPilotTrim('b', 0.5);
    sim.queuePilotCommand('b', 'beacon');
    sim.queuePilotCommand('a', 'ping');
  }
  const events = ticks(f, 60);
  assert.equal(events.filter(e => e.type === 'SEISMIC_TREMOR').length, 1);
  for (let i = 0; i < 10; i++) replay.step(0.1);
  assert.deepEqual(f.getPilotSnapshot('a', { fullChart: true }), replay.getPilotSnapshot('a', { fullChart: true }));
  assert.ok(f.seismicTimer > 3);
  assert.ok(f.particles.length <= 280);
});

test('blind leviathan chooses received sound from either pilot, physical flare, or a fixed sonar origin', () => {
  const f = fleet(), [a, b] = f.pilots;
  const leviathan = f.creatures.find(c => c.type === 'LEVIATHAN');
  f.creatures = [leviathan];
  Object.assign(leviathan, { x: 1220, y: 220 });
  Object.assign(a.sub, { x: 950, y: 220 });
  Object.assign(b.sub, { x: 1300, y: 220 });
  f.setPilotInput('b', { moveX: 1, firingCutter: true });
  f.setPilotInput('a', { aimAngle: 0 });
  event(f.tick().events, 'CREATURE_ALERT', 'b');
  assert.equal(leviathan.target.pilotId, 'b');
  f.setPilotInput('b', { firingCutter: false });
  f.queuePilotCommand('a', 'ping');
  const origin = a.sub.x;
  event(f.tick().events, 'SONAR_PING', 'a');
  assert.equal(leviathan.target.kind, 'sonar');
  assert.equal(leviathan.target.x, origin);
  assert.equal(f.acoustics.noiseEvents.find(n => n.kind === 'sonar').db, 118);
  assert.equal(b.sonarCooldown, 0);
  a.sub.x = 1080;
  f.tick();
  assert.equal(leviathan.target.x, origin);
  f.queuePilotCommand('a', 'decoy');
  event(f.tick().events, 'DECOY_LAUNCHED', 'a');
  assert.equal(leviathan.target.kind, 'decoy');
  assert.equal(leviathan.target.x, f.gear.activeDecoys[0].x);
  f.queuePilotCommand('b', 'ping');
  event(f.tick().events, 'SONAR_PING', 'b');
  ticks(f, 45);
  assert.ok(f.acoustics.echoSegments.length);
  assert.ok(f.acoustics.echoBlips.some(e => e.id === leviathan.id));
});

test('creature senses select the lit, powered, cutting, or wake-producing peer and tag contact damage', () => {
  const f = fleet(), [a, b] = f.pilots;
  Object.assign(a.sub, { x: 1175, y: 200, floodlightOn: false });
  Object.assign(b.sub, { x: 1270, y: 200, aimAngle: Math.PI });
  const run = (type, overrides) => {
    const c = f.creatures.find(c => c.type === type);
    Object.assign(c, { x: 1200, y: 200 }, overrides);
    const events = [];
    stepEcologyMulti([c], f.world, f.pilots, f.acoustics, [], dt, events);
    return { c, events };
  };
  const stalker = run('STALKER');
  event(stalker.events, 'CREATURE_ALERT', 'b');
  event(stalker.events, 'HULL_IMPACT', 'a');
  Object.assign(b.sub, { x: 1250, totalLoad: 90 });
  event(run('EEL_SWARM').events, 'EEL_ZAP', 'b');
  b.sub.cutterTarget = { id: f.creatures.find(c => c.type === 'MIMIC').id };
  event(run('MIMIC', { cut: true }).events, 'CREATURE_ALERT', 'b');
  b.sub.vx = 50;
  const { c } = run('JELLY', { vx: 0, vy: 0 });
  assert.ok(c.vx < 0);
  const veil = f.creatures.find(c => c.type === 'SIPHONOPHORE');
  Object.assign(veil, { x: 1200, y: 200, agitated: 0.75 });
  a.sub.silentRunning = true;
  const events = [];
  stepVeilContactsMulti([veil], f.pilots, dt, events);
  assert.ok(a.sub.inSiphonophore);
  event(events, 'SIPHONOPHORE_STING', 'b');
  assert.ok(Math.abs(veil.agitated - (0.75 + dt * 1.4)) < 1e-9);
});

test('lockdown broadcasts global SOS, enforces weld range and aim, and restores a damaged hull', () => {
  const f = fleet(), [a, b] = f.pilots;
  f.creatures = [];
  Object.assign(a.sub, { oxygen: 0, breaches: [{ weld: 0 }], bilgeWater: 84 });
  event(f.tick().events, 'ALLY_DOWNED', 'a');
  assert.equal(a.downedTimer, 60);
  assert.equal(a.sub.destroyed, false);
  assert.equal(a.sub.hull, 0);
  assert.equal(f.getPilotSnapshot('b').peers[0].lightPolygon.length, 0);
  const origin = b.sub.y;
  b.sub.y = 2400;
  b.sub.bilgePumpActive = true;
  f.tick();
  assert.equal(a.rescueProgress, 0);
  assert.ok(b.bearings.some(s => s.kind === 'ally_sos' && s.label === 'B-09 SOS' && s.distance > 1600));
  Object.assign(b.sub, { y: origin, bilgePumpActive: false });
  f.setPilotInput('b', { firingCutter: true, aimAngle: 0 });
  f.tick();
  assert.equal(a.rescueProgress, 0);
  f.setPilotInput('b', { firingCutter: true, aimAngle: Math.PI });
  ticks(f, 60);
  assert.equal(b.rescuingTargetId, 'a');
  assert.ok(Math.abs(a.rescueProgress - 0.35) < 1e-8);
  assert.ok(f.acoustics.noiseEvents.some(n => n.kind === 'weld' && n.db === 42 && n.pilotId === 'b'));
  assert.ok(f.particles.some(p => p.kind === 'sparks'));
  f.setPilotInput('b', { firingCutter: false, aimAngle: 0 });
  b.sub.bilgePumpActive = true;
  const rescued = event(ticks(f, 112), 'ALLY_RESCUED', 'a');
  assert.equal(rescued.rescuerId, 'b');
  assert.equal(a.status, 'ACTIVE');
  assert.equal(a.sub.hull, Math.ceil(a.stats.maxHull * 0.4));
  assert.equal(a.sub.oxygen, 50);
  assert.deepEqual(a.sub.breaches, []);
  assert.equal(a.sub.bilgeWater + a.rescueProgress + a.downedTimer, 0);
});

test('emergency reserves expire at sixty seconds; last extraction and simultaneous losses finalize the fleet', () => {
  const f = fleet();
  f.creatures = [];
  f.pilots[0].sub.hull = 0;
  f.tick();
  ticks(f, 3599);
  assert.equal(f.pilots[0].status, 'DOWNED');
  event(f.tick().events, 'SUB_DESTROYED', 'a');
  assert.ok(f.pilots[0].sub.destroyed);
  assert.equal(f.status, 'ACTIVE');
  const abandoned = fleet();
  abandoned.pilots[1].sub.hull = 0;
  abandoned.tick();
  assert.ok(abandoned.extractPilot('a'));
  event(abandoned.step(dt).events, 'SUB_DESTROYED', 'b');
  assert.equal(abandoned.status, 'FINISHED');
  const lost = fleet();
  for (const p of lost.pilots) p.sub.oxygen = 0;
  assert.equal(lost.tick().events.filter(e => e.type === 'SUB_DESTROYED').length, 2);
  assert.equal(lost.status, 'FINISHED');
  const solo = fleet(1);
  solo.pilots[0].sub.hull = 0;
  assert.equal(event(solo.tick().events, 'SUB_DESTROYED', 'a').cause, 'HULL_BREACHED');
});

test('tactical radio clamps position and enforces per-pilot cooldown and marker lifetime', () => {
  const f = fleet();
  assert.equal(f.sendFleetPing('a', 'unknown'), false);
  assert.ok(f.sendFleetPing('a', 'danger', -99, Infinity));
  assert.equal(f.fleetPings[0].x, 0);
  assert.equal(f.fleetPings[0].y, f.pilots[0].sub.y);
  assert.ok(f.sendFleetPing('b', 'return', 1e5, 1e5));
  assert.equal(f.fleetPings[1].x, f.world.width);
  assert.equal(f.fleetPings[1].y, f.world.height);
  const first = f.fleetPings[0].id;
  event(ticks(f, 89), 'FLEET_PING', 'a');
  assert.equal(f.sendFleetPing('a'), false);
  f.tick();
  assert.ok(f.sendFleetPing('a'));
  ticks(f, 299);
  assert.ok(f.fleetPings.some(p => p.id === first));
  f.tick();
  assert.deepEqual(f.fleetPings.map(p => p.kind), ['gather']);
});

test('chart delta is a shared append-only survey; a teammate can mine a moving jettisoned crystal', () => {
  const f = fleet(), [a, b] = f.pilots;
  f.creatures = [];
  const initial = f.getPilotSnapshot('a', { fullChart: true }).chartState.exploredCells;
  Object.assign(a.sub, { y: 620, x: 1200 });
  Object.assign(b.sub, { y: 620, x: 1280 });
  a.sub.cargo.push(crystal());
  f.queuePilotCommand('a', 'jettison', { index: 0 });
  const { exploredDelta, events } = f.tick();
  event(events, 'CARGO_JETTISONED', 'a');
  assert.ok(exploredDelta.length > 0);
  const chart = f.getPilotSnapshot('b', { exploredDelta }).chartState;
  assert.equal(chart.exploredCells, undefined);
  assert.deepEqual(chart.exploredDelta, exploredDelta);
  assert.deepEqual([...initial, ...exploredDelta], f.chartState.exploredCells);
  assert.equal(new Set(f.chartState.exploredCells).size, chart.totalExplored);
  const pod = f.world.nodes.find(n => n.dropped);
  assert.ok(Math.abs(pod.y - (620 + 36 + (36 * Math.exp(-1.25 * dt) + 44 * dt) * dt)) < 1e-8);
  for (let i = 0; i < 60 && !pod.harvested; i++) {
    f.setPilotInput('b', { aimAngle: Math.atan2(pod.y - b.sub.y, pod.x - b.sub.x), firingCutter: true });
    f.tick();
  }
  assert.equal(a.sub.cargo.length, 0);
  assert.equal(b.sub.cargo[0].value, 160);
  assert.ok(!f.getPilotSnapshot('a').nodes.some(n => n.id === pod.id));
});

test('vault breach spawns one shared reward and source; beacons, EMP and ballast reach the fleet', () => {
  const f = fleet(), [a, b] = f.pilots, vault = f.world.vaults[0];
  const eel = f.creatures.find(c => c.type === 'EEL_SWARM');
  Object.assign(vault, { x: 1200, y: 180, cutProgress: 0.9999 });
  Object.assign(eel, { x: 1250, y: 180 });
  for (const p of [a, b]) f.setPilotInput(p.id, { firingCutter: true, aimAngle: Math.atan2(vault.y - p.sub.y, vault.x - p.sub.x) });
  for (const cmd of ['beacon', 'emp', 'ballast']) f.queuePilotCommand('b', cmd);
  const { events } = f.tick();
  event(events, 'VAULT_BREACHED', 'a');
  assert.equal(events.filter(e => e.type === 'VAULT_BREACHED').length, 1);
  assert.ok(eel.stunTimer > 4);
  assert.ok(a.bearings.some(e => e.kind === 'beacon'));
  assert.ok(f.acoustics.noiseEvents.some(e => e.kind === 'ballast' && e.pilotId === 'b'));
  assert.ok(f.acoustics.noiseEvents.some(e => e.kind === 'vault_breach' && e.pilotId === 'a'));
  const seen = f.getPilotSnapshot('b');
  assert.ok(seen.vaults[0].opened);
  assert.equal(seen.nodes.filter(n => n.id.startsWith(vault.id + '-loot-')).length, vault.rewardCount);
  assert.equal(seen.empWaves.length, 1);
});

test('only extracted hauls fund synergy credits; the existing completion endpoint awards them', async t => {
  const f = fleet(3);
  const [a, b, c] = f.pilots;
  a.sub.cargo.push(crystal(160));
  b.sub.cargo.push(crystal(34));
  c.sub.cargo.push(crystal(900));
  c.sub.hull = 0;
  f.tick();
  assert.ok(f.extractPilot(a.id));
  assert.equal(f.status, 'ACTIVE');
  assert.ok(f.extractPilot(b.id));
  const summary = f.getPilotSummary(a.id);
  assert.equal(summary.coopBonusCredits, 8);
  assert.equal(summary.creditsEarned, 168);
  assert.equal(f.getPilotSummary(b.id).creditsEarned, 74);
  assert.equal(f.getPilotSummary(c.id).creditsEarned, 0);
  assert.equal(summary.fleetSummaries.length, 3);
  const dir = await mkdtemp(join(tmpdir(), 'abyss-coop-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { base } = await app(t, { dataFile: join(dir, 'store.json') });
  const response = await fetch(base + '/api/dives/complete', { method: 'POST', body: JSON.stringify(summary) });
  assert.equal(response.status, 200);
  const { diveRecord, profile } = await response.json();
  assert.equal(diveRecord.creditsEarned, 168);
  assert.equal(profile.credits, 80 + 168 + diveRecord.bountyCredits);
});

async function app(t, opts) {
  const { server, coop } = createAppServer(opts);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const close = () => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  t.after(async () => { if (server.listening) await close(); });
  return { base, coop, close };
}

class Client {
  constructor(base) {
    this.ws = new globalThis.WebSocket(base.replace('http:', 'ws:') + '/ws');
    this.inbox = [];
    this.delivery = new EventEmitter();
    this.ws.addEventListener('message', ({ data }) => {
      this.inbox.push(JSON.parse(data));
      this.delivery.emit('received');
    });
    this.closed = new Promise(resolve => this.ws.addEventListener('close', resolve, { once: true }));
  }
  send(type, fields = {}) { this.ws.send(JSON.stringify({ type, ...fields })); }
  async take(type, matches = () => true) {
    const signal = AbortSignal.timeout(4000);
    while (true) {
      const i = this.inbox.findIndex(m => m.type === type && matches(m));
      if (i >= 0) return this.inbox.splice(i, 1)[0];
      await once(this.delivery, 'received', { signal });
    }
  }
}

test('native WebSocket clients complete a lobby, shared dive, command stream and return to port', async t => {
  const { base, close } = await app(t);
  const list = async () => (await (await fetch(base + '/api/coop/rooms')).json()).rooms;
  const a = new Client(base), b = new Client(base);
  const [host, guest] = await Promise.all([a.take('welcome'), b.take('welcome')]);
  a.send('create_room', { name: 'Ada', seed: 917 });
  const { room } = await a.take('room_state');
  assert.match(room.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/);
  assert.equal(room.hostId, host.clientId);
  assert.deepEqual(await list(), [{ code: room.code, hostName: 'Ada', mode: 'standard', seaState: room.seaState, playerCount: 1, maxPlayers: 4, status: 'LOBBY' }]);
  b.send('join_room', { code: room.code, name: 'Bo' });
  const joined = await b.take('room_state');
  assert.equal(joined.you, guest.clientId);
  assert.equal(joined.room.players.length, 2);
  b.send('update_room', { seed: 'wrong' });
  assert.equal((await b.take('error')).code, 'HOST_ONLY');
  a.send('update_room', { mode: 'daily', seed: 'fleet-917' });
  await b.take('room_state', m => m.room.mode === 'daily');
  a.send('start_dive');
  assert.equal((await a.take('error')).code, 'NOT_READY');
  b.send('sync_loadout', { name: 'Beta', upgrades: { hull: 2 } });
  b.send('set_ready', { ready: true });
  a.send('set_ready', { ready: true });
  await a.take('room_state', m => m.room.players.every(p => p.ready));
  a.send('start_dive');
  const [startA, startB] = await Promise.all([a.take('dive_started'), b.take('dive_started')]);
  assert.equal(startB.seed, 'fleet-917');
  assert.equal(startB.snapshot.stats.maxHull, 145);
  assert.equal(startA.snapshot.stats.maxHull, 100);
  assert.deepEqual(startA.snapshot.chartState.exploredCells, startB.snapshot.chartState.exploredCells);
  assert.deepEqual(await list(), []);
  a.send('input', { moveX: 0.4, aimAngle: 0.25 });
  a.send('command', { name: 'ping' });
  b.send('command', { name: 'fleetPing', kind: 'danger', x: 1300, y: 250 });
  for (const client of [a, b]) {
    const sonar = await client.take('state', m => m.events.some(e => e.type === 'SONAR_PING'));
    event(sonar.events, 'SONAR_PING', host.clientId);
    const radio = sonar.events.some(e => e.type === 'FLEET_PING') ? sonar :
      await client.take('state', m => m.events.some(e => e.type === 'FLEET_PING'));
    event(radio.events, 'FLEET_PING', guest.clientId);
    assert.equal(radio.snapshot.fleetPings[0].kind, 'danger');
    assert.equal(radio.snapshot.peers[0].aimAngle, 0.25);
    assert.ok(radio.snapshot.peers[0].vx > 0);
    assert.ok(!('exploredCells' in radio.snapshot.chartState));
  }
  a.send('command', { name: 'dock' });
  await b.take('state', m => m.snapshot.peers[0].status === 'EXTRACTED');
  b.send('command', { name: 'dock' });
  for (const client of [a, b]) {
    const last = await client.take('state', m => m.snapshot.status === 'FINISHED');
    event(last.events, 'ALLY_EXTRACTED', guest.clientId);
    const done = await client.take('dive_finished');
    assert.equal(done.summary.outcome, 'EXTRACTED');
    assert.equal(done.summary.hullRemaining, client === a ? 100 : 145);
    assert.equal(done.room.status, 'SUMMARY');
    assert.equal(done.fleetSummaries.length, 2);
  }
  a.send('return_lobby');
  await b.take('room_state', m => m.room?.status === 'LOBBY' && m.room.seed === 'fleet-917' && m.room.players.every(p => !p.ready));
  a.send('leave_room');
  await a.take('room_state', m => m.room === null);
  await b.take('room_state', m => m.room.hostId === guest.clientId);
  assert.equal((await list())[0].hostName, 'Beta');
  b.ws.close(1000);
  await b.closed;
  a.ws.close(1000);
  await a.closed;
  await close();
});

test('HTTP close drains active WebSockets and stops an in-progress solo room', async t => {
  const { base, close, coop } = await app(t);
  const a = new Client(base);
  await a.take('welcome');
  a.send('create_room');
  await a.take('room_state');
  a.send('start_dive');
  await a.take('state');
  await close();
  assert.equal((await a.closed).code, 1001);
  assert.deepEqual(coop.listOpenRooms(), []);
});
