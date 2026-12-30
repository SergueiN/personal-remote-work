import {_div, _button, _input} from '../util/buildUI.js';

const PSEUDO_KEYS = [
    [65307, 'Esc'],
    [65289, 'Tab'],
    [65288, '⌫'],
    [65293, 'Enter'],
];

// Extra keys for typing on the PC. Rebuilt (input included) whenever the
// KeyboardOpen value toggles; onLoad re-attaches the manual DOM listeners.
export const KeyBar = (store) => {
    return [
        _div({id: 'keys', ref: store.refs.keys, onLoad: () => store.attachKeyBarPointerPrevention()}, [
            ...PSEUDO_KEYS.map(([keysym, label]) =>
                _button({onClick: () => store.sendKey(keysym)}, [label])
            ),
            _input({
                id: 'typing',
                'aria-label': 'Type on PC',
                placeholder: 'Type on PC',
                autocomplete: 'off',
                autocapitalize: 'off',
                spellcheck: false,
                autocorrect: 'off',
                ref: store.refs.typing,
                onLoad: () => store.attachTypingHandlers(),
            }),
        ])
    ];
};