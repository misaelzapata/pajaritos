// The idle re-check gives a visit with one bird one name: a second species needs a second bird, or both species sure
// on their own in stays apart.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import './app_modules.mjs';

const { recheckSpeciesChoice } = await import('../../app/js/photos/recheck-species.js');
const { canNameVisit, isClearSpeciesLook } = await import('../../app/js/species/naming-rule.js');
const { overlap } = await import('../../app/js/core/geometry.js');
const { orderCoverCandidates } = await import('../../app/js/photos/cover-choice.js');

const SPARROW = 'Passer domesticus',
  WOODPECKER = 'Celeus lugubris',
  BAYWING = 'Agelaioides badius';
const frame = (seconds, birds, ...sure) => ({ isPhoto: false, seconds, birds, sure });
const photo = (birds, ...sure) => ({ isPhoto: true, seconds: null, birds, sure });
const unsureSparrow = { sci: SPARROW, sure: false },
  sureSparrow = { sci: SPARROW, sure: true };

test('a bird read as another species in a few frames does not rename a visit the watch guessed', () => {
  // the visit of 14:46:58: one sparrow, the watch unsure («likeliest Gorrión común»), the re-check reading it as a
  // woodpecker in three of its frames, never beside another bird
  const pictures = [photo(0), frame(0.6, 1, WOODPECKER), frame(0.8, 1), frame(0.4, 1), frame(1.8, 1, WOODPECKER),
    frame(3.0, 1), frame(4.2, 1, WOODPECKER), frame(5.5, 1), frame(6.7, 1), frame(7.9, 1), frame(9.1, 1)];
  assert.deepEqual(recheckSpeciesChoice(WOODPECKER, pictures, unsureSparrow, false), { action: null, reason: 'likeliest' });
  // the watch's own guess, seen surely, is confirmed
  assert.deepEqual(recheckSpeciesChoice(SPARROW, [frame(1, 1, SPARROW), frame(2, 1, SPARROW)], unsureSparrow, false),
    { action: 'promote' });
});

test('a visit with a name gets no second species without a second bird', () => {
  // «Gorrión común y Gallo asiático», «Gorrión común y Tordo músico»: one bird at a time, read two ways
  const oneBird = [frame(1, 1, SPARROW), frame(2, 1, BAYWING), frame(3, 1, BAYWING), frame(4, 1, SPARROW)];
  assert.deepEqual(recheckSpeciesChoice(BAYWING, oneBird, sureSparrow, true), { action: null, reason: 'named' });
  // a species added before it names the visit as well
  assert.deepEqual(recheckSpeciesChoice(BAYWING, oneBird, null, true), { action: null, reason: 'named' });
  // a person's choice too
  assert.equal(recheckSpeciesChoice(BAYWING, oneBird, unsureSparrow, true).action, null);
});

test('a second species beside another bird joins the visit', () => {
  // two species surely at once in one frame
  assert.deepEqual(recheckSpeciesChoice(BAYWING, [frame(1, 2, SPARROW, BAYWING), frame(2, 1, BAYWING)], sureSparrow, true),
    { action: 'add' });
  // a photo with two birds in it
  assert.deepEqual(recheckSpeciesChoice(BAYWING, [photo(2, BAYWING), photo(1, BAYWING)], unsureSparrow, false),
    { action: 'add' });
  // two boxes in one frame are not two birds (the frame is cut in tiles): only two species are
  assert.equal(recheckSpeciesChoice(BAYWING, [frame(1, 2, BAYWING), frame(2, 2, BAYWING)], sureSparrow, true).action, null);
  // a photo of it alone is not
  assert.equal(recheckSpeciesChoice(BAYWING, [photo(1, BAYWING), photo(1, BAYWING)], sureSparrow, true).action, null);
});

test('two species each sure on its own, in stays apart, are two birds', () => {
  // the sparrow left (a frame with no bird) before the baywing came
  const apart = [frame(0.6, 1, SPARROW), frame(1.8, 1, SPARROW), frame(3.0, 0), frame(4.2, 1, BAYWING),
    frame(5.5, 1, BAYWING)];
  assert.deepEqual(recheckSpeciesChoice(BAYWING, apart, sureSparrow, true), { action: 'add' });
  // the frames are taken out of order (the close looks right after a frame): the time orders them
  assert.deepEqual(recheckSpeciesChoice(BAYWING, [...apart].reverse(), sureSparrow, true), { action: 'add' });
  // a bird all along: no empty frame between them
  const stayed = apart.map((picture) => (picture.birds === 0 ? frame(3.0, 1) : picture));
  assert.equal(recheckSpeciesChoice(BAYWING, stayed, sureSparrow, true).action, null);
  // a close look sees one spot only: its empty count does not part the stays
  const closeLook = apart.map((picture) => (picture.birds === 0 ? frame(3.0, null) : picture));
  assert.equal(recheckSpeciesChoice(BAYWING, closeLook, sureSparrow, true).action, null);
  // the watch's guess was unsure: not sure on its own
  assert.equal(recheckSpeciesChoice(BAYWING, apart, unsureSparrow, false).action, null);
});

test('a visit the watch could not name at all takes the species the re-check saw', () => {
  const pictures = [frame(1, 1, BAYWING), frame(2, 1, BAYWING)];
  assert.deepEqual(recheckSpeciesChoice(BAYWING, pictures, null, false), { action: 'add' });
  assert.deepEqual(recheckSpeciesChoice(BAYWING, pictures, { i: -1, sci: '', none: true, sure: false }, false),
    { action: 'add' });
});

// The re-check itself, on a stored visit like the one of 14:46:58: one photo with no bird, and a 9.7 s video whose
// bird the finder sees at 53 % in every frame; the species model reads it as a woodpecker clearly in three frames and
// as a sparrow, unsurely, in the others.
async function recheckOneVideo({ species, birdsAt = () => [{ x: 400, y: 100, w: 80, h: 80 }], visitSpecies }) {
  const labels = [[SPARROW, 'House Sparrow', 'Gorrión común'], [WOODPECKER, 'Blond-crested Woodpecker',
    'Carpintero copete amarillo'], [BAYWING, 'Grayish Baywing', 'Tordo músico']];
  const video = { videoWidth: 640, videoHeight: 360, duration: 9.7, currentTime: 0, load() {}, removeAttribute() {} };
  const canvas = () => ({
    width: 0,
    height: 0,
    getContext() {
      return { drawImage: (source) => { this.isPhoto = !!source.isBitmap; } };
    },
  });
  const visit = {
    recordedAt: 1797961618340,
    durationSeconds: 10,
    maxBirds: 1,
    photo: new Blob(['photo']),
    thumb: 'thumb',
    species: visitSpecies,
    speciesCandidates: [{ sci: SPARROW, en: 'House Sparrow', es: 'Gorrión común', p: 0.92 }],
  };
  const lines = [];
  globalThis.createImageBitmap = async () => ({ width: 640, height: 360, isBitmap: true });
  globalThis.document = { createElement: (tag) => (tag === 'video' ? video : canvas()) };
  const speciesModel = { kind: 'onnx', clearConfidence: 0.9 };
  globalThis.photoRecheckMocks = {
    canRecheckSpecies: () => true,
    recheckSpeciesChoice,
    speciesModel,
    speciesLabels: labels,
    classifyRegion: async (source, region) => species(video.currentTime, region),
    isWideUnsureBox: () => false,
    squareAround: (box) => ({ x: box.x, y: box.y, w: box.w, h: box.h }),
    overlap,
    canNameVisit,
    isClearSpeciesLook,
    orderCoverCandidates,
    visits: [visit],
    isRecorderRunning: () => false,
    minScore: () => 0.5,
    twoInARowScore: () => 0.35,
    finder: { inputSize: 320 },
    IS_TWO_STEP_ENABLED: false,
    readableVideo: async () => new Blob(['video']),
    waitForEvent: async () => {},
    videoCoverSearch: () => null,
    lookWithTimeout: async (source) =>
      source.isPhoto ? [] : birdsAt(video.currentTime).map((box) => ({ class: 'bird', score: 0.53,
        bbox: [box.x, box.y, box.w, box.h] })),
    birdSharpness: () => 0.5,
    changeVisit: (target, key, value) => { target[key] = value; return value; },
    changeVisitFields: Object.assign,
    visitName: (target) => [target.species?.sure ? target.species.es : '', ...(target.otherSpecies || [])
      .map((other) => other.es)].filter(Boolean).join(' y '),
    isVisitListed: () => true,
    wireClockTime: () => '14:46:58',
    log: (line) => lines.push(line),
    storeVisit: async () => {},
    renderVisits() {},
    updateHistory() {},
    uploadVisitPhotos() {},
    uploadVisitData() {},
  };
  const source = (await readFile(new URL('../../app/js/photos/photo-recheck.js', import.meta.url), 'utf8'))
    .replace(/import \{([^}]+)\} from "[^"]+";/g, (_, names) => `const {${names}} = globalThis.photoRecheckMocks;`)
    .replace('async function recheckVisit(', 'export async function recheckVisit(');
  const { recheckVisit } = await import('data:text/javascript,' + encodeURIComponent(source + `\n// ${Math.random()}`));
  assert.equal(await recheckVisit(visit), true);
  return { visit, line: lines.find((line) => line.startsWith('photos rechecked')) };
}

// frames 0, 1 and 3 of eight (0.6, 1.8 and 4.2 s): read clearly as a woodpecker
const woodpeckerFrames = (seconds) => [0.606, 1.819, 4.244].some((at) => Math.abs(at - seconds) < 0.01);

test('the re-check of 14:46:58 keeps the sparrow visit to one name', async () => {
  const { visit, line } = await recheckOneVideo({
    visitSpecies: { i: 0, sci: SPARROW, en: 'House Sparrow', es: 'Gorrión común', confidence: 0.92, sure: false },
    species: (seconds) => [woodpeckerFrames(seconds) ? [1, 0.95] : [0, 0.6]],
  });
  assert.match(line, /10 video frames \(1, 0, 0, 1, 0, 1, 0, 0, 0, 0 species\)/);
  assert.equal(visit.otherSpecies, undefined);
  assert.equal(visit.species.sure, false);
  assert.match(line, /not adding Carpintero copete amarillo in 3 \(one bird: the watch's looks said Gorrión común\)/);
  assert.doesNotMatch(line, /now "/);
});

test('the re-check confirms the watch guess and adds no second name for the same bird', async () => {
  // the sparrow seen surely in four frames, read as a woodpecker in three others
  const sparrowFrames = (seconds) => [3.031, 5.456, 6.669, 7.881].some((at) => Math.abs(at - seconds) < 0.01);
  const { visit, line } = await recheckOneVideo({
    visitSpecies: { i: 0, sci: SPARROW, en: 'House Sparrow', es: 'Gorrión común', confidence: 0.92, sure: false },
    species: (seconds) => [woodpeckerFrames(seconds) ? [1, 0.95] : sparrowFrames(seconds) ? [0, 0.95] : [0, 0.6]],
  });
  assert.equal(visit.species.sure, true);
  assert.equal(visit.otherSpecies, undefined);
  assert.match(line, /now "Gorrión común"/);
  assert.match(line, /not adding Carpintero copete amarillo in 3 \(one bird: the visit has its name\)/);
});

test('the re-check adds a species seen beside the visit\'s bird', async () => {
  // a second bird to the left in the woodpecker frames, read surely as a sparrow
  const { visit, line } = await recheckOneVideo({
    visitSpecies: { i: 0, sci: SPARROW, en: 'House Sparrow', es: 'Gorrión común', confidence: 0.95, sure: true },
    birdsAt: (seconds) => [{ x: 400, y: 100, w: 80, h: 80 }, ...(woodpeckerFrames(seconds) ? [{ x: 50, y: 100, w: 80,
      h: 80 }] : [])],
    species: (seconds, region) => [region.x < 200 ? [1, 0.95] : [0, 0.95]],
  });
  assert.deepEqual(visit.otherSpecies.map((other) => other.es), ['Carpintero copete amarillo']);
  assert.match(line, /Carpintero copete amarillo in 3 \(new\)/);
});
