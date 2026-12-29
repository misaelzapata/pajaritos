// tools/bump_version.mjs writes a version the gate passes: the number in both places and the SHA-256 of every listed
// file. It refuses a lower number and a list of files the folder does not hold, and then writes nothing.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const BUMP = fileURLToPath(new URL('../../tools/bump_version.mjs', import.meta.url));
const GATE = fileURLToPath(new URL('../../tools/check_app.mjs', import.meta.url));
const ZEROS = '0'.repeat(64);
const LISTED = ['icon.png', 'a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js', 'g.js', 'manifest.json'];

// An app whose hashes are all zeros: the gate refuses it until the tool has written them.
function freshApp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bump_version_test_'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => fs.writeFileSync(path.join(root, file), text);
  write('index.html', ['<!DOCTYPE html>', '<html lang="es" data-version="v7">',
    '<body><script>let page = 1;</script></body>', '</html>', ''].join('\n'));
  for (const file of LISTED) write(file, `// ${file}\n`);
  write('sw.js', [
    "const VERSION = 'pajaritos-v7';",
    'const CORE = [',
    ...['./', 'index.html', ...LISTED].map(file => `  ["${file}", "${ZEROS}"],`),
    '];',
    'const ARGENTINA = [',
    `  ["models/birds_ar.onnx", "${ZEROS}"],`,
    '];',
    '',
  ].join('\n'));
  return root;
}

const run = (script, ...args) => {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
};
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');

test('a new number goes into both places, every hash is written, and the gate passes', t => {
  const root = freshApp(t);
  assert.notEqual(run(GATE, root).status, 0);
  const { status, output } = run(BUMP, 'v8', root);
  assert.equal(status, 0, output);
  assert.match(output, /^bump_version: v8, the SHA-256 of 11 files written; kept for files the folder does not /m);
  assert.match(output, /does not hold: models\/birds_ar\.onnx$/m);
  assert.match(read(root, 'sw.js'), /const VERSION = 'pajaritos-v8'/);
  assert.match(read(root, 'index.html'), /<html lang="es" data-version="v8">/);
  const page = sha256(read(root, 'index.html'));
  assert.match(read(root, 'sw.js'), new RegExp(`\\["\\./", "${page}"\\][\\s\\S]*\\["index\\.html", "${page}"\\]`));
  assert.match(read(root, 'sw.js'), new RegExp(`\\["models/birds_ar\\.onnx", "${ZEROS}"\\]`));
  const gate = run(GATE, root);
  assert.equal(gate.status, 0, gate.output);
});

test('with no number, the version stays and the hashes are written again after a change', t => {
  const root = freshApp(t);
  assert.equal(run(BUMP, root).status, 0);
  fs.appendFileSync(path.join(root, 'a.js'), 'let more = 1;\n');
  assert.notEqual(run(GATE, root).status, 0);
  const { status, output } = run(BUMP, root);
  assert.equal(status, 0, output);
  assert.match(read(root, 'sw.js'), /const VERSION = 'pajaritos-v7'/);
  assert.match(read(root, 'sw.js'), new RegExp(`\\["a\\.js", "${sha256(read(root, 'a.js'))}"\\]`));
  assert.equal(run(GATE, root).status, 0);
});

test('a lower number is refused, and nothing is written', t => {
  const root = freshApp(t);
  const before = [read(root, 'sw.js'), read(root, 'index.html')];
  const { status, output } = run(BUMP, 'v6', root);
  assert.equal(status, 1);
  assert.match(output, /refused: v6 is lower than v7: versions only go up/);
  assert.deepEqual([read(root, 'sw.js'), read(root, 'index.html')], before);
});

test('a listed file that the folder does not hold is refused, and nothing is written', t => {
  const root = freshApp(t);
  fs.rmSync(path.join(root, 'c.js'));
  const before = [read(root, 'sw.js'), read(root, 'index.html')];
  const { status, output } = run(BUMP, 'v8', root);
  assert.equal(status, 1);
  assert.match(output, /refused: sw\.js lists files that are not in the folder: c\.js/);
  assert.deepEqual([read(root, 'sw.js'), read(root, 'index.html')], before);
});

test('a revision is written with or without its v, in both places, and the gate passes', t => {
  for (const argument of ['7.1', 'v7.1']) {
    const root = freshApp(t);
    const { status, output } = run(BUMP, argument, root);
    assert.equal(status, 0, output);
    assert.match(output, /^bump_version: v7\.1, the SHA-256 of 11 files written/m);
    assert.match(read(root, 'sw.js'), /const VERSION = 'pajaritos-v7\.1';/);
    assert.match(read(root, 'index.html'), /<html lang="es" data-version="v7\.1">/);
    const gate = run(GATE, root);
    assert.equal(gate.status, 0, gate.output);
    assert.match(gate.output, /v7\.1 in sw\.js and in index\.html/);
  }
});

test('revisions only go up, compared as numbers: v7.10 follows v7.9, and a revision never returns to its release', t => {
  const root = freshApp(t);
  for (const next of ['7.1', '7.9', '7.10', '8', '8.1']) assert.equal(run(BUMP, next, root).status, 0, next);
  assert.match(read(root, 'sw.js'), /const VERSION = 'pajaritos-v8\.1';/);
  const before = [read(root, 'sw.js'), read(root, 'index.html')];
  for (const [lower, sentence] of [
    ['8', /refused: v8 is lower than v8\.1: versions only go up/],
    ['v7.10', /refused: v7\.10 is lower than v8\.1: versions only go up/],
  ]) {
    const { status, output } = run(BUMP, lower, root);
    assert.equal(status, 1, output);
    assert.match(output, sentence);
  }
  assert.deepEqual([read(root, 'sw.js'), read(root, 'index.html')], before);
  const lowerRevision = freshApp(t);
  assert.equal(run(BUMP, '7.10', lowerRevision).status, 0);
  assert.match(run(BUMP, '7.9', lowerRevision).output, /refused: v7\.9 is lower than v7\.10: versions only go up/);
});

test("Multivista's offline copy takes the new version's name, and a refusal leaves it alone", t => {
  const root = freshApp(t);
  fs.mkdirSync(path.join(root, 'multivista'));
  const viewer = file => path.join(root, 'multivista', file);
  fs.writeFileSync(viewer('sw.js'), 'const OFFLINE_COPY = "multivista-v7";\n');
  assert.equal(run(BUMP, 'v6', root).status, 1);
  assert.equal(fs.readFileSync(viewer('sw.js'), 'utf8'), 'const OFFLINE_COPY = "multivista-v7";\n');
  const { status, output } = run(BUMP, '7.1', root);
  assert.equal(status, 0, output);
  assert.equal(fs.readFileSync(viewer('sw.js'), 'utf8'), 'const OFFLINE_COPY = "multivista-v7.1";\n');
});
