import { BOUNTY_DEFS, LANDMARK_META, RELIC_DEFS, UPGRADE_DEFS, clamp, getUpgradeStats } from './engine/constants.js';
import { serviceCosts } from './api.js';

const systems = {
  hull: ['钛合金耐压壳', 31, 47],
  drive: ['静音空化推进', 77, 49],
  light: ['氙气探照灯', 33, 19],
  sonar: ['磷光阵列声呐', 50, 20],
  cutter: ['等离子牵引切割', 24, 73],
  reactor: ['裂变堆与散热片', 50, 50],
  bay: ['打捞舱与诱饵筒', 63, 68],
};
const statLabels = {
  crushDepth: ['压溃', 'm'], maxHull: ['船体', 'HP'], baseMass: ['质量', ''], thrustForce: ['推力', ''],
  noiseMult: ['噪声倍率', '×'], lightRange: ['照明', 'px'], lightHalfAngle: ['半角', 'rad'],
  sonarRange: ['探测', 'px'], sonarCooldown: ['冷却', 's'], detectMimics: ['识破拟态', ''],
  cutterRange: ['切割', 'px'], cutterRate: ['速率', '×'], cutterNoise: ['声噪', 'dB'],
  maxBattery: ['电池', ''], maxPowerBudget: ['母线容量', ''], coolingRate: ['散热', '°C/s'],
  cargoCapacity: ['货位', ''], maxDecoys: ['诱饵', ''], pumpRate: ['泵速', '/s'], ballastCharges: ['压载急吹', '次'],
};
const relicNotes = {
  brass_astrolabe: '铜盘上最深的一道刻痕，标的是海面上从未见过的星位。',
  pressure_chronometer: '玻璃已经向内弯曲，擒纵叉仍在黑暗里走动。',
  leviathan_fang: '牙根有一圈旧黄铜，是谁试过给利维坦装牙箍？',
  singularity_pearl: '翻转珍珠时，那点反光总是慢半拍才跟过来。',
  thermal_heart: '摆在干船坞一夜以后，它仍在图纸上留下暖痕。',
  abyssal_bell: '钟舌早已失落，打捞绞车却录下了一声钟响。',
};
const formatter = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
export const outcomes = { EXTRACTED: ['打捞返航', 'EXTRACTED'], DESTROYED: ['潜钟失事', 'VESSEL LOST'],
  ABORTED: ['航次中止', 'ABORTED'] };
const logOutcome = dive => dive.causeOfLoss === 'DIVE_ABORTED' ? 'ABORTED' : dive.outcome;

export function durationText(seconds) {
  const time = Math.max(0, Math.floor(seconds || 0));
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0');
}

function statText(value) {
  if (typeof value === 'boolean') return value ? '开' : '关';
  return formatter.format(value);
}

export function drawTelemetry(canvas, samples = [], maxHull) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const telemetry = samples.filter(p => Number.isFinite(p.t) && Number.isFinite(p.depth) && Number.isFinite(p.hull));
  const left = 50, right = width - 42, top = 28, bottom = height - 24;
  const span = bottom - top;
  const duration = Math.max(1, ...telemetry.map(p => p.t));
  const deepest = Math.max(0, ...telemetry.map(p => p.depth));
  const depthScale = Math.max(25, Math.ceil(deepest / 25) * 25);
  const hullScale = Math.max(1, maxHull || telemetry[0]?.hull || 100, ...telemetry.map(p => p.hull));
  ctx.fillStyle = '#08141a';
  ctx.fillRect(0, 0, width, height);
  const tint = ctx.createLinearGradient(0, 0, width, height);
  tint.addColorStop(0, '#17433d69');
  tint.addColorStop(1, '#080e14');
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, width, height);
  if (right <= left || span <= 0) return;
  ctx.font = '10px Consolas, monospace';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const t = i / 4, x = left + (right - left) * t, y = top + span * t;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.strokeStyle = '#81ac9d22';
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillStyle = '#8fd5ca';
    ctx.fillText(Math.round(depthScale * t) + 'm', left - 7, y + 3);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#c9a66a';
    ctx.fillText(Math.round(hullScale * (1 - t)), right + 6, y + 3);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#789b9b';
    ctx.fillText(duration < 10 ? (duration * t).toFixed(1) + 's' : durationText(duration * t), x, height - 7);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#63ead4';
  ctx.fillText('DEPTH', left, 16);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ecc078';
  ctx.fillText('HULL', right, 16);
  if (!telemetry.length) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a6bcb4';
    ctx.font = '12px system-ui';
    ctx.fillText('暂无航次 · NO TELEMETRY', width / 2, (bottom + top) / 2);
    return;
  }
  const xFor = p => left + (right - left) * p.t / duration;
  for (const [color, yFor] of [['#63ead4', p => top + span * p.depth / depthScale],
    ['#ecc078', p => bottom - span * p.hull / hullScale]]) {
    ctx.beginPath();
    telemetry.forEach((p, i) => {
      const x = xFor(p), y = yFor(p);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.65;
    ctx.shadowColor = color;
    ctx.shadowBlur = 6;
    ctx.stroke();
    const last = telemetry.at(-1);
    ctx.beginPath();
    ctx.arc(xFor(last), yFor(last), 2.8, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.shadowBlur = 0;
  }
}

function textCell(text, classes = '') {
  const cell = document.createElement('span');
  cell.className = classes;
  cell.textContent = text;
  return cell;
}

function appendLogRow(container, values, className = '') {
  const row = document.createElement('div');
  row.className = 'log-row ' + className;
  row.append(...values.map((value, i) => textCell(value, i ? 'mono' : '')));
  container.append(row);
}

export class DrydockController {
  constructor(root, api, audio) {
    this.root = root;
    this.api = api;
    this.audio = audio;
    this.activeTab = 'refit';
    this.currentSystem = 'hull';
    this.busy = false;
    this.ticket = 0;
    const find = selector => root.querySelector(selector);
    this.notice = find('#dock-notice');
    this.connection = find('#connection');
    this.credits = find('#dock-credits');
    this.depth = find('#dock-depth');
    this.masterSeal = find('#master-seal');
    this.condition = find('#dock-condition');
    this.grid = find('#upgrade-grid');
    this.hotspots = find('#hotspots');
    this.selected = find('#schematic-selected');
    this.services = [...root.querySelectorAll('[data-service]')];
    this.tabButtons = [...root.querySelectorAll('[data-tab]')];
    this.relicGrid = find('#relic-grid');
    this.relicCount = find('#relic-count');
    this.landmarkGrid = find('#landmark-grid');
    this.landmarkCount = find('#landmark-count');
    this.bountyGrid = find('#bounty-grid');
    this.bountyCount = find('#bounty-count');
    this.renderLandmarks();
    this.renderBounties();
    this.latest = find('#latest-dive');
    this.logs = find('#dive-logs');
    this.dailySeed = find('#daily-seed');
    this.leaderboard = find('#leaderboard');
    this.chart = find('#drydock-chart');
    this.hotspots.innerHTML = Object.entries(systems).map(([id, [zh, x, y]]) =>
      '<button type="button" class="hotspot" data-system="' + id + '" style="--x:' + x + '%;--y:' + y +
      '%" aria-label="' + zh + '" aria-pressed="false" title="' + UPGRADE_DEFS[id].shortLabel + ' · ' + zh +
      '"><i></i><small>' + UPGRADE_DEFS[id].shortLabel + '</small></button>').join('');
    this.updateConnection();
    api.addEventListener('connectionchange', () => this.updateConnection());
    new ResizeObserver(() => this.redrawChart()).observe(this.chart.parentElement);
    root.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      const { tab, service, buy, system } = button.dataset;
      if (tab) this.selectTab(tab);
      if (system) this.selectSystem(system);
      if (buy) this.mutate(() => api.buyUpgrade(buy), '组件安装完成 · INSTALLED', () => audio.playUpgradeInstall());
      if (service) this.mutate(() => api.service(service), '整备完成 · SERVICED', () => audio.playDockHiss());
    });
    find('.dock-tabs').addEventListener('keydown', event => {
      const count = this.tabButtons.length;
      const index = this.tabButtons.findIndex(button => button.dataset.tab === this.activeTab);
      const wanted = { ArrowLeft: (index + count - 1) % count, ArrowRight: (index + 1) % count, Home: 0, End: count - 1 }[event.key];
      if (wanted === undefined) return;
      event.preventDefault();
      const button = this.tabButtons[wanted];
      this.selectTab(button.dataset.tab);
      button.focus();
    });
  }

  updateConnection() {
    const status = this.api.connection;
    this.connection.dataset.status = status;
    this.connection.querySelector('span').textContent =
      { connecting: '连接中 LINKING', online: '已连接 ONLINE', offline: '本地存档 OFFLINE' }[status];
  }

  async enter(profile = null) {
    this.notice.textContent = '';
    if (profile) this.renderProfile(profile);
    else {
      this.setBusy(true);
      try { this.renderProfile((await this.api.getProfile()).profile); }
      catch (error) { this.notice.textContent = error.message; }
      finally { this.setBusy(false); }
    }
    if (this.activeTab === 'telemetry') this.refreshTelemetry();
  }

  setBusy(busy) {
    this.busy = busy;
    if (this.profile) this.updateControls();
    else for (const service of this.services) service.disabled = busy;
  }

  async mutate(request, success, sound) {
    if (this.busy || !this.profile) return;
    this.setBusy(true);
    this.notice.textContent = '';
    try {
      const { profile } = await request();
      this.renderProfile(profile);
      this.notice.textContent = success;
      sound();
    } catch (error) {
      this.notice.textContent = error.message;
    } finally {
      this.setBusy(false);
    }
  }

  selectSystem(id, play = true) {
    this.currentSystem = id;
    if (play) this.audio.playUiClick();
    const def = UPGRADE_DEFS[id];
    this.selected.textContent = systems[id][0] + ' / ' + def.name;
    for (const el of this.hotspots.children) el.setAttribute('aria-pressed', String(el.dataset.system === id));
    for (const el of this.grid.children) el.classList.toggle('selected', el.dataset.upgrade === id);
  }

  selectTab(tab) {
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    this.audio.playUiClick();
    this.tabButtons.forEach(button => {
      const selected = button.dataset.tab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      this.root.querySelector('#' + button.getAttribute('aria-controls')).hidden = !selected;
    });
    if (tab === 'telemetry') this.refreshTelemetry();
  }

  renderProfile(profile) {
    this.profile = profile;
    this.credits.textContent = formatter.format(profile.credits);
    this.depth.textContent = formatter.format(Math.round(profile.deepestMeters));
    this.masterSeal.hidden = profile.abyssalMaster !== true;
    const stats = profile.stats ?? getUpgradeStats(profile.upgrades);
    const hullLow = profile.hull < profile.maxHull * 0.6;
    const hullText = '船体 HULL  ' + Math.ceil(profile.hull) + '/' + profile.maxHull +
      (profile.hullScars ? ' · 焊补 ' + profile.hullScars : '') + (hullLow ? ' · 建议整备' : '');
    this.condition.replaceChildren(
      textCell(hullText, hullLow ? 'mono hull-warn' : 'mono'),
      textCell('诱饵 DECOYS  ' + profile.decoys + '/' + profile.maxDecoys, 'mono'),
      textCell('压载急吹 BALLAST ' + stats.ballastCharges, 'mono'),
    );
    this.grid.innerHTML = Object.values(UPGRADE_DEFS).map(def => {
      const tier = clamp(Math.trunc(profile.upgrades?.[def.id]) || 1, 1, def.maxTier);
      const next = def.stats[tier];
      const current = def.stats[tier - 1];
      const stats = Object.entries(current).filter(([key, value]) => !next || next[key] !== value).map(([key, value]) => {
        const [label, unit] = statLabels[key];
        return '<span>' + label + ' <b>' + statText(value) + '</b>' +
          (next ? ' <i>→</i> <strong>' + statText(next[key]) + '</strong>' : '') + (unit ? ' <small>' + unit + '</small>' : '') + '</span>';
      }).join('');
      return '<article class="upgrade-card panel" data-upgrade="' + def.id + '"><header><div><h3>' + systems[def.id][0] +
        '</h3><small>' + def.name + '</small></div><div class="tier-pips" aria-label="等级 ' + tier + ' / 4">' +
        Array.from({ length: def.maxTier }, (_, i) => '<i class="' + (i < tier ? 'filled' : '') + '"></i>').join('') +
        '</div></header><div class="stat-deltas">' + stats + '</div><footer><span class="mono upgrade-cost">' +
        (next ? def.costs[tier] + ' <small>CR</small>' : 'TIER IV') + '</span><button type="button" class="trim-button" data-buy="' +
        def.id + '" data-cost="' + (next ? def.costs[tier] : '') + '" aria-label="安装 ' + systems[def.id][0] + '">' +
        (next ? '安装 <small>INSTALL</small>' : '满级 <small>MAX</small>') + '</button></footer></article>';
    }).join('');
    this.selectSystem(this.currentSystem, false);
    this.updateControls();
    this.renderRelics(profile.discoveredRelics);
    this.renderLandmarks(profile.discoveredLandmarks);
    this.renderBounties(profile.completedBounties);
  }

  updateControls() {
    const profile = this.profile;
    const costs = serviceCosts(profile);
    const hullLow = profile.hull < profile.maxHull * 0.6;
    for (const button of this.services) {
      const action = button.dataset.service;
      button.disabled = this.busy || (costs[action] === 0 && !(action !== 'restock' && profile.hullScars));
      button.classList.toggle('hull-warn', action === 'repair' && hullLow && !button.disabled);
      const cost = costs[action] ? costs[action] + ' CR' : '';
      button.dataset.costLabel = cost;
      button.title = cost;
    }
    for (const button of this.grid.querySelectorAll('[data-buy]')) {
      button.disabled = this.busy || !button.dataset.cost || Number(button.dataset.cost) > profile.credits;
    }
  }

  renderRelics(discovered = []) {
    const known = new Set(discovered.map(relic => typeof relic === 'string' ? relic : relic.id));
    this.relicCount.textContent = RELIC_DEFS.filter(relic => known.has(relic.id)).length + ' / 6';
    this.relicGrid.innerHTML = RELIC_DEFS.map(relic => {
      const found = known.has(relic.id);
      const position = relic.atlasIndex % 3 * 50 + '% ' + Math.floor(relic.atlasIndex / 3) * 100 + '%';
      return '<article class="relic ' + (found ? 'discovered' : 'unknown') + '"><div class="medallion" style="background-position:' +
        position + '"></div><div class="relic-label"><strong>' + relic.zhName + '</strong><small>' +
        (found ? relic.name : '未发现 · ' + relic.minDepth + '–' + relic.maxDepth + ' m') + '</small>' +
        (found ? '<p class="field-note">' + relicNotes[relic.id] + '</p>' : '') + '</div></article>';
    }).join('');
  }

  renderLandmarks(discovered = []) {
    if (!this.landmarkGrid) return;
    const known = new Set(discovered);
    this.landmarkCount.textContent = LANDMARK_META.filter(site => known.has(site.id)).length + ' / ' + LANDMARK_META.length;
    this.landmarkGrid.innerHTML = LANDMARK_META.map((site, index) => {
      const found = known.has(site.id);
      const position = (index % 2) * 100 + '% ' + Math.floor(index / 2) * 100 + '%';
      const depthText = site.depthBand[0] + '–' + site.depthBand[1] + ' m';
      return '<article class="landmark-card ' + (found ? 'discovered' : 'unknown') + '" title="' +
        (found ? site.zhName + ' · ' + site.noteZh : site.zhName + ' · 未探明（' + depthText + '）') + '">' +
        '<div class="landmark-art" style="background-position:' + position + '"></div>' +
        '<div class="relic-label"><strong>' + site.zhName + '</strong><small>' +
        (found ? site.name : depthText) + '</small>' +
        (found ? '<p class="field-note">' + site.noteZh + '</p>' : '') + '</div></article>';
    }).join('');
  }

  renderBounties(completed = []) {
    const known = new Set(completed);
    this.bountyCount.textContent = BOUNTY_DEFS.filter(({ id }) => known.has(id)).length + ' / ' + BOUNTY_DEFS.length;
    this.bountyGrid.innerHTML = BOUNTY_DEFS.map(({ id, zhName, name, descZh, reward }) => {
      const done = known.has(id);
      return '<article class="bounty-card' + (done ? ' completed' : '') + '"><header><h4>' + zhName +
        '<small>' + name + '</small></h4></header><p>' + descZh + '</p><footer><strong class="mono">+' +
        formatter.format(reward) + ' CR</strong>' + (done ? '<span class="bounty-stamp">已完成 <small>COMPLETED</small></span>' : '') +
        '</footer></article>';
    }).join('');
  }

  async refreshTelemetry() {
    const ticket = ++this.ticket;
    this.latest.textContent = '读取中';
    const [history, daily] = await Promise.allSettled([this.api.getHistory(), this.api.getDaily()]);
    if (ticket !== this.ticket) return;
    this.logs.replaceChildren();
    if (history.status === 'fulfilled') {
      const { dives = [] } = history.value;
      this.lastDive = dives[0];
      const latestOutcome = this.lastDive && logOutcome(this.lastDive);
      this.latest.textContent = latestOutcome ? (outcomes[latestOutcome]?.[1] ?? latestOutcome) : '—';
      for (const dive of dives.slice(0, 4)) {
        const outcome = logOutcome(dive);
        appendLogRow(this.logs, [outcomes[outcome]?.[0] ?? outcome, Math.round(dive.maxDepth) + ' m',
          durationText(dive.durationSec), '+' + dive.creditsEarned + ' CR']);
      }
      if (!dives.length) appendLogRow(this.logs, ['暂无航次记录 · EMPTY LOG']);
    } else {
      this.lastDive = null;
      this.latest.textContent = '—';
      appendLogRow(this.logs, [history.reason.message]);
    }
    this.leaderboard.replaceChildren();
    if (daily.status === 'fulfilled') {
      const { dateKey, seed, leaderboard = [] } = daily.value;
      this.dailySeed.textContent = dateKey + '  /  SEED ' + seed;
      for (const [i, row] of leaderboard.slice(0, 8).entries()) {
        const name = row.callsign ?? row.playerName ?? row.name ?? '潜钟09';
        const depth = row.maxDepth ?? row.deepestMeters;
        const credits = row.creditsEarned ?? row.credits ?? row.score;
        appendLogRow(this.leaderboard, [String(row.rank ?? i + 1).padStart(2, '0') + '  ' + name,
          Number.isFinite(depth) ? Math.round(depth) + ' m' : '—', Number.isFinite(credits) ? credits + ' CR' : '—']);
      }
      if (!leaderboard.length) appendLogRow(this.leaderboard, ['暂无返航成绩 · NO RUNS']);
    } else {
      this.dailySeed.textContent = '—';
      appendLogRow(this.leaderboard, [daily.reason.message]);
    }
    this.redrawChart();
  }

  redrawChart() {
    drawTelemetry(this.chart, this.lastDive?.telemetrySamples, this.lastDive?.maxHull);
  }
}
