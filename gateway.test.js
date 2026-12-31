import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import WebSocket from 'ws';
import { gateway } from './gateway.js';

const host = 'mint.example.ts.net', login = 'owner@example.org', code = '012345678901';
const defaults = {Host: host, Origin: 'https://' + host, 'Tailscale-User-Login': login};
async function setup(t, opts = {}) {
  const app = gateway({host, login, code, openDesktop: () => new PassThrough(), ...opts});
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.stopSharing());
  const port = app.address().port;
  function http(path, body, overrides = {}) {
    return new Promise((resolve,reject) => {
      const req = request({hostname:'127.0.0.1',port, path, method: body ? 'POST' : 'GET',
        headers:{...defaults,...overrides},
        ...(body ? {'Content-Type':'application/json'} : {})}, res => {
        res.resume();
        resolve({status:res.statusCode, cookie:res.headers['set-cookie']?.[0]});
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  const connect = (cookie, overrides = {}) => new WebSocket('ws://127.0.0.1:' + port + '/screen',
    {headers:{...defaults,Cookie:cookie,...overrides}});
  return {http,connect};
}
const json = value => JSON.stringify(value);
test('Private assets and same-origin checks', async t => {
  const {http} = await setup(t);
  assert.equal((await http('/')).status,200);
  assert.equal((await http('/',null,{'Tailscale-User-Login':''})).status,403);
  assert.equal((await http('/server.js')).status,404);
  assert.equal((await http('/vnc/core/rfb.js')).status,200);
  assert.equal((await http('/pair',json({code}),{Origin:'https://elsewhere.invalid'})).status,403);
  assert.equal((await http('/pair',json({code}),{Host:'elsewhere.invalid'})).status,403);
  assert.equal((await http('/pair',json({code}),{'Tailscale-User-Login':'other'})).status,403);
});
test('Repeated failed codes trigger a cooldown', async t => {
  const {http} = await setup(t);
  for(let i=0; i<5; i++) assert.equal((await http('/pair',json({code:'999999999999'}))).status,401);
  assert.equal((await http('/pair',json({code}))).status,429);
});
test('Password login: default password, 5 wrong attempts delete it, success resets the counter', async t => {
  const {http} = await setup(t, {password:'secret'});
  assert.equal((await http('/pair',json({password:'secret'}))).status,204);
  // Four wrong attempts must not delete the password yet...
  for(let i=0; i<4; i++) assert.equal((await http('/pair',json({password:'wrong'}))).status,401);
  assert.equal((await http('/pair',json({password:'secret'}))).status,204); // success resets the counter
  // ...five in a row do: the cached password is deleted.
  for(let i=0; i<5; i++) assert.equal((await http('/pair',json({password:'wrong'}))).status,401);
  assert.equal((await http('/pair',json({password:'secret'}))).status,401);
  assert.equal((await http('/pair',json({password:''}))).status,401);
});
test('Password login without a cached password always fails', async t => {
  const {http} = await setup(t);
  for(let i=0; i<3; i++) assert.equal((await http('/pair',json({password:'anything'}))).status,401);
  assert.equal((await http('/pair',json({code}))).status,204); // the code still works
});
test('Code page links the password: blank deletes it, non-empty replaces it', async t => {
  const {http} = await setup(t, {password:'old'});
  // Correct code with a blank password deletes the cached one.
  assert.equal((await http('/pair',json({code,password:''}))).status,204);
  assert.equal((await http('/pair',json({password:'old'}))).status,401);
  // Correct code with a new password caches it.
  assert.equal((await http('/pair',json({code,password:'new'}))).status,204);
  assert.equal((await http('/pair',json({password:'new'}))).status,204);
  assert.equal((await http('/pair',json({password:'old'}))).status,401);
});
test('Single-use WebSocket ticket, identity, origin and duplex transport', {timeout:5000}, async t => {
  const {http,connect} = await setup(t);
  const {cookie,status} = await http('/pair',json({code}));
  assert.equal(status,204);
  assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
  const ticket = cookie.split(';')[0];
  async function denied(value, overrides) {
    await assert.rejects(once(connect(value,overrides),'open'),/403/);
  }
  await denied('x=y');
  await denied(ticket,{Origin:'https://elsewhere.invalid'});
  await denied(ticket,{'Tailscale-User-Login':'other'});
  const ws = connect(ticket);
  await once(ws,'open');
  assert.equal((await http('/pair',json({code}))).status,409);
  const data = once(ws,'message');
  ws.send(Buffer.from([3,4,5]));
  assert.deepEqual((await data)[0],Buffer.from([3,4,5]));
  ws.close();
  await once(ws,'close');
  await denied(ticket);
  assert.equal((await http('/pair',json({code}))).status,204);
});