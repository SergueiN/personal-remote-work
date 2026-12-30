import {_span, _section, _div} from '../util/buildUI.js';
import {KeyBar} from './keyBar.js';
import {NavBar} from './navBar.js';

// Passive content: page.js decides WHEN this is rendered (the View switcher
// there uses `view == "SESSION" && SessionScreen(store)`). This component
// never checks whether it should be visible. The only view region inside is
// the component-internal KeyboardOpen toggle (not a page-level view decision).
export const SessionScreen = (store) => {
    const {state: {KeyboardOpen}} = store;
    return [
        _section({id: 'session', ref: store.refs.session}, [
            _div({id: 'screen', 'aria-label': 'Remote desktop', ref: store.refs.screen}),
            // View region: the pseudo-keyboard bar appears/disappears.
            _span({style: {display: 'contents'}}, [
                KeyboardOpen.render((open) => open ? [KeyBar(store)] : null)
            ]),
            NavBar(store),
        ])
    ];
};