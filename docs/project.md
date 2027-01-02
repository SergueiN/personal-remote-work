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
| `gateway.js` | HTTP + WebSocket server. Static-asset lookup table, `POST /pair` auth, WebSocket upgrade gating, byte bridge. Exports `gateway({host, login, code, password, rightClickHoldMs, cursorSize, openDesktop, onStatus})`; generates the `/config.js` client config from `rightClickHoldMs` + `cursorSize`. |
| `gateway.test.js` | `node --test` suite covering the pair protocol, rate limits, password cache rules, ticket/upgrade gating, duplex transport. |
| `public/index.html` | Single page; mounts the app into `<div id="app">` via `/app.js` (ES module). |
| `public/app.js` | Bootstrap: imports `PageLayout` and mounts it. |
| `public/style.css` | All styles. ID-based selectors (`#welcome`, `#pair`, `#connect`, `#code`, `#password`, `#toCodePage`, `#session`, `#screen`, `#keys`, `#typing`). |
| `public/js/components/page.js` | Outermost component. Creates the one app store and owns the **page-level view switcher** (`View.render` → WELCOME / CODE / SESSION). |
| `public/js/components/welcome.js` | Default screen: password form + always-visible "Use the 12-digit access code instead" button. Exports `BRAND_SVG` (reused by codePage). |
| `public/js/components/codePage.js` | Code screen: 12-digit code input + optional new-password box. |
| `public/js/components/session.js` | Live session screen (viewport + floating settings gear / widget-picker dialog). |
| `public/js/components/settings.js` | Session-only floating gear button (tap = open popup, drag = reposition, position persisted) + widget-picker `<dialog>` with widget toggles and the red "End Connection" button. |
| `public/js/components/keyboard.js` | Session on-screen keyboard: floating keyboard button (tap = open, drag = reposition, position persisted, visible while the `keyboard` widget toggle is on) + bottom keyboard overlay with two layouts (see §4). Keys send X11 keysyms to the remote via the desktop controller; Shift/Ctrl/Alt/Win are sticky toggles (the real Shift modifier is sent to the remote; while it is held, character keys are relabeled to their shifted glyphs and the keysym sent on the wire becomes the shifted glyph's keysym — see §4), Caps is a latch (the real CapsLock toggle is sent to the remote; while it is on, letters send their uppercase keysym so the remote's lookup matches — see §4), Fn sends nothing. The old right Ctrl key was replaced by a temporary-hide key (eye icon): holding it sets the overlay to visibility hidden, releasing restores it. |
| `public/js/stores/appStore.js` | The single long-lived app store (`MakeAppStore`): reactive state under `state`, DOM handles under `refs`, controller actions spread in, plus `toggleWidget` / `showCodePage`. |
| `public/js/vnc/desktop.js` | `createDesktopController({state, refs, rightClickHoldMs, cursorSize})` — owns the RFB connection, pairing fetches, key/text sending, viewport sizing. The only module that talks to the server auth endpoint. |
| `public/js/vnc/touchNav.js` | `createTouchNavigator({getRemote, holdMs})` — the session-screen touch gesture layer: whole screen as a trackpad, tap/hold clicks, pinch zoom with cursor-anchored viewport (see §4). |
| `public/js/util/` | `useValue.js`, `buildUI.js` (the UI framework — see `useValueDocumentation.md`), `api.js`, `scriptLoader.js`, `storage.js` (namespaced `mint.*` localStorage helper for persisted client settings). |
| `.env` | Optional, gitignored. `MINT_PASSWORD=<pw>` seeds the in-memory password cache at startup; `MINT_RIGHT_CLICK_HOLD=<seconds>` (default 0.9) sets the touch long-press time for a right-click; `MINT_CURSOR_SIZE=<remote px>` (default 32) sets the drawn cursor size in remote-desktop pixels. |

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
    `IsConnecting`, `Widgets` (`{keyboard, mouseButtons, fps}` — toggles shown
    in the session settings popup; only `keyboard` is persisted and implemented
    (keyboard keys send real key events, see below; mouseButtons/fps stay inert
    by design), plus the on-screen keyboard state: `KeyboardOpen`,
    `KeyboardButtonVisible` (derived:
    `Widgets.keyboard && !KeyboardOpen`, synced by the store actions), `FnOn`,
    `NumpadOpen`, `NumLock`, `CapsOn`, `KeyboardOpacity` (5–100%, persisted as
    `mint.keyboardOpacity`, reset to 100 when the keyboard widget toggle is
    switched off), `TypedBuffer` (`{text, cursor}` — the local typed-text
    mirror box shown above the keyboard layouts; cleared when the keyboard
    closes), `HeldModifiers` (`Map<X11 keysym, DOM code>` of
    the modifier keys currently held on the remote; toggled by the
    Shift/Ctrl/Alt/Win keys, cleared when the keyboard closes or the session
    ends).
  - `rightClickHoldMs` and `cursorSize` are read from `window.MINT_CONFIG` (served by the
    gateway as the generated `/config.js`, sourced from the `.env` value,
    default 900 ms) and passed into the desktop controller.
  - `refs`: `screen`, `code`, `password`, `session`, `settingsButton`,
    `settingsDialog` (kept as one nested object, never spread).
- **View switching lives only in `page.js`** — sections are passive content:
  `View.render(view => [(view == "X" && Section(store)), ...])`.
- **Controllers** (like `createDesktopController`) receive `{state, refs}`,
  own all server/protocol interaction, and mutate state through the store's
  `useValue`s; they never touch the DOM except through refs.
- Form submits are attached manually in `onLoad` (`attachPasswordSubmit` /
  `attachCodeSubmit`) because only `click`/`change` are wired by the tag
  helpers. The floating gear button's tap-vs-drag gesture (`settings.js`)
  likewise attaches raw pointer events from `onLoad`; its position persists
  in localStorage (`mint.settingsButtonPos` via `util/storage.js`).

### On-screen keyboard (`keyboard.js`)

The `keyboard` widget toggle (persisted, `mint.keyboardWidgetOn`) shows a
floating keyboard button (same drag/tap gesture + persisted position as the
gear, default top-left). Tapping it opens a fixed bottom overlay on top of
the remote viewport; the button disappears while the keyboard is open and
comes back on close. A one-line **typed-text mirror box** (`#kbdTypedBox`,
first row of the overlay, hidden together with it by the temporary-hide eye
key) echoes locally what is typed: letters/digits/punctuation/space insert
their effective character (letter case follows `shiftOn !== capsOn`, the same
rule as the wire keysym; Shift relabels digits/punctuation to their US shifted
glyph), Enter (both layouts) inserts the glyph `↵`, Tab/Backspace/Delete/
←/→/Fn-relabeled F-keys insert nothing — Backspace removes the character
before the fake cursor, Layout B's Del removes the character at it, and the
arrow keys move the cursor (clamped to the text). A Clear button on the right
empties the box and resets the cursor. The cursor is a thin mint bar that
blinks (CSS) and scrolls itself into view; typed text is escaped before it is
drawn (the box renders via innerHTML). The buffer lives in `state.TypedBuffer`
(one object value, so a single `set()` rebuilds the box region once) and is
cleared by `closeKeyboard`. Keys send X11 keysyms to the remote desktop through
desktop.js's `sendKey` (noVNC `RFB.sendKey`): a normal-key tap sends a
key-down + key-up pair; while Fn is on, the relabeled keys send their Fn
symbol (Esc, F1–F12). **Shift, Ctrl, Alt and Win are sticky toggles** — the
first tap sends key-down, the second tap sends key-up (never auto-released),
and held keys are highlighted via `aria-pressed` (`HeldModifiers` state).
The Win key is a toggle only while Fn is off; while Fn is on it is just the
layout-switch button (a held Win modifier is released when Fn turns on). The
Fn key itself never sends anything, and closing the keyboard (or ending the
session) sends key-ups for all held modifiers so the remote is never left
with a key held down.

Two layouts, switched by state (not by DOM visibility tricks):

- **Layout A (default)** — desktop US layout, five rows (backtick/number row
  → main block → Shift row with ↑ → Ctrl/Fn/Win/Alt + space + Alt + temporary-hide (eye icon) + close + arrows). **Temporary-hide key (eye icon, where the right Ctrl used to be)**: it sends nothing; while the pointer is held on it the whole overlay gets `visibility: hidden`, and on release (window-level pointerup/pointercancel) it's visible again. **Fn is a latch**: while on, the backtick key is relabeled Esc,
  the number row becomes F1–F12 (`-` = F11, `=` = F12), Fn is highlighted
  (aria-pressed) and the Win key turns from the Windows flag into a
  layout/grid glyph. Toggling Fn off reverts everything. **While the Shift
  toggle is held**, character keys are relabeled to their US shifted glyphs
  (digits → `~!@#$%^&*()_+`, letters → uppercase, punctuation → `{ } | : " < >
  ?`). While Shift is held, character keys also send the **shifted-glyph
  keysym** on the wire (letters → `XK_A`–`XK_Z`, digits/punctuation → the
  symbol's keysym, e.g. `1` → `XK_exclam`), not just the visual label —
  see "Shifted typing" below for why. The real Shift modifier is still held
  on the remote (sticky toggle), so remote behavior is unchanged. **Fn
  takes priority**: keys that carry an Fn label (backtick, number row) keep
  their Esc/F1–F12 labels even when Shift is held; Shift only relabels the
  other character keys. **Caps is a latch** (highlighted via `aria-pressed`
  while on, state in `CapsOn`): tapping it sends the real `XK_Caps_Lock`
  toggle to the remote, which flips the remote's own CapsLock state. While
  `CapsOn`, letter keys send their **uppercase keysym** on the wire (the
  effective case is `shiftOn !== capsOn`, exactly like a real keyboard:
  Caps on + Shift held yields lowercase) so the remote's
  `XkbKeysymToKeycode` lookup matches its current modifier state — without
  this, typing a letter after Caps produces `Failure adding new keysym`
  (same root cause as the Shift fix, see below). Digits/punctuation are not
  affected by CapsLock and keep their normal behavior.
- **Layout B** — opened by pressing the grid-glyph Win key (only exists while
  Fn is on); it **replaces** Layout A entirely: a top row of three buttons
  (PrtSc — inert, keyboard glyph → back to Layout A with Fn off, ✕ → close
  keyboard), then the nav cluster (Ins/Del/Home/End/PgUp/PgDn, left) and the
  standard 5-row numpad (right, NumLock on by default and tappable), and a
  horizontal opacity slider (`<input type="range">`, 5–100%) under the nav
  cluster column (directly under PgUp/PgDn, exactly as wide as the nav group)
  that sets the overlay's CSS opacity (persisted, see below).

The slider writes through `store.setKeyboardOpacity` (clamped 5–100, saved to
`mint.keyboardOpacity`, applied to `#onScreenKeyboard` via
`refs.keyboardOverlay`); toggling the keyboard widget off in settings resets
the persisted value and the overlay to 100%.

Closing the keyboard (either ✕) always resets to the default state (Fn off,
Layout A); the keyboard never auto-opens after a reload.

**Shifted typing (why the wire keysym changes while Shift is held):**
TigerVNC's x0vncserver (`X0tigervnc` 1.13.1,
`unix/x0vncserver/XDesktop.cxx`) resolves every incoming keysym to an X11
keycode via `XkbKeysymToKeycode`, which translates each keycode using the
*current* modifier state of the remote session. With the sticky Shift toggle
holding `Shift_L` on the remote, that state includes `ShiftMask`, so the
`p` keycode translates to `P` — the lowercase keysym `p` that noVNC would
send never matches, and x0vncserver falls back to `addKeysym()`, which
**rewrites the entire XKB keymap on every keystroke** (slow typing) and logs
`Added unknown keysym p to keycode 168`. Sending the shifted-glyph keysym
(`XK_P` for `p`, `XK_exclam` for `1`, …) while Shift is held makes the
lookup match the held state, so it succeeds immediately; unshifted keys keep
sending their base keysym. The real Shift modifier is still held on the
remote, so what the remote produces is unchanged.

**CapsLock typing (same mechanism):** the on-screen Caps key sends the real
`XK_Caps_Lock` tap, so the remote's CapsLock state toggles for real. With
CapsLock active on the remote, the letter keys' first level *is* the
uppercase glyph, so an incoming lowercase keysym (`0x61` = `a`) can never
resolve and x0vncserver falls into `addKeysym` — which fails with
`Failure adding new keysym 0x61` once no free keycodes remain. The fix is
the same as for Shift: while the local `CapsOn` latch is on, letter keys
send the uppercase keysym (`XK_A`–`XK_Z`), matching the remote's state.
With Caps on **and** the Shift toggle held, letters send the lowercase keysym
again (effective case = `shiftOn !== capsOn`), mirroring a real keyboard.

### Touch navigation model (`touchNav.js`)

The whole `#screen` is a trackpad. One-finger slide moves the remote cursor
relatively (cursor tracks the finger 1:1 on the phone screen); tap = left
click; hold in one spot (`holdMs`, default 900 ms) = right click; two-finger
pinch = zoom, clamped to `[1, 8]` (1 = whole remote screen visible).

**Zoom anchoring** keeps the viewport window centered on the cursor, clamped so
the window never extends beyond the remote screen: viewport origin =
`clamp(cursor - visibleSize/2, 0, remoteSize - visibleSize)`. While the cursor
is away from the edges the view follows it centered; when the cursor reaches an
edge/corner the clamp pins the window's edge/corner there and the view stops
following the cursor. As the cursor moves, the viewport follows via the same
rule (panning is implicit; there is no separate pan gesture).

Implementation notes (this module intentionally uses noVNC 1.7 internals):

- Touch events are intercepted in the **capture phase on `#screen`** with
  `preventDefault()` + `stopPropagation()`, so noVNC's canvas-level mouse /
  touch / gesture handlers never see touch input. A real mouse still uses
  noVNC's handlers unchanged.
- `rfb.scaleViewport` stays **false** and `rfb.clipViewport` **true**; the
  navigator owns the display state: `display.scale = fitScale * zoom`,
  viewport size = visible remote region, viewport position = the anchor rule.
- noVNC resets scale/viewport on every `#screen` resize (rotation, soft
  keyboard) inside one rAF (`_updateClip` + `_updateScale`); the navigator
  wraps both instance methods so its view state is restored synchronously.
- Pointer input is sent via `remote._sendMouse()`; the noVNC dot cursor is
  kept in sync through `remote._cursor.move()` (no-op on desktop browsers,
  where the CSS cursor is used instead). The dot is positioned relative to
  **noVNC's canvas rect**, not `#screen`'s: RFB wraps the canvas in a
  flex-centered div and the Display clamps the viewport to the framebuffer, so
  on a portrait phone viewing a landscape remote the canvas is letterboxed
  (vertically centered) inside `#screen`.
- The **drawn cursor size** (`.env MINT_CURSOR_SIZE`, remote-desktop pixels,
  default 32) is applied by CSS-scaling noVNC's cursor canvas to
  `cursorSize × display.scale` px, so it looks like an N-px cursor on the
  remote monitor and zooms proportionally with the view. The navigator wraps
  `Cursor.change` per connection (server cursor-shape messages rewrite the
  canvas bitmap) and re-syncs in `applyView`; noVNC's 3×3 dot and the empty
  canvas keep their natural size.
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
9. Touch input on the session screen is owned exclusively by `touchNav.js`
   (capture-phase interception); noVNC's own touch handling stays dormant and
   `rfb.scaleViewport` must stay false — the navigator drives scale + viewport.
10. Client gesture tuning (`rightClickHoldMs`, `cursorSize`) flows `.env` →
    `server.js` → `gateway()` → generated `/config.js` (`window.MINT_CONFIG`)
    → store → desktop controller → touch navigator.
11. Persisted client settings go through `public/js/util/storage.js`
    (namespaced `mint.*`, JSON, best-effort): the floating gear button's
    position (`mint.settingsButtonPos`), the floating keyboard button's
    position (`mint.keyboardButtonPos`), the keyboard widget toggle
    (`mint.keyboardWidgetOn`) and the on-screen keyboard opacity
    (`mint.keyboardOpacity`, 5–100, reset to 100 when the widget toggle is
    switched off). The mouseButtons/fps widget toggles remain
    in-memory only until those widgets exist.

## 6. Commands

- `npm start` — `sudo -v`, then runs `node server.js` and
  `sudo -n tailscale serve 4317` concurrently. Prints the access code; Enter
  clears the terminal; Ctrl+C tears everything down.
- `npm test` — `node --test` (gateway protocol tests).
- Frontend files are served as ES modules; no bundler, no build step.