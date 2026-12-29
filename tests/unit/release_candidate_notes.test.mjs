// Release notes on the first build of the second numbering, v1.0.0-rc.1: people read «1.0 RC1», a phone that comes
// from v150.x reads the 1.0 entry once, and the markers of the first numbering stay as an older tab left them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document, stored } = installBrowserFixture();
document.documentElement.dataset.version = 'v1.0.0-rc.1';
Object.assign(location, { hostname: 'pajaritos.test', origin: 'https://pajaritos.test', search: '' });
const { PAGE_VERSION, releaseVersion } = await import('../../app/js/core/version.js');
const { initWhatsNewVersion, initWhatsNewClose } = await import('../../app/js/screens/whats-new.js');
const { dialogStack } = await import('../../app/js/ui/dialogs.js');

const get = document.getElementById;
function make(id) {
  const classes = new Set();
  return Object.assign(get(id), {
    setAttribute() {},
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    isConnected: true, inert: false, style: { removeProperty() {} }, contains(other) { return other === this; },
    focus() { document.activeElement = this; }, closest: () => null, getClientRects: () => [{}],
  });
}
const watch = make('watch-toggle'), notes = make('whats-new-dialog'), shown = make('app-version'), list = make('whats-new-list');
make('whats-new-ok');
make('whats-new-open');
document.body = { children: [watch, notes] };
document.activeElement = watch;
const OLD_SEEN = 'pajaritos-seen-version', OLD_SHOWN = 'pajaritos-release-notes';
const SEEN = 'pajaritos-seen-build', SHOWN = 'pajaritos-notes-build';

// Opens the page with the given markers (absent when null); `keep` leaves the markers of the previous load. Returns
// the releases the dialog lists, as their titles name them («1.0», «150»).
function open({ oldSeen = null, oldShown = null, seen = null, shown: notesShown = null, keep = false } = {}) {
  if (!keep) {
    for (const [key, value] of [[OLD_SEEN, oldSeen], [OLD_SHOWN, oldShown], [SEEN, seen], [SHOWN, notesShown]]) {
      if (value === null) stored.delete(key);
      else stored.set(key, value);
    }
  }
  list.innerHTML = '';
  initWhatsNewClose();
  initWhatsNewVersion();
  const opened = dialogStack.length === 1;
  const releases = [...list.innerHTML.matchAll(/<b>[^<]*?(\d+(?:\.\d+)?)<\/b>/g)].map(match => match[1]);
  if (opened) get('whats-new-ok').onclick();
  return { opened, releases };
}
const nothing = { opened: false, releases: [] };

test('the first candidate is read as «1.0 RC1», its whole name kept for logs', () => {
  open({ seen: 'v1.0.0-rc.1', shown: 'v1.0.0-rc.1' });
  assert.equal(PAGE_VERSION, 'v1.0.0-rc.1');
  assert.equal(releaseVersion(), '1.0 RC1');
  assert.match(shown.textContent, /1\.0 RC1$/);
});

test('a phone that read the v150 notes reads the 1.0 entry once', () => {
  assert.deepEqual(open({ oldSeen: 'v150.1', oldShown: 'v150.1' }), { opened: true, releases: ['1.0'] });
  assert.equal(stored.get(SEEN), 'v1.0.0-rc.1');
  assert.equal(stored.get(SHOWN), 'v1.0.0-rc.1');
  assert.deepEqual(open({ keep: true }), nothing, 'the second load shows nothing');
});

test('the markers of the first numbering are left as they were, for a page of v150 still open in another tab', () => {
  open({ oldSeen: 'v150.1', oldShown: 'v150.1' });
  assert.equal(stored.get(OLD_SEEN), 'v150.1');
  assert.equal(stored.get(OLD_SHOWN), 'v150.1');
});

test('a phone that comes from an older release reads every entry after it', () => {
  assert.deepEqual(open({ oldSeen: 'v149.3', oldShown: 'v149.3' }), { opened: true, releases: ['1.0', '150'] });
  assert.deepEqual(open({ keep: true }), nothing);
  assert.deepEqual(open({ oldSeen: 'v149' }), { opened: true, releases: ['1.0', '150'] }, 'a phone from v149 or older');
});

test('a first installation shows no notes, on its first load or a later one', () => {
  assert.deepEqual(open(), nothing);
  assert.equal(stored.get(SEEN), 'v1.0.0-rc.1');
  assert.deepEqual(open({ keep: true }), nothing);
});

test('a marker of a later build is never rolled back and shows nothing', () => {
  for (const newer of ['v1.0.0-rc.2', 'v1.0.0', 'v1.1.0']) {
    assert.deepEqual(open({ seen: newer, shown: 'v1.0.0-rc.1' }), nothing, newer);
    assert.equal(stored.get(SEEN), newer);
    assert.deepEqual(open({ seen: 'v1.0.0-rc.1', shown: newer }), nothing, newer);
    assert.equal(stored.get(SHOWN), newer);
  }
});
