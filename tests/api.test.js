import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { DEFAULT_UPGRADES, RELIC_DEFS, UPGRADE_DEFS, getUpgradeStats } from '../public/js/engine/constants.js';
import { createAppServer } from '../server/server.js';
import { createStorage } from '../server/storage.js';

const index = '<!doctype html><title>ABYSSAL ECHO</title>';
const relicId = RELIC_DEFS[0].id;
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
    if (directory) await rm(directory, { recursive: true, force: true });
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
    hullRemaining: 100, decoysUsed: 0, telemetrySamples: [], ...overrides,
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
  const oversized = 'a'.repeat(512 * 1024 + 1);
  assert.match((await post('/api/profile/reset', { oversized }, 400)).error, /512 KB/);
  const chunks = async function* () {
    yield '{"padding":"';
    yield oversized;
    yield '"}';
  };
  const streamed = await getJson('/api/profile/reset', 400, { method: 'POST', body: chunks(), duplex: 'half' });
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
  const rejected = await post('/api/upgrades/buy', { systemId: 'hull' }, 400);
  assert.match(rejected.error, /insufficient credits/i);

  const telemetrySamples = Array.from({ length: 190 }, (_, t) => ({ t, depth: t, hull: 50, noiseDb: 48, ignored: true }));
  telemetrySamples.push(null, { t: 'bad', depth: 25 });
  const { profile, diveRecord } = await finishDive({ creditsEarned: 600, hullRemaining: 50, decoysUsed: 3,
    relicsFound: [relicId, 'invalid_relic', relicId], telemetrySamples });
  assert.equal(profile.credits, 680);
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
  assert.equal(upgraded.credits, 680 - hullCost);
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
  await finishDive({ creditsEarned: hullCost - 80 + 29, hullRemaining: 60, decoysUsed: 3 });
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

test('reset restores a fresh campaign and clears dive history and daily entries', async () => {
  const { seed } = await getJson('/api/daily');
  await finishDive({ mode: 'daily', seed, creditsEarned: 350, relicsFound: [relicId] });
  await post('/api/upgrades/buy', { systemId: 'hull' });
  const { profile } = await post('/api/profile/reset');
  const stats = getUpgradeStats(DEFAULT_UPGRADES);
  assert.deepEqual(profile, {
    credits: 80, upgrades: DEFAULT_UPGRADES, hull: 100, decoys: 3, discoveredRelics: [],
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
