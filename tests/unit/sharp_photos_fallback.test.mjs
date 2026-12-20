// Sharper photos give way to Full HD after three frozen visits in a row with the 4K picture.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { isFrozenVisit } = await import('../../app/js/recording/frozen-visit.js');
const { FROZEN_SHARP_VISITS_TO_LEAVE, countFrozenSharpVisits } = await import(
  '../../app/js/recording/sharp-photos-fallback.js'
);
const clean = { arrivalGapMs: 0, outsideArrival150Count: 0 },
  frozenAtArrival = { arrivalGapMs: 273, outsideArrival150Count: 0 },
  frozenLater = { arrivalGapMs: 0, outsideArrival150Count: 2 },
  oneShortHold = { arrivalGapMs: 120, outsideArrival150Count: 1 };

test('a frozen visit: a 150 ms gap at the arrival or two elsewhere', () => {
  assert.equal(isFrozenVisit(frozenAtArrival), true);
  assert.equal(isFrozenVisit(frozenLater), true);
  assert.equal(isFrozenVisit(oneShortHold), false);
  assert.equal(isFrozenVisit({ arrivalGapMs: null, outsideArrival150Count: 0 }), false);
});

test('three frozen 4K visits in a row reach the limit', () => {
  let count = 0;
  for (const visit of [frozenAtArrival, frozenLater, frozenAtArrival])
    count = countFrozenSharpVisits(count, { sharpPicture: true, frozen: isFrozenVisit(visit) });
  assert.equal(FROZEN_SHARP_VISITS_TO_LEAVE, 3);
  assert.equal(count, FROZEN_SHARP_VISITS_TO_LEAVE);
});

test('a clean 4K visit starts the count again', () => {
  let count = 0;
  for (const visit of [frozenLater, frozenLater, clean, frozenLater, frozenLater])
    count = countFrozenSharpVisits(count, { sharpPicture: true, frozen: isFrozenVisit(visit) });
  assert.equal(count, 2);
});

test('visits at Full HD never count', () => {
  let count = 0;
  for (let visit = 0; visit < 5; visit++) count = countFrozenSharpVisits(count, { sharpPicture: false, frozen: true });
  assert.equal(count, 0);
});
