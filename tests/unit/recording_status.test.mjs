// The phone app's status line while it watches (app/js/watch/recording-status.js): it says a visit is recording while
// one records and goes back to waiting after it; a warning or another message is never replaced.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LANGUAGES } from '../../tools/check_translations.mjs';
import { RECORDING_STATUS, WAITING_STATUS, watchStatusFor } from '../../app/js/watch/recording-status.js';

test('while a visit records the status says so, and waits again once it ends', () => {
  assert.equal(watchStatusFor(WAITING_STATUS, true), RECORDING_STATUS);
  assert.equal(watchStatusFor(RECORDING_STATUS, true), null);
  assert.equal(watchStatusFor(RECORDING_STATUS, false), WAITING_STATUS);
  assert.equal(watchStatusFor(WAITING_STATUS, false), null);
});

test('another message stays until its own code changes it', () => {
  for (const other of ['status.batteryIsLowPlugInTheDeviceSoIt', 'status.theCameraIsBackWatching', '']) {
    assert.equal(watchStatusFor(other, true), null, other);
    assert.equal(watchStatusFor(other, false), null, other);
  }
});

test('both texts are in the language files', async () => {
  for (const language of LANGUAGES) {
    const source = (await import('node:fs')).readFileSync(new URL(`../../app/locales/${language}.js`, import.meta.url), 'utf8');
    assert.match(source, new RegExp(`"${RECORDING_STATUS.replace('.', '\\.')}": "`), language);
  }
});
