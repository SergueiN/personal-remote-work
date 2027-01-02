import {_button, _div, _input, _span, useRef} from '../util/buildUI.js';
import {loadJSON, saveJSON} from '../util/storage.js';
import KeyTable from '/vnc/core/input/keysym.js';

// ---------------------------------------------------------------------------
// Key → wire mapping. Every key on the overlay resolves to an X11 keysym plus
// the DOM `code` string noVNC uses for scancode lookup (scancodes only matter
// for QEMU-extended-key-event servers; TigerVNC uses the keysym). Fn and the
// close button and the temporary-hide key send nothing.
// ---------------------------------------------------------------------------

// DOM code + noVNC keysym name for punctuation keys (letters/digits follow
// KeyA–KeyZ / Digit0–9 and XK_a–z / XK_0–9). noVNC names the punctuation
// keysyms by word, not by the character (XK_minus, not 'XK_-'), so they need
// an explicit mapping — KeyTable['XK_' + char] would be undefined.
const CHAR_KEYS = {
    '`': ['Backquote', 'XK_grave'],
    '-': ['Minus', 'XK_minus'],
    '=': ['Equal', 'XK_equal'],
    '[': ['BracketLeft', 'XK_bracketleft'],
    ']': ['BracketRight', 'XK_bracketright'],
    '\\': ['Backslash', 'XK_backslash'],
    ';': ['Semicolon', 'XK_semicolon'],
    "'": ['Quote', 'XK_apostrophe'],
    ',': ['Comma', 'XK_comma'],
    '.': ['Period', 'XK_period'],
    '/': ['Slash', 'XK_slash'],
};

// US shifted characters: what the remote produces for these keys while the
// on-screen Shift toggle is held. Letters uppercase; keys without a shift
// variant (⌫, Tab, Enter, arrows, …) pass through unchanged.
const SHIFT_CHARS = {
    '`': '~', '-': '_', '=': '+',
    '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^',
    '7': '&', '8': '*', '9': '(', '0': ')',
    '[': '{', ']': '}', '\\': '|', ';': ':', '\'': '"',
    ',': '<', '.': '>', '/': '?',
};
const shiftLabel = (label) =>
    SHIFT_CHARS[label] != null ? SHIFT_CHARS[label]
    : /^[a-z]$/.test(label) ? label.toUpperCase()
    : label;

// Typed-text mirror box helpers.
// The box is a local mirror of what a textbox would show: letters follow the
// effective case (shiftOn !== capsOn, exactly like the wire keysym), digits/
// punctuation follow the Shift toggle. Returns null for keys that insert
// nothing; the caller filters out Fn-relabeled keys and the named keys that
// act on the box (Backspace/Delete/arrows/Enter/Tab) separately.
const typedTextFor = (ch, shiftOn, capsOn) => {
    if (ch.length !== 1) return null;
    if (/[a-z]/.test(ch)) return shiftOn !== capsOn ? ch.toUpperCase() : ch;
    if (shiftOn && SHIFT_CHARS[ch] != null) return SHIFT_CHARS[ch];
    return ch;
};

// The box draws text via innerHTML (buildUI string-child path), so typed
// <, > and & must be escaped or they would parse as markup.
const escapeHtml = (s) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// DOM code of a single-character key (the physical key; Shift never changes
// it — a real keyboard sends the same code shifted or not).
const charKeyCode = (ch) =>
    /[a-z]/.test(ch) ? 'Key' + ch.toUpperCase()
    : /[0-9]/.test(ch) ? 'Digit' + ch
    : CHAR_KEYS[ch][0];

// Shifted-glyph keysyms: while the on-screen Shift toggle is held, character
// keys send the keysym of their US shifted glyph instead of the base keysym
// (letters → XK_A–XK_Z, handled in resolveCharKey; digits/punctuation → the
// symbol's keysym, mapped here).
// This is what keeps shifted typing fast on the remote: TigerVNC's
// x0vncserver resolves an incoming keysym against the *current* modifier
// state (XkbKeysymToKeycode), so with the sticky Shift held on the remote a
// lowercase keysym like 'j' can never match — every keystroke would then
// fall into addKeysym, which rewrites the whole XKB keymap (or fails once
// no free keycodes are left: "Could not map key event" + nothing appears).
// Sending the shifted keysym matches the held state, so the lookup succeeds.
// The real Shift modifier is still held on the remote, so remote behavior is
// unchanged. Keys without a shift variant pass through unchanged.
const SHIFT_KEYSYM_NAMES = {
    '`': 'XK_asciitilde', '-': 'XK_underscore', '=': 'XK_plus',
    '1': 'XK_exclam', '2': 'XK_at', '3': 'XK_numbersign', '4': 'XK_dollar',
    '5': 'XK_percent', '6': 'XK_asciicircum', '7': 'XK_ampersand',
    '8': 'XK_asterisk', '9': 'XK_parenleft', '0': 'XK_parenright',
    '[': 'XK_braceleft', ']': 'XK_braceright', '\\': 'XK_bar',
    ';': 'XK_colon', '\'': 'XK_quotedbl', ',': 'XK_less', '.': 'XK_greater',
    '/': 'XK_question',
};

// Single-character key → [DOM code, X11 keysym]. While the Shift toggle is
// held, character keys send their shifted-glyph keysym (letters → XK_A–
// XK_Z, digits/punctuation → SHIFT_KEYSYM_NAMES); the DOM code stays the
// physical key either way.
//
// capsOn participates for letters only: the effective case is
// shiftOn !== capsOn, exactly like a real keyboard (Caps on + Shift held
// yields lowercase). The wire keysym must match the remote's modifier state
// (see docs/project.md "Shifted typing"): with CapsLock active on the
// remote, a lowercase letter keysym can never resolve (the key now maps to
// the uppercase glyph), so while Caps is on letters send their uppercase
// keysym, and with Caps on + Shift held they send lowercase again.
const resolveCharKey = (ch, shiftOn, capsOn) => {
    if (/[a-z]/.test(ch)) {
        const upper = shiftOn !== capsOn;
        return ['Key' + ch.toUpperCase(), KeyTable['XK_' + (upper ? ch.toUpperCase() : ch)]];
    }
    if (shiftOn && SHIFT_KEYSYM_NAMES[ch] != null)
        return [charKeyCode(ch), KeyTable[SHIFT_KEYSYM_NAMES[ch]]];
    if (/[0-9]/.test(ch)) return ['Digit' + ch, KeyTable['XK_' + ch]];
    const [code, keysymName] = CHAR_KEYS[ch];
    return [code, KeyTable[keysymName]];
};

// Named keys → [DOM code, X11 keysym].
const NAMED_KEYS = {
    backspace: ['Backspace', KeyTable.XK_BackSpace],
    tab: ['Tab', KeyTable.XK_Tab],
    caps: ['CapsLock', KeyTable.XK_Caps_Lock],
    shift: ['ShiftLeft', KeyTable.XK_Shift_L],
    ctrl: ['ControlLeft', KeyTable.XK_Control_L],
    alt: ['AltLeft', KeyTable.XK_Alt_L],
    win: ['MetaLeft', KeyTable.XK_Super_L],
    space: ['Space', KeyTable.XK_space],
    enter: ['Enter', KeyTable.XK_Return],
    up: ['ArrowUp', KeyTable.XK_Up],
    down: ['ArrowDown', KeyTable.XK_Down],
    left: ['ArrowLeft', KeyTable.XK_Left],
    right: ['ArrowRight', KeyTable.XK_Right],
    numlock: ['NumLock', KeyTable.XK_Num_Lock],
    prtsc: ['PrintScreen', KeyTable.XK_Print],
    insert: ['Insert', KeyTable.XK_Insert],
    del: ['Delete', KeyTable.XK_Delete],
    home: ['Home', KeyTable.XK_Home],
    end: ['End', KeyTable.XK_End],
    pageup: ['PageUp', KeyTable.XK_Page_Up],
    pagedown: ['PageDown', KeyTable.XK_Page_Down],
};

// Numpad keys use the keypad keysyms/codes, so the remote sees exactly what a
// physical number pad sends (NumLock state decides what they produce).
const NUMPAD_KEYS = {
    '/': ['NumpadDivide', KeyTable.XK_KP_Divide],
    '*': ['NumpadMultiply', KeyTable.XK_KP_Multiply],
    '-': ['NumpadSubtract', KeyTable.XK_KP_Subtract],
    '+': ['NumpadAdd', KeyTable.XK_KP_Add],
    '.': ['NumpadDecimal', KeyTable.XK_KP_Decimal],
    enter: ['NumpadEnter', KeyTable.XK_KP_Enter],
};

const resolveNumpadKey = (key) =>
    /^[0-9]$/.test(key) ? ['Numpad' + key, KeyTable['XK_KP_' + key]] : NUMPAD_KEYS[key];

// Layout A key def → [DOM code, X11 keysym]. While Fn is on, the relabeled
// keys send their Fn symbol (Esc, F1..F12); the Fn key itself is never sent.
// While the Shift toggle is held, character keys send their shifted-glyph
// keysym (see SHIFT_KEYSYM_NAMES); while CapsLock is on, letters send their
// uppercase keysym (effective case = shiftOn !== capsOn).
const resolveAKey = (def, fnOn, shiftOn, capsOn) => {
    if (fnOn && def.fn != null) {
        return def.fn === 'Esc' ? ['Escape', KeyTable.XK_Escape]
                                : [def.fn, KeyTable['XK_' + def.fn]];
    }
    return def.key.length === 1 ? resolveCharKey(def.key, shiftOn, capsOn)
                                : NAMED_KEYS[def.key];
};

// Modifier keys (Shift/Ctrl/Alt/Win) are toggles: tap 1 sends key-down, tap 2
// sends key-up, and the key stays highlighted (aria-pressed) while held on the
// remote. The held set lives in store.state.HeldModifiers, so each modifier
// button gets its own tiny display:contents region.
const HeldModifierKey = (store, def, children) => {
    const [code, keysym] = NAMED_KEYS[def.key];
    return _div({class: 'kbd-slot'}, [
        store.state.HeldModifiers.render((held) => _button({
            class: 'kbd-key',
            'aria-pressed': String(held.has(keysym)),
            onClick: () => store.toggleModifier(keysym, code),
        }, children)),
    ]);
};

// Temporary-hide key (eye icon): while the pointer is held on it, the whole
// keyboard overlay is hidden (visibility:hidden); on release it's visible
// again. pointerdown/pointerup are attached from onLoad (the tag helpers only
// wire click/change, docs P3). Each rebuild creates a fresh element + ref, so
// listeners never double up; the release listeners are window-level and removed
// after each press, so the keyboard also reappears when the finger slides off
// the key before lifting.
const HoldToHideKey = (store) => {
    const btnRef = useRef(null);
    return _button({
        class: 'kbd-key',
        'aria-label': 'Hold to hide keyboard',
        ref: btnRef,
        onLoad: () => {
            const btn = btnRef.current;
            const overlay = store.refs.keyboardOverlay.current;
            if (!btn || !overlay) return;
            const release = () => {
                overlay.style.visibility = '';
                window.removeEventListener('pointerup', release);
                window.removeEventListener('pointercancel', release);
            };
            btn.addEventListener('pointerdown', (event) => {
                event.preventDefault();
                overlay.style.visibility = 'hidden';
                window.addEventListener('pointerup', release);
                window.addEventListener('pointercancel', release);
            });
        },
    }, [EYE_SVG]);
};

// Inline SVG icons (same approach as the gear in settings.js).
// The Win key shows the Windows flag by default; while Fn is toggled on it
// turns into a layout/grid glyph, and pressing it opens Layout B (nav cluster
// + numpad). The keyboard glyph is Layout B's "back to default layout" button.
const WIN_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 5.6l7.6-1.6v7.5H3zM12.1 3.7L21 1.9v9.6h-8.9zM3 12.4h7.6v7.5L3 18.3zM12.1 12.4H21V22l-8.9-1.8z"/></svg>';
const GRID_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 3h5v5H3zM9.5 3h5v5h-5zM16 3h5v5h-5zM3 9.5h5v5H3zM9.5 9.5h5v5h-5zM16 9.5h5v5h-5zM3 16h5v5H3zM9.5 16h5v5h-5zM16 16h5v5h-5z"/></svg>';
const EYE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const KEYBOARD_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M9.7 10h.01M13.4 10h.01M17.5 10h.01M6 13h.01M17.5 13h.01M9 14.5h6"/></svg>';

const BUTTON_SIZE = 52;   // keep in sync with #keyboardButton in style.css
const DRAG_THRESHOLD = 8; // px of movement that turns a tap into a drag

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

// Restored position of the floating keyboard button, clamped into the viewport.
// Default: top-left (the settings gear defaults to bottom-right).
const buttonPosition = () => {
    const saved = loadJSON('keyboardButtonPos', null);
    const x = Number.isFinite(saved?.x) ? clamp(saved.x, 0, window.innerWidth - BUTTON_SIZE) : 0;
    const y = Number.isFinite(saved?.y) ? clamp(saved.y, 0, window.innerHeight - BUTTON_SIZE) : 0;
    return {x, y};
};

// Same tap-vs-drag gesture as the settings gear (settings.js): raw pointer
// events attached from onLoad; each rebuild creates a fresh element, so
// listeners never double up. A tap opens the on-screen keyboard.
const attachFloatingButton = (store) => {
    const btn = store.refs.keyboardButton.current;
    if (!btn) return;
    let startX = 0, startY = 0, originX = 0, originY = 0, active = false, moved = false;

    btn.addEventListener('pointerdown', event => {
        active = true;
        moved = false;
        startX = event.clientX;
        startY = event.clientY;
        const rect = btn.getBoundingClientRect();
        originX = rect.left;
        originY = rect.top;
        btn.setPointerCapture(event.pointerId);
        event.preventDefault();
    });

    btn.addEventListener('pointermove', event => {
        if (!active) return;
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        moved = true;
        btn.style.left = clamp(originX + dx, 0, window.innerWidth - btn.offsetWidth) + 'px';
        btn.style.top = clamp(originY + dy, 0, window.innerHeight - btn.offsetHeight) + 'px';
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
    });

    const finish = event => {
        if (!active) return;
        active = false;
        if (moved) {
            const rect = btn.getBoundingClientRect();
            saveJSON('keyboardButtonPos', {x: rect.left, y: rect.top});
        } else {
            store.openKeyboard();   // tap, not a drag
        }
    };
    btn.addEventListener('pointerup', finish);
    btn.addEventListener('pointercancel', () => { active = false; });
};

const KeyboardFloatingButton = (store) => {
    const pos = buttonPosition();
    return _button({
        id: 'keyboardButton',
        ref: store.refs.keyboardButton,
        'aria-label': 'On-screen keyboard',
        style: {left: pos.x + 'px', top: pos.y + 'px'},
        onLoad: () => attachFloatingButton(store),
    }, [KEYBOARD_SVG]);
};

// ---------------------------------------------------------------------------
// Layout A (default): desktop US layout, five rows. While Fn is toggled on,
// the `fn` labels replace the normal ones (backtick -> Esc, number row ->
// F1..F12) and the Win key turns into the grid glyph. Tapping a normal key
// sends its key press to the remote desktop; Shift/Ctrl/Alt/Win are toggles
// (see HeldModifierKey); the Fn key itself sends nothing.
// ---------------------------------------------------------------------------
const LAYOUT_A_ROWS = [
    [   // Row 1
        {key: '`', fn: 'Esc'}, {key: '1', fn: 'F1'}, {key: '2', fn: 'F2'}, {key: '3', fn: 'F3'},
        {key: '4', fn: 'F4'}, {key: '5', fn: 'F5'}, {key: '6', fn: 'F6'},
        {key: '7', fn: 'F7'}, {key: '8', fn: 'F8'}, {key: '9', fn: 'F9'},
        {key: '0', fn: 'F10'}, {key: '-', fn: 'F11'}, {key: '=', fn: 'F12'},
        {key: 'backspace', label: '⌫'},
    ],
    [   // Row 2
        {key: 'tab', label: 'Tab'},
        {key: 'q'}, {key: 'w'}, {key: 'e'}, {key: 'r'}, {key: 't'},
        {key: 'y'}, {key: 'u'}, {key: 'i'}, {key: 'o'}, {key: 'p'},
        {key: '['}, {key: ']'}, {key: '\\'},
    ],
    [   // Row 3
        {key: 'caps', label: 'Caps'},
        {key: 'a'}, {key: 's'}, {key: 'd'}, {key: 'f'}, {key: 'g'}, {key: 'h'},
        {key: 'j'}, {key: 'k'}, {key: 'l'},
        {key: ';'}, {key: '\''},
        {key: 'enter', label: 'Enter'},
    ],
    [   // Row 4
        {key: 'shift', label: 'Shift'},
        {key: 'z'}, {key: 'x'}, {key: 'c'}, {key: 'v'}, {key: 'b'},
        {key: 'n'}, {key: 'm'},
        {key: ','}, {key: '.'}, {key: '/'},
        {key: 'up', label: '↑'},
        {key: 'shift', label: 'Shift'},
    ],
    [   // Row 5
        {key: 'ctrl', label: 'Ctrl'},
        {key: 'fn', label: 'Fn'},
        {key: 'win'},
        {key: 'alt', label: 'Alt'},
        {key: 'space', label: ''},
        {key: 'alt', label: 'Alt'},
        {key: 'hide'},
        {key: 'close', label: '✕'},
        {key: 'left', label: '←'},
        {key: 'down', label: '↓'},
        {key: 'right', label: '→'},
    ],
];

const LayoutAKey = (store, def, fnOn, shiftOn) => {
    const attrs = {class: 'kbd-key'};
    let children;
    switch (def.key) {
        case 'fn':
            // Latch: highlighted (aria-pressed) while Fn is on. Never sent.
            attrs['aria-pressed'] = String(fnOn);
            attrs.onClick = store.toggleFn;
            children = ['Fn'];
            break;
        case 'shift':
        case 'ctrl':
        case 'alt':
            // Toggle modifiers: highlighted while held on the remote.
            return HeldModifierKey(store, def, [def.label]);
        case 'caps':
            // CapsLock latch: highlighted while Caps is on. The tap flips the
            // remote's real CapsLock state (see store.toggleCaps).
            return _div({class: 'kbd-slot'}, [
                store.state.CapsOn.render((on) => _button({
                    class: 'kbd-key',
                    'aria-pressed': String(on),
                    onClick: store.toggleCaps,
                }, [def.label])),
            ]);
        case 'win':
            // Flag + toggle modifier while Fn is off; grid glyph that opens
            // Layout B while Fn is on (no longer a toggle then).
            if (fnOn) {
                attrs.onClick = store.openNumpadLayout;
                return _button(attrs, [GRID_SVG]);
            }
            return HeldModifierKey(store, def, [WIN_SVG]);
        case 'hide':
            // Temporary hide: while the pointer is held on this key the whole
            // overlay gets visibility:hidden; releasing restores it. The
            // release listener is window-level so the keyboard comes back even
            // if the finger slides off the key. The button itself lives inside
            // the hidden overlay, hence the window-level listeners (not the
            // button's own pointerup).
            return HoldToHideKey(store);
        case 'close':
            attrs.onClick = store.closeKeyboard;
            children = [def.label];
            break;
        case 'space':
            attrs.class += ' kbd-space';
            attrs.onClick = () => {
                const [code, keysym] = resolveAKey(def, fnOn, shiftOn, store.state.CapsOn.get());
                store.pressKey(keysym, code);
                store.typeChar(' ');
            };
            children = [];   // blank space bar
            break;
        default: {
            // Fn labels take priority while Fn is on; otherwise a held Shift
            // relabels character keys (digits -> symbols, letters -> uppercase,
            // punctuation -> their shifted variants). The Fn check comes first,
            // so top-row keys keep their Esc/F1–F12 labels when both are on.
            const baseLabel = def.label != null ? def.label : def.key;
            const label = fnOn && def.fn != null ? def.fn : (shiftOn ? shiftLabel(baseLabel) : baseLabel);
            children = [label];
            attrs.onClick = () => {
                // CapsOn is read at click time (not captured at render time):
                // toggling it only needs to re-render the Caps button itself,
                // not every character key.
                const capsOn = store.state.CapsOn.get();
                const [code, keysym] = resolveAKey(def, fnOn, shiftOn, capsOn);
                store.pressKey(keysym, code);
                // Mirror the keystroke in the local typed-text box. Fn-relabeled
                // keys send Esc/F1–F12 (nothing a textbox would show); the named
                // keys act on the box instead of inserting text.
                if (fnOn && def.fn != null) return;
                if (def.key === 'backspace') store.typeBackspace();
                else if (def.key === 'enter') store.typeChar('↵');
                else if (def.key === 'left') store.moveTypedCursor(-1);
                else if (def.key === 'right') store.moveTypedCursor(1);
                else {
                    const ch = typedTextFor(def.key, shiftOn, capsOn);
                    if (ch != null) store.typeChar(ch);
                }
            };
            break;
        }
    }
    return _button(attrs, children);
};

const LayoutA = (store) => _div({id: 'kbdLayoutA', class: 'kbd-layout'}, [
    // Two nested regions: Fn toggling relabels the top row (and swaps the Win
    // glyph); the held-modifier region relabels character keys while Shift is
    // held. Fn wins on the keys that carry an Fn label. NOTE: the inner
    // render builder must be an el() CHILD, never the direct return value of
    // the outer render fn — useValue.set() discards a nested builder's
    // RENDER object, so only el()'s children loop draws it.
    store.state.FnOn.render((fnOn) => _div({class: 'kbd-rows'}, [
        store.state.HeldModifiers.render((held) => {
            const shiftOn = held.has(KeyTable.XK_Shift_L);
            return LAYOUT_A_ROWS.map((row) => _div({class: 'kbd-row'},
                row.map((def) => LayoutAKey(store, def, fnOn, shiftOn))
            ));
        })
    ])),
]);

// ---------------------------------------------------------------------------
// Layout B (Fn -> Win grid glyph): replaces Layout A entirely. Top row of
// three buttons (PrtSc / keyboard glyph back to Layout A / close), then the
// nav cluster (left) and the numpad (right). No Fn key exists in this layout.
// ---------------------------------------------------------------------------
const NAV_CLUSTER = [['insert', 'Ins'], ['del', 'Del'], ['home', 'Home'], ['end', 'End'], ['pageup', 'PgUp'], ['pagedown', 'PgDn']];

const NUMPAD_ROWS = [
    [{key: 'numlock', label: 'NumLock'}, {key: '/', label: '/'}, {key: '*', label: '*'}, {key: '-', label: '-'}],
    [{key: '7'}, {key: '8'}, {key: '9'}, {key: '+', cls: 'np-plus'}],
    [{key: '4'}, {key: '5'}, {key: '6'}],
    [{key: '1'}, {key: '2'}, {key: '3'}, {key: 'enter', label: 'Enter', cls: 'np-enter'}],
    [{key: '0', cls: 'np-zero'}, {key: '.', label: '.'}],
];

const NumpadKey = (store, def) => {
    const attrs = {class: 'kbd-key' + (def.cls ? ' ' + def.cls : '')};
    if (def.key === 'numlock') {
        attrs.onClick = store.toggleNumLock;
    } else {
        const [code, keysym] = resolveNumpadKey(def.key);
        attrs.onClick = () => {
            store.pressKey(keysym, code);
            // Mirror in the typed-text box: numpad characters insert themselves,
            // the numpad Enter shows the ↵ glyph.
            if (def.key === 'enter') store.typeChar('↵');
            else if (def.key.length === 1) store.typeChar(def.key);
        };
    }
    return _button(attrs, [def.label != null ? def.label : def.key]);
};

// Horizontal opacity slider (5–100%) under the nav cluster in Layout B. A
// plain <input type="range">; its `input` event is attached manually from
// onLoad because only click/change are wired by the tag helpers (docs P3).
// Each rebuild creates a fresh element + ref, so listeners never double up.
const OpacitySlider = (store) => {
    const sliderRef = useRef(null);
    return _input({
        type: 'range',
        class: 'kbd-opacity',
        min: '5',
        max: '100',
        value: String(store.state.KeyboardOpacity.get()),
        'aria-label': 'Keyboard opacity',
        ref: sliderRef,
        onLoad: () => sliderRef.current.addEventListener('input', (event) =>
            store.setKeyboardOpacity(event.target.value)),
    });
};

const LayoutB = (store) => _div({id: 'kbdLayoutB', class: 'kbd-layout'}, [
    // Top row: PrtSc (inert for now) | keyboard glyph -> Layout A with Fn off | close.
    _div({class: 'kbd-row'}, [
        _button({class: 'kbd-key', onClick: () => {
            const [code, keysym] = NAMED_KEYS.prtsc;
            store.pressKey(keysym, code);
        }}, ['PrtSc']),
        _button({class: 'kbd-key', onClick: store.backToDefaultLayout}, [KEYBOARD_SVG]),
        _button({class: 'kbd-key', onClick: store.closeKeyboard}, ['✕']),
    ]),
    _div({class: 'kbd-navpad'}, [
        // Left column: the nav grid with the opacity slider directly under it
        // (same width as the nav group).
        _div({class: 'kbd-navcol'}, [
            _div({class: 'kbd-navgrid'}, NAV_CLUSTER.map(([key, label]) => _button({
                class: 'kbd-key',
                onClick: () => {
                    const [code, keysym] = NAMED_KEYS[key];
                    store.pressKey(keysym, code);
                    // Del also removes the character at the fake cursor in the
                    // typed-text box (the other nav keys don't touch it).
                    if (key === 'del') store.typeDelete();
                },
            }, [label]))),
            OpacitySlider(store),
        ]),
        // The NumLock key's highlight reacts to the NumLock value, so it lives
        // in its own display:contents slot (one region per reactive piece).
        _div({class: 'kbd-numpad'}, [
            _div({class: 'kbd-slot'}, [
                store.state.NumLock.render((on) =>
                    _button({class: 'kbd-key', 'aria-pressed': String(on), onClick: store.toggleNumLock}, ['NumLock'])
                ),
            ]),
            ...NUMPAD_ROWS.flat().filter((def) => def.key !== 'numlock').map((def) => NumpadKey(store, def)),
        ]),
    ]),
]);

// ---------------------------------------------------------------------------
// Keyboard(store) — passive content rendered by session.js. Two siblings:
// the floating keyboard button (visible while the widget toggle is on and the
// keyboard is closed) and the keyboard overlay (fixed at the bottom of the
// screen, on top of the remote viewport).
// ---------------------------------------------------------------------------
// One-line local mirror of the typed characters (letters/digits/symbols/
// space insert; Enter shows the ↵ glyph; Backspace/Delete/←/→ act on the fake
// cursor). It is a child of #onScreenKeyboard, so the temporary-hide key hides
// it together with the rest of the overlay. TypedBuffer is a single object
// value ({text, cursor}) so one set() rebuilds the whole box region once.
// The caret span keeps itself scrolled into view via onLoad (the region is
// rebuilt on every keystroke, so onLoad runs again each time).
const TypedBox = (store) => {
    const caretRef = useRef(null);
    return _div({id: 'kbdTypedBox'}, [
        _div({class: 'kbd-typed-text'}, [
            store.state.TypedBuffer.render(({text, cursor}) => [
                _span({}, [escapeHtml(text.slice(0, cursor))]),
                _span({
                    class: 'kbd-caret',
                    ref: caretRef,
                    onLoad: () => {
                        const caret = caretRef.current;
                        const box = caret && caret.parentElement;
                        if (box) box.scrollLeft = Math.max(0, caret.offsetLeft - box.clientWidth / 2);
                    },
                }),
                _span({}, [escapeHtml(text.slice(cursor))]),
            ]),
        ]),
        _button({class: 'kbd-key kbd-typed-clear', onClick: store.clearTypedBuffer}, ['Clear']),
    ]);
};

// ---------------------------------------------------------------------------
export const Keyboard = (store) => {
    const {state: {KeyboardOpen, KeyboardButtonVisible}} = store;
    return [
        _div({class: 'kbd-slot'}, [
            // KeyboardButtonVisible is synced by the store: true only while the
            // widget toggle is on AND the keyboard is closed.
            KeyboardButtonVisible.render((visible) => visible ? KeyboardFloatingButton(store) : null),
        ]),
        _div({class: 'kbd-slot'}, [
            KeyboardOpen.render((open) => open
                ? _div({
                      id: 'onScreenKeyboard',
                      ref: store.refs.keyboardOverlay,
                      // Current opacity at open time; live slider changes go
                      // through store.setKeyboardOpacity → applyKeyboardOpacity.
                      style: {opacity: store.state.KeyboardOpacity.get() / 100},
                  }, [
                      TypedBox(store),
                      store.state.NumpadOpen.render((numpadOpen) => numpadOpen ? LayoutB(store) : LayoutA(store)),
                  ])
                : null
            ),
        ]),
    ];
};