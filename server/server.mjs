import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function getLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        candidates.push({ name, address: net.address });
      }
    }
  }
  const preferred = candidates.find(
    (c) => /^(en|eth|wl|wi)/i.test(c.name) && /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[0-1])\./.test(c.address)
  );
  return preferred?.address || candidates[0]?.address || 'localhost';
}

function sendJson(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (reqUrl.pathname === '/api/lan-info') {
    const lanIp = getLanIp();
    return sendJson(res, 200, {
      mode: 'lan',
      lanIp,
      port: PORT,
      wsPath: '/ws',
      joinBaseUrl: `http://${lanIp}:${PORT}/`
    });
  }

  let relPath = decodeURIComponent(reqUrl.pathname);
  if (relPath === '/') relPath = '/index.html';

  const safePath = path.normalize(path.join(DIST_DIR, relPath));
  if (!safePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let target = safePath;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(DIST_DIR, 'index.html');
  }

  if (!fs.existsSync(target)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Build not found. Run `npm run build` first.');
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
  });
  fs.createReadStream(target).pipe(res);
});

// Lightweight room relay: roomCode -> { host: ws, clients: Map<clientId, ws> }
const rooms = new Map();
const wss = new WebSocketServer({ server, path: '/ws' });

function safeSend(ws, obj) {
  if (ws && ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

wss.on('connection', (ws) => {
  let role = null;
  let roomCode = null;
  let clientId = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'PING') {
      safeSend(ws, { type: 'PONG', t: msg.t });
      return;
    }

    if (msg.type === 'HOST_REGISTER') {
      const code = String(msg.roomCode || '').toUpperCase().slice(0, 4);
      if (!code) return;
      const existing = rooms.get(code);
      if (existing && existing.host && existing.host !== ws && existing.host.readyState === ws.OPEN) {
        safeSend(ws, { type: 'HOST_ROOM_TAKEN', roomCode: code });
        return;
      }
      role = 'host';
      roomCode = code;
      rooms.set(code, { host: ws, clients: existing?.clients || new Map() });
      safeSend(ws, { type: 'HOST_REGISTERED', roomCode: code });
      return;
    }

    if (msg.type === 'CLIENT_JOIN') {
      const code = String(msg.roomCode || '').toUpperCase().slice(0, 4);
      const cid = String(msg.clientId || '').slice(0, 48);
      if (!code || !cid) return;
      role = 'client';
      roomCode = code;
      clientId = cid;
      const room = rooms.get(code);
      if (!room || !room.host || room.host.readyState !== ws.OPEN) {
        safeSend(ws, { type: 'ROOM_NOT_FOUND', roomCode: code });
        return;
      }
      room.clients.set(cid, ws);
      return;
    }

    if (role === 'client' && msg.type === 'CLIENT_MSG' && roomCode) {
      const room = rooms.get(roomCode);
      if (room?.host) {
        safeSend(room.host, {
          type: 'CLIENT_MSG',
          clientId: clientId || msg.clientId,
          payload: msg.payload
        });
      }
      return;
    }

    if (role === 'host' && msg.type === 'HOST_SEND' && roomCode) {
      const room = rooms.get(roomCode);
      const target = room?.clients.get(msg.clientId);
      if (target) {
        safeSend(target, { type: 'HOST_MSG', payload: msg.payload });
      }
      return;
    }

    if (role === 'host' && msg.type === 'HOST_BROADCAST' && roomCode) {
      const room = rooms.get(roomCode);
      if (room) {
        for (const clientWs of room.clients.values()) {
          safeSend(clientWs, { type: 'HOST_MSG', payload: msg.payload });
        }
      }
    }
  });

  ws.on('close', () => {
    if (!roomCode) return;
    const room = rooms.get(roomCode);
    if (!room) return;
    if (role === 'host' && room.host === ws) {
      rooms.delete(roomCode);
    } else if (role === 'client' && clientId) {
      if (room.clients.get(clientId) === ws) {
        room.clients.delete(clientId);
        safeSend(room.host, { type: 'CLIENT_DISCONNECT', clientId });
      }
    }
  });
});

server.listen(PORT, HOST, () => {
  const lanIp = getLanIp();
  console.log('');
  console.log('  AFTER HOURS: PARTY MIX SHOWDOWN (Local LAN Server)');
  console.log(`  TV Screen : http://localhost:${PORT}/`);
  console.log(`  Phones    : http://${lanIp}:${PORT}/`);
  console.log('');
});
