import { clamp } from './engine/constants.js';

export class AbyssAudioEngine {
  constructor() {
    this.volume = 0.67;
    try { this.muted = localStorage.getItem('abyssal-echo.muted') === 'true'; }
    catch { this.muted = false; }
    this.heartClock = 0;
    this.echoAt = 0;
    this.active = false;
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
    this.drone = this.layer('triangle', 'lowpass', 85);
    this.drive = this.layer('noise', 'bandpass', 350, 0.85);
    this.rush = this.layer('noise', 'highpass', 1750);
    this.cutter = this.layer('sawtooth', 'lowpass', 940);
    this.arc = this.layer('noise', 'bandpass', 3100, 1.1);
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

  layer(wave, type, hz, q) {
    const source = this.source(wave);
    if (wave === 'noise') source.loop = true;
    const filter = this.filter(type, hz, q);
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(this.master);
    source.start();
    return { source, filter, gain };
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
    for (const layer of [this.drone, this.drive, this.rush, this.cutter, this.arc]) {
      layer.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    }
    this.heartClock = 0;
  }

  update(snapshot, dt) {
    if (!this.active || !this.ctx) return;
    const { sub, stats, bearings, time } = snapshot;
    const now = this.ctx.currentTime;
    const depth = clamp(sub.depthMeters / 1650, 0, 1);
    const stress = clamp(sub.crushRatio, 0, 1.5);
    const set = (parameter, value, tau = 0.085) => parameter.setTargetAtTime(value, now, tau);
    set(this.drone.source.frequency, 47 - depth * 19 + Math.sin(time * 1.4) * stress * 1.8);
    set(this.drone.filter.frequency, 100 - depth * 42 + stress * 20);
    set(this.drone.gain.gain, 0.04 + depth * 0.045 + stress * 0.023);
    set(this.drive.filter.frequency, 180 + sub.throttle * 930);
    set(this.drive.gain.gain, sub.throttle ** 1.25 * (sub.silentRunning ? 0.035 : 0.23) * sub.powerAlloc.thrust / 100);
    set(this.rush.gain.gain, sub.breaches.length * 0.045);
    const cutting = sub.cutterActive && sub.cutterSparks;
    set(this.cutter.source.frequency, 106 + 14 * Math.sin(time * 51), 0.025);
    set(this.cutter.gain.gain, cutting ? 0.085 : 0, 0.03);
    set(this.arc.gain.gain, cutting ? 0.13 * (0.25 + Math.random() * 0.75) : 0, 0.025);
    const threat = bearings.some(b => (b.kind === 'predator' || b.kind === 'leviathan_ping') && b.distance < 340);
    const critical = sub.hull / stats.maxHull < 0.35;
    this.heartClock -= dt;
    if (this.heartClock <= 0 && (critical || (sub.silentRunning && threat))) {
      this.tone(53, 35, 0.13, 0.19);
      this.tone(46, 31, 0.12, 0.12, 'sine', 0.16);
      this.heartClock = critical ? 0.69 : 1.04;
    }
  }

  voice(wave, duration, amp, delay, { from, to, band, q, fm, pan } = {}) {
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
      signal.connect(filter);
      signal = filter;
    }
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.00011, amp), at + Math.min(0.024, duration / 4));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    signal.connect(gain);
    if (pan !== undefined && this.ctx.createStereoPanner) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner).connect(this.master);
    } else gain.connect(this.master);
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

  burst(band, duration, amp, q = 0.85, delay = 0) {
    this.voice('noise', duration, amp, delay, { band, q });
  }

  whale(distance, bearing = 0, large = false) {
    const gain = 1 / (1 + (distance ?? 0) / 320);
    const pan = Math.cos(bearing) * 0.68;
    this.tone(large ? 64 : 88, 29, large ? 1.75 : 0.65, 0.39 * gain, 'sine', 0, { fm: [35, 8, 75], pan });
    for (let i = 0; i < (large ? 4 : 2); i++) {
      this.tone(440 - i * 36, 85, 0.11, 0.19 * gain, 'triangle', i * 0.133, { fm: [95, 24, 120], pan });
    }
  }

  handleEvents(events) {
    if (!this.ctx || this.muted) return;
    for (const event of events) {
      switch (event.type) {
        case 'SONAR_PING':
          this.tone(1360, 1140, 0.68, 0.29, 'sine', 0, { band: 1270, q: 12 });
          this.tone(2580, 2220, 0.27, 0.07, 'triangle');
          break;
        case 'SONAR_ECHO_RETURN': {
          const now = this.ctx.currentTime;
          if (now < this.echoAt && !event.isHostile) break;
          this.echoAt = now + 0.075;
          const pitch = event.isHostile ? 455 : event.kind === 'relic' ? 1470 : 970;
          this.tone(pitch, pitch * 0.86, 0.52, 0.135 / (1 + event.distance / 150),
            'sine', 0.035 + event.distance * 0.00014, { band: pitch * 0.95, q: 5 });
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
          this.playUiClick();
          break;
        case 'SUB_DESTROYED':
          this.tone(105, 19, 1.47, 0.77, 'triangle');
          this.burst(105, 1.34, 0.79, 1.5, 0.033);
          this.burst(610, 0.49, 0.57, 2.8);
          break;
      }
    }
  }

  playUiClick() {
    this.burst(1950, 0.071, 0.29, 3);
    this.tone(385, 188, 0.085, 0.1, 'triangle', 0.016);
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
