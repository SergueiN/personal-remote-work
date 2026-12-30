import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, createWebSocketStream } from 'ws';

// Only serve explicitly selected browser assets. Never resolve an HTTP path on disk.
const assets = new Map();
function asset(url, file) {
  const mime = url.endsWith('.js') ? 'text/javascript' : url.endsWith('.css') ? 'text/css' : 'text/html';
  assets.set(url, { mime, data: readFileSync(new URL(file, import.meta.url)) });
}
asset('/', './public/index.html');
asset('/app.js', './public/app.js');
asset('/style.css', './public/style.css');
const root = new URL('./node_modules/@novnc/novnc/', import.meta.url);
for (const dir of ['core', 'vendor']) {
  for (const file of readdirSync(new URL(dir + '/', root), {recursive: true})) {
    if (file.endsWith('.js')) asset('/vnc/' + dir + '/' + file, new URL(dir + '/' + file, root));
  }
}

export function gateway({host, login, code, openDesktop, onStatus = () => {}}) {
  const origin = 'https://' + host;
  const allowed = req => req.headers['tailscale-user-login'] === login &&
    req.headers.host === host;
  const secret = Buffer.from(code);
  let ticket, active;
  const failures = [];
  const server = createServer({requestTimeout: 10000, headersTimeout: 8000}, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; connect-src 'self' wss://" + host +
      "; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    function reply(status, body = '') {
      res.writeHead(status, {'Content-Type':'text/plain; charset=utf-8'});
      res.end(body);
    }
    if (!allowed(req)) return reply(403, 'Use the private Tailscale Serve address and the same untagged account as the PC.');
    const item = assets.get(req.url);
    if (req.method === 'GET' && item) {
      res.writeHead(200, {'Content-Type': item.mime + '; charset=utf-8'});
      return res.end(item.data);
    }
    if (req.method !== 'POST' || req.url !== '/pair') return reply(404);
    if (req.headers.origin !== origin) return reply(403);
    if (Number(req.headers['content-length']) !== secret.length) return reply(400);
    let input = '';
    try {
      for await (const part of req) input += part.toString('utf8');
    } catch { return reply(400); }
    const now = Date.now();
    while (failures.length && failures[0] < now - 60000) failures.shift();
    if (failures.length >= 5) return reply(429);
    const received = Buffer.from(input);
    if (received.length !== secret.length || !timingSafeEqual(received, secret)) {
      failures.push(now);
      return reply(401);
    }
    if (active) return reply(409);
    ticket = {value: randomBytes(32).toString('hex'), until: now + 30000};
    res.setHeader('Set-Cookie', '__Host-bridge=' + ticket.value +
      '; Max-Age=30; Path=/; Secure; HttpOnly; SameSite=Strict');
    reply(204);
  });
  const wss = new WebSocketServer({noServer: true, perMessageDeflate: false, maxPayload: 1024 * 1024});
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const cookies = (req.headers.cookie || '').split(/;\s*/);
    if (!allowed(req) || req.headers.origin !== origin || req.url !== '/screen' ||
        active || !ticket || Date.now() >= ticket.until ||
        !cookies.includes('__Host-bridge=' + ticket.value)) {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    }
    ticket = null;
    wss.handleUpgrade(req, socket, head, ws => {
      active = ws;
      const desk = openDesktop();
      const stream = createWebSocketStream(ws);
      const end = () => { desk.destroy(); ws.terminate(); };
      let alive = true;
      ws.on('pong', () => { alive = true; });
      const ping = setInterval(() => {
        if (!alive) return end();
        alive = false;
        ws.ping();
      }, 20000);
      const limit = setTimeout(end, 4 * 60 * 60 * 1000);
      ws.on('error', end);
      desk.on('error', end);
      stream.on('error', end);
      desk.on('close', end);
      ws.on('close', () => {
        clearInterval(ping);
        clearTimeout(limit);
        desk.destroy();
        active = null;
        onStatus(false);
      });
      onStatus(true);
      desk.pipe(stream).pipe(desk);
    });
  });
  server.stopSharing = () => {
    ticket = null;
    active?.terminate();
    server.close();
    server.closeAllConnections();
  };
  return server;
}
