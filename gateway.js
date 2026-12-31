/**
 * gateway.js — the local HTTP + WebSocket server behind the remote desktop.
 *
 * Two responsibilities:
 *   1. Serve the pairing web app (public/ + noVNC) over HTTP.
 *   2. Accept a WebSocket upgrade at /screen and pipe raw bytes between the
 *      browser and the TigerVNC Unix socket (a transparent byte bridge).
 *
 * Who can reach it:
 *   server.js listens on 127.0.0.1:4317 and `tailscale serve` puts that
 *   behind https://<machine>.<tailnet>.ts.net. Requests only pass if they
 *   arrive with a Tailscale identity header matching the expected login, and
 *   after the user has typed the correct access code.
 *
 * Auth flow (two ways in, both via POST /pair with a JSON body):
 *   {password}                      →  checked against the one cached password
 *   {code, password?}               →  checked against the 12-digit access code;
 *                                       a non-empty password then becomes the
 *                                       cached one, a blank one deletes it
 *   Success sets a short-lived HttpOnly cookie; the WebSocket upgrade presents
 *   it and is bridged to the desktop.
 */

import { createServer } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, createWebSocketStream } from 'ws';

/* ------------------------------------------------------------------ *
 * Static assets: read once at startup into memory and served by exact URL.
 *
 * This is intentionally a lookup table, never a path resolution against the
 * filesystem — an attacker can't walk out of the web root with ../ tricks.
 * ------------------------------------------------------------------ */
const assets = new Map();

function asset(url, file) {
  const mime = url.endsWith('.js') ? 'text/javascript' : url.endsWith('.css') ? 'text/css' : 'text/html';
  assets.set(url, { mime, data: readFileSync(new URL(file, import.meta.url)) });
}

// The pairing page and its own script/style.
asset('/', './public/index.html');
asset('/app.js', './public/app.js');
asset('/style.css', './public/style.css');

// App modules — everything under public/js/ is served at /js/... so the
// browser can load the component tree as ES modules.
const jsRoot = new URL('./public/js/', import.meta.url);
for (const file of readdirSync(jsRoot, { recursive: true })) {
  if (String(file).endsWith('.js')) asset('/js/' + file, new URL(String(file), jsRoot));
}

// noVNC (the VNC client library) — serve its core/ and vendor/ JS files
// under /vnc/... so the browser can load them.
const root = new URL('./node_modules/@novnc/novnc/', import.meta.url);
for (const dir of ['core', 'vendor']) {
  for (const file of readdirSync(new URL(dir + '/', root), { recursive: true })) {
    if (file.endsWith('.js')) asset('/vnc/' + dir + '/' + file, new URL(dir + '/' + file, root));
  }
}

/**
 * Create the gateway.
 *
 * @param {object}  opts
 * @param {string}  opts.host        MagicDNS hostname of this PC (xxx.ts.net).
 * @param {string}  opts.login       Expected Tailscale login name (identity check).
 * @param {string}  opts.code        Access code the user must type on the phone.
 * @param {number}  [opts.rightClickHoldMs]  Touch long-press time for a
 *        right-click (from .env MINT_RIGHT_CLICK_HOLD); served as /config.js.
 * @param {number}  [opts.cursorSize]  Drawn cursor size in remote-desktop
 *        pixels (from .env MINT_CURSOR_SIZE); served as /config.js.
 * @param {string}  [opts.password]  Optional default password, cached in memory
 *                                    at startup (from .env). Only one password
 *                                    is ever cached; 5 wrong attempts delete it.
 * @param {Function} opts.openDesktop Called per connection; must return a
 *                                    net.Socket connected to the VNC Unix socket.
 * @param {Function} [opts.onStatus] Invoked with true/false on connect/disconnect.
 * @returns {http.Server} the underlying HTTP server (with extra stopSharing method).
 */
export function gateway({ host, login, code, password = null, rightClickHoldMs = 900,
                         cursorSize = 32, openDesktop, onStatus = () => {} }) {
  // Client-side gesture tuning, generated once from the server's .env and
  // loaded by index.html before the app modules (window.MINT_CONFIG).
  assets.set('/config.js', {
    mime: 'text/javascript',
    data: Buffer.from(`window.MINT_CONFIG = ${JSON.stringify({ rightClickHoldMs, cursorSize })};`),
  });
  const origin = 'https://' + host; // the only Origin we trust

  /**
   * Identity gate: Tailscale Serve adds a `tailscale-user-login` header to
   * every request it forwards. We require it to match this PC's owner and
   * require the Host header to be the MagicDNS name (blocks any proxy or
   * local page hitting us on another hostname).
   */
  const allowed = req =>
    req.headers['tailscale-user-login'] === login && req.headers.host === host;

  const secret = Buffer.from(code); // the access code as bytes to compare against

  let ticket;    // {value, until} — one-time pairing token issued after correct credentials
  let active;    // the one WebSocket currently bridging to the desktop (single viewer)
  const failures = []; // timestamps of failed code attempts, for rate limiting

  // The one cached password, always paired with the one access code this
  // server knows. Seeded from .env (server.js) or set from the code page;
  // deleted after 5 consecutive wrong password attempts or a blank one.
  let cachedPassword = typeof password === 'string' && password.length > 0 ? password : null;
  let passwordFailures = 0;

  /* ---------------------------- HTTP server ---------------------------- */

  const server = createServer({ requestTimeout: 10000, headersTimeout: 8000 }, async (req, res) => {
    // Lock-down headers on every response:
    //  - no caching (the page carries the session cookie semantics)
    //  - no MIME sniffing, no referrer leakage
    //  - strict CSP: scripts/styles only from us; WebSocket only to our host
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; connect-src 'self' wss://" + host +
      "; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");

    function reply(status, body = '') {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(body);
    }

    // Every request must come through Tailscale Serve as the right user.
    if (!allowed(req)) {
      return reply(403, 'Use the private Tailscale Serve address and the same untagged account as the PC.');
    }

    // Exact-URL static asset lookup (see the assets Map above).
    const item = assets.get(req.url);
    if (req.method === 'GET' && item) {
      res.writeHead(200, { 'Content-Type': item.mime + '; charset=utf-8' });
      return res.end(item.data);
    }

    // Anything else must be the pairing endpoint.
    if (req.method !== 'POST' || req.url !== '/pair') return reply(404);

    // Only accept pairing from our own origin (extra CSRF-style check).
    if (req.headers.origin !== origin) return reply(403);

    // Read the JSON body, capped so junk can't make us buffer forever.
    let input = '';
    let tooLarge = false;
    try {
      for await (const part of req) {
        input += part.toString('utf8');
        if (input.length > 4096) { tooLarge = true; break; }
      }
    } catch {
      return reply(400); // malformed body
    }
    if (tooLarge) return reply(400);

    let body;
    try { body = JSON.parse(input); } catch { return reply(400); }
    if (!body || typeof body !== 'object') return reply(400);

    // Correct credentials → issue a single-use ticket valid for 30 seconds.
    // The WebSocket upgrade must present it via cookie before it expires;
    // then it is consumed. Only one viewer at a time: reject a second session.
    const grantTicket = () => {
      if (active) return reply(409);
      ticket = { value: randomBytes(32).toString('hex'), until: Date.now() + 30000 };
      res.setHeader('Set-Cookie', '__Host-bridge=' + ticket.value +
        '; Max-Age=30; Path=/; Secure; HttpOnly; SameSite=Strict');
      reply(204); // pairing done — the phone's JS now opens the WebSocket
    };

    /* ---- password login: {password: "..."} ---- */

    if ('password' in body && !('code' in body)) {
      // No password is cached yet — nothing to compare against.
      if (cachedPassword === null) return reply(401, 'password');

      // Constant-time comparison so response timing doesn't leak the password.
      const received = Buffer.from(String(body.password ?? ''));
      const expected = Buffer.from(cachedPassword);
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
        // Five wrong passwords delete the cached password; the counter only
        // exists while a password is cached, and resets on success.
        passwordFailures++;
        if (passwordFailures >= 5) { cachedPassword = null; passwordFailures = 0; }
        return reply(401, 'password');
      }
      passwordFailures = 0;
      return grantTicket();
    }

    /* ---- code login: {code: "123456789012", password?: "..."} ---- */

    if (typeof body.code !== 'string') return reply(400);

    // Rate limiting: keep at most 5 failures per rolling minute, per server.
    const now = Date.now();
    while (failures.length && failures[0] < now - 60000) failures.shift();
    if (failures.length >= 5) return reply(429);

    // Constant-time comparison so response timing doesn't leak the code.
    const received = Buffer.from(body.code);
    if (received.length !== secret.length || !timingSafeEqual(received, secret)) {
      failures.push(now);
      return reply(401, 'code');
    }

    // Correct code: link the cached password to this code. A non-empty new
    // password replaces (or creates) the cached one; a blank one deletes it.
    cachedPassword = typeof body.password === 'string' && body.password.length > 0
      ? body.password
      : null;
    passwordFailures = 0;
    return grantTicket();
  });

  /* ------------------------- WebSocket upgrade ------------------------- */

  // noServer mode: we handle 'upgrade' ourselves and only complete the
  // handshake after validating ticket + identity.
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    // If the client vanishes mid-handshake, don't crash the server.
    socket.on('error', () => socket.destroy());

    const cookies = (req.headers.cookie || '').split(/;\s*/);

    // Gate the upgrade on: Tailscale identity, origin, exact path, no existing
    // session, a fresh unused ticket, and the ticket arriving as a cookie.
    if (
      !allowed(req) ||
      req.headers.origin !== origin ||
      req.url !== '/screen' ||
      active ||
      !ticket ||
      Date.now() >= ticket.until ||
      !cookies.includes('__Host-bridge=' + ticket.value)
    ) {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    }

    ticket = null; // consume the ticket: one upgrade per successful pairing

    wss.handleUpgrade(req, socket, head, ws => {
      active = ws; // this becomes the single allowed viewer

      const desk = openDesktop(); // Unix-socket connection to X0tigervnc
      const stream = createWebSocketStream(ws); // treat the WebSocket as a stream
      const end = () => { desk.destroy(); ws.terminate(); };

      // Liveness check: ping every 20s; if no pong arrives, tear down.
      let alive = true;
      ws.on('pong', () => { alive = true; });
      const ping = setInterval(() => {
        if (!alive) return end();
        alive = false;
        ws.ping();
      }, 20000);

      // Hard cap on session length: 4 hours, even if everything looks healthy.
      const limit = setTimeout(end, 4 * 60 * 60 * 1000);

      ws.on('error', end);
      desk.on('error', end);
      stream.on('error', end);
      desk.on('close', end);
      ws.on('close', () => {
        clearInterval(ping);
        clearTimeout(limit);
        desk.destroy();
        active = null; // allow the next pairing
        onStatus(false);
      });

      onStatus(true);

      // The bridge: bytes in from the browser go to VNC, bytes from VNC go to
      // the browser. No VNC protocol interpretation happens here.
      desk.pipe(stream).pipe(desk);
    });
  });

  /* ----------------------------- shutdown ------------------------------ */

  // Called by server.js on Ctrl+C / fatal error: invalidate the ticket,
  // drop the active viewer, close the listener and any lingering connections.
  server.stopSharing = () => {
    ticket = null;
    active?.terminate();
    server.close();
    server.closeAllConnections();
  };

  return server;
}