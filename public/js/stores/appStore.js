import {useValue} from '../util/useValue.js';
import {useRef} from '../util/buildUI.js';
import {createDesktopController} from '../vnc/desktop.js';

// Single, long-lived store for the whole app (created once at bootstrap).
// Reactive state lives in useValue objects; DOM handles in useRef holders.
export const MakeAppStore = () => {
    const state = {
        View: useValue("WELCOME"),        // "WELCOME" | "CODE" | "SESSION"
        Message: useValue(""),              // status line under the pair form
        IsConnecting: useValue(false),    // disables the Connect button
        // Widget toggles shown in the settings popup. The widgets themselves
        // are not implemented yet — these flags are inert by design for now.
        Widgets: useValue({keyboard: false, mouseButtons: false, fps: false}),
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
    };

    const desktop = createDesktopController({state, refs, rightClickHoldMs, cursorSize});

    return {
        state,   // reactive useValue values only
        refs,    // DOM handles, kept as one nested object (never spread)
        ...desktop,
        toggleWidget: (key) => state.Widgets.set({...state.Widgets.get(), [key]: !state.Widgets.get()[key]}),
        showCodePage: () => state.View.set("CODE"),
    };
};