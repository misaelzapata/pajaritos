// tools/version_name.mjs: what counts as a build name, and the order of two names.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VERSION_NAME, compareVersions, isVersionName, releaseOf, versionParts } from '../../tools/version_name.mjs';

test('a build name is v and a number, with one optional numeric revision', () => {
  for (const name of ['v7', 'v149', 'v149.1', 'v149.10']) assert.equal(isVersionName(name), true, name);
  for (const text of ['149', 'v', 'v149.', 'v149.1.2', 'v149-rc1', 'v1e3', ' v149', 'v149.x', null, 149]) {
    assert.equal(isVersionName(text), false, String(text));
  }
});

test('both parts order as numbers, a release before its revisions', () => {
  const ordered = ['v9', 'v10', 'v148', 'v149', 'v149.1', 'v149.2', 'v149.9', 'v149.10', 'v150', 'v150.1'];
  for (const [index, name] of ordered.entries()) {
    for (const [otherIndex, other] of ordered.entries()) {
      assert.equal(Math.sign(compareVersions(name, other)), Math.sign(index - otherIndex), name + ' and ' + other);
    }
  }
  assert.deepEqual([...ordered].reverse().sort(compareVersions), ordered);
  assert.deepEqual(['v149.10', 'v149.9', 'v149', 'v148'].sort(), ['v148', 'v149', 'v149.10', 'v149.9'],
    'the order a text comparison would give is the wrong one');
});

test('a revision belongs to its release', () => {
  assert.deepEqual(versionParts('v149'), [149, 0]);
  assert.deepEqual(versionParts('v149.10'), [149, 10]);
  assert.equal(releaseOf('v149.1'), 'v149');
  assert.equal(releaseOf('v149'), 'v149');
});

test('the pattern reads a whole name out of a declaration', () => {
  const declared = new RegExp(`const VERSION = 'pajaritos-(${VERSION_NAME})'`);
  assert.equal("const VERSION = 'pajaritos-v149.1';".match(declared)[1], 'v149.1');
  assert.equal("const VERSION = 'pajaritos-v149';".match(declared)[1], 'v149');
  assert.equal("const VERSION = 'pajaritos-v149.';".match(declared), null);
});
