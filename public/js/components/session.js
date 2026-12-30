import {el, _span} from '../util/buildUI.js';
import {KeyBar} from './keyBar.js';
import {NavBar} from './navBar.js';

// The session section exists only while View == "SESSION". The whole <section>
// (including #screen, which the RFB client paints into) is created and torn
// down by this single view region.
export const SessionScreen = (store) => {
    const {state: {View}} = store;
    return [
        _span({style: {display: 'contents'}}, [
            View.render((view) => view == "SESSION" ? [SessionContent(store)] : null)
        ])
    ];
};

const SessionContent = (store) => {
    const {state: {KeyboardOpen}} = store;
    return [
        el('section', {id: 'session', ref: store.session}, [
            el('div', {id: 'screen', 'aria-label': 'Remote desktop', ref: store.screen}),
            // View region: the pseudo-keyboard bar appears/disappears.
            _span({style: {display: 'contents'}}, [
                KeyboardOpen.render((open) => open ? [KeyBar(store)] : null)
            ]),
            NavBar(store),
        ])
    ];
};