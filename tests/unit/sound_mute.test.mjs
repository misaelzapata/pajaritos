// Sound stays muted until a clear whole-frame look, and for the person guard plus the live-picture hold.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';

const { shouldMuteSound } = await import('../../app/js/recording/sound-mute.js');
const run = { runStartedAt: 10000, lastPersonFreeLookAt: 0, personGuardEndsAt: 0 };

test('each run starts muted even if a previous run saw nobody', () => {
  assert.equal(shouldMuteSound({ ...run, nowAt: 10000 }), true);
  assert.equal(shouldMuteSound({ ...run, lastPersonFreeLookAt: 9999, nowAt: 12000 }), true);
});

test('a completed whole-frame look with nobody permits sound', () => {
  assert.equal(shouldMuteSound({ ...run, lastPersonFreeLookAt: 10500, nowAt: 10600 }), false);
});

test('a person holds sound for 2.5 seconds plus the 1 second live-picture hold', () => {
  const sighting = { ...run, lastPersonFreeLookAt: 10500, personGuardEndsAt: 14500 };
  for (const nowAt of [12000, 14499, 14500, 15499])
    assert.equal(shouldMuteSound({ ...sighting, nowAt }), true, String(nowAt));
  assert.equal(shouldMuteSound({ ...sighting, nowAt: 15500 }), false);
});

test('a clear look cannot shorten the person hold and a repeated sighting extends it', () => {
  assert.equal(shouldMuteSound({ ...run, lastPersonFreeLookAt: 15000, personGuardEndsAt: 16500, nowAt: 16000 }), true);
  assert.equal(shouldMuteSound({ ...run, lastPersonFreeLookAt: 15000, personGuardEndsAt: 16500, nowAt: 17500 }), false);
});

test('pet sightings preserve the recording guard without muting sound or extending a person hold', async (context) => {
  const guard = await import('../../app/js/privacy/people-guard.js');
  let nowAt = 12000;
  context.mock.method(Date, 'now', () => nowAt);
  guard.noteBlockersUntil(guard.noteGuardEndsAt(true));
  assert.equal(guard.guardEndsAt, 14500);
  assert.equal(guard.blockersUntil, 14500);
  assert.equal(guard.isGuardActive(), true);
  nowAt = 14000;
  guard.noteBlockersUntil(guard.noteGuardEndsAt(false));
  assert.equal(guard.guardEndsAt, 16500);
  assert.equal(guard.blockersUntil, 16500);
  assert.equal(guard.personGuardEndsAt, 14500);
  nowAt = 15500;
  assert.equal(guard.isGuardActive(), true);
  assert.equal(shouldMuteSound({ ...run, lastPersonFreeLookAt: 10500,
    personGuardEndsAt: guard.personGuardEndsAt, nowAt }), false);
});
