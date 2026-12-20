// app/js/species/commonness.js: how common a species is in Argentina, from its iNaturalist observations there, in
// steps: 2000 or more «Muy común», 300 «Común», 30 «Poco común», 1 «Rara», none «Casi nunca vista».
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { commonnessMessage } = await import('../../app/js/species/commonness.js');

test('each step starts at its own count', () => {
  assert.deepEqual(
    [5874, 2000, 1999, 300, 299, 30, 29, 1, 0].map(commonnessMessage),
    ['photo.veryCommon', 'photo.veryCommon', 'photo.common', 'photo.common', 'photo.uncommon', 'photo.uncommon',
      'photo.rare', 'photo.rare', 'photo.almostNeverSeen'],
  );
});
