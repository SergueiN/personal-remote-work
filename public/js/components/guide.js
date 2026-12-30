import {el, _h2, _p, _form, _button} from '../util/buildUI.js';

// Static help dialog — built once at bootstrap, opened via store.showGuide().
export const GuideDialog = (store) => {
    return [
        el('dialog', {id: 'guide', ref: store.guide}, [
            _h2({}, ['Touch controls']),
            _p({}, ['Tap to click. Double tap to open. Hold to right-click. Scroll with two fingers.']),
            _p({}, ['In fit mode, drag to move items. In zoom mode, drag to pan around the desktop. Tap Fit to return.']),
            _p({}, ['Tap a text field on your PC, then Keyboard. Characters go straight to the PC.']),
            _form({method: 'dialog'}, [
                _button({}, ['Got it']),
            ]),
        ])
    ];
};