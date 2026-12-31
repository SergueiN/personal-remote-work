// Touch gesture layer for the session screen. The whole #screen element acts
// as a trackpad for the remote cursor:
//
//   one-finger slide   -> relative cursor movement (trackpad style)
//   tap                -> left click at the current cursor position
//   long hold (holdMs) -> right click at the current cursor position
//   two-finger pinch   -> zoom, clamped to [1, MAX_ZOOM] (1 = whole remote
//                          screen visible, like the old fit mode)
//
// Zoom anchoring keeps the visible window CENTERED on the cursor, clamped so
// the window never extends beyond the remote screen: viewport origin is
// clamp(cursor - visibleSize/2, 0, remoteSize - visibleSize). While the cursor
// is away from the edges the view follows it centered; once the cursor reaches
// an edge/corner the clamp pins the window's edge/corner there, so the view
// stops following the cursor until it moves back inward. As the cursor moves
// (while zoomed), the viewport follows via this same rule, so panning happens
// implicitly — there is no separate pan gesture.
//
// Touch events are intercepted in the CAPTURE phase on #screen, before they
// can reach noVNC's canvas-level handlers, so noVNC never sees any touch
// input (its touch->mouse emulation and gesture detection stay dormant; a
// real mouse on a desktop still uses noVNC's own handlers unchanged).
//
// This module deliberately reaches into noVNC internals: the RFB instance's
// private _display / _cursor / _sendMouse members and its _updateClip /
// _updateScale resize hooks. noVNC 1.7 has no public API for relative
// trackpad input or for a zoom level independent of scaleViewport, so the
// display state (canvas scale + viewport window) is driven from here. The
// instance patches are installed per connection and die with the RFB instance.

const MAX_ZOOM = 8;          // pinch-in limit, relative to the fit view
const DRAG_THRESHOLD = 10;   // client px of movement before a touch is a slide
const MOVE_SEND_DELAY = 16;  // ms between pointer-move messages to the PC
const RIGHT_BUTTON = 4;      // RFB pointer-event mask bit for the right button
const LEFT_BUTTON = 1;       // ... and for the left one

export const createTouchNavigator = ({getRemote, holdMs, cursorSize}) => {
    // Drawn cursor size in remote-desktop pixels (.env MINT_CURSOR_SIZE).
    // Guarded here too so a missing/invalid value degrades to the default.
    const cursorPx = Number.isFinite(cursorSize) && cursorSize > 0 ? cursorSize : 32;
    let el = null;              // the #screen element we are attached to
    let cursor = null;          // {x, y} in remote-screen pixels — ours to own
    let zoom = 1;               // 1 = whole remote screen visible
    let tapCandidate = false;   // a clean single-finger sequence is pending
    let pinch = null;           // {d0, z0} while two fingers are down
    let longPressTimer = null;
    let applyFrame = null;      // pending requestAnimationFrame handle
    let lastMoveSend = 0;
    let moveSendTimer = null;

    // identifier -> {lastX, lastY, total}, in finger-down order
    const touches = new Map();

    const clamp = (v, lo, hi) => v < lo ? lo : (v > hi ? hi : v);

    /* ---- view state: canvas scale + viewport window + cursor dot ---- */

    // Makes noVNC's display state match the current zoom and cursor:
    //   scale s        = fit scale * zoom   (1 remote px = s client px)
    //   viewport size  = the visible remote region (Cw/s x Ch/s)
    //   viewport pos   = cursor-centered, clamped to the screen bounds
    const applyView = () => {
        applyFrame = null;
        const remote = getRemote();
        if (!remote || !el) return;
        const disp = remote._display;
        const W = disp.width, H = disp.height;
        const Cw = el.clientWidth, Ch = el.clientHeight;
        if (!W || !H || !Cw || !Ch) return;

        if (cursor === null) cursor = {x: (W - 1) / 2, y: (H - 1) / 2};
        cursor.x = clamp(cursor.x, 0, W - 1);
        cursor.y = clamp(cursor.y, 0, H - 1);

        const s = Math.min(Cw / W, Ch / H) * zoom;
        disp.scale = s;
        disp.viewportChangeSize(Math.max(1, Math.floor(Cw / s)),
                                Math.max(1, Math.floor(Ch / s)));

        const vw = disp._viewportLoc.w, vh = disp._viewportLoc.h;
        const vx = Math.round(clamp(cursor.x - vw / 2, 0, Math.max(0, W - vw)));
        const vy = Math.round(clamp(cursor.y - vh / 2, 0, Math.max(0, H - vh)));
        disp.viewportChangePos(vx - disp._viewportLoc.x,
                               vy - disp._viewportLoc.y);
        syncCursorSize();
        updateDot();
    };

    // Coalesce bursts (touchmove, pinch, resize hooks) to one apply per frame.
    const scheduleApply = () => {
        if (applyFrame === null) applyFrame = requestAnimationFrame(applyView);
    };

    /* ---- drawn cursor sizing ---- */

    // Keep noVNC's drawn cursor at a size the user chose in remote-pixel terms:
    // the cursor canvas is CSS-scaled to cursorPx * display scale, so it looks
    // like an N-px cursor on the remote monitor and zooms proportionally with
    // the view. noVNC's 3x3 dot (shown when the server cursor is fully
    // transparent) and the empty canvas keep their natural size.
    const syncCursorSize = () => {
        const remote = getRemote();
        const cursorCanvas = remote?._cursor?._canvas;
        if (!cursorCanvas) return;
        const keepNatural = cursorCanvas.width === 0 ||
                            (cursorCanvas.width === 3 && cursorCanvas.height === 3);
        const s = remote?._display?.scale;
        if (keepNatural || !Number.isFinite(s) || s <= 0) {
            cursorCanvas.style.width = '';
            cursorCanvas.style.height = '';
            return;
        }
        const px = Math.max(1, Math.round(cursorPx * s));
        cursorCanvas.style.width = px + 'px';
        cursorCanvas.style.height = px + 'px';
    };

    /* ---- sending pointer input to the PC ---- */

    // _sendMouse() takes canvas-element coordinates and converts them with
    // the display's own scale/viewport, so we hand it the cursor position
    // expressed the same way: (remote - viewport) * scale.
    const sendPointer = (mask) => {
        const remote = getRemote();
        if (!remote || cursor === null) return;
        const disp = remote._display;
        const vp = disp._viewportLoc;
        remote._sendMouse((cursor.x - vp.x) * disp.scale,
                          (cursor.y - vp.y) * disp.scale, mask);
    };

    // Throttled pointer-move messages while sliding; the trailing send always
    // carries the newest cursor position.
    const sendMove = () => {
        const now = performance.now();
        if (now - lastMoveSend >= MOVE_SEND_DELAY) {
            lastMoveSend = now;
            sendPointer(0);
        } else if (moveSendTimer === null) {
            moveSendTimer = setTimeout(() => {
                moveSendTimer = null;
                lastMoveSend = performance.now();
                sendPointer(0);
            }, MOVE_SEND_DELAY - (now - lastMoveSend));
        }
    };

    // Keep noVNC's dot cursor (its fallback canvas on touch devices) pinned to
    // the cursor position we own. On desktop browsers Cursor.move() is a no-op
    // and the real CSS cursor shows instead.
    //
    // The dot must be positioned relative to noVNC's CANVAS, not to #screen:
    // RFB wraps the canvas in its own flex-centered div (canvas margin:auto),
    // and Display clamps the viewport to the framebuffer, so when the remote
    // screen's aspect is wider than #screen the canvas is letterboxed (centered
    // vertically). Using #screen's rect would offset the dot by that letterbox.
    const updateDot = () => {
        const remote = getRemote();
        if (!remote || cursor === null || !el) return;
        const disp = remote._display;
        const vp = disp._viewportLoc;
        const rect = remote._canvas.getBoundingClientRect();
        remote._cursor?.move(rect.left + (cursor.x - vp.x) * disp.scale,
                             rect.top + (cursor.y - vp.y) * disp.scale);
    };

    /* ---- cursor (trackpad) ---- */

    const moveCursor = (dxRemote, dyRemote) => {
        const remote = getRemote();
        if (!remote || cursor === null) return;
        const W = remote._display.width, H = remote._display.height;
        if (!W || !H) return;
        cursor.x = clamp(cursor.x + dxRemote, 0, W - 1);
        cursor.y = clamp(cursor.y + dyRemote, 0, H - 1);
        scheduleApply();   // the viewport follows the cursor (anchor rule)
        sendMove();
    };

    /* ---- gestures ---- */

    const startLongPress = () => {
        cancelLongPress();
        longPressTimer = setTimeout(() => {
            longPressTimer = null;
            // Only fire while the sequence is still a clean one-finger hold.
            if (touches.size !== 1 || !tapCandidate) return;
            tapCandidate = false;   // a right-click consumed this sequence
            sendPointer(RIGHT_BUTTON);
            sendPointer(0);
            scheduleApply();
        }, holdMs);
    };

    const cancelLongPress = () => {
        if (longPressTimer !== null) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
        }
    };

    const startPinch = () => {
        const pts = [...touches.values()];
        if (pts.length < 2) { pinch = null; return; }
        const d0 = Math.hypot(pts[0].lastX - pts[1].lastX,
                               pts[0].lastY - pts[1].lastY);
        pinch = d0 > 0 ? {d0, z0: zoom} : null;
    };

    const updatePinchZoom = () => {
        if (pinch === null) return;
        const pts = [...touches.values()];
        if (pts.length < 2) return;
        const d = Math.hypot(pts[0].lastX - pts[1].lastX,
                             pts[0].lastY - pts[1].lastY);
        if (d <= 0) return;
        const next = clamp(pinch.z0 * d / pinch.d0, 1, MAX_ZOOM);
        if (next !== zoom) {
            zoom = next;
            scheduleApply();
        }
    };

    const onTouchStart = (event) => {
        event.preventDefault();    // also suppresses touch->mouse emulation
        event.stopPropagation();   // noVNC's canvas handlers never see this
        if (!el) return;
        for (const t of event.changedTouches) {
            touches.set(t.identifier,
                       {lastX: t.clientX, lastY: t.clientY, total: 0});
        }
        if (touches.size === 1) {
            // A fresh single-finger sequence: tap or long-press candidate.
            tapCandidate = true;
            startLongPress();
        } else if (touches.size >= 2) {
            // Pinch takes over; no clicks from this sequence anymore.
            tapCandidate = false;
            cancelLongPress();
            startPinch();
        }
    };

    const onTouchMove = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (touches.size === 0) return;
        // Absorb the delta of every moved touch. While exactly one finger is
        // down that delta is trackpad movement; with two or more it only
        // feeds the pinch distance.
        let slideDx = 0, slideDy = 0, slidTouch = null;
        for (const t of event.changedTouches) {
            const tracked = touches.get(t.identifier);
            if (!tracked) continue;
            const dx = t.clientX - tracked.lastX;
            const dy = t.clientY - tracked.lastY;
            tracked.lastX = t.clientX;
            tracked.lastY = t.clientY;
            if (touches.size === 1) {
                slideDx += dx;
                slideDy += dy;
                tracked.total += Math.abs(dx) + Math.abs(dy);
                slidTouch = tracked;
            }
        }
        if (touches.size >= 2) {
            updatePinchZoom();
            return;
        }
        // Exactly one finger down: the screen is a trackpad. One client px of
        // movement equals 1/s remote px (s = canvas scale), so the cursor
        // tracks the finger 1:1 on the phone screen.
        if (slidTouch === null || slidTouch.total <= DRAG_THRESHOLD) return;
        if (tapCandidate) {
            tapCandidate = false;   // it's a slide now, not a tap
            cancelLongPress();
        }
        const remote = getRemote();
        const s = remote ? remote._display.scale || 1 : 1;
        moveCursor(slideDx / s, slideDy / s);
    };

    const onTouchEnd = (event) => {
        event.preventDefault();
        event.stopPropagation();
        for (const t of event.changedTouches) touches.delete(t.identifier);
        if (touches.size > 0) {
            // A pinch dropped back to one finger: that finger simply becomes
            // the trackpad anchor (no tap, no long-press for this sequence).
            if (pinch !== null && touches.size === 1) pinch = null;
            return;
        }
        // All fingers up.
        cancelLongPress();
        const wasTap = tapCandidate && event.type === 'touchend';
        tapCandidate = false;
        pinch = null;
        if (wasTap) {
            sendPointer(LEFT_BUTTON);   // left button down ...
            sendPointer(0);             // ... and up
            scheduleApply();
        }
    };

    /* ---- noVNC resize hooks ---- */

    // noVNC resets its display scale/viewport whenever #screen changes size
    // (rotation, soft keyboard). Its _handleResize runs _updateClip +
    // _updateScale inside one rAF; wrapping both makes our view state the
    // last word, synchronously, on every resize.
    const patchRemote = (remote) => {
        if (!remote) return;
        for (const name of ['_updateClip', '_updateScale']) {
            const original = remote[name];
            remote[name] = (...args) => {
                original.apply(remote, args);
                applyView();
            };
        }
        // noVNC rewrites the cursor canvas bitmap on every server cursor-shape
        // message (Cursor.change); re-apply our CSS size afterwards so the
        // drawn cursor keeps the zoom-proportional size we want.
        const cur = remote._cursor;
        if (cur) {
            const originalChange = cur.change;
            cur.change = (...args) => {
                originalChange.apply(cur, args);
                syncCursorSize();
            };
        }
    };

    /* ---- lifecycle ---- */

    const attach = (screenEl) => {
        detach();
        el = screenEl;
        cursor = null;
        zoom = 1;
        tapCandidate = false;
        pinch = null;
        lastMoveSend = 0;
        touches.clear();
        el.addEventListener('touchstart', onTouchStart, {capture: true, passive: false});
        el.addEventListener('touchmove', onTouchMove, {capture: true, passive: false});
        el.addEventListener('touchend', onTouchEnd, {capture: true, passive: false});
        el.addEventListener('touchcancel', onTouchEnd, {capture: true, passive: false});
        patchRemote(getRemote());
        scheduleApply();
    };

    const detach = () => {
        if (el) {
            const options = {capture: true};
            el.removeEventListener('touchstart', onTouchStart, options);
            el.removeEventListener('touchmove', onTouchMove, options);
            el.removeEventListener('touchend', onTouchEnd, options);
            el.removeEventListener('touchcancel', onTouchEnd, options);
        }
        el = null;
        cancelLongPress();
        if (moveSendTimer !== null) {
            clearTimeout(moveSendTimer);
            moveSendTimer = null;
        }
        if (applyFrame !== null) {
            cancelAnimationFrame(applyFrame);
            applyFrame = null;
        }
        touches.clear();
        pinch = null;
        tapCandidate = false;
        cursor = null;
        zoom = 1;
    };

    return {attach, detach};
};