// app/js/identify/photo-birds.js and mark-square.js: every bird found gets a square (the biggest first, six at most),
// a square says its name plainly or asks it, a tap means the smallest square under the finger, and a dragged square
// follows the finger and stays inside the photo.
//
//   node --test tests/unit/*.test.mjs
import './app_modules.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { MOST_BIRDS, birdAt, birdsToShow, squareName } = await import('../../app/js/identify/photo-birds.js');
const { squareFromDrag } = await import('../../app/js/identify/mark-square.js');

const box = (x, y, w, h, score = 0.8) => ({ x, y, w, h, score });

test('every bird found is shown, the biggest first, at most six', () => {
  const small = box(10, 10, 20, 20),
    big = box(100, 100, 200, 150),
    middle = box(400, 50, 60, 60);
  assert.deepEqual(birdsToShow([small, big, middle]), [big, middle, small]);
  const many = Array.from({ length: 9 }, (unused, index) => box(index * 50, 0, 10 + index, 10));
  assert.equal(birdsToShow(many).length, MOST_BIRDS);
  assert.equal(birdsToShow(many)[0].w, 18);
  assert.deepEqual(birdsToShow([]), []);
});

test('a square names its species plainly from 40 %, asks it below, and has no name without a guess', () => {
  assert.deepEqual(squareName([[7, 0.91], [3, 0.05]]), { speciesIndex: 7, isSure: true });
  assert.deepEqual(squareName([[7, 0.4]]), { speciesIndex: 7, isSure: true });
  assert.deepEqual(squareName([[7, 0.39]]), { speciesIndex: 7, isSure: false });
  assert.equal(squareName([]), null);
  assert.equal(squareName(null), null);
});

test('a tap means the smallest square under it, a near miss still counts, a tap elsewhere means none', () => {
  const birds = [box(0, 0, 400, 300), box(100, 100, 30, 30), box(800, 600, 20, 20)];
  assert.equal(birdAt(birds, 110, 110, 0), 1, 'the small bird inside the big one');
  assert.equal(birdAt(birds, 50, 250, 0), 0);
  assert.equal(birdAt(birds, 830, 625, 15), 2, 'a finger just beside a far bird');
  assert.equal(birdAt(birds, 830, 625, 5), -1);
  assert.equal(birdAt([], 10, 10, 20), -1);
});

test('a dragged square is as wide as the longer move, goes the way the finger went, and stays in the photo', () => {
  assert.deepEqual(squareFromDrag(100, 100, 160, 130, 1600, 1200), { x: 100, y: 100, w: 60, h: 60 });
  assert.deepEqual(squareFromDrag(100, 100, 40, 80, 1600, 1200), { x: 40, y: 40, w: 60, h: 60 });
  assert.deepEqual(squareFromDrag(1550, 1150, 1700, 1300, 1600, 1200), { x: 1450, y: 1050, w: 150, h: 150 });
  assert.deepEqual(squareFromDrag(10, 10, -50, 30, 1600, 1200), { x: 0, y: 10, w: 60, h: 60 });
  assert.deepEqual(squareFromDrag(0, 0, 5000, 100, 1600, 1200), { x: 0, y: 0, w: 1200, h: 1200 });
});

test('the finger inside one bird beats the touch margin of a smaller neighbour', () => {
  const birds = [box(10, 40, 145, 105), box(162, 60, 25, 30)];
  assert.equal(birdAt(birds, 148, 70, 22), 0);
  assert.equal(birdAt(birds, 156, 70, 22), 0);
  assert.equal(birdAt(birds, 161, 70, 22), 1);
  assert.equal(birdAt(birds, 165, 70, 22), 1);
  assert.equal(birdAt([box(20, 30, 0, 1)], 20, 30, 22), -1);
});
