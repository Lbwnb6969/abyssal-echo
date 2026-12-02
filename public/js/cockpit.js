import { RELIC_DEFS, SALVAGE_TYPES, clamp } from './engine/constants.js';

const keys = ['thrust', 'light', 'sonar', 'pump'];
const samples = new Map([...SALVAGE_TYPES, ...RELIC_DEFS].map(def => [def.id, def]));
const dialAngle = t => -122 + t * 244;
const dialPoint = (degrees, radius) => {
  const radians = degrees * Math.PI / 180;
  return [65 + Math.sin(radians) * radius, 62 - Math.cos(radians) * radius];
};
const dialPath = (from, to, radius = 48) =>
  'M' + dialPoint(dialAngle(from), radius).join(' ') + ' A' + radius + ' ' + radius + ' 0 ' +
  (to - from > 180 / 244 ? 1 : 0) + ' 1 ' + dialPoint(dialAngle(to), radius).join(' ');

const assign = (el, value) => {
  if (el.textContent !== value) el.textContent = value;
};

function heading(zh, en, extra = '') {
  return '<h2 class="instrument-heading"><span>' + zh + ' <small>' + en + '</small></span>' + extra + '</h2>';
}

class NeedleGauge {
  constructor(panel, { id, name, en, unit, minimum, maximum, labels, zones, footer = '' }) {
    this.minimum = minimum;
    this.maximum = maximum;
    this.position = 0;
    this.velocity = 0;
    const ticks = Array.from({ length: 33 }, (_, i) => {
      const major = i % 8 === 0;
      const angle = dialAngle(i / 32);
      const [x1, y1] = dialPoint(angle, 44);
      const [x2, y2] = dialPoint(angle, major ? 38 : 41);
      return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" class="' + (major ? 'major-tick' : '') + '"/>';
    }).join('');
    const numerals = labels.map(([t, value]) => {
      const [x, y] = dialPoint(dialAngle(t), 30.5);
      return '<text x="' + x + '" y="' + (y + 2) + '">' + value + '</text>';
    }).join('');
    panel.innerHTML = heading(name, en, '<span class="instrument-unit mono">' + unit + '</span>') +
      '<div class="gauge-body">' +
      '<svg viewBox="0 0 130 115" class="dial" aria-hidden="true">' +
      '<defs><radialGradient id="face-' + id + '" cx="35%" cy="27%" r="75%"><stop stop-color="#f2ead4"/>' +
      '<stop offset=".64" stop-color="#ddcfaa"/><stop offset="1" stop-color="#a89773"/></radialGradient>' +
      '<linearGradient id="edge-' + id + '" x2=".72" y2="1"><stop stop-color="#f3cc7e"/><stop offset=".4" stop-color="#8c6232"/><stop offset=".73" stop-color="#30251a"/><stop offset="1" stop-color="#be914d"/></linearGradient></defs>' +
      '<circle cx="65" cy="62" r="55.5" fill="#080c0e"/><circle cx="65" cy="61" r="53.5" fill="url(#edge-' + id + ')"/>' +
      '<circle cx="65" cy="61" r="49.8" fill="url(#face-' + id + ')" stroke="#3c2b1a" stroke-width="1.55"/>' +
      '<circle cx="65" cy="61" r="47.5" fill="none" stroke="#8c7659" opacity=".52"/>' +
      '<g class="dial-zones">' + zones.map(([a, b, color]) => '<path d="' + dialPath(a, b) + '" stroke="' + color + '"/>').join('') +
      (id === 'depth' ? '<path class="crush-zone" stroke="#ac2738"/><path class="crush-tick" stroke="#931d2d"/>' : '') +
      '</g><g class="dial-ticks">' + ticks + '</g><g class="dial-numbers">' + numerals + '</g>' +
      '<g class="needle"><path d="M65 20 L68 67 L65 74 L62 67 Z" fill="#9d302c" stroke="#4a2924" stroke-width=".5"/></g>' +
      '<circle cx="65" cy="62" r="5.1" fill="#352e23" stroke="#aa854b"/><circle cx="64" cy="61" r="1.7" fill="#d7b174"/>' +
      '</svg><div class="gauge-readout"><output class="gauge-value mono"></output><small>' + unit + '</small>' + footer + '</div></div>';
    this.needle = panel.querySelector('.needle');
    this.value = panel.querySelector('.gauge-value');
    this.crushZone = panel.querySelector('.crush-zone');
    this.crushTick = panel.querySelector('.crush-tick');
  }

  update(value, dt, tremble = 0) {
    const target = clamp((value - this.minimum) / (this.maximum - this.minimum), 0, 1);
    if (!this.initialized) {
      this.position = target;
      this.velocity = 0;
      this.initialized = true;
    }
    // Closed-form critically damped spring, stable across variable frame times.
    const offset = this.position - target;
    const damping = 13;
    const impulse = this.velocity + damping * offset;
    const decay = Math.exp(-damping * dt);
    this.position = target + (offset + impulse * dt) * decay;
    this.velocity = (this.velocity - damping * impulse * dt) * decay;
    this.needle.setAttribute('transform', 'rotate(' + (dialAngle(this.position) + tremble).toFixed(2) + ' 65 62)');
    assign(this.value, String(Math.round(value)));
  }

  setCrushDepth(crushDepth) {
    if (this.crushDepth === crushDepth) return;
    this.crushDepth = crushDepth;
    const start = clamp(crushDepth / this.maximum, 0, 1);
    this.crushZone.setAttribute('d', dialPath(start, 1));
    const angle = dialAngle(start);
    this.crushTick.setAttribute('d', 'M' + dialPoint(angle, 50).join(' ') + 'L' + dialPoint(angle, 40).join(' '));
  }
}

function bar(id, zh, en, extra = '') {
  return '<div class="vital vital-' + id + '"><div><span>' + zh + ' <small>' + en + '</small></span>' + extra +
    '<output id="vital-' + id + '" class="mono">—</output></div><div class="bar" aria-hidden="true"><i></i></div></div>';
}

export class CockpitController {
  constructor(root, onCommand) {
    this.root = root;
    const get = selector => root.querySelector(selector);
    this.depth = new NeedleGauge(get('#depth-panel'), { id: 'depth', name: '深度', en: 'DEPTH', unit: 'm',
      minimum: 0, maximum: 1800, labels: [[0, 0], [0.25, 450], [0.5, 900], [0.75, 1350], [1, 1800]], zones: [[0, 1, '#517c69']],
      footer: '<span id="crush-limit" class="gauge-caption"></span>' });
    this.noise = new NeedleGauge(get('#noise-panel'), { id: 'noise', name: '声噪', en: 'NOISE', unit: 'dB',
      minimum: 0, maximum: 130, labels: [[0, 0], [0.25, 33], [0.5, 65], [0.75, 98], [1, 130]],
      zones: [[0, 0.3, '#487851'], [0.3, 0.63, '#a16b24'], [0.63, 1, '#a93640']] });
    this.core = new NeedleGauge(get('#core-panel'), { id: 'core', name: '反应堆', en: 'CORE', unit: '°C',
      minimum: 16, maximum: 112, labels: [[0, 16], [0.25, 40], [0.5, 64], [0.75, 88], [1, 112]],
      zones: [[0, 0.65, '#4b7760'], [0.65, 0.875, '#a16b24'], [0.875, 1, '#a93640']],
      footer: '<span class="gauge-caption">母线 LOAD <b id="core-load">—</b></span>' });

    get('#vitals-panel').innerHTML = heading('生命维持', 'VITALS') +
      bar('hull', '船体', 'HULL', '<span class="breach-lamps" aria-label="破口计数">' + '<i class="led"></i>'.repeat(4) + '</span>') +
      bar('oxygen', '氧气', 'O₂') + bar('battery', '电池', 'BATTERY');
    get('#switches-panel').innerHTML = heading('系统开关', 'SYSTEMS') +
      '<div class="switch-bank">' + [['silent', '静默', 'SILENT', 'Q'], ['light', '照明', 'LIGHT', 'L'], ['pump', '排水', 'PUMP', 'E']]
        .map(([id, zh, en, key]) => '<button type="button" class="physical-switch" data-command="' + id +
          '" aria-label="' + zh + ' ' + en + ' [' + key + ']" aria-pressed="false"><i class="led"></i><b class="toggle-lever"></b>' +
          '<span>' + zh + ' <small>' + en + '</small></span><kbd>' + key + '</kbd></button>').join('') + '</div>';
    get('#bus-panel').innerHTML = heading('反应堆母线', 'POWER BUS',
      '<i id="overload" class="led" title="母线过载 · OVER BUDGET"></i>') +
      '<div class="bus-sliders">' + keys.map((key, i) => '<label class="bus-channel" for="bus-' + key + '">' +
        '<span><strong>' + ['推进', '照明', '声呐', '排水'][i] + '</strong> <small>' + key.toUpperCase() + '</small></span>' +
        '<input type="range" id="bus-' + key + '" data-channel="' + key + '" min="0" max="100" step="1">' +
        '<output class="mono" for="bus-' + key + '"></output></label>').join('') + '</div>' +
      '<div class="presets">' + [['balanced', '均衡', 'BAL'], ['full', '全速', 'FULL'], ['stealth', '静默', 'STEALTH']]
        .map(([id, zh, en], i) => '<button type="button" class="trim-button" data-command="' + id + '" aria-pressed="false"><kbd>' + (i + 1) +
          '</kbd> ' + zh + ' <small>' + en + '</small></button>').join('') + '</div>';
    get('#weapons-panel').innerHTML =
      '<button type="button" class="ping-button" data-command="ping"><span class="ping-ring" aria-hidden="true"><i>◉</i></span>' +
      '<span>声呐 <small>PING</small><kbd>SPACE</kbd></span></button>' +
      '<button type="button" class="decoy-button" data-command="decoy" title="发射诱饵 [F / 右键]">' +
      '<span>诱饵 <small>DECOY</small> <kbd>F</kbd></span><span class="tube-rack"></span></button>';
    get('#cargo-panel').innerHTML = heading('打捞舱', 'CARGO') + '<span id="cargo-count" class="cargo-count mono"></span>' +
      '<div class="cargo-grid"></div><div class="haul-total"><small>估值 HAUL</small> <strong class="mono"></strong> <span>CR</span></div>';

    this.vitals = ['hull', 'oxygen', 'battery'].map(id => ({ value: get('#vital-' + id), bar: get('.vital-' + id + ' .bar i') }));
    this.breachLamps = [...root.querySelectorAll('.breach-lamps .led')];
    this.channels = keys.map(key => ({ key, input: get('#bus-' + key), value: get('#bus-' + key + ' + output') }));
    this.switches = [...root.querySelectorAll('.physical-switch')];
    this.presetButtons = [...root.querySelectorAll('.presets button')];
    this.pressure = get('#pressure');
    this.crushLimit = get('#crush-limit');
    this.load = get('#core-load');
    this.overload = get('#overload');
    this.ping = get('.ping-button');
    this.decoy = get('.decoy-button');
    this.tubes = get('.tube-rack');
    this.cargo = get('.cargo-grid');
    this.cargoCount = get('#cargo-count');
    this.haul = get('.haul-total strong');
    this.stratum = get('#stratum');
    this.dock = get('#dock-button');
    this.alert = get('#dive-alert');
    this.scopeReadout = get('#scope-readout');
    this.cooldown = 0;
    this.cooldownMax = 0;

    root.addEventListener('click', event => {
      const button = event.target.closest('[data-command]');
      if (button) onCommand(button.dataset.command);
    });
    root.addEventListener('input', event => {
      if (event.target.dataset.channel) onCommand('power', event.target.dataset.channel, event.target.valueAsNumber);
    });
  }

  reset() {
    for (const gauge of [this.depth, this.noise, this.core]) gauge.initialized = false;
    this.cooldown = this.cooldownMax = 0;
    this.flash = null;
    this.setPreset('balanced');
  }

  setPreset(name) {
    for (const button of this.presetButtons) button.setAttribute('aria-pressed', String(button.dataset.command === name));
  }

  handleEvents(events, time) {
    for (const e of events) {
      if (e.type === 'HARVEST_COMPLETE') {
        const def = samples.get(e.node.typeId);
        this.flash = { until: time + 2.4, text: '+ ' + (def?.zhName ?? e.node.name) + ' · ' + e.node.value + ' CR' };
      }
      if (e.type === 'BREACH_SEALED') this.flash = { until: time + 1.7, text: '破口已焊合 · BREACH SEALED' };
    }
  }

  update(snapshot, canDock, dt = 1 / 60) {
    const { sub, stats, stratum, sonarCooldown, time } = snapshot;
    const stress = clamp((sub.crushRatio - 0.85) * 9, 0, 3);
    this.depth.update(sub.depthMeters, dt, Math.sin(time * 57) * stress);
    this.noise.update(sub.noiseDb, dt);
    this.core.update(sub.heat, dt, sub.thermalTrip ? Math.sin(time * 41) * 1.5 : 0);
    this.depth.setCrushDepth(stats.crushDepth);
    assign(this.crushLimit, '压溃 ' + stats.crushDepth + ' m');
    assign(this.load, Math.round(sub.totalLoad) + '%');
    this.overload.classList.toggle('alarm', sub.totalLoad > 100 || sub.thermalTrip > 0);
    this.root.classList.toggle('silent', sub.silentRunning);
    const values = [[sub.hull, stats.maxHull], [sub.oxygen, 100], [sub.battery, stats.maxBattery]];
    for (const [i, { value, bar: fill }] of this.vitals.entries()) {
      const [current, limit] = values[i];
      const ratio = clamp(current / limit, 0, 1);
      assign(value, i === 1 ? Math.ceil(current) + '%' : Math.ceil(current) + '/' + limit);
      fill.style.transform = 'scaleX(' + ratio.toFixed(3) + ')';
      fill.classList.toggle('critical', ratio < 0.35);
    }
    this.breachLamps.forEach((led, i) => led.classList.toggle('alarm', i < sub.breaches.length));
    const states = [sub.silentRunning, sub.floodlightOn, sub.bilgePumpActive];
    const powered = [sub.silentRunning, sub.lightActive, sub.pumpActive];
    this.switches.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(states[i]));
      button.querySelector('.led').classList.toggle('on', powered[i]);
    });
    for (const { key, input, value } of this.channels) {
      const amount = sub.powerAlloc[key];
      if (input.valueAsNumber !== amount) input.value = amount;
      input.style.setProperty('--fill', amount + '%');
      assign(value, String(amount));
    }
    if (sonarCooldown > this.cooldown) this.cooldownMax = sonarCooldown;
    this.cooldown = sonarCooldown;
    this.ping.style.setProperty('--charge', (sonarCooldown > 0 ? 1 - sonarCooldown / this.cooldownMax : 1) * 100 + '%');
    this.ping.disabled = sonarCooldown > 0 || sub.thermalTrip > 0 || sub.battery < 1 || sub.powerAlloc.sonar <= 0;
    this.decoy.disabled = sub.decoys <= 0;
    if (this.tubes.childElementCount !== stats.maxDecoys) this.tubes.innerHTML = '<i></i>'.repeat(stats.maxDecoys);
    [...this.tubes.children].forEach((tube, i) => tube.classList.toggle('loaded', i < sub.decoys));
    this.tubes.setAttribute('aria-label', sub.decoys + '/' + stats.maxDecoys);
    this.updateCargo(sub.cargo, stats.cargoCapacity);
    assign(this.stratum, stratum.zhName + ' / ' + stratum.name);
    assign(this.pressure, sub.pressureBar.toFixed(1) + ' BAR');
    assign(this.scopeReadout, 'BILGE ' + Math.round(sub.bilgeWater) + '%');
    this.dock.hidden = !canDock;
    let alert = '';
    let state = 'urgent';
    if (sub.thermalTrip > 0) alert = '! 反应堆过载跳闸 · BREAKER TRIP';
    else if (sub.breaches.length || sub.bilgeWater > 2) alert = '! 船体进水 · FLOODING';
    else if (sub.crushRatio >= 0.85) alert = '! 逼近压溃深度 · PRESSURE';
    else if (sub.hull / stats.maxHull < 0.35) alert = '! 船体损伤 · CRITICAL HULL';
    else if (sub.oxygen < 20) alert = '! 氧气耗尽风险 · LOW O₂';
    else if (this.flash?.until > time) { alert = this.flash.text; state = 'flash'; }
    else if (sub.silentRunning) { alert = '静默潜航中 · SILENT RUNNING'; state = 'quiet'; }
    else if (sub.inVent) { alert = '热泉上升流 · THERMAL PLUME'; state = 'flash'; }
    this.alert.dataset.level = state;
    assign(this.alert, alert);
  }

  updateCargo(cargo, capacity) {
    const signature = capacity + ':' + cargo.map(item => item.id).join(',');
    if (signature === this.cargoSignature) return;
    this.cargoSignature = signature;
    this.cargo.replaceChildren();
    for (let i = 0; i < capacity; i++) {
      const slot = document.createElement('span');
      slot.className = 'cargo-slot';
      const item = cargo[i];
      if (item) {
        const def = samples.get(item.typeId);
        slot.style.setProperty('--gem', def?.color ?? '#eacc79');
        slot.classList.add('filled');
        slot.title = (def?.zhName ?? item.name) + ' · ' + item.value + ' CR';
        slot.setAttribute('aria-label', slot.title);
      }
      this.cargo.append(slot);
    }
    assign(this.cargoCount, cargo.length + ' / ' + capacity);
    assign(this.haul, cargo.reduce((sum, item) => sum + item.value, 0).toLocaleString());
  }
}
