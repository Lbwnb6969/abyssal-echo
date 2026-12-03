import { clamp } from './engine/constants.js';

const echoPitch = { choir_heart: 587.33, relic: 1470, vault: 312, beacon: 1175, wreck: 732, JELLY: 1290, SIPHONOPHORE: 1046.5 };

function nearestSource(objects, sub, accept) {
  let source, distance = Infinity;
  for (const o of objects ?? []) {
    if (accept && !accept(o)) continue;
    const d = Math.hypot(o.x - sub.x, o.y - sub.y);
    if (d < distance) { source = o; distance = d; }
  }
  return { source, distance, pan: distance > 0 && source ? (source.x - sub.x) / distance * 0.82 : 0 };
}

const resonant = n => !n.harvested && (n.kind === 'relic' || n.kind === 'choir_heart');

export class AbyssAudioEngine {
  constructor() {
    this.volume = 0.67;
    try { this.muted = localStorage.getItem('abyssal-echo.muted') === 'true'; }
    catch { this.muted = false; }
    this.heartClock = 0;
    this.echoAt = 0;
    this.active = false;
    this.pressureClock = 6 + Math.random() * 10;
  }

  async unlock() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) return;
    if (!this.ctx) this.initialize(new Context());
    if (this.ctx.state !== 'running') {
      try { await this.ctx.resume(); } catch { /* A later gesture can resume audio. */ }
    }
  }

  initialize(ctx) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -17;
    limiter.ratio.value = 6;
    this.master.connect(limiter).connect(ctx.destination);
    this.noise = ctx.createBuffer(1, 3 * ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
    this.layers = [];
    this.machinery = this.filter('lowpass', 2200);
    this.machinery.connect(this.master);
    this.hydrophone = ctx.createGain();
    this.hydrophone.connect(this.master);
    this.cavern = ctx.createDelay(0.6);
    this.cavern.delayTime.value = 0.12;
    this.reflections = ctx.createGain();
    this.reflections.gain.value = 0.25;
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.2;
    this.damping = this.filter('lowpass', 2100);
    this.hydrophone.connect(this.cavern).connect(this.damping);
    this.damping.connect(this.reflections).connect(this.cavern);
    this.damping.connect(this.wet).connect(this.master);
    this.sosBus = ctx.createStereoPanner?.() ?? ctx.createGain();
    this.sosBus.connect(this.hydrophone);
    this.sos = this.layer('sine', 'lowpass', 1200, 0.7, this.sosBus);
    this.sos.source.frequency.value = 732;
    this.drone = this.layer('triangle', 'lowpass', 85, 0.7, this.machinery);
    this.drive = this.layer('noise', 'bandpass', 350, 0.85, this.machinery);
    this.rush = this.layer('noise', 'highpass', 1750);
    this.cutter = this.layer('sawtooth', 'lowpass', 940);
    this.arc = this.layer('noise', 'bandpass', 3100, 1.1);
    this.ventBus = this.spatialBus();
    this.boil = this.layer('noise', 'bandpass', 270, 1.25, this.ventBus);
    this.rumble = this.layer('sine', 'lowpass', 90, 0.7, this.ventBus);
    this.flowBus = this.spatialBus();
    this.flow = this.layer('noise', 'bandpass', 460, 0.6, this.flowBus);
    this.choirBus = this.spatialBus();
    this.veilBus = this.spatialBus();
    this.veilPad = [392, 588.6, 1051].map(hz => {
      const voice = this.layer('sine', 'lowpass', 1800, 0.7, this.veilBus);
      voice.source.frequency.value = hz;
      return voice;
    });
    this.choir = ['sine', 'triangle', 'sine'].map(wave => this.layer(wave, 'lowpass', 1450, 0.7, this.choirBus));
  }

  spatialBus() {
    const bus = this.ctx.createStereoPanner?.() ?? this.ctx.createGain();
    bus.connect(this.master);
    bus.connect(this.cavern);
    return bus;
  }

  source(wave) {
    if (wave !== 'noise') {
      const osc = this.ctx.createOscillator();
      osc.type = wave;
      return osc;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    return source;
  }

  filter(type, hz, q = 0.7) {
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = q;
    return filter;
  }

  layer(wave, type, hz, q, output = this.master) {
    const source = this.source(wave);
    if (wave === 'noise') source.loop = true;
    const filter = this.filter(type, hz, q);
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(output);
    if (wave === 'noise') source.start(0, Math.random() * this.noise.duration);
    else source.start();
    const layer = { source, filter, gain };
    this.layers.push(layer);
    return layer;
  }

  setMuted(muted) {
    this.muted = !!muted;
    this.applyVolume();
    try { localStorage.setItem('abyssal-echo.muted', String(this.muted)); } catch { /* Session only. */ }
  }

  isMuted() { return this.muted; }

  setVolume(volume) {
    this.volume = clamp(volume, 0, 1);
    this.applyVolume();
  }

  applyVolume() {
    this.master?.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.035);
  }

  setActive(active) {
    this.active = active;
    if (active || !this.ctx) return;
    for (const layer of this.layers) {
      layer.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    }
    this.heartClock = 0;
    this.pressureClock = 6 + Math.random() * 10;
    this.hydrophone.gain.setTargetAtTime(1, this.ctx.currentTime, 0.12);
  }

  update(snapshot, dt) {
    if (!this.active || !this.ctx) return;
    const { sub, stats, bearings, time } = snapshot;
    const now = this.ctx.currentTime;
    const depth = clamp(sub.depthMeters / 1650, 0, 1);
    const stress = clamp(sub.crushRatio, 0, 1.5);
    const set = (parameter, value, tau = 0.085) => parameter.setTargetAtTime(value, now, tau);
    const room = clamp((sub.cavernClearance - sub.radius) / 215, 0, 1);
    set(this.cavern.delayTime, 0.047 + 0.30 * room, 0.35);
    set(this.reflections.gain, 0.2 + 0.34 * room, 0.35);
    set(this.damping.frequency, 3400 - 2200 * room, 0.35);
    set(this.wet.gain, 0.17 + 0.13 * room, 0.35);
    const sos = bearings.find(b => b.kind === 'sos');
    if (sos && this.sosBus.pan) set(this.sosBus.pan, Math.cos(sos.angle) * 0.85, 0.08);
    set(this.sos.gain.gain, sos?.pulse ? 0.105 * sos.strength : 0, 0.012);
    set(this.drone.source.frequency, 47 - depth * 19 + Math.sin(time * 1.4) * stress * 1.8);
    set(this.drone.filter.frequency, 100 - depth * 42 + stress * 20);
    set(this.machinery.frequency, sub.silentRunning ? 95 : 2200, 0.24);
    set(this.hydrophone.gain, sub.silentRunning ? 1.35 : 1, 0.24);
    set(this.drone.gain.gain, (0.04 + depth * 0.045 + stress * 0.023) * (sub.silentRunning ? 0.32 : 1), 0.24);
    set(this.drive.filter.frequency, 180 + sub.throttle * 930);
    set(this.drive.gain.gain, sub.throttle ** 1.25 * (sub.silentRunning ? 0.035 : 0.23) * sub.powerAlloc.thrust / 100);
    set(this.rush.gain.gain, sub.breaches.length * 0.045);
    const cutting = sub.cutterActive && sub.cutterSparks;
    set(this.cutter.source.frequency, 106 + 14 * Math.sin(time * 51), 0.025);
    set(this.cutter.gain.gain, cutting ? 0.085 : 0, 0.03);
    set(this.arc.gain.gain, cutting ? 0.13 * (0.25 + Math.random() * 0.75) : 0, 0.025);
    if (sub.inSiphonophore && this.veilBus.pan) {
      const veil = nearestSource(snapshot.creatures, sub, c => c.type === 'SIPHONOPHORE' && !c.stunTimer);
      set(this.veilBus.pan, veil.pan, 0.35);
    }
    this.veilPad.forEach((voice, i) => {
      const breath = 0.78 + 0.22 * Math.cos(time * 0.9 + i * 1.8);
      set(voice.gain.gain, sub.inSiphonophore ? 0.038 * breath / (i + 1) : 0, 0.35);
    });
    this.environment(snapshot, set);
    if (sub.depthMeters > 450) {
      this.pressureClock -= dt;
      if (this.pressureClock <= 0) {
        const pan = Math.random() * 1.4 - 0.7;
        if (Math.random() < 0.68) {
          const pitch = 920 + Math.random() * 700;
          this.tone(pitch, pitch * 0.94, 0.2, 0.032 + depth * 0.026, 'sine', 0, { pan });
          this.tone(pitch * 1.72, pitch * 1.68, 0.08, 0.018, 'triangle', 0.008, { pan });
        } else {
          this.tone(91, 46, 0.92, 0.055 + depth * 0.04, 'triangle', 0, { fm: [13, 4, 18], pan });
        }
        this.pressureClock = (7 + Math.random() * 15) / (0.8 + depth * 0.6);
      }
    }
    const threat = bearings.some(b => (b.kind === 'predator' || b.kind === 'leviathan_ping') && b.distance < 340);
    const critical = sub.hull / stats.maxHull < 0.35;
    this.heartClock -= dt;
    if (this.heartClock <= 0 && (critical || (sub.silentRunning && threat))) {
      this.tone(53, 35, 0.13, 0.19);
      this.tone(46, 31, 0.12, 0.12, 'sine', 0.16);
      this.heartClock = critical ? 0.69 : 1.04;
    }
  }

  environment({ sub, vents, nodes, time }, set) {
    const vent = nearestSource(vents, sub);
    const boil = Math.max(0, 1 - vent.distance / 580) ** 2 * (sub.silentRunning ? 1.22 : 1);
    if (this.ventBus.pan) set(this.ventBus.pan, vent.pan, 0.18);
    const convection = Math.sin(time * 2.3 + 0.7 * Math.sin(time * 4.1));
    set(this.boil.filter.frequency, 240 + 43 * convection + 90 * boil, 0.14);
    set(this.boil.gain.gain, boil * (0.16 + convection * 0.025), 0.2);
    set(this.rumble.source.frequency, 43 + 4 * convection, 0.15);
    set(this.rumble.gain.gain, boil * 0.095, 0.2);

    const vx = sub.currentVx ?? 0, vy = sub.currentVy ?? 0;
    const speed = Math.hypot(vx, vy), flow = sub.inCurrent ? clamp(speed / 88, 0, 1.5) : 0;
    if (this.flowBus.pan) set(this.flowBus.pan, speed ? -0.42 * vx / speed : 0, 0.25);
    set(this.flow.filter.frequency, 220 + flow * 270 + 18 * Math.sin(time * 0.72), 0.2);
    set(this.flow.gain.gain, flow * (sub.silentRunning ? 0.125 : 0.105), 0.3);

    const contact = nearestSource(nodes, sub, resonant);
    const heart = contact.source?.kind === 'choir_heart';
    const near = Math.max(0, 1 - contact.distance / (heart ? 900 : 360));
    const root = heart ? 146.83 : 293.66;
    const gain = near ** 2 * (heart ? 0.105 : 0.067) * (sub.silentRunning ? 1.6 : 1);
    if (this.choirBus.pan) set(this.choirBus.pan, contact.pan, 0.25);
    const shimmer = Math.sin(time * 1.37);
    const frequencies = [root, root * 1.5, root * (3.002 + 0.0017 * shimmer)];
    const levels = [1, 0.59, 0.15 + 0.055 * shimmer];
    this.choir.forEach((voice, i) => {
      set(voice.source.frequency, frequencies[i], 0.25);
      set(voice.filter.frequency, (sub.silentRunning ? 1850 : 1250) * (0.62 + 0.38 * near), 0.28);
      set(voice.gain.gain, levels[i] * gain, 0.28);
    });
  }

  voice(wave, duration, amp, delay, { from, to, band, endBand, q, fm, pan, attack = 0.024, output = this.master } = {}) {
    if (!this.ctx || this.muted) return;
    const at = this.ctx.currentTime + delay;
    const end = at + duration;
    const source = this.source(wave);
    if (wave !== 'noise') {
      source.frequency.setValueAtTime(from, at);
      source.frequency.exponentialRampToValueAtTime(to, end);
    }
    let signal = source;
    if (band) {
      const filter = this.filter('bandpass', band, q);
      if (endBand) {
        filter.frequency.setValueAtTime(band, at);
        filter.frequency.exponentialRampToValueAtTime(endBand, end);
      }
      signal.connect(filter);
      signal = filter;
    }
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.00011, amp), at + Math.min(attack, duration * 0.9));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    signal.connect(gain);
    if (pan !== undefined && this.ctx.createStereoPanner) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner).connect(output);
    } else gain.connect(output);
    if (fm) {
      const mod = this.ctx.createOscillator();
      const index = this.ctx.createGain();
      mod.frequency.setValueAtTime(fm[0], at);
      mod.frequency.exponentialRampToValueAtTime(fm[1], end);
      index.gain.setValueAtTime(fm[2], at);
      index.gain.exponentialRampToValueAtTime(1, end);
      mod.connect(index).connect(source.frequency);
      mod.start(at);
      mod.stop(end + 0.01);
    }
    if (wave === 'noise') {
      source.loop = true;
      source.start(at, Math.random() * this.noise.duration);
    } else source.start(at);
    source.stop(end + 0.015);
  }

  tone(from, to, duration, amp, wave = 'sine', delay = 0, options = {}) {
    this.voice(wave, duration, amp, delay, { from, to, ...options });
  }

  burst(band, duration, amp, q = 0.85, delay = 0, options = {}) {
    this.voice('noise', duration, amp, delay, { band, q, ...options });
  }

  whale(distance, bearing = 0, large = false) {
    const gain = 1 / (1 + (distance ?? 0) / 320);
    const pan = Math.cos(bearing) * 0.68;
    const output = this.hydrophone;
    this.tone(large ? 64 : 88, 29, large ? 1.75 : 0.65, 0.39 * gain, 'sine', 0, { fm: [35, 8, 75], pan, output });
    for (let i = 0; i < (large ? 4 : 2); i++) {
      this.tone(440 - i * 36, 85, 0.11, 0.19 * gain, 'triangle', i * 0.133, { fm: [95, 24, 120], pan, output });
    }
  }

  handleEvents(events) {
    if (!this.ctx || this.muted) return;
    for (const event of events) {
      switch (event.type) {
        case 'CARGO_JETTISONED':
          this.burst(810, 0.24, 0.22, 0.8, 0, { endBand: 190 });
          this.tone(92, 37, 0.21, 0.32, 'triangle', 0.035);
          this.tone(718, 392, 0.55, 0.13, 'sine', 0.15, { fm: [181, 76, 113], output: this.hydrophone });
          break;
        case 'SEISMIC_TREMOR':
          this.tone(49, 28, 4.4, 0.32, 'sine', 0, { attack: 0.85, fm: [7, 3, 9] });
          this.burst(240, 3.9, 0.29, 0.6, 0.18, { attack: 1.1, endBand: 71 });
          this.burst(860, 2.1, 0.1, 1.3, 0.78, { attack: 0.27, endBand: 225, pan: -0.35 });
          break;
        case 'SIPHONOPHORE_STING':
          this.burst(3600, 0.095, 0.17 * event.intensity, 2.1, 0, { attack: 0.003 });
          this.tone(2310, 1490, 0.34, 0.11 * event.intensity, 'sine', 0.025, { fm: [196, 63, 450] });
          break;
        case 'LANDMARK_DISCOVERED':
          this.burst(1510, 0.055, 0.12, 2.4, 0, { attack: 0.003 });
          this.tone(732, 726, 0.26, 0.13, 'triangle', 0.035, { output: this.hydrophone });
          this.tone(1098, 1089, 0.68, 0.1, 'sine', 0.22, { output: this.hydrophone });
          break;
        case 'SONAR_PING':
          this.tone(1360, 1140, 0.68, 0.29, 'sine', 0, { band: 1270, q: 12, output: this.hydrophone });
          this.tone(2580, 2220, 0.27, 0.07, 'triangle');
          break;
        case 'SONAR_ECHO_RETURN': {
          const now = this.ctx.currentTime;
          if (event.kind === 'salvage') {
            if (now < this.echoAt) break;
            this.echoAt = now + 0.075;
          }
          const pitch = event.isHostile ? 455 : echoPitch[event.kind] ?? 970;
          const distance = event.distance ?? 0, gain = 0.155 / (1 + distance / 190);
          const delay = 0.035 + distance * 0.00014;
          const pan = Math.cos(event.bearing ?? 0) * 0.72;
          const options = { pan, output: this.hydrophone };
          this.tone(pitch, pitch * 0.91, 0.52, gain, 'sine', delay, { ...options, band: pitch * 0.97, q: 4 });
          if (event.kind === 'choir_heart') this.tone(pitch * 1.5, pitch * 1.49, 0.93, gain * 0.48, 'sine', delay + 0.055, options);
          break;
        }
        case 'HULL_CREAK':
          this.burst(290, 0.83, Math.min(0.5, event.stressRatio * 0.27), 8);
          this.tone(88, 39, 0.76, 0.17, 'triangle', 0.045, { fm: [17, 5, 27] });
          break;
        case 'HULL_IMPACT':
          this.tone(67, 22, 0.48, 0.52 * event.intensity);
          this.burst(590, 0.26, 0.59 * event.intensity, 3.6);
          break;
        case 'BREACH_OPENED':
          this.burst(540, 0.2, 0.65, 2);
          this.burst(2450, 0.85, 0.38, 0.65, 0.06);
          break;
        case 'BREACH_SEALED':
          this.burst(1740, 0.29, 0.28, 1.9);
          this.tone(235, 128, 0.18, 0.22, 'triangle', 0.14);
          break;
        case 'HARVEST_COMPLETE':
          [520, 780, 1040, 1560].forEach((f, i) => this.tone(f, f * 0.996, 0.43, 0.16, 'sine', i * 0.067));
          break;
        case 'DECOY_LAUNCHED':
          this.tone(103, 28, 0.34, 0.54);
          this.burst(320, 0.31, 0.49);
          this.tone(1210, 1840, 0.16, 0.14, 'sine', 0.15);
          break;
        case 'THERMAL_TRIP':
          this.playUiClick();
          this.tone(720, 36, 0.98, 0.31, 'sawtooth', 0.045, { band: 370, q: 1.6 });
          break;
        case 'CREATURE_ALERT':
          this.whale(event.distance, 0, event.creatureType === 'LEVIATHAN');
          break;
        case 'LEVIATHAN_ROAR':
          this.whale(event.distance, event.bearing, true);
          break;
        case 'EEL_ZAP':
          for (let i = 0; i < 5; i++) this.burst(1200 + i * 497, 0.08, 0.64 * event.intensity, 2.4, i * 0.032);
          break;
        case 'SWITCH_CLICK':
          this.burst(1520, 0.044, 0.24, 1.4, 0, { attack: 0.003 });
          this.tone(204, 78, 0.14, 0.24, 'triangle', 0.017);
          this.tone(688, 652, 0.11, 0.07, 'sine', 0.025);
          break;
        case 'EMP_BLAST':
          this.tone(370, 2380, 0.17, 0.17, 'triangle', 0, { attack: 0.14 });
          this.burst(3300, 0.095, 0.64, 0.8, 0.15, { attack: 0.002, endBand: 620 });
          this.tone(104, 26, 0.86, 0.64, 'sine', 0.158);
          this.burst(160, 0.82, 0.41, 1.1, 0.17, { endBand: 70 });
          break;
        case 'BALLAST_BLOW':
          this.tone(123, 47, 0.27, 0.39, 'triangle');
          this.burst(1850, 1.55, 0.65, 0.65, 0.035, { attack: 0.07, endBand: 310 });
          this.burst(430, 1.2, 0.47, 1.1, 0.13, { attack: 0.16, endBand: 170 });
          this.bubbleCascade(0.14, 1.15, 18);
          break;
        case 'BEACON_DROPPED':
          this.burst(630, 0.09, 0.4, 1.5, 0, { attack: 0.004 });
          this.tone(364, 201, 0.24, 0.23, 'triangle', 0.008);
          this.tone(784, 777, 0.7, 0.18, 'sine', 0.26);
          this.tone(1176, 1162, 0.43, 0.06, 'sine', 0.27);
          break;
        case 'VAULT_BREACHED':
          this.tone(490, 156, 0.2, 0.26, 'triangle', 0, { fm: [73, 22, 125] });
          this.burst(2480, 0.11, 0.48, 1.6, 0.06, { attack: 0.003 });
          this.tone(82, 24, 0.94, 0.57, 'sine', 0.09);
          this.burst(960, 1.24, 0.55, 0.76, 0.11, { endBand: 260 });
          this.bubbleCascade(0.2, 0.94, 12);
          break;
        case 'REEL_LOCK':
          this.tone(185, 62, 0.12, 0.16, 'triangle');
          this.burst(570, 0.1, 0.36, 2.4, 0.08, { attack: 0.003 });
          this.tone(119, 57, 0.18, 0.29, 'triangle', 0.084);
          this.burst(1620, 0.06, 0.18, 2, 0.15, { attack: 0.003 });
          break;
        case 'SUB_DESTROYED':
          this.tone(105, 19, 1.47, 0.77, 'triangle');
          this.burst(105, 1.34, 0.79, 1.5, 0.033);
          this.burst(610, 0.49, 0.57, 2.8);
          break;
        case 'FLEET_PING': {
          const urgent = event.kind === 'danger';
          const base = urgent ? 960 : event.kind === 'return' ? 740 : 820;
          this.tone(base, base * (urgent ? 0.88 : 1.01), 0.14, 0.16, 'sine', 0, { output: this.hydrophone });
          this.tone(base * (urgent ? 0.75 : 1.25), base * (urgent ? 0.72 : 1.24), 0.24, 0.14, 'triangle', 0.12, { output: this.hydrophone });
          break;
        }
        case 'ALLY_DOWNED':
          this.tone(118, 42, 0.75, 0.34, 'triangle', 0, { output: this.hydrophone });
          this.tone(660, 640, 0.16, 0.18, 'sine', 0.14, { output: this.hydrophone });
          this.tone(495, 480, 0.28, 0.18, 'sine', 0.34, { output: this.hydrophone });
          break;
        case 'ALLY_RESCUED':
          [440, 554.37, 659.25, 880].forEach((f, i) => this.tone(f, f * 1.005, 0.42, 0.15, 'sine', i * 0.065));
          this.burst(1480, 0.32, 0.24, 1.6, 0.12);
          break;
        case 'ALLY_EXTRACTED':
          this.tone(587.33, 585, 0.22, 0.14, 'sine', 0);
          this.tone(880, 876, 0.36, 0.15, 'sine', 0.11);
          break;
      }
    }
  }

  playUiClick() {
    this.burst(1950, 0.071, 0.29, 3);
    this.tone(385, 188, 0.085, 0.1, 'triangle', 0.016);
  }

  bubbleCascade(delay, duration, count) {
    for (let i = 0; i < count; i++) {
      const p = (i + Math.random() * 0.5) / count;
      const hz = 125 + p * 170 + Math.random() * 95;
      this.tone(hz, hz * 1.5, 0.085 + p * 0.055, 0.11 * (1 - p * 0.6), 'sine', delay + p * duration,
        { pan: (Math.random() - 0.5) * 0.85, attack: 0.005 });
    }
  }

  playDiveSubmerge() {
    if (!this.ctx || this.muted) return;
    this.burst(730, 0.12, 0.47, 1.6, 0, { attack: 0.003 });
    this.tone(137, 51, 0.57, 0.46, 'triangle', 0.008);
    this.tone(415, 397, 0.43, 0.12, 'sine', 0.016);
    this.burst(1650, 1.05, 0.54, 0.7, 0.09, { attack: 0.21, endBand: 150 });
    this.burst(340, 0.88, 0.41, 1.1, 0.2, { attack: 0.17, endBand: 82 });
    this.bubbleCascade(0.16, 0.77, 10);
  }

  playDockHiss() {
    this.burst(1500, 0.58, 0.37);
    this.tone(111, 48, 0.29, 0.3, 'triangle', 0.18);
  }

  playUpgradeInstall() {
    this.playUiClick();
    this.burst(380, 0.19, 0.3, 2, 0.092);
    this.tone(580, 500, 0.4, 0.17, 'triangle', 0.2);
  }
}
