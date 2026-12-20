// Watch must work before the settings panel and its listeners have been loaded.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import './app_modules.mjs';

const controls = new Map(), storage = new Map();
function control(id) {
  if (!controls.has(id)) controls.set(id, Object.assign(new EventTarget(), {id, style: {}, checked: false, getContext: () => ({})}));
  return controls.get(id);
}
globalThis.document = {
  documentElement: {dataset: {version: 'test'}}, getElementById: control,
  createElement: () => ({getContext: () => ({})}), addEventListener() {},
};
globalThis.location = new URL('https://example.test/');
globalThis.matchMedia = () => ({matches: false});
globalThis.innerWidth = 390;
globalThis.innerHeight = 844;
globalThis.localStorage = {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)};
const {initStoredSettings, motionThreshold} = await import('../../app/js/state/settings.js');
const restored = () => JSON.parse(storage.get('pajaritos-settings'));
function start(settings) {
  controls.clear();
  if (settings) storage.set('pajaritos-settings', JSON.stringify(settings));
  initStoredSettings();
}

test('the automatic sharp-photo fallback survives a reload without opening settings', () => {
  start({sharpPhotos: true, skipPets: true});
  const toggle = control('setting-sharp-photos');
  assert.equal(toggle.checked, true);
  toggle.checked = false;
  toggle.dispatchEvent(new Event('input'));
  assert.equal(restored().sharpPhotos, false);
  start();
  assert.equal(control('setting-sharp-photos').checked, false);
  assert.equal(control('setting-skip-pets').checked, true);
});

test('the watch marker follows the restored and edited motion sensitivity', () => {
  start({motionSensitivity: '60'});
  const left = () => control('motion-threshold').style.left;
  assert.equal(left(), 100 - motionThreshold() * 400 + '%');
  const previous = left(), sensitivity = control('setting-motion-sensitivity');
  sensitivity.value = '80';
  sensitivity.dispatchEvent(new Event('input'));
  assert.notEqual(left(), previous);
  assert.equal(left(), 100 - motionThreshold() * 400 + '%');
});

test('generic input does not opt in to recording sound', () => {
  start({recordSound: false});
  control('setting-record-sound').checked = true;
  control('setting-record-sound').dispatchEvent(new Event('input'));
  assert.equal(restored().recordSound, false);
});

test("a new phone watches with the bundled finder, including before storage is available", () => {
  start({});
  assert.equal(control("setting-finder-id").value, "basic");
  assert.deepEqual(restored(), {}, "no migration write on a new phone");
});

test("an old default is moved once, atomically, without changing sensitivity, privacy or unrelated preferences", () => {
  const other = {minScore:"44", motionSensitivity:"73", skipPets:true, untouched:{nested:"local"}};
  start({...other, finderId:"tuned"});
  const selected = control("setting-finder-id");
  assert.equal(selected.value, "basic");
  assert.deepEqual(restored(), {...other, finderId:"basic", finderChoiceVersion:1});
  selected.value = "tuned";
  selected.dispatchEvent(new Event("input"));
  assert.equal(restored().finderId,"tuned");
  assert.equal(restored().finderChoiceVersion,1);
  start();
  start();
  assert.equal(control("setting-finder-id").value, "tuned");
  assert.equal(control("setting-min-score").value, "44");
  assert.equal(control("setting-skip-pets").checked, true);
  assert.deepEqual(restored().untouched, other.untouched);
});

test("a first deliberate tuned choice and other available finders survive reload", () => {
  for (const id of ["basic","precise","lightweight","medium"]) {
    start({finderId:id});
    assert.equal(control("setting-finder-id").value, id);
    const choice = control("setting-finder-id");
    choice.value="tuned";
    choice.dispatchEvent(new Event("input"));
    start();
    assert.equal(control("setting-finder-id").value, "tuned");
  }
});

test("an unavailable migration write leaves the original object intact and other controls restored", t => {
  t.mock.method(localStorage,"setItem", () => {throw Error("storage full")});
  const saved={finderId:"tuned", minScore:"67", skipPets:true, startDelaySeconds:"7"};
  start(saved);
  assert.equal(control("setting-finder-id").value, "basic");
  assert.equal(control("setting-start-delay-seconds").value, "7");
  assert.equal(control("setting-skip-pets").checked,true);
  assert.deepEqual(restored(),saved);
});
