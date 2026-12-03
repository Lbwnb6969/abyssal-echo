import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  UPGRADE_DEFS, DEFAULT_UPGRADES, RELIC_DEFS, BOUNTY_DEFS, LANDMARK_IDS, SEA_STATES, getSeaStateForSeed, evaluateBounties,
  getUpgradeStats, clamp, scarsAfterDive, hullScarCount, WORLD_HEIGHT, PX_PER_METER,
} from '../public/js/engine/constants.js';

const DEFAULT_DATA_FILE = fileURLToPath(new URL('../data/store.json', import.meta.url));
const MAX_DEPTH = WORLD_HEIGHT / PX_PER_METER;
const REPAIR_RATE = 0.45;
const SAFETY_RATIO = 0.45;
const DECOY_COST = 18;
const MAX_TELEMETRY_SAMPLES = 180;
const RELIC_IDS = new Set(RELIC_DEFS.map(({ id }) => id));

export class ValidationError extends Error {}

function createDefaultData() {
  const { maxHull, maxDecoys } = getUpgradeStats(DEFAULT_UPGRADES);
  return {
    profile: {
      credits: 80,
      upgrades: { ...DEFAULT_UPGRADES },
      hull: maxHull,
      hullScars: 0,
      decoys: maxDecoys,
      discoveredRelics: [],
      discoveredLandmarks: [],
      completedBounties: [],
      abyssalMaster: false,
      totalDives: 0,
      totalExtracted: 0,
      deepestMeters: 0,
      bestHaul: 0,
    },
    dives: [],
    dailyLeaderboards: {},
  };
}

function landmarkIds(value) {
  return Array.isArray(value) ? [...new Set(value.filter(id => LANDMARK_IDS.includes(id)))] : [];
}

function profileProgress(profile) {
  return {
    hullScars: hullScarCount(profile.hullScars),
    discoveredLandmarks: landmarkIds(profile.discoveredLandmarks),
    completedBounties: Array.isArray(profile.completedBounties) ? profile.completedBounties : [],
    abyssalMaster: !!profile.abyssalMaster,
  };
}

export function enrichProfile(profile) {
  const stats = getUpgradeStats(profile.upgrades);
  const { maxHull, maxDecoys, crushDepth } = stats;
  return {
    ...profile,
    ...profileProgress(profile),
    stats,
    ballastCharges: stats.ballastCharges,
    maxHull,
    maxDecoys,
    crushDepth,
    repairCost: Math.ceil(Math.max(0, maxHull - profile.hull) * REPAIR_RATE),
    restockCost: Math.max(0, maxDecoys - profile.decoys) * DECOY_COST,
  };
}

function dateKeyFor(date) {
  const value = new Date(date);
  if (!Number.isFinite(value.getTime())) throw new ValidationError('Invalid daily date.');
  const dateKey = value.toISOString().split('T')[0];
  const dateOnly = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || (dateOnly && date !== dateKey)) {
    throw new ValidationError('Invalid daily date.');
  }
  return dateKey;
}

function compareLeaderboard(a, b) {
  return b.creditsEarned - a.creditsEarned || b.maxDepth - a.maxDepth;
}

function boundedNumber(value, max = Number.MAX_SAFE_INTEGER, fallback = 0) {
  return Number.isFinite(value) ? clamp(value, 0, max) : fallback;
}

function sanitizeTelemetry(samples, maxHull) {
  if (!Array.isArray(samples)) return [];
  return samples
    .filter(sample => Number.isFinite(sample?.t) && Number.isFinite(sample?.depth))
    .slice(-MAX_TELEMETRY_SAMPLES)
    .map(({ t, depth, hull, noiseDb }) => ({
      t: boundedNumber(t),
      depth: boundedNumber(depth, MAX_DEPTH),
      hull: boundedNumber(hull, maxHull),
      noiseDb: boundedNumber(noiseDb),
    }));
}

function sanitizeDive(payload, profile) {
  const { outcome, mode = 'standard', seed = 0 } = payload ?? {};
  if (outcome !== 'EXTRACTED' && outcome !== 'DESTROYED') throw new ValidationError('Invalid dive outcome.');
  if (mode !== 'standard' && mode !== 'daily') throw new ValidationError('Invalid dive mode.');
  const cleanSeed = typeof seed === 'string' ? seed.slice(0, 256) : seed;
  if (typeof cleanSeed === 'string' ? !cleanSeed.trim() : !Number.isFinite(cleanSeed)) {
    throw new ValidationError('Invalid dive seed.');
  }

  const { maxHull, maxDecoys, cargoCapacity } = getUpgradeStats(profile.upgrades);
  const extracted = outcome === 'EXTRACTED';
  const { relicsFound, causeOfLoss } = payload;
  return {
    id: randomUUID(),
    seed: cleanSeed,
    seaStateId: SEA_STATES.some(state => state.id === payload.seaStateId) ? payload.seaStateId : getSeaStateForSeed(cleanSeed).id,
    landmarksDiscovered: landmarkIds(payload.landmarksDiscovered),
    veilUsed: payload.veilUsed === true,
    mode,
    outcome,
    maxDepth: boundedNumber(payload.maxDepth, MAX_DEPTH),
    durationSec: boundedNumber(payload.durationSec),
    creditsEarned: extracted ? Math.trunc(boundedNumber(payload.creditsEarned)) : 0,
    cargoCount: Math.trunc(boundedNumber(payload.cargoCount, cargoCapacity)),
    breachesSustained: Math.trunc(boundedNumber(payload.breachesSustained, 10000)),
    vaultsBreached: Math.trunc(boundedNumber(payload.vaultsBreached, 64)),
    alertsTriggered: Math.trunc(boundedNumber(payload.alertsTriggered, 10000)),
    choirHeartExtracted: extracted && !!payload.choirHeartExtracted,
    relicsFound: extracted && Array.isArray(relicsFound)
      ? [...new Set(relicsFound.filter(id => RELIC_IDS.has(id)))] : [],
    causeOfLoss: typeof causeOfLoss === 'string' ? causeOfLoss.trim().slice(0, 160) || null : null,
    hullRemaining: boundedNumber(payload.hullRemaining, maxHull, extracted ? profile.hull : 0),
    decoysUsed: Math.trunc(boundedNumber(payload.decoysUsed, maxDecoys)),
    telemetrySamples: sanitizeTelemetry(payload.telemetrySamples, maxHull),
    timestamp: new Date().toISOString(),
  };
}

export function createStorage({ dataFile = DEFAULT_DATA_FILE } = {}) {
  const file = resolve(dataFile);
  let pendingWrite = Promise.resolve();

  async function readData() {
    try {
      const data = JSON.parse(await readFile(file, 'utf8'));
      Object.assign(data.profile, profileProgress(data.profile));
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return createDefaultData();
      throw error;
    }
  }

  async function saveData(data) {
    await mkdir(dirname(file), { recursive: true });
    const temporaryFile = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporaryFile, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
      await rename(temporaryFile, file);
    } catch (error) {
      await rm(temporaryFile, { force: true }).catch(() => {});
      throw error;
    }
  }

  function update(change) {
    const operation = pendingWrite.then(async () => {
      const data = await readData();
      const result = change(data);
      await saveData(data);
      return result;
    });
    pendingWrite = operation.catch(() => {});
    return operation;
  }

  async function readCurrentData() {
    await pendingWrite;
    return readData();
  }

  return {
    async getProfile() {
      const { profile } = await readCurrentData();
      return enrichProfile(profile);
    },

    resetProfile() {
      return update(data => {
        Object.assign(data, createDefaultData());
        return enrichProfile(data.profile);
      });
    },

    buyUpgrade(systemId) {
      return update(({ profile }) => {
        if (typeof systemId !== 'string' || !Object.hasOwn(UPGRADE_DEFS, systemId)) {
          throw new ValidationError('Unknown upgrade system.');
        }
        const definition = UPGRADE_DEFS[systemId];
        const tier = profile.upgrades[systemId];
        if (tier >= definition.maxTier) throw new ValidationError('Upgrade is already at its maximum tier.');
        const cost = definition.costs[tier];
        if (profile.credits < cost) throw new ValidationError('Insufficient credits for this upgrade.');

        const { maxHull: previousMaxHull } = getUpgradeStats(profile.upgrades);
        profile.credits -= cost;
        profile.upgrades[systemId] = tier + 1;
        const { maxHull, maxDecoys } = getUpgradeStats(profile.upgrades);
        if (systemId === 'hull') profile.hull = clamp(profile.hull * maxHull / previousMaxHull, 1, maxHull);
        if (systemId === 'bay') profile.decoys = maxDecoys;
        return { profile: enrichProfile(profile), purchased: { systemId, tier: tier + 1, cost } };
      });
    },

    serviceDrydock(action) {
      return update(({ profile }) => {
        if (!['repair', 'restock', 'full'].includes(action)) throw new ValidationError('Unknown drydock action.');
        const dock = enrichProfile(profile);
        const repair = action !== 'restock';
        const restock = action !== 'repair';
        const emergencyPatch = repair && profile.hull < dock.maxHull * SAFETY_RATIO && profile.credits < dock.repairCost;

        if (emergencyPatch) {
          profile.hull = Math.ceil(dock.maxHull * SAFETY_RATIO);
        } else if (repair && dock.repairCost > 0) {
          if (profile.credits >= dock.repairCost) {
            profile.hull = dock.maxHull;
            profile.credits -= dock.repairCost;
          } else {
            const repairedHull = Math.floor(profile.credits / REPAIR_RATE);
            profile.hull += repairedHull;
            profile.credits -= Math.ceil(repairedHull * REPAIR_RATE);
          }
        }

        if (restock) {
          const refills = Math.min(dock.maxDecoys - profile.decoys, Math.floor(profile.credits / DECOY_COST));
          profile.decoys += refills;
          profile.credits -= refills * DECOY_COST;
        }
        if ((restock || emergencyPatch) && profile.decoys === 0 && profile.credits < DECOY_COST) {
          profile.decoys = 1;
        }

        const serviceNeeded = (repair && dock.repairCost > 0) || (restock && dock.restockCost > 0);
        if (serviceNeeded && dock.credits === 0 && dock.hull === profile.hull && dock.decoys === profile.decoys) {
          throw new ValidationError('Insufficient credits for drydock service.');
        }
        if (repair) profile.hullScars = 0;
        return enrichProfile(profile);
      });
    },

    async getDailyInfo(dateOverride = new Date()) {
      const dateKey = dateKeyFor(dateOverride);
      const { dailyLeaderboards } = await readCurrentData();
      const leaderboard = (dailyLeaderboards[dateKey] ?? []).sort(compareLeaderboard).slice(0, 20);
      return { dateKey, seed: `daily-${dateKey}`, leaderboard };
    },

    completeDive(payload) {
      return update(({ profile, dives, dailyLeaderboards }) => {
        const diveRecord = sanitizeDive(payload, profile);
        const { id, seed, outcome, maxDepth, creditsEarned, durationSec, timestamp } = diveRecord;
        const { maxHull, maxDecoys } = getUpgradeStats(profile.upgrades);
        profile.hullScars = scarsAfterDive(profile.hullScars, diveRecord, maxHull);
        profile.totalDives += 1;
        profile.deepestMeters = Math.max(profile.deepestMeters, maxDepth);

        const newlyCompletedBounties = outcome === 'EXTRACTED'
          ? evaluateBounties(diveRecord).filter(id => !profile.completedBounties.includes(id)) : [];
        const bountyCredits = BOUNTY_DEFS.reduce((sum, { id, reward }) =>
          sum + (newlyCompletedBounties.includes(id) ? reward : 0), 0);
        Object.assign(diveRecord, { newlyCompletedBounties, bountyCredits });
        profile.completedBounties.push(...newlyCompletedBounties);
        if (profile.completedBounties.includes('abyssal_choir')) profile.abyssalMaster = true;

        if (outcome === 'EXTRACTED') {
          profile.credits = Math.min(Number.MAX_SAFE_INTEGER, profile.credits + creditsEarned + bountyCredits);
          profile.totalExtracted += 1;
          profile.bestHaul = Math.max(profile.bestHaul, creditsEarned);
          profile.discoveredRelics = [...new Set([...profile.discoveredRelics, ...diveRecord.relicsFound])];
          profile.discoveredLandmarks = [...new Set([...profile.discoveredLandmarks, ...diveRecord.landmarksDiscovered])];
        }

        if (outcome === 'EXTRACTED' || diveRecord.causeOfLoss === 'DIVE_ABORTED') {
          profile.hull = clamp(diveRecord.hullRemaining, 1, maxHull);
          profile.decoys = clamp(maxDecoys - diveRecord.decoysUsed, 0, maxDecoys);
        } else {
          profile.hull = Math.ceil(maxHull * SAFETY_RATIO);
          profile.decoys = Math.max(1, Math.min(maxDecoys, Math.floor(maxDecoys / 2)));
        }

        dives.unshift(diveRecord);
        if (dives.length > 40) dives.length = 40;
        if (diveRecord.mode === 'daily') {
          const leaderboard = dailyLeaderboards[timestamp.slice(0, 10)] ??= [];
          leaderboard.push({ id, seed, outcome, maxDepth, creditsEarned, durationSec, timestamp });
          leaderboard.sort(compareLeaderboard);
          if (leaderboard.length > 20) leaderboard.length = 20;
        }

        return { profile: enrichProfile(profile), diveRecord, newlyCompletedBounties, bountyCredits };
      });
    },

    async getDiveHistory() {
      const { profile, dives } = await readCurrentData();
      const { deepestMeters, bestHaul, totalDives, totalExtracted } = profile;
      return { dives, records: { deepestMeters, bestHaul, totalDives, totalExtracted } };
    },
  };
}
