import { AbyssSimulation } from './engine/simulation.js';
import { BOUNTY_DEFS, CHOIR_HEART_DEF, RELIC_DEFS, clamp } from './engine/constants.js';
import { AbyssApi } from './api.js';
import { AbyssAudioEngine } from './audio.js';
import { AbyssRenderer } from './renderer.js';
import { CockpitController } from './cockpit.js';
import { DrydockController, drawTelemetry, durationText, outcomes } from './drydock.js';
import { CoopClient } from './coop-client.js';
import { CoopLobbyController } from './coop-ui.js';

const get = selector => document.querySelector(selector);
const app = get('#app');
const playScreen = get('#play-screen');
const titleScreen = get('#title-screen');
const drydockScreen = get('#drydock-screen');
const coopScreen = get('#coop-screen');
const pauseOverlay = get('#pause-overlay');
const summaryOverlay = get('#summary-overlay');
const titleNotice = get('#title-notice');
const manifestNotice = get('#manifest-notice');
const manifestChart = get('#manifest-chart');
const manifestBounties = get('#manifest-bounties');
const manifestFleet = get('#manifest-fleet');
const manifestLobbyBtn = get('#manifest-lobby-btn');
const manifestAgainBtn = summaryOverlay.querySelector('[data-action="again"]');
const canvas = get('#ocean');
const api = new AbyssApi();
const audio = new AbyssAudioEngine();
const renderer = new AbyssRenderer(canvas);
const cockpit = new CockpitController(get('#cockpit'), command);
const drydock = new DrydockController(drydockScreen, api, audio);
const coop = new CoopClient();
const coopLobby = new CoopLobbyController(coopScreen, coop, api, audio);
const keys = new Set();
const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
const bindings = {
  Space: 'ping', KeyF: 'decoy', KeyQ: 'silent', KeyL: 'light', KeyE: 'pump', KeyR: 'dock',
  KeyX: 'emp', KeyB: 'ballast', KeyG: 'beacon', KeyJ: 'jettison', KeyT: 'fleetPing', Tab: 'chart',
  Digit1: 'balanced', Digit2: 'full', Digit3: 'stealth',
};
const presets = {
  balanced: { thrust: 60, light: 50, sonar: 50, pump: 15 },
  full: { thrust: 100, light: 76, sonar: 55, pump: 15 },
  stealth: { thrust: 25, light: 0, sonar: 32, pump: 12 },
};
const losses = { HULL_BREACHED: '船体失压 · HULL FAILURE', CRUSHED_BY_PRESSURE: '耐压壳压溃 · PRESSURE COLLAPSE',
  OXYGEN_DEPLETED: '氧气耗尽 · O₂ DEPLETED', PREDATOR_ATTACK: '生物撞击 · PREDATOR STRIKE' };

let state = 'TITLE';
let sim = null;
let coopActive = false;
let coopTrimTarget = 0;
let snapshot = null;
let manifest = null;
let lastTime = performance.now();
let aim = Math.PI / 2;
let pointer = null;
let cutterPointer = null;
let paused = false;
let busy = false;
let manifestSave = null;
let saveFailed = false;
let diveTransition = 0;

const personalEvents = new Set([
  'HARVEST_COMPLETE', 'CARGO_JETTISONED', 'BREACH_OPENED', 'BREACH_SEALED',
  'HULL_IMPACT', 'HULL_CREAK', 'THERMAL_TRIP', 'EEL_ZAP', 'LANDMARK_DISCOVERED',
  'REEL_LOCK', 'SWITCH_CLICK', 'SIPHONOPHORE_STING', 'SUB_DESTROYED',
]);

const piloting = () => state === 'PLAYING' && !paused && (coopActive ? !!coop.currSnapshot : sim?.status === 'ACTIVE');

function setState(next) {
  if (state === 'COOP' && next !== 'COOP') coopLobby.leave();
  state = next;
  app.dataset.state = next;
  titleScreen.hidden = next !== 'TITLE';
  drydockScreen.hidden = next !== 'DRYDOCK';
  coopScreen.hidden = next !== 'COOP';
  playScreen.hidden = !['PLAYING', 'SUMMARY_OVERLAY'].includes(next);
  summaryOverlay.hidden = next !== 'SUMMARY_OVERLAY';
  paused = false;
  pauseOverlay.hidden = true;
  get('#cockpit').inert = next === 'SUMMARY_OVERLAY';
  get('.cockpit-header').inert = next === 'SUMMARY_OVERLAY';
  clearControls();
  audio.setActive(next === 'PLAYING');
  if (next !== 'PLAYING') {
    diveTransition = 0;
    renderer.setDiveTransition(0);
  }
}

function clearControls() {
  keys.clear();
  if (cutterPointer !== null && canvas.hasPointerCapture(cutterPointer)) canvas.releasePointerCapture(cutterPointer);
  cutterPointer = null;
  pointer = null;
  renderer.pointer = null;
  sim?.setInput({ moveX: 0, moveY: 0, firingCutter: false });
  if (coopActive) coop.sendInput({ moveX: 0, moveY: 0, aimAngle: aim, firingCutter: false }, performance.now() + 999);
}

function currentNotice() {
  if (state === 'SUMMARY_OVERLAY') return manifestNotice;
  if (state === 'DRYDOCK') return drydock.notice;
  return titleNotice;
}

async function launch(mode, profileOverride = null) {
  if (busy || (state === 'DRYDOCK' && drydock.busy)) return;
  busy = true;
  const notice = currentNotice();
  notice.textContent = '准备下潜 · PREPARING';
  try {
    const [{ profile }, daily] = await Promise.all([
      profileOverride ? { profile: profileOverride } : api.getProfile(),
      mode === 'daily' ? api.getDaily() : null,
    ]);
    if (profile.hull <= 0) {
      if (state !== 'DRYDOCK') await openDrydock(profile);
      drydock.notice.textContent = '请先修复船体 · HULL SERVICE REQUIRED';
      return;
    }
    coopActive = false;
    const seed = daily?.seed ?? crypto.getRandomValues(new Uint32Array(1))[0];
    sim = new AbyssSimulation({ seed, mode, upgrades: profile.upgrades, hull: profile.hull, hullScars: profile.hullScars, decoys: profile.decoys });
    snapshot = sim.getStateSnapshot();
    aim = snapshot.sub.aimAngle;
    renderer.glitchUntil = 0;
    cockpit.reset(sim.world);
    diveTransition = 1;
    renderer.setDiveTransition(1);
    const seaLabel = snapshot.seaState?.zhName ? ' · ' + snapshot.seaState.zhName : '';
    get('#dive-mode').textContent = (mode === 'daily' ? '每日海沟 · ' + daily.dateKey : '自由航次 · STANDARD DIVE') + seaLabel;
    setState('PLAYING');
    void canvas.getBoundingClientRect();
    const resized = renderer.resize();
    cockpit.update(snapshot, sim.canDock(), 0);
    renderer.render(sim, snapshot);
    if (!resized) {
      const launchedSim = sim;
      requestAnimationFrame(() => {
        if (state !== 'PLAYING' || sim !== launchedSim) return;
        renderer.resize();
        renderer.render(sim, snapshot);
      });
    }
    audio.playDiveSubmerge();
    notice.textContent = '';
    lastTime = performance.now();
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    busy = false;
  }
}

async function openDrydock(profile) {
  setState('DRYDOCK');
  audio.playDockHiss();
  await drydock.enter(profile);
}

async function openCoopLobby(profile = null) {
  setState('COOP');
  audio.playUiClick();
  await coopLobby.enter(profile);
}

coop.addEventListener('divestarted', ({ detail }) => {
  coopActive = true;
  coopTrimTarget = 0;
  sim = null;
  snapshot = detail.snapshot;
  aim = snapshot.sub.aimAngle;
  renderer.glitchUntil = 0;
  cockpit.reset(coop.world);
  diveTransition = 1;
  renderer.setDiveTransition(1);
  const code = coop.room?.code ? ' · 房号 ' + coop.room.code : '';
  const seaLabel = snapshot.seaState?.zhName ? ' · ' + snapshot.seaState.zhName : '';
  get('#dive-mode').textContent = '联机编队' + code + seaLabel;
  setState('PLAYING');
  void canvas.getBoundingClientRect();
  const resized = renderer.resize();
  cockpit.update(snapshot, coop.canDock(), 0);
  renderer.render(coop, snapshot);
  if (!resized) {
    requestAnimationFrame(() => {
      if (state !== 'PLAYING' || !coopActive) return;
      renderer.resize();
      renderer.render(coop, snapshot);
    });
  }
  audio.playDiveSubmerge();
  lastTime = performance.now();
});

coop.addEventListener('divefinished', ({ detail }) => {
  if (state === 'PLAYING' && coopActive) {
    audio.playDockHiss();
    endDive(detail.summary);
  }
});

coop.addEventListener('disconnected', () => {
  if (state === 'PLAYING' && coopActive) {
    coopActive = false;
    setState('COOP');
    coopLobby.setNotice('联机连接中断，已返回编队大厅 · CONNECTION LOST');
  }
});

function syncMute() {
  const muted = audio.isMuted();
  for (const button of document.querySelectorAll('[data-action="mute"]')) {
    button.setAttribute('aria-pressed', String(muted));
    button.querySelector('span').textContent = muted ? '静音 MUTED' : '音频 AUDIO';
  }
}

function toggleMute() {
  audio.setMuted(!audio.isMuted());
  audio.playUiClick();
  syncMute();
}

function togglePause() {
  if (state !== 'PLAYING') return;
  paused = !paused;
  audio.playUiClick();
  audio.setActive(!paused);
  clearControls();
  pauseOverlay.hidden = !paused;
  get('#cockpit').inert = paused;
  get('.cockpit-header').inert = paused;
  if (paused) pauseOverlay.querySelector('[data-action="pause"]').focus();
  else document.activeElement?.blur();
  lastTime = performance.now();
}

function pointerWorldPoint() {
  if (!snapshot) return { x: 1200, y: 120 };
  if (!renderer.pointer || !renderer.zoom) return { x: snapshot.sub.x, y: snapshot.sub.y };
  return {
    x: snapshot.camera.x + (renderer.pointer.x - renderer.width / 2) / renderer.zoom,
    y: snapshot.camera.y + (renderer.pointer.y - renderer.height / 2) / renderer.zoom,
  };
}

function command(name, channel, value) {
  if (name === 'spectate' && coopActive) {
    coop.setSpectate(channel);
    audio.playUiClick();
    return;
  }
  if (!piloting()) return;
  if (coopActive) {
    if (name === 'chart') { cockpit.toggleChart(); return; }
    if (name === 'fleetPing') {
      const pt = pointerWorldPoint();
      coop.sendCommand('fleetPing', { kind: typeof channel === 'string' ? channel : 'gather', x: pt.x, y: pt.y });
      return;
    }
    if (name === 'decoy') { coop.sendCommand('decoy', { angle: aim }); return; }
    if (name === 'jettison') { coop.sendCommand('jettison', { index: Number.isInteger(channel) ? channel : -1 }); return; }
    if (name === 'waypoint') { coop.sendCommand('waypoint', { x: channel, y: value }); return; }
    if (name === 'clearWaypoint') { coop.sendCommand('clearWaypoint'); return; }
    if (name === 'power') {
      coop.sendCommand('power', { channel, value });
      cockpit.setPreset(null);
      return;
    }
    if (Object.hasOwn(presets, name)) {
      for (const [ch, val] of Object.entries(presets[name])) coop.sendCommand('power', { channel: ch, value: val });
      cockpit.setPreset(name);
      audio.playUiClick();
      return;
    }
    if (['dock', 'ping', 'emp', 'ballast', 'beacon', 'silent', 'light', 'pump'].includes(name)) {
      coop.sendCommand(name);
    }
    return;
  }
  if (name === 'dock') {
    const summary = sim.extractAndFinish();
    if (summary) {
      audio.playDockHiss();
      endDive(summary);
    }
  } else if (name === 'ping') sim.triggerPing();
  else if (name === 'decoy') sim.launchDecoy(aim);
  else if (name === 'emp') sim.triggerEmp();
  else if (name === 'ballast') sim.triggerBallastBlow();
  else if (name === 'beacon') sim.dropBeacon();
  else if (name === 'jettison') sim.jettisonCargo(Number.isInteger(channel) ? channel : -1);
  else if (name === 'waypoint') sim.setNavWaypoint(channel, value);
  else if (name === 'clearWaypoint') sim.clearNavWaypoint();
  else if (name === 'chart') cockpit.toggleChart();
  else if (name === 'silent') sim.toggleSilentRunning();
  else if (name === 'light') sim.toggleFloodlight();
  else if (name === 'pump') sim.toggleBilgePump();
  else if (name === 'power') {
    sim.setPowerAllocation(channel, value);
    cockpit.setPreset(null);
  } else if (Object.hasOwn(presets, name)) {
    sim.setInput({ powerAlloc: presets[name] });
    cockpit.setPreset(name);
    audio.playUiClick();
  }
}

function fillManifest(summary) {
  const [title, stamp] = outcomes[summary.outcome];
  get('#manifest-title').textContent = title;
  get('#manifest-outcome').textContent = stamp;
  get('#manifest-outcome').dataset.outcome = summary.outcome;
  const metric = (label, value, unit) =>
    '<div><small>' + label + '</small><strong class="mono">' + value + '</strong><span>' + unit + '</span></div>';
  get('#manifest-metrics').innerHTML =
    metric('最深 DEPTH', Math.round(summary.maxDepth), 'm') +
    metric('航时 TIME', durationText(summary.durationSec), '') +
    metric('货物 CARGO', summary.outcome === 'EXTRACTED' ? summary.cargoCount : 0, '') +
    metric('打捞收益 HAUL', '+' + summary.creditsEarned, 'CR');
  const relics = RELIC_DEFS.filter(relic => summary.relicsFound.includes(relic.id));
  if (summary.choirHeartExtracted) relics.push(CHOIR_HEART_DEF);
  get('#manifest-relics').textContent = summary.outcome === 'DESTROYED'
    ? losses[summary.causeOfLoss] ?? '船体失事 · VESSEL LOST'
    : '遗物 RELICS  /  ' + (relics.length ? relics.map(relic => relic.zhName).join(' · ') : '—');
  const fleet = Array.isArray(summary.fleetSummaries) ? summary.fleetSummaries : [];
  manifestFleet.hidden = !fleet.length;
  manifestLobbyBtn.hidden = !coopActive;
  manifestAgainBtn.hidden = coopActive;
  if (fleet.length) {
    const bonus = summary.coopBonusCredits > 0 ? '<div class="fleet-bonus">编队协同分红 CO-OP BONUS <b>+' + summary.coopBonusCredits + ' CR</b></div>' : '';
    manifestFleet.innerHTML = bonus + '<div class="fleet-summary-rows">' + fleet.map(f =>
      '<div class="fleet-summary-row"><span class="berth-dot" style="--dot:' + f.color + '"></span><strong>' + f.callsign + ' · ' + f.name + '</strong>' +
      '<span class="mono">' + Math.round(f.maxDepth || 0) + 'm</span><span class="mono">+' + (f.cargoValue || 0) + ' CR</span>' +
      '<small>' + (outcomes[f.outcome]?.[0] ?? f.outcome) + '</small></div>'
    ).join('') + '</div>';
  }
}

function fillManifestBounties(completed, credits) {
  const awards = BOUNTY_DEFS.filter(({ id }) => completed.includes(id));
  manifestBounties.hidden = !awards.length;
  manifestBounties.replaceChildren();
  if (!awards.length) return;
  const heading = document.createElement('strong');
  heading.textContent = '赏金到账 · BOUNTIES  +' + credits.toLocaleString() + ' CR';
  const names = document.createElement('span');
  names.textContent = awards.map(({ zhName }) => zhName).join(' · ');
  manifestBounties.append(heading, names);
  if (completed.includes('abyssal_choir')) {
    const seal = document.createElement('span');
    seal.className = 'master-seal';
    seal.textContent = '深渊主宰 · ABYSSAL MASTER';
    manifestBounties.append(seal);
  }
}

function recordFinalSample(summary) {
  const sub = coopActive ? snapshot?.sub : sim?.sub;
  if (!sub) return;
  const final = { t: summary.durationSec, depth: sub.depthMeters, hull: sub.hull, noiseDb: sub.noiseDb };
  if (summary.telemetrySamples.at(-1)?.t === final.t) summary.telemetrySamples[summary.telemetrySamples.length - 1] = final;
  else summary.telemetrySamples.push(final);
}

function saveManifest() {
  saveFailed = false;
  manifestNotice.textContent = '写入黑匣子 · LOGGING';
  manifestSave = api.completeDive(manifest).then(({ profile, newlyCompletedBounties = [], bountyCredits = 0 }) => {
    fillManifestBounties(newlyCompletedBounties, bountyCredits);
    manifestNotice.textContent = '黑匣子已写入 · LOGGED';
    return profile;
  }, error => {
    saveFailed = true;
    manifestNotice.textContent = error.message;
    return null;
  });
  return manifestSave;
}

function endDive(summary) {
  if (state !== 'PLAYING') return;
  recordFinalSample(summary);
  manifest = summary;
  fillManifestBounties([], 0);
  saveManifest();
  setState('SUMMARY_OVERLAY');
  fillManifest(manifest);
  drawTelemetry(manifestChart, manifest.telemetrySamples, coopActive ? snapshot?.stats?.maxHull : sim?.stats?.maxHull);
  (coopActive ? manifestLobbyBtn : summaryOverlay.querySelector('[data-action="drydock"]')).focus();
}

async function leaveManifest(action) {
  if (busy) return;
  busy = true;
  const profile = await manifestSave;
  if (action === 'coop-lobby') {
    coopActive = false;
    if (coop.room?.status === 'SUMMARY') coop.returnLobby();
    await openCoopLobby(profile);
    busy = false;
  } else if (action === 'drydock') {
    if (coopActive) { coopActive = false; coop.leaveRoom(); }
    const message = saveFailed ? manifestNotice.textContent : '';
    await openDrydock(profile);
    if (message) drydock.notice.textContent = message;
    busy = false;
  } else {
    busy = false;
    await launch(manifest.mode, profile);
  }
}

function abortDive() {
  if (coopActive) {
    coopActive = false;
    coop.leaveRoom();
    openCoopLobby();
    return;
  }
  const summary = sim.getDiveSummary();
  summary.outcome = 'ABORTED';
  endDive(summary);
}

new ResizeObserver(() => {
  if (state === 'SUMMARY_OVERLAY' && manifest) {
    drawTelemetry(manifestChart, manifest.telemetrySamples, coopActive ? snapshot?.stats?.maxHull : sim?.stats?.maxHull);
  }
}).observe(manifestChart.parentElement);

app.addEventListener('click', async event => {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  if (action === 'mute') { toggleMute(); return; }
  if (action === 'pause') { togglePause(); return; }
  if (busy) return;
  if (state === 'SUMMARY_OVERLAY' && (action === 'drydock' || action === 'again' || action === 'coop-lobby')) {
    await leaveManifest(action);
  } else if (action === 'coop') {
    busy = true;
    await openCoopLobby();
    busy = false;
  } else if (action === 'dive' || action === 'daily') {
    audio.playUiClick();
    await launch(action === 'daily' ? 'daily' : 'standard');
  } else if (action === 'drydock') {
    if (coop.room) coop.leaveRoom();
    busy = true;
    await openDrydock();
    busy = false;
  } else if (action === 'abort' && paused) {
    audio.playUiClick();
    abortDive();
  } else if (action === 'title') {
    audio.playUiClick();
    if (coopActive) {
      coopActive = false;
      coop.leaveRoom();
      setState('TITLE');
      titleScreen.querySelector('[data-action="dive"]').focus();
      return;
    }
    if (coop.room) coop.leaveRoom();
    let message = '';
    const canLeaveWithoutLogging = paused && sim?.canDock() && sim.sub.cargo.length === 0
      && sim.maxDepth < 25 && sim.sub.decoysUsed === 0;
    if (paused && sim && !canLeaveWithoutLogging) {
      abortDive();
      busy = true;
      await manifestSave;
      busy = false;
      if (saveFailed) message = manifestNotice.textContent;
    }
    setState('TITLE');
    titleNotice.textContent = message;
    titleScreen.querySelector('[data-action="dive"]').focus();
  }
});

const unlock = () => { audio.unlock(); };
document.addEventListener('pointerdown', unlock, { capture: true });
document.addEventListener('keydown', unlock, { capture: true });

document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'KeyM' && !event.repeat) { toggleMute(); return; }
  if (event.code === 'Escape' && state === 'PLAYING') {
    event.preventDefault();
    if (!event.repeat) togglePause();
    return;
  }
  if (!piloting() || event.target.matches('input, textarea')) return;
  if (event.code === 'KeyC' || event.code === 'KeyV') {
    event.preventDefault();
    const neutral = event.shiftKey && event.code === 'KeyC';
    if (coopActive) {
      coopTrimTarget = neutral ? 0 : clamp(coopTrimTarget + (event.code === 'KeyC' ? 0.2 : -0.2), -1, 1);
      coop.sendCommand('trim', { value: coopTrimTarget });
    } else {
      sim.setBuoyancyTrim(neutral ? 0 : sim.trimTarget + (event.code === 'KeyC' ? 0.2 : -0.2));
    }
  } else if (movement.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  } else if (Object.hasOwn(bindings, event.code)) {
    event.preventDefault();
    if (!event.repeat) command(bindings[event.code]);
  }
});
document.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearControls);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && piloting()) togglePause();
});

function aimFromPointer() {
  if (!renderer.width || !renderer.height) return;
  const rect = canvas.getBoundingClientRect();
  const x = pointer.x - rect.left - rect.width / 2;
  const y = pointer.y - rect.top - rect.height / 2;
  const angle = cockpit.tiltDegrees * Math.PI / 180;
  const localX = renderer.width / 2 + x * Math.cos(angle) + y * Math.sin(angle);
  const localY = renderer.height / 2 - x * Math.sin(angle) + y * Math.cos(angle);
  const point = renderer.project(snapshot.sub.x, snapshot.sub.y, snapshot.camera);
  aim = Math.atan2(localY - point.y, localX - point.x);
  renderer.pointer = { x: localX, y: localY };
}

function updatePointer(event) {
  pointer = { x: event.clientX, y: event.clientY };
  aimFromPointer();
}

canvas.addEventListener('pointermove', event => { if (piloting()) updatePointer(event); });
canvas.addEventListener('pointerdown', event => {
  if (!piloting()) return;
  updatePointer(event);
  if (event.button === 0 && cutterPointer === null) {
    canvas.setPointerCapture(event.pointerId);
    cutterPointer = event.pointerId;
  }
  if (event.button === 2) command('decoy');
  event.preventDefault();
});
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('pointerleave', () => { renderer.pointer = null; pointer = null; });
function releaseCutter(event) {
  if (event.pointerId === cutterPointer) cutterPointer = null;
}
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, releaseCutter);

const axis = (positive, alternatePositive, negative, alternateNegative) =>
  Number(keys.has(positive) || keys.has(alternatePositive)) - Number(keys.has(negative) || keys.has(alternateNegative));

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.max(0, (now - lastTime) / 1000);
  const dt = Math.min(0.075, elapsed);
  lastTime = now;
  if (state !== 'PLAYING') return;
  const transitioning = diveTransition > 0;
  diveTransition = Math.max(0, diveTransition - elapsed);
  renderer.setDiveTransition(diveTransition);
  if (coopActive) {
    if (!paused) {
      if (pointer) aimFromPointer();
      const myStatus = snapshot?.myPeer?.status;
      if (!myStatus || myStatus === 'ACTIVE') {
        coop.sendInput({
          moveX: axis('KeyD', 'ArrowRight', 'KeyA', 'ArrowLeft'),
          moveY: axis('KeyS', 'ArrowDown', 'KeyW', 'ArrowUp'),
          aimAngle: aim,
          firingCutter: cutterPointer !== null,
        }, now);
      }
    }
    const nextSnap = coop.getInterpolatedSnapshot(now);
    if (!nextSnap) return;
    snapshot = nextSnap;
    const rawEvents = coop.drainEvents();
    const filtered = rawEvents.filter(e => !personalEvents.has(e.type) || !e.pilotId || e.pilotId === coop.clientId);
    audio.handleEvents(filtered);
    audio.update(snapshot, dt);
    renderer.handleEvents(filtered, snapshot.time);
    cockpit.handleEvents(filtered, snapshot.time);
    renderer.render(coop, snapshot);
    cockpit.update(snapshot, coop.canDock(), dt);
    return;
  }
  if (paused) {
    if (transitioning) renderer.render(sim, snapshot);
    return;
  }
  if (pointer) aimFromPointer();
  sim.setInput({ moveX: axis('KeyD', 'ArrowRight', 'KeyA', 'ArrowLeft'), moveY: axis('KeyS', 'ArrowDown', 'KeyW', 'ArrowUp'),
    aimAngle: aim, firingCutter: cutterPointer !== null });
  const events = sim.step(dt);
  snapshot = sim.getStateSnapshot();
  audio.handleEvents(events);
  audio.update(snapshot, dt);
  renderer.handleEvents(events, snapshot.time);
  cockpit.handleEvents(events, snapshot.time);
  renderer.render(sim, snapshot);
  cockpit.update(snapshot, sim.canDock(), dt);
  if (snapshot.status === 'DESTROYED') endDive(sim.getDiveSummary());
}

syncMute();
requestAnimationFrame(frame);
