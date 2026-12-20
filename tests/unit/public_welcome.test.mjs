import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const { EXAMPLE_PHOTOS } = await import('../../app/js/screens/example-photos.js');
const read = (file) => readFileSync(new URL('../../app/' + file, import.meta.url));

test('public examples pair each credited photograph with the correct species tile', () => {
  const { species, outline } = JSON.parse(read('multivista/_art/species-list.json'));
  assert.deepEqual(read('img/welcome/species.png'), read('multivista/_art/species-drawings.png'));
  assert.equal(EXAMPLE_PHOTOS.length, 10);
  for (const photo of EXAMPLE_PHOTOS) {
    const row = species.find((entry) => entry[1] === photo.scientific);
    assert.ok(row, photo.scientific);
    assert.equal(photo.drawing, row[2]);
    assert.ok(photo.creator && photo.file.includes(photo.source.split('/').at(-1)));
    assert.ok(read(photo.file).length > 0);
  }
  assert.ok(read('css/welcome-art.css').toString().includes(`[data-cell="${outline}"]`));
});

test('the entry art is available offline and has no remote dependencies', () => {
  const worker = read('sw.js').toString();
  for (const name of ['welcome-art', 'camera-home', 'camera-glass']) {
    const path = 'css/' + name + '.css';
    const css = read(path).toString();
    assert.ok(worker.includes('["' + path + '"'));
    for (const [, url] of css.matchAll(/url\("([^"]+)"\)/g)) {
      assert.match(url, /^\.\.\/img\/(?:welcome|examples)\//);
      assert.ok(worker.includes('["' + url.slice(3) + '"'));
    }
  }
});
