import RFB from '/vnc/core/rfb.js';
import Keysyms from '/vnc/core/input/keysymdef.js';

const $ = id => document.getElementById(id);
let remote, zoomed = false;
$('connect').disabled = false;
$('message').textContent = '';

function end(message) {
  const old = remote;
  remote = null;
  old?.disconnect();
  $('guide').close();
  $('session').hidden = true;
  $('welcome').hidden = false;
  $('connect').disabled = false;
  $('message').textContent = message;
  keyboard(false);
  zoomed = false;
  $('zoom').textContent = 'Zoom';
  $('zoom').setAttribute('aria-pressed', 'false');
  $('screen').replaceChildren();
}
$('pair').onsubmit = async event => {
  event.preventDefault();
  const value = $('code').value.replace(/\s/g, '');
  if (!/^\d{12}$/.test(value)) {
    $('message').textContent = 'Enter all 12 digits.';
    return;
  }
  $('connect').disabled = true;
  $('code').value = '';
  $('code').blur();
  $('message').textContent = 'Connecting…';
  try {
    const response = await fetch('/pair', {method: 'POST', body: value, signal: AbortSignal.timeout(12000)});
    if (!response.ok) return end(({
      401:'Incorrect code. Check the PC terminal.',
      409:'Another session is active. End it first.',
      429:'Too many attempts. Wait one minute.',
      403:'Check the Tailscale account and Serve address.'
    })[response.status] || 'Could not authorize this browser.');
    $('welcome').hidden = true;
    $('session').hidden = false;
    const rfb = remote = new RFB($('screen'), 'wss://' + location.host + '/screen');
    rfb.scaleViewport = true;
    rfb.clipViewport = true;
    rfb.showDotCursor = true;
    rfb.background = '#040a0b';
    const timer = setTimeout(() => {
      if (remote === rfb) end('Desktop timed out. Check TigerVNC on the PC.');
    }, 15000);
    rfb.addEventListener('connect', () => clearTimeout(timer));
    rfb.addEventListener('disconnect', () => {
      clearTimeout(timer);
      if (remote === rfb) end('Disconnected. Enter the code to reconnect.');
    });
  } catch { end('Connection failed. Check Tailscale and the PC terminal.'); }
};
$('end').onclick = () => end('Session ended.');
window.addEventListener('pagehide', () => { if (remote) end('Session ended.'); });
$('help').onclick = () => $('guide').showModal();
$('zoom').onclick = () => {
  zoomed = !zoomed;
  remote.scaleViewport = !zoomed;
  remote.dragViewport = zoomed;
  $('zoom').textContent = zoomed ? 'Fit' : 'Zoom';
  $('zoom').setAttribute('aria-pressed', String(zoomed));
};
function keyboard(open) {
  $('keys').hidden = !open;
  $('keyboard').setAttribute('aria-pressed', String(open));
  $('typing').value = '';
  if (open) $('typing').focus();
  else $('typing').blur();
}
$('keyboard').onclick = () => keyboard($('keys').hidden);
for (const button of document.querySelectorAll('[data-key]')) {
  button.onpointerdown = event => event.preventDefault();
  button.onclick = () => remote?.sendKey(Number(button.dataset.key));
}
const typing = $('typing');
typing.onbeforeinput = event => {
  if (event.inputType === 'deleteContentBackward') {
    event.preventDefault();
    remote?.sendKey(0xff08);
  }
};
typing.onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    remote?.sendKey(0xff0d);
  }
};
function sendText() {
  const text = typing.value;
  typing.value = '';
  for (const character of text) remote?.sendKey(Keysyms.lookup(character.codePointAt(0)));
}
typing.oninput = event => { if (!event.isComposing) sendText(); };
typing.oncompositionend = () => queueMicrotask(sendText);
function size() {
  const viewport = window.visualViewport;
  if (!viewport || viewport.scale !== 1) return;
  $('session').style.height = viewport.height + 'px';
  $('session').style.top = viewport.offsetTop + 'px';
}
window.visualViewport?.addEventListener('resize', size);
window.visualViewport?.addEventListener('scroll', size);
size();
