import RFB from '/vnc/core/rfb.js';
import Keysyms from '/vnc/core/input/keysymdef.js';

const PAIR_ERRORS = {
    401: 'Incorrect code. Check the PC terminal.',
    409: 'Another session is active. End it first.',
    429: 'Too many attempts. Wait one minute.',
    403: 'Check the Tailscale account and Serve address.',
};

const BACKSPACE = 0xff08;
const ENTER = 0xff0d;

// Owns everything about the live VNC session: the RFB connection, pairing,
// key/text sending and the soft-keyboard viewport sizing. All UI state changes
// go through the store's useValue objects, so the view regions re-render
// surgically — this module never touches the DOM except through refs.
export const createDesktopController = ({state, refs}) => {
    let remote = null;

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
        old?.disconnect();
        refs.guide.current?.close();
        state.View.set("WELCOME");          // session section is rebuilt away; #screen dies with it
        state.Message.set(message);
        state.IsConnecting.set(false);
        state.IsZoomed.set(false);
        state.KeyboardOpen.set(false);
    };

    const connect = () => {
        // View was just set to "SESSION" — the synchronous rebuild has already
        // drawn the live #screen element into the DOM.
        const rfb = remote = new RFB(refs.screen.current, 'wss://' + location.host + '/screen');
        rfb.scaleViewport = true;
        rfb.clipViewport = true;
        rfb.showDotCursor = true;
        rfb.background = '#040a0b';
        const timer = setTimeout(() => {
            if (remote === rfb) end('Desktop timed out. Check TigerVNC on the PC.');
        }, 15000);
        rfb.addEventListener('connect', () => clearTimeout(timer));
        rfb.addEventListener('disconnect', () => {
            clearTimeout(timer);
            if (remote === rfb) end('Disconnected. Enter the code to reconnect.');
        });
    };

    const pair = async (rawCode) => {
        const code = rawCode.replace(/\s/g, '');
        if (!/^\d{12}$/.test(code)) {
            state.Message.set('Enter all 12 digits.');
            return;
        }
        state.IsConnecting.set(true);
        state.Message.set('Connecting…');
        if (refs.code.current) {
            refs.code.current.value = '';
            refs.code.current.blur();
        }
        try {
            const response = await fetch('/pair', {method: 'POST', body: code, signal: AbortSignal.timeout(12000)});
            if (!response.ok) return end(PAIR_ERRORS[response.status] || 'Could not authorize this browser.');
            state.View.set("SESSION");   // synchronous rebuild → refs.screen.current is now live
            connect();
        } catch {
            end('Connection failed. Check Tailscale and the PC terminal.');
        }
    };

    /* ---- nav controls ---- */

    const toggleZoom = () => {
        const zoomed = !state.IsZoomed.get();
        state.IsZoomed.set(zoomed);
        if (remote) {
            remote.scaleViewport = !zoomed;
            remote.dragViewport = zoomed;
        }
    };

    const toggleKeyboard = () => {
        const open = !state.KeyboardOpen.get();
        state.KeyboardOpen.set(open);
        // The #keys region was rebuilt synchronously by set(); focus the fresh input.
        if (open) refs.typing.current?.focus();
    };

    /* ---- sending keys / text to the PC ---- */

    const sendKey = (keysym) => remote?.sendKey(keysym);

    const sendText = () => {
        const input = refs.typing.current;
        if (!input) return;
        const text = input.value;
        input.value = '';
        for (const character of text) remote?.sendKey(Keysyms.lookup(character.codePointAt(0)));
    };

    // Only click/change are wired by el(); these DOM events need manual attach.
    // Called from onLoad every time the input is rebuilt.
    const attachTypingHandlers = () => {
        const input = refs.typing.current;
        if (!input) return;
        input.onbeforeinput = event => {
            if (event.inputType === 'deleteContentBackward') {
                event.preventDefault();
                remote?.sendKey(BACKSPACE);
            }
        };
        input.onkeydown = event => {
            if (event.key === 'Enter' && !event.isComposing) {
                event.preventDefault();
                remote?.sendKey(ENTER);
            }
        };
        input.oninput = event => { if (!event.isComposing) sendText(); };
        input.oncompositionend = () => queueMicrotask(sendText);
    };

    // Prevent focus/selection flicker when tapping the pseudo-keyboard buttons.
    const attachKeyBarPointerPrevention = () => {
        const bar = refs.keys.current;
        if (!bar) return;
        bar.addEventListener('pointerdown', event => {
            if (event.target.closest('button')) event.preventDefault();
        });
    };

    const attachPairSubmit = () => {
        const form = refs.code.current?.form;
        if (!form) return;
        form.addEventListener('submit', event => {
            event.preventDefault();
            pair(refs.code.current.value);
        });
    };

    return {
        pair,
        end,
        toggleZoom,
        toggleKeyboard,
        sendKey,
        sendText,
        attachTypingHandlers,
        attachKeyBarPointerPrevention,
        attachPairSubmit,
    };
};