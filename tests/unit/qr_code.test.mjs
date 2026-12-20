// The QR codes of the computer's page (app/js/ui/qr-code.js): codes an independent reader read back to their text
// are written again module for module (tests/fixtures/qr_codes.json), every code has its finder patterns, timing and
// format information for level M, its version grows with its text up to version 25, and a longer text gets none.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/qr_codes.json', import.meta.url), 'utf8'));
const { qrCode } = await import('../../app/js/ui/qr-code.js');
const rowsOf = (code) => code.modules.map((row) => row.map((dark) => (dark ? '1' : '0')).join(''));

test('the codes an independent reader read are written again module for module', () => {
  for (const { text, version, rows } of fixture.codes) {
    const code = qrCode(text);
    assert.equal(code.size, version * 4 + 17, text);
    assert.deepEqual(rowsOf(code), rows, text);
  }
});

test('every code has its finders, its timing and the format information of level M', () => {
  for (const text of ['a', 'x'.repeat(150), 'Ñandú '.repeat(60)]) {
    const { size, modules } = qrCode(text);
    const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
    for (const [left, top] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      const seen = finder.map((_, row) => modules[top + row].slice(left, left + 7).map(Number).join(''));
      assert.deepEqual(seen, finder, `${text.length}: the finder at ${left},${top}`);
    }
    for (let i = 8; i < size - 8; i++) assert.equal(modules[6][i], i % 2 === 0, `${text.length}: timing at ${i}`);
    // the format information's first copy, unmasked: level M is 00 in its first two bits
    const bits = [0, 1, 2, 3, 4, 5, 7, 8].map((y) => modules[y][8]).concat([7, 5, 4, 3, 2, 1, 0].map((x) => modules[8][x]));
    const format = bits.reduce((value, dark, i) => value | ((dark ? 1 : 0) << i), 0) ^ 0x5412;
    assert.equal(format >>> 13, 0, `${text.length}: level M`);
    assert.equal(modules[size - 8][8], true, `${text.length}: the dark module`);
  }
});

test('the version grows with the text up to version 25, and a longer text gets no code', () => {
  const sizes = [1, 14, 100, 300, 997].map((length) => qrCode('x'.repeat(length)).size);
  assert.deepEqual(sizes.map((size) => (size - 17) / 4), [1, 1, 6, 13, 25]);
  assert.equal(qrCode('x'.repeat(998)), null);
});
