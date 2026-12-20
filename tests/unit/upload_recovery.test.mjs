// Visit upload retry after transport loss: retained local records, authoritative inventory and stable visit ids.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const { ENGINE_TYPE, engineBody, readEngineReply } = await import('../../app/js/protocol/engine-wire.js');

function inventory(ids, missingPhotoIds = [], extra = {}) {
  const bytes = engineBody({ ids: [...ids], legacyClockTimes: [], missingPhotoIds, ...extra });
  return new Response(bytes, { headers: { 'Content-Type': ENGINE_TYPE } });
}

const source = readFileSync(new URL('../../app/js/multivista/uploads.js', import.meta.url), 'utf8')
  .replace(/^import \{[^}]+\} from "[^"]+";$/gm, '');
let nextFixture = 0;
const settle = async () => {
  for (let step = 0; step < 60; step++) await Promise.resolve();
};

function clock(t) {
  let now = 100_000;
  let next = 1;
  const timers = new Map();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (callback, delay = 0) => {
    const id = next++;
    timers.set(id, { at: now + Math.max(0, delay), callback });
    return id;
  });
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id));
  return {
    timerCount: () => next - 1,
    async tick(milliseconds) {
      const end = now + milliseconds;
      for (;;) {
        const [id, timer] = [...timers].sort((left, right) => left[1].at - right[1].at)[0] || [];
        if (!timer || timer.at > end) break;
        now = timer.at;
        timers.delete(id);
        timer.callback();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

async function fixture(t) {
  const page = new EventTarget();
  page.visibilityState = 'visible';
  const browser = new EventTarget();
  const network = { onLine: true };
  for (const [key, value] of Object.entries({ document: page, window: browser, navigator: network })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    });
  }
  const state = {
    readEngineReply,
    lines: [], requests: [], serverIds: new Set(), saved: new Map(), videoAttempts: 0, inventoryAttempts: 0,
    failures: 0, commitBeforeFailure: false, inventoryFailures: 0,
    visits: [{ id: 'visit-one', recordedAt: Date.now(), durationSeconds: 1, blob: new Blob(['retained video']) }],
    async fetch(target, init = {}) {
      state.requests.push({ target, init });
      const url = new URL(target, 'http://home.invalid/');
      if (url.pathname === '/_inventory') {
        state.inventoryAttempts++;
        if (state.inventoryFailures-- > 0) throw new TypeError('The network is unavailable');
        return inventory(state.serverIds);
      }
      if (url.pathname === '/_video') {
        state.videoAttempts++;
        const id = url.searchParams.get('id');
        if (state.failures-- > 0) {
          if (state.commitBeforeFailure) state.serverIds.add(id);
          throw new TypeError('The channel closed before the acknowledgement arrived');
        }
        state.serverIds.add(id);
      }
      return new Response(null, { status: 204 });
    },
  };
  const key = '__uploadRetryFixture' + ++nextFixture;
  globalThis[key] = state;
  const moduleSource = `
    const fixture = globalThis[${JSON.stringify(key)}];
    const IS_MULTIVISTA = true, PAGE_VERSION = 'v130', deviceName = 'Synthetic camera';
    const visits = fixture.visits, visitsLoadPromise = Promise.resolve(), UPLOADED_IDS_KEY = 'uploaded';
    const { readEngineReply } = fixture;
    const multivistaFetch = (...args) => fixture.fetch(...args);
    const kvGet = async key => fixture.saved.get(key), kvSet = (key, value) => fixture.saved.set(key, value);
    const pendingVisitWrite = () => undefined, readableVideo = async visit => visit.blob;
    const wasVisitDeleted = id => !visits.some(visit => visit.id === id);
    const pendingPhotos = new Map(), log = line => fixture.lines.push(line), storeVisit = async () => {};
    const changeVisit = (visit, field, value) => visit[field] = value;
    const formatDistance = String, wireClockTime = String, legacyWireClockTime = String;
    const visitName = () => '', visitPersonSpecies = () => '', dataUrlToBlob = () => null;
    const visitScoreDetails = () => ({score: '', alternatives: []});
    ${source}
  `;
  const uploads = await import('data:text/javascript,' + encodeURIComponent(moduleSource));
  delete globalThis[key];
  return { state, uploads, page, browser, network };
}

test('an earlier details reply cannot clear a bird count changed during the local write', async t => {
  const { state, uploads } = await fixture(t);
  const visit = state.visits[0];
  visit.uploadPending = true;
  let finish;
  state.fetch = () => new Promise(resolve => { finish = resolve; });
  const first = uploads.uploadVisitData(visit);
  await settle();
  visit.maxBirds = 3;
  finish({ ok: true });
  await first;
  assert.equal(visit.uploadPending, true);
});

test('details for one visit arrive in order and only the most recent pending count needs a retry', async t => {
  clock(t);
  const { state, uploads } = await fixture(t);
  const visit = state.visits[0], sent = [];
  visit.uploadPending = true;
  let finish;
  state.fetch = async target => {
    const count = Number(new URLSearchParams(target.split('?')[1]).get('birdCount'));
    sent.push(count);
    if (count === 1) return new Promise(resolve => { finish = resolve; });
    return { ok: false, status: 503 };
  };
  const first = uploads.uploadVisitData(visit);
  await settle();
  visit.maxBirds = 2;
  const second = uploads.uploadVisitData(visit);
  visit.maxBirds = 3;
  const third = uploads.uploadVisitData(visit);
  await settle();
  assert.deepEqual(sent, [1]);
  finish({ ok: true });
  await Promise.all([first, second, third]);
  assert.deepEqual(sent, [1, 3]);
  assert.equal(visit.uploadPending, true);
  state.fetch = async () => ({ ok: true });
  await uploads.uploadVisitData(visit);
  assert.equal(visit.uploadPending, false);
});

test('a queued visit deleted during an earlier transfer is skipped', async t => {
  clock(t);
  const { state, uploads } = await fixture(t);
  state.visits.push({ ...state.visits[0], id: 'deleted', recordedAt: Date.now() + 1 });
  const fetch = state.fetch;
  state.fetch = async (target, init) => {
    if (target.startsWith('_video?')) state.visits.pop();
    return fetch(target, init);
  };
  await uploads.uploadMissingVisits();
  assert.deepEqual([...state.serverIds], ['visit-one']);
});

test('an inventory schedules a single acknowledgement write for the entire archive', async t => {
  const time = clock(t);
  const { state, uploads } = await fixture(t);
  state.saved.set('uploaded', { ids: [] });
  state.serverIds.add('visit-one');
  for (let i = 0; i < 1000; i++) state.serverIds.add(String(i));
  await uploads.uploadMissingVisits();
  assert.equal(time.timerCount(), 1);
  await time.tick(1100);
  assert.deepEqual(state.saved.get('uploaded').ids, ['visit-one']);
  await uploads.uploadMissingVisits();
  assert.equal(time.timerCount(), 1, 'a repeated inventory has no changes to persist');
});

test('an explicit video request takes precedence over an unrelated legacy clock match', async t => {
  clock(t);
  const { state, uploads } = await fixture(t);
  const visit = state.visits[0];
  const fetch = state.fetch;
  state.fetch = async (target, init) => target.startsWith('_inventory?') ? inventory([], [], {
    legacyClockTimes: [String(visit.recordedAt)], requestedIds: [visit.id],
  }) : fetch(target, init);
  await uploads.uploadMissingVisits();
  assert.equal(state.videoAttempts, 1);
});

test('an interrupted upload retries from local storage without waiting for another report', async t => {
  const time = clock(t);
  const { state, uploads } = await fixture(t);
  state.failures = 1;
  const visit = state.visits[0];
  visit.previousClipId = 1800000000000;
  await uploads.uploadVisit(visit);
  assert.equal(state.videoAttempts, 1);
  await time.tick(3100);
  assert.equal(state.videoAttempts, 2);
  assert.deepEqual([...state.serverIds], [visit.id]);
  assert.equal(state.visits[0], visit, 'the failed transfer retains its local visit');
  const attempts = state.requests.filter(request => request.target.startsWith('_video?'));
  for (const { target } of attempts)
    assert.equal(new URLSearchParams(target.split('?')[1]).get('previousClipId'), String(visit.previousClipId));
  const bodies = attempts.map(request => request.init.body);
  assert.deepEqual(bodies, [visit.blob, visit.blob], 'retry sends the retained bytes with the same id');
});

test('a lost acknowledgement checks inventory and does not resend an accepted video', async t => {
  const time = clock(t);
  const { state, uploads } = await fixture(t);
  state.failures = 1;
  state.commitBeforeFailure = true;
  await uploads.uploadVisit(state.visits[0]);
  await time.tick(4100);
  assert.equal(state.inventoryAttempts, 1);
  assert.equal(state.videoAttempts, 1, 'the server already committed this id');
  assert.equal(state.serverIds.size, 1);
  assert.deepEqual(state.saved.get('uploaded').ids, ['visit-one']);
});

test('a failed inventory remains queued and retries after the server returns', async t => {
  const time = clock(t);
  const { state, uploads } = await fixture(t);
  state.failures = 1;
  state.inventoryFailures = 1;
  await uploads.uploadVisit(state.visits[0]);
  await time.tick(6100);
  assert.equal(state.inventoryAttempts, 2);
  assert.equal(state.videoAttempts, 2);
  assert.equal(state.serverIds.size, 1);
});

test('a refused upload is retained without automatically replaying unauthorized requests', async t => {
  const time = clock(t);
  const { state, uploads } = await fixture(t);
  let attempts = 0;
  state.fetch = async () => {
    attempts++;
    return new Response(null, { status: 401 });
  };
  await uploads.uploadVisit(state.visits[0]);
  await time.tick(30_000);
  assert.equal(attempts, 1);
  assert.equal(state.visits.length, 1);
  assert.equal(state.visits[0].blob.size, new Blob(['retained video']).size);
});

for (const event of ['visibilitychange', 'pageshow', 'online']) {
  test(`${event} immediately retries a failed upload after sixty seconds hidden`, async t => {
    const time = clock(t);
    const { state, uploads, page, browser, network } = await fixture(t);
    state.failures = 1;
    await uploads.uploadVisit(state.visits[0]);
    page.visibilityState = 'hidden';
    network.onLine = false;
    await time.tick(60_000);
    assert.equal(state.inventoryAttempts, 0, 'background retries do not open connections');
    page.visibilityState = 'visible';
    network.onLine = true;
    (event === 'visibilitychange' ? page : browser).dispatchEvent(new Event(event));
    await time.tick(0);
    assert.equal(state.videoAttempts, 2);
    assert.equal(state.serverIds.size, 1);
  });
}

test('simultaneous initial and inventory uploads share one transfer for a visit', async t => {
  clock(t);
  const { state, uploads } = await fixture(t);
  const releases = [];
  const fetch = state.fetch;
  state.fetch = async (target, init) => {
    if (target.startsWith('_video?')) await new Promise(resolve => { releases.push(resolve); });
    return fetch(target, init);
  };
  const first = uploads.uploadVisit(state.visits[0]);
  const second = uploads.uploadMissingVisits();
  await settle();
  assert.ok(releases.length > 0);
  releases.forEach(release => release());
  await Promise.all([first, second]);
  assert.equal(state.videoAttempts, 1);
  assert.equal(state.serverIds.size, 1);
});

test('first approval sends old and new standalone visits once and retries a missing older cover', async t => {
  const time = clock(t);
  const { state, uploads } = await fixture(t);
  const old = { ...state.visits[0], id: 'older', recordedAt: Date.now() - 4 * 86400e3, photo: new Blob(['cover']) };
  state.visits.push(old, { ...state.visits[0], id: 'present' });
  state.serverIds.add('present');
  const fetch = state.fetch;
  let photos = 0;
  state.fetch = async (target, init) => {
    if (target.startsWith('_photo?') && ++photos === 1) throw new TypeError('disconnected');
    if (target.startsWith('_inventory?') && photos === 1) return inventory(state.serverIds, ['older']);
    return fetch(target, init);
  };
  await uploads.uploadMissingVisits();
  await time.tick(4100);
  assert.deepEqual([...state.serverIds], ['present', 'older', 'visit-one']);
  assert.equal(photos, 2);
  assert.equal(state.videoAttempts, 2);
  await uploads.uploadMissingVisits();
  assert.equal(state.videoAttempts, 2);
});

test('one diagnostic per visit includes the measurements available on each transport', async t => {
  clock(t);
  const { state, uploads } = await fixture(t);
  state.fetch = async (target, init) => {
    Object.assign(init.uploadTiming, { blobMs: 12, stalls: 2, stallMs: 154 });
    return new Response(null, { status: 204, headers: { 'X-Body-Wait-Ms': '173' } });
  };
  await uploads.uploadVisit(state.visits[0]);
  assert.equal(state.lines.length, 1);
  assert.match(state.lines[0], /^video upload id=visit-one bytes=14 status=204 totalMs=\d+ blobMs=12 stalls=2 stallMs=154 bodyWaitMs=173$/);
  state.fetch = async () => new Response(null, { status: 204 });
  await uploads.uploadVisit(state.visits[0]);
  assert.match(state.lines[1], /^video upload id=visit-one bytes=14 status=204 totalMs=\d+$/);
});

for (const committed of [true, false]) {
  test('a staged visit ' + (committed ? 'skips' : 'falls back to') + ' the saved whole video and still uploads photos', async t => {
    const time = clock(t);
    const { state, uploads } = await fixture(t);
    const visit = state.visits[0];
    visit.photo = new Blob(['cover']);
    let attempts = 0;
    const stream = {
      async commit(blob, parameters) {
        attempts++;
        assert.equal(blob, visit.blob);
        assert.equal(parameters.get('id'), visit.id);
        return committed;
      },
      cancel() {},
    };
    await uploads.uploadVisit(visit, stream);
    assert.equal(attempts, 1);
    assert.equal(state.videoAttempts, committed ? 0 : 1);
    assert.equal(state.requests.at(-1).init.body, visit.photo);
    if (!committed) assert.equal(state.requests[0].init.body, visit.blob);
    await time.tick(1100);
    assert.deepEqual(state.saved.get('uploaded').ids, [visit.id]);
    assert.equal(uploads.uploadFailed, false);
  });
}
