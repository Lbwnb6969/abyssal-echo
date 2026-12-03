import { FLEET_LIVERIES } from './engine/coop-simulation.js';
import { getUpgradeStats } from './engine/constants.js';

const NAME_KEY = 'abyssal-echo.pilotName.v1';

export class CoopLobbyController {
  constructor(root, coop, api, audio) {
    this.root = root;
    this.coop = coop;
    this.api = api;
    this.audio = audio;
    this.profile = null;
    this.refreshTimer = null;
    this.mode = 'standard';

    const find = s => root.querySelector(s);
    this.wsStatus = find('#coop-ws-status');
    this.notice = find('#coop-notice');
    this.nameInput = find('#coop-pilot-name');
    this.codeInput = find('#coop-join-code');
    this.seedInput = find('#coop-seed-input');
    this.modeButtons = [...root.querySelectorAll('[data-coop-mode]')];
    this.openRoomsList = find('#coop-open-rooms');
    this.roomHeader = find('#coop-room-header');
    this.roomCodeEl = find('#coop-room-code');
    this.copyBtn = find('#coop-copy-code');
    this.seaBanner = find('#coop-sea-banner');
    this.berthsGrid = find('#coop-berths');
    this.readyBtn = find('#coop-ready-btn');
    this.launchBtn = find('#coop-launch-btn');
    this.leaveBtn = find('#coop-leave-btn');
    this.createBtn = find('#coop-create-btn');
    this.joinBtn = find('#coop-join-btn');
    this.refreshBtn = find('#coop-refresh-btn');

    try { this.nameInput.value = localStorage.getItem(NAME_KEY) || ''; } catch {}

    this.nameInput.addEventListener('change', () => {
      const clean = this.pilotName();
      try { localStorage.setItem(NAME_KEY, clean); } catch {}
      if (this.coop.room?.status === 'LOBBY') this.coop.syncLoadout(this.buildLoadout());
    });

    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    });

    root.addEventListener('click', async event => {
      const btn = event.target.closest('button');
      if (!btn) return;
      if (btn.dataset.coopMode) {
        this.audio.playUiClick();
        this.setMode(btn.dataset.coopMode);
        if (this.coop.room?.status === 'LOBBY' && this.isHost()) {
          this.coop.updateRoom({ mode: this.mode, seed: this.parsedSeed() });
        }
        return;
      }
      if (btn.dataset.joinRoom) {
        this.audio.playUiClick();
        await this.joinByCode(btn.dataset.joinRoom);
        return;
      }
      if (btn === this.createBtn) {
        this.audio.playUiClick();
        await this.createRoom();
      } else if (btn === this.joinBtn) {
        this.audio.playUiClick();
        await this.joinByCode(this.codeInput.value);
      } else if (btn === this.refreshBtn) {
        this.audio.playUiClick();
        await this.refreshRooms();
      } else if (btn === this.copyBtn && this.coop.room) {
        this.audio.playUiClick();
        try {
          await navigator.clipboard.writeText(this.coop.room.code);
          this.setNotice('已复制房号 ' + this.coop.room.code + ' · COPIED');
        } catch {
          this.setNotice('房号：' + this.coop.room.code);
        }
      } else if (btn === this.readyBtn && this.coop.room) {
        this.audio.playUiClick();
        const me = this.coop.room.players.find(p => p.id === this.coop.clientId);
        this.coop.setReady(!me?.ready);
      } else if (btn === this.launchBtn && this.coop.room) {
        this.audio.playUiClick();
        this.coop.startDive();
      } else if (btn === this.leaveBtn && this.coop.room) {
        this.audio.playUiClick();
        this.coop.leaveRoom();
      }
    });

    this.coop.addEventListener('statuschange', () => this.renderConnection());
    this.coop.addEventListener('roomstate', () => this.renderRoom());
    this.coop.addEventListener('cooperror', e => this.setNotice(e.detail?.message || '联机指令失败'));
    this.coop.addEventListener('disconnected', () => {
      this.renderRoom();
      this.setNotice('与编队服务断开连接 · DISCONNECTED');
    });
  }

  pilotName() {
    return this.nameInput.value.trim().slice(0, 24) || '潜航员';
  }

  parsedSeed() {
    const raw = this.seedInput.value.trim();
    if (!raw) return undefined;
    const asNum = Number(raw);
    return Number.isFinite(asNum) && String(asNum) === raw ? asNum : raw;
  }

  setMode(mode) {
    this.mode = mode === 'daily' ? 'daily' : 'standard';
    for (const btn of this.modeButtons) btn.setAttribute('aria-pressed', String(btn.dataset.coopMode === this.mode));
    this.seedInput.disabled = this.mode === 'daily';
  }

  isHost() {
    return !!this.coop.room && this.coop.room.hostId === this.coop.clientId;
  }

  setNotice(text) {
    this.notice.textContent = text || '';
  }

  buildLoadout() {
    const p = this.profile;
    return {
      name: this.pilotName(),
      upgrades: p?.upgrades,
      hull: p?.hull > 0 ? p.hull : undefined,
      hullScars: p?.hullScars ?? 0,
      decoys: p?.decoys,
    };
  }

  async enter(profileOverride = null) {
    this.setNotice('');
    try {
      this.profile = profileOverride ?? (await this.api.getProfile()).profile;
    } catch {
      this.profile = null;
    }
    this.renderConnection();
    this.renderRoom();
    if (this.coop.room?.status === 'LOBBY') {
      this.coop.syncLoadout(this.buildLoadout());
    }
    try {
      await this.coop.connect();
    } catch (err) {
      this.setNotice(err.message);
    }
    await this.refreshRooms();
    clearInterval(this.refreshTimer);
    this.refreshTimer = setInterval(() => {
      if (!this.root.hidden && !this.coop.room) this.refreshRooms();
    }, 4500);
  }

  leave() {
    clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  }

  async createRoom() {
    if (this.profile && this.profile.hull <= 0) {
      this.setNotice('船体损毁，请先回干船坞整备 · REPAIR REQUIRED');
      return;
    }
    this.setNotice('正在建立编队房间 · CREATING');
    try {
      await this.coop.createRoom({ ...this.buildLoadout(), mode: this.mode, seed: this.parsedSeed() });
      this.setNotice('');
    } catch (err) {
      this.setNotice(err.message);
    }
  }

  async joinByCode(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (clean.length !== 4) {
      this.setNotice('请输入 4 位编队房号 · 4-CHAR ROOM CODE REQUIRED');
      return;
    }
    if (this.profile && this.profile.hull <= 0) {
      this.setNotice('船体损毁，请先回干船坞整备 · REPAIR REQUIRED');
      return;
    }
    this.setNotice('正在接入编队 ' + clean + ' · JOINING');
    try {
      await this.coop.joinRoom(clean, this.buildLoadout());
      this.codeInput.value = clean;
      this.setNotice('');
    } catch (err) {
      this.setNotice(err.message);
    }
  }

  async refreshRooms() {
    try {
      const { rooms = [] } = await this.coop.fetchOpenRooms();
      this.openRoomsList.replaceChildren();
      if (!rooms.length) {
        const empty = document.createElement('div');
        empty.className = 'log-row';
        empty.innerHTML = '<span>当前无开放房间 · NO OPEN FLEETS</span>';
        this.openRoomsList.append(empty);
        return;
      }
      for (const r of rooms) {
        const row = document.createElement('div');
        row.className = 'open-room-row';
        row.innerHTML =
          '<strong class="mono">' + r.code + '</strong>' +
          '<span>' + r.hostName + ' · ' + (r.seaState?.zhName || '深渊静潮') + '</span>' +
          '<span class="mono">' + r.playerCount + '/4</span>' +
          '<button type="button" class="trim-button" data-join-room="' + r.code + '"' +
          (this.coop.room ? ' disabled' : '') + '>加入 JOIN</button>';
        this.openRoomsList.append(row);
      }
    } catch {
      this.openRoomsList.innerHTML = '<div class="log-row"><span>离线模式无法扫描联机房间 · OFFLINE</span></div>';
    }
  }

  renderConnection() {
    const map = { connected: ['online', '编队网已接入 WS ONLINE'], connecting: ['connecting', '连接中 LINKING'], disconnected: ['offline', '未连接 OFFLINE'] };
    const [status, text] = map[this.coop.status] ?? map.disconnected;
    this.wsStatus.dataset.status = status;
    this.wsStatus.querySelector('span').textContent = text;
  }

  renderRoom() {
    const room = this.coop.room;
    const inRoom = !!room;
    this.createBtn.disabled = inRoom;
    this.joinBtn.disabled = inRoom;
    this.copyBtn.hidden = !inRoom;
    this.readyBtn.hidden = !inRoom;
    this.launchBtn.hidden = !inRoom;
    this.leaveBtn.hidden = !inRoom;

    if (!room) {
      this.roomCodeEl.textContent = '未入队 · STANDBY';
      this.seaBanner.textContent = '创建或加入 4 位房号编队，与最多 3 位队友共同下潜同一深渊海沟（共享光照、声呐、海图、焊补救援与 +25% 协同分红）。';
      this.berthsGrid.innerHTML = FLEET_LIVERIES.map(l =>
        '<article class="berth-card empty"><header><span class="berth-dot" style="--dot:' + l.color + '"></span><strong>' + l.callsign +
        '</strong><small>空泊位 OPEN BERTH</small></header><p class="berth-meta">等待潜航员接入…</p></article>'
      ).join('');
      return;
    }

    this.setMode(room.mode);
    this.roomCodeEl.textContent = '房号 ROOM · ' + room.code;
    const sea = room.seaState;
    this.seaBanner.innerHTML =
      '<strong>' + (room.mode === 'daily' ? '每日海沟 DAILY' : '自由海沟 STANDARD') + ' · 海况：' + (sea?.zhName ?? '深渊静潮') + '</strong>' +
      '<span>' + (sea?.briefZh ?? '') + '</span>';

    const byCallsign = new Map(room.players.map(p => [p.callsign, p]));
    this.berthsGrid.innerHTML = FLEET_LIVERIES.map(l => {
      const p = byCallsign.get(l.callsign);
      if (!p) {
        return '<article class="berth-card empty"><header><span class="berth-dot" style="--dot:' + l.color + '"></span><strong>' + l.callsign +
          '</strong><small>空泊位 OPEN</small></header><p class="berth-meta">可分享房号 ' + room.code + ' 邀请队友加入</p></article>';
      }
      const isMe = p.id === this.coop.clientId;
      const isHost = p.id === room.hostId;
      const stats = getUpgradeStats(p.upgrades);
      const readyOk = isHost || p.ready;
      return '<article class="berth-card occupied' + (isMe ? ' is-me' : '') + (readyOk ? ' ready' : '') + '">' +
        '<header><span class="berth-dot" style="--dot:' + p.color + '"></span><strong>' + p.callsign + ' · ' + p.name +
        (isHost ? ' <em class="host-tag">舰长 HOST</em>' : '') + '</strong>' +
        '<span class="berth-state"><i class="led' + (readyOk ? ' on' : '') + '"></i>' + (isHost ? '指挥' : p.ready ? '就绪' : '整备中') + '</span></header>' +
        '<p class="berth-meta mono">压溃 ' + stats.crushDepth + 'm · 船体 ' + Math.ceil(p.hull ?? stats.maxHull) + '/' + stats.maxHull +
        ' · 货位 ' + stats.cargoCapacity + '</p></article>';
    }).join('');

    const me = room.players.find(p => p.id === this.coop.clientId);
    const host = this.isHost();
    const allPeersReady = room.players.every(p => p.id === room.hostId || p.ready);
    this.readyBtn.hidden = host;
    this.readyBtn.setAttribute('aria-pressed', String(!!me?.ready));
    this.readyBtn.innerHTML = me?.ready ? '取消就绪 <small>UNREADY</small>' : '准备就绪 <small>READY</small>';
    this.launchBtn.hidden = !host;
    this.launchBtn.disabled = !allPeersReady || room.status !== 'LOBBY';
    this.launchBtn.title = allPeersReady ? '启动联机下潜' : '等待所有队友就绪';
  }
}
