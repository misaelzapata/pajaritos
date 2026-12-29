// Recheck ranking defers to saved measurements and measures older photos on decode.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import './app_modules.mjs';

const { orderCoverCandidates } = await import('../../app/js/photos/cover-choice.js');
const { canRecheckSpecies, regionForCountry } = await import('../../app/js/species/regions.js');

test('only a compatible list can add species to an older visit during idle review', () => {
  const model = code => ({ kind: 'onnx', region: regionForCountry(code) });
  assert.equal(canRecheckSpecies('bird-species-uk', model('IE')), true);
  assert.equal(canRecheckSpecies('bird-species-uk', model('GB')), true);
  assert.equal(canRecheckSpecies('bird-species-uk', model('US')), false);
  assert.equal(canRecheckSpecies('none', model('JP')), false);
  assert.equal(canRecheckSpecies(null, model('US')), false);
  assert.equal(canRecheckSpecies(undefined, model('AR')), true);
  assert.equal(canRecheckSpecies('bird-species-jp', { kind: 'tflite' }), false);
  assert.equal(canRecheckSpecies(undefined, { kind: 'tflite' }), true);
  assert.equal(canRecheckSpecies('world', { kind: 'tflite' }), true);
  assert.equal(canRecheckSpecies('bird-species-ar', { kind: 'tflite' }), false);
  assert.equal(canRecheckSpecies('world', model('AR')), false);
  assert.equal(canRecheckSpecies('bird-species-ar', null), false);
});

test('a sharper legacy photo can replace the cover and keeps its measurement', async () => {
  const oldCover = new Blob(['old cover']),
    sharperPhoto = new Blob(['sharper']),
    tinyPhoto = new Blob(['tiny']);
  const pictures = new Map([
    [oldCover, { width: 200, height: 200, score: 0.95, side: 120 }],
    [sharperPhoto, { width: 200, height: 200, score: 0.7, side: 75 }],
    [tinyPhoto, { width: 200, height: 200, score: 0.99, side: 20 }],
  ]);
  const visit = {
    recordedAt: 1000,
    pendingBirdList: 'bird-species-us',
    photo: oldCover,
    thumb: 'old thumb',
    photoSharpness: 0.3,
    photos: [
      { photo: sharperPhoto, thumb: 'sharp thumb', t: 3000 },
      { photo: tinyPhoto, thumb: 'tiny thumb', t: 4500, sharpness: null },
    ],
  };
  const measured = [];
  globalThis.createImageBitmap = async (blob) => pictures.get(blob);
  globalThis.document = {
    createElement: () => ({
      getContext() {
        return { drawImage: (bitmap) => { this.bitmap = bitmap; } };
      },
    }),
  };
  globalThis.photoRecheckMocks = {
    canRecheckSpecies,
    speciesModel: { kind: 'onnx', region: regionForCountry('JP') },
    classifyRegion: () => assert.fail('a Japanese list cannot rename the US visit'),
    orderCoverCandidates,
    visits: [visit],
    isRecorderRunning: () => false,
    minScore: () => 0.5,
    twoInARowScore: () => 0.35,
    IS_TWO_STEP_ENABLED: false,
    readableVideo: async () => null,
    lookWithTimeout: async ({ bitmap }) => {
      const origin = (200 - bitmap.side) / 2;
      return [{ class: 'bird', bbox: [origin, origin, bitmap.side, bitmap.side], score: bitmap.score }];
    },
    birdSharpness: (canvas, box) => {
      measured.push([canvas.bitmap, box.w]);
      return 0.82;
    },
    changeVisit: (visit, key, value) => { visit[key] = value; },
    changeVisitFields: Object.assign,
    visitName: () => '',
    isVisitListed: () => true,
    wireClockTime: () => '',
    log() {},
    storeVisit: async () => {},
    renderVisits() {},
    uploadVisitPhotos() {},
  };
  // The actual re-check with media decoding and persistence supplied by the test.
  const source = (await readFile(new URL('../../app/js/photos/photo-recheck.js', import.meta.url), 'utf8'))
    .replace(/import \{([^}]+)\} from "[^"]+";/g, (_, names) => `const {${names}} = globalThis.photoRecheckMocks;`)
    .replace('async function recheckVisit(', 'export async function recheckVisit(');
  const { recheckVisit } = await import('data:text/javascript,' + encodeURIComponent(source));

  assert.equal(await recheckVisit(visit), true);
  assert.deepEqual(measured, [[pictures.get(sharperPhoto), 75]]);
  assert.equal(visit.photo, sharperPhoto);
  assert.equal(visit.thumb, 'sharp thumb');
  assert.equal(visit.photoSharpness, 0.82);
  assert.equal(visit.photoTakenAt, 3000);
  assert.equal(visit.photoBirds, 1);
  assert.equal(visit.pendingBirdList, undefined);
  assert.deepEqual(visit.photos.map((entry) => [entry.photo, entry.sharpness]), [[oldCover, 0.3], [tinyPhoto, null]]);
});
