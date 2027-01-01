import {_button, _dialog, _div, _h2} from '../util/buildUI.js';
import {loadJSON, saveJSON} from '../util/storage.js';

const GEAR_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 0 0-.12-.61l-2.03-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z"/></svg>';

// Widget picker entries. The `keyboard` toggle drives the floating keyboard
// button + on-screen keyboard (keyboard.js — visual only for now, the keys
// send nothing yet) and is the only toggle persisted (mint.keyboardWidgetOn);
// mouseButtons/fps remain inert by design until those widgets exist.
const WIDGETS = [
    {key: 'keyboard', label: 'Keyboard', icon: '⌨️'},
    {key: 'mouseButtons', label: 'Mouse Buttons', icon: '🖱️'},
    {key: 'fps', label: 'FPS Controller', icon: '🎞️'},
];

const BUTTON_SIZE = 52;   // keep in sync with #settingsButton in style.css
const DRAG_THRESHOLD = 8; // px of movement that turns a tap into a drag

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

// Restored position of the floating gear button, clamped into the viewport.
const buttonPosition = () => {
    const saved = loadJSON('settingsButtonPos', null);
    const x = Number.isFinite(saved?.x) ? clamp(saved.x, 0, window.innerWidth - BUTTON_SIZE)
                                       : window.innerWidth - BUTTON_SIZE;   // default: bottom-right
    const y = Number.isFinite(saved?.y) ? clamp(saved.y, 0, window.innerHeight - BUTTON_SIZE)
                                       : window.innerHeight - BUTTON_SIZE;
    return {x, y};
};

// Only click/change are wired by the tag helpers; the drag/tap gesture needs
// raw pointer events. Attached from onLoad on every rebuild of the button —
// each rebuild creates a fresh element, so listeners never double up.
const attachFloatingButton = (store) => {
    const btn = store.refs.settingsButton.current;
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
            saveJSON('settingsButtonPos', {x: rect.left, y: rect.top});
        } else {
            store.refs.settingsDialog.current?.showModal();   // tap, not a drag
        }
    };
    btn.addEventListener('pointerup', finish);
    btn.addEventListener('pointercancel', () => { active = false; });
};

// Passive content: page.js/session.js decide when this is rendered. Two
// siblings — the draggable floating gear button and the widget-picker dialog.
export const Settings = (store) => {
    const {state: {Widgets}} = store;
    const pos = buttonPosition();
    return [
        _button({
            id: 'settingsButton',
            ref: store.refs.settingsButton,
            'aria-label': 'Settings',
            style: {left: pos.x + 'px', top: pos.y + 'px'},
            onLoad: () => attachFloatingButton(store),
        }, [GEAR_SVG]),
        _dialog({id: 'settings', ref: store.refs.settingsDialog}, [
            _h2({}, ['Widgets']),
            _div({id: 'widgetList'}, [
                Widgets.render((widgets) => WIDGETS.map((widget) =>
                    _button({
                        class: 'widget-toggle',
                        'aria-pressed': String(Boolean(widgets[widget.key])),
                        onClick: () => store.toggleWidget(widget.key),
                    }, [widget.icon + ' ' + widget.label])
                ))
            ]),
            _button({id: 'endConnection', onClick: () => store.end('Session ended.')}, ['End Connection']),
            _button({id: 'closeSettings', onClick: () => store.refs.settingsDialog.current?.close()}, ['Close']),
        ]),
    ];
};