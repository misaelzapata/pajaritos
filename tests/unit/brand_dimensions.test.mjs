// The style sheet reserves the native aspect of each pole before any artwork arrives.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = file => readFileSync(new URL('../../app/' + file, import.meta.url));
function aspect(file) {
  const bytes = read('img/' + file);
  if (bytes.toString('ascii', 12, 16) === 'VP8X')
    return [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)];
  assert.equal(bytes.toString('ascii', 12, 16), 'VP8L');
  const size = bytes.readUInt32LE(21);
  return [1 + (size & 16383), 1 + ((size >> 14) & 16383)];
}
test('each header variant and the empty visits panel reserve their image geometry', () => {
  const css = read('css/brand-options.css').toString();
  for (const prefix of ['pole-', 'pole-tall-']) for (let i = 1; i <= 4; i++) {
    const name = prefix + i + '.webp';
    const ratio = aspect('brand/' + name).join(' / ');
    assert.ok(css.includes('img[src$="/' + name + '"] {\n  aspect-ratio: ' + ratio + ';'));
  }
  assert.ok(read('css/visits.css').toString().includes('aspect-ratio: ' + aspect('empty-visits.webp').join(' / ')));
});
