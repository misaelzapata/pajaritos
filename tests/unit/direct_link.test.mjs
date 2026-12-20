// The direct mode's join link as the app reads it (app/js/multivista/direct-link.js), against the links the engine
// writes and reads (tests/fixtures/direct_join_links.json, multivista/internal/joinlink/direct_test.go): each valid
// link gives its fields, a broken one is refused, and another link, the casa one among them, is not taken for one.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const links = JSON.parse(fs.readFileSync(new URL('../fixtures/direct_join_links.json', import.meta.url), 'utf8'));
const { readDirectLink, withoutDirectLink } = await import('../../app/js/multivista/direct-link.js');

test('each valid direct link gives the fields the engine wrote it from', () => {
  for (const { why, link, fields } of links.valid) {
    assert.ok(link.startsWith(links.app + '#'), why);
    assert.deepEqual(readDirectLink(link.slice(links.app.length)), { kind: 'direct', ...fields }, why);
  }
});

test('a broken direct link is refused, as the engine refuses it', () => {
  for (const { why, fragment } of links.broken) assert.deepEqual(readDirectLink(fragment), { kind: 'broken' }, why);
});

test('another link is not taken for a direct one', () => {
  for (const { why, fragment } of links.notDirect) assert.equal(readDirectLink(fragment), null, why);
});

test("a Wi-Fi name is kept to 64 characters, as the engine's reader keeps it", () => {
  const fragment = links.valid[1].link.slice(links.app.length) + '&w=' + '%C3%91'.repeat(70);
  assert.equal(readDirectLink(fragment).network, 'Ñ'.repeat(64));
});

test('once read, the link leaves the address and the viewer\'s own keys stay', () => {
  assert.equal(withoutDirectLink('#c=CODE&a=10.0.0.2&u=8796&f=AB12&v=20261213_101010.json&day=week'), '#v=20261213_101010.json&day=week');
  assert.equal(withoutDirectLink('#i=1&e=2&a=3&u=4&f=5&k=6&w=7&p=8'), '');
  assert.equal(withoutDirectLink('#visits'), '#visits');
});
