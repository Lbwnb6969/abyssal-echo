export const WORLD_WIDTH = 2400;
export const WORLD_HEIGHT = 16500;
export const PX_PER_METER = 10;
export const FIXED_DT = 1 / 60;
export const DOCK_ZONE = Object.freeze({ x: 1200, y: 110, radius: 115 });

export const SEA_STATES = [
  ['calm_abyss', 'Calm Abyss', '深渊静潮', '潮流平缓，声呐传播正常。', 'Steady currents and normal acoustic reach.', {}],
  ['thermal_surge', 'Thermal Surge', '地热活跃期', '热泉升流增强，峡谷中有更多热泉核心。', 'Stronger, hotter plumes expose thermal cores in the canyon.', { ventMult: 1.32, bonusSalvage: ['thermal_core', 'thermal_core', 'thermal_core'] }],
  ['bio_bloom', 'Bioluminescent Bloom', '荧光水母潮', '水母群照亮中层水域，留意深渊水晶。', 'Jelly blooms illuminate crystal deposits at mid-depth.', { jellyMult: 1.55, bonusSalvage: ['abyssal_crystal', 'abyssal_crystal', 'abyssal_crystal'] }],
  ['acoustic_inversion', 'Acoustic Inversion', '深海声道逆温', '声呐探得更远，捕食者也能听得更远。', 'Sonar, hydrophones and predators hear 25% farther.', { acousticMult: 1.25 }],
  ['pressure_squall', 'Pressure Squall', '深渊暗涌', '强流横穿主井，货箱与钛残片积在侧洞。', 'Strong crosscurrents leave crates and titanium in side chambers.', { currentMult: 1.45, bonusSalvage: ['sunken_crate', 'titanium_scrap', 'sunken_crate'] }],
].map(([id, name, zhName, briefZh, briefEn, modifiers]) => ({
  id, name, zhName, briefZh, briefEn, ventMult: 1, currentMult: 1, acousticMult: 1, jellyMult: 1, bonusSalvage: [], ...modifiers,
}));

export function getSeaStateForSeed(seed = 0) {
  return SEA_STATES[Math.floor(createRng(seed)() * SEA_STATES.length)];
}

export const LANDMARK_META = [
  ['mooring_boom', 'Mooring Boom', '系泊吊臂', 1, [180, 300], '旧吊臂仍悬在陆架崖壁上。'],
  ['geothermal_rig', 'Geothermal Rig', '地热钻台', 2, [500, 680], '热泉蒸流穿过钻台支架。'],
  ['predecessor_b07', 'Bathysphere-07', '前代潜器 07 号', 3, [920, 1120], '黑匣子仍在密封舱门旁呼救。'],
  ['choir_amphitheater', 'Choir Amphitheater', '圣咏环形剧场', 4, [1480, 1620], '层叠的岩壁环抱着圣咏核心。'],
].map(([id, name, zhName, stratum, depthBand, noteZh]) => ({ id, name, zhName, stratum, depthBand, noteZh }));
export const LANDMARK_IDS = LANDMARK_META.map(site => site.id);

export const STRATA = [
  { id: 1, name: 'Twilight Silt Shelf', zhName: '暮光淤泥陆架', minDepth: 0, maxDepth: 350,
    waterTop: '#176778', waterBottom: '#09263e', rockColor: '#233949', rockHighlight: '#537267', accentColor: '#66eac9', ambientLight: 0.38 },
  { id: 2, name: 'Thermal Vent Canyon', zhName: '热泉峡谷', minDepth: 350, maxDepth: 750,
    waterTop: '#0b2948', waterBottom: '#071525', rockColor: '#292e3d', rockHighlight: '#705247', accentColor: '#ff873e', ambientLight: 0.16 },
  { id: 3, name: 'Whispering Pressure Trench', zhName: '低语重压海沟', minDepth: 750, maxDepth: 1200,
    waterTop: '#081426', waterBottom: '#030916', rockColor: '#18222f', rockHighlight: '#34565f', accentColor: '#39e1ee', ambientLight: 0.065 },
  { id: 4, name: 'The Abyssal Choir', zhName: '深渊圣咏', minDepth: 1200, maxDepth: 1650,
    waterTop: '#09091b', waterBottom: '#020309', rockColor: '#1c182b', rockHighlight: '#483655', accentColor: '#daa9ff', ambientLight: 0.025 },
];

export const hullScarCount = count => Number.isFinite(count) ? Math.max(0, Math.min(6, Math.trunc(count))) : 0;
export function scarsAfterDive(previous, dive, maxHull) {
  const damaged = dive.hullRemaining < maxHull * 0.4 || dive.breachesSustained >= 2;
  return hullScarCount(hullScarCount(previous) + Number(dive.outcome === 'EXTRACTED' && damaged));
}

export const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
export const getStratumAtDepth = depth => STRATA.find(s => depth < s.maxDepth) ?? STRATA[3];

function system(id, name, shortLabel, costs, columns) {
  const stats = costs.map((_, i) => Object.fromEntries(Object.entries(columns).map(([k, v]) => [k, v[i]])));
  return { id, name, shortLabel, costs, maxTier: 4, stats };
}

export const UPGRADE_DEFS = {
  hull: system('hull', 'Titanium Pressure Hull', 'HULL', [0, 270, 620, 1180],
    { crushDepth: [420, 760, 1180, 1680], maxHull: [100, 145, 200, 270] }),
  drive: system('drive', 'Silent Cavitation Drive', 'DRIVE', [0, 195, 420, 790],
    { baseMass: [100, 100, 100, 100], thrustForce: [26000, 33500, 41500, 50500], noiseMult: [1, 0.82, 0.66, 0.5] }),
  light: system('light', 'Xenon Floodlight Array', 'LIGHT', [0, 150, 330, 620],
    { lightRange: [260, 340, 430, 540], lightHalfAngle: [0.44, 0.49, 0.54, 0.60] }),
  sonar: system('sonar', 'Phosphor-Array Sonar', 'SONAR', [0, 210, 480, 850],
    { sonarRange: [460, 620, 800, 1020], sonarCooldown: [3.5, 3, 2.5, 2], detectMimics: [false, true, true, true] }),
  cutter: system('cutter', 'Plasma Tether Cutter', 'CUTTER', [0, 175, 390, 700],
    { cutterRange: [140, 170, 205, 245], cutterRate: [1, 1.4, 1.85, 2.4], cutterNoise: [48, 42, 36, 30] }),
  reactor: system('reactor', 'Fission Core & Vanes', 'CORE', [0, 230, 490, 940],
    { maxBattery: [100, 135, 175, 220], maxPowerBudget: [100, 120, 140, 165], coolingRate: [2.6, 3.4, 4.4, 5.8] }),
  bay: system('bay', 'Cargo Bay & Decoy Tubes', 'BAY', [0, 220, 510, 960],
    { cargoCapacity: [5, 8, 12, 16], maxDecoys: [3, 5, 7, 10], pumpRate: [5, 7.5, 10, 14], ballastCharges: [1, 1, 2, 2] }),
};
export const DEFAULT_UPGRADES = Object.freeze(Object.fromEntries(Object.keys(UPGRADE_DEFS).map(id => [id, 1])));
export function getUpgradeStats(upgrades = {}) {
  const stats = {};
  for (const def of Object.values(UPGRADE_DEFS)) {
    const tier = clamp(Math.trunc(upgrades[def.id]) || 1, 1, 4);
    Object.assign(stats, def.stats[tier - 1]);
  }
  return stats;
}

export const SALVAGE_TYPES = [
  ['copper_alloy', 'Copper Alloy', '铜合金', 34, 5, 10, '#d78d5f', 12, 350, 1.0],
  ['quartz_shard', 'Quartz Shard', '石英晶片', 48, 3, 9, '#9ae6db', 18, 420, 1.3],
  ['sunken_crate', 'Sunken Crate', '沉没货箱', 68, 10, 15, '#c5a064', 24, 520, 1.8],
  ['thermal_core', 'Thermal Core', '热泉核心', 110, 8, 13, '#ff9049', 350, 750, 2.0],
  ['titanium_scrap', 'Titanium Scrap', '钛合金残片', 92, 12, 14, '#acc0dc', 350, 1100, 1.9],
  ['abyssal_crystal', 'Abyssal Crystal', '深渊水晶', 160, 7, 13, '#68d7ff', 750, 1510, 2.4],
  ['abyssal_heart', 'Abyssal Heart', '深渊之心', 260, 11, 16, '#cf91ff', 1200, 1630, 3.0],
].map(([id, name, zhName, value, mass, radius, color, minDepth, maxDepth, mineTime]) =>
  ({ id, name, zhName, value, mass, radius, color, minDepth, maxDepth, mineTime }));

export const CHOIR_HEART_DEF = {
  id: 'choir_heart', kind: 'choir_heart', name: 'Abyssal Choir Heart', zhName: '深渊圣咏核心',
  value: 900, mass: 14, radius: 20, color: '#ffdf7a', mineTime: 4, minDepth: 1480, maxDepth: 1620,
};

export const BOUNTY_DEFS = [
  ['first_haul', 'First Haul', '打捞初成', '带回价值至少 100 CR 的货物。', 'Extract with cargo worth at least 100 CR.', 90],
  ['thermal_diver', 'Thermal Diver', '热泉潜航', '抵达 420 米深处并返航。', 'Reach 420 m and extract.', 160],
  ['vault_breacher', 'Vault Breacher', '破壁者', '切开至少一座密封舱门并返航。', 'Breach a sealed vault and extract.', 180],
  ['ghost_pilot', 'Ghost Pilot', '静默幽灵', '抵达 300 米并返航，全程未触发生物警报。', 'Reach 300 m and extract without triggering a creature alert.', 220],
  ['relic_hunter', 'Relic Hunter', '深海寻遗', '带回至少一件遗物。', 'Extract with a relic.', 240],
  ['abyssal_choir', 'Choir Master', '圣咏加冕', '带回深渊圣咏核心。', 'Extract with the Abyssal Choir Heart.', 600],
  ['b07_witness', 'B-07 Witness', '07号见证者', '接近前代潜器 07 号并返航。', 'Approach Bathysphere-07 and extract.', 260],
  ['trench_surveyor', 'Trench Surveyor', '深渊测绘师', '单次潜航探访两处遗址并返航。', 'Visit two monuments in one dive and extract.', 300],
  ['veil_drifter', 'Veil Drifter', '帷幕潜行者', '借管水母藏身，抵达 480 米并返航。', 'Shelter in a veil, reach 480 m and extract.', 210],
].map(([id, name, zhName, descZh, descEn, reward]) => ({ id, name, zhName, descZh, descEn, reward }));

export function evaluateBounties(summary) {
  if (summary?.outcome !== 'EXTRACTED') return [];
  const earned = [];
  if (summary.creditsEarned >= 100) earned.push('first_haul');
  if (summary.maxDepth >= 420) earned.push('thermal_diver');
  if (summary.vaultsBreached >= 1) earned.push('vault_breacher');
  if (summary.maxDepth >= 300 && summary.alertsTriggered === 0) earned.push('ghost_pilot');
  if (summary.relicsFound?.length >= 1) earned.push('relic_hunter');
  if (summary.choirHeartExtracted === true) earned.push('abyssal_choir');
  if (summary.landmarksDiscovered?.includes('predecessor_b07')) earned.push('b07_witness');
  if ((summary.landmarksDiscovered?.length ?? 0) >= 2) earned.push('trench_surveyor');
  if (summary.veilUsed === true && summary.maxDepth >= 480) earned.push('veil_drifter');
  return earned;
}

export const RELIC_DEFS = [
  ['brass_astrolabe', 'Brass Astrolabe', '黄铜星盘', 240, 5, 350, 640, '#e4b760', 147],
  ['pressure_chronometer', 'Pressure Chronometer', '耐压航海钟', 370, 4, 750, 1120, '#88d7d0', 196],
  ['leviathan_fang', 'Leviathan Fang', '利维坦之牙', 500, 9, 1200, 1560, '#d5d2b1', 110],
  ['singularity_pearl', 'Singularity Pearl', '奇点珍珠', 560, 3, 1290, 1615, '#ba9fff', 294],
  ['thermal_heart', 'Thermal Heart', '热泉之心', 320, 8, 420, 740, '#ff9258', 165],
  ['abyssal_bell', 'Abyssal Bell', '深渊之钟', 640, 12, 1440, 1620, '#eacc79', 82],
].map(([id, name, zhName, value, mass, minDepth, maxDepth, color, harmonicFreq], atlasIndex) =>
  ({ id, name, zhName, value, mass, minDepth, maxDepth, color, harmonicFreq, atlasIndex, asset: 'assets/relics-atlas.jpg' }));

function species(id, minDepth, maxDepth, radius, speed, attackSpeed, damage, hearingThreshold, sensoryRange) {
  return { id, minDepth, maxDepth, radius, speed, attackSpeed, damage, hearingThreshold, sensoryRange };
}
export const CREATURE_TYPES = {
  JELLY: species('JELLY', 35, 1520, 9, 12, 23, 0, 0, 110),
  STALKER: species('STALKER', 65, 1180, 17, 34, 190, 12, 33, 500),
  EEL_SWARM: species('EEL_SWARM', 360, 1180, 12, 46, 160, 0, 42, 420),
  LEVIATHAN: species('LEVIATHAN', 765, 1610, 37, 42, 205, 32, 40, 1050),
  MIMIC: species('MIMIC', 755, 1620, 15, 24, 210, 14, 0, 95),
  SIPHONOPHORE: species('SIPHONOPHORE', 460, 1560, 44, 6, 0, 0, 0, 130),
};

// FNV-1a permits reproducible named expeditions as well as numeric mulberry32 seeds.
export function createRng(seed = 0) {
  let state = seed >>> 0;
  if (typeof seed === 'string') {
    state = 2166136261;
    for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}
