// Make the bad URLs point to existing files. A missing-file check alone cannot catch a mixed release.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { moduleImports } from '../../tools/check_app/rules/module_imports.mjs';
import { releasePaths } from '../../tools/check_app/rules/release_paths.mjs';

function releases() {
  const prior = 'export const old = true;';
  const hash = createHash('sha256').update(prior).digest('hex');
  const entries = new Map(Object.entries({
    'index.html': '<script type="module" src="v8/js/main.js"></script>',
    'sw.js': "const VERSION = 'pajaritos-v8';",
    'v8/js/main.js': 'import("./screen.js"); new Worker("v8/finder-worker.js");',
    'multivista/index.html': '<script type="module">import("../v8/multivista/js/start.js");</script>',
    'v8/multivista/js/start.js': 'import "../../js/main.js";',
    'v8/js/screen.js': 'export const label = "ready";',
    'v8/locales/en.js': 'export default {};',
    'v8/finder-worker.js': 'importScripts("../lib/runtime.js");',
    'lib/runtime.js': 'self.ready = true;',
    'v8/css/a.css': 'body { background: url("../../img/welcome.webp"); }',
    'img/welcome.webp': 'image',
    'v7/js/main.js': prior,
    'v7/checksums.json': JSON.stringify([['v7/js/main.js', hash]]),
  }));
  entries.set('licencias.html', '<script type="module">import "./v8/locales/en.js";</script>');
  const checksums = [...entries].filter(([path]) => path.startsWith('v8/'))
    .map(([path, text]) => [path, createHash('sha256').update(text).digest('hex')]);
  entries.set('v8/checksums.json', JSON.stringify(checksums));
  return {
    set: (path, bytes) => entries.set(path, bytes),
    text: path => entries.get(path),
    bytes: path => Buffer.from(entries.get(path)),
    files: () => [...entries.keys()],
    filesAtTheTop: suffix => [...entries.keys()].filter(name => !name.includes('/') && name.endsWith(suffix)),
    isFile: path => entries.has(path),
    json: path => JSON.parse(entries.get(path)),
  };
}

test('the gate finds a dynamic import into the retained tree even when the target exists', () => {
  const app = releases();
  assert.equal(moduleImports.check(app)[0].level, 'note');
  app.set('v8/js/main.js', 'import("../../v7/js/main.js");');
  assert.match(moduleImports.check(app)[0].text, /different release/);
});

test('viewer modules cannot accidentally import the retained release', () => {
  const app = releases();
  assert.equal(moduleImports.check(app)[0].level, 'note');
  app.set('v8/multivista/js/start.js', 'import "../../../v7/js/main.js";');
  assert.match(moduleImports.check(app)[0].text, /different release/);
});

test('the gate checks the page, inline imports, worker dependencies, images and the archived file set', () => {
  for (const [name, bytes] of [
    ['js/main.js', 'export const old = true;'],
    ['v7/js/main.js', 'changed after publication'],
    ['v7/js/new.js', 'new unlisted file'],
    ['v7/checksums.json', '[]'],
    ['v8/checksums.json', '[]'],
    ['multivista/index.html', '<script type="module">import("./js/start.js");</script>'],
    ['multivista/index.html', '<link rel="modulepreload" href="../v7/js/main.js"><script>import("../v8/multivista/js/start.js")</script>'],
    ['v8/multivista/js/start.js', 'changed after publication'],
    ['v6/js/main.js', 'another old release'],
    ['licencias.html', '<script type="module">import "./locales/en.js";</script>'],
    ['index.html', '<script type="module" src="v7/js/main.js"></script>'],
    ['v8/js/main.js', 'new Worker("finder-worker.js");'],
    ['v8/finder-worker.js', 'importScripts("lib/runtime.js");'],
    ['v8/css/a.css', 'body { background: url("../img/welcome.webp"); }'],
  ]) {
    const app = releases();
    assert.equal(releasePaths.check(app)[0].level, 'note');
    app.set(name, bytes);
    assert.equal(releasePaths.check(app)[0].level, 'fault', name);
  }
});

// The site's build names the release's files from Multivista's page under the app's public address, the base address of
// the page it shows at the root, so the page loads them from /multivista/ as well.
test("the viewer may name the release's files under the base address of the page shown at the root", () => {
  const viewer = '<link rel="modulepreload" href="/app/v8/js/screen.js"><script type="module">import("/app/v8/multivista/js/start.js");</script>';
  const app = releases();
  app.set('index.html', '<base href="/app/" /><script type="module" src="v8/js/main.js"></script>');
  app.set('multivista/index.html', viewer);
  assert.equal(releasePaths.check(app)[0].level, 'note');
  for (const page of [viewer.replaceAll('/app/v8/', '/other/v8/'), viewer.replace('/app/v8/js/screen.js', '/app/v7/js/main.js'),
    viewer.replace('/app/v8/js/screen.js', '/app/v8/js/missing.js')]) {
    app.set('multivista/index.html', page);
    assert.equal(releasePaths.check(app)[0].level, 'fault', page);
  }
  const unbased = releases();
  unbased.set('multivista/index.html', viewer);
  assert.equal(releasePaths.check(unbased)[0].level, 'fault');
});

// The same tree with other build names: every path, address and checksum entry follows its folder. Each of `older`
// is one more retained release with its own entry module.
function renamed(current, retained, older = []) {
  const source = releases();
  const rename = text => text.replaceAll('v8', '\u0000').replaceAll('v7', retained).replaceAll('\u0000', current);
  const entries = new Map(source.files().map(path => [rename(path), rename(source.text(path))]));
  for (const folder of older) entries.set(folder + '/js/main.js', 'export const release = "' + folder + '";');
  const sha = text => createHash('sha256').update(text).digest('hex');
  for (const folder of [current, retained, ...older]) {
    const listed = [...entries].filter(([path]) => path.startsWith(folder + '/') && !path.endsWith('checksums.json'));
    entries.set(folder + '/checksums.json', JSON.stringify(listed.map(([path, text]) => [path, sha(text)])));
  }
  return {
    ...source,
    set: (path, bytes) => entries.set(path, bytes),
    text: path => entries.get(path),
    bytes: path => Buffer.from(entries.get(path)),
    files: () => [...entries.keys()],
    filesAtTheTop: suffix => [...entries.keys()].filter(name => !name.includes('/') && name.endsWith(suffix)),
    isFile: path => entries.has(path),
    json: path => JSON.parse(entries.get(path)),
  };
}

test('a revision keeps its code in its own folder and may retain the release it revises', () => {
  for (const [current, retained] of [['v8.1', 'v8'], ['v8.10', 'v8.9'], ['v9', 'v8.1']]) {
    const app = renamed(current, retained);
    const [finding] = releasePaths.check(app);
    assert.equal(finding.level, 'note', current + ' over ' + retained + ': ' + finding.text);
    assert.match(finding.text, new RegExp('^' + current.replace('.', '\\.') + '/ code and \\d+ previous release files checked'));
    assert.equal(moduleImports.check(app)[0].level, 'note');
  }
});

test('a second revision may retain the revision it replaces and the release both revise', () => {
  const app = renamed('v8.2', 'v8.1', ['v8']);
  const [finding] = releasePaths.check(app);
  assert.equal(finding.level, 'note', finding.text);
  assert.match(finding.text, /^v8\.2\/ code and 4 previous release files checked/);
  app.set('v8/js/main.js', 'changed after publication');
  assert.match(releasePaths.check(app)[0].text, /wrong bytes in v8\/js\/main\.js/);
});

test('the gate refuses a retained folder that is not older, compared as numbers', () => {
  for (const [current, retained] of [['v8', 'v8.1'], ['v8.9', 'v8.10'], ['v8.1', 'v9']]) {
    const findings = releasePaths.check(renamed(current, retained));
    assert.match(findings[0].text, /only an older release with a checksum list may be retained/, current + ' over ' + retained);
  }
});
