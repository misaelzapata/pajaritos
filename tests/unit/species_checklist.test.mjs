// app/js/species/checklist.js and app/models/checklist-ar-2022.json: the species album counts the visits' species over
// Argentina's 1,074 species (the national list of Aves Argentinas, vagrants included), whatever name a phone gave
// them (the Argentine model's, the world model's, a split the list counts as one species), and never a cage bird;
// the species still to see are the list's others, the most observed first.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const { albumProgress, foldSpeciesName, readChecklist } = await import('../../app/js/species/checklist.js');
const FILE = JSON.parse(fs.readFileSync(new URL('../../app/models/checklist-ar-2022.json', import.meta.url), 'utf8'));
const LIST = readChecklist(FILE);

test('the list is the national count: 1,074 species, each once, each with its Spanish and English name', () => {
  assert.equal(FILE.count, 1074);
  assert.equal(LIST.species.length, 1074);
  assert.equal(new Set(LIST.species.map((entry) => entry.scientific)).size, 1074);
  for (const entry of LIST.species) assert.ok(entry.es && entry.en && entry.scientific, JSON.stringify(entry));
  assert.match(FILE.source, /Monteleone.*Pagano.*2022.*Aves Argentinas/);
});

test('the most observed come first, so the species still to see start with the likeliest ones', () => {
  const observations = LIST.species.map((entry) => entry.observations);
  assert.deepEqual(observations, [...observations].sort((first, second) => second - first));
  assert.equal(LIST.species[0].es, 'Carancho');
});

test('a phone name, a world-model name and a name without accents all count the species they name', () => {
  const { seenCount, missing } = albumProgress(LIST, ['Gorrión común', 'Carau', 'nacurutu', 'BENTEVEO COMUN']);
  assert.equal(seenCount, 4);
  const missingScientific = new Set(missing.map((entry) => entry.scientific));
  for (const scientific of ['Passer domesticus', 'Aramus guarauna', 'Bubo nacurutu', 'Pitangus sulphuratus'])
    assert.ok(!missingScientific.has(scientific), scientific);
  assert.equal(missing.length, 1074 - 4);
});

test('two names of one species count it once: the model\'s two horned owls, and a split the list counts as one', () => {
  assert.equal(albumProgress(LIST, ['Ñacurutú', 'Búho tropical']).seenCount, 1);
  assert.equal(albumProgress(LIST, ['Remolinera chocolate', 'Remolinera chica']).seenCount, 1);
});

test('a cage bird and an unnamed visit are seen, never counted', () => {
  const { seenCount, total } = albumProgress(LIST, ['Periquito australiano', 'Sin identificar', 'Pajarito']);
  assert.equal(seenCount, 0);
  assert.equal(total, 1074);
});

test('names compare without accents, capitals or extra spaces', () => {
  assert.equal(foldSpeciesName('  Ñacurutú  Grande '), 'nacurutu grande');
  assert.equal(foldSpeciesName('Gorrión Común'), foldSpeciesName('gorrion comun'));
});
