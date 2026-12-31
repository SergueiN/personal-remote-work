import {_nav, _button, _span} from '../util/buildUI.js';

// Bottom navigation. Each reactive button lives in its own display:contents
// span so that rebuilding one view region never wipes its siblings.
export const NavBar = (store) => {
    const {state: {KeyboardOpen}} = store;
    return [
        _nav({}, [
            _span({style: {display: 'contents'}}, [
                KeyboardOpen.render((open) =>
                    _button({onClick: store.toggleKeyboard, 'aria-pressed': String(open)}, ['Keyboard'])
                )
            ]),
            _button({onClick: store.showGuide}, ['Help']),
            _button({id: 'end', onClick: () => store.end('Session ended.')}, ['End']),
        ])
    ];
};