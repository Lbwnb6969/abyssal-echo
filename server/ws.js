import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { isUtf8 } from 'node:buffer';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OPEN = 1, CLOSING = 2, CLOSED = 3;
const empty = Buffer.alloc(0);

function frame(opcode, payload) {
  const length = payload.length;
  const offset = length < 126 ? 2 : length <= 65535 ? 4 : 10;
  const packet = Buffer.allocUnsafe(offset + length);
  packet[0] = 0x80 | opcode;
  packet[1] = offset === 2 ? length : offset === 4 ? 126 : 127;
  if (offset === 4) packet.writeUInt16BE(length, 2);
  if (offset === 10) packet.writeBigUInt64BE(BigInt(length), 2);
  payload.copy(packet, offset);
  return packet;
}

function validCode(code) {
  return Number.isInteger(code) && ((code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code)) ||
    (code >= 3000 && code <= 4999));
}

class Connection extends EventEmitter {
  constructor(socket, limit) {
    super();
    this.socket = socket;
    this.limit = limit;
    this.readyState = OPEN;
    this.alive = true;
    this.closeCode = 1006;
    this.closeReason = '';
    this.fragments = [];
    this.fragmentBytes = 0;
    this.fragmented = false;
    this.header = Buffer.alloc(14);
    this.resetFrame();
    socket.setNoDelay(true);
    socket.on('data', data => this.consume(data));
    socket.on('end', () => socket.end());
    socket.on('error', error => {
      if (this.listenerCount('error')) this.emit('error', error);
      socket.destroy();
    });
    socket.once('close', () => {
      clearTimeout(this.closeTimer);
      this.readyState = CLOSED;
      this.emit('close', this.closeCode, this.closeReason);
    });
  }

  resetFrame() {
    this.headerUsed = 0;
    this.headerSize = 2;
    this.payload = null;
    this.used = 0;
  }

  send(text) {
    if (this.readyState !== OPEN) return false;
    if (this.socket.writableLength > 2 * 1024 * 1024) {
      this.close(1008, 'Receiver is too slow');
      return false;
    }
    return this.socket.write(frame(1, Buffer.from(String(text))));
  }

  sendJson(obj) { return this.send(JSON.stringify(obj)); }
  ping() { if (this.readyState === OPEN) this.socket.write(frame(9, empty)); }

  startClosing() {
    this.readyState = CLOSING;
    this.closeTimer = setTimeout(() => this.socket.destroy(), 1000);
    this.closeTimer.unref();
  }

  close(code = 1000, reason = '') {
    if (this.readyState !== OPEN) return;
    const body = Buffer.from(reason);
    if (!validCode(code) || body.length > 123) throw new RangeError('Invalid WebSocket close status or reason.');
    const payload = Buffer.alloc(2 + body.length);
    payload.writeUInt16BE(code);
    body.copy(payload, 2);
    this.startClosing();
    this.socket.write(frame(8, payload));
  }

  fail(code) {
    this.invalid = true;
    this.close(code);
    this.socket.end();
    return false;
  }

  readHeader() {
    const [first, second] = this.header;
    this.fin = !!(first & 0x80);
    this.opcode = first & 15;
    const op = this.opcode, size = second & 127;
    if ((first & 112) || !(second & 128) || ![0, 1, 2, 8, 9, 10].includes(op) ||
        (op >= 8 && (!this.fin || size > 125)) ||
        (op === 0 && !this.fragmented) || ((op === 1 || op === 2) && this.fragmented)) return this.fail(1002);
    if (this.headerSize === 2) {
      this.headerSize = 6 + (size === 126 ? 2 : size === 127 ? 8 : 0);
      return true;
    }
    let length = size;
    if (size === 126) {
      length = this.header.readUInt16BE(2);
      if (length < 126) return this.fail(1002);
    } else if (size === 127) {
      const n = this.header.readBigUInt64BE(2);
      if (n < 65536n || (n >> 63n)) return this.fail(1002);
      if (n > BigInt(this.limit)) return this.fail(1009);
      length = Number(n);
    }
    if (op < 8 && length + this.fragmentBytes > this.limit) return this.fail(1009);
    if (op === 2) return this.fail(1003); // This endpoint accepts UTF-8 text messages.
    this.payload = Buffer.allocUnsafe(length);
    return true;
  }

  consume(chunk) {
    let offset = 0;
    while (offset < chunk.length && !this.invalid && !this.receivedClose) {
      if (!this.payload) {
        const n = Math.min(this.headerSize - this.headerUsed, chunk.length - offset);
        chunk.copy(this.header, this.headerUsed, offset, offset + n);
        this.headerUsed += n;
        offset += n;
        if (this.headerUsed < this.headerSize) return;
        if (!this.readHeader()) return;
        if (!this.payload) continue;
      }
      const count = Math.min(this.payload.length - this.used, chunk.length - offset);
      for (let i = 0; i < count; i++) {
        this.payload[this.used + i] = chunk[offset + i] ^ this.header[this.headerSize - 4 + ((this.used + i) & 3)];
      }
      offset += count;
      this.used += count;
      if (this.used < this.payload.length) return;
      this.dispatch();
      this.resetFrame();
    }
  }

  dispatch() {
    const body = this.payload;
    if (this.opcode === 8) {
      if (body.length === 1) return this.fail(1002);
      const code = body.length ? body.readUInt16BE() : 1005;
      if (body.length && !validCode(code)) return this.fail(1002);
      if (!isUtf8(body.subarray(2))) return this.fail(1007);
      this.receivedClose = true;
      this.closeCode = code;
      this.closeReason = body.toString('utf8', 2);
      if (this.readyState === OPEN) {
        this.startClosing();
        this.socket.write(frame(8, body));
      }
      this.socket.end();
      return;
    }
    if (this.opcode === 9) { this.socket.write(frame(10, body)); return; }
    if (this.opcode === 10) { this.alive = true; return; }
    if (this.readyState !== OPEN) return;
    if (!this.fin) {
      this.fragmented = true;
      if (body.length) this.fragments.push(body);
      this.fragmentBytes += body.length;
      return;
    }
    let text = body;
    if (this.fragmented) {
      this.fragments.push(body);
      text = Buffer.concat(this.fragments, this.fragmentBytes + body.length);
      this.fragmented = false;
      this.fragments = [];
      this.fragmentBytes = 0;
    }
    if (!isUtf8(text)) return this.fail(1007);
    this.emit('message', text.toString('utf8'));
  }
}

export function createWebSocketServer({ maxPayloadBytes = 256 * 1024, pingIntervalMs = 20000 } = {}) {
  const api = new EventEmitter(), clients = new Set();
  let server, timer, onUpgrade, originalClose, closing = false;
  api.closeAll = () => { for (const ws of clients) ws.close(1001, 'Server shutting down'); };
  api.close = () => {
    closing = true;
    clearInterval(timer);
    api.closeAll();
  };
  api.destroy = () => {
    api.close();
    for (const ws of clients) ws.socket.destroy();
  };
  api.attach = (httpServer, path = '/ws') => {
    if (server) throw new Error('WebSocket server already attached.');
    server = httpServer;
    onUpgrade = (req, socket, head) => {
      const reject = (status, headers = '') => {
        socket.on('error', () => socket.destroy());
        socket.end('HTTP/1.1 ' + status + '\r\n' + headers + 'Connection: close\r\nContent-Length: 0\r\n\r\n');
        socket.destroySoon();
      };
      if (req.url !== path) return reject('404 Not Found');
      const h = req.headers, key = h['sec-websocket-key'];
      if (h['sec-websocket-version'] !== '13') return reject('400 Bad Request', 'Sec-WebSocket-Version: 13\r\n');
      if (closing || req.method !== 'GET' || !h.host || req.httpVersion !== '1.1' || h.upgrade?.toLowerCase() !== 'websocket' ||
          !h.connection?.toLowerCase().split(',').some(t => t.trim() === 'upgrade') ||
          typeof key !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(key) || Buffer.from(key, 'base64').toString('base64') !== key) {
        return reject('400 Bad Request');
      }
      const accept = createHash('sha1').update(key + GUID).digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
      const ws = new Connection(socket, maxPayloadBytes);
      clients.add(ws);
      ws.once('close', () => clients.delete(ws));
      api.emit('connection', ws, req);
      if (head.length) ws.consume(head);
    };
    server.on('upgrade', onUpgrade);
    // HTTP waits for upgraded sockets before emitting close. Start their
    // close handshakes at the call site, including server[Symbol.asyncDispose].
    originalClose = server.close;
    server.close = function (...args) {
      api.close();
      return originalClose.apply(this, args);
    };
    server.once('close', () => {
      api.destroy();
      server.off('upgrade', onUpgrade);
      server.close = originalClose;
    });
    if (pingIntervalMs > 0) {
      timer = setInterval(() => {
        for (const ws of clients) {
          if (ws.readyState !== OPEN) continue;
          if (!ws.alive) ws.socket.destroy();
          else { ws.alive = false; ws.ping(); }
        }
      }, pingIntervalMs);
      timer.unref();
    }
    return api;
  };
  return api;
}
