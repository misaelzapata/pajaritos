import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import { after, test } from 'node:test';
import './app_modules.mjs';

const labels = [
  ['Passer domesticus', 'House Sparrow', 'Gorrión común'],
  ['Pitangus sulphuratus', 'Great Kiskadee', 'Benteveo'],
];
const canvas = () => ({ getContext: () => ({}) });
const globals = {
  document: {
    // the species model listens for the page coming back into view to start its worker again
    addEventListener: () => {},
    removeEventListener: () => {},
    visibilityState: 'visible',
    baseURI: 'https://example.test/',
    createElement: canvas,
    documentElement: { dataset: { version: 'test' } },
    getElementById: () => ({ ...canvas(), value: 'ar' }),
  },
  location: new URL('https://example.test/'),
  matchMedia: () => ({ matches: false }),
  Worker: class {
    postMessage({ id }) {
      queueMicrotask(() => this.onmessage({ data: { id, ok: true, ms: 1 } }));
    }
    terminate() {}
  },
};
for (const [key, value] of Object.entries(globals)) globalThis[key] = value;

const speciesClassifier = await import('../../app/js/species/species-model.js');
const { appearanceSpecies } = await import('../../app/js/video-scan/appearance-species.js');
const {
  countSpeciesLook, finalVerdict, isClearSpeciesLook, replaceClearClassifications, replaceDistances,
  replaceSureClassifications, replaceSureConfidenceSums, replaceVoteCount, replaceVotes,
} = await import('../../app/js/species/visit-verdict.js');

const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  for (const key of Object.keys(globals)) delete globalThis[key];
});

async function loadModel(declared = {}) {
  speciesClassifier.resetSpeciesModel();
  const hash = value => createHash('sha256').update(value).digest('hex');
  const weights = new Uint8Array([1]);
  const metadata = { name: 'birds_ar_v4', file: 'birds_ar_v4.onnx', model_version: 4, input: { size: 1, layout: 'NHWC' }, output: { kind: 'logits' }, labels, ...declared };
  const entry = { name: metadata.name, file: metadata.file, version: 4, input_px: 1, bytes: 1, sha256: hash(weights), metadata_sha256: hash(JSON.stringify(metadata)) };
  globalThis.fetch = async (url) => {
    if (url.endsWith('.versions.json')) return Response.json({current: 4, versions: [entry]});
    if (url.endsWith('.json')) return Response.json(metadata);
    return new Response(weights);
  };
  await speciesClassifier.loadSpeciesModel();
  return speciesClassifier.speciesModel;
}

function nameVisit(...looks) {
  replaceClearClassifications();
  replaceDistances();
  replaceSureClassifications();
  replaceSureConfidenceSums();
  replaceVoteCount();
  replaceVotes();
  for (const [species, confidence] of looks) countSpeciesLook([[species, confidence]], null);
  const verdict = finalVerdict();
  return verdict?.sure ? verdict.sci : null;
}

test('a model that declares an 80 percent bar names a visit after two agreeing looks of at least 80 percent', async () => {
  await loadModel({ clear_confidence: 0.8 });
  assert.equal(nameVisit([0, 0.8], [0, 0.84]), labels[0][0]);
  assert.equal(nameVisit([0, 0.8], [0, 0.799]), null);
  assert.equal(nameVisit([0, 0.99]), null);
  assert.equal(nameVisit([0, 0.96], [1, 0.96]), null);
  assert.equal(nameVisit([1, 0.8], [1, 0.8]), labels[1][0]);
  assert.equal(isClearSpeciesLook(0.8), true);
});

test('a model that declares no bar, or not a number between 0 and 1, requires two agreeing looks of at least 90 percent', async () => {
  for (const declared of [{}, { clear_confidence: 0 }, { clear_confidence: 1.5 }, { clear_confidence: '0.8' }]) {
    await loadModel(declared);
    assert.equal(nameVisit([0, 0.8], [0, 0.89]), null);
    assert.equal(nameVisit([0, 0.9], [0, 0.9]), labels[0][0]);
  }
  assert.equal(isClearSpeciesLook(0.89), false);
});

test('a video appearance uses the loaded model\'s declared bar and requires two agreeing looks', async () => {
  const model = await loadModel({ clear_confidence: 0.8 });
  const verdict = (...looks) => appearanceSpecies(looks.map((look) => [look]), labels, model).species;
  assert.equal(verdict([0, 0.8], [0, 0.8]).sure, true);
  assert.equal(verdict([0, 0.8], [0, 0.799]).sure, false);
  assert.equal(verdict([0, 0.8], [1, 0.8]).sure, false);
  assert.equal(verdict([0, 0.99]).sure, false);
});
