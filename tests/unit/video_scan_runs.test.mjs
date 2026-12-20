// Species effort and progress follow bird gaps and privacy holds.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { createScanRuns } = await import('../../app/js/video-scan/scan-runs.js');
const { APPEARANCE_RULES } = await import('../../app/js/video-scan/appearances.js');
const bird = (timeSeconds, extra = {}) => ({ timeSeconds, birdScore: 0.8, person: false, pet: false, ...extra });

test('clear leading evidence reduces effort to every fourth bird look', () => {
  for (const [threshold, confidence] of [[undefined, 0.9], [0.8, 0.8]]) {
    const runs = createScanRuns(APPEARANCE_RULES, threshold), classified = [];
    for (let index = 1; index <= 12; index++) {
      if (runs.add(bird(index / 2.5))) {
        classified.push(index);
        runs.classified([[0, confidence]]);
      }
    }
    assert.deepEqual(classified, [1, 2, 4, 8, 12]);
  }
});

test('unclear looks are capped at forty and a gap starts a new budget', () => {
  const runs = createScanRuns(APPEARANCE_RULES);
  let count = 0;
  for (let index = 0; index < 100; index++) {
    if (runs.add(bird(index / 2.5))) { count++; runs.classified([[0, 0.5]]); }
  }
  assert.equal(count, 40);
  assert.equal(runs.add(bird(44)), true);
});

test('a changed vote leader needs its own clear looks before thinning', () => {
  const runs = createScanRuns(APPEARANCE_RULES);
  for (let index = 0; index < 2; index++) {
    assert.equal(runs.add(bird(index)), true);
    runs.classified([[0, 0.9], [1, 0.89]]);
  }
  assert.equal(runs.add(bird(2)), false);
  assert.equal(runs.add(bird(3)), true);
  runs.classified([[1, 0.99]]);
  assert.equal(runs.add(bird(4)), true);
});

test('progress waits for privacy clearance and a later guard discards a pending run', () => {
  const runs = createScanRuns(APPEARANCE_RULES);
  runs.add(bird(0)); runs.add(bird(0.4));
  runs.add(bird(5, { birdScore: 0 }));
  assert.equal(runs.count(), 0);
  runs.add(bird(6, { person: true }));
  assert.equal(runs.count(true), 0);
  assert.equal(runs.add(bird(8)), false);
  assert.equal(runs.add(bird(8.5)), true);
  runs.add(bird(8.9));
  assert.equal(runs.count(true), 1);
  runs.add(bird(15.5, { birdScore: 0 }));
  assert.equal(runs.count(), 1);
});

test('pets hold a run only when the pet setting is on', () => {
  for (const skipPets of [true, false]) {
    const runs = createScanRuns({ ...APPEARANCE_RULES, skipPets });
    runs.add(bird(0)); runs.add(bird(0.4)); runs.add(bird(0.8, { pet: true }));
    assert.equal(runs.count(true), skipPets ? 0 : 1);
  }
});
