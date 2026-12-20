// What scanning a code does (app/js/multivista/join-code.js): a direct link opens this very page with its fragment,
// wherever the link names the app; the casa join page and a home computer's own address open as the link would; the
// computer's own link, a broken link and any other code do nothing.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const links = JSON.parse(fs.readFileSync(new URL('../fixtures/direct_join_links.json', import.meta.url), 'utf8'));
const { joinCodeAction } = await import('../../app/js/multivista/join-code.js');

test('a direct link opens this page with its fragment, whatever address it names for the app', () => {
  for (const { why, link } of links.valid) {
    const fragment = link.slice(links.app.length);
    assert.deepEqual(joinCodeAction(link), { here: fragment }, why);
    assert.deepEqual(joinCodeAction('https://pajaritos.app/_/dev/' + fragment), { here: fragment }, why);
    assert.deepEqual(joinCodeAction('http://[::1]:8000/' + fragment), { here: fragment }, why);
  }
});

test("the casa join page and a home computer's own address open as the link would", () => {
  const casa = 'https://pajaritos.casa/j#h=k3xbq2m7c4v5&i=a.b&e=1796725500&a=192.168.1.37';
  assert.deepEqual(joinCodeAction(casa), { go: casa });
  for (const own of ['https://pajaritos.local:8790/#j=a.b', 'https://192.168.1.37/#i=a.b&w=Home',
    'https://k3xbq2m7c4v5.pajaritos.casa:8790/#i=a.b']) {
    assert.deepEqual(joinCodeAction(own), { go: own }, own);
  }
});

test("the computer's own link, a broken link and any other code do nothing", () => {
  for (const text of [
    links.computer[0].link,
    links.app + links.broken[0].fragment,
    'https://pajaritos.casa/j#i=a.b',
    'http://pajaritos.casa/j#h=k3xbq2m7c4v5&i=a.b',
    'https://example.com/#i=a.b',
    'https://pajaritos.local:8790/',
    'javascript:alert(1)',
    'WIFI:S:Home;T:WPA;P:secret;;',
    'just some text',
  ]) {
    assert.equal(joinCodeAction(text), null, text);
  }
});
