// An update can leave the previous page's translations in memory until the next navigation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const asModule = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');

test('Settings can link the device check before the new translation helpers are available', async () => {
  installBrowserFixture();
  const file = new URL('../../app/js/screens/device-check.js', import.meta.url);
  const earlier = new Map([
    ['../i18n/i18n.js', 'msg'],
    ['../i18n/format.js', 'formatMs'],
  ]);
  // Expose only the original bindings used by this screen. Resolve every other module normally.
  const source = readFileSync(file, 'utf8').replace(/ from "([^"]+)"/g, (_, name) => {
    const url = new URL(name, file).href;
    const binding = earlier.get(name);
    const target = binding ? asModule('export { ' + binding + ' } from "' + url + '";') : url;
    return ' from "' + target + '"';
  });
  const screen = await import(asModule(source));
  assert.equal(typeof screen.initDeviceTest, 'function');
  assert.equal(screen.deviceTestRunning, false);
});
