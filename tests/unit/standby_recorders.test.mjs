// How many standby recorders run side by side: one with a large picture, on iPhones too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { standbyRecorderLimit } = await import('../../app/js/recording/standby-limit.js');
const phone = { nearVisitEnd: false, largePicture: false, slowFinder: false, isIos: false };

test('two overlapping standbys at Full HD, on iPhones even with a slow finder', () => {
  assert.equal(standbyRecorderLimit(phone), 2);
  assert.equal(standbyRecorderLimit({ ...phone, isIos: true }), 2);
  assert.equal(standbyRecorderLimit({ ...phone, isIos: true, slowFinder: true }), 2);
});

test('a slow finder elsewhere keeps one', () => {
  assert.equal(standbyRecorderLimit({ ...phone, slowFinder: true }), 1);
});

test('the 4K picture keeps one on every phone, iPhones included', () => {
  assert.equal(standbyRecorderLimit({ ...phone, largePicture: true }), 1);
  assert.equal(standbyRecorderLimit({ ...phone, largePicture: true, isIos: true }), 1);
});

test('the last seconds of a visit keep one', () => {
  assert.equal(standbyRecorderLimit({ ...phone, nearVisitEnd: true, isIos: true }), 1);
});
