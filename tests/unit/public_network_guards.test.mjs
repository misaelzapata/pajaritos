// Home-server request boundaries enforce home-network mode before requests or background polling.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const env = await import('../../app/js/core/env.js');
const { joinHomeComputer, initJoining } = await import('../../app/js/multivista/joining.js');
const { multivistaFetch, storePairingToken } = await import('../../app/js/protocol/multivista.js');
const uploads = await import('../../app/js/multivista/uploads.js');
const { sendFrame, sendShot } = await import('../../app/js/multivista/pictures.js');
const { log } = await import('../../app/js/core/log.js');
const { initInstructionPolling } = await import('../../app/js/multivista/instructions.js');
const { initLiveViewPolling } = await import('../../app/js/multivista/live-view.js');
const { initErrorLogging, initMultivistaNotice } = await import('../../app/js/multivista/report.js');
const calls = [];

beforeEach((context) => {
  calls.length = 0;
  location.hostname = 'pajaritos.app';
  location.search = '?diag';
  env.initPrivateHost();
  env.initMultivistaMode();
  storePairingToken('synthetic-token');
  context.mock.method(globalThis, 'fetch', async (...args) => {
    calls.push(args);
    return Response.json({ state: 'invalid' }, { status: 403 });
  });
});

test('the public welcome does not start joining even if an invitation is present', () => {
  location.hash = '#i=synthetic-invitation';
  initJoining();
  assert.deepEqual(calls, []);
});

test('direct joining is refused without sending a request outside home-network mode', async () => {
  const joined = await joinHomeComputer(
    { invitation: 'synthetic-invitation', network: '' },
    'Synthetic phone',
    () => {},
  );
  assert.equal(joined, false);
  assert.equal(calls.length, 0, 'joining must enforce home-network mode itself');
});

test('the request helper refuses public mode with or without a pairing token', async () => {
  for (const token of ['', 'synthetic-token']) {
    storePairingToken(token);
    await assert.rejects(multivistaFetch('_diag', { method: 'POST', body: 'synthetic diagnostic' }), {
      message: 'Home-network mode required',
    });
  }
  assert.equal(calls.length, 0, 'the request boundary must enforce home-network mode itself');
});

test('every visit upload entry point returns before touching the public network', async () => {
  const visit = { id: 1, recordedAt: 1, blob: new Blob(['synthetic video']) };
  await uploads.uploadVisit(visit);
  await uploads.uploadVisitPhotos(visit);
  await uploads.uploadVisitData(visit);
  await uploads.uploadMissingVisits();
  assert.deepEqual(calls, []);
});

test('diagnostic frame and picture entry points do not send anything from the public app', () => {
  sendFrame(null, 'synthetic');
  sendShot('synthetic', [], null);
  assert.deepEqual(calls, []);
});

test('diagnostic log lines never send public-mode reports', () => {
  log('synthetic public-mode diagnostic');
  assert.deepEqual(calls, []);
});

test('public mode installs no home notice or uncaught-error reporting listener', (context) => {
  const listeners = [];
  const elements = [];
  context.mock.method(globalThis, 'addEventListener', (...args) => { listeners.push(args); });
  const createElement = document.createElement;
  context.mock.method(document, 'createElement', (...args) => {
    elements.push(args);
    return createElement(...args);
  });
  initErrorLogging();
  initMultivistaNotice();
  assert.deepEqual(listeners, []);
  assert.deepEqual(elements, []);
  assert.deepEqual(calls, []);
});

test('public mode never schedules instruction or live-offer polling', (context) => {
  const scheduled = [];
  context.mock.method(globalThis, 'setTimeout', (...args) => { scheduled.push(args); return 1; });
  context.mock.method(globalThis, 'setInterval', (...args) => { scheduled.push(args); return 2; });
  initInstructionPolling();
  initLiveViewPolling();
  assert.deepEqual(scheduled, []);
  assert.deepEqual(calls, []);
});

test('queued instruction and live-offer callbacks check public mode again before any request', async (context) => {
  const scheduled = [];
  context.mock.method(globalThis, 'setTimeout', (callback) => { scheduled.push(callback); return 1; });
  context.mock.method(globalThis, 'setInterval', (callback) => { scheduled.push(callback); return 2; });
  location.hostname = 'pajaritos.local';
  env.initPrivateHost();
  env.initMultivistaMode();
  initInstructionPolling();
  initLiveViewPolling();
  assert.equal(scheduled.length, 3);
  location.hostname = 'pajaritos.app';
  env.initPrivateHost();
  env.initMultivistaMode();
  for (const callback of scheduled) await callback();
  assert.deepEqual(calls, []);
});

test('a queued visit-upload retry checks home mode before fetching inventory', async (context) => {
  let retry;
  context.mock.method(globalThis, 'setTimeout', (callback) => { retry = callback; return 1; });
  uploads.replaceResendTimer();
  assert.equal(typeof retry, 'function');
  await retry();
  assert.deepEqual(calls, []);
});

test('countdown travels on the existing private diagnostic only and accepts bounded integers', async t => {
  for (const ms of [10000,0,60000]) log('synthetic start', undefined, ms);
  assert.deepEqual(calls,[]);
  location.hash = '';
  location.hostname = 'pajaritos.local';
  env.initPrivateHost();
  env.initMultivistaMode();
  const turn = await import('../../app/js/multivista/transport/transport.js');
  const { SAME_ORIGIN_TRANSPORT } = await import('../../app/js/multivista/transport/same-origin.js');
  t.after(() => turn.useTransport(SAME_ORIGIN_TRANSPORT));
  const sent = [];
  turn.useTransport({kind:'same-origin',async fetch(path) { sent.push(new URL(path, 'https://fixture.local/')); return new Response(null,{status:204}); }});
  for (const ms of [10000,0,60000,-1,1.5,60001,'20',undefined]) log('synthetic start','busy',ms);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(sent.every(url => url.pathname === '/_diag' && url.searchParams.get('cameraIssue') === 'busy'));
  assert.deepEqual(sent.map(url => url.searchParams.get('startingInMs')), ['10000','0','60000',null,null,null,null,null]);
});
