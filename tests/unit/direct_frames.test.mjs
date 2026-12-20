// The direct mode's frames as the app writes and reads them (app/js/multivista/transport/frames.js), against the
// frames the engine writes and reads (tests/fixtures/direct_frames.json, multivista/internal/direct/frames).
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/direct_frames.json', import.meta.url), 'utf8'));
const { MAX_FRAME, decodeFrame, encodeFrame, encodeJSONFrame, payloadJSON } = await import(
  '../../app/js/multivista/transport/frames.js'
);
const hex = (bytes) => Buffer.from(bytes).toString('hex');

test('each frame is written and read as the engine writes and reads it', () => {
  for (const { why, kind, stream, payload, hex: message, json } of fixture.frames) {
    assert.equal(hex(encodeFrame(kind, stream, new TextEncoder().encode(payload))), message, why);
    if (json) assert.equal(hex(encodeJSONFrame(kind, stream, JSON.parse(payload))), message, why + ', from its fields');
    const frame = decodeFrame(Buffer.from(message, 'hex'));
    assert.deepEqual([frame.kind, frame.stream, new TextDecoder().decode(frame.payload)], [kind, stream, payload], why);
    if (json) assert.deepEqual(payloadJSON(frame), JSON.parse(payload), why);
  }
});

test('a message that is no frame is not read as one', () => {
  for (const message of [new Uint8Array(4), new Uint8Array([0, 0, 0, 0, 1]), new Uint8Array([7, 0, 0, 0, 1]),
    new Uint8Array(MAX_FRAME + 1).fill(4)]) {
    assert.equal(decodeFrame(message), null);
  }
  assert.equal(payloadJSON(decodeFrame(encodeFrame(3, 1, new TextEncoder().encode('{')))), null);
});
