// The transport behind every request to the home computer (app/js/multivista/transport/): the same-origin one hands
// window.fetch exactly what multivistaFetch and joining hand it, as before there was a transport; another transport
// put in its place carries every request, with the phone's token, and window.fetch sends nothing; and outside
// home-network mode the same-origin transport refuses by itself.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const env = await import('../../app/js/core/env.js');
const { SAME_ORIGIN_TRANSPORT } = await import('../../app/js/multivista/transport/same-origin.js');
const { transportKind, useTransport } = await import('../../app/js/multivista/transport/transport.js');
const { joinHomeComputer } = await import('../../app/js/multivista/joining.js');
const { getPairingDeviceKey } = await import('../../app/js/multivista/device-key.js');
const { multivistaFetch, storePairingToken } = await import('../../app/js/protocol/multivista.js');

let fetched;
beforeEach((context) => {
  location.hostname = 'pajaritos.local';
  location.search = '?diag';
  env.initPrivateHost();
  env.initMultivistaMode();
  storePairingToken('');
  fetched = [];
  context.mock.method(globalThis, 'fetch', async (...args) => {
    fetched.push(args);
    return Response.json({ state: 'approved', token: 't0ken' });
  });
});
afterEach(() => useTransport(SAME_ORIGIN_TRANSPORT));

test('requests go on the same origin unless another transport is put in its place', () => {
  assert.equal(transportKind(), 'same-origin');
});

test('the same-origin transport adds negotiation and preserves the request body', async () => {
  const init = { method: 'POST', body: 'line', headers: { 'Content-Type': 'text/plain' } };
  const response = await multivistaFetch('_diag?deviceName=x', init);
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0][0], '_diag?deviceName=x');
  assert.equal(fetched[0][1].headers.get('Accept'), 'application/msgpack');
  assert.equal(fetched[0][1].body, init.body);
  assert.equal(fetched[0][1].method, init.method);
  assert.equal(response.status, 200);
  // with a token, a copy of init whose headers add it, the rest unchanged
  storePairingToken('t0ken');
  await multivistaFetch('_video?id=1', init);
  const [, withToken] = fetched[1];
  assert.notEqual(withToken, init);
  assert.equal(withToken.method, 'POST');
  assert.equal(withToken.body, 'line');
  assert.equal(new Headers(withToken.headers).get('Authorization'), 'Bearer t0ken');
  assert.equal(new Headers(withToken.headers).get('Content-Type'), 'text/plain');
});

test('another transport carries every request with the token, and window.fetch sends nothing', async () => {
  const carried = [];
  useTransport({
    kind: 'direct',
    fetch: async (path, init) => {
      carried.push([path, init]);
      return Response.json({ state: 'approved', token: 't0ken' });
    },
  });
  assert.equal(transportKind(), 'direct');
  const joined = await joinHomeComputer({ invitation: 'inv1.s3cret', network: '' }, 'iPhone · 3f2a', () => {});
  assert.equal(joined, true);
  assert.equal(carried[0][0], '_pairing/request');
  assert.deepEqual(globalThis.MessagePack.decode(carried[0][1].body), {
    invitation: 'inv1.s3cret', name: 'iPhone · 3f2a', deviceKey: getPairingDeviceKey(),
  });
  await multivistaFetch('_instructions?deviceName=x', { cache: 'no-store' });
  const [path, init] = carried.at(-1);
  assert.equal(path, '_instructions?deviceName=x');
  assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer t0ken');
  assert.equal(init.cache, 'no-store');
  assert.deepEqual(fetched, []);
});

test('outside home-network mode the same-origin transport refuses by itself', async () => {
  location.hostname = 'pajaritos.app';
  env.initPrivateHost();
  env.initMultivistaMode();
  await assert.rejects(SAME_ORIGIN_TRANSPORT.fetch('_diag', { method: 'POST', body: 'x' }), {
    message: 'Home-network mode required',
  });
  assert.deepEqual(fetched, []);
});
