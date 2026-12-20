// Video bird looks become appearances only with repeated evidence and a clear privacy window.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { APPEARANCE_RULES, findAppearances } = await import('../../app/js/video-scan/appearances.js');
const look = (timeSeconds, birdScore = 0.6, guard = {}) => ({
  timeSeconds,
  birdScore,
  person: false,
  pet: false,
  ...guard,
});
const appearance = (startSeconds, endSeconds, lookIndices) => ({ startSeconds, endSeconds, lookIndices });

test('the appearance defaults follow the live recorder', () => {
  assert.deepEqual(APPEARANCE_RULES, {
    sureBirdScore: 0.5,
    faintBirdScore: 0.35,
    minBirdLooks: 2,
    gapSeconds: 4,
    preSeconds: 2,
    postSeconds: 4,
    maxSeconds: 600,
    guardMarginSeconds: 2.5,
    skipPets: true,
  });
});

test('a single sure look is not enough', () => {
  assert.deepEqual(findAppearances([look(10)], 30), []);
});

test('a sure look and a faint look one second later keep the surrounding stretch', () => {
  assert.deepEqual(findAppearances([look(10, 0.5), look(10.5, 0.34), look(11, 0.35)], 30), [appearance(8, 15, [0, 2])]);
});

test('two runs ten seconds apart give two appearances', () => {
  assert.deepEqual(findAppearances([look(10), look(11), look(21), look(22)], 40), [
    appearance(8, 15, [0, 1]),
    appearance(19, 26, [2, 3]),
  ]);
});

test('a 3.9 second gap joins bird looks', () => {
  assert.deepEqual(findAppearances([look(10), look(13.9)], 30), [appearance(8, 17.9, [0, 1])]);
});

test('a 4.1 second gap splits runs even when a non-bird look lies between', () => {
  assert.deepEqual(findAppearances([look(10), look(11), look(13, 0), look(15.1), look(16)], 30), [
    appearance(8, 15, [0, 1]),
    appearance(13.1, 20, [3, 4]),
  ]);
});

test('a gap of exactly four seconds still joins', () => {
  assert.deepEqual(findAppearances([look(10), look(14)], 30), [appearance(8, 18, [0, 1])]);
});

test('the stretch is clamped to zero and the video duration', () => {
  assert.deepEqual(findAppearances([look(1), look(2)], 3), [appearance(0, 3, [0, 1])]);
});

test('a person in the middle discards the appearance in progress', () => {
  assert.deepEqual(findAppearances([look(10), look(11), look(12, 0.9, { person: true }), look(13)], 30), []);
});

test('a guarded look ends a run even when the next bird is within the gap', () => {
  assert.deepEqual(findAppearances([look(0), look(0.5, 0, { person: true }), look(3.5)], 20), []);
});

test('a person two seconds after the stretch end discards the whole appearance', () => {
  assert.deepEqual(findAppearances([look(10), look(11), look(17, 0, { person: true })], 30), []);
});

test('a person three seconds after the stretch end keeps the appearance', () => {
  assert.deepEqual(findAppearances([look(10), look(11), look(18, 0, { person: true })], 30), [
    appearance(8, 15, [0, 1]),
  ]);
});

test('privacy includes the exact margin after the stretch end', () => {
  assert.deepEqual(findAppearances([look(10), look(11), look(17.5, 0, { person: true })], 30), []);
});

test('bird looks during the guard hold are ignored and pre-roll starts after the latest guard', () => {
  const looks = [
    look(8, 0, { person: true }),
    look(10, 0, { person: true }),
    look(11),
    look(12.49),
    look(13),
    look(14),
  ];
  assert.deepEqual(findAppearances(looks, 30), [appearance(12.5, 18, [4, 5])]);
});

test('a bird look exactly at the guard end can count again', () => {
  assert.deepEqual(findAppearances([look(10, 0, { person: true }), look(12.5), look(13)], 30), [
    appearance(12.5, 17, [1, 2]),
  ]);
});

test('a pet discards the appearance when skipping pets is enabled', () => {
  const looks = [look(10), look(11), look(12, 0, { pet: true })];
  assert.deepEqual(findAppearances(looks, 30, { skipPets: true }), []);
  assert.deepEqual(findAppearances(looks, 30), []);
});

test('a pet does not guard or interrupt a run when skipping pets is disabled', () => {
  const looks = [look(10), look(11, 0.6, { pet: true }), look(12)];
  assert.deepEqual(findAppearances(looks, 30, { skipPets: false }), [appearance(8, 16, [0, 1, 2])]);
});

test('a 1500 second stretch splits into 600, 600 and 300 seconds with every look kept once', () => {
  const looks = Array.from({ length: 1495 }, (_, index) => look(index + 2));
  const parts = findAppearances(looks, 1500, { maxSeconds: 600 });
  assert.deepEqual(
    parts.map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds]),
    [
      [0, 600],
      [600, 1200],
      [1200, 1500],
    ],
  );
  assert.deepEqual(
    parts.flatMap((part) => part.lookIndices),
    looks.map((_, index) => index),
  );
  assert.equal(looks[parts[1].lookIndices[0]].timeSeconds, 600);
  assert.equal(looks[parts[2].lookIndices[0]].timeSeconds, 1200);
});

test('split parts without bird looks are dropped and the final endpoint belongs to the final part', () => {
  assert.deepEqual(findAppearances([look(4), look(5)], 10, { preSeconds: 4, postSeconds: 0, maxSeconds: 2 }), [
    appearance(4, 5, [0, 1]),
  ]);
});

test('privacy is checked before splitting, so no early part survives a later guard', () => {
  const looks = Array.from({ length: 10 }, (_, index) => look(index + 2));
  looks.push(look(12, 0, { person: true }));
  assert.deepEqual(findAppearances(looks, 30, { maxSeconds: 5 }), []);
});

test('a nonpositive length limit leaves the appearance whole', () => {
  for (const maxSeconds of [0, -1]) {
    assert.deepEqual(findAppearances([look(10), look(11)], 30, { maxSeconds }), [appearance(8, 15, [0, 1])]);
  }
});

test('caller settings replace the thresholds, look count, gap and surrounding seconds', () => {
  const rules = {
    sureBirdScore: 0.8,
    faintBirdScore: 0.7,
    minBirdLooks: 3,
    gapSeconds: 6,
    preSeconds: 1,
    postSeconds: 2,
    guardMarginSeconds: 4,
  };
  const looks = [look(0, 0, { person: true }), look(3, 1), look(5, 0.8), look(10, 0.7), look(16, 0.7)];
  assert.deepEqual(findAppearances(looks, 30, rules), [appearance(4, 18, [2, 3, 4])]);
  assert.deepEqual(findAppearances(looks.slice(0, -1), 30, rules), []);
});

test('faint-only runs cannot become appearances', () => {
  assert.deepEqual(findAppearances([look(10, 0.4), look(11, 0.49)], 30), []);
});

test('empty input has no appearances', () => {
  assert.deepEqual(findAppearances([], 30), []);
});
