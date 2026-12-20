// Audio track timestamps and private boxes are stripped while AAC configuration and media bytes survive.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { stripMetadata, videoForStorage } = await import('../../app/js/video/strip-metadata.js');
globalThis.document = { getElementById: () => ({ checked: false }) };

function box(kind, ...parts) {
  const payload = Buffer.concat(parts), header = Buffer.alloc(8);
  header.writeUInt32BE(payload.length + 8);
  header.write(kind, 4);
  return Buffer.concat([header, payload]);
}
function timedBox(kind, version) {
  const payload = Buffer.alloc(kind === 'tkhd' ? 96 : 40, 37);
  payload[0] = version;
  // Zero dimensions keep an audio track's transform unchanged during video rotation.
  if (kind === 'tkhd') payload.fill(0, version ? 88 : 76);
  return box(kind, payload);
}
function track(handler, version) {
  const handlerBytes = Buffer.alloc(16);
  handlerBytes.write(handler, 8);
  const sampleEntry = box(handler === 'soun' ? 'mp4a' : 'avc1', Buffer.alloc(90, 23));
  const sampleDescription = box('stsd', Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), sampleEntry);
  return box('trak', timedBox('tkhd', version), box('udta', Buffer.from('private track data')),
    box('mdia', timedBox('mdhd', version), box('hdlr', handlerBytes),
      box('meta', Buffer.from('private media data')), box('uuid', Buffer.alloc(24, 99)),
      box('minf', box('stbl', sampleDescription))));
}
function inspect(bytes, start = 0, end = bytes.length, found = []) {
  for (let offset = start; offset + 8 <= end;) {
    const size = bytes.readUInt32BE(offset), kind = bytes.toString('ascii', offset + 4, offset + 8);
    assert.ok(size >= 8 && offset + size <= end);
    const payload = bytes.subarray(offset + 8, offset + size);
    found.push({ kind, payload });
    if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(kind)) inspect(bytes, offset + 8, offset + size, found);
    offset += size;
  }
  return found;
}

for (const version of [0, 1]) {
  test(`storage and export strip metadata from both tracks with version ${version} timestamps`, async () => {
    const original = Buffer.concat([box('ftyp', Buffer.from('isom0000')),
      box('moov', timedBox('mvhd', version), track('vide', version), track('soun', version)),
      box('mdat', Buffer.alloc(256, 71))]);
    const source = new Blob([original], { type: 'video/mp4' });
    const storage = await videoForStorage([source.slice(0, 53), source.slice(53)], 'video/mp4', 90);
    assert.equal(storage.metadataStripped, true);
    for (const result of [storage.blob, await stripMetadata(source)]) {
      assert.equal(result.size, source.size);
      const found = inspect(Buffer.from(await result.arrayBuffer()));
      assert.equal(found.filter(entry => entry.kind === 'trak').length, 2);
      for (const entry of found.filter(entry => ['mvhd', 'tkhd', 'mdhd'].includes(entry.kind)))
        assert.deepEqual(entry.payload.subarray(4, version ? 20 : 12), Buffer.alloc(version ? 16 : 8));
      assert.equal(found.some(entry => ['udta', 'meta', 'uuid'].includes(entry.kind)), false);
      for (const entry of found.filter(entry => entry.kind === 'free')) assert.ok(entry.payload.every(value => value === 0));
      const audioHandler = found.find(entry => entry.kind === 'hdlr' && entry.payload.toString('ascii', 8, 12) === 'soun');
      assert.ok(audioHandler);
      const descriptions = found.filter(entry => entry.kind === 'stsd');
      const originalDescriptions = inspect(original).filter(entry => entry.kind === 'stsd');
      assert.deepEqual(descriptions[1].payload, originalDescriptions[1].payload);
      assert.deepEqual(found.find(entry => entry.kind === 'mdat').payload, Buffer.alloc(256, 71));
    }
  });
}
