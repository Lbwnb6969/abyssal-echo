import { DEFAULT_UPGRADES, RELIC_DEFS, UPGRADE_DEFS, clamp, getUpgradeStats } from './engine/constants.js';

const storageKey = 'abyssal-echo.offline.v1';
const relicIds = new Set(RELIC_DEFS.map(relic => relic.id));
const repairRate = 0.45;
const safetyRatio = 0.45;
const decoyCost = 18;
const freshProfile = () => ({
  credits: 80, upgrades: { ...DEFAULT_UPGRADES }, hull: 100, maxHull: 100, decoys: 3, maxDecoys: 3,
  discoveredRelics: [], totalDives: 0, totalExtracted: 0, deepestMeters: 0, bestHaul: 0,
});
const freshStore = () => ({ profile: freshProfile(), dives: [], dailyLeaderboards: {} });
const today = () => new Date().toISOString().slice(0, 10);

export function serviceCosts(profile) {
  const repair = profile.repairCost ?? Math.ceil(Math.max(0, profile.maxHull - profile.hull) * repairRate);
  const restock = profile.restockCost ?? Math.max(0, profile.maxDecoys - profile.decoys) * decoyCost;
  return { repair, restock, full: repair + restock };
}

export class AbyssApi extends EventTarget {
  connection = 'connecting';
  offlineStore = null;
  onlineProfile = null;

  setConnection(state) {
    if (state === this.connection) return;
    this.connection = state;
    this.dispatchEvent(new Event('connectionchange'));
  }

  async request(path, body, offline) {
    let response;
    try {
      response = await fetch('/api/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? { Accept: 'application/json' } : {
          Accept: 'application/json', 'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(3500),
      });
    } catch (error) {
      if (!(error instanceof TypeError) && !['AbortError', 'TimeoutError'].includes(error.name)) throw error;
    }
    const json = response?.headers.get('content-type')?.includes('json');
    const staticHost = response && !json && [200, 404, 405, 501].includes(response.status);
    const unavailable = !response || staticHost || [502, 503, 504].includes(response.status);
    if (!unavailable) {
      this.setConnection('online');
      let payload;
      if (json) {
        try { payload = await response.json(); }
        catch (error) { throw new Error('终端响应格式异常 · INVALID RESPONSE', { cause: error }); }
      }
      if (!response.ok) throw new Error(payload?.error?.message ?? payload?.error ?? payload?.message ?? '终端拒绝 · REQUEST REJECTED');
      if (!payload) throw new Error('终端响应格式异常 · INVALID RESPONSE');
      if (payload.profile) this.onlineProfile = structuredClone(payload.profile);
      return payload;
    }
    this.setConnection('offline');
    if (!this.offlineStore) {
      try {
        this.offlineStore = JSON.parse(localStorage.getItem(storageKey));
      } catch {
        // Private storage can be unavailable even while the dive is playable.
      }
      if (!this.offlineStore) {
        this.offlineStore = freshStore();
        if (this.onlineProfile) {
          const { repairCost, restockCost, ...profile } = this.onlineProfile;
          this.offlineStore.profile = structuredClone(profile);
        }
      }
    }
    const store = structuredClone(this.offlineStore);
    const result = offline(store);
    if (body !== undefined) {
      this.offlineStore = store;
      try { localStorage.setItem(storageKey, JSON.stringify(store)); } catch { /* Keep the live session usable. */ }
    }
    return result;
  }

  getProfile() {
    return this.request('profile', undefined, ({ profile }) => ({ profile }));
  }

  buyUpgrade(systemId) {
    return this.request('upgrades/buy', { systemId }, ({ profile }) => {
      const def = Object.hasOwn(UPGRADE_DEFS, systemId) && UPGRADE_DEFS[systemId];
      const tier = profile.upgrades[systemId];
      if (!def || tier >= def.maxTier) throw new Error('已达上限 · MAX TIER');
      const cost = def.costs[tier];
      if (profile.credits < cost) throw new Error('信用点不足 · LOW CREDIT');
      profile.credits -= cost;
      profile.upgrades[systemId]++;
      const stats = getUpgradeStats(profile.upgrades);
      if (systemId === 'hull') profile.hull = clamp(profile.hull * stats.maxHull / profile.maxHull, 1, stats.maxHull);
      if (systemId === 'bay') profile.decoys = stats.maxDecoys;
      profile.maxHull = stats.maxHull;
      profile.maxDecoys = stats.maxDecoys;
      return { profile };
    });
  }

  service(action) {
    return this.request('drydock/service', { action }, ({ profile }) => {
      const costs = serviceCosts(profile);
      if (!Object.hasOwn(costs, action)) throw new Error('整备指令异常 · INVALID SERVICE');
      const { hull, decoys } = profile;
      const repair = action !== 'restock';
      const restock = action !== 'repair';
      const emergency = repair && hull < profile.maxHull * safetyRatio && profile.credits < costs.repair;
      if (emergency) profile.hull = Math.ceil(profile.maxHull * safetyRatio);
      else if (repair && costs.repair) {
        const restored = profile.credits >= costs.repair ? profile.maxHull - hull : Math.floor(profile.credits / repairRate);
        profile.hull += restored;
        profile.credits -= Math.ceil(restored * repairRate);
      }
      if (restock) {
        const refills = Math.min(profile.maxDecoys - decoys, Math.floor(profile.credits / decoyCost));
        profile.decoys += refills;
        profile.credits -= refills * decoyCost;
      }
      if ((restock || emergency) && profile.decoys === 0 && profile.credits < decoyCost) profile.decoys = 1;
      if (costs[action] && !profile.credits && hull === profile.hull && decoys === profile.decoys) {
        throw new Error('信用点不足 · LOW CREDIT');
      }
      return { profile };
    });
  }

  getDaily() {
    return this.request('daily', undefined, ({ dailyLeaderboards }) => {
      const dateKey = today();
      return { dateKey, seed: 'daily-' + dateKey, leaderboard: dailyLeaderboards?.[dateKey] ?? [] };
    });
  }

  completeDive(summary) {
    const { outcome, mode, seed, maxDepth, durationSec, creditsEarned, cargoCount, relicsFound,
      causeOfLoss, hullRemaining, decoysUsed, telemetrySamples } = summary;
    const body = { outcome: outcome === 'ABORTED' ? 'DESTROYED' : outcome, mode, seed, maxDepth, durationSec,
      creditsEarned, cargoCount, relicsFound, causeOfLoss: outcome === 'ABORTED' ? 'DIVE_ABORTED' : causeOfLoss,
      hullRemaining, decoysUsed, telemetrySamples: telemetrySamples.slice(-180) };
    return this.request('dives/complete', body, store => {
      const { profile, dives } = store;
      const extracted = body.outcome === 'EXTRACTED';
      const diveRecord = { ...body, id: profile.totalDives + 1, timestamp: new Date().toISOString(),
        creditsEarned: extracted ? creditsEarned : 0,
        relicsFound: extracted ? relicsFound.filter(id => relicIds.has(id)) : [] };
      const preserveCondition = extracted || (diveRecord.outcome === 'DESTROYED' && diveRecord.causeOfLoss === 'DIVE_ABORTED');
      profile.totalDives++;
      profile.credits += diveRecord.creditsEarned;
      profile.deepestMeters = Math.max(profile.deepestMeters, maxDepth);
      profile.bestHaul = Math.max(profile.bestHaul, diveRecord.creditsEarned);
      profile.hull = preserveCondition ? clamp(diveRecord.hullRemaining, 1, profile.maxHull) : Math.ceil(profile.maxHull * safetyRatio);
      profile.decoys = preserveCondition ? clamp(profile.maxDecoys - diveRecord.decoysUsed, 0, profile.maxDecoys)
        : Math.max(1, Math.floor(profile.maxDecoys / 2));
      profile.discoveredRelics = [...new Set([...profile.discoveredRelics, ...diveRecord.relicsFound])];
      profile.totalExtracted = (profile.totalExtracted ?? 0) + Number(extracted);
      dives.unshift(diveRecord);
      dives.length = Math.min(dives.length, 40);
      if (mode === 'daily') {
        const boards = store.dailyLeaderboards ??= {};
        const board = boards[diveRecord.timestamp.slice(0, 10)] ??= [];
        board.push({ id: diveRecord.id, seed, outcome: diveRecord.outcome, maxDepth,
          creditsEarned: diveRecord.creditsEarned, durationSec, timestamp: diveRecord.timestamp });
        board.sort((a, b) => b.creditsEarned - a.creditsEarned || b.maxDepth - a.maxDepth);
        board.length = Math.min(board.length, 20);
      }
      return { profile, diveRecord };
    });
  }

  getHistory() {
    return this.request('dives/history', undefined, ({ profile, dives }) => {
      const { deepestMeters, bestHaul, totalDives, totalExtracted } = profile;
      return { dives, records: { deepestMeters, bestHaul, totalDives, totalExtracted } };
    });
  }

  resetProfile() {
    return this.request('profile/reset', {}, store => {
      Object.assign(store, freshStore());
      return { profile: store.profile };
    });
  }
}
