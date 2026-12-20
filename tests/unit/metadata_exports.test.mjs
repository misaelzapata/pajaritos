// Outgoing media loses identifying metadata while preserving encoded media and container offsets.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document } = installBrowserFixture();
const { stripMetadata, videoForStorage } = await import('../../app/js/video/strip-metadata.js');
const encoder = new TextEncoder();
const join = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));
const bytesOf = async (blob) => Buffer.from(await blob.arrayBuffer());
const box = (type, payload) => {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length);
  header.write(type, 4, 'ascii');
  return join(header, payload);
};
const timestampBox = (type, version) => {
  const payload = Buffer.alloc(version ? 36 : 24, 0x37);
  payload[0] = version;
  return box(type, payload);
};
const ftyp = box('ftyp', encoder.encode('isom0000'));
const media = box('mdat', encoder.encode('synthetic encoded media bytes'));

beforeEach(() => { document.getElementById('setting-keep-metadata').checked = false; });

test('a failed metadata read blocks export and a later retry cleans the original recording', async t => {
  const tag = encoder.encode('synthetic private tag');
  const source = new Blob([ftyp, box('udta', tag), media], { type: 'video/mp4' });
  const slice = t.mock.method(source, 'slice', () => { throw new DOMException('read failed', 'NotReadableError'); });
  t.mock.method(console, 'warn', () => {});
  assert.equal(await stripMetadata(source), null);
  slice.mock.restore();
  assert.equal((await bytesOf(await stripMetadata(source))).includes(tag), false);
  assert.equal((await bytesOf(source)).includes(tag), true);
});

test('an unknown video header prevents the whole batch from reaching sharing or downloads', async t => {
  const { shareFiles } = await import('../../app/js/export/share.js');
  const { textIdOf } = await import('../../app/js/i18n/text-bindings.js');
  const notice = { hidden: true, setAttribute() {} };
  const unknown = new Blob(['unknown private container'], { type: 'video/mp4' });
  const clean = new Blob([ftyp, media], { type: 'video/mp4' });
  const urls = t.mock.method(URL, 'createObjectURL', () => { throw Error('download started'); });
  const result = await shareFiles([[clean, 'a.mp4', true], [unknown, 'b.mp4', false]], notice);
  assert.equal(result, null);
  assert.equal(urls.mock.callCount(), 0);
  assert.equal(notice.hidden, false);
  assert.equal(textIdOf(notice), 'visits.theVideoCanTBeRead');
});

for (const version of [0, 1]) {
  test(`MP4 version ${version} timestamps are cleared without changing duration or media bytes`, async () => {
    const timestamp = timestampBox('mvhd', version);
    const input = join(ftyp, box('moov', timestamp), media);
    const output = await bytesOf(await stripMetadata(new Blob([input], { type: 'video/mp4' })));
    const timestampStart = ftyp.length + 8 + 8 + 4;
    const count = version ? 16 : 8;
    assert.deepEqual(output.subarray(timestampStart, timestampStart + count), Buffer.alloc(count));
    assert.deepEqual(output.subarray(timestampStart + count), input.subarray(timestampStart + count));
    assert.equal(output.length, input.length);
    assert.equal(input[timestampStart], 0x37, 'the source recording remains unchanged');
  });
}

for (const type of ['udta', 'meta', 'uuid']) {
  test(`MP4 ${type} metadata becomes zero-filled padding of the same size`, async () => {
    const identifying = box(type, encoder.encode('synthetic identifying metadata'));
    const input = join(ftyp, box('moov', box('trak', identifying)), media);
    const result = await stripMetadata(new Blob([input], { type: 'video/mp4' }));
    const output = await bytesOf(result);
    const metadataOffset = ftyp.length + 16;
    assert.equal(output.subarray(metadataOffset + 4, metadataOffset + 8).toString(), 'free');
    assert.deepEqual(output.subarray(metadataOffset + 8, metadataOffset + identifying.length),
      Buffer.alloc(identifying.length - 8));
    assert.deepEqual(output.subarray(-media.length), media);
    assert.equal(output.length, input.length);
    assert.equal(result.type, 'video/mp4');
  });
}

test('the keep-metadata setting preserves the exact outgoing Blob', async () => {
  document.getElementById('setting-keep-metadata').checked = true;
  const input = new Blob([ftyp, box('udta', encoder.encode('synthetic metadata')), media], { type: 'video/mp4' });
  assert.equal(await stripMetadata(input), input);
  const stored = await videoForStorage([input], input.type, 0);
  assert.equal(stored.metadataStripped, false);
  assert.deepEqual(await bytesOf(stored.blob), await bytesOf(input));
});

test('a header split across recorder chunks is stripped before storage', async () => {
  const input = join(ftyp, box('moov', box('udta', encoder.encode('synthetic private tag'))), media);
  const chunks = [new Blob([input.subarray(0, 7)]), new Blob([input.subarray(7, ftyp.length + 11)]),
    new Blob([input.subarray(ftyp.length + 11)])];
  const result = await videoForStorage(chunks, 'video/mp4', 0);
  const expected = await stripMetadata(new Blob([input], { type: 'video/mp4' }));
  assert.equal(result.metadataStripped, true);
  assert.deepEqual(await bytesOf(result.blob), await bytesOf(expected));
  assert.deepEqual(await bytesOf(new Blob(chunks)), input);
});

for (const [kind, broken] of [
  ['timestamp', box('mvhd', Buffer.alloc(4))],
  ['box length', join([0, 0, 0, 3], encoder.encode('free'))],
  ['sample entry', box('stsd', join(Buffer.alloc(8), box('avc1', Buffer.alloc(8)), Buffer.alloc(80)))],
]) {
  test(`a short MP4 ${kind} cannot hide a private tag or be marked clean`, async t => {
    t.mock.method(console, 'warn', () => {});
    const source = new Blob([ftyp, box('moov', join(broken, box('udta', encoder.encode('private')))), media],
      { type: 'video/mp4' });
    const stored = await videoForStorage([source], source.type, 0);
    assert.equal(stored.metadataStripped, false);
    assert.deepEqual(await bytesOf(stored.blob), await bytesOf(source));
    assert.equal(await stripMetadata(stored.blob), null);
  });
}

test('a broken top-level box after a cleaned header leaves the stored original unverified', async () => {
  const source = new Blob([ftyp, box('moov', timestampBox('mvhd', 0)),
    Uint8Array.of(0, 0, 0, 7), 'free', box('udta', encoder.encode('private')), media], { type: 'video/mp4' });
  const stored = await videoForStorage([source], source.type, 0);
  assert.equal(stored.metadataStripped, false);
  assert.deepEqual(await bytesOf(stored.blob), await bytesOf(source));
  assert.equal(await stripMetadata(stored.blob), null);
});

function element(id, payload) {
  assert.ok(payload.length < 127);
  return join(id, [0x80 | payload.length], payload);
}

test('WebM application names, title and date disappear without changing the cluster or source', async () => {
  const appName = encoder.encode('synthetic encoder');
  const title = encoder.encode('synthetic visit title');
  const info = element([0x15, 0x49, 0xa9, 0x66], join(
    element([0x4d, 0x80], appName), element([0x57, 0x41], appName),
    element([0x7b, 0xa9], title), element([0x44, 0x61], Buffer.alloc(8, 0x33)),
  ));
  const cluster = element([0x1f, 0x43, 0xb6, 0x75], encoder.encode('synthetic cluster payload'));
  const input = join(element([0x1a, 0x45, 0xdf, 0xa3], []), element([0x18, 0x53, 0x80, 0x67], join(info, cluster)));
  const result = await stripMetadata(new Blob([input], { type: 'video/webm' }));
  const output = await bytesOf(result);
  assert.equal(output.includes(appName), false);
  assert.equal(output.includes(title), false);
  assert.equal(output.includes(Buffer.alloc(8, 0x33)), false);
  assert.deepEqual(output.subarray(-cluster.length), cluster);
  assert.equal(output.length, input.length);
  assert.equal(result.type, 'video/webm');
  assert.equal(input.includes(appName), true);
});

test('an already metadata-free image keeps its bytes and MIME type', async () => {
  const jpeg = new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
  assert.equal(await stripMetadata(jpeg), jpeg);
});

const webmStart = join(element([0x1a, 0x45, 0xdf, 0xa3], []), [0x18, 0x53, 0x80, 0x67, 0xff]);
for (const [kind, payload] of [
  ['truncated size', [0x7b, 0xa9, 0x40]],
  ['unknown-sized title', join([0x7b, 0xa9, 0xff], encoder.encode('private'))],
  ['title across the header limit', join([0x7b, 0xa9, 0x21, 0, 0], Buffer.alloc(65529), encoder.encode('private'))],
  ['title crossing the Info boundary', join([0x15, 0x49, 0xa9, 0x66, 0x83, 0x7b, 0xa9, 0x87], encoder.encode('private'))],
]) {
  test('WebM rejects a ' + kind + ' without losing the local original', async t => {
    t.mock.method(console, 'warn', () => {});
    const source = new Blob([webmStart, Buffer.from(payload)], {type: 'video/webm'});
    const stored = await videoForStorage([source], source.type, 0);
    assert.equal(stored.metadataStripped, false);
    assert.deepEqual(await bytesOf(stored.blob), await bytesOf(source));
    assert.equal(await stripMetadata(source), null);
  });
}

test('a WebM cluster can extend past the header window', async () => {
  const cluster = join([0x1f, 0x43, 0xb6, 0x75, 0x21, 0, 0], Buffer.alloc(65536, 42));
  const source = new Blob([webmStart, cluster], {type:'video/webm'});
  assert.deepEqual(await bytesOf(await stripMetadata(source)), await bytesOf(source));
});
