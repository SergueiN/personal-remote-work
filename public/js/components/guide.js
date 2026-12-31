import {_dialog, _h2, _p, _form, _button} from '../util/buildUI.js';

// Static help dialog — built once at bootstrap, opened via store.showGuide().
export const GuideDialog = (store) => {
    return [
        _dialog({id: 'guide', ref: store.refs.guide}, [
            _h2({}, ['Touch controls']),
            _p({}, ['Slide anywhere on the screen to move the cursor. Tap to click, hold to right-click.']),
            _p({}, ['Pinch to zoom. The zoomed view follows the cursor: it stays centered while the cursor is mid-screen, and aligns toward whichever edge or corner the cursor reaches.']),
            _p({}, ['Tap a text field on your PC, then Keyboard. Characters go straight to the PC.']),
            _form({method: 'dialog'}, [
                _button({}, ['Got it']),
            ]),
        ])
    ];
};