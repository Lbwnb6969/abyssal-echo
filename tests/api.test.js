import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { BOUNTY_DEFS, DEFAULT_UPGRADES, RELIC_DEFS, UPGRADE_DEFS, getSeaStateForSeed, getUpgradeStats } from '../public/js/engine/constants.js';
import { AbyssApi } from '../public/js/api.js';
import { createAppServer } from '../server/server.js';
import { createStorage } from '../server/storage.js';

const index = '<!doctype html><title>ABYSSAL ECHO</title>';
const relicId = RELIC_DEFS[0].id;
const rewards = Object.fromEntries(BOUNTY_DEFS.map(({ id, reward }) => [id, reward]));
let directory, dataFile, server, store, baseUrl;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'abyssal-echo-api-'));
  const publicDir = join(directory, 'public');
  await mkdir(publicDir);
  await Promise.all([
    writeFile(join(publicDir, 'index.html'), index),
    writeFile(join(publicDir, 'module.mjs'), 'export const ready = true;'),
    writeFile(join(directory, 'package.json'), '{"private":true}'),
  ]);
  dataFile = join(directory, 'data', 'store.json');
  ({ server, store } = createAppServer({ dataFile, publicDir }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    if (server?.listening) {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

async function getJson(path, status = 200, options) {
  const response = await fetch(baseUrl + path, options);
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.match(response.headers.get('content-type'), /^application\/json\b/);
  return body;
}

function post(path, body, status) {
  return getJson(path, status, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function finishDive(overrides = {}, status) {
  return post('/api/dives/complete', {
    outcome: 'EXTRACTED', mode: 'standard', seed: 'api-dive', maxDepth: 304.5,
    durationSec: 128.25, creditsEarned: 0, cargoCount: 0, relicsFound: [], causeOfLoss: null,
    hullRemaining: 100, decoysUsed: 0, alertsTriggered: 1, telemetrySamples: [], ...overrides,
  }, status);
}

test('GET /api/health reports health and allows local CORS', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(response.headers.get('access-control-allow-origin'), '*');

  const preflight = await fetch(`${baseUrl}/api/drydock/service`, { method: 'OPTIONS' });
  assert.equal(preflight.status, 200);
  assert.match(preflight.headers.get('access-control-allow-methods'), /\bPOST\b/);
  assert.match(preflight.headers.get('access-control-allow-headers'), /content-type/i);
  await preflight.text();
});

test('serves the index and module with correct MIME types and rejects traversal', async () => {
  const homepage = await fetch(`${baseUrl}/`);
  assert.equal(homepage.status, 200);
  assert.match(homepage.headers.get('content-type'), /^text\/html\b/);
  assert.equal(await homepage.text(), index);

  const module = await fetch(`${baseUrl}/module.mjs?v=1`);
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type'), /^text\/javascript\b/);
  assert.equal(await module.text(), 'export const ready = true;');

  // The HTTP client preserves the literal path that fetch would normalize.
  const traversalStatus = await new Promise((resolve, reject) => {
    const request = get({ host: '127.0.0.1', port: server.address().port, path: '/../package.json' }, response => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
      response.on('error', reject);
    });
    request.on('error', reject);
  });
  assert.ok([403, 404].includes(traversalStatus), `Unexpected traversal status ${traversalStatus}`);
  await getJson('/%2e%2e%2fpackage.json', 403);
  await getJson('/missing.js', 404);
});

test('validates requests and limits both declared and streamed bodies', async () => {
  await getJson('/api/unknown', 404);
  await getJson('/api/profile', 405, { method: 'POST' });
  await getJson('/api/dives/complete', 400, { method: 'POST', body: '{' });
  await getJson('/api/dives/complete', 400, { method: 'POST', body: '[]' });
  await finishDive({ outcome: 'ACTIVE' }, 400);
  await finishDive({ mode: 'unexpected' }, 400);
  await finishDive({ seed: {} }, 400);
  await post('/api/drydock/service', { action: 'invalid' }, 400);
  await post('/api/upgrades/buy', { systemId: 'constructor' }, 400);
  const limit = 512 * 1024;
  const exactBody = JSON.stringify({ padding: 'a'.repeat(limit - Buffer.byteLength('{"padding":""}')) });
  await getJson('/api/profile/reset', 200, { method: 'POST', body: exactBody });
  const oversized = 'a'.repeat(limit + 1);
  assert.match((await post('/api/profile/reset', { oversized }, 400)).error, /512 KB/);
  const chunks = async function* () {
    yield '{"padding":"';
    yield oversized;
    // Keep the upload in progress after the server crosses the limit.
    await delay(20);
    yield 'a'.repeat(64 * 1024);
    yield '"}';
  };
  const streamed = await getJson('/api/profile/reset', 400, {
    method: 'POST', headers: { Connection: 'close' }, body: chunks(), duplex: 'half',
  });
  assert.match(streamed.error, /512 KB/);
});

test('extraction funds upgrades, unlocks valid relics and persists across a fresh load', async () => {
  const { profile: initial } = await getJson('/api/profile');
  assert.equal(initial.credits, 80);
  assert.equal(initial.hull, 100);
  assert.equal(initial.decoys, 3);
  assert.deepEqual(initial.upgrades, DEFAULT_UPGRADES);
  assert.deepEqual(initial.stats, getUpgradeStats(DEFAULT_UPGRADES));
  assert.equal(initial.crushDepth, initial.stats.crushDepth);
  assert.equal(initial.ballastCharges, initial.stats.ballastCharges);
  const rejected = await post('/api/upgrades/buy', { systemId: 'hull' }, 400);
  assert.match(rejected.error, /insufficient credits/i);

  const telemetrySamples = Array.from({ length: 190 }, (_, t) => ({ t, depth: t, hull: 50, noiseDb: 48, ignored: true }));
  telemetrySamples.push(null, { t: 'bad', depth: 25 });
  const { profile, diveRecord } = await finishDive({ creditsEarned: 600, hullRemaining: 50, decoysUsed: 3,
    relicsFound: [relicId, 'invalid_relic', relicId], telemetrySamples });
  const extractionBalance = initial.credits + 600 + rewards.first_haul + rewards.relic_hunter;
  assert.equal(profile.credits, extractionBalance);
  assert.deepEqual(profile.discoveredRelics, [relicId]);
  assert.deepEqual(diveRecord.relicsFound, [relicId]);
  assert.equal(diveRecord.telemetrySamples.length, 180);
  assert.deepEqual(diveRecord.telemetrySamples[0], { t: 10, depth: 10, hull: 50, noiseDb: 48 });
  assert.equal(diveRecord.telemetrySamples.at(-1).t, 189);
  assert.equal(profile.hull, 50);
  assert.equal(profile.decoys, 0);

  const { profile: upgraded, purchased } = await post('/api/upgrades/buy', { systemId: 'hull' });
  const hullCost = UPGRADE_DEFS.hull.costs[1];
  assert.deepEqual(purchased, { systemId: 'hull', tier: 2, cost: hullCost });
  assert.equal(upgraded.credits, extractionBalance - hullCost);
  assert.equal(upgraded.hull, upgraded.maxHull / 2);
  assert.equal(upgraded.repairCost, Math.ceil((upgraded.maxHull - upgraded.hull) * 0.45));

  const { profile: final } = await post('/api/upgrades/buy', { systemId: 'bay' });
  assert.equal(final.upgrades.bay, 2);
  assert.equal(final.decoys, final.maxDecoys);
  assert.deepEqual(await createStorage({ dataFile }).getProfile(), final);
  assert.deepEqual(await readdir(join(directory, 'data')), ['store.json']);
  assert.deepEqual(await getJson('/api/dives/history'), {
    dives: [diveRecord], records: { deepestMeters: 304.5, bestHaul: 600, totalDives: 1, totalExtracted: 1 },
  });
});

test('drydock repair, restock and full service charge for the work performed', async () => {
  await post('/api/profile/reset');
  const { profile: damaged } = await finishDive({ hullRemaining: 60, decoysUsed: 2 });
  assert.equal(damaged.repairCost, 18);
  assert.equal(damaged.restockCost, 36);

  const { profile: repaired } = await post('/api/drydock/service', { action: 'repair' });
  assert.equal(repaired.hull, 100);
  assert.equal(repaired.decoys, 1);
  assert.equal(repaired.credits, 62);

  const { profile: restocked } = await post('/api/drydock/service', { action: 'restock' });
  assert.equal(restocked.hull, 100);
  assert.equal(restocked.decoys, 3);
  assert.equal(restocked.credits, 26);

  await finishDive({ creditsEarned: 40, hullRemaining: 80, decoysUsed: 2 });
  const { profile: serviced } = await post('/api/drydock/service', { action: 'full' });
  assert.equal(serviced.hull, 100);
  assert.equal(serviced.decoys, 3);
  assert.equal(serviced.credits, 21);
});

test('drydock performs partial service and gives free emergency supplies after damage', async () => {
  await post('/api/profile/reset');
  const hullCost = UPGRADE_DEFS.hull.costs[1];
  await finishDive({ creditsEarned: hullCost - 80 + 29 - rewards.first_haul, hullRemaining: 60, decoysUsed: 3 });
  const { profile: upgraded } = await post('/api/upgrades/buy', { systemId: 'hull' });
  const { profile: stocked } = await post('/api/drydock/service', { action: 'restock' });
  assert.equal(stocked.decoys, 1);
  assert.equal(stocked.credits, 11);
  const { profile: repaired } = await post('/api/drydock/service', { action: 'repair' });
  assert.equal(repaired.hull, upgraded.hull + 24);
  assert.equal(repaired.credits, 0);

  const { profile: towed, diveRecord } = await finishDive({
    outcome: 'DESTROYED', maxDepth: 600, creditsEarned: 999, relicsFound: [relicId], causeOfLoss: ' HULL_BREACHED ',
  });
  const safeHull = Math.ceil(upgraded.maxHull * 0.45);
  assert.equal(towed.hull, safeHull);
  assert.equal(towed.decoys, 1);
  assert.equal(towed.credits, 0);
  assert.equal(towed.upgrades.hull, 2);
  assert.equal(towed.deepestMeters, 600);
  assert.equal(towed.totalExtracted, 1);
  assert.deepEqual(towed.discoveredRelics, []);
  assert.equal(diveRecord.creditsEarned, 0);
  assert.equal(diveRecord.causeOfLoss, 'HULL_BREACHED');
  await post('/api/drydock/service', { action: 'repair' }, 400);

  await finishDive({ hullRemaining: 1, decoysUsed: 3 });
  const { profile: patched } = await post('/api/drydock/service', { action: 'repair' });
  assert.equal(patched.hull, safeHull);
  assert.equal(patched.decoys, 1);
  assert.equal(patched.credits, 0);
});

test('aborting a dive preserves intact hull and remaining decoys while forfeiting cargo', async () => {
  const { profile: initial } = await post('/api/profile/reset');
  const { profile, diveRecord } = await finishDive({
    outcome: 'DESTROYED', causeOfLoss: 'DIVE_ABORTED', maxDepth: 120, hullRemaining: initial.maxHull,
    decoysUsed: 1, creditsEarned: 250, cargoCount: 1, relicsFound: [relicId],
  });
  assert.equal(profile.hull, initial.maxHull);
  assert.equal(profile.decoys, initial.maxDecoys - 1);
  assert.equal(profile.credits, initial.credits);
  assert.deepEqual(profile.discoveredRelics, []);
  assert.equal(diveRecord.outcome, 'DESTROYED');
  assert.equal(diveRecord.causeOfLoss, 'DIVE_ABORTED');
  assert.equal(diveRecord.creditsEarned, 0);
  assert.deepEqual(diveRecord.relicsFound, []);
  assert.deepEqual(await getJson('/api/profile'), { profile });
  assert.deepEqual(await getJson('/api/dives/history'), {
    dives: [diveRecord], records: { deepestMeters: 120, bestHaul: 0, totalDives: 1, totalExtracted: 0 },
  });
});

test('daily data is deterministic and concurrent writes retain ranked and recent records', async () => {
  await post('/api/profile/reset');
  const daily = await getJson('/api/daily');
  assert.match(daily.dateKey, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(daily.seed, `daily-${daily.dateKey}`);
  assert.deepEqual(daily.leaderboard, []);
  assert.deepEqual(await getJson('/api/daily'), daily);
  assert.deepEqual(await store.getDailyInfo('2024-02-29'), {
    dateKey: '2024-02-29', seed: 'daily-2024-02-29', leaderboard: [],
  });

  const dives = await Promise.all(Array.from({ length: 44 }, (_, i) => finishDive({
    mode: 'daily', seed: daily.seed, creditsEarned: Math.floor(i / 2), maxDepth: 100 + i,
  })));
  const deepest = dives.at(-1).diveRecord;
  const finalDive = await finishDive({ mode: 'daily', seed: daily.seed, outcome: 'DESTROYED', maxDepth: 200 });
  const ranked = await getJson('/api/daily');
  assert.equal(ranked.leaderboard.length, 20);
  assert.deepEqual(ranked.leaderboard[0], {
    id: deepest.id, seed: daily.seed, outcome: 'EXTRACTED', maxDepth: 143,
    creditsEarned: 21, durationSec: 128.25, timestamp: deepest.timestamp,
  });
  assert.equal(ranked.leaderboard[1].maxDepth, 142);
  assert.equal(ranked.leaderboard[2].creditsEarned, 20);
  assert.equal(ranked.leaderboard.at(-1).maxDepth, 124);

  const history = await getJson('/api/dives/history');
  assert.equal(history.dives.length, 40);
  assert.equal(new Set(history.dives.map(dive => dive.id)).size, 40);
  assert.equal(history.dives[0].id, finalDive.diveRecord.id);
  assert.deepEqual(history.records, { deepestMeters: 200, bestHaul: 21, totalDives: 45, totalExtracted: 44 });
  assert.equal(finalDive.profile.credits, 80 + 462);
});

test('each mechanical bounty pays once, including across concurrent extractions', async () => {
  const { profile: initial } = await post('/api/profile/reset');
  const nearMiss = await finishDive({
    creditsEarned: 99, maxDepth: 419, alertsTriggered: 1.9, vaultsBreached: 0.9, relicsFound: ['unknown'],
  });
  assert.deepEqual(nearMiss.newlyCompletedBounties, []);
  assert.equal(nearMiss.bountyCredits, 0);
  assert.equal(nearMiss.diveRecord.alertsTriggered, 1);
  assert.equal(nearMiss.diveRecord.vaultsBreached, 0);

  const goals = [
    ['first_haul', { creditsEarned: 100 }],
    ['thermal_diver', { maxDepth: 420 }],
    ['vault_breacher', { vaultsBreached: 1 }],
    ['ghost_pilot', { maxDepth: 300, alertsTriggered: 0 }],
    ['relic_hunter', { relicsFound: [relicId] }],
    ['abyssal_choir', { choirHeartExtracted: true }],
    ['b07_witness', { landmarksDiscovered: ['predecessor_b07'] }],
    ['trench_surveyor', { landmarksDiscovered: ['geothermal_rig', 'mooring_boom'] }],
    ['veil_drifter', { veilUsed: true, maxDepth: 480 }],
  ];
  const completed = [];
  let balance = initial.credits + 99;
  for (const [id, summary] of goals) {
    const results = await Promise.all([finishDive(summary), finishDive(summary)]);
    const sorted = results.sort((a, b) => a.profile.totalDives - b.profile.totalDives);
    for (const [index, result] of sorted.entries()) {
      const newlyEarned = index === 0 ? [id] : [];
      const bonus = index === 0 ? rewards[id] : 0;
      completed.push(...newlyEarned);
      balance += (summary.creditsEarned ?? 0) + bonus;
      assert.deepEqual(result.newlyCompletedBounties, newlyEarned);
      assert.deepEqual(result.diveRecord.newlyCompletedBounties, newlyEarned);
      assert.equal(result.bountyCredits, bonus);
      assert.equal(result.diveRecord.bountyCredits, bonus);
      assert.equal(result.profile.credits, balance);
      assert.deepEqual(result.profile.completedBounties, completed);
      assert.equal(result.profile.abyssalMaster, completed.includes('abyssal_choir'));
    }
  }
  const reloaded = createStorage({ dataFile });
  const profile = await reloaded.getProfile();
  assert.deepEqual(profile.completedBounties, completed);
  assert.equal(profile.abyssalMaster, true);
  const { dives } = await reloaded.getDiveHistory();
  for (const id of completed) {
    const wins = dives.filter(dive => dive.newlyCompletedBounties.includes(id));
    assert.equal(wins.length, 1);
    assert.equal(wins[0].bountyCredits, rewards[id]);
  }
});

test('destruction and abort forfeit even a dive that meets every bounty condition', async () => {
  const { profile: initial } = await post('/api/profile/reset');
  for (const causeOfLoss of ['HULL_BREACHED', 'DIVE_ABORTED']) {
    const result = await finishDive({
      outcome: 'DESTROYED', causeOfLoss, creditsEarned: 100, maxDepth: 420, alertsTriggered: 0,
      vaultsBreached: 1, relicsFound: [relicId], choirHeartExtracted: true,
    });
    assert.equal(result.diveRecord.choirHeartExtracted, false);
    assert.deepEqual(result.newlyCompletedBounties, []);
    assert.deepEqual(result.diveRecord.newlyCompletedBounties, []);
    assert.equal(result.bountyCredits, 0);
    assert.equal(result.diveRecord.bountyCredits, 0);
    assert.deepEqual(result.profile.completedBounties, []);
    assert.equal(result.profile.abyssalMaster, false);
    assert.equal(result.profile.credits, initial.credits);
  }
});

test('legacy profiles gain bounty defaults on load and persist awards on the next dive', async () => {
  const legacyFile = join(directory, 'legacy-store.json');
  const legacyProfile = {
    credits: 217, upgrades: { ...DEFAULT_UPGRADES, bay: 3 }, hull: 76, decoys: 2,
    discoveredRelics: [relicId], totalDives: 1, totalExtracted: 1, deepestMeters: 300, bestHaul: 150,
  };
  const oldDive = { id: 'legacy-dive', outcome: 'EXTRACTED', creditsEarned: 150, maxDepth: 300 };
  await writeFile(legacyFile, JSON.stringify({ profile: legacyProfile, dives: [oldDive], dailyLeaderboards: {} }));
  const legacy = createStorage({ dataFile: legacyFile });
  const migrated = await legacy.getProfile();
  assert.deepEqual(migrated.completedBounties, []);
  assert.deepEqual(migrated.discoveredLandmarks, []);
  assert.equal(migrated.abyssalMaster, false);
  assert.equal(migrated.ballastCharges, 2);
  assert.equal(migrated.credits, legacyProfile.credits);

  const result = await legacy.completeDive({
    outcome: 'EXTRACTED', vaultsBreached: 70, alertsTriggered: 12000, choirHeartExtracted: true,
  });
  assert.equal(result.diveRecord.vaultsBreached, 64);
  assert.equal(result.diveRecord.alertsTriggered, 10000);
  assert.equal(result.diveRecord.choirHeartExtracted, true);
  assert.deepEqual(result.newlyCompletedBounties, ['vault_breacher', 'abyssal_choir']);
  assert.equal(result.bountyCredits, rewards.vault_breacher + rewards.abyssal_choir);
  const saved = JSON.parse(await readFile(legacyFile, 'utf8'));
  assert.deepEqual(saved.profile, {
    ...legacyProfile, discoveredLandmarks: [], hullScars: 0, totalDives: 2, totalExtracted: 2, decoys: migrated.maxDecoys,
    credits: legacyProfile.credits + result.bountyCredits,
    completedBounties: result.newlyCompletedBounties, abyssalMaster: true,
  });
  assert.deepEqual(saved.dives, [result.diveRecord, oldDive]);
});

test('reset restores a fresh campaign and clears dive history and daily entries', async () => {
  const { seed } = await getJson('/api/daily');
  const earned = await finishDive({ mode: 'daily', seed, creditsEarned: 350, relicsFound: [relicId], choirHeartExtracted: true });
  assert.ok(earned.profile.completedBounties.includes('abyssal_choir'));
  assert.equal(earned.profile.abyssalMaster, true);
  await post('/api/upgrades/buy', { systemId: 'hull' });
  const { profile } = await post('/api/profile/reset');
  const stats = getUpgradeStats(DEFAULT_UPGRADES);
  assert.deepEqual(profile, {
    credits: 80, upgrades: DEFAULT_UPGRADES, hull: 100, hullScars: 0, decoys: 3, discoveredRelics: [], discoveredLandmarks: [],
    completedBounties: [], abyssalMaster: false, ballastCharges: stats.ballastCharges,
    totalDives: 0, totalExtracted: 0, deepestMeters: 0, bestHaul: 0,
    stats, maxHull: 100, maxDecoys: 3, crushDepth: stats.crushDepth, repairCost: 0, restockCost: 0,
  });
  assert.deepEqual(await getJson('/api/profile'), { profile });
  assert.deepEqual(await getJson('/api/dives/history'), {
    dives: [], records: { deepestMeters: 0, bestHaul: 0, totalDives: 0, totalExtracted: 0 },
  });
  assert.deepEqual((await getJson('/api/daily')).leaderboard, []);
  assert.deepEqual(await createStorage({ dataFile }).getProfile(), profile);
});

test('severe extractions accumulate persistent hull scars, capped at six; repair and full service clear them', async () => {
  await store.resetProfile();
  const count = async payload => (await finishDive(payload)).profile.hullScars;
  assert.equal(await count({ hullRemaining: 40 }), 0);
  assert.equal(await count({ hullRemaining: 39.9 }), 1);
  assert.equal(await count({ hullRemaining: 100, breachesSustained: 1 }), 1);
  assert.equal(await count({ hullRemaining: 100, breachesSustained: 2 }), 2);
  assert.equal(await count({ hullRemaining: 10, breachesSustained: 2 }), 3);
  assert.equal(await count({ outcome: 'DESTROYED', hullRemaining: 0, breachesSustained: 3 }), 3);
  assert.equal(await count({ outcome: 'DESTROYED', causeOfLoss: 'DIVE_ABORTED', hullRemaining: 20 }), 3);
  await Promise.all(Array.from({ length: 5 }, () => count({ breachesSustained: 2 })));
  assert.equal((await createStorage({ dataFile }).getProfile()).hullScars, 6);
  const service = async action => (await post('/api/drydock/service', { action })).profile.hullScars;
  assert.equal(await service('restock'), 6);
  assert.equal(await service('repair'), 0);
  assert.equal(await count({ breachesSustained: 2 }), 1);
  assert.equal(await service('full'), 0);
  const legacy = JSON.parse(await readFile(dataFile, 'utf8'));
  delete legacy.profile.hullScars;
  await writeFile(dataFile, JSON.stringify(legacy));
  assert.equal((await store.getProfile()).hullScars, 0);
  assert.equal(await count({}), 0);
});

test('offline saves migrate, retain scars across sessions, and clear them on successful repair', async t => {
  const values = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  t.mock.method(globalThis, 'fetch', async () => new Response('Static host'));
  values.set('abyssal-echo.offline.v1', JSON.stringify({ profile: { hull: 81, credits: 70 } }));
  const api = new AbyssApi();
  assert.equal((await api.getProfile()).profile.hullScars, 0);
  const dive = { outcome: 'EXTRACTED', hullRemaining: 81, breachesSustained: 2, seed: 4, mode: 'standard',
    maxDepth: 220, durationSec: 300, creditsEarned: 0, cargoCount: 0, relicsFound: [], telemetrySamples: [], decoysUsed: 0 };
  assert.equal((await api.completeDive(dive)).profile.hullScars, 1);
  assert.equal((await new AbyssApi().getProfile()).profile.hullScars, 1);
  assert.equal((await api.completeDive({ ...dive, outcome: 'ABORTED' })).profile.hullScars, 1);
  assert.equal((await api.service('restock')).profile.hullScars, 1);
  assert.equal((await api.service('full')).profile.hullScars, 0);
  assert.equal((await new AbyssApi().getProfile()).profile.hullScars, 0);
});

test('landmark archives merge unique valid approaches only after extraction and survive reload', async () => {
  await post('/api/profile/reset');
  const lost = await finishDive({ outcome: 'DESTROYED', maxDepth: 900, veilUsed: true,
    landmarksDiscovered: ['predecessor_b07', 'mooring_boom'], seaStateId: 'invalid' });
  assert.deepEqual(lost.profile.discoveredLandmarks, []);
  assert.deepEqual(lost.newlyCompletedBounties, []);
  assert.equal(lost.diveRecord.seaStateId, getSeaStateForSeed('api-dive').id);
  assert.ok(lost.diveRecord.veilUsed);
  const first = await finishDive({ maxDepth: 479, veilUsed: true, seaStateId: 'bio_bloom',
    landmarksDiscovered: ['mooring_boom', 'unknown', 'mooring_boom', null] });
  assert.deepEqual(first.profile.discoveredLandmarks, ['mooring_boom']);
  assert.deepEqual(first.diveRecord.landmarksDiscovered, ['mooring_boom']);
  assert.equal(first.diveRecord.seaStateId, 'bio_bloom');
  assert.ok(!first.newlyCompletedBounties.includes('veil_drifter') && !first.newlyCompletedBounties.includes('trench_surveyor'));
  const malformed = await finishDive({ landmarksDiscovered: 'predecessor_b07', veilUsed: 'true', maxDepth: 480 });
  assert.deepEqual(malformed.diveRecord.landmarksDiscovered, []);
  assert.equal(malformed.diveRecord.veilUsed, false);
  const next = await finishDive({ landmarksDiscovered: ['geothermal_rig', 'predecessor_b07'], veilUsed: true, maxDepth: 480 });
  assert.deepEqual(next.newlyCompletedBounties, ['b07_witness', 'trench_surveyor', 'veil_drifter']);
  assert.equal(next.bountyCredits, 770);
  const reloaded = createStorage({ dataFile });
  assert.deepEqual((await reloaded.getProfile()).discoveredLandmarks, ['mooring_boom', 'geothermal_rig', 'predecessor_b07']);
  assert.deepEqual((await reloaded.getDiveHistory()).dives[0], next.diveRecord);
});
