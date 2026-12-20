// app/js/species/preroll-looks.js: a starting visit takes over the looks of the last few seconds taken where its bird
// is, and only those; a visit that ended leaves none behind.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { PREROLL_LOOKS_MS, forgetLooks, rememberLook, takePrerollLooks } = await import(
  '../../app/js/species/preroll-looks.js'
);

const SPARROW = [[23, 0.98]];
const box = (x, y) => ({ x, y, w: 260, h: 150 });

test('looks of the same place, from the last seconds, are taken once', () => {
  forgetLooks();
  rememberLook(box(959, 648), SPARROW);
  rememberLook(box(965, 593), SPARROW);
  const taken = takePrerollLooks(box(1041, 660));
  assert.equal(taken.length, 2);
  assert.deepEqual(taken[0].predictions, SPARROW);
  assert.equal(takePrerollLooks(box(1041, 660)).length, 0);
});

test('a look elsewhere in the picture is not taken', () => {
  forgetLooks();
  rememberLook(box(100, 100), SPARROW);
  assert.equal(takePrerollLooks(box(1041, 660)).length, 0);
});

test('a look older than the pre-roll is not taken', () => {
  forgetLooks();
  rememberLook(box(959, 648), SPARROW);
  assert.equal(takePrerollLooks(box(959, 648), Date.now() + PREROLL_LOOKS_MS + 1).length, 0);
});

test('a visit that ended leaves no looks for the next one', () => {
  rememberLook(box(959, 648), SPARROW);
  forgetLooks();
  assert.equal(takePrerollLooks(box(959, 648)).length, 0);
});

test('a visit that starts without a box takes nothing', () => {
  forgetLooks();
  rememberLook(box(959, 648), SPARROW);
  assert.equal(takePrerollLooks(null).length, 0);
});
