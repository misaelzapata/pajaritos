// The direct mode on the public site (app/js/core/env.js, app/js/multivista/joining.js, direct-home.js): a page opened
// from a direct QR may only ask that computer to join, over the data channel; once allowed, the phone keeps the
// computer's address and certificate with its token and starts again in home-network mode, reaching it directly; a
// refused phone keeps nothing; a broken QR, a home server's own address and a kept value that is no home turn nothing on.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { stored } = installBrowserFixture();
const links = JSON.parse(fs.readFileSync(new URL('../fixtures/direct_join_links.json', import.meta.url), 'utf8'));
const env = await import('../../app/js/core/env.js');
const { canPrepareCamera, initJoining, joinDirectly, joinHomeComputer } = await import('../../app/js/multivista/joining.js');
const { initTransport, transportKind, useTransport } = await import('../../app/js/multivista/transport/transport.js');
const { SAME_ORIGIN_TRANSPORT } = await import('../../app/js/multivista/transport/same-origin.js');
const { multivistaFetch, onTokenRefused, pairingToken, storePairingToken } = await import('../../app/js/protocol/multivista.js');
const { getPairingDeviceKey } = await import('../../app/js/multivista/device-key.js');

const VALID = links.valid[0];
const FRAGMENT = VALID.link.slice(links.app.length);
const HOME_KEY = 'pajaritos-direct-home';
let addresses, reloads;

function openPage(hostname, { hash = '', search = '' } = {}) {
  Object.assign(location, { hostname, origin: 'https://' + hostname, hash, search, pathname: '/' });
  env.initPrivateHost();
  env.initMultivistaMode();
  useTransport(SAME_ORIGIN_TRANSPORT);
}
beforeEach(() => {
  stored.clear();
  addresses = [];
  reloads = 0;
  globalThis.history = { state: null, replaceState: (state, title, address) => addresses.push(address) };
  location.reload = () => reloads++;
});

test('a page opened from a direct QR may only join, and reaches that computer directly', async () => {
  openPage('pajaritos.app', { hash: FRAGMENT });
  assert.equal(env.IS_JOINING_DIRECTLY, true);
  assert.equal(env.IS_MULTIVISTA, false, 'nothing but joining talks to the computer before it allows the phone');
  const { address, udpPort, fingerprint, invitation } = env.DIRECT_HOME;
  assert.deepEqual({ address, udpPort, fingerprint, invitation }, {
    address: VALID.fields.address, udpPort: VALID.fields.udpPort, fingerprint: VALID.fields.fingerprint,
    invitation: VALID.fields.invitation,
  });
  await initTransport();
  assert.equal(transportKind(), 'direct');
});

test("a broken QR and a home server's own address turn no direct home on", async () => {
  openPage('pajaritos.app', { hash: links.broken[0].fragment });
  assert.deepEqual([env.IS_JOINING_DIRECTLY, env.DIRECT_HOME, env.IS_MULTIVISTA], [false, null, false]);
  openPage('pajaritos.local', { hash: FRAGMENT, search: '?diag' });
  assert.deepEqual([env.IS_JOINING_DIRECTLY, env.DIRECT_HOME, env.IS_MULTIVISTA], [false, null, true]);
  await initTransport();
  assert.equal(transportKind(), 'same-origin');
  stored.set(HOME_KEY, JSON.stringify({ address: '8.8.8.8', udpPort: 8793, fingerprint: VALID.fields.fingerprint }));
  openPage('pajaritos.app');
  assert.deepEqual([env.DIRECT_HOME, env.IS_MULTIVISTA], [null, false]);
});

test('an allowed phone keeps the home and its token, and starts again in home-network mode', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  openPage('pajaritos.app', { hash: FRAGMENT });
  const asked = [];
  useTransport({
    kind: 'direct',
    fetch: async (path, init) => {
      asked.push([path, init.body && globalThis.MessagePack.decode(init.body)]);
      return Response.json({ state: 'approved', token: 't0ken', computer: 'MacBook de Ana' });
    },
  });
  storePairingToken('an earlier token');
  const shown = [];
  assert.equal(await joinDirectly((title) => shown.push(title.messageId)), true);
  assert.deepEqual(addresses, ['/'], 'the invitation left the address bar');
  assert.equal(asked[0][0], '_pairing/request');
  assert.equal(asked[0][1].invitation, VALID.fields.invitation);
  assert.equal(asked[0][1].deviceKey, getPairingDeviceKey());
  assert.match(asked[0][1].deviceKey, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(pairingToken(), 't0ken');
  assert.equal(shown.at(-1), 'joining.thisPhoneIsConnected');
  assert.equal(reloads, 1);
  context.mock.timers.tick(3000);
  assert.equal(reloads, 1);

  openPage('pajaritos.app');
  assert.deepEqual([env.IS_JOINING_DIRECTLY, env.IS_MULTIVISTA], [false, true]);
  assert.deepEqual(env.DIRECT_HOME, {
    address: VALID.fields.address, udpPort: VALID.fields.udpPort, fingerprint: VALID.fields.fingerprint,
  });
  await initTransport();
  assert.equal(transportKind(), 'direct');
});

test('a refused phone keeps no home and no token', async () => {
  openPage('pajaritos.app', { hash: FRAGMENT });
  useTransport({ kind: 'direct', fetch: async () => Response.json({ state: 'refused' }, { status: 403 }) });
  assert.equal(await joinDirectly(() => {}), false);
  assert.equal(stored.has(HOME_KEY), false);
  assert.equal(pairingToken(), '');
  assert.equal(reloads, 0);
});

test('rescanning the same computer authenticates the previous pairing despite an address change', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  stored.set(HOME_KEY, JSON.stringify({
    address: '10.0.0.8', udpPort: 40000, fingerprint: VALID.fields.fingerprint,
  }));
  storePairingToken('previous pairing');
  openPage('pajaritos.app', { hash: FRAGMENT });
  let authorization;
  useTransport({
    kind: 'direct',
    fetch: async (path, init) => {
      authorization = new Headers(init.headers).get('Authorization');
      assert.equal(pairingToken(), 'previous pairing', 'a pending rescan keeps its existing token');
      return Response.json({ state: 'approved', token: 'replacement pairing' });
    },
  });
  assert.equal(await joinDirectly(() => {}), true);
  assert.equal(authorization, 'Bearer previous pairing');
  assert.equal(pairingToken(), 'replacement pairing');
  assert.equal(JSON.parse(stored.get(HOME_KEY)).address, VALID.fields.address);
});

test('a different direct certificate receives no previous token and refusal preserves the existing pairing', async () => {
  const previousHome = { address: VALID.fields.address, udpPort: VALID.fields.udpPort, fingerprint: 'A'.repeat(43) };
  stored.set(HOME_KEY, JSON.stringify(previousHome));
  storePairingToken('another computers token');
  openPage('pajaritos.app');
  const previousDeviceKey = getPairingDeviceKey();
  openPage('pajaritos.app', { hash: FRAGMENT });
  let authorization, askedDeviceKey;
  useTransport({
    kind: 'direct',
    fetch: async (path, init) => {
      authorization = new Headers(init.headers).get('Authorization');
      askedDeviceKey = globalThis.MessagePack.decode(init.body).deviceKey;
      return Response.json({ state: 'refused' }, { status: 403 });
    },
  });
  assert.equal(await joinDirectly(() => {}), false);
  assert.equal(authorization, null);
  assert.notEqual(askedDeviceKey, previousDeviceKey, 'another engine receives neither the old token nor its secret identity');
  assert.equal(askedDeviceKey, getPairingDeviceKey());
  assert.equal(pairingToken(), 'another computers token');
  assert.deepEqual(JSON.parse(stored.get(HOME_KEY)), previousHome);
});

test('a refused rescan of the same computer keeps the previous home and token', async () => {
  const previousHome = { address: VALID.fields.address, udpPort: VALID.fields.udpPort, fingerprint: VALID.fields.fingerprint };
  stored.set(HOME_KEY, JSON.stringify(previousHome));
  storePairingToken('previous pairing');
  openPage('pajaritos.app', { hash: FRAGMENT });
  useTransport({ kind: 'direct', fetch: async () => Response.json({ state: 'refused' }, { status: 403 }) });
  assert.equal(await joinDirectly(() => {}), false);
  assert.equal(pairingToken(), 'previous pairing');
  assert.deepEqual(JSON.parse(stored.get(HOME_KEY)), previousHome);
});

test('a same-origin rescan carries the existing token until approval', async () => {
  openPage('pajaritos.local', { search: '?diag' });
  storePairingToken('previous pairing');
  let authorization, askedDeviceKey;
  useTransport({
    kind: 'same-origin',
    fetch: async (path, init) => {
      authorization = new Headers(init.headers).get('Authorization');
      askedDeviceKey = globalThis.MessagePack.decode(init.body).deviceKey;
      return Response.json({ state: 'approved', token: 'replacement pairing' });
    },
  });
  assert.equal(await joinHomeComputer({ invitation: 'scan.again', network: '' }, 'Camera', () => {}), true);
  assert.equal(authorization, 'Bearer previous pairing');
  assert.equal(askedDeviceKey, getPairingDeviceKey());
  assert.equal(pairingToken(), 'replacement pairing');
});

test('losing the pairing token still presents the remembered device key when asking to join again', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  openPage('pajaritos.app', { hash: FRAGMENT });
  const rememberedKey = getPairingDeviceKey();
  storePairingToken('');
  let asked;
  useTransport({
    kind: 'direct',
    fetch: async (path, init) => {
      asked = { headers: new Headers(init.headers), body: globalThis.MessagePack.decode(init.body) };
      return Response.json({ state: 'approved', token: 'restored pairing' });
    },
  });
  assert.equal(await joinDirectly(() => {}), true);
  assert.equal(asked.headers.get('Authorization'), null);
  assert.equal(asked.body.deviceKey, rememberedKey);
  assert.equal(pairingToken(), 'restored pairing');
});

test('a late rejection for the previous token cannot disconnect a renewed page', async () => {
  stored.set(HOME_KEY, JSON.stringify(VALID.fields));
  openPage('pajaritos.app');
  storePairingToken('earlier');
  let refusals = 0;
  onTokenRefused(() => refusals++);
  useTransport({ kind: 'direct', fetch: async () => {
    storePairingToken('replaced in another page');
    return Response.json({ state: 'revoked' }, { status: 401 });
  } });
  assert.equal((await multivistaFetch('_pairing/check')).status, 401);
  assert.equal(refusals, 0);
  assert.equal(pairingToken(), 'replaced in another page');
});

test('a refusal pauses reports until another page supplies a new pairing', async () => {
  stored.set(HOME_KEY, JSON.stringify(VALID.fields));
  openPage('pajaritos.app');
  storePairingToken('revoked');
  let refusals = 0;
  const requests = [];
  onTokenRefused(() => refusals++);
  useTransport({ kind: 'direct', fetch: async (path, init) => {
    requests.push(new Headers(init.headers).get('Authorization'));
    return new Response(null, { status: requests.length === 1 ? 401 : 204 });
  } });
  assert.equal((await multivistaFetch('_pairing/check')).status, 401);
  assert.equal((await multivistaFetch('_instructions')).status, 401);
  assert.deepEqual(requests, ['Bearer revoked']);
  assert.equal(refusals, 1);
  storePairingToken('renewed');
  assert.equal((await multivistaFetch('_instructions')).status, 204);
  assert.deepEqual(requests, ['Bearer revoked', 'Bearer renewed']);
});

test('an unpaired direct page never sends a report with no token or a different computer’s token', async () => {
  stored.set(HOME_KEY, JSON.stringify(VALID.fields));
  openPage('pajaritos.app');
  let requests = 0;
  onTokenRefused(() => {});
  useTransport({ kind: 'direct', fetch: async () => { requests++; return new Response(); } });
  assert.equal((await multivistaFetch('_diag')).status, 401);
  stored.set(HOME_KEY, JSON.stringify({ ...VALID.fields, fingerprint: 'A'.repeat(43) }));
  storePairingToken('new computer');
  assert.equal((await multivistaFetch('_diag')).status, 401);
  assert.equal(requests, 0);
});

test('a delayed approval cannot overwrite a working token installed by a later approval', async () => {
  stored.set(HOME_KEY, JSON.stringify(VALID.fields));
  openPage('pajaritos.app', { hash: FRAGMENT });
  storePairingToken('original');
  useTransport({
    kind: 'direct',
    fetch: async path => {
      if (path === '_pairing/check') return Response.json({ state: 'revoked' }, { status: 401 });
      storePairingToken('newer');
      return Response.json({ state: 'approved', token: 'older' });
    },
  });
  assert.equal(await joinDirectly(() => {}), false);
  assert.equal(pairingToken(), 'newer');
  assert.equal(reloads, 0);
});

for (const renewed of [true, false]) {
  test(renewed ? 'a rescan during a delayed check cannot start another tab’s camera'
    : 'a transient startup failure still retries with the same pairing', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = globalThis.sessionStorage;
    const start = JSON.stringify({ fingerprint: VALID.fields.fingerprint, time: Date.now() });
    globalThis.sessionStorage = { getItem: () => start, removeItem() {} };
    t.after(() => { globalThis.sessionStorage = previous; });
    stored.set(HOME_KEY, JSON.stringify(VALID.fields));
    storePairingToken('initial');
    openPage('pajaritos.app');
    const sent = [];
    let starts = 0;
    useTransport({
      kind: 'direct',
      fetch: async (path, init) => {
        sent.push([path, new Headers(init.headers).get('Authorization')]);
        if (sent.length === 1) throw new TypeError('temporarily offline');
        return Response.json({ state: 'paired' });
      },
    });
    const done = initJoining(() => starts++, 'v1');
    await new Promise(resolve => setImmediate(resolve));
    if (renewed) storePairingToken('another session');
    t.mock.timers.tick(3000);
    await done;
    assert.equal(sent.length, renewed ? 1 : 2);
    assert.ok(sent.every(([path, auth]) => path.startsWith('_pairing/check?camera=starting') && auth === 'Bearer initial'));
    assert.equal(starts, renewed ? 0 : 1);
  });
}

test('a 401 on the post-scan camera check closes the channel once and never retries the rejected token', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const previous = globalThis.sessionStorage;
  const start = JSON.stringify({ fingerprint: VALID.fields.fingerprint, time: Date.now() });
  globalThis.sessionStorage = { getItem: () => start, removeItem() {} };
  const originalDocument = globalThis.document;
  let shown;
  const element = () => ({
    setAttribute() {}, append() {}, focus() {}, querySelector: element, contains: child => child === shown,
    classList: { add() {} }, style:{},
  });
  const children = [];
  globalThis.document = {
    addEventListener() {},
    createElement:element, getElementById: id => id === 'joining-screen' ? shown : element(),
    body: { children, append(screen) { children.push(screen); shown = screen; } },
  };
  t.after(() => {
    globalThis.sessionStorage = previous;
    globalThis.document = originalDocument;
    onTokenRefused(() => {});
  });
  stored.set(HOME_KEY, JSON.stringify(VALID.fields));
  storePairingToken('removed');
  openPage('pajaritos.app');
  let closes = 0, starts = 0, refusals = 0;
  const requests = [];
  useTransport({
    kind: 'direct',
    close: () => closes++,
    fetch: async path => { requests.push(path); return new Response(null, { status: 401 }); },
  });
  const done = initJoining(() => starts++, 'v1', { refused: () => refusals++ });
  for (let step = 0; step < 20; step++) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(3000);
    assert.equal((await multivistaFetch('_instructions')).status, 401);
  }
  await done;
  assert.deepEqual(requests, ['_pairing/check?camera=starting&version=v1']);
  assert.equal(shown.id, 'joining-screen');
  assert.deepEqual([closes, starts, refusals], [1, 0, 1]);
});

test('a diagnostic from a replaced tab cannot send a request or open the revocation dialog', async () => {
  stored.set(HOME_KEY, JSON.stringify(VALID.fields));
  storePairingToken('first');
  openPage('pajaritos.app');
  let changes = 0;
  const calls = [];
  useTransport({
    kind: 'direct',
    fetch: async path => {
      calls.push(path);
      return Response.json({ state: 'paired', computer: 'Test' });
    },
  });
  await initJoining(() => assert.fail('a returning tab cannot start the camera'), 'v1', {
    paired() {},
    leaveIfReplaced() {
      changes++;
      return true;
    },
    refused: () => assert.fail('an old tab cannot demand another QR'),
  });
  const other = JSON.stringify({ ...VALID.fields, fingerprint: 'A'.repeat(43) });
  stored.set(HOME_KEY, other);
  storePairingToken('next');
  assert.equal((await multivistaFetch('_diag')).status, 401);
  assert.equal(changes, 1);
  assert.deepEqual(calls, ['_pairing/check']);
  assert.equal(stored.get(HOME_KEY), other);
  assert.equal(pairingToken(), 'next');
});

function invitationInProgress(fetch) {
  openPage('pajaritos.app', { hash: FRAGMENT });
  location.href = 'https://pajaritos.app/app/';
  for (const id of ['home-computer-state', 'home-computer-line']) document.getElementById(id).setAttribute = () => {};
  storePairingToken('earlier phone');
  const log = { events: [], closes: 0 };
  useTransport({ kind: 'direct', fetch, close() { log.closes++; } });
  log.result = joinDirectly((title, detail, scan, offline, cancel) => {
    log.events.push({ id: title.messageId, scan, cancel });
  });
  return log;
}

const nextTask = () => new Promise((resolve) => setImmediate(resolve));

for (const stage of ['request', 'reply', 'poll']) {
  test('cancelling a QR while awaiting ' + stage + ' discards late approval without changing the old pairing', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let resume, requestSignal;
    const call = invitationInProgress(async (path, { signal }) => {
      if (stage === 'poll' && !path.includes('?')) return Response.json({ state: 'pending', request: 'q1' });
      requestSignal = signal;
      const reply = new Promise((resolve) => { resume = resolve; });
      if (stage === 'reply') {
        const response = Response.json({});
        response.json = () => reply;
        return response;
      }
      return reply;
    });
    await nextTask();
    const cancel = call.events.at(-1).cancel;
    assert.equal(typeof cancel, 'function');
    cancel();
    assert.equal(await call.result, false);
    assert.equal(requestSignal.aborted, true);
    assert.equal(call.closes, 1);
    const accepted = { state: 'approved', token: 'late' };
    resume(stage === 'reply' ? accepted : Response.json(accepted));
    await nextTask();
    t.mock.timers.tick(60000);
    assert.deepEqual([env.IS_JOINING_DIRECTLY, env.IS_MULTIVISTA, env.DIRECT_HOME], [false, false, null]);
    assert.equal(pairingToken(), 'earlier phone');
    assert.equal(stored.has(HOME_KEY), false);
    assert.equal(reloads, 0);
    assert.ok(!call.events.some(({ id }) => id === 'joining.thisPhoneIsConnected'));
  });
}

test('a QR whose computer goes offline while awaiting approval offers a new scan and stops retrying', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let requests = 0;
  const call = invitationInProgress(async () => {
    if (++requests === 1) return Response.json({ state: 'pending', request: 'q1' });
    throw new TypeError('offline');
  });
  await nextTask();
  for (let retry = 0; retry < 3; retry++) {
    t.mock.timers.tick(3000);
    await nextTask();
  }
  assert.equal(requests, 4);
  assert.equal(call.events.at(-1).scan, true);
  assert.equal(await call.result, false);
  assert.equal(typeof call.events.at(-1).cancel, 'function');
  t.mock.timers.tick(600000);
  await nextTask();
  assert.equal(requests, 4);
  assert.equal(pairingToken(), 'earlier phone');
  assert.equal(reloads, 0);
});

test('waiting for the first QR reply body stops at the same deadline as the request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const call = invitationInProgress(async (path, init) => {
    signal = init.signal;
    const response = Response.json({});
    response.json = () => new Promise(() => {});
    return response;
  });
  await nextTask();
  t.mock.timers.tick(19999);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(await call.result, false);
  assert.equal(signal.aborted, true);
  assert.equal(call.events.at(-1).scan, true);
  assert.equal(typeof call.events.at(-1).cancel, 'function');
});

test('a suspended phone ignores approval after the computer request expires', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let approve;
  const call = invitationInProgress(async path => {
    if (!path.includes('?')) return Response.json({ state: 'pending', request: 'q1' });
    return new Promise(resolve => { approve = () => resolve(Response.json({ state: 'approved', token: 'late' })); });
  });
  await nextTask();
  t.mock.timers.setTime(Date.now() + 600001);
  approve();
  assert.equal(await call.result, false);
  assert.equal(call.events.at(-1).id, 'joining.thatRequestIsGone');
  assert.equal(call.events.at(-1).scan, true);
  assert.equal(pairingToken(), 'earlier phone');
  assert.equal(reloads, 0);
});

test('a suspended post-approval check aborts after 5 s, reports retries and never opens after timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const previous = globalThis.sessionStorage;
  const start = JSON.stringify({ fingerprint: VALID.fields.fingerprint, time: Date.now() });
  globalThis.sessionStorage = { getItem: () => start, removeItem() {} };
  t.after(() => { globalThis.sessionStorage = previous; });
  stored.set(HOME_KEY, JSON.stringify(VALID.fields));
  storePairingToken('initial');
  openPage('pajaritos.app');
  const states = [], checks = [];
  let starts = 0;
  const flush = () => new Promise(resolve => setImmediate(resolve));
  useTransport({
    kind: 'direct',
    fetch: (path, {signal}) => new Promise(resolve => checks.push({signal, resolve})),
  });
  const verification = initJoining(() => starts++, 'v1', null, null, state => states.push(state));
  for (let i = 0; i < 4; i++) {
    await flush();
    assert.equal(checks.length, i + 1);
    t.mock.timers.tick(4999);
    assert.equal(checks[i].signal.aborted, false);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(checks[i].signal.aborted, true);
    if (i < 3) {
      assert.equal(states.at(-1), 'retrying');
      t.mock.timers.tick(3000);
    }
  }
  await verification;
  for (const check of checks) check.resolve(Response.json({state:'paired'}));
  await flush();
  assert.deepEqual(states, ['checking', 'retrying', 'retrying', 'retrying', 'unreachable', 'finished']);
  assert.equal(starts, 0);
});

for (const scenario of ['silent', 'refused', 'replaced', 'left']) {
  test('a phone that was watching resumes with its countdown when the computer never answers, ' + scenario, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const previous = globalThis.sessionStorage;
    globalThis.sessionStorage = { getItem: () => null, removeItem() {} };
    t.after(() => { globalThis.sessionStorage = previous; });
    stored.set(HOME_KEY, JSON.stringify(VALID.fields));
    storePairingToken('initial');
    openPage('pajaritos.app');
    const states = [], starts = [], checks = [];
    const flush = () => new Promise(resolve => setImmediate(resolve));
    useTransport({
      kind: 'direct',
      fetch: (path, {signal}) => new Promise(resolve => checks.push({signal, resolve})),
    });
    const verification = initJoining((paired, source) => { starts.push([source, paired()]); },
      'v1', null, null, state => states.push(state), true);
    for (let i = 0; i < 4; i++) {
      await flush();
      assert.equal(checks.length, i + 1);
      if (i === 3 && scenario === 'refused') {
        checks[i].resolve(Response.json({state: 'refused'}));
        await flush();
      }
      if (i === 3 && scenario === 'replaced') storePairingToken('other');
      if (i === 3 && scenario === 'left') env.leaveMultivista();
      assert.deepEqual(starts, []);
      t.mock.timers.tick(5000);
      await flush();
      if (i < 3) t.mock.timers.tick(3000);
    }
    await verification;
    assert.deepEqual(starts, scenario === 'silent' ? [['unverified-resume', true]] : []);
    if (scenario === 'silent')
      assert.deepEqual(states, ['checking', 'retrying', 'retrying', 'retrying', 'unreachable', 'finished']);
  });
}

for (const scenario of ['join','resume','refused','replaced','cancelled']) {
  test('ordered resumption waits for the computer, prioritizes a new QR and checks state ' + scenario, async t => {
    const previous = globalThis.sessionStorage;
    const start = scenario === 'join' ? JSON.stringify({fingerprint:VALID.fields.fingerprint,time:Date.now()}) : null;
    globalThis.sessionStorage = { getItem: () => start, removeItem() {} };
    t.after(() => { globalThis.sessionStorage = previous; });
    stored.set(HOME_KEY, JSON.stringify(VALID.fields));
    storePairingToken('initial');
    openPage('pajaritos.app');
    let reply, held;
    const starts = [];
    useTransport({kind:'direct',fetch:(path) => {
      assert.match(path,/^_pairing\/check\?camera=starting/);
      return new Promise(resolve => {reply = resolve;});
    }});
    const done = initJoining((paired,source) => {
      assert.equal(paired(),true);
      starts.push(source);
    }, 'v1', null, job => {held = job;}, null, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(starts,[]);
    assert.equal(held,done);
    if (scenario === 'replaced') storePairingToken('other');
    if (scenario === 'cancelled') env.leaveMultivista();
    reply(Response.json({state:scenario === 'refused' ? 'refused' : 'paired'}));
    await done;
    assert.deepEqual(starts, ['join','resume'].includes(scenario) ? [scenario] : []);
  });
}

test('preparation never consumes a one-use start, accepts an invitation, or trusts a replaced computer', t => {
  const previous = globalThis.sessionStorage;
  const hidden = document.hidden;
  t.after(() => { globalThis.sessionStorage = previous; document.hidden = hidden; });
  let record = { fingerprint: VALID.fields.fingerprint, time: Date.now() };
  globalThis.sessionStorage = {getItem: () => JSON.stringify(record), removeItem: () => assert.fail('consumed')};
  openPage('pajaritos.app');
  assert.equal(canPrepareCamera(true),false);
  stored.set(HOME_KEY,JSON.stringify(VALID.fields));
  openPage('pajaritos.app');
  assert.equal(canPrepareCamera(true),false);
  storePairingToken('initial');
  assert.equal(canPrepareCamera(false),true);
  document.hidden = true;
  assert.equal(canPrepareCamera(true),false);
  document.hidden = false;
  record.time -= 61000;
  assert.equal(canPrepareCamera(false),false);
  assert.equal(canPrepareCamera(true),true);
  stored.delete(HOME_KEY);
  assert.equal(canPrepareCamera(true),false);
  openPage('pajaritos.app',{hash:FRAGMENT});
  assert.equal(canPrepareCamera(true),false);
  openPage('localhost',{hash:'#i=code',search:'?diag'});
  assert.equal(canPrepareCamera(true),false);
});

for (const result of ['paired', 'offline', 'replaced']) {
  test('on the local network Settings follows the checked computer, ' + result, async t => {
    openPage('pajaritos.local', {search:'?diag'});
    storePairingToken('test-local');
    const status = document.getElementById('home-computer-state');
    const watch = document.getElementById('home-computer-line');
    for (const node of [status,watch]) node.setAttribute = () => {};
    const {initHomeConnection} = await import('../../app/js/multivista/home-status.js');
    initHomeConnection();
    let reply;
    const seen = [];
    t.after(() => onTokenRefused(() => {}));
    let reads = 0;
    useTransport({kind:'same-origin',fetch:() => {
      if (reads++) return Promise.resolve(Response.json({state:'paired',computer:'Renewed'}));
      return new Promise(resolve => { reply = resolve; });
    }});
    const check = initJoining(() => assert.fail('a settings check must never open the camera'), 'v149', {
      paired: computer => seen.push(computer),
    });
    await new Promise(setImmediate);
    const pending = status.textContent;
    assert.match(pending,/Conectando|Connecting|connecting/);
    if (result === 'replaced') storePairingToken('another');
    reply(result === 'offline' ? new Response(null,{status:503}) : Response.json({state:'paired',computer:'Synthetic'}));
    await check;
    assert.equal(watch.textContent,status.textContent);
    assert.equal(watch.hidden,false);
    if (result === 'offline') assert.match(status.textContent,/Sin conexión|noConnectionUnreachable|reach|Offline/);
    else assert.match(status.textContent,/Conectado|Connected|connected/);
    assert.equal(reads,result === 'replaced' ? 2 : 1);
    assert.deepEqual(seen,result === 'paired' ? ['Synthetic'] : result === 'replaced' ? ['Renewed'] : []);
  });
}

for (const replacement of [false,true]) {
  test('a failed home write cannot attach a new token to a different computer, concurrent change ' + replacement, async t => {
    const original = {address:'10.0.0.1',udpPort:12345,fingerprint:'A'.repeat(43)};
    stored.set(HOME_KEY,JSON.stringify(original));
    storePairingToken('original');
    openPage('pajaritos.app',{hash:FRAGMENT});
    const write = localStorage.setItem;
    t.mock.method(localStorage,'setItem',(key,value) => {
      if (key === HOME_KEY) {
        if (replacement) {
          stored.set(HOME_KEY,JSON.stringify({...original,fingerprint:'Y'.repeat(42) + 'A'}));
          storePairingToken('other-tab');
        }
        throw new Error('full');
      }
      return write.call(localStorage,key,value);
    });
    useTransport({kind:'direct',fetch:async () => Response.json({state:'approved',token:'new'})});
    let last;
    assert.equal(await joinDirectly((...args) => { last = args; }),false);
    assert.equal(reloads,0);
    assert.equal(last[0].messageId,'joining.cannotSaveConnection');
    assert.equal(typeof last[4],'function');
    assert.equal(pairingToken(),replacement ? 'other-tab' : 'original');
    if (!replacement) assert.deepEqual(JSON.parse(stored.get(HOME_KEY)),original);
  });
}
