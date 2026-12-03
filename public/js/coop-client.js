import { clamp } from './engine/constants.js';
import { generateWorld } from './engine/world.js';

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

export class CoopClient extends EventTarget {
  constructor() {
    super();
    this.ws = null;
    this.status = 'disconnected';
    this.clientId = null;
    this.room = null;
    this.world = null;
    this.exploredCells = [];
    this.prevSnapshot = null;
    this.currSnapshot = null;
    this.snapAt = 0;
    this.pendingEvents = [];
    this.lastInputAt = 0;
    this.lastSentInput = null;
    this.spectateId = null;
  }

  get connected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  setStatus(next) {
    if (this.status === next) return;
    this.status = next;
    this.dispatchEvent(new CustomEvent('statuschange', { detail: { status: next } }));
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return this.connectPromise;
    }
    this.setStatus('connecting');
    this.connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.wsUrl());
      this.ws = ws;
      ws.addEventListener('open', () => {
        this.setStatus('connected');
      });
      ws.addEventListener('message', event => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        if (msg.type === 'welcome') {
          this.clientId = msg.clientId;
          if (!settled) { settled = true; resolve(msg.clientId); }
        }
        this.handleMessage(msg);
      });
      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          reject(new Error('无法连接联机编队服务 · WS CONNECTION FAILED'));
        }
      });
      ws.addEventListener('close', () => {
        const wasConnected = this.status === 'connected';
        this.ws = null;
        this.clientId = null;
        this.room = null;
        this.setStatus('disconnected');
        if (!settled) {
          settled = true;
          reject(new Error('联机连接已断开 · WS CLOSED'));
        }
        if (wasConnected) this.dispatchEvent(new CustomEvent('disconnected'));
      });
    });
    return this.connectPromise;
  }

  disconnect() {
    if (this.ws) {
      try { this.ws.close(1000); } catch {}
      this.ws = null;
    }
    this.room = null;
    this.world = null;
    this.prevSnapshot = null;
    this.currSnapshot = null;
    this.pendingEvents = [];
    this.spectateId = null;
    this.setStatus('disconnected');
  }

  send(type, fields = {}) {
    if (!this.connected) return false;
    this.ws.send(JSON.stringify({ type, ...fields }));
    return true;
  }

  async createRoom(payload) {
    await this.connect();
    this.send('create_room', payload);
  }

  async joinRoom(code, payload) {
    await this.connect();
    this.send('join_room', { code, ...payload });
  }

  leaveRoom() {
    this.send('leave_room');
    this.world = null;
    this.prevSnapshot = null;
    this.currSnapshot = null;
    this.spectateId = null;
  }

  setReady(ready) { this.send('set_ready', { ready: !!ready }); }
  updateRoom(payload) { this.send('update_room', payload); }
  syncLoadout(payload) { this.send('sync_loadout', payload); }
  startDive() { this.send('start_dive'); }
  returnLobby() { this.send('return_lobby'); }

  sendInput(input, now = performance.now()) {
    if (!this.connected || !this.currSnapshot) return;
    const prev = this.lastSentInput;
    const discreteChanged = !prev || prev.moveX !== input.moveX || prev.moveY !== input.moveY || prev.firingCutter !== input.firingCutter;
    const aimDelta = prev ? Math.abs(input.aimAngle - prev.aimAngle) : 1;
    if (!discreteChanged && (now - this.lastInputAt < 33 || (aimDelta < 0.008 && now - this.lastInputAt < 120))) return;
    this.lastInputAt = now;
    this.lastSentInput = { moveX: input.moveX, moveY: input.moveY, aimAngle: input.aimAngle, firingCutter: input.firingCutter };
    this.send('input', this.lastSentInput);
  }

  sendCommand(name, payload = {}) {
    return this.send('command', { name, ...payload });
  }

  setSpectate(pilotId) {
    this.spectateId = pilotId || null;
  }

  canDock() {
    return !!this.currSnapshot?.canDock;
  }

  drainEvents() {
    return this.pendingEvents.splice(0);
  }

  handleMessage(msg) {
    switch (msg.type) {
      case 'room_state':
        this.room = msg.room;
        if (msg.you) this.clientId = msg.you;
        this.dispatchEvent(new CustomEvent('roomstate', { detail: msg }));
        break;
      case 'dive_started': {
        this.world = generateWorld(msg.seed);
        this.exploredCells = Array.isArray(msg.snapshot?.chartState?.exploredCells)
          ? msg.snapshot.chartState.exploredCells.slice() : [];
        this.prevSnapshot = null;
        this.currSnapshot = this.hydrateSnapshot(msg.snapshot);
        this.snapAt = performance.now();
        this.pendingEvents = [];
        this.lastSentInput = null;
        this.spectateId = null;
        this.dispatchEvent(new CustomEvent('divestarted', { detail: { ...msg, snapshot: this.currSnapshot } }));
        break;
      }
      case 'state': {
        if (!this.world) return;
        const delta = msg.snapshot?.chartState?.exploredDelta;
        if (Array.isArray(delta) && delta.length) this.exploredCells.push(...delta);
        this.prevSnapshot = this.currSnapshot;
        this.currSnapshot = this.hydrateSnapshot(msg.snapshot);
        this.snapAt = performance.now();
        if (Array.isArray(msg.events) && msg.events.length) this.pendingEvents.push(...msg.events);
        break;
      }
      case 'dive_finished':
        if (msg.room) this.room = msg.room;
        this.dispatchEvent(new CustomEvent('divefinished', { detail: msg }));
        break;
      case 'error':
        this.dispatchEvent(new CustomEvent('cooperror', { detail: msg }));
        break;
    }
  }

  hydrateSnapshot(raw) {
    const snap = {
      ...raw,
      myPilotId: this.clientId,
      wrecks: this.world?.wrecks ?? [],
      flora: this.world?.flora ?? [],
      chartState: {
        ...raw.chartState,
        exploredCells: this.exploredCells,
      },
    };
    return snap;
  }

  getInterpolatedSnapshot(now = performance.now()) {
    const curr = this.currSnapshot;
    if (!curr) return null;
    const prev = this.prevSnapshot;
    const t = prev ? clamp((now - this.snapAt) / 50, 0, 1.2) : 1;
    const alpha = Math.min(1, t);

    const prevPeers = prev ? new Map((prev.peers ?? []).map(p => [p.id, p])) : null;
    const peers = (curr.peers ?? []).map(peer => {
      const old = prevPeers?.get(peer.id);
      if (!old) return peer;
      return {
        ...peer,
        x: lerp(old.x, peer.x, alpha),
        y: lerp(old.y, peer.y, alpha),
        aimAngle: lerpAngle(old.aimAngle, peer.aimAngle, alpha),
        tilt: lerp(old.tilt || 0, peer.tilt || 0, alpha),
      };
    });

    const myPeer = peers.find(p => p.id === this.clientId);
    const sub = prev?.sub ? {
      ...curr.sub,
      x: lerp(prev.sub.x, curr.sub.x, alpha),
      y: lerp(prev.sub.y, curr.sub.y, alpha),
      aimAngle: lerpAngle(prev.sub.aimAngle, curr.sub.aimAngle, alpha),
      tilt: lerp(prev.sub.tilt || 0, curr.sub.tilt || 0, alpha),
    } : curr.sub;

    let camera = prev?.camera ? {
      ...curr.camera,
      x: lerp(prev.camera.x, curr.camera.x, alpha),
      y: lerp(prev.camera.y, curr.camera.y, alpha),
    } : { ...curr.camera };

    // If extracted or downed, allow spectating an active teammate smoothly.
    if (myPeer && (myPeer.status === 'EXTRACTED' || myPeer.status === 'DESTROYED')) {
      const target = peers.find(p => p.id === this.spectateId && p.status === 'ACTIVE')
        ?? peers.find(p => p.id !== this.clientId && (p.status === 'ACTIVE' || p.status === 'DOWNED'));
      if (target) {
        this.spectateId = target.id;
        camera = { ...camera, x: target.x + Math.cos(target.aimAngle) * 35, y: target.y + Math.sin(target.aimAngle) * 28 };
      }
    } else {
      this.spectateId = null;
    }

    const prevCreatures = prev ? new Map((prev.creatures ?? []).map(c => [c.id, c])) : null;
    const creatures = (curr.creatures ?? []).map(c => {
      const old = prevCreatures?.get(c.id);
      if (!old) return c;
      const next = {
        ...c,
        x: lerp(old.x, c.x, alpha),
        y: lerp(old.y, c.y, alpha),
        heading: lerpAngle(old.heading || 0, c.heading || 0, alpha),
      };
      if (c.segments && old.segments && c.segments.length === old.segments.length) {
        next.segments = c.segments.map((seg, i) => ({
          ...seg,
          x: lerp(old.segments[i].x, seg.x, alpha),
          y: lerp(old.segments[i].y, seg.y, alpha),
        }));
      }
      return next;
    });

    return { ...curr, sub, camera, peers, creatures, myPeer };
  }

  async fetchOpenRooms() {
    const response = await fetch('/api/coop/rooms', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取在线编队列表');
    return response.json();
  }
}
