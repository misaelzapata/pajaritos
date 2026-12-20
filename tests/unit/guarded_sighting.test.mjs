// Shared camera and video privacy thresholds without browser state.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { isGuardedSighting, guardedSightingReason, GUARDED_CLASSES } =
  await import('../../app/js/privacy/guarded-sighting.js');
const box = (className, score = 0.8, h = 100) => ({ className, score, x: 10, y: 10, w: 80, h });
const guarded = (detection, birds = [], pets = true) => isGuardedSighting(detection, birds, 720, pets);

test('a person at the threshold remains guarded with pets off', () => {
  assert.equal(guarded(box('person', 0.5), [], false), true);
  assert.equal(guarded(box('person', 0.5, 720 * 0.08)), true);
});

test('a person below eight percent of the short side is too small', () => {
  const person = box('person', 0.9, 720 * 0.08 - 0.01);
  assert.equal(guarded(person), false);
  assert.equal(guardedSightingReason(person, [], 720, true), 'small-person');
});

test('each pet class obeys the setting and its threshold', () => {
  for (const [name, [, threshold]] of Object.entries(GUARDED_CLASSES)) {
    if (name === 'person') continue;
    assert.equal(guarded(box(name, threshold)), true, name);
    assert.equal(guarded(box(name, threshold), [], false), false, name);
    assert.equal(guarded(box(name, threshold - 0.001)), false, name);
  }
});

test('an overlapping bird at eighty percent of a pet score prevents the pet mistake', () => {
  const pet = box('cat', 0.75);
  assert.equal(guarded(pet, [box('bird', pet.score * 0.8)]), false);
  assert.equal(guarded(pet, [box('bird', pet.score * 0.8 - 0.001)]), true);
  assert.equal(guarded(pet, [{ ...box('bird'), x: 500 }]), true);
  assert.equal(guarded(box('person'), [box('bird')]), true);
});

test('unknown classes and a person below threshold do not guard or log a small person', () => {
  assert.equal(guarded(box('bird')), false);
  assert.equal(guarded(box('person', 0.499)), false);
  assert.equal(guardedSightingReason(box('person', 0.499, 10), [], 720, true), null);
});
