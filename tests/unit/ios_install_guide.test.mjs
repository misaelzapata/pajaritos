// The iOS banner and the guide describe Share for both browsers. Only a Mac uses Add to Dock.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document } = installBrowserFixture();
const get = id => document.getElementById(id);
const { initDevicePlatform } = await import('../../app/js/core/device.js');
const { setLanguage, t } = await import('../../app/js/i18n/i18n.js');
const { initInstallGuide } = await import('../../app/js/screens/install-guide.js');
const { initInstallHint, initMacSafariPlatform } = await import('../../app/js/shell/install-hint.js');
const html = readFileSync(new URL('../../app/index.html', import.meta.url), 'utf8');

function guide(userAgent, touches, lang) {
  Object.assign(navigator, { userAgent, maxTouchPoints: touches });
  initDevicePlatform();
  initMacSafariPlatform();
  setLanguage(lang);
  const devices = ['apple', 'android', 'mac', 'computer'];
  const steps = get('install-steps').children = devices.map(device => ({ dataset: { device } }));
  get('install-hint').classList = { add() {} };
  get('install-text').innerHTML = '';
  initInstallGuide();
  initInstallHint();
  const shown = steps.filter(step => !step.hidden).map(step => step.dataset.device);
  assert.deepEqual(shown, [get('install-platform').value]);
  return { device:shown[0], hint:get('install-text').innerHTML };
}

for (const lang of ['es', 'en', 'ja']) {
  for (const browser of ['iPhone CriOS/148.0 Mobile Safari/604.1', 'iPhone Version/18.0 Mobile Safari/604.1',
    'Macintosh CriOS/148.0 Safari/605.1.15']) {
    test('iOS installation stays in the current browser · ' + lang + ' · ' + browser, () => {
      const { device, hint } = guide(browser, 5, lang);
      assert.equal(device, 'apple');
      const command = hint.match(/<b>([^<]+?)\s*›/u)?.[1];
      assert.ok(command, 'the banner starts with a localized share action');
      assert.doesNotMatch(hint, /Safari|Chrome|Dock/);
      const help = t('install.appleShare');
      for (const part of [command, 'Chrome', 'Safari']) assert.ok(help.includes(part), part);
      assert.match(html, /<option value="apple">iPhone \/ iPad<\/option>/);
    });
  }
}
test('Mac Safari keeps its Dock instructions and Chrome on Android relies on the install prompt', () => {
  const safari = guide('Macintosh Version/18.0 Safari/605.1.15', 0, 'es');
  assert.equal(safari.device, 'mac');
  assert.match(safari.hint, /Dock/);
  assert.deepEqual(guide('Android Chrome/151.0', 5, 'es'), { device:'android', hint:'' });
});
