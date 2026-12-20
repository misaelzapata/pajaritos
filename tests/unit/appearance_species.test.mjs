// An appearance uses only its own species looks and the recorded visit naming rule.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { appearanceSpecies } = await import('../../app/js/video-scan/appearance-species.js');
const { CANDIDATES_MAX, CLEAR_CLASSIFICATIONS_MIN, CLEAR_SPECIES_CONFIDENCE, SURE_SPECIES_CONFIDENCE, canNameVisit } =
  await import('../../app/js/species/naming-rule.js');
const LABELS = Array.from({ length: 5 }, (_, index) => [`Species ${index}`, `Bird ${index}`, `Pajarito ${index}`]);
const fields = (i) => ({ i, sci: LABELS[i][0], en: LABELS[i][1], es: LABELS[i][2] });
const looksOf = (index, confidences) => confidences.map((confidence) => [[index, confidence]]);

test('two clear looks name the species with the mean vote confidence', () => {
  const result = appearanceSpecies(looksOf(0, [0.95, 0.92]), LABELS);
  assert.deepEqual(result.species, { ...fields(0), confidence: (0.95 + 0.92) / 2, sure: true });
  assert.deepEqual(result.speciesCandidates, [{ sci: LABELS[0][0], en: LABELS[0][1], es: LABELS[0][2], p: 0.94 }]);
  assert.deepEqual(result.otherSpecies, []);
});

test('one clear look and several at 0.8 do not name the species', () => {
  const { species } = appearanceSpecies(looksOf(0, [0.95, 0.8, 0.8, 0.8]), LABELS);
  assert.equal(species.i, 0);
  assert.equal(species.sure, false);
});

test('the vote leader without two clear looks stays unnamed and leads the candidates', () => {
  const looks = Array.from({ length: 4 }, () => [
    [1, 0.8],
    [0, 0.15],
  ]);
  const { species, speciesCandidates } = appearanceSpecies(looks, LABELS);
  assert.deepEqual(species, { ...fields(1), confidence: 0.8, sure: false });
  assert.deepEqual(
    speciesCandidates.map(({ sci, p }) => [sci, p]),
    [
      [LABELS[1][0], 0.8],
      [LABELS[0][0], 0.15],
    ],
  );
});

test('candidates contain at most three species in vote order with rounded mean shares', () => {
  const predictions = [
    [2, 0.4321],
    [0, 0.2876],
    [3, 0.1643],
    [1, 0.08],
    [4, 0.036],
  ];
  const { speciesCandidates } = appearanceSpecies([predictions, predictions], LABELS);
  assert.equal(speciesCandidates.length, CANDIDATES_MAX);
  assert.deepEqual(
    speciesCandidates.map(({ sci, p }) => [sci, p]),
    [
      [LABELS[2][0], 0.43],
      [LABELS[0][0], 0.29],
      [LABELS[3][0], 0.16],
    ],
  );
});

test('candidates whose rounded share is below 0.01 are dropped', () => {
  const { speciesCandidates } = appearanceSpecies(
    [
      [
        [0, 0.991],
        [1, 0.005],
        [2, 0.004],
      ],
    ],
    LABELS,
  );
  assert.deepEqual(
    speciesCandidates.map(({ p }) => p),
    [0.99, 0.01],
  );
});

test('no looks gives no verdict, candidates or other species', () => {
  assert.deepEqual(appearanceSpecies([], LABELS), { species: null, speciesCandidates: [], otherSpecies: [] });
});

test('looks without predictions retain the live empty-evidence verdict', () => {
  assert.deepEqual(appearanceSpecies([[]], LABELS), {
    species: { i: -1, sci: '', en: '', es: '', confidence: 0, sure: false, none: true },
    speciesCandidates: [],
    otherSpecies: [],
  });
});

test('the fallback names a species with three sure looks and two clear looks behind an unsure vote leader', () => {
  const looks = [...looksOf(1, [0.95, 0.92, 0.5]), ...looksOf(0, Array(12).fill(0.25))];
  const { species, speciesCandidates, otherSpecies } = appearanceSpecies(looks, LABELS);
  assert.deepEqual(species, { ...fields(1), confidence: (0.95 + 0.92 + 0.5) / 3, sure: true });
  assert.equal(speciesCandidates[0].sci, LABELS[0][0]);
  assert.deepEqual(otherSpecies, []);
});

test('fallback evidence must also meet the live proportion of looks', () => {
  const looks = [...looksOf(1, [0.95, 0.92, 0.5]), ...looksOf(0, Array(20).fill(0.25))];
  const { species, otherSpecies } = appearanceSpecies(looks, LABELS);
  assert.equal(species.i, 0);
  assert.equal(species.sure, false);
  assert.deepEqual(otherSpecies, []);
});

test('the fallback checks only the species with the highest sure-look count', () => {
  const looks = [...looksOf(0, [0.8, 0.8, 0.8, 0.8]), ...looksOf(1, [0.95, 0.92, 0.5])];
  const { species, otherSpecies } = appearanceSpecies(looks, LABELS);
  assert.equal(species.i, 0);
  assert.equal(species.sure, false);
  assert.deepEqual(otherSpecies, [{ ...fields(1), n: 3 }]);
});

test('other species exclude the named main species, are ordered by sure count and limited to three', () => {
  const looks = [0, 1, 2, 3, 4].flatMap((index) => looksOf(index, Array(10 - index).fill(0.95)));
  const { species, otherSpecies } = appearanceSpecies(looks, LABELS);
  assert.equal(species.i, 0);
  assert.equal(species.sure, true);
  assert.deepEqual(otherSpecies, [
    { ...fields(1), n: 9 },
    { ...fields(2), n: 8 },
    { ...fields(3), n: 7 },
  ]);
});

test('eight sure looks bypass the proportion threshold for an additional clear species', () => {
  const looks = [...looksOf(0, Array(100).fill(0.95)), ...looksOf(1, Array(8).fill(0.95))];
  assert.deepEqual(appearanceSpecies(looks, LABELS).otherSpecies, [{ ...fields(1), n: 8 }]);
});

test('only top predictions supply clear counts even though all predictions supply votes', () => {
  const predictions = [
    [0, 0.99],
    [1, 0.95],
  ];
  const { species, otherSpecies, speciesCandidates } = appearanceSpecies(Array(3).fill(predictions), LABELS);
  assert.equal(species.i, 0);
  assert.equal(species.sure, true);
  assert.deepEqual(otherSpecies, []);
  assert.equal(speciesCandidates[1].sci, LABELS[1][0]);
});

test('tied votes keep the species first encountered', () => {
  const { species, speciesCandidates } = appearanceSpecies(
    [
      [
        [1, 0.4],
        [0, 0.4],
      ],
    ],
    LABELS,
  );
  assert.equal(species.i, 1);
  assert.equal(speciesCandidates[0].sci, LABELS[1][0]);
});

test('each appearance owns its evidence and leaves its inputs intact', () => {
  const looks = looksOf(0, [0.95, 0.92]);
  const original = structuredClone(looks);
  appearanceSpecies(looks, LABELS);
  assert.deepEqual(looks, original);
  assert.equal(appearanceSpecies(looksOf(0, [0.95]), LABELS).species.sure, false);
  assert.deepEqual(appearanceSpecies([], LABELS).otherSpecies, []);
});

test('the shared naming constants govern the count and confidence boundaries', () => {
  assert.equal(CLEAR_SPECIES_CONFIDENCE, 0.9);
  assert.equal(CLEAR_CLASSIFICATIONS_MIN, 2);
  assert.equal(SURE_SPECIES_CONFIDENCE, 0.45);
  assert.equal(CANDIDATES_MAX, 3);
  assert.equal(canNameVisit(-1, CLEAR_CLASSIFICATIONS_MIN), false);
  assert.equal(canNameVisit(0, CLEAR_CLASSIFICATIONS_MIN - 1), false);
  assert.equal(canNameVisit(0, CLEAR_CLASSIFICATIONS_MIN), true);
  const atThreshold = Array(CLEAR_CLASSIFICATIONS_MIN).fill(CLEAR_SPECIES_CONFIDENCE);
  assert.equal(appearanceSpecies(looksOf(0, atThreshold), LABELS).species.sure, true);
  assert.equal(
    appearanceSpecies(
      looksOf(
        0,
        atThreshold.map((p) => p - 0.001),
      ),
      LABELS,
    ).species.sure,
    false,
  );
  const fallbackLooks = (lastConfidence) => [
    ...looksOf(1, [...atThreshold, lastConfidence]),
    ...looksOf(0, Array(12).fill(0.25)),
  ];
  assert.equal(appearanceSpecies(fallbackLooks(SURE_SPECIES_CONFIDENCE), LABELS).species.i, 1);
  assert.equal(appearanceSpecies(fallbackLooks(SURE_SPECIES_CONFIDENCE - 0.001), LABELS).species.sure, false);
});
