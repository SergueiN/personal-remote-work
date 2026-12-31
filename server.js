/**
 * server.js — entry point for "Mint Remote".
 *
 * What this whole project does:
 *   It lets you remotely view and control this Linux X11 desktop from a phone
 *   (or any other machine on your Tailnet). The chain of pieces is:
 *
 *     phone browser ──HTTPS──▶ Tailscale Serve ──▶ local gateway (server.js)
 *         │                                                     │
 *         │ WebSocket (/screen)                                  ▼
 *         └────────────────────────────────────────────▶ X0tigervnc scraping the
 *                                                      currently logged-in X11 session
 *
 *   - Tailscale provides the private encrypted network and MagicDNS hostname.
 *   - X0tigervnc is a VNC server that *scrapes* an existing X11 session — it
 *     shares your real desktop, not a virtual one.
 *   - gateway.js exposes a tiny web app (public/) that pairs with a numeric
 *     access code and bridges the browser's WebSocket to the VNC socket.
 *
 *   Security model: nothing is exposed to the internet. Only devices on your
 *   Tailnet that present the same Tailscale login AND know the access code can
 *   connect. The VNC socket is a Unix-domain file owned by your user only.
 */

import { execFileSync, spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { gateway } from './gateway.js';

/* ------------------------------------------------------------------ *
 * 1. Sanity checks — refuse to run in unsupported environments.
 *
 * Each check fails fast with a message aimed at the user, because a
 * misconfigured run would otherwise either leak data or silently not work.
 * ------------------------------------------------------------------ */

function fail(message) {
  console.error(message);
  process.exit(1);
}

// Must run as a normal desktop user, never root: root would change file
// ownership/permissions of the socket and defeat the "only my user" access model.
if (process.getuid() === 0) {
  fail('Start this from your desktop as your regular user, without sudo.');
}

// X0tigervnc can only scrape an X11 display. Wayland sessions have no
// $DISPLAY in the same sense and would produce a broken or blank desktop.
if (!process.env.DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY) {
  fail('Open a terminal inside the Linux desktop you want to share. Select an X11 session at login.');
}

// The access code is printed to stdout. If stdout is a pipe/file it could end
// up in logs; an interactive terminal keeps it on screen only.
if (!process.stdout.isTTY) {
  fail('Start in an interactive terminal to keep the access code out of log files.');
}

/* ------------------------------------------------------------------ *
 * 2. Verify Tailscale and derive the identity of this machine.
 * ------------------------------------------------------------------ */

let state;
try {
  // `tailscale status --json` describes this node: its hostname, the user
  // it's logged in as, and whether the VPN backend is up.
  state = JSON.parse(execFileSync('tailscale', ['status', '--json'], { timeout: 5000 }));
} catch {
  fail('Install Tailscale and sign in on this PC first. Check tailscale status.');
}

// MagicDNS name of this PC, e.g. "my-pc.tailnet-1234.ts.net" (no trailing dot).
const host = state.Self?.DNSName?.replace(/\.$/, '').toLowerCase();

// The Tailscale account login name (e.g. "alice@example.com"). The gateway
// requires the connecting device to be logged into Tailscale as this same user.
const login = state.User?.[state.Self?.UserID]?.LoginName;

// Reject setups that break the security model:
//  - not connected, or no login name we can compare against
//  - tagged device (tags imply ACLs/other auth we don't control)
//  - MagicDNS not enabled (we need a stable *.ts.net hostname)
if (
  state.BackendState !== 'Running' ||
  !login ||
  state.Self.Tags?.length ||
  !/^[a-z0-9.-]+\.ts\.net$/.test(host || '')
) {
  fail('Use a connected, untagged Tailscale PC with MagicDNS enabled.');
}

/* ------------------------------------------------------------------ *
 * 3. Optional .env defaults + generate the access code.
 *
 * A .env file next to this script may define MINT_PASSWORD; it is loaded
 * into memory at startup as the one cached password (never written back).
 * It may also define MINT_RIGHT_CLICK_HOLD (seconds, default 0.9): how long
 * a finger must stay in one spot on the phone before a right-click fires.
 * And MINT_CURSOR_SIZE (remote-desktop pixels, default 32): the drawn cursor
 * is scaled to look like an N-px cursor on the remote monitor, zooming
 * proportionally with the view. Those values are handed to the gateway and
 * served to the browser as /config.js.
 *
 * The access code is three groups of 4 digits, e.g. "1234 5678 9012".
 * Cryptographically random, so it can't be guessed off-Tailnet.
 * ------------------------------------------------------------------ */
try {
  process.loadEnvFile(fileURLToPath(new URL('./.env', import.meta.url)));
} catch {
  // No .env file — that's fine; password caching starts empty.
}
const code = Array.from({ length: 3 }, () => String(randomInt(10000)).padStart(4, '0')).join('');

// Touch long-press (right-click) time, in seconds: .env value or 0.9 default.
const holdSeconds = parseFloat(process.env.MINT_RIGHT_CLICK_HOLD);
const rightClickHoldMs = Number.isFinite(holdSeconds) && holdSeconds >= 0
  ? holdSeconds * 1000
  : 900;

// Drawn cursor size in remote-desktop pixels: .env value or 32 default. The
// cursor canvas is scaled to cursorSize * view scale, so it looks like an
// N-px cursor on the remote monitor and zooms proportionally with the view.
const cursorSizeEnv = parseInt(process.env.MINT_CURSOR_SIZE, 10);
const cursorSize = Number.isFinite(cursorSizeEnv) && cursorSizeEnv > 0
  ? cursorSizeEnv
  : 32;

/* ------------------------------------------------------------------ *
 * 4. Start the VNC scraper for the current X11 session.
 *
 * X0tigervnc attaches to the running X session via $DISPLAY. We deliberately
 * disable TCP (-rfbport -1) and use a Unix socket in a private temp dir, so
 * only processes running as this user can reach it.
 * ------------------------------------------------------------------ */
process.umask(0o077); // any files it creates are owner-only
const dir = mkdtempSync('/tmp/mint-remote-');
const path = dir + '/desktop.sock';

// TCP disabled. The Unix socket is accessible only to this Linux account.
const desktop = spawn('X0tigervnc', [
  '-display', process.env.DISPLAY, // scrape the session we're running in
  '-rfbport', '-1',                // no TCP listener
  '-rfbunixpath', path,            // ...instead a private Unix socket
  '-localhost', '-SecurityTypes', 'None', // no VNC auth: Tailscale + the web
                                           // access code already gate access
  '-FrameRate=25', '-IdleTimeout=900'
], { stdio: ['ignore', 'ignore', 'inherit'] }); // let VNC errors show on our terminal

/* ------------------------------------------------------------------ *
 * 5. Wire up the gateway (the local HTTP + WebSocket server).
 *
 * The gateway listens on 127.0.0.1:4317. `npm start` additionally runs
 * `tailscale serve 4317`, which exposes that port to your Tailnet over
 * HTTPS at https://<host> — Tailscale handles certificates and encryption.
 * ------------------------------------------------------------------ */
let stopping = false; // guards stop() so it runs exactly once
let started = false;

const app = gateway({
  host,               // MagicDNS hostname used for CSP/origin checks
  login,              // Tailscale login both sides must share
  code,               // access code the phone must supply
  password: process.env.MINT_PASSWORD || null, // default cached password (.env), if any
  rightClickHoldMs,     // touch long-press -> right-click time (.env MINT_RIGHT_CLICK_HOLD)
  cursorSize,           // drawn cursor size in remote px (.env MINT_CURSOR_SIZE)
  openDesktop: () => createConnection(path), // open a bridge to the VNC socket
  onStatus(connected) {
    // Log + show a desktop notification on connect/disconnect.
    const message = connected ? 'Remote control connected' : 'Remote control disconnected';
    console.log(new Date().toLocaleTimeString(), message);
    spawn('notify-send', ['Mint Remote', message], { stdio: 'ignore', timeout: 3000 })
      .on('error', () => {}); // notify-send may not exist; that's fine
  }
});

/* ------------------------------------------------------------------ *
 * 6. Shutdown handling.
 *
 * Everything is torn down together: the VNC child process, the HTTP server,
 * and the temp directory holding the socket. SIGKILL is used as a backstop
 * in case TigerVNC ignores SIGTERM.
 * ------------------------------------------------------------------ */
function stop(error) {
  if (stopping) return;
  stopping = true;
  process.stdin.pause(); // we're no longer waiting for the "Enter to clear" keypress
  if (error) {
    console.error(error);
    process.exitCode = 1;
  }
  app.stopSharing();
  desktop.kill(); // SIGTERM first...
  setTimeout(() => desktop.kill('SIGKILL'), 2000).unref(); // ...then force, if needed
}

process.on('exit', () => {
  // Last-resort cleanup: make sure the VNC process and socket file go away.
  if (desktop.exitCode === null && !desktop.signalCode) desktop.kill();
  rmSync(dir, { recursive: true, force: true });
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => stop()); // Ctrl+C, kill, terminal close
}

desktop.on('error', () => stop('Install tigervnc-scraping-server and check that X0tigervnc is available.'));
desktop.on('exit', () => stop('TigerVNC stopped. Check the X11 session and TigerVNC messages above.'));
app.on('error', err => stop(err.message));

/* ------------------------------------------------------------------ *
 * 7. Wait for TigerVNC to create its socket, then start the gateway.
 *
 * Poll up to ~8s (100 × 80ms). Once the socket exists we verify it is
 * owner-only before trusting it, then print the connection instructions.
 * ------------------------------------------------------------------ */
for (let i = 0; !stopping && i < 100; i++) {
  const socket = statSync(path, { throwIfNoEntry: false });
  if (socket?.isSocket()) {
    // Defense in depth: even though we control /tmp here, verify the socket
    // really is private to this user before serving anything through it.
    if (socket.uid !== process.getuid() || (socket.mode & 0o077)) {
      stop('The desktop socket has unsafe permissions.');
      break;
    }
    started = true;
    app.listen(4317, '127.0.0.1', () => {
      console.log('\nMint Remote  •  Sharing this X11 session as ' + login);
      console.log('On your phone open  https://' + host + '/');
      console.log('Access code  ' + code.match(/.{4}/g).join(' '));
      if (process.env.MINT_PASSWORD) {
        console.log('Password login enabled (MINT_PASSWORD from .env).');
      }
      if (process.env.MINT_RIGHT_CLICK_HOLD) {
        console.log('Right-click hold ' + (rightClickHoldMs / 1000) + 's (MINT_RIGHT_CLICK_HOLD from .env).');
      }
      if (process.env.MINT_CURSOR_SIZE) {
        console.log('Drawn cursor size ' + cursorSize + ' remote px (MINT_CURSOR_SIZE from .env).');
      }
      console.log('Save this code privately. Press Enter to clear the terminal, Ctrl+C to stop sharing.');
      process.stdin.once('data', () => {
        // One Enter press wipes the terminal (incl. the access code) so it
        // doesn't linger in scrollback.
        process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
        console.log('Mint Remote is running. Press Ctrl+C to stop sharing.');
        process.stdin.pause();
      });
    });
    break;
  }
  await sleep(80);
}

if (!stopping && !started) {
  stop('TigerVNC did not create its private socket.');
}