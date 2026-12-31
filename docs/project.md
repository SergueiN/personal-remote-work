# Mint Remote — Project Structure & Architecture

> **Purpose of this file:** read this together with `useValueDocumentation.md`
> (the UI framework contract). Between them you should not need to read any
> source file to work on this project.

## 1. What the project does

"Mint Remote" gives you remote view/control of this Linux X11 desktop from a
phone (or any device on your Tailnet):

```
phone browser ──HTTPS──▶ Tailscale Serve ──▶ gateway (127.0.0.1:4317)
                                                  │ WebSocket /screen
                                                  ▼
                            X0tigervnc scraping the live X11 session
```

- **Tailscale** provides the private network, HTTPS certs, and an identity
  header (`tailscale-user-login`) on every forwarded request. The gateway only
  accepts requests whose login matches this PC's owner and whose `Host` is the
  PC's MagicDNS name.
- **X0tigervnc** shares the *existing* X11 session (not a virtual desktop) via
  a Unix-domain socket in a private temp dir (owner-only, TCP disabled).
- **gateway.js** serves the pairing web app (`public/`) and bridges the
  browser's WebSocket to the VNC socket byte-for-byte (no VNC protocol
  interpretation). Only one viewer at a time; sessions hard-capped at 4 h.

## 2. File map

| File | Role |
|---|---|
| `server.js` | Entry point. Sanity checks (non-root, X11 session, TTY, Tailscale), generates the 12-digit access code, loads `.env`, spawns X0tigervnc, wires the gateway, shutdown/cleanup, prints connection instructions. |
| `gateway.js` | HTTP + WebSocket server. Static-asset lookup table, `POST /pair` auth, WebSocket upgrade gating, byte bridge. Exports `gateway({host, login, code, password, openDesktop, onStatus})`. |
| `gateway.test.js` | `node --test` suite covering the pair protocol, rate limits, password cache rules, ticket/upgrade gating, duplex transport. |
| `public/index.html` | Single page; mounts the app into `<div id="app">` via `/app.js` (ES module). |
| `public/app.js` | Bootstrap: imports `PageLayout` and mounts it. |
| `public/style.css` | All styles. ID-based selectors (`#welcome`, `#pair`, `#connect`, `#code`, `#password`, `#toCodePage`, `#session`, `#screen`, `#keys`, `#typing`). |
| `public/js/components/page.js` | Outermost component. Creates the one app store and owns the **page-level view switcher** (`View.render` → WELCOME / CODE / SESSION). |
| `public/js/components/welcome.js` | Default screen: password form + always-visible "Use the 12-digit access code instead" button. Exports `BRAND_SVG` (reused by codePage). |
| `public/js/components/codePage.js` | Code screen: 12-digit code input + optional new-password box. |
| `public/js/components/session.js` | Live session screen (viewport, nav bar, key bar). |
| `public/js/components/guide.js` | `<dialog>` help overlay. |
| `public/js/components/keyBar.js`, `navBar.js` | Session soft-keyboard / nav buttons. |
| `public/js/stores/appStore.js` | The single long-lived app store (`MakeAppStore`): reactive state under `state`, DOM handles under `refs`, controller actions spread in, plus `showGuide` / `showCodePage`. |
| `public/js/vnc/desktop.js` | `createDesktopController({state, refs})` — owns the RFB connection, pairing fetches, key/text sending, viewport sizing. The only module that talks to the server auth endpoint. |
| `public/js/util/` | `useValue.js`, `buildUI.js` (the UI framework — see `useValueDocumentation.md`), `api.js`, `scriptLoader.js`. |
| `.env` | Optional, gitignored. `MINT_PASSWORD=<pw>` seeds the in-memory password cache at startup. |

## 3. Auth: the two login modes

The 12-digit access code is generated fresh on every `npm start`
(`server.js` §3) and shown in the terminal. The gateway holds:

- `secret` — the code's bytes (constant-time compared).
- `cachedPassword` — **at most one** password, seeded from `.env`
  (`MINT_PASSWORD`) or set from the code page; held in memory only.
- `passwordFailures` — consecutive wrong *password* attempts. Only meaningful
  while a password is cached; resets on success or when a new password is set;
  **at 5 it deletes the cached password**.
- `failures[]` — rolling 1-minute rate limit for wrong *code* attempts (5/min → 429).

`POST /pair` accepts a JSON body (cap 4 KB, origin must be `https://<host>`):

| Body | Meaning | Result |
|---|---|---|
| `{password}` | password login | 204 + ticket cookie, or 401 (body `password`), or 409 if a session is active |
| `{code, password?}` | code login | code wrong → 401 (body `code`) / 429; code right → cache `password` if non-empty else **delete** the cached password → 204 + ticket cookie |

Success sets `__Host-bridge=<ticket>` cookie (30 s, single-use); the WebSocket
upgrade to `/screen` must present it, plus Tailscale identity + origin, and is
then bridged to the VNC Unix socket.

Client side, `desktop.js` has `pairWithPassword` / `pairWithCode`, both going
through one `submitPair(payload)` that handles busy state, clears the credential
inputs, maps 401 via the server's body text (`PAIR_401`), and switches
`View` to `"SESSION"` on 2xx. `end()` only resets `View` to `"WELCOME"` when
leaving an actual session (a failed pairing stays on its page).

## 4. Frontend data flow

Everything follows the patterns in `useValueDocumentation.md` (§5.8 / P14):

- **One store** (`appStore.js`) created once at bootstrap, passed as a prop.
  - `state`: `View` (`"WELCOME" | "CODE" | "SESSION"`), `Message`,
    `IsConnecting`, `IsZoomed`, `KeyboardOpen`.
  - `refs`: `screen`, `code`, `password`, `typing`, `guide`, `session`, `keys`
    (kept as one nested object, never spread).
- **View switching lives only in `page.js`** — sections are passive content:
  `View.render(view => [(view == "X" && Section(store)), ...])`.
- **Controllers** (like `createDesktopController`) receive `{state, refs}`,
  own all server/protocol interaction, and mutate state through the store's
  `useValue`s; they never touch the DOM except through refs.
- Form submits are attached manually in `onLoad` (`attachPasswordSubmit` /
  `attachCodeSubmit`) because only `click`/`change` are wired by the tag helpers.
- All static assets are read into memory at startup and served by **exact URL**
  (no filesystem path resolution). New files under `public/js/` are picked up
  automatically by the recursive scan in `gateway.js`; anything outside that
  needs a new `asset()` line.

## 5. Invariants to preserve

1. **Never run as root**; refuse Wayland; refuse non-TTY stdout (code stays on
   screen only). All enforced in `server.js` §1.
2. The VNC socket must stay a Unix-domain file, owner-only (`umask 0o077`);
   its permissions are re-verified before serving.
3. The gateway trusts **only** the Tailscale identity header + exact MagicDNS
   `Host` + exact `Origin`. Keep every new endpoint behind `allowed(req)` and
   the origin check.
4. All credential comparisons are constant-time (`timingSafeEqual`).
5. Exactly one viewer: a second pairing while `active` gets 409.
6. The password cache is **one entry, in-memory only** — never persisted by
   this project. `.env` merely seeds it at startup.
7. Sections never decide their own visibility; the switcher is `page.js`'s job.
8. Keep `refs` nested (never `...refs` into a store) — see docs P13/§5.6.

## 6. Commands

- `npm start` — `sudo -v`, then runs `node server.js` and
  `sudo -n tailscale serve 4317` concurrently. Prints the access code; Enter
  clears the terminal; Ctrl+C tears everything down.
- `npm test` — `node --test` (gateway protocol tests).
- Frontend files are served as ES modules; no bundler, no build step.