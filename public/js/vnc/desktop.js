import RFB from '/vnc/core/rfb.js';
import {createTouchNavigator} from './touchNav.js';

const PAIR_ERRORS = {
    409: 'Another session is active. End it first.',
    429: 'Too many attempts. Wait one minute.',
    403: 'Check the Tailscale account and Serve address.',
};

// 401 covers both credential kinds; the server body says which one failed.
const PAIR_401 = {
    password: 'Incorrect password.',
    code: 'Incorrect code. Check the PC terminal.',
};

// Owns everything about the live VNC session: the RFB connection and pairing.
// All UI state changes
// go through the store's useValue objects, so the view regions re-render
// surgically — this module never touches the DOM except through refs.
export const createDesktopController = ({state, refs, rightClickHoldMs, cursorSize}) => {
    let remote = null;
    // Touch gestures on #screen (trackpad slide / tap / hold / pinch-zoom).
    // Attached per session in connect(), detached in end().
    const touchNav = createTouchNavigator({getRemote: () => remote,
                                           holdMs: rightClickHoldMs,
                                           cursorSize});

    /* ---- soft-keyboard viewport sizing (session must stay on screen) ---- */

    const sizeSession = () => {
        const viewport = window.visualViewport;
        if (!viewport || viewport.scale !== 1 || !refs.session.current) return;
        refs.session.current.style.height = viewport.height + 'px';
        refs.session.current.style.top = viewport.offsetTop + 'px';
    };
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', sizeSession);
        window.visualViewport.addEventListener('scroll', sizeSession);
    }
    window.addEventListener('pagehide', () => { if (remote) end('Session ended.'); });

    /* ---- session lifecycle ---- */

    const end = (message) => {
        const old = remote;
        remote = null;
        // Release any toggled modifiers (Shift/Ctrl/Alt/Win) before the socket
        // goes away, so the remote desktop isn't left with a key held down.
        const held = state.HeldModifiers.get();
        if (held.size > 0) {
            for (const [keysym, code] of held) old?.sendKey(keysym, code, false);
            state.HeldModifiers.set(new Map());
        }
        old?.disconnect();
        // Only leave the session screen for the welcome screen when we were
        // actually in a session; a failed pairing stays on its own page.
        if (state.View.get() === "SESSION") state.View.set("WELCOME");
        state.Message.set(message);
        state.IsConnecting.set(false);
        touchNav.detach();
    };

    const connect = () => {
        // View was just set to "SESSION" — the synchronous rebuild has already
        // drawn the live #screen element into the DOM.
        const rfb = remote = new RFB(refs.screen.current, 'wss://' + location.host + '/screen');
        // Zoom is owned by the touch navigator (display scale + viewport
        // window), not by noVNC's scaleViewport — which would reset the scale
        // to 1 on every resize and cannot express the cursor-anchored zoom.
        rfb.scaleViewport = false;
        rfb.clipViewport = true;
        rfb.showDotCursor = true;
        rfb.background = '#040a0b';
        touchNav.attach(refs.screen.current);
        const timer = setTimeout(() => {
            if (remote === rfb) end('Desktop timed out. Check TigerVNC on the PC.');
        }, 15000);
        rfb.addEventListener('connect', () => clearTimeout(timer));
        rfb.addEventListener('disconnect', () => {
            clearTimeout(timer);
            if (remote === rfb) end('Disconnected. Enter the code to reconnect.');
        });
    };

    // One place that posts to /pair and handles the outcome, for both
    // credential kinds. Clears the credential inputs before sending.
    const submitPair = async (payload) => {
        state.IsConnecting.set(true);
        state.Message.set('Connecting…');
        for (const ref of [refs.code, refs.password]) {
            if (ref.current) {
                ref.current.value = '';
                ref.current.blur();
            }
        }
        try {
            const response = await fetch('/pair', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(12000),
            });
            if (!response.ok) {
                if (response.status === 401) {
                    return end(PAIR_401[await response.text()] || 'Could not authorize this browser.');
                }
                return end(PAIR_ERRORS[response.status] || 'Could not authorize this browser.');
            }
            state.View.set("SESSION");   // synchronous rebuild → refs.screen.current is now live
            connect();
        } catch {
            end('Connection failed. Check Tailscale and the PC terminal.');
        }
    };

    const pairWithPassword = (rawPassword) => submitPair({password: String(rawPassword ?? '')});

    const pairWithCode = (rawCode, rawPassword) => {
        const code = rawCode.replace(/\s/g, '');
        if (!/^\d{12}$/.test(code)) {
            state.Message.set('Enter all 12 digits.');
            return;
        }
        submitPair({code, password: String(rawPassword ?? '')});
    };

    // Only click/change are wired by el(); form submits need manual attach.
    // Called from onLoad every time the corresponding form is rebuilt.
    const attachPasswordSubmit = () => {
        const form = refs.password.current?.form;
        if (!form) return;
        form.addEventListener('submit', event => {
            event.preventDefault();
            pairWithPassword(refs.password.current.value);
        });
    };

    const attachCodeSubmit = () => {
        const form = refs.code.current?.form;
        if (!form) return;
        form.addEventListener('submit', event => {
            event.preventDefault();
            pairWithCode(refs.code.current.value, refs.password.current?.value ?? '');
        });
    };

    // Low-level key send, used by the on-screen keyboard. `down` omitted =
    // tap (key down followed by key up). noVNC guards on connection state,
    // so this is a safe no-op outside a live session.
    const sendKey = (keysym, code, down) => {
        if (remote) remote.sendKey(keysym, code, down);
    };

    return {
        pairWithPassword,
        pairWithCode,
        attachPasswordSubmit,
        attachCodeSubmit,
        sendKey,
        end,
    };
};