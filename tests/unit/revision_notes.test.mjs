// Release notes on a revision of the first numbering: people read the release's number, the notes stay keyed by the
// release, and a phone that updates to the revision sees its release's entry once. Phones keep the markers of the
// first numbering under its keys; the page reads them and writes its own.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { document, stored } = installBrowserFixture();
document.documentElement.dataset.version = 'v149.1';
Object.assign(location, { hostname: 'pajaritos.test', origin: 'https://pajaritos.test', search: '' });
const { PAGE_VERSION, compareVersions, releaseVersion } = await import('../../app/js/core/version.js');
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

// Opens the page on a phone whose markers hold the build its last page had (`seen`) and the build whose notes it last
// read (`shown`, absent on every phone that comes from v149 or older). Returns the releases the dialog lists.
function open({ seen = null, shown = null, keep = false } = {}) {
  if (!keep) {
    for (const key of [SEEN, SHOWN]) stored.delete(key);
    for (const [key, value] of [[OLD_SEEN, seen], [OLD_SHOWN, shown]]) {
      if (value === null) stored.delete(key);
      else stored.set(key, value);
    }
  }
  list.innerHTML = '';
  initWhatsNewClose();
  initWhatsNewVersion();
  const opened = dialogStack.length === 1;
  const releases = [...list.innerHTML.matchAll(/<b>[^<]*?(\d+)<\/b>/g)].map(match => Number(match[1]));
  if (opened) get('whats-new-ok').onclick();
  return { opened, releases };
}
const nothing = { opened: false, releases: [] };

test('a revision is shown as its release, and its whole name stays for logs and diagnostics', () => {
  open({ seen: 'v149.1', shown: 'v149.1' });
  assert.equal(PAGE_VERSION, 'v149.1');
  assert.equal(releaseVersion(), 'v149');
  assert.match(shown.textContent, /v149$/);
  assert.doesNotMatch(shown.textContent, /149\.1/);
});

test('build names order as numbers on both parts, whatever a stored marker looks like', () => {
  const ordered = ['v147', 'v148', 'v149', 'v149.1', 'v149.9', 'v149.10', 'v150'];
  for (let index = 1; index < ordered.length; index++) {
    assert.ok(compareVersions(ordered[index], ordered[index - 1]) > 0, ordered[index] + ' is newer');
    assert.ok(compareVersions(ordered[index - 1], ordered[index]) < 0, ordered[index - 1] + ' is older');
  }
  assert.equal(compareVersions('148', 'v148'), 0);
  assert.equal(compareVersions('from:v149.1', 'v149.1'), 0);
  assert.ok(compareVersions(null, 'v1') < 0);
});

test('updating from v149 shows the 149 entry once: the lines a revision adds join it', () => {
  assert.deepEqual(open({ seen: 'v149' }), { opened: true, releases: [149] });
  assert.equal(stored.get(SEEN), 'v149.1');
  assert.equal(stored.get(SHOWN), 'v149.1');
  assert.deepEqual(open({ keep: true }), nothing, 'the second load shows nothing');
  assert.deepEqual(open({ keep: true }), nothing, 'nor does the third');
});

test('a phone that read the 149 notes on the release reads the entry once more on its revision', () => {
  assert.deepEqual(open({ seen: 'v149', shown: 'v149' }), { opened: true, releases: [149] });
  assert.equal(stored.get(SHOWN), 'v149.1');
  assert.deepEqual(open({ keep: true }), nothing);
});

test('updating from an older release shows every entry after it, the 149 entry once', () => {
  assert.deepEqual(open({ seen: 'v148' }), { opened: true, releases: [149] });
  assert.deepEqual(open({ keep: true }), nothing);
  assert.deepEqual(open({ seen: 'v147' }), { opened: true, releases: [149, 148] });
  assert.equal(stored.get(SEEN), 'v149.1');
  assert.equal(stored.get(SHOWN), 'v149.1');
  assert.deepEqual(open({ keep: true }), nothing);
});

test('a first installation shows no notes, on its first load or a later one', () => {
  assert.deepEqual(open(), nothing);
  assert.equal(stored.get(SEEN), 'v149.1');
  assert.deepEqual(open({ keep: true }), nothing);
  assert.deepEqual(open({ keep: true }), nothing);
});

test('a marker left by a newer build is never rolled back and shows nothing', () => {
  for (const newer of ['v149.2', 'v149.10', 'v150']) {
    assert.deepEqual(open({ seen: newer, shown: 'v149.1' }), nothing, newer);
    assert.equal(stored.get(OLD_SEEN), newer);
    assert.equal(stored.get(SEEN), undefined);
    assert.deepEqual(open({ seen: 'v149.1', shown: newer }), nothing, newer);
    assert.equal(stored.get(OLD_SHOWN), newer);
    assert.equal(stored.get(SHOWN), undefined);
  }
});
