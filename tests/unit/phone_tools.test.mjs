// The public phone's settings against an in-memory computer. Never open a channel or read a device profile.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { stored } = installBrowserFixture();
const fixture = JSON.parse(readFileSync(new URL('../fixtures/direct_join_links.json', import.meta.url)));
const { address, udpPort, fingerprint } = fixture.valid[0].fields;
const saved = JSON.stringify({ address, udpPort, fingerprint });
const changed = JSON.stringify({ address, udpPort, fingerprint:'Y'.repeat(42) + 'A' });
const env = await import('../../app/js/core/env.js');
const { PAIRING_TOKEN_KEY: token } = await import('../../app/js/protocol/multivista.js');
const home = 'pajaritos-direct-home';
const { useTransport } = await import('../../app/js/multivista/transport/transport.js');
const { initPhoneTools } = await import('../../app/js/multivista/disconnect.js');

Object.assign(location, { href:'https://pajaritos.test/app/', origin:'https://pajaritos.test', hostname:'pajaritos.test', pathname:'/app/', hash:'' });
const get = id => document.getElementById(id);
const create = document.createElement;
document.createElement = () => ({ ...create(), setAttribute() {} });
// Replacing both credentials leaves the computer without closing the new tab's session.
document.documentElement.style = { removeProperty() {} };
get('multivista-banner').remove = () => {};
for (const id of ['home-computer-line','home-computer-state','toast-text','toast-action']) get(id).setAttribute = () => {};
get('family-card').classList = { toggle() {} };
get('more-tabs').querySelectorAll = get('more-downloads').querySelectorAll = () => [];
const toast = new Set();
get('toast').classList = { contains:key => toast.has(key), add:key => toast.add(key), remove:key => toast.delete(key) };
const tools = get('phone-tools');
const button = get('disconnect-phone');
const error = get('disconnect-error');
button.replaceChildren = child => { button.child = child; };
let confirmed, prompts, storage, requests, phoneTools;
globalThis.confirm = () => { prompts++; return confirmed; };
globalThis.addEventListener = (key, handler) => { if (key === 'storage') storage = handler; };
globalThis.ResizeObserver = class { observe() {} };

beforeEach(() => {
  stored.set(home, saved);
  stored.set(token, 'synthetic');
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(env.IS_MULTIVISTA, true);
  tools.hidden = error.hidden = true;
  button.disabled = false;
  confirmed = true;
  prompts = 0;
  requests = [];
  useTransport({
    kind:'direct',
    fetch(path, init) {
      return new Promise(resolve => {
        requests.push({ path, init, reply:status => resolve(new Response(null, { status })) });
      });
    },
  });
  phoneTools = initPhoneTools();
  phoneTools.paired('Synthetic computer');
  assert.equal(tools.hidden, false);
  assert.ok(button.child.textContent.includes('Synthetic computer'));
});

test('cancelling disconnect sends nothing, repeated taps share one attempt and a refusal can be retried', async () => {
  confirmed = false;
  await button.onclick();
  assert.equal(prompts, 1);
  assert.equal(requests.length, 0);
  confirmed = true;
  const pending = button.onclick();
  assert.equal(button.disabled, true);
  const repeated = button.onclick();
  assert.equal(requests.length, 1);
  assert.equal(prompts, 2);
  assert.equal(requests[0].path, '_pairing/disconnect');
  assert.equal(requests[0].init.method, 'POST');
  assert.ok(requests[0].init.headers.has('Authorization'));
  requests[0].reply(503);
  await Promise.all([pending, repeated]);
  assert.equal(button.disabled, false);
  assert.equal(error.hidden, false);
  assert.equal(stored.get(token), 'synthetic');
  assert.equal(stored.get(home), saved);
});

test('a silent peer cannot keep disconnect disabled, and a late 204 cannot revoke local pairing', async () => {
  const oldTimer = globalThis.setTimeout;
  let expire;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay !== 10000) return oldTimer(fn, delay, ...args);
    expire = fn;
    return null;
  };
  try {
    const pending = button.onclick();
    assert.equal(button.disabled, true);
    assert.ok(expire);
    expire();
    await pending;
    assert.equal(requests[0].init.signal.aborted, true);
    assert.equal(button.disabled, false);
    assert.equal(error.hidden, false);
    requests[0].reply(204);
    await new Promise(setImmediate);
    assert.equal(stored.get(token), 'synthetic');
    assert.equal(stored.get(home), saved);
  } finally {
    globalThis.setTimeout = oldTimer;
  }
});

test('a different computer paired in another tab hides stale tools and prevents any request', async () => {
  stored.set(home, changed);
  storage({ key:home, oldValue:saved, newValue:changed });
  assert.equal(tools.hidden, true);
  await button.onclick();
  assert.equal(prompts, 0);
  assert.equal(requests.length, 0);
  stored.set(home, saved);
  storage({ key:home, oldValue:changed, newValue:saved });
  assert.equal(tools.hidden, false);
});

test('a late success does not remove a replacement computer or its token', async () => {
  const pending = button.onclick();
  stored.set(home, changed);
  stored.set(token, 'replacement');
  try { storage({ key:home, oldValue:saved, newValue:changed }); } finally { requests[0].reply(204); }
  await pending;
  assert.equal(button.disabled, false);
  assert.equal(tools.hidden, true);
  assert.equal(error.hidden, true);
  assert.equal(stored.get(token), 'replacement');
  assert.equal(stored.get(home), changed);
});

for (const first of [home, token]) {
  test('a new pairing leaves the previous screen usable in either storage order, first ' + first, () => {
    toast.clear();
    for (const key of [first, first === home ? token : home]) {
      const next = key === home ? changed : 'replacement';
      stored.set(key, next);
      storage({key, newValue:next});
      assert.equal(env.IS_MULTIVISTA, key === first);
    }
    assert.equal(tools.hidden, true);
    assert.equal(stored.get(home), changed);
    assert.equal(stored.get(token), 'replacement');
    assert.deepEqual(requests, []);
    assert.equal(toast.has('is-on'), true);
  });
}

test('continuing locally after a refusal never disconnects or forgets the shared pairing', () => {
  const deviceKey = 'pajaritos-device-key:other';
  stored.set(deviceKey, 'untouched');
  const before = new Map(stored);
  phoneTools.refused();
  phoneTools.leaveThisTab();
  assert.equal(env.IS_MULTIVISTA, false);
  assert.equal(env.DIRECT_HOME, null);
  assert.equal(tools.hidden, true);
  assert.deepEqual(stored, before);
  assert.deepEqual(requests, []);
  assert.equal(prompts, 0);
});
