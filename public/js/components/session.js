import {_section, _div} from '../util/buildUI.js';
import {Settings} from './settings.js';
import {Keyboard} from './keyboard.js';

// Passive content: page.js decides WHEN this is rendered (the View switcher
// there uses `view == "SESSION" && SessionScreen(store)`). This component
// never checks whether it should be visible.
export const SessionScreen = (store) => {
    return [
        _section({id: 'session', ref: store.refs.session}, [
            _div({id: 'screen', 'aria-label': 'Remote desktop', ref: store.refs.screen}),
            // Floating settings gear + widget-picker dialog (component-internal;
            // the dialog is opened via refs.settingsDialog.showModal()).
            Settings(store),
            // Floating keyboard button + on-screen keyboard overlay (visual only
            // for now — the keys send nothing to the remote desktop yet).
            Keyboard(store),
        ])
    ];
};