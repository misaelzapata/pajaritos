// app/js/detection/photo-look.js: a still photo is looked at whole first; only when that finds no bird do overlapping
// tiles cover it, every bird up to a quarter of a tile lies whole inside one tile, and a bird seen in two tiles is
// one bird with its whole box.
//
//   node --test tests/unit/*.test.mjs
import './app_modules.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { closerLookTileSide, findBirdsInPhoto, mergeBirdBoxes, photoTiles } = await import(
  '../../app/js/detection/photo-look.js'
);

const inside = (box, tile) =>
  box.x >= tile.x && box.y >= tile.y && box.x + box.w <= tile.x + tile.w && box.y + box.h <= tile.y + tile.h;

test('tiles of two thirds of the short side cover a 4:3 photo with six squares inside it', () => {
  const tiles = photoTiles(1600, 1200, 800);
  assert.equal(tiles.length, 6);
  for (const tile of tiles) {
    assert.equal(tile.w, 800);
    assert.equal(tile.h, 800);
    assert.ok(tile.x >= 0 && tile.y >= 0 && tile.x + tile.w <= 1600 && tile.y + tile.h <= 1200, JSON.stringify(tile));
  }
  assert.deepEqual([...new Set(tiles.map((tile) => tile.x))], [0, 400, 800]);
  assert.deepEqual([...new Set(tiles.map((tile) => tile.y))], [0, 400]);
});

test('smaller tiles keep a quarter of their side in common with each neighbour', () => {
  const tiles = photoTiles(1600, 1200, 640);
  assert.deepEqual([...new Set(tiles.map((tile) => tile.x))], [0, 480, 960]);
  assert.deepEqual([...new Set(tiles.map((tile) => tile.y))], [0, 280, 560]);
});

test('a portrait photo gets columns and rows the other way round', () => {
  const tiles = photoTiles(1200, 1600, 800);
  assert.deepEqual([...new Set(tiles.map((tile) => tile.x))], [0, 400]);
  assert.deepEqual([...new Set(tiles.map((tile) => tile.y))], [0, 400, 800]);
});

test('a tile larger than the photo becomes one square of its short side', () => {
  assert.deepEqual(photoTiles(900, 600, 640), [
    { x: 0, y: 0, w: 600, h: 600 },
    { x: 300, y: 0, w: 600, h: 600 },
  ]);
  assert.deepEqual(photoTiles(500, 500, 640), [{ x: 0, y: 0, w: 500, h: 500 }]);
});

test('every bird up to a quarter of the tile lies whole inside some tile, wherever it is', () => {
  const tiles = photoTiles(1600, 1200, 640),
    side = 160;
  for (let x = 0; x + side <= 1600; x += 37)
    for (let y = 0; y + side <= 1200; y += 41) {
      const bird = { x, y, w: side, h: side };
      assert.ok(tiles.some((tile) => inside(bird, tile)), JSON.stringify(bird));
    }
});

test('a bird seen in two tiles is one bird, with the box of the tile that saw it whole', () => {
  const whole = { x: 600, y: 300, w: 80, h: 60, score: 0.6 },
    cut = { x: 600, y: 300, w: 40, h: 60, score: 0.8 },
    other = { x: 100, y: 900, w: 50, h: 40, score: 0.5 };
  const birds = mergeBirdBoxes([whole, cut, other]);
  assert.equal(birds.length, 2);
  assert.deepEqual(birds[0], { x: 600, y: 300, w: 80, h: 60, score: 0.8 });
  assert.deepEqual(birds[1], other);
  assert.equal(cut.w, 40, 'the boxes given are not changed');
});

test('the whole photo comes first, and tiles are looked at only when it shows no bird', async () => {
  const regions = [];
  const sparrow = { x: 10, y: 10, w: 40, h: 30, score: 0.9 };
  const found = await findBirdsInPhoto(1600, 1200, 800, async (region) => {
    regions.push(region);
    return [sparrow];
  });
  assert.deepEqual(found, [sparrow]);
  assert.deepEqual(regions, [{ x: 0, y: 0, w: 1600, h: 1200 }]);
});

test('a distant bird found by one tile is reported in photo pixels, after one closer-look notice', async () => {
  const regions = [];
  let notices = 0;
  const distant = { x: 1000, y: 700, w: 50, h: 40, score: 0.7 };
  const found = await findBirdsInPhoto(
    1600,
    1200,
    800,
    async (region) => {
      regions.push(region);
      return region.w === 800 && inside(distant, region) ? [distant] : [];
    },
    () => notices++,
  );
  assert.equal(notices, 1);
  assert.equal(regions.length, 7);
  assert.deepEqual(found, [distant]);
});

test('a newer photo stops the closer looks at once', async () => {
  let looks = 0;
  const found = await findBirdsInPhoto(1600, 1200, 800, async () => (++looks === 3 ? null : []));
  assert.equal(found, null);
  assert.equal(looks, 3);
});

test('closer looks use six tiles on a 4:3 photo and one row of at most twelve on a panorama', () => {
  assert.equal(closerLookTileSide(1600, 1200), 800);
  assert.equal(photoTiles(1600, 1200, closerLookTileSide(1600, 1200)).length, 6);
  assert.equal(closerLookTileSide(1200, 1600), 800);
  const side = closerLookTileSide(1600, 200);
  assert.equal(side, 200);
  const tiles = photoTiles(1600, 200, side);
  assert.ok(tiles.length <= 12 && tiles.every((tile) => tile.y === 0), JSON.stringify(tiles.length));
});
