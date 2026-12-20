// People and pet blocking, including the home viewer's temporary override.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document } = installBrowserFixture();
const env = await import('../../app/js/core/env.js');
const guard = await import('../../app/js/privacy/people-guard.js');
const realNow = Date.now;
const NOW = 100000;

beforeEach(() => {
  Date.now = () => NOW;
  location.hostname = 'pajaritos.app';
  location.search = '?diag';
  env.initPrivateHost();
  env.initMultivistaMode();
  guard.noteBlockersUntil(NOW + 2500);
  guard.setGuardOffUntil(0);
  guard.resetBlockers();
  document.getElementById('setting-skip-pets').checked = true;
});
afterEach(() => { Date.now = realNow; });

test('a person blocks recording while the pet setting is off', () => {
  document.getElementById('setting-skip-pets').checked = false;
  guard.addBlocker({ name: 'person', t: NOW });
  assert.equal(guard.isPetGuardOn(), false);
  assert.equal(guard.isBlockerAPerson(), true);
  assert.equal(guard.isGuardActive(), true);
});

test('a pet blocker is distinguished from a person and the pet setting is read on demand', () => {
  guard.addBlocker({ name: 'cat', t: NOW });
  assert.equal(guard.isPetGuardOn(), true);
  assert.equal(guard.isBlockerAPerson(), false);
  guard.addBlocker({ name: 'person', t: NOW });
  assert.equal(guard.isBlockerAPerson(), true);
});

test('the public app cannot disable protection through a stored temporary override', () => {
  guard.setGuardOffUntil(NOW + 86400000);
  assert.equal(env.IS_MULTIVISTA, false);
  assert.equal(guard.isGuardActive(), true);
});

test('a home viewer override stops applying at its deadline', () => {
  location.hostname = 'pajaritos.local';
  env.initPrivateHost();
  env.initMultivistaMode();
  guard.setGuardOffUntil(NOW + 1);
  assert.equal(guard.isGuardActive(), false);
  Date.now = () => NOW + 1;
  assert.equal(guard.isGuardActive(), true);
});

test('a blocker expires at its deadline', () => {
  guard.noteBlockersUntil(NOW);
  assert.equal(guard.isGuardActive(), false);
});

test('only recent blocker boxes remain available to the overlay', () => {
  guard.addBlocker({ name: 'person', t: NOW - 1500 });
  guard.addBlocker({ name: 'dog', t: NOW - 1499 });
  guard.addBlocker({ name: 'cat', t: NOW });
  guard.replaceBlockers();
  assert.deepEqual(guard.blockers.map(({ name }) => name), ['dog', 'cat']);
  guard.resetBlockers();
  assert.equal(guard.blockers.length, 0);
});
