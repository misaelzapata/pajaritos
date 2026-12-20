// Visit model details follow the displayed species and a person's choice clears the model's verdict.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

// Species-label rendering imports screens; isolate that UI dependency to exercise the visit's own rules in Node.
const source = readFileSync(new URL('../../app/js/visits/visit-info.js', import.meta.url), 'utf8')
  .replace('../species/checklist.js', new URL('../../app/js/species/checklist.js', import.meta.url).href)
  .replace('../i18n/format.js', new URL('../../app/js/i18n/format.js', import.meta.url).href)
  .replace(/import \{ displayNameList, englishSpeciesNames, rememberEnglishSpeciesName \} from [^;]+;/,
    'const displayNameList = names => names.join(); const englishSpeciesNames = new Map(); const rememberEnglishSpeciesName = () => {};');
const { visitScoreDetails, visitName } = await import('data:text/javascript,' + encodeURIComponent(source));
const candidates = [
  { sci: 'Passer domesticus', es: 'Gorrión común', en: 'House Sparrow', p: 0.923 },
  { sci: 'Zonotrichia capensis', es: 'Chingolo', p: 0.051 },
  { sci: 'Other species', en: 'Other bird', p: 0.014 },
  { sci: 'Fourth species', es: 'Otro', p: 0.01 },
  { sci: 'Fifth species', es: 'Lejano', p: 0.009 },
];
const species = { ...candidates[0], confidence: 0.923, sure: true };

test('a sure model species carries its rounded confidence and excludes itself by scientific name', () => {
  assert.equal(visitName({ species }), 'Gorrión común');
  assert.deepEqual(visitScoreDetails({ species, speciesCandidates: candidates }), {
    score: 0.92,
    alternatives: [
      { name: 'Chingolo', scientific: 'Zonotrichia capensis', score: 0.05 },
      { name: 'Other bird', scientific: 'Other species', score: 0.01 },
      { name: 'Otro', scientific: 'Fourth species', score: 0.01 },
    ],
  });
});

test('an unidentified visit carries at most three candidates best first and no main score', () => {
  const details = visitScoreDetails({ species: { ...species, sure: false }, speciesCandidates: [...candidates].reverse() });
  assert.equal(details.score, '');
  assert.deepEqual(details.alternatives.map(candidate => candidate.name), ['Gorrión común', 'Chingolo', 'Other bird']);
  assert.equal(visitScoreDetails({ speciesCandidates: [candidates[4]] }).alternatives.length, 0);
});

test('a person choosing a species or none clears both model fields', () => {
  for (const personSpecies of [{ ...candidates[1] }, { none: true }]) {
    assert.deepEqual(visitScoreDetails({ species, speciesCandidates: candidates, personSpecies }), { score: '', alternatives: [] });
  }
  assert.deepEqual(visitScoreDetails({}), { score: '', alternatives: [] });
});

test('zero and one remain valid scores and English names are a fallback', () => {
  for (const confidence of [0, 1]) assert.equal(visitScoreDetails({ species: { ...species, confidence } }).score, confidence);
  assert.deepEqual(visitScoreDetails({ speciesCandidates: [{ en: 'Bird', p: 0.5 }] }).alternatives, [{ name: 'Bird', score: 0.5 }]);
});
