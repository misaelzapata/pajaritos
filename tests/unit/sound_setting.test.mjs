import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const elements = new Map();
globalThis.document = {
  documentElement: { dataset: { version: 'test' } },
  body: { children: [] },
  createElement: () => ({ getContext: () => ({}) }),
  getElementById(id) {
    if (!elements.has(id)) {
      const attributes = new Map();
      const classes = new Set();
      const listeners = new Map();
      elements.set(id, {
        id,
        checked: false,
        isConnected: true,
        classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
        style: { removeProperty() {} },
        closest: () => null,
        getContext: () => ({}),
        getClientRects: () => [{}],
        focus() { document.activeElement = this; },
        setAttribute: (name, value) => attributes.set(name, String(value)),
        getAttribute: name => attributes.get(name),
        addEventListener: (event, listener) => listeners.set(event, listener),
        trigger: event => listeners.get(event)(),
        hasClass: name => classes.has(name),
      });
    }
    return elements.get(id);
  },
};
globalThis.location = new URL('https://example.test/');
globalThis.matchMedia = () => ({ matches: false });
globalThis.innerWidth = 320;
globalThis.innerHeight = 568;

const { applySoundPreferenceForWatch, initSoundSetting, showSoundPermissionDenied } =
  await import('../../app/js/recording/sound-setting.js');
const { initStoredSettings } = await import('../../app/js/state/settings.js');
const { textIdOf } = await import('../../app/js/i18n/text-bindings.js');
const $ = id => document.getElementById(id);

function setup(context, storedSettings = {}) {
  const storage = new Map([['pajaritos-settings', JSON.stringify(storedSettings)]]);
  globalThis.localStorage = {
    getItem: key => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
  };
  elements.clear();
  const stop = context.mock.fn();
  const microphone = context.mock.fn(async () => ({ getTracks: () => [{ stop }] }));
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: microphone } },
  });
  return {
    microphone,
    stop,
    readSound: () => JSON.parse(storage.get('pajaritos-settings') || '{}').recordSound,
    start() {
      initStoredSettings();
      initSoundSetting();
      return { setting: $('setting-record-sound'), toggle: $('watch-sound-toggle') };
    },
  };
}

function assertSoundControls(setting, toggle, enabled) {
  assert.equal(setting.checked, enabled);
  assert.equal(toggle.getAttribute('aria-pressed'), String(enabled));
  assert.equal(toggle.getAttribute('aria-labelledby'), enabled ? 'watch-sound-on' : 'watch-sound-off');
}

test('the watch button and Settings share consent, permission and recordSound', async (context) => {
  const { microphone, stop, start, readSound } = setup(context);
  const { setting, toggle } = start();
  assertSoundControls(setting, toggle, false);

  toggle.trigger('click');
  assert.equal($('sound-dialog').hasClass('is-on'), true);
  assert.equal(microphone.mock.callCount(), 0);
  $('sound-cancel').onclick();
  assert.equal(document.activeElement, toggle);
  assertSoundControls(setting, toggle, false);

  toggle.trigger('click');
  await $('sound-enable').onclick();
  assertSoundControls(setting, toggle, true);
  assert.equal(readSound(), true);
  assert.deepEqual(microphone.mock.calls[0].arguments, [{ audio: true }]);
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(textIdOf('watch-sound-notice'), 'settings.soundNextStart');
  assert.equal(applySoundPreferenceForWatch(), true);
  assert.equal(textIdOf('watch-sound-notice'), '');

  setting.checked = false;
  setting.trigger('input');
  assertSoundControls(setting, toggle, false);
  assert.equal(readSound(), false);

  setting.checked = true;
  await setting.trigger('input');
  assert.equal($('sound-dialog').hasClass('is-on'), false);
  assertSoundControls(setting, toggle, true);
  assert.equal(readSound(), true);
  assert.equal(microphone.mock.callCount(), 2);

  toggle.trigger('click');
  assertSoundControls(setting, toggle, false);
  assert.equal(readSound(), false);

  elements.clear();
  const restored = start();
  await restored.toggle.trigger('click');
  assert.equal($('sound-dialog').hasClass('is-on'), false);
  assertSoundControls(restored.setting, restored.toggle, true);
});

test('both controls stay off until permission is granted and show the same denial', async (context) => {
  const { microphone, start, readSound } = setup(context);
  let deny;
  microphone.mock.mockImplementation(() => new Promise((_, reject) => { deny = reject; }));
  const { setting, toggle } = start();
  setting.checked = true;
  setting.trigger('input');
  const enabling = $('sound-enable').onclick();
  assertSoundControls(setting, toggle, false);
  assert.equal(setting.disabled, true);
  assert.equal(toggle.disabled, true);
  assert.equal(readSound(), undefined);
  deny(new DOMException('Access denied', 'NotAllowedError'));
  await enabling;

  assertSoundControls(setting, toggle, false);
  assert.equal(setting.disabled, false);
  assert.equal(toggle.disabled, false);
  assert.equal(readSound(), false);
  assert.equal(toggle.getAttribute('aria-describedby'), 'watch-sound-notice');
  assert.equal(textIdOf('watch-sound-notice'), 'settings.soundPermissionDenied');
  assert.equal(textIdOf('record-sound-notice'), 'settings.soundPermissionDenied');
});

test('an enabled preference is restored and a permission denial at watch start turns it off', (context) => {
  const { microphone, start, readSound } = setup(context, { recordSound: true });
  const { setting, toggle } = start();
  assertSoundControls(setting, toggle, true);
  assert.equal(microphone.mock.callCount(), 0);

  showSoundPermissionDenied();
  assertSoundControls(setting, toggle, false);
  assert.equal(readSound(), false);
  assert.equal(textIdOf('watch-sound-notice'), 'settings.soundPermissionDenied');
});
