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
        KeyboardOpen: useValue(false),
    };

    // Touch long-press (right-click) time in ms, from the server's /config.js
    // (MINT_RIGHT_CLICK_HOLD in .env); 900 ms when unset.
    const hold = window.MINT_CONFIG?.rightClickHoldMs;
    const rightClickHoldMs = Number.isFinite(hold) && hold >= 0 ? hold : 900;

    const refs = {
        screen: useRef(null),   // #screen — the element the RFB client paints into
        code: useRef(null),     // #code — access-code input (CODE page)
        password: useRef(null), // #password — password input (WELCOME and CODE pages)
        typing: useRef(null),   // #typing — "Type on PC" input
        guide: useRef(null),    // <dialog id="guide">
        session: useRef(null),  // #session section (viewport sizing)
        keys: useRef(null),     // #keys bar
    };

    const desktop = createDesktopController({state, refs, rightClickHoldMs});

    return {
        state,   // reactive useValue values only
        refs,    // DOM handles, kept as one nested object (never spread)
        ...desktop,
        showGuide: () => refs.guide.current?.showModal(),
        showCodePage: () => state.View.set("CODE"),
    };
};