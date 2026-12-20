// No «pájaro» on screen, in any form: there a bird is «ave» or «pajarito» (AGENTS.md, the wording of the screen).
// Read: every Spanish message, the credits page, the manifest and the shown fields of the finder catalog. A species'
// own name is data and keeps its words («Pájaro campana»).
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { APP, finds, read, readJson, spanishMessages, stringsOf } from './screen_word.mjs';

test('the guard finds the word and lets species names be', () => {
  assert.deepEqual(finds('¿Qué pájaro es?').length, 1);
  assert.deepEqual(finds('Pájaros: 3').length, 1);
  assert.deepEqual(finds('Un Pájaro campana en el patio', ['Pájaro campana']), []);
});

test('the Spanish messages never say «pájaro»', () => {
  const found = Object.entries(spanishMessages(APP)).flatMap(([id, value]) =>
    stringsOf(value).flatMap(text => finds(text)).map(find => `${id}: ${find}`));
  assert.deepEqual(found, []);
});

test('the credits page, the manifest and the finder catalog never say «pájaro»', () => {
  const catalog = readJson(path.join(APP, 'models/buscadores.json')).lista;
  const found = [
    ...finds(read(path.join(APP, 'licencias.html'))).map(find => `licencias.html: ${find}`),
    ...stringsOf(readJson(path.join(APP, 'manifest.json'))).flatMap(text => finds(text)).map(find => `manifest.json: ${find}`),
    ...catalog.flatMap(finder => [finder.nombre, finder.detalle].flatMap(text => finds(text || '')))
      .map(find => `buscadores.json: ${find}`),
  ];
  assert.deepEqual(found, []);
});
