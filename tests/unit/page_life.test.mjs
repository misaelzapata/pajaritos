// app/js/multivista/page-life.js: a page the browser killed leaves its alive record open, and the next start says so
// once, with when it was last alive and what it was doing; a page that closed normally says nothing.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const { previousEndLine } = await import('../../app/js/multivista/page-life.js');

const aliveAt = new Date(2026, 11, 12, 12, 27, 20).getTime();
const killedRecord = {
  aliveAt,
  closed: false,
  visible: true,
  watching: true,
  recording: false,
  heapMb: 85,
  version: 'v123',
};

test('a page killed while watching on screen is reported with its last sign of life', () => {
  assert.equal(
    previousEndLine(killedRecord, aliveAt + 11 * 60e3, false),
    'the previous page was killed without closing: last alive at 12:27:20 (on screen, watching, JS heap 85 MB, v123), ' +
      '11 min before this start',
  );
});

test('a page discarded in the background says so', () => {
  const line = previousEndLine({ ...killedRecord, visible: false, heapMb: null }, aliveAt + 30 * 60e3, true);
  assert.match(line, /\(in the background, watching, v123\), 30 min before this start · the browser discarded it$/);
});

test('a page that closed normally, or no page before, says nothing', () => {
  assert.equal(previousEndLine({ ...killedRecord, closed: true }, aliveAt + 60e3, false), '');
  assert.equal(previousEndLine(null, aliveAt, false), '');
  assert.equal(previousEndLine({}, aliveAt, false), '');
});

test('a worker only receives the current authorized same-origin diagnostic route', async t => {
  const env = await import('../../app/js/core/env.js');
  const home = await import('../../app/js/protocol/multivista.js');
  const { useTransport } = await import('../../app/js/multivista/transport/transport.js');
  const { SAME_ORIGIN_TRANSPORT } = await import('../../app/js/multivista/transport/same-origin.js');
  t.after(() => useTransport(SAME_ORIGIN_TRANSPORT));
  home.storePairingToken('secret');
  location.hostname = 'pajaritos.app';
  location.search = '?diag';
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(home.workerLogTarget(), null);
  location.hostname = 'pajaritos.local';
  location.hash = '#i=pending';
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(home.workerLogTarget(), null);
  location.hash = '';
  env.initMultivistaMode();
  assert.equal(home.workerLogTarget().token, 'secret');
  useTransport({ kind: 'direct', fetch: () => assert.fail('no direct fetch') });
  assert.equal(home.workerLogTarget(), null);
  useTransport(SAME_ORIGIN_TRANSPORT);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {status: 401}));
  await home.multivistaFetch('_diag');
  assert.equal(home.workerLogTarget(), null);
});

test('a stale block, a malformed trail and user-controlled names cannot enter the next report', async t => {
  const { previousPageReport } = await import('../../app/js/multivista/page-life.js');
  const earlier = globalThis.caches;
  t.after(() => { globalThis.caches = earlier; });
  globalThis.caches = { match: async () => Response.json({startedAt: 5, ms: 7000, last: 'private-name'}) };
  const record = { ...killedRecord, startedAt: 10, trail: [null, [20, 'tab-settings-request'], [21, 'private-name'],
    [22, 'tab-settings-private-request'], ['private-name', 'watch-toggle'], [24, 'language']] };
  const line = await previousPageReport(record, aliveAt, false);
  assert.match(line, /\+10 tab-settings-request,\+14 language/);
  assert.doesNotMatch(line, /private|blocked/);
  assert.equal(await previousPageReport({...record,closed:true}, aliveAt, false), '');
});

test('a long session keeps the newest action and stall inside the server line limit', async t => {
  const { previousPageReport } = await import('../../app/js/multivista/page-life.js');
  const previous = globalThis.caches;
  t.after(() => { globalThis.caches = previous; });
  globalThis.caches = { match: async () => Response.json({startedAt: 1, ms: 12345, last: 'watch-stop-request'}) };
  const trail = Array.from({length: 49}, (_,i) => [aliveAt - 100 + i, 'settings-tab-connection']);
  trail.push([aliveAt, 'watch-stop-request']);
  const line = await previousPageReport({...killedRecord, startedAt:1, trail}, aliveAt, true);
  assert.ok(line.length + 9 <= 2000);
  assert.match(line, /watch-stop-request · main thread blocked .*last watch-stop-request$/);
});

test('a new pairing forgets an older trace even if the previous page never closed', async () => {
  const home = await import('../../app/js/protocol/multivista.js');
  home.storePairingToken('previous');
  localStorage.setItem('pajaritos-page-life', 'old trace');
  home.storePairingToken('previous');
  assert.equal(localStorage.getItem('pajaritos-page-life'), 'old trace');
  home.storePairingToken('current');
  assert.equal(localStorage.getItem('pajaritos-page-life'), null);
  assert.equal(home.pairingToken(), 'current');
});
