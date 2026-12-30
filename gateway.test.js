import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import WebSocket from 'ws';
import { gateway } from './gateway.js';

const host = 'mint.example.ts.net', login = 'owner@example.org', code = '012345678901';
const defaults = {Host: host, Origin: 'https://' + host, 'Tailscale-User-Login': login};
async function setup(t) {
  const app = gateway({host, login, code, openDesktop: () => new PassThrough()});
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.stopSharing());
  const port = app.address().port;
  function http(path, body, overrides = {}) {
    return new Promise((resolve,reject) => {
      const req = request({hostname:'127.0.0.1',port, path, method: body ? 'POST' : 'GET',
        headers: {...defaults,...overrides}}, res => {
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
test('Private assets and same-origin checks', async t => {
  const {http} = await setup(t);
  assert.equal((await http('/')).status,200);
  assert.equal((await http('/',null,{'Tailscale-User-Login':''})).status,403);
  assert.equal((await http('/server.js')).status,404);
  assert.equal((await http('/vnc/core/rfb.js')).status,200);
  assert.equal((await http('/pair',code,{Origin:'https://elsewhere.invalid'})).status,403);
  assert.equal((await http('/pair',code,{Host:'elsewhere.invalid'})).status,403);
  assert.equal((await http('/pair',code,{'Tailscale-User-Login':'other'})).status,403);
});
test('Repeated failed codes trigger a cooldown', async t => {
  const {http} = await setup(t);
  for(let i=0; i<5; i++) assert.equal((await http('/pair','999999999999')).status,401);
  assert.equal((await http('/pair',code)).status,429);
});
test('Single-use WebSocket ticket, identity, origin and duplex transport', {timeout:5000}, async t => {
  const {http,connect} = await setup(t);
  const {cookie,status} = await http('/pair',code);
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
  assert.equal((await http('/pair',code)).status,409);
  const data = once(ws,'message');
  ws.send(Buffer.from([3,4,5]));
  assert.deepEqual((await data)[0],Buffer.from([3,4,5]));
  ws.close();
  await once(ws,'close');
  await denied(ticket);
  assert.equal((await http('/pair',code)).status,204);
});
