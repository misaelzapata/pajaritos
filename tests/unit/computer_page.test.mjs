// The computer's own page (app/js/multivista/computer-page.js, direct-link.js, core/env.js): the app opened with the
// computer's own link reads it as the engine writes it, shows the phones' link without the credential, asks the
// computer as its admin for a new code before the one on screen ends and whenever a phone used it, lists the phones
// asking and answers them; nothing else of the app talks to the computer from that page, and no other page does it.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const links = JSON.parse(fs.readFileSync(new URL('../fixtures/direct_join_links.json', import.meta.url), 'utf8'));
const env = await import('../../app/js/core/env.js');
const { readDirectLink, writeDirectLink } = await import('../../app/js/multivista/direct-link.js');
const { watchComputer, initComputerPage } = await import('../../app/js/multivista/computer-page.js');
const COMPUTER = links.computer[0];

function openPage(hostname, hash, search = '') {
  Object.assign(location, { hostname, hash, search, pathname: '/' });
  env.initPrivateHost();
  env.initMultivistaMode();
}
beforeEach(() => openPage('pajaritos.app', ''));

test("the computer's own link is read as the engine writes it, and a broken one is refused", () => {
  for (const { why, link, fields } of links.computer) {
    assert.deepEqual(readDirectLink(link.slice(links.app.length)), { kind: 'computer', ...fields }, why);
  }
  for (const { why, fragment } of links.brokenComputer) assert.deepEqual(readDirectLink(fragment), { kind: 'broken' }, why);
});

test("the phones' link is written as the engine writes it, and never carries the credential", () => {
  for (const { why, link, fields } of links.valid) assert.equal(writeDirectLink(links.app, fields), link, why);
  const phones = writeDirectLink(links.app, COMPUTER.fields);
  assert.equal(phones, COMPUTER.phoneLink);
  assert.equal(new URLSearchParams(phones.split('#')[1]).has('c'), false);
  assert.equal(writeDirectLink(links.app, { ...COMPUTER.fields, address: '' }), '');
});

test("the computer's own link opens its page, and nothing else of the app talks to the computer", () => {
  openPage('pajaritos.app', COMPUTER.link.slice(links.app.length));
  assert.deepEqual([env.IS_COMPUTER_PAGE, env.IS_MULTIVISTA, env.IS_JOINING_DIRECTLY, env.DIRECT_HOME],
    [true, false, false, null]);
  assert.equal(env.COMPUTER_LINK.credential, COMPUTER.fields.credential);
  openPage('pajaritos.local', COMPUTER.link.slice(links.app.length), '?diag');
  assert.equal(env.IS_COMPUTER_PAGE, false, "a home server's own address is no computer page");
});

// A stand-in computer for the page: invitations (their link on `url`), the join requests (the second ask brings a
// phone, later asks wait until the page stops), and the answers; every request is kept.
function standInComputer(signal, url = 'https://pajaritos.app/#i=fresh.code') {
  const asked = [];
  let polls = 0;
  const fetch = async (path, init = {}) => {
    asked.push([init.method || 'GET', path]);
    if (path === '_app/invitation') {
      return Response.json({ invitation: 'fresh.code', expires: new Date(Date.now() + 300000).toISOString(), url });
    }
    if (path.startsWith('_app/join-requests/')) return Response.json({ ok: true });
    polls += 1;
    if (polls === 1) return Response.json({ version: 1, requests: [] });
    if (polls === 2) return Response.json({ version: 2, requests: [{ id: 'r1', name: 'Patio · 3f2a' }] });
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  return { asked, transport: { kind: 'direct', fetch } };
}
const until = async (condition) => {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(condition());
};

test('the page shows the code it was given, a new one once a phone used it, and answers the phone', async (t) => {
  openPage('pajaritos.app', COMPUTER.link.slice(links.app.length));
  const link = { ...env.COMPUTER_LINK, expires: Math.floor(Date.now() / 1000) + 300 };
  const stop = new AbortController();
  t.after(() => stop.abort());
  const { asked, transport } = standInComputer(stop.signal);
  const shown = { codes: [], statuses: [], requests: [] };
  let answer;
  const running = watchComputer(link, transport, {
    code: (code) => shown.codes.push(code),
    status: (message) => shown.statuses.push(message && message.messageId),
    requests: (list, answerRequest) => {
      shown.requests.push(list.map((request) => request.name));
      answer = answerRequest;
    },
  }, stop.signal);
  assert.equal(shown.codes[0], writeDirectLink('https://pajaritos.app/', link));
  await until(() => shown.codes.length >= 2);
  assert.equal(shown.codes[1], 'https://pajaritos.app/#i=fresh.code', 'a phone asked: the next one gets a new code');
  assert.deepEqual(shown.requests.at(-1), ['Patio · 3f2a']);
  await answer('approve', { id: 'r1', name: 'Patio · 3f2a' });
  assert.deepEqual(asked.find(([, path]) => path.includes('approve')), ['POST', '_app/join-requests/approve?id=r1']);
  assert.equal(shown.statuses.at(-1), 'computer.phoneConnected');
  await answer('approve-always', { id: 'modern', name: 'Camera', canAlwaysAllow: true });
  assert.deepEqual(asked.find(([, path]) => path.includes('approve-always')), ['POST', '_app/join-requests/approve-always?id=modern']);
  const beforeLegacy = asked.length;
  await answer('approve-always', { id: 'legacy', name: 'Camera' });
  assert.equal(asked.length, beforeLegacy, 'a legacy request cannot invoke permanent approval');
  stop.abort();
  await running;
});

test("the phones' code opens the public app beside Multivista, never Multivista itself or the protected copy",
  async (t) => {
    const fragment = COMPUTER.link.slice(links.app.length);
    for (const [page, app] of [['/multivista/', '/'], ['/multivista/index.html', '/'], ['/_/dev/multivista/', '/'],
      ['/app/multivista/', '/app/']]) {
      openPage('pajaritos.app', fragment);
      location.pathname = page;
      const link = { ...env.COMPUTER_LINK, expires: Math.floor(Date.now() / 1000) + 300 };
      const stop = new AbortController();
      t.after(() => stop.abort());
      // the computer's --direct-app names the protected copy, as a test engine's may
      const { transport } = standInComputer(stop.signal, 'https://pajaritos.app/_/dev/#i=fresh.code');
      const codes = [];
      const running = watchComputer(link, transport, { code: (code) => codes.push(code), status() {}, requests() {} },
        stop.signal);
      await until(() => codes.length >= 2);
      stop.abort();
      await running;
      assert.deepEqual(codes.slice(0, 2), [writeDirectLink('https://pajaritos.app' + app, link),
        'https://pajaritos.app' + app + '#i=fresh.code'], page);
    }
  });

test('automatic approval refreshes a spent QR when the request version changes without a pending row', async (t) => {
  openPage('pajaritos.app', COMPUTER.link.slice(links.app.length));
  const stop = new AbortController();
  t.after(() => stop.abort());
  let polls = 0, codes = 0;
  const transport = { fetch: async path => {
    if (path === '_app/invitation') return Response.json({ url: 'fresh-' + (++codes), expires: new Date(Date.now() + 300000).toISOString() });
    if (++polls <= 2) return Response.json({ version: polls, requests: [] });
    return new Promise((resolve, reject) => stop.signal.addEventListener('abort', () => reject(stop.signal.reason)));
  } };
  const shown = [];
  const running = watchComputer({ ...env.COMPUTER_LINK, expires: Math.floor(Date.now() / 1000) + 300 }, transport,
    { code: value => shown.push(value), status() {}, requests() {} }, stop.signal);
  await until(() => shown.includes('fresh-1'));
  stop.abort();
  await running;
});

test('a code about to end is replaced at once, and outside the computer page nothing is asked', async (t) => {
  openPage('pajaritos.app', COMPUTER.link.slice(links.app.length));
  const stop = new AbortController();
  t.after(() => stop.abort());
  const { transport } = standInComputer(stop.signal);
  const codes = [];
  const running = watchComputer({ ...env.COMPUTER_LINK, expires: Math.floor(Date.now() / 1000) + 10 }, transport,
    { code: (code) => codes.push(code), status: () => {}, requests: () => {} }, stop.signal);
  await until(() => codes.length > 0);
  assert.equal(codes[0], 'https://pajaritos.app/#i=fresh.code', 'no code about to end is shown');
  stop.abort();
  await running;

  openPage('pajaritos.app', '');
  const quiet = new AbortController();
  t.after(() => quiet.abort());
  const other = standInComputer(quiet.signal);
  const statuses = [];
  const stopped = watchComputer(env.COMPUTER_LINK ?? { invitation: '' }, other.transport,
    { code: () => {}, status: (message) => statuses.push(message), requests: () => {} }, quiet.signal);
  await new Promise((resolve) => setTimeout(resolve, 20));
  quiet.abort();
  await stopped;
  assert.deepEqual(other.asked, []);
});

test("the computer's link opens Multivista beside the app once, and never stacks a second «multivista/»", () => {
  const fragment = COMPUTER.link.slice(links.app.length);
  const opened = [];
  const replace = location.replace;
  location.replace = (to) => opened.push(to);
  try {
    openPage('pajaritos.app', fragment);
    initComputerPage();
    assert.deepEqual(opened, ['/multivista/' + fragment], 'from the app the link goes to Multivista with its fragment');
    opened.length = 0;
    openPage('pajaritos.app', fragment);
    location.pathname = '/_/dev/index.html';
    initComputerPage();
    assert.deepEqual(opened, ['/_/dev/multivista/' + fragment], 'an app served from a folder keeps its folder');
    opened.length = 0;
    for (const page of ['/multivista/', '/_/dev/multivista/index.html']) {
      openPage('pajaritos.app', fragment);
      location.pathname = page;
      initComputerPage();
    }
    assert.deepEqual(opened, [], 'on Multivista itself the page stays where it is');
  } finally {
    location.replace = replace;
  }
});

function pendingReply() {
  let finish;
  const promise = new Promise((resolve) => { finish = resolve; });
  return { promise, finish };
}

test('closing the pairing sheet drops both replies even when the transport ignores cancellation', async () => {
  env.initComputerPageMode();
  const stop = new AbortController();
  const invitation = pendingReply(), poll = pendingReply();
  const display = [], sent = [];
  const late = { fetch(path, options) {
    sent.push([path, options.signal]);
    return (path === '_app/invitation' ? invitation : poll).promise;
  } };
  const update = () => display.push('late');
  const running = watchComputer({}, late, { code: update, requests: update, status: update }, stop.signal);
  stop.abort();
  invitation.finish(Response.json({ expires: new Date(Date.now() + 300000).toISOString(), url: '#i=old' }));
  poll.finish(Response.json({ version: 1, requests: [{ id: 'stale', name: 'old' }] }));
  await running;
  assert.deepEqual(display, []);
  assert.deepEqual(sent.map(([path]) => path), ['_app/invitation', '_app/join-requests']);
  assert.ok(sent.every(([, signal]) => signal === stop.signal));
  await watchComputer({ ...COMPUTER.fields, expires: Math.floor(Date.now() / 1000) + 300 },
    late, { code: update, requests: update, status: update }, stop.signal);
  assert.deepEqual(display, []);
  assert.equal(sent.length, 2);
});

test('leaving the sheet retires approval results and old controls without undoing an explicit answer', async () => {
  env.initComputerPageMode();
  for (const success of [true, false]) {
    const stop = new AbortController();
    const approval = pendingReply(), poll = pendingReply();
    let answer, polls = 0, actions = 0;
    const shown = [];
    const transport = { fetch(path) {
      if (path.startsWith('_app/join-requests/')) {
        actions++;
        return approval.promise;
      }
      if (polls++ === 0) return Promise.resolve(Response.json({ version: 1, requests: [] }));
      return poll.promise;
    } };
    const link = { ...COMPUTER.fields, expires: Math.floor(Date.now() / 1000) + 300 };
    const running = watchComputer(link, transport, {
      code() {}, requests(_, reply) { answer = reply; }, status(message) { shown.push(message); },
    }, stop.signal);
    await until(() => answer);
    const request = { id: 'synthetic', name: 'Patio', canAlwaysAllow: true };
    const inFlight = answer('approve', request);
    stop.abort();
    approval.finish(Response.json({}, { status: success ? 200 : 503 }));
    poll.finish(Response.json({ version: 1, requests: [] }));
    await Promise.all([running, inFlight]);
    assert.deepEqual(shown, []);
    await answer('approve-always', request);
    await answer('refuse', request);
    assert.equal(actions, 1);
  }
});

test('a cancelled invitation does not start a retry delay after the dialog is gone', async () => {
  env.initComputerPageMode();
  const stop = new AbortController();
  const ended = new Error('closed');
  const transport = { fetch() {
    return new Promise((_, reject) => stop.signal.addEventListener('abort', () => reject(ended), { once: true }));
  } };
  const running = watchComputer({}, transport, { code: assert.fail, requests: assert.fail, status: assert.fail }, stop.signal);
  let finished = false;
  stop.abort();
  running.then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, true);
  await running;
});
