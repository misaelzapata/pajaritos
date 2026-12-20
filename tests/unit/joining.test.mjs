// Joining the home computer (app/js/core/env.js, app/js/multivista/joining.js, app/js/protocol/multivista.js): the
// home's public name turns Multivista on as pajaritos.local does, and nowhere else; the QR's fragment gives the
// invitation and the Wi-Fi's name; a phone asks, waits, keeps the token the computer gives and sends it with every
// request; a refusal, a late code and a computer out of reach each say so.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

// The page's address and its stored details, as a browser gives them to the app.
function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
if (!globalThis.crypto) setGlobal('crypto', webcrypto);
const { stored } = installBrowserFixture();

const env = await import('../../app/js/core/env.js');
const { joinHomeComputer, readInvitation } = await import('../../app/js/multivista/joining.js');
const { multivistaFetch, onTokenRefused, pairingToken, storePairingToken } = await import(
  '../../app/js/protocol/multivista.js'
);

const HOME = 'k3xbq2m7c4v5.pajaritos.casa';
const PHONE = 'iPhone · 3f2a';

function multivistaOn(hostname, search = '?diag') {
  setGlobal('location', { hostname, origin: 'https://' + hostname, search });
  env.initPrivateHost();
  env.initMultivistaMode();
  return env.IS_MULTIVISTA;
}

test("the home's public name turns Multivista on, as the home network's names do", () => {
  for (const host of [HOME, 'pajaritos.local', '192.168.1.37', '10.0.0.5', '172.20.1.2', 'localhost']) {
    assert.equal(multivistaOn(host), true, host);
  }
});

test('no other name turns Multivista on, nor the public name without ?diag', () => {
  for (const host of ['pajaritos.app', 'pajaritos.casa', 'www.pajaritos.casa', 'k3xbq2m7c4v51.pajaritos.casa',
    'k3xbq2m7c4v8.pajaritos.casa', `${HOME}.example.com`, `x.${HOME}`, 'example.com']) {
    assert.equal(multivistaOn(host), false, host);
  }
  assert.equal(multivistaOn(HOME, ''), false);
});

test("the QR's fragment gives the invitation and the Wi-Fi's name", () => {
  assert.deepEqual(readInvitation('#h=k3xbq2m7c4v5&i=inv1.s3cret&k=pin&a=192.168.1.37&w=Casa%20P%C3%A9rez'), {
    invitation: 'inv1.s3cret',
    network: 'Casa Pérez',
  });
  assert.deepEqual(readInvitation('#j=inv1.s3cret&a=192.168.1.37&k=pin'), { invitation: 'inv1.s3cret', network: '' });
  assert.equal(readInvitation(''), null);
  assert.equal(readInvitation('#a=192.168.1.37&w=Casa'), null);
});

// Multivista for one test: the page is on the home's address (joining and requests refuse anywhere else), each
// request gets the next answer of `answers` (a status and a body, or a failure), and every request is kept.
function withMultivista(answers, run) {
  multivistaOn(HOME);
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url, init });
    const next = answers.shift();
    if (!next || next === 'unreachable') throw new TypeError('Failed to fetch');
    const [status, body] = next;
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return run(requests).finally(() => {
    globalThis.fetch = realFetch;
  });
}

// Runs a join and returns the messages it showed (each [title id, its values, detail id]) and whether it joined.
async function join(fragment, answers) {
  const shown = [];
  const show = (title, detail) => shown.push([title.messageId, title.values, detail && detail.messageId]);
  return withMultivista(answers, async (requests) => {
    const joined = await joinHomeComputer(readInvitation(fragment), PHONE, show);
    return { joined, shown, requests };
  });
}

test('a phone asks, waits while the computer decides, and keeps the token it is given', async () => {
  storePairingToken('');
  const { joined, shown, requests } = await join('#i=inv1.s3cret&w=Casa', [
    [202, { state: 'pending', request: 'r1' }],
    [200, { state: 'pending' }],
    [200, { state: 'approved', token: 't0ken', phone: 'p1', name: PHONE }],
  ]);
  assert.equal(joined, true);
  assert.equal(pairingToken(), 't0ken');
  assert.equal(requests[0].url, '_pairing/request');
  assert.equal(requests[0].init.method, 'POST');
  const deviceKey = stored.get('pajaritos-device-key:origin:https://' + HOME);
  assert.match(deviceKey, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(globalThis.MessagePack.decode(requests[0].init.body), { invitation: 'inv1.s3cret', name: PHONE, deviceKey });
  assert.equal(requests[1].url, '_pairing/request?id=r1&wait=25');
  // «Waiting for approval» only once the computer answered that it holds the request.
  assert.deepEqual(shown[0], ['joining.connectingToTheComputer', undefined, 'joining.thisPhoneShowsAs']);
  assert.deepEqual(shown[1], ['joining.waitingForTheComputerToApprove', undefined, 'joining.thisPhoneShowsAs']);
  assert.equal(shown.at(-1)[0], 'joining.thisPhoneIsConnected');
});

test('while it waits, the phone names the computer to look at once Multivista says it', async () => {
  storePairingToken('');
  const { joined, shown } = await join('#i=inv1.s3cret', [
    [202, { state: 'pending', request: 'r1', computer: 'MacBook de Ana' }],
    [200, { state: 'pending', computer: 'MacBook de Ana' }],
    [200, { state: 'approved', token: 't0ken', phone: 'p1', name: PHONE }],
  ]);
  assert.equal(joined, true);
  assert.deepEqual(shown[0], ['joining.connectingToTheComputer', undefined, 'joining.thisPhoneShowsAs']);
  for (const step of shown.slice(1, -1)) {
    assert.deepEqual(step, [
      'joining.waitingForApprovalOn',
      { computer: 'MacBook de Ana' },
      'joining.thisPhoneShowsAs',
    ]);
  }
  assert.equal(shown.at(-1)[0], 'joining.thisPhoneIsConnected');
});

test('a refused phone, and a code that is late or not this computer’s, are told so and keep no token', async () => {
  for (const [answers, message] of [
    [[[202, { state: 'pending', request: 'r1' }], [403, { state: 'refused' }]], 'joining.theComputerDidNotAllowThisPhone'],
    [[[410, { state: 'expired' }]], 'joining.thisCodeExpired'],
    [[[410, { state: 'used' }]], 'joining.thisCodeWasAlreadyUsed'],
    [[[403, { state: 'invalid' }]], 'joining.thisCodeIsNotThisComputers'],
    [[[429, { state: 'busy' }]], 'joining.theComputerHasManyRequestsWaiting'],
    [[[202, { state: 'pending', request: 'r1' }], [404, { state: 'unknown' }]], 'joining.thatRequestIsGone'],
  ]) {
    storePairingToken('');
    const { joined, shown } = await join('#i=inv1.s3cret', answers);
    assert.equal(joined, false, message);
    assert.equal(shown.at(-1)[0], message);
    assert.equal(pairingToken(), '');
  }
});

test("a computer out of reach asks for its Wi-Fi by name, or for the computer's Wi-Fi without one", async () => {
  let { joined, shown } = await join('#i=inv1.s3cret&w=Casa', ['unreachable']);
  assert.equal(joined, false);
  // A computer that never answered was never asked: the phone never says it waits for an approval.
  assert.ok(!shown.some(([title]) => title.startsWith('joining.waitingFor')));
  assert.deepEqual(shown.at(-1), ['joining.connectToTheNetworkAndScanAgain', { network: 'Casa' }, undefined]);
  // Another network's server answers with its own page, not with Multivista's JSON.
  ({ shown } = await join('#i=inv1.s3cret', [[403, '<html>Solo para la red de la casa</html>']]));
  assert.deepEqual(shown.at(-1), ['joining.connectToTheSameWifiAndScanAgain', undefined, undefined]);
});

test("every request to Multivista carries the phone's token once it joined, and none before", async () => {
  storePairingToken('');
  await withMultivista([[200, '']], async (requests) => {
    await multivistaFetch('_diag?deviceName=x', { method: 'POST', body: 'line' });
    assert.equal(requests[0].init.method, 'POST');
    assert.equal(requests[0].init.body, 'line');
    assert.equal(requests[0].init.headers.get('Accept'), 'application/msgpack');
  });
  storePairingToken('t0ken');
  await withMultivista([[200, '']], async (requests) => {
    await multivistaFetch('_video?id=1', { method: 'POST', headers: { 'Content-Type': 'video/mp4' } });
    const headers = new Headers(requests[0].init.headers);
    assert.equal(headers.get('Authorization'), 'Bearer t0ken');
    assert.equal(headers.get('Content-Type'), 'video/mp4');
  });
});

test('a token the computer no longer takes tells the phone it was removed', async () => {
  storePairingToken('t0ken');
  let refused = 0;
  onTokenRefused(() => refused++);
  await withMultivista([[200, '{}'], [401, { state: 'revoked' }]], async () => {
    await multivistaFetch('_instructions?deviceName=x');
    assert.equal(refused, 0);
    assert.equal((await multivistaFetch('_instructions?deviceName=x')).status, 401);
    assert.equal(refused, 1);
  });
});
