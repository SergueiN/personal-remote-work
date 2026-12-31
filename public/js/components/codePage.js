import {_div, _h1, _p, _label, _input, _button, _span, _main, _small, _form} from '../util/buildUI.js';
import {BRAND_SVG} from './welcome.js';

// Passive content: page.js decides WHEN this is rendered (the View switcher
// there uses `view == "CODE" && CodeScreen(store)`). This component never
// checks whether it should be visible.
//
// Reached from the welcome screen's always-visible button. The 12-digit code
// is required; the password box is optional — a non-empty password is cached
// on the server (and linked to this code) on success, a blank one deletes
// whatever password was cached.
export const CodeScreen = (store) => {
    return [
        _main({id: 'welcome'}, [
            CodeForm(store),
        ])
    ];
};

const CodeForm = (store) => {
    const {state: {Message, IsConnecting}} = store;
    return [
        _form({id: 'pair', method: 'post', onLoad: () => store.attachCodeSubmit()}, [
            _div({class: 'brand'}, [BRAND_SVG + ' Mint Remote']),
            _h1({}, ['Enter the access code']),
            _p({}, ['Type the 12 digits shown in the Linux terminal where you started Mint Remote. Optionally set a password so next time you can connect with just a password.']),
            _label({htmlFor: 'code'}, ['Access code']),
            _input({
                id: 'code',
                type: 'password',
                autocomplete: 'off',
                inputmode: 'numeric',
                maxlength: 14,
                placeholder: '0000 0000 0000',
                required: true,
                ref: store.refs.code,
            }),
            _label({htmlFor: 'password'}, ['New password (optional)']),
            _input({
                id: 'password',
                type: 'password',
                autocomplete: 'off',
                placeholder: 'Leave blank to forget the saved password',
                ref: store.refs.password,
            }),
            // View region: the Connect button is rebuilt (enabled/disabled) on every toggle.
            _span({style: {display: 'contents'}}, [
                IsConnecting.render((busy) =>
                    _button({id: 'connect', disabled: busy}, ['Connect'])
                )
            ]),
            // View region: status line, emptied by rendering null.
            _div({id: 'message', role: 'status'}, [
                Message.render((message) => message ? _span({}, [message]) : null)
            ]),
            _small({}, ['Private connection via Tailscale']),
        ])
    ];
};