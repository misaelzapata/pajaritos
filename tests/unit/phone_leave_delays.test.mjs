// Exercise the real page mode without opening a network connection or running the deliberate stall loops.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { stored } = installBrowserFixture();
const env = await import('../../app/js/core/env.js');
const home = 'pajaritos-direct-home';
const fake = JSON.stringify({address:'192.168.1.7',udpPort:54321,fingerprint:'A'.repeat(43)});
const delays = () => [env.STALL_MS, env.READ_DELAY_MS, env.DISPATCH_DELAY_MS];
function openPage(url, {paired = false, denyHistory = false} = {}) {
  const page = new URL(url);
  stored.clear();
  if (paired) stored.set(home, fake);
  Object.assign(location, {origin:page.origin,hostname:page.hostname,hash:page.hash,search:page.search,href:page.href});
  const state = {position:7};
  const writes = [];
  globalThis.history = {
    state, replaceState(value, title, address) {
      if (denyHistory) throw new DOMException('Suspended page', 'SecurityError');
      writes.push({value, title, address});
    },
  };
  env.initPrivateHost();
  env.initMultivistaMode();
  env.initStallDelay();
  env.initMotionReadDelay();
  env.initDispatchDelay();
  return {state, writes};
}
const injected = 'stallMs=84&readDelayMs=12&dispatchDelayMs=9&readDelayMs=13';

test('ordinary and debug phone entries have no synthetic waits', () => {
  for (const paired of [false,true]) {
    for (const query of ['', '?debug=1']) {
      const {writes} = openPage('https://pajaritos.app/app/'+query, {paired});
      assert.deepEqual(delays(), [0,0,0]);
      env.leaveMultivista();
      assert.equal(writes.length, 0);
    }
  }
  openPage('https://pajaritos.app/app/?'+injected);
  assert.deepEqual(delays(), [0,0,0]);
});

for (const paired of [false,true]) {
  test('clear synthetic waits and preserve the rest of the URL on exit, direct='+paired, () => {
    const origin = paired ? 'https://pajaritos.app/app/?' : 'https://localhost/app/?diag=1&';
    const {state,writes} = openPage(origin+injected+'&lang=en&phone=fake#visits', {paired});
    assert.equal(env.IS_MULTIVISTA,true);
    assert.deepEqual(delays(),[84,12,9]);
    env.leaveMultivista();
    assert.equal(env.IS_MULTIVISTA,false);
    assert.deepEqual(delays(),[0,0,0]);
    assert.equal(writes.length,1);
    assert.equal(writes[0].value,state);
    assert.equal(writes[0].address.href, location.origin+'/app/?lang=en&phone=fake#visits');
    if (paired) assert.equal(stored.get(home),fake);
  });
}
test('history refusal cannot stop teardown of the active tab', () => {
  openPage('https://localhost/app/?diag&'+injected, {denyHistory:true});
  assert.deepEqual(delays(),[84,12,9]);
  env.leaveMultivista();
  assert.equal(env.IS_MULTIVISTA,false);
  assert.deepEqual(delays(),[0,0,0]);
});
