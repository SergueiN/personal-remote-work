import { execFileSync, spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { gateway } from './gateway.js';

function fail(message) { console.error(message); process.exit(1); }
if (process.getuid() === 0) fail('Start this from your desktop as your regular user, without sudo.');
if (!process.env.DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY)
  fail('Open a terminal inside the Linux desktop you want to share. Select an X11 session at login.');
if (!process.stdout.isTTY) fail('Start in an interactive terminal to keep the access code out of log files.');
let state;
try { state = JSON.parse(execFileSync('tailscale', ['status', '--json'], {timeout: 5000})); }
catch { fail('Install Tailscale and sign in on this PC first. Check tailscale status.'); }
const host = state.Self?.DNSName?.replace(/\.$/, '').toLowerCase();
const login = state.User?.[state.Self?.UserID]?.LoginName;
if (state.BackendState !== 'Running' || !login || state.Self.Tags?.length ||
    !/^[a-z0-9.-]+\.ts\.net$/.test(host || ''))
  fail('Use a connected, untagged Tailscale PC with MagicDNS enabled.');
const code = Array.from({length: 3}, () => String(randomInt(10000)).padStart(4, '0')).join('');
process.umask(0o077);
const dir = mkdtempSync('/tmp/mint-remote-');
const path = dir + '/desktop.sock';
// TCP disabled. The Unix socket is accessible only to this Linux account.
const desktop = spawn('X0tigervnc', [
  '-display', process.env.DISPLAY, '-rfbport', '-1', '-rfbunixpath', path,
  '-localhost', '-SecurityTypes', 'None', 
  '-FrameRate=25', '-IdleTimeout=900'
], {stdio: ['ignore', 'ignore', 'inherit']});
let stopping = false, started = false;
const app = gateway({
  host, login, code, openDesktop: () => createConnection(path),
  onStatus(connected) {
    const message = connected ? 'Remote control connected' : 'Remote control disconnected';
    console.log(new Date().toLocaleTimeString(), message);
    spawn('notify-send', ['Mint Remote', message], {stdio: 'ignore', timeout: 3000})
      .on('error', () => {});
  }
});
function stop(error) {
  if (stopping) return;
  stopping = true;
  process.stdin.pause();
  if (error) { console.error(error); process.exitCode = 1; }
  app.stopSharing();
  desktop.kill();
  setTimeout(() => desktop.kill('SIGKILL'), 2000).unref();
}
process.on('exit', () => {
  if (desktop.exitCode === null && !desktop.signalCode) desktop.kill();
  rmSync(dir, {recursive: true, force: true});
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop());
desktop.on('error', () => stop('Install tigervnc-scraping-server and check that X0tigervnc is available.'));
desktop.on('exit', () => stop('TigerVNC stopped. Check the X11 session and TigerVNC messages above.'));
app.on('error', err => stop(err.message));
for (let i = 0; !stopping && i < 100; i++) {
  const socket = statSync(path, {throwIfNoEntry:false});
  if (socket?.isSocket()) {
    if (socket.uid !== process.getuid() || (socket.mode & 0o077)) {
      stop('The desktop socket has unsafe permissions.');
      break;
    }
    started = true;
    app.listen(4317, '127.0.0.1', () => {
      console.log('\nMint Remote  •  Sharing this X11 session as ' + login);
      console.log('On your phone open  https://' + host + '/');
      console.log('Access code  ' + code.match(/.{4}/g).join(' '));
      console.log('Save this code privately. Press Enter to clear the terminal, Ctrl+C to stop sharing.');
      process.stdin.once('data', () => {
        process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
        console.log('Mint Remote is running. Press Ctrl+C to stop sharing.');
        process.stdin.pause();
      });
    });
    break;
  }
  await sleep(80);
}
if (!stopping && !started) stop('TigerVNC did not create its private socket.');
