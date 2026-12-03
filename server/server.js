import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStorage, ValidationError } from './storage.js';
import { createCoopManager } from './coop-rooms.js';
import { createWebSocketServer } from './ws.js';

const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MAX_BODY_BYTES = 512 * 1024;
const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
]);

function sendJson(response, status, body) {
  const content = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(content),
  });
  response.end(content);
}

async function readJson(request) {
  let oversized = Number(request.headers['content-length']) > MAX_BODY_BYTES;
  const chunks = [];
  let bytes = 0;
  // Drain rejected uploads before replying so closing the socket cannot race the client's writes.
  for await (const chunk of request) {
    if (oversized) continue;
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      oversized = true;
      chunks.length = 0;
    } else {
      chunks.push(chunk);
    }
  }
  if (oversized) throw new ValidationError('Request body exceeds 512 KB.');
  if (bytes === 0) return {};

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
  } catch {
    throw new ValidationError('Malformed JSON request body.');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Request body must be a JSON object.');
  }
  return body;
}

function isInside(root, file) {
  const path = relative(root, file);
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

async function serveStatic(request, response, pathname, publicDir) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    return sendJson(response, 405, { error: 'Method not allowed.' });
  }

  try {
    const root = await realpath(publicDir);
    const requestedFile = resolve(root, pathname === '/' ? 'index.html' : `.${pathname}`);
    if (!isInside(root, requestedFile)) return sendJson(response, 403, { error: 'Forbidden path.' });

    const file = await realpath(requestedFile);
    if (!isInside(root, file)) return sendJson(response, 403, { error: 'Forbidden path.' });
    const metadata = await stat(file);
    if (!metadata.isFile()) return sendJson(response, 404, { error: 'File not found.' });

    const content = request.method === 'HEAD' ? undefined : await readFile(file);
    response.writeHead(200, {
      'Content-Type': MIME_TYPES.get(extname(requestedFile).toLowerCase()) ?? 'application/octet-stream',
      'Content-Length': content?.length ?? metadata.size,
    });
    response.end(content);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return sendJson(response, 404, { error: 'File not found.' });
    }
    throw error;
  }
}

export function createAppServer({ dataFile, publicDir = DEFAULT_PUBLIC_DIR } = {}) {
  const store = createStorage({ dataFile });
  const coop = createCoopManager({ store });
  const wsServer = createWebSocketServer();
  const root = resolve(publicDir);
  const routes = new Map([
    ['/api/coop/rooms', ['GET', () => ({ rooms: coop.listOpenRooms() })]],
    ['/api/health', ['GET', () => ({ ok: true })]],
    ['/api/profile', ['GET', async () => ({ profile: await store.getProfile() })]],
    ['/api/profile/reset', ['POST', async () => ({ profile: await store.resetProfile() })]],
    ['/api/upgrades/buy', ['POST', body => store.buyUpgrade(body.systemId)]],
    ['/api/drydock/service', ['POST', async body => ({ profile: await store.serviceDrydock(body.action) })]],
    ['/api/daily', ['GET', () => store.getDailyInfo()]],
    ['/api/dives/complete', ['POST', body => store.completeDive(body)]],
    ['/api/dives/history', ['GET', () => store.getDiveHistory()]],
  ]);

  const server = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    try {
      // Decode the raw path before URL normalization can remove traversal segments.
      let pathname;
      try {
        pathname = decodeURIComponent(request.url.split('?', 1)[0]);
      } catch {
        throw new ValidationError('Invalid request path.');
      }
      if (!pathname.startsWith('/') || /[\\:\0]/.test(pathname) || pathname.split('/').includes('..')) {
        return sendJson(response, 403, { error: 'Forbidden path.' });
      }

      const route = routes.get(pathname);
      if (!route) {
        if (pathname === '/api' || pathname.startsWith('/api/')) {
          return sendJson(response, 404, { error: 'API endpoint not found.' });
        }
        return await serveStatic(request, response, pathname, root);
      }

      const [method, handler] = route;
      if (request.method === 'OPTIONS') return sendJson(response, 200, { ok: true });
      if (request.method !== method) {
        response.setHeader('Allow', `${method}, OPTIONS`);
        return sendJson(response, 405, { error: 'Method not allowed.' });
      }

      const body = method === 'POST' ? await readJson(request) : undefined;
      sendJson(response, 200, await handler(body));
    } catch (error) {
      if (response.destroyed || response.headersSent) return;
      if (!request.complete) response.setHeader('Connection', 'close');
      if (error instanceof ValidationError) return sendJson(response, 400, { error: error.message });
      sendJson(response, 500, { error: 'Internal server error.' });
    }
  });

  wsServer.on('connection', ws => coop.connect(ws));
  wsServer.attach(server, '/ws');
  server.on('close', () => { coop.close(); wsServer.close(); });
  return { server, store, coop, wsServer };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = createAppServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`ABYSSAL ECHO server listening on http://127.0.0.1:${port}`);
  });
}
