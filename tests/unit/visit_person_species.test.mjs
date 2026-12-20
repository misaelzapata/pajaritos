// The owner's species choice crosses both upload routes with only its documented fields.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

// Species-label rendering imports screens; isolate it to exercise the visit's own serialization in Node.
const source = readFileSync(new URL('../../app/js/visits/visit-info.js', import.meta.url), 'utf8')
  .replace('../species/checklist.js', new URL('../../app/js/species/checklist.js', import.meta.url).href)
  .replace('../i18n/format.js', new URL('../../app/js/i18n/format.js', import.meta.url).href)
  .replace(/import \{ displayNameList, englishSpeciesNames, rememberEnglishSpeciesName \} from [^;]+;/,
    'const displayNameList = names => names.join(); const englishSpeciesNames = new Map(); const rememberEnglishSpeciesName = () => {};');
const infoUrl = 'data:text/javascript,' + encodeURIComponent(source);
const { visitPersonSpecies } = await import(infoUrl);
const pick = { sci: 'Passer domesticus', en: 'House Sparrow', es: 'Gorrión común', p: 0.923, chosenAt: 1234 };

test('personSpecies serializes the exact choice without model or unknown fields', () => {
  const personSpecies = { ...pick, extra: 'ignored', none: false, confidence: 0.5 };
  assert.deepEqual(JSON.parse(visitPersonSpecies({ personSpecies })), pick);
  assert.equal(personSpecies.extra, 'ignored');
  for (const p of [0, 1]) {
    assert.deepEqual(JSON.parse(visitPersonSpecies({ personSpecies: { ...pick, p, chosenAt: 0 } })), { ...pick, p, chosenAt: 0 });
  }
});

test('personSpecies sends an empty name for a language the species lacks', () => {
  const { es, ...withoutSpanish } = pick;
  assert.deepEqual(JSON.parse(visitPersonSpecies({ personSpecies: withoutSpanish })), { ...pick, es: '' });
});

test('personSpecies none sends only none and chosenAt; no choice sends an empty string', () => {
  assert.deepEqual(JSON.parse(visitPersonSpecies({ personSpecies: { ...pick, none: true } })), { none: true, chosenAt: 1234 });
  for (const visit of [{}, { personSpecies: null }, { species: pick }]) assert.equal(visitPersonSpecies(visit), '');
});

test('the first upload and the details update send, replace and explicitly clear personSpecies', async () => {
  // Keep the upload functions intact while replacing storage, video decoding and network dependencies.
  const uploadSource = readFileSync(new URL('../../app/js/multivista/uploads.js', import.meta.url), 'utf8')
    .replace(/^import \{[^}]+\} from "[^"]+";$/gm, '')
    .replace(/^\/\/ Visit uploads[^\n]*\n/, '');
  const moduleSource = `
    import { dataUrlToBlob, visitName, visitPersonSpecies, visitScoreDetails } from ${JSON.stringify(infoUrl)};
    const IS_MULTIVISTA = true, PAGE_VERSION = 'v116', deviceName = 'Test phone';
    const requests = [], log = () => {};
    export { requests };
    const multivistaFetch = async (target) => { requests.push(target); return { ok: false }; };
    const readableVideo = async visit => visit.blob, pendingPhotos = new Map();
    const pendingVisitWrite = () => undefined, wasVisitDeleted = () => false;
    const wireClockTime = () => '12:00:00', changeVisit = () => {}, storeVisit = () => {};
    ${uploadSource}
  `;
  const uploads = await import('data:text/javascript,' + encodeURIComponent(moduleSource));
  const visit = { id: 1, recordedAt: 1234, durationSeconds: 2, blob: new Blob(['video']), personSpecies: pick };
  for (const personSpecies of [pick, { none: true, chosenAt: 5678 }, null]) {
    visit.personSpecies = personSpecies;
    await uploads.uploadVisit(visit);
    await uploads.uploadVisitData(visit);
    for (const route of ['_video', '_details']) {
      const target = uploads.requests.shift();
      assert.equal(target.split('?')[0], route);
      const params = new URLSearchParams(target.split('?')[1]);
      assert.equal(params.has('personSpecies'), true);
      assert.equal(params.get('personSpecies'), personSpecies ? JSON.stringify(personSpecies) : '');
      assert.equal(params.get('score'), '');
      assert.equal(params.get('alternatives'), '');
    }
  }
  assert.equal(uploads.requests.length, 0);
});
