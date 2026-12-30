import {el, _div, _h1, _p, _label, _input, _button, _span} from '../util/buildUI.js';

const BRAND_SVG = '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="28" height="19" rx="4"/><path d="M11 28h10m-5-5v5M9 16l5-5 4 4 5-5"/></svg>';

// The View value decides whether the welcome screen (pairing form) or the
// session section is on screen. Each branch renders the full content of the
// region; the display:contents span is the region's dedicated container.
export const WelcomeScreen = (store) => {
    const {state: {View}} = store;
    return [
        _span({style: {display: 'contents'}}, [
            View.render((view) => view == "WELCOME" ? [WelcomeContent(store)] : null)
        ])
    ];
};

const WelcomeContent = (store) => {
    return [
        el('main', {id: 'welcome'}, [
            PairForm(store),
        ])
    ];
};

const PairForm = (store) => {
    const {state: {Message, IsConnecting}} = store;
    return [
        el('form', {id: 'pair', method: 'post', onLoad: () => store.attachPairSubmit()}, [
            _div({class: 'brand'}, [BRAND_SVG + ' Mint Remote']),
            _h1({}, ['Connect to your PC']),
            _p({}, ['Enter the 12 digits shown in the Linux terminal where you started Mint Remote.']),
            _label({htmlFor: 'code'}, ['Access code']),
            _input({
                id: 'code',
                type: 'password',
                autocomplete: 'off',
                inputmode: 'numeric',
                maxlength: 14,
                placeholder: '0000 0000 0000',
                required: true,
                ref: store.code,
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
            el('small', {}, ['Private connection via Tailscale']),
        ])
    ];
};