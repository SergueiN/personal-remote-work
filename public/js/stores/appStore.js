import {useValue} from '../util/useValue.js';
import {useRef} from '../util/buildUI.js';
import {createDesktopController} from '../vnc/desktop.js';
import {loadJSON, saveJSON} from '../util/storage.js';
import KeyTable from '/vnc/core/input/keysym.js';

// On-screen keyboard opacity is 5–100%; anything outside that range (or
// unparseable) falls back to 100%.
const clampOpacity = (pct) => Math.min(Math.max(Math.round(Number(pct) || 100), 5), 100);

// Single, long-lived store for the whole app (created once at bootstrap).
// Reactive state lives in useValue objects; DOM handles in useRef holders.
export const MakeAppStore = () => {
    const state = {
        View: useValue("WELCOME"),        // "WELCOME" | "CODE" | "SESSION"
        Message: useValue(""),              // status line under the pair form
        IsConnecting: useValue(false),    // disables the Connect button
        // Widget toggles shown in the settings popup. `keyboard` is persisted
        // (mint.keyboardWidgetOn) so the floating button survives reloads;
        // mouseButtons/fps stay in-memory only until those widgets exist.
        Widgets: useValue({keyboard: loadJSON('keyboardWidgetOn', false), mouseButtons: false, fps: false}),
        // On-screen keyboard:
        KeyboardOpen: useValue(false),   // keyboard overlay visible
        // Derived: the floating keyboard button is visible only while its widget
        // toggle is on AND the keyboard itself is closed. Synced by toggleWidget
        // / openKeyboard / closeKeyboard (one region subscribes to one value).
        KeyboardButtonVisible: useValue(loadJSON('keyboardWidgetOn', false)),
        FnOn: useValue(false),           // Fn latch: ` -> Esc, number row -> F1..F12
        NumpadOpen: useValue(false),     // Layout B (nav cluster + numpad) visible
        NumLock: useValue(true),          // num-lock indicator state, on by default
        CapsOn: useValue(false),          // caps-lock indicator state, off by default
        // Opacity of the on-screen keyboard overlay (5–100%), persisted
        // (mint.keyboardOpacity). Reset to 100% whenever the keyboard widget
        // toggle is switched off in settings.
        KeyboardOpacity: useValue(clampOpacity(loadJSON('keyboardOpacity', 100))),
        // Local mirror of what the user types with the on-screen keyboard:
        // {text, cursor}. Letters/digits/punctuation/space insert their
        // effective character (Caps+Shift decide letter case, exactly like a
        // textbox), Enter inserts the glyph ↵, Backspace/Delete/arrows move or
        // erase around the fake cursor. Cleared when the keyboard closes.
        TypedBuffer: useValue({text: '', cursor: 0}),
        // Modifier keys held on the remote desktop (Shift/Ctrl/Alt/Win are
        // toggles: first tap sends key-down, second tap sends key-up).
        // Map<X11 keysym (number), DOM code (string)>. Replaced with a new
        // Map on every change so the view regions re-render.
        HeldModifiers: useValue(new Map()),
    };

    // Touch long-press (right-click) time in ms, from the server's /config.js
    // (MINT_RIGHT_CLICK_HOLD in .env); 900 ms when unset.
    const hold = window.MINT_CONFIG?.rightClickHoldMs;
    const rightClickHoldMs = Number.isFinite(hold) && hold >= 0 ? hold : 900;

    // Drawn cursor size in remote-desktop pixels, from the server's /config.js
    // (MINT_CURSOR_SIZE in .env); 32 when unset. The cursor canvas is scaled
    // to cursorSize * view scale, so it looks like an N-px cursor on the
    // remote monitor and zooms proportionally with the view.
    const cursor = window.MINT_CONFIG?.cursorSize;
    const cursorSize = Number.isFinite(cursor) && cursor > 0 ? cursor : 32;

    const refs = {
        screen: useRef(null),          // #screen — the element the RFB client paints into
        code: useRef(null),            // #code — access-code input (CODE page)
        password: useRef(null),        // #password — password input (WELCOME and CODE pages)
        session: useRef(null),          // #session section (viewport sizing)
        settingsButton: useRef(null),  // floating gear button (SESSION)
        settingsDialog: useRef(null),  // <dialog id="settings"> (SESSION)
        keyboardButton: useRef(null),  // floating keyboard button (SESSION)
        keyboardOverlay: useRef(null), // #onScreenKeyboard overlay (SESSION)
    };

    const desktop = createDesktopController({state, refs, rightClickHoldMs, cursorSize});

    // Keeps KeyboardButtonVisible = Widgets.keyboard && !KeyboardOpen.
    const syncKeyboardButton = () =>
        state.KeyboardButtonVisible.set(state.Widgets.get().keyboard && !state.KeyboardOpen.get());

    // Pushes the current keyboard opacity onto the overlay element (no-op
    // while the keyboard is closed — the ref then points at a detached node).
    const applyKeyboardOpacity = () => {
        const overlay = refs.keyboardOverlay.current;
        if (overlay) overlay.style.opacity = state.KeyboardOpacity.get() / 100;
    };

    // Send the key-up for one held modifier and drop it from the held set.
    const releaseModifier = (keysym) => {
        const held = state.HeldModifiers.get();
        if (!held.has(keysym)) return;
        const code = held.get(keysym);
        const next = new Map(held);
        next.delete(keysym);
        desktop.sendKey(keysym, code, false);
        state.HeldModifiers.set(next);
    };

    // --- Typed-text mirror box (local only; never sent to the remote) ---
    const EMPTY_TYPED = {text: '', cursor: 0};
    const setTyped = (fn) => state.TypedBuffer.set(fn(state.TypedBuffer.get()));

    // Send key-ups for every held modifier and clear the set.
    const releaseHeldModifiers = () => {
        const held = state.HeldModifiers.get();
        if (held.size === 0) return;
        for (const [keysym, code] of held) desktop.sendKey(keysym, code, false);
        state.HeldModifiers.set(new Map());
    };

    return {
        state,   // reactive useValue values only
        refs,    // DOM handles, kept as one nested object (never spread)
        ...desktop,
        toggleWidget: (key) => {
            const next = {...state.Widgets.get(), [key]: !state.Widgets.get()[key]};
            state.Widgets.set(next);
            // Only the keyboard toggle is persisted; mouseButtons/fps stay in-memory.
            if (key === 'keyboard') {
                saveJSON('keyboardWidgetOn', next.keyboard);
                syncKeyboardButton();
                // Toggling the keyboard widget off restores 100% opacity.
                if (!next.keyboard) {
                    saveJSON('keyboardOpacity', 100);
                    state.KeyboardOpacity.set(100);
                    applyKeyboardOpacity();
                }
            }
        },
        // Slider action (Layout B): clamp to 5–100, persist, apply to the overlay.
        setKeyboardOpacity: (pct) => {
            const next = clampOpacity(pct);
            state.KeyboardOpacity.set(next);
            saveJSON('keyboardOpacity', next);
            applyKeyboardOpacity();
        },
        // --- On-screen keyboard ---
        openKeyboard: () => {
            state.KeyboardOpen.set(true);
            syncKeyboardButton();
        },
        closeKeyboard: () => {
            state.KeyboardOpen.set(false);
            state.FnOn.set(false);
            state.NumpadOpen.set(false);
            state.TypedBuffer.set(EMPTY_TYPED);
            releaseHeldModifiers();
            syncKeyboardButton();
        },
        releaseHeldModifiers,
        // Tap a normal key: send a key-down + key-up pair to the remote.
        pressKey: (keysym, code) => desktop.sendKey(keysym, code),
        // --- Typed-text mirror box actions (see TypedBuffer state) ---
        // Insert one character at the fake cursor and advance it.
        typeChar: (ch) => setTyped(({text, cursor}) =>
            ({text: text.slice(0, cursor) + ch + text.slice(cursor), cursor: cursor + 1})),
        // Backspace: remove the character before the cursor (no-op at 0).
        typeBackspace: () => setTyped(({text, cursor}) =>
            cursor === 0 ? {text, cursor} : {text: text.slice(0, cursor - 1) + text.slice(cursor), cursor: cursor - 1}),
        // Delete: remove the character at the cursor (no-op at the end).
        typeDelete: () => setTyped(({text, cursor}) =>
            cursor === text.length ? {text, cursor} : {text: text.slice(0, cursor) + text.slice(cursor + 1), cursor}),
        // Move the fake cursor by delta, clamped to [0, text.length].
        moveTypedCursor: (delta) => setTyped(({text, cursor}) =>
            ({text, cursor: Math.min(Math.max(cursor + delta, 0), text.length)})),
        // Clear button: empty text, cursor back to 0.
        clearTypedBuffer: () => state.TypedBuffer.set(EMPTY_TYPED),
        // Toggle a modifier (Shift/Ctrl/Alt/Win): first tap sends key-down,
        // second tap sends key-up. Never auto-released (sticky by design).
        toggleModifier: (keysym, code) => {
            const held = new Map(state.HeldModifiers.get());
            if (held.has(keysym)) {
                desktop.sendKey(keysym, code, false);
                held.delete(keysym);
            } else {
                desktop.sendKey(keysym, code, true);
                held.set(keysym, code);
            }
            state.HeldModifiers.set(held);
        },
        // Fn is never sent to the remote; it only relabels Layout A. When Fn
        // turns on, the Win key stops being a toggle (it becomes the layout
        // switch), so a held Win modifier is released.
        toggleFn: () => {
            const next = !state.FnOn.get();
            state.FnOn.set(next);
            if (next) releaseModifier(KeyTable.XK_Super_L);
        },
        openNumpadLayout: () => state.NumpadOpen.set(true),
        backToDefaultLayout: () => {
            state.NumpadOpen.set(false);
            state.FnOn.set(false);
        },
        // NumLock: send the keysym tap (the remote toggles its own state) and
        // flip the local indicator.
        toggleNumLock: () => {
            desktop.sendKey(KeyTable.XK_Num_Lock, 'NumLock');
            state.NumLock.set(!state.NumLock.get());
        },
        // CapsLock: send the keysym tap (the remote toggles its own state) and
        // flip the local indicator. While CapsOn, character keys send their
        // uppercase keysym so the remote's XkbKeysymToKeycode lookup matches
        // the remote's active CapsLock state (same reason as the Shift fix —
        // see docs/project.md "Shifted typing").
        toggleCaps: () => {
            desktop.sendKey(KeyTable.XK_Caps_Lock, 'CapsLock');
            state.CapsOn.set(!state.CapsOn.get());
        },
        showCodePage: () => state.View.set("CODE"),
    };
};