// MP4 creation dates, bounded tail reads and file-date fallbacks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { parseFilmedAt, filmedAt } = await import('../../app/js/video-scan/filmed-at.js');
const DATE = Date.UTC(2026, 10, 20, 10);
const NOW = Date.UTC(2050, 0, 1);
const EPOCH = Date.UTC(1904, 0, 1);

function box(type, payload = new Uint8Array(), { extended = false, toEnd = false } = {}) {
  const header = extended ? 16 : 8;
  const bytes = new Uint8Array(header + payload.length), view = new DataView(bytes.buffer);
  view.setUint32(0, toEnd ? 0 : extended ? 1 : bytes.length);
  bytes.set([...type].map(char => char.charCodeAt(0)), 4);
  if (extended) view.setBigUint64(8, BigInt(bytes.length));
  bytes.set(payload, header);
  return bytes;
}
function movie(timestamp = DATE, version = 0, options) {
  const bytes = new Uint8Array(version === 1 ? 112 : 100), view = new DataView(bytes.buffer);
  bytes[0] = version;
  const seconds = BigInt((timestamp - EPOCH) / 1000);
  if (version === 1) view.setBigUint64(4, seconds);
  else view.setUint32(4, Number(seconds));
  return box('moov', box('mvhd', bytes), options);
}
const join = (...parts) => Uint8Array.from(parts.flatMap(part => [...part])).buffer;

test('version 0 mvhd creation time uses the 1904 epoch', () => {
  assert.equal(parseFilmedAt(join(box('ftyp'), movie()), NOW), DATE);
});

test('version 1 mvhd reads all 64 bits', () => {
  const later = Date.UTC(2042, 0, 1);
  assert.equal(parseFilmedAt(movie(later, 1).buffer, NOW), later);
});

test('zero, old and future creation dates have no filming time', () => {
  for (const timestamp of [EPOCH, Date.UTC(1999, 0, 1), Date.UTC(2000, 0, 1), NOW + 1000])
    assert.equal(parseFilmedAt(movie(timestamp).buffer, NOW), null);
});

test('top-level media boxes are skipped to find moov at the end', () => {
  const bytes = join(box('ftyp'), box('mdat', new Uint8Array(1024)), movie());
  assert.equal(parseFilmedAt(bytes, NOW), DATE);
});

test('extended and end-of-file box sizes are supported', () => {
  for (const options of [{ extended: true }, { toEnd: true }])
    assert.equal(parseFilmedAt(movie(DATE, 0, options).buffer, NOW), DATE);
});

test('truncated, malformed and unsupported boxes return no date', () => {
  const badSize = box('free');
  new DataView(badSize.buffer).setUint32(0, 4);
  for (const bytes of [new Uint8Array(5), badSize, box('moov', box('mvhd', new Uint8Array(6))), movie(DATE, 2)])
    assert.equal(parseFilmedAt(bytes.buffer, NOW), null);
});

test('file reading skips a large mdat and reads tail moov within a few MB', async () => {
  const mediaSize = 100 * 1024 * 1024;
  const header = box('mdat');
  new DataView(header.buffer).setUint32(0, mediaSize);
  const tail = movie(), reads = [];
  const file = {
    size: mediaSize + tail.length,
    slice(start, end) {
      reads.push([start, end]);
      assert.ok(end - start <= 4 * 1024 * 1024);
      if (start === 0) return new Blob([header, new Uint8Array(8)]);
      assert.equal(start, mediaSize);
      return new Blob([tail.slice(0, end - start)]);
    },
  };
  assert.equal(await filmedAt(file), DATE);
  assert.ok(reads.reduce((total, [start, end]) => total + end - start, 0) < 1024);
});

test('file lastModified minus duration is the fallback for missing creation time', async () => {
  const file = Object.assign(new Blob([movie(EPOCH)]), { lastModified: DATE });
  assert.equal(await filmedAt(file, { durationSeconds: 12.5 }), DATE - 12500);
});

test('a missing file date falls back to now', async () => {
  const before = Date.now(), result = await filmedAt(new Blob([box('ftyp')]));
  assert.ok(result >= before && result <= Date.now());
});

test('cancellation is checked before and after byte reads', async () => {
  const controller = new AbortController();
  const file = {
    size: 32,
    slice() { controller.abort(); return new Blob([box('ftyp')]); },
  };
  await assert.rejects(filmedAt(file, { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(filmedAt(file, { signal: controller.signal }), { name: 'AbortError' });
});
