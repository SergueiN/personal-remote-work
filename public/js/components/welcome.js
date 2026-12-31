import {_div, _h1, _p, _label, _input, _button, _span, _main, _small, _form} from '../util/buildUI.js';

export const BRAND_SVG = '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="28" height="19" rx="4"/><path d="M11 28h10m-5-5v5M9 16l5-5 4 4 5-5"/></svg>';

// Passive content: page.js decides WHEN this is rendered (the View switcher
// there uses `view == "WELCOME" && WelcomeScreen(store)`). This component
// never checks whether it should be visible.
export const WelcomeScreen = (store) => {
    return [
        _main({id: 'welcome'}, [
            PairForm(store),
        ])
    ];
};

const PairForm = (store) => {
    const {state: {Message, IsConnecting}} = store;
    return [
        _form({id: 'pair', method: 'post', onLoad: () => store.attachPasswordSubmit()}, [
            _div({class: 'brand'}, [BRAND_SVG + ' Mint Remote']),
            _h1({}, ['Connect to your PC']),
            _p({}, ['Enter the password for this PC. Don\'t know it? Use the 12-digit access code instead.']),
            _label({htmlFor: 'password'}, ['Password']),
            _input({
                id: 'password',
                type: 'password',
                autocomplete: 'off',
                placeholder: 'Password',
                required: true,
                ref: store.refs.password,
            }),
            // View region: the Connect button is rebuilt (enabled/disabled) on every toggle.
            _span({style: {display: 'contents'}}, [
                IsConnecting.render((busy) =>
                    _button({id: 'connect', disabled: busy}, ['Connect'])
                )
            ]),
            // Always visible: navigates to the 12-digit-code page.
            _button({id: 'toCodePage', onClick: () => store.showCodePage()}, ['Use the 12-digit access code instead']),
            // View region: status line, emptied by rendering null.
            _div({id: 'message', role: 'status'}, [
                Message.render((message) => message ? _span({}, [message]) : null)
            ]),
            _small({}, ['Private connection via Tailscale']),
        ])
    ];
};