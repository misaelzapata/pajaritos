// Visit import persistence, cancellation boundaries and phase progress.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const { deleteStoredVisit, wasVisitDeleted } = await import('../../app/js/storage/visit-store.js');

let sequence = 0;
async function subject(name, mocks) {
  const key = `videoVisitMocks${sequence++}`;
  globalThis[key] = mocks;
  try {
    // Persistence and model dependencies need a browser; keep the orchestration itself under test.
    const source = (await readFile(new URL(`../../app/js/video-scan/${name}.js`, import.meta.url), 'utf8'))
      .replace(/import \{([^}]+)\} from "[^"]+";/g, (_, names) => `const {${names}} = globalThis.${key};`);
    return await import('data:text/javascript,' + encodeURIComponent(source));
  } finally { delete globalThis[key]; }
}

const appearance = {
  startSeconds: 2.5, endSeconds: 7.3, photoTimeSeconds: 3, sharpness: 0.82,
  species: { confidence: 0.95, sure: true }, speciesCandidates: [{ sci: 'Species' }], otherSpecies: [],
  maxBirds: 2, photo: new Blob(['photo'], { type: 'image/jpeg' }), thumb: 'thumbnail',
  birdBox: { x: 0.2, y: 0.3, w: 0.1, h: 0.1 },
};
function persistence(overrides = {}) {
  const calls = [], visits = [], raw = new Blob(['raw']), clean = new Blob(['clean']);
  let pending = 0;
  const mocks = {
    visits, wasVisitDeleted, storingCount: 0,
    beginStore: () => { pending++; calls.push('begin'); },
    endStore: () => { pending--; calls.push('end'); },
    makeSpaceForRecording: async () => { calls.push('space'); return true; },
    clipOfStretch: async (file, start, end) => {
      calls.push(['cut', start, end]); return { blob: raw, mimeType: 'video/webm' };
    },
    videoForStorage: async (...args) => { calls.push(['strip', ...args]); return { blob: clean, metadataStripped: true }; },
    prepareVisitConfirmation: () => { calls.push('prepare'); return false; },
    addVisit: visit => { calls.push('add'); visits.push(visit); },
    storeVisit: async () => { calls.push('store'); },
    isVisitListed: visit => !visit.unconfirmed,
    addToHistory: () => calls.push('history'), autoSaveVisit: () => calls.push('save'),
    renderVisits: () => calls.push('render'), uploadVisit: () => calls.push('upload'),
    markMemoryOnly: id => calls.push(['memory', id]),
    confirmVisitFromPhotos: () => calls.push('confirm'), updateIfIdle: () => calls.push('update'),
    ...overrides,
  };
  return { mocks, calls, visits, raw, clean, pending: () => pending };
}

test('an appearance uses the recording schema, unique timestamps and normal save side effects', async () => {
  const setup = persistence();
  setup.visits.push({ id: 12500, recordedAt: 12500 }, { id: '12501', recordedAt: 12501 });
  const { storeAppearanceVisit } = await subject('visit-from-appearance', setup.mocks);
  const visit = await storeAppearanceVisit(new Blob(), appearance, 10000);
  assert.deepEqual(visit, {
    id: 12502, recordedAt: 12502, durationSeconds: 5, blob: setup.clean,
    thumb: appearance.thumb, photo: appearance.photo, photoTakenAt: 13000, photoSharpness: 0.82,
    photos: [], confidence: 0.95,
    species: appearance.species, speciesCandidates: appearance.speciesCandidates, otherSpecies: [],
    photoName: null, distanceMeters: null, maxBirds: 2, fps: 30, birdBox: appearance.birdBox,
    suspectCoverPlace: null, looks: [], rotationDegrees: 0, rotationFixed: true, extras: [],
    saved: false, metadataStripped: true, freezeStats: null, source: 'video', videoStartSeconds: 2.5,
  });
  assert.deepEqual(setup.calls.slice(0, 4), ['begin', 'space', ['cut', 2.5, 7.3], ['strip', [setup.raw], 'video/webm', 0]]);
  assert.deepEqual(setup.calls.slice(4), ['prepare', 'add', 'store', 'history', 'save', 'render', 'end', 'update', 'upload']);
  assert.equal(setup.pending(), 0);
});

test('reimporting a deleted appearance gets a writable id even when the next millisecond is taken', async () => {
  const setup = persistence();
  const { storeAppearanceVisit } = await subject('visit-from-appearance', setup.mocks);
  const first = await storeAppearanceVisit(new Blob(), appearance, 20000);
  setup.visits.pop();
  deleteStoredVisit(first.id);
  setup.visits.push({ id: String(first.id + 1) });
  const second = await storeAppearanceVisit(new Blob(), appearance, 20000);
  assert.equal(second.id, first.id + 2);
  assert.equal(second.recordedAt, second.id);
});

test('no room rejects with storage code before cutting or adding a visit', async () => {
  const setup = persistence({ makeSpaceForRecording: async () => false });
  const { storeAppearanceVisit } = await subject('visit-from-appearance', setup.mocks);
  await assert.rejects(storeAppearanceVisit(new Blob(), appearance, 10000), { code: 'storage' });
  assert.deepEqual(setup.calls, ['begin', 'end', 'update']);
  assert.equal(setup.visits.length, 0);
  assert.equal(setup.pending(), 0);
});

test('a failed write keeps the visit in memory and marks its card', async () => {
  const setup = persistence({ storeVisit: async () => false });
  const { storeAppearanceVisit } = await subject('visit-from-appearance', setup.mocks);
  const visit = await storeAppearanceVisit(new Blob(), { ...appearance, species: null }, 10000);
  assert.equal(visit.confidence, 0);
  assert.ok(setup.visits.includes(visit));
  assert.ok(setup.calls.some(call => Array.isArray(call) && call[0] === 'memory' && call[1] === '12500'));
  assert.equal(setup.pending(), 0);
});

test('pending confirmation uses the recorded-visit path before uploading', async () => {
  const setup = persistence({ prepareVisitConfirmation: visit => { visit.unconfirmed = true; return true; } });
  const { storeAppearanceVisit } = await subject('visit-from-appearance', setup.mocks);
  await storeAppearanceVisit(new Blob(), appearance, 10000);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!setup.calls.includes('history') && !setup.calls.includes('save'));
  assert.ok(setup.calls.indexOf('confirm') < setup.calls.indexOf('upload'));
});

test('a video visit deleted during confirmation is not uploaded', async () => {
  const setup = persistence({
    prepareVisitConfirmation: () => true,
    confirmVisitFromPhotos: () => { setup.visits.pop(); },
  });
  const { storeAppearanceVisit } = await subject('visit-from-appearance', setup.mocks);
  await storeAppearanceVisit(new Blob(), appearance, 30000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(setup.visits.length, 0);
  assert.ok(!setup.calls.includes('upload'));
});

test('cancellation before adding a visit releases pending storage', async () => {
  const controller = new AbortController();
  const setup = persistence({ videoForStorage: async () => { controller.abort(); return {}; } });
  const { storeAppearanceVisit } = await subject('visit-from-appearance', setup.mocks);
  await assert.rejects(storeAppearanceVisit(new Blob(), appearance, 10000, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(setup.visits.length, 0);
  assert.equal(setup.pending(), 0);
});

test('cancellation during a committed write preserves that visit', async () => {
  const controller = new AbortController();
  const setup = persistence({ storeVisit: async () => { controller.abort(); } });
  const { storeAppearanceVisit } = await subject('visit-from-appearance', setup.mocks);
  await assert.rejects(storeAppearanceVisit(new Blob(), appearance, 10000, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(setup.visits.length, 1);
  assert.equal(setup.pending(), 0);
});

test('scan progress precedes clip progress and appearances are stored in order', async () => {
  const calls = [], progress = [], file = new Blob();
  const { scanVideoToVisits } = await subject('scan-to-visits', {
    filmedAt: async input => { assert.equal(input, file); calls.push('date'); return 10000; },
    scanVideo: async (input, { onProgress }) => {
      calls.push('scan'); onProgress({ fraction: 1, appearancesSoFar: 2 });
      return { durationSeconds: 12, appearances: [appearance, { ...appearance, startSeconds: 8 }] };
    },
    storeAppearanceVisit: async (input, item, date) => {
      assert.equal(input, file); assert.equal(date, 10000); calls.push(item.startSeconds); return item.startSeconds;
    },
  });
  assert.deepEqual(await scanVideoToVisits(file, { onProgress: item => progress.push(item) }), { visits: [2.5, 8], durationSeconds: 12 });
  assert.deepEqual(calls, ['date', 'scan', 2.5, 8]);
  assert.deepEqual(progress, [
    { phase: 'scan', fraction: 1, appearancesSoFar: 2 },
    { phase: 'clips', done: 0, total: 2 }, { phase: 'clips', done: 1, total: 2 }, { phase: 'clips', done: 2, total: 2 },
  ]);
});

test('cancelling after one clip leaves it saved and never starts the next', async () => {
  const saved = [], controller = new AbortController();
  const { scanVideoToVisits } = await subject('scan-to-visits', {
    filmedAt: async () => 10000,
    scanVideo: async () => ({ durationSeconds: 12, appearances: [appearance, appearance] }),
    storeAppearanceVisit: async () => { saved.push('visit'); return 'visit'; },
  });
  await assert.rejects(scanVideoToVisits(new Blob(), {
    signal: controller.signal,
    onProgress: item => { if (item.phase === 'clips' && item.done === 1) controller.abort(); },
  }), { name: 'AbortError' });
  assert.deepEqual(saved, ['visit']);
});
