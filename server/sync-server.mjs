import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4175);

/** @type {unknown | null} */
let latestState = null;
/** @type {Set<http.ServerResponse>} */
const sseClients = new Set();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function sendJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function broadcast(state) {
  const frame = `data: ${JSON.stringify(state)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

function getLanUrls(port) {
  const urls = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  if (reqUrl.pathname === '/api/state' && req.method === 'GET') {
    sendJson(res, 200, { state: latestState });
    return;
  }

  if (reqUrl.pathname === '/api/state' && req.method === 'POST') {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(raw || '{}');
        if (!parsed || !parsed.state || typeof parsed.state.updatedAt !== 'number') {
          sendJson(res, 400, { error: 'Invalid state payload' });
          return;
        }
        const force = Boolean(parsed && parsed.force);
        if (force || !latestState || parsed.state.updatedAt >= latestState.updatedAt) {
          latestState = parsed.state;
          broadcast(latestState);
        }
        sendJson(res, 200, { ok: true, state: latestState });
      } catch {
        sendJson(res, 400, { error: 'Malformed JSON' });
      }
    });
    return;
  }

  if (reqUrl.pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(': connected\n\n');
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // Serve built static files from dist/ if available
  if (fs.existsSync(DIST_DIR)) {
    const cleanPath = decodeURIComponent(reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname);
    const resolved = path.resolve(DIST_DIR, `.${cleanPath}`);
    if (!resolved.startsWith(DIST_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const targetFile = fs.existsSync(resolved) && fs.statSync(resolved).isFile()
      ? resolved
      : path.join(DIST_DIR, 'index.html');
    const ext = path.extname(targetFile).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(targetFile).pipe(res);
    return;
  }

  sendJson(res, 404, {
    error: 'dist/ belum dibuild. Jalankan `npm run build` lalu `npm run demo:lan`.',
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TapRide UMY LAN Sync Server berjalan di:`);
  console.log(`  Lokal : http://127.0.0.1:${PORT}`);
  for (const url of getLanUrls(PORT)) {
    console.log(`  Wi-Fi : ${url}`);
  }
  console.log(`Buka di HP Android: <URL Wi-Fi>/?view=mobile (bisa Install App/PWA di Chrome)`);
  console.log(`Tab peran terpisah: ?view=student, ?view=officer, ?view=admin`);
});
