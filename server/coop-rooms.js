import { randomInt, randomUUID } from 'node:crypto';
import { DEFAULT_UPGRADES, clamp, getSeaStateForSeed } from '../public/js/engine/constants.js';
import { CoopAbyssSimulation, FLEET_LIVERIES } from '../public/js/engine/coop-simulation.js';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const validSeed = seed => Number.isFinite(seed) || (typeof seed === 'string' && seed.trim() && seed.length <= 256);

function applyLoadout(player, msg) {
  if (typeof msg.name === 'string') player.name = msg.name.trim().slice(0, 32) || player.callsign;
  for (const key of ['hull', 'hullScars', 'decoys']) {
    if (Number.isFinite(msg[key])) player[key] = Math.max(0, Math.trunc(msg[key]));
  }
  if (msg.upgrades && typeof msg.upgrades === 'object') {
    for (const key of Object.keys(DEFAULT_UPGRADES)) {
      if (Number.isFinite(msg.upgrades[key])) player.upgrades[key] = clamp(Math.trunc(msg.upgrades[key]), 1, 4);
    }
  }
}

function configure(room, msg) {
  if (msg.mode === 'standard' || msg.mode === 'daily') room.mode = msg.mode;
  if (validSeed(msg.seed)) room.seed = msg.seed;
  else if (msg.mode === 'daily') room.seed = 'daily-' + new Date().toISOString().slice(0, 10);
  room.seaState = getSeaStateForSeed(room.seed);
}

function roomState(room) {
  const { code, status, hostId, mode, seed, seaState } = room;
  return { code, status, hostId, mode, seed, seaState, players: [...room.players.values()].map(({ ws, ...player }) => player) };
}

function broadcastLobby(room) {
  const state = roomState(room);
  for (const p of room.players.values()) p.ws.sendJson({ type: 'room_state', room: state, you: p.id });
}

function stop(room) {
  clearInterval(room.tickTimer);
  clearInterval(room.stateTimer);
}

function broadcastState(room) {
  const events = room.events.splice(0), exploredDelta = room.explored.splice(0);
  for (const p of room.players.values()) {
    p.ws.sendJson({ type: 'state', snapshot: room.sim.getPilotSnapshot(p.id, { exploredDelta }), events });
  }
}

function advance(room) {
  if (room.status !== 'PLAYING') return;
  const { events, exploredDelta } = room.sim.step(1 / 30);
  room.events.push(...events);
  room.explored.push(...exploredDelta);
  if (room.sim.status !== 'FINISHED') return;
  stop(room);
  broadcastState(room);
  room.status = 'SUMMARY';
  const state = roomState(room);
  for (const p of room.players.values()) {
    const summary = room.sim.getPilotSummary(p.id);
    p.ws.sendJson({ type: 'dive_finished', summary, fleetSummaries: summary.fleetSummaries, room: state });
  }
}

function start(room) {
  room.sim = new CoopAbyssSimulation({ seed: room.seed, mode: room.mode, pilots: [...room.players.values()] });
  room.status = 'PLAYING';
  room.events = [];
  room.explored = [];
  broadcastLobby(room);
  for (const p of room.players.values()) {
    p.ws.sendJson({ type: 'dive_started', seed: room.seed, mode: room.mode, seaState: room.seaState,
      snapshot: room.sim.getPilotSnapshot(p.id, { fullChart: true }) });
  }
  room.tickTimer = setInterval(() => advance(room), 1000 / 30);
  room.stateTimer = setInterval(() => broadcastState(room), 50);
}

export function createCoopManager({ store } = {}) {
  // Persistence remains the pilot's existing /api/dives/complete transaction.
  const rooms = new Map(), sessions = new Map();
  let closed = false;

  function newCode() {
    let code;
    do { code = Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join(''); } while (rooms.has(code));
    return code;
  }

  function leave(session, notify) {
    const room = session.room;
    if (!room) return;
    session.room = null;
    room.players.delete(session.id);
    if (!room.players.size) {
      stop(room);
      rooms.delete(room.code);
    } else {
      if (room.hostId === session.id) room.hostId = room.players.keys().next().value;
      if (room.status === 'PLAYING') {
        const sim = room.sim, pilot = sim.byId.get(session.id);
        sim.disconnectPilot(session.id);
        if (pilot.status === 'ACTIVE' || pilot.status === 'DOWNED') {
          pilot.sub.causeOfLoss = 'DISCONNECTED';
          sim.destroyPilot(pilot);
          sim.finishIfEmpty();
        }
      }
      broadcastLobby(room);
    }
    if (notify) session.ws.sendJson({ type: 'room_state', room: null, you: session.id });
  }

  function join(session, room, msg) {
    const livery = FLEET_LIVERIES.find(l => ![...room.players.values()].some(p => p.callsign === l.callsign));
    const player = { ...livery, id: session.id, ws: session.ws, ready: false, connected: true,
      name: livery.callsign, upgrades: { ...DEFAULT_UPGRADES } };
    applyLoadout(player, msg);
    session.room = room;
    room.players.set(player.id, player);
    broadcastLobby(room);
  }

  function handle(session, msg) {
    const { id, ws, room } = session;
    const error = (code, message) => ws.sendJson({ type: 'error', code, message });
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      return error('BAD_MESSAGE', 'Expected an object with a message type.');
    }
    if (msg.type === 'create_room' || msg.type === 'join_room') {
      if (room) return error('IN_ROOM', 'Leave your current room first.');
      if (msg.type === 'create_room') {
        const created = { code: newCode(), hostId: id, status: 'LOBBY', players: new Map(), seed: randomInt(0x100000000), mode: 'standard' };
        configure(created, msg);
        rooms.set(created.code, created);
        return join(session, created, msg);
      }
      const target = typeof msg.code === 'string' && rooms.get(msg.code.trim().toUpperCase());
      if (!target || target.status !== 'LOBBY') return error('ROOM_UNAVAILABLE', 'Room is unavailable.');
      if (target.players.size >= 4) return error('ROOM_FULL', 'All four berths are occupied.');
      return join(session, target, msg);
    }
    if (!room) return error('NO_ROOM', 'Join a room first.');
    if (msg.type === 'leave_room') return leave(session, true);
    const player = room.players.get(id);
    if (['start_dive', 'update_room'].includes(msg.type) && id !== room.hostId) return error('HOST_ONLY', 'Only the host can do that.');
    if (['start_dive', 'update_room', 'sync_loadout', 'set_ready'].includes(msg.type) && room.status !== 'LOBBY') {
      return error('NOT_IN_LOBBY', 'This action requires a lobby.');
    }
    switch (msg.type) {
      case 'update_room':
        configure(room, msg);
        for (const p of room.players.values()) p.ready = false;
        break;
      case 'sync_loadout':
        applyLoadout(player, msg);
        player.ready = false;
        break;
      case 'set_ready':
        player.ready = msg.ready === true;
        break;
      case 'start_dive':
        if ([...room.players.values()].some(p => p.id !== id && !p.ready)) return error('NOT_READY', 'A teammate is still preparing.');
        return start(room);
      case 'return_lobby':
        if (room.status !== 'SUMMARY') return error('NOT_IN_SUMMARY', 'Finish the dive first.');
        room.status = 'LOBBY';
        room.sim = null;
        for (const p of room.players.values()) p.ready = false;
        break;
      case 'input':
      case 'command': {
        if (room.status !== 'PLAYING') return error('NO_DIVE', 'Start a dive first.');
        const sim = room.sim;
        if (msg.type === 'input') return sim.setPilotInput(id, msg);
        switch (msg.name) {
          case 'power':
            if (typeof msg.channel === 'string') sim.setPilotPower(id, msg.channel, msg.value);
            return;
          case 'trim': return sim.setPilotTrim(id, msg.value);
          case 'waypoint': return sim.setPilotWaypoint(id, msg.x, msg.y);
          case 'clearWaypoint': return sim.clearPilotWaypoint(id);
          default: return sim.queuePilotCommand(id, msg.name, msg);
        }
      }
      default: return error('UNKNOWN_MESSAGE', 'Unknown message type.');
    }
    broadcastLobby(room);
  }

  return {
    connect(ws) {
      if (closed) return ws.close(1001);
      const id = randomUUID(), session = { id, ws, room: null };
      sessions.set(id, session);
      ws.on('message', text => {
        if (closed) return;
        let msg;
        try { msg = JSON.parse(text); }
        catch { return ws.sendJson({ type: 'error', code: 'BAD_JSON', message: 'Expected JSON.' }); }
        try { handle(session, msg); }
        catch (error) {
          console.error('Co-op room operation failed', error);
          ws.sendJson({ type: 'error', code: 'ROOM_ERROR', message: 'Unable to complete room operation.' });
        }
      });
      ws.once('close', () => {
        if (!closed) leave(session, false);
        sessions.delete(id);
      });
      ws.sendJson({ type: 'welcome', clientId: id });
    },
    listOpenRooms() {
      return [...rooms.values()].filter(r => r.status === 'LOBBY' && r.players.size < 4).map(room => ({
        code: room.code, hostName: room.players.get(room.hostId).name, mode: room.mode, seaState: room.seaState,
        playerCount: room.players.size, maxPlayers: 4, status: room.status,
      }));
    },
    close() {
      closed = true;
      for (const room of rooms.values()) stop(room);
      for (const session of sessions.values()) session.ws.close(1001, 'Server shutting down');
      rooms.clear();
      sessions.clear();
    },
  };
}
