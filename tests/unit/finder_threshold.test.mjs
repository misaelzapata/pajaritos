import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('only the tuned finder sets the calibrated bird threshold', () => {
  const catalog = JSON.parse(readFileSync(new URL('../../app/models/buscadores.json', import.meta.url), 'utf8'));
  const calibratedFinders = catalog.lista
    .filter((entry) => entry.umbralAve !== undefined)
    .map((entry) => [entry.id, entry.umbralAve]);
  assert.deepEqual(calibratedFinders, [['afinado', 0.85]]);
});
