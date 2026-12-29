// app/js/core/version-name.js (through tools/version_name.mjs): what counts as a build name, the order of two names
// across both numberings, the release people read, and the copies in the service worker and Multivista's page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  VERSION_NAME, buildNumber, compareReleases, compareVersions, isVersionName, packageVersion, parseVersion,
  releaseBuild, releaseOf, shownRelease, shownVersion,
} from '../../tools/version_name.mjs';
import { cacheVersion, declaredVersion } from '../../app/js/core/version-name.js';

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

// Every name in order, oldest first: the first numbering, then the second with its candidates before each final.
const ORDERED = ['v9', 'v10', 'v148', 'v149', 'v149.1', 'v149.2', 'v149.9', 'v149.10', 'v150', 'v150.1', 'v150.7',
  'v1.0.0-rc.1', 'v1.0.0-rc.2', 'v1.0.0-rc.10', 'v1.0.0', 'v1.0.1-rc.1', 'v1.0.1', 'v1.1.0', 'v1.10.0', 'v2.0.0'];

test('a build name is vN or vN.M (first numbering) or vMAJOR.MINOR.PATCH with an optional -rc.N (second)', () => {
  for (const name of ['v7', 'v149', 'v149.1', 'v149.10', 'v1.0.0', 'v1.0.0-rc.1', 'v12.34.56-rc.78']) {
    assert.equal(isVersionName(name), true, name);
  }
  for (const text of ['149', 'v', 'v149.', 'v149.1.2.3', 'v149-rc1', 'v1.0-rc.1', 'v1.0.0-rc', 'v1.0.0-beta.1',
    'v1e3', ' v149', 'v149.x', '1.0.0-rc.1', null, 149]) {
    assert.equal(isVersionName(text), false, String(text));
  }
});

test('names order as numbers within each numbering, and the second numbering follows the first', () => {
  for (const [index, name] of ORDERED.entries()) {
    for (const [otherIndex, other] of ORDERED.entries()) {
      assert.equal(Math.sign(compareVersions(name, other)), Math.sign(index - otherIndex), name + ' and ' + other);
    }
  }
  assert.deepEqual([...ORDERED].reverse().sort(compareVersions), ORDERED);
  assert.deepEqual(['v149.10', 'v149.9', 'v149', 'v148'].sort(), ['v148', 'v149', 'v149.10', 'v149.9'],
    'the order a text comparison would give is the wrong one');
});

test('a stored marker may lack its v or carry from:, and a text that names no build is older than every build', () => {
  assert.equal(compareVersions('148', 'v148'), 0);
  assert.equal(compareVersions('from:v149.1', 'v149.1'), 0);
  assert.equal(compareVersions('from:v1.0.0-rc.1', 'v1.0.0-rc.1'), 0);
  for (const nothing of [null, undefined, '', 'legacy']) {
    assert.ok(compareVersions(nothing, 'v9') < 0, String(nothing));
    assert.ok(compareVersions('v1.0.0-rc.1', nothing) > 0, String(nothing));
    assert.equal(compareVersions(nothing, null), 0);
  }
  assert.deepEqual(parseVersion('v149.1'), { semantic: false, numbers: [149, 1, 0], candidate: null });
  assert.deepEqual(parseVersion('v1.0.0-rc.1'), { semantic: true, numbers: [1, 0, 0], candidate: 1 });
  assert.deepEqual(parseVersion('v1.2.3'), { semantic: true, numbers: [1, 2, 3], candidate: null });
});

test('a release is v150 for the first numbering and MAJOR.MINOR for the second, which shares it with its patches', () => {
  assert.equal(releaseOf('v149.1'), 'v149');
  assert.equal(releaseOf('v149'), 'v149');
  assert.equal(releaseOf('v1.0.0-rc.1'), '1.0');
  assert.equal(releaseOf('v1.0.3'), '1.0');
  assert.equal(releaseOf('v1.1.0'), '1.1');
  assert.equal(releaseOf('nothing'), null);
  const releases = ['v148', 'v149', 'v150', '1.0', '1.1', '1.10', '2.0'];
  for (const [index, release] of releases.entries()) {
    for (const [otherIndex, other] of releases.entries()) {
      assert.equal(Math.sign(compareReleases(release, other)), Math.sign(index - otherIndex), release + ' and ' + other);
    }
  }
  assert.equal(releaseBuild('v150'), 'v150');
  assert.equal(releaseBuild('1.0'), 'v1.0.0');
  assert.equal(releaseOf(releaseBuild('1.0')), '1.0');
  assert.equal(shownRelease('v150'), '150');
  assert.equal(shownRelease('1.0'), '1.0');
});

test('people read a revision as its release and a candidate as «RC»', () => {
  assert.equal(shownVersion('v150.7'), 'v150');
  assert.equal(shownVersion('v150'), 'v150');
  assert.equal(shownVersion('v1.0.0-rc.1'), '1.0 RC1');
  assert.equal(shownVersion('v1.0.0'), '1.0');
  assert.equal(shownVersion('v1.0.1'), '1.0.1');
  assert.equal(shownVersion('v1.2.0-rc.3'), '1.2 RC3');
});

test('the packages take the name without its v, and the installed apps a build number in the same order', () => {
  assert.equal(packageVersion('v1.0.0-rc.1'), '1.0.0-rc.1');
  assert.equal(packageVersion('v150.7'), null);
  assert.equal(buildNumber('v1.0.0-rc.1'), 1000001);
  assert.equal(buildNumber('v1.0.0'), 1000099);
  assert.equal(buildNumber('v150.7'), null);
  const semantic = ORDERED.filter((name) => parseVersion(name).semantic && !name.includes('rc.10'));
  for (let index = 1; index < semantic.length; index++) {
    assert.ok(buildNumber(semantic[index]) > buildNumber(semantic[index - 1]), semantic[index]);
  }
  // Android and the Mac took the first numbering's release (up to 150) or 100 + N as their build number.
  assert.ok(buildNumber('v1.0.0-rc.1') > 150.7 * 1000);
  assert.ok(buildNumber('v99.99.99') < 2100000000, 'Android refuses a versionCode above 2,100,000,000');
  for (const name of ['v1.100.0', 'v1.0.100', 'v1.0.0-rc.99', 'v1.0.0-rc.0']) assert.throws(() => buildNumber(name), name);
});

test('the pattern reads a whole name out of a declaration', () => {
  const declared = new RegExp(`const VERSION = 'pajaritos-(${VERSION_NAME})'`);
  assert.equal("const VERSION = 'pajaritos-v149.1';".match(declared)[1], 'v149.1');
  assert.equal("const VERSION = 'pajaritos-v149';".match(declared)[1], 'v149');
  assert.equal("const VERSION = 'pajaritos-v1.0.0-rc.1';".match(declared)[1], 'v1.0.0-rc.1');
  assert.equal("const VERSION = 'pajaritos-v149.';".match(declared), null);
  assert.equal("const VERSION = 'pajaritos-v1.0.0-rc';".match(declared), null);
});

test("the module's own patterns read a cache's name and a worker's declaration as VERSION_NAME does", () => {
  const module = read('app/js/core/version-name.js');
  const literal = (name) => new RegExp(`const ${name} = /(.*)/;`).exec(module)[1];
  assert.equal(literal('WHOLE_NAME'), `^${VERSION_NAME}$`);
  assert.equal(literal('CACHE_NAME'), `^pajaritos-(${VERSION_NAME})$`);
  assert.equal(literal('WORKER_DECLARATION'), `'pajaritos-(${VERSION_NAME})'`);
  assert.equal(cacheVersion('pajaritos-v1.0.0-rc.1'), 'v1.0.0-rc.1');
  assert.equal(cacheVersion('pajaritos-v150.7'), 'v150.7');
  assert.equal(cacheVersion('pajaritos-files'), null);
  assert.equal(cacheVersion(undefined), null);
  assert.equal(declaredVersion("// x\nconst VERSION = 'pajaritos-v1.0.0-rc.1';"), 'v1.0.0-rc.1');
  assert.equal(declaredVersion('const VERSION = "pajaritos-v150";'), null);
});

// The service worker and Multivista's page cannot import the module, so each carries a copy of the order.
function workerCopy() {
  const worker = read('app/sw.js');
  const start = worker.indexOf('const VERSION_NAME = '), end = worker.indexOf('const isOlder = ');
  assert.ok(start > 0 && end > start, 'the order is written between VERSION_NAME and isOlder');
  const scope = vm.createContext({});
  vm.runInContext(worker.slice(start, end) + ';this.compare = compareVersions; this.pattern = VERSION_NAME;', scope);
  return scope;
}
function viewerCopy() {
  const scope = vm.createContext({});
  vm.runInContext(read('tools/multivista/viewer/js/version-name.js'), scope);
  return scope;
}

test('the service worker orders cache names as the module orders build names', () => {
  const { compare, pattern } = workerCopy();
  assert.equal(pattern, VERSION_NAME);
  for (const name of ORDERED) {
    for (const other of ORDERED) {
      assert.equal(Math.sign(compare('pajaritos-' + name, 'pajaritos-' + other)), Math.sign(compareVersions(name, other)),
        name + ' and ' + other);
    }
  }
  assert.ok(compare('pajaritos-files', 'pajaritos-v9') < 0, 'a cache that names no build is the oldest');
});

test("Multivista's page orders a phone's build as the module does, and has no order for anything else", () => {
  const { compareVersionNames } = viewerCopy();
  for (const name of ORDERED) {
    for (const other of ORDERED) {
      assert.equal(compareVersionNames(name, other), Math.sign(compareVersions(name, other)), name + ' and ' + other);
    }
  }
  for (const unknown of [undefined, null, '', 'legacy', 'none', '149', 'v1.0.0-rc']) {
    assert.equal(compareVersionNames(unknown, 'v150'), null, String(unknown));
  }
});
