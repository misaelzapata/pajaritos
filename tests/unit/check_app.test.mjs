// The gate (tools/check_app.mjs) finds every fault it is there for: each one is planted in a small app that
// passes, and the gate must fail at the rule that owns it. "Passed" is worth something only from a gate known
// to fail.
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

const GATE = fileURLToPath(new URL('../../tools/check_app.mjs', import.meta.url));
const BUMP = fileURLToPath(new URL('../../tools/bump_version.mjs', import.meta.url));
const MEBIBYTE = 2 ** 20;

const FINDER_PARTS = {
  'models/buscador/small.onnx.parte-a': 'first half,',
  'models/buscador/small.onnx.parte-b': 'second half',
};
const FINDERS = {
  lista: [{
    id: 'small',
    partes: Object.keys(FINDER_PARTS),
    bytes: Object.values(FINDER_PARTS).join('').length,
    sha256: crypto.createHash('sha256').update(Object.values(FINDER_PARTS).join('')).digest('hex'),
  }],
};

// The smallest app the gate passes: a page with two inline scripts, a service worker that saves ten files with
// their SHA-256, a worker, the optional species model and one bird finder in two parts.
const FILES = {
  'index.html': [
    '<!DOCTYPE html>',
    '<html lang="es" data-version="v7">',
    '<head>',
    '<script id="initialTheme">',
    "document.documentElement.dataset.theme = 'light';",
    '</script>',
    '</head>',
    '<body>',
    '<script>',
    'const PAGE_VERSION = document.documentElement.dataset.version;',
    "navigator.serviceWorker.register('sw.js');",
    '</script>',
    '</body>',
    '</html>',
    '',
  ].join('\n'),
  'finder-worker.js': "self.onmessage = event => self.postMessage(event.data);\n",
  'icon-192.png': 'picture',
  'img/bird.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'lib/library.js': 'var library = {};\n',
  'manifest.json': '{}',
  'models/aves.json': '{}',
  'models/aves.tflite': 'model',
  'models/birds_ar.json': JSON.stringify({ file: 'birds_ar_v1.onnx', name: 'fixture', model_version: 1, input: { size: 256 }, labels: ['Hornero', 'Benteveo'] }),
  'models/birds_ar_v1.onnx': 'model',
  'models/birds_ar.LICENSE.txt': 'the licence',
  'models/birds_ar.versions.json': JSON.stringify({ current: 1, versions: [{
    version: 1, name: 'fixture', file: 'birds_ar_v1.onnx', bytes: 5, input_px: 256, replaces: null,
    sha256: crypto.createHash('sha256').update('model').digest('hex'),
  }] }),
  'models/buscadores.json': JSON.stringify(FINDERS),
  ...FINDER_PARTS,
};
const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
const pair = file => `  ["${file}", "${sha256(FILES[file === './' ? 'index.html' : file])}"],`;
const CORE = ['./', 'index.html', 'icon-192.png', 'img/bird.svg', 'lib/library.js', 'finder-worker.js',
  'models/buscadores.json', 'models/aves.json', 'models/aves.tflite', 'manifest.json'];
const APP = {
  ...FILES,
  'sw.js': [
    "const VERSION = 'pajaritos-v7';",
    'const CORE = [',
    ...CORE.map(pair),
    '];',
    'const ARGENTINA = [',
    pair('models/birds_ar.json'),
    pair('models/birds_ar.versions.json'),
    pair('models/birds_ar_v1.onnx'),
    pair('models/birds_ar.LICENSE.txt'),
    '];',
    "self.addEventListener('install', event => event.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE))));",
    '',
  ].join('\n'),
};

function write(root, file, content) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

// A copy of APP in a folder of its own, removed when the test ends.
function freshApp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check_app_test_'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(APP)) write(root, file, content);
  return root;
}

// Replaces a text that the file holds exactly once: a planted fault that misses its place plants nothing.
function edit(root, file, from, to) {
  const target = path.join(root, file);
  const text = fs.readFileSync(target, 'utf8');
  assert.equal(text.split(from).length - 1, 1, `"${from}" is in ${file} once`);
  fs.writeFileSync(target, text.replace(from, () => to));
}

// Moves the page's main script into js/app.js, which the page then loads: as a classic script, or as a module
// when `type` is 'module'. Its offline entry and hashes follow the moved code.
function scriptInFile(root, type = '') {
  const code = "const PAGE_VERSION = document.documentElement.dataset.version;\nnavigator.serviceWorker.register('sw.js');\n";
  const typeAttribute = type ? ` type="${type}"` : '';
  edit(root, 'index.html', `<script>\n${code}</script>`, `<script${typeAttribute} src="js/app.js"></script>`);
  write(root, 'js/app.js', code);
  edit(root, 'sw.js', 'const CORE = [', 'const CORE = [\n  ["js/app.js", "' + sha256(code) + '"],');
  bumped(root);
}

// Writes the hashes again, as a person does after a change: the fault planted is then the only one.
function bumped(root) {
  const run = spawnSync(process.execPath, [BUMP, root], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
}

function gate(root, environment = {}) {
  const run = spawnSync(process.execPath, [GATE, root], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '', ...environment },
  });
  return { status: run.status, output: run.stdout + run.stderr };
}

// Each fault: the rule that must fail, what its line must say, and how the fault gets into the app.
const FAULTS = [
  {
    name: 'a file over 25 MiB',
    rule: 'files',
    says: /models\/aves\.tflite is 26214401 bytes/,
    plant: root => fs.truncateSync(path.join(root, 'models/aves.tflite'), 25 * MEBIBYTE + 1),
  },
  {
    name: 'more than 20,000 files',
    rule: 'files',
    says: /20\d\d\d files: the host accepts 20000/,
    plant: root => {
      fs.mkdirSync(path.join(root, 'img/many'));
      for (let i = 0; i < 20000; i += 1) fs.writeFileSync(path.join(root, 'img/many', `${i}.svg`), '');
    },
  },
  {
    name: 'no page',
    rule: 'scripts',
    says: /index\.html is not in the folder/,
    plant: root => fs.rmSync(path.join(root, 'index.html')),
  },
  {
    name: 'no service worker',
    rule: 'scripts',
    says: /sw\.js is not in the folder/,
    plant: root => fs.rmSync(path.join(root, 'sw.js')),
  },
  {
    name: "a syntax error in the page's script",
    rule: 'scripts',
    says: /index\.html:11: does not parse: Unexpected token/,
    plant: root => edit(root, 'index.html', "register('sw.js');", "register('sw.js';"),
  },
  {
    name: "a syntax error in the page's first inline script",
    rule: 'scripts',
    says: /index\.html:5: does not parse/,
    plant: root => edit(root, 'index.html', "= 'light';", "= 'light;"),
  },
  {
    name: 'a syntax error in a worker',
    rule: 'scripts',
    says: /finder-worker\.js:1: does not parse/,
    plant: root => edit(root, 'finder-worker.js', 'event.data);', 'event.data;'),
  },
  {
    name: 'a syntax error in the service worker',
    rule: 'scripts',
    says: /sw\.js:2: does not parse/,
    plant: root => edit(root, 'sw.js', 'const CORE = [', 'const CORE = [ ='),
  },
  {
    name: 'syntax newer than the oldest phones read (a class static block, ES2022)',
    rule: 'scripts',
    says: /finder-worker\.js:2: does not parse/,
    plant: root => fs.appendFileSync(path.join(root, 'finder-worker.js'), 'class Finder { static { self.x = 1; } }\n'),
  },
  {
    name: 'a return outside a function, which a classic script refuses',
    rule: 'scripts',
    says: /finder-worker\.js:2: does not parse: 'return' outside of function/,
    plant: root => fs.appendFileSync(path.join(root, 'finder-worker.js'), 'return;\n'),
  },
  {
    name: 'a page with no script',
    rule: 'scripts',
    says: /index\.html: no script found/,
    plant: root => write(root, 'index.html', '<!DOCTYPE html>\n<html><body></body></html>\n'),
  },
  {
    name: 'an inline script with no code',
    rule: 'scripts',
    says: /index\.html:9: a script with no code/,
    plant: root => {
      edit(root, 'index.html', 'const PAGE_VERSION = document.documentElement.dataset.version;\n', '');
      edit(root, 'index.html', "navigator.serviceWorker.register('sw.js');\n", '');
    },
  },
  {
    name: 'an empty worker file',
    rule: 'scripts',
    says: /finder-worker\.js:1: a script with no code/,
    plant: root => write(root, 'finder-worker.js', ''),
  },
  {
    name: 'a syntax error in a script file the page loads',
    rule: 'scripts',
    says: /js\/app\.js:2: does not parse: Unexpected token/,
    plant: root => {
      scriptInFile(root);
      edit(root, 'js/app.js', "register('sw.js');", "register('sw.js';");
    },
  },
  {
    name: 'a script file the page loads that is not in the folder',
    rule: 'scripts',
    says: /index\.html:9: loads js\/app\.js, which is not in the folder/,
    plant: root => {
      scriptInFile(root);
      fs.rmSync(path.join(root, 'js/app.js'));
    },
  },
  {
    name: 'module syntax in a file the page loads as a classic script',
    rule: 'scripts',
    says: /js\/app\.js:3: does not parse: 'import' and 'export' may appear only with 'sourceType: module'/,
    plant: root => {
      scriptInFile(root);
      fs.appendFileSync(path.join(root, 'js/app.js'), 'export const loaded = true;\n');
    },
  },
  {
    name: 'the service worker one version ahead of the page',
    rule: 'versions',
    says: /sw\.js says v8 and index\.html says v7: bump both together/,
    plant: root => edit(root, 'sw.js', "'pajaritos-v7'", "'pajaritos-v8'"),
  },
  {
    name: "the service worker's version in double quotes, which pages on phones do not read",
    rule: 'versions',
    says: /sw\.js has no "const VERSION = 'pajaritos-vN'"/,
    plant: root => edit(root, 'sw.js', "'pajaritos-v7'", '"pajaritos-v7"'),
  },
  {
    name: 'a page that names no version',
    rule: 'versions',
    says: /index\.html has no "<html data-version="vN">"/,
    plant: root => edit(root, 'index.html', ' data-version="v7"', ''),
  },
  {
    name: 'a page that names its version only in its script, as pages before the update rule did',
    rule: 'versions',
    says: /index\.html has no "<html data-version="vN">"/,
    plant: root => {
      edit(root, 'index.html', ' data-version="v7"', '');
      edit(root, 'index.html', 'document.documentElement.dataset.version', "'v7'");
    },
  },
  {
    name: 'the page one version ahead of the service worker',
    rule: 'versions',
    says: /sw\.js says v7 and index\.html says v8: bump both together/,
    plant: root => edit(root, 'index.html', 'data-version="v7"', 'data-version="v8"'),
  },
  {
    name: 'no CORE list',
    rule: 'offline',
    says: /sw\.js has no CORE list of \[path, SHA-256\] pairs/,
    plant: root => {
      edit(root, 'sw.js', 'const CORE = [', 'const FILES = [');
      edit(root, 'sw.js', 'c.addAll(CORE)', 'c.addAll(FILES)');
    },
  },
  {
    name: 'no ARGENTINA list',
    rule: 'offline',
    says: /sw\.js has no ARGENTINA list of \[path, SHA-256\] pairs/,
    plant: root => edit(root, 'sw.js', 'const ARGENTINA = [', 'const OPTIONAL = ['),
  },
  {
    name: 'a CORE list that holds something other than a quoted path',
    rule: 'offline',
    says: /sw\.js has no CORE list of \[path, SHA-256\] pairs/,
    plant: root => edit(root, 'sw.js', '["manifest.json", ', '["manifest" + ".json", '),
  },
  {
    name: 'a CORE list of paths with no hashes, as service workers before the update rule had',
    rule: 'offline',
    says: /sw\.js has no CORE list of \[path, SHA-256\] pairs/,
    plant: root => edit(root, 'sw.js', pair('manifest.json'), '  "manifest.json",'),
  },
  {
    name: 'a CORE list of nine files',
    rule: 'offline',
    says: /sw\.js: CORE lists 9 files, fewer than 10/,
    plant: root => edit(root, 'sw.js', `${pair('manifest.json')}\n`, ''),
  },
  {
    name: 'a saved file changed after its hash was written',
    rule: 'offline',
    says: /sw\.js lists other bytes than the folder holds for lib\/library\.js: run node tools\/bump_version\.mjs/,
    plant: root => fs.appendFileSync(path.join(root, 'lib/library.js'), 'library.more = 1;\n'),
  },
  {
    name: 'the page changed after its hash was written: saved as ./ and as index.html',
    rule: 'offline',
    says: /sw\.js lists other bytes than the folder holds for \.\/, index\.html:/,
    plant: root => edit(root, 'index.html', '<body>', '<body class="other">'),
  },
  {
    name: 'a file that no list names',
    rule: 'offline',
    says: /files that no version saves and that are not on the list of files not saved on purpose: img\/extra\.svg/,
    plant: root => write(root, 'img/extra.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'),
  },
  {
    name: 'a saved file that is not there',
    rule: 'offline',
    says: /sw\.js saves files that are not in the folder: img\/bird\.svg/,
    plant: root => fs.rmSync(path.join(root, 'img/bird.svg')),
  },
  {
    name: 'model weights that differ from the registry even after a new offline hash',
    rule: 'models',
    says: /must agree on the active model/,
    plant: root => { write(root, 'models/birds_ar_v1.onnx', 'other'); bumped(root); },
  },
  {
    name: 'a model name that differs from the registry',
    rule: 'models',
    says: /must agree on the active model/,
    plant: root => { edit(root, 'models/birds_ar.json', 'fixture', 'different'); bumped(root); },
  },
  {
    name: 'the Argentine model described and not there',
    rule: 'offline',
    says: /sw\.js saves files that are not in the folder: models\/birds_ar_v1\.onnx/,
    plant: root => fs.rmSync(path.join(root, 'models/birds_ar_v1.onnx')),
  },
  {
    name: 'an Argentine model the service worker does not save',
    rule: 'offline',
    says: /files that no version saves and that are not on the list of files not saved on purpose: models\/other\.onnx/,
    plant: root => {
      write(root, 'models/other.onnx', 'model');
      write(root, 'models/birds_ar.json', JSON.stringify({ file: 'other.onnx', labels: [] }));
      bumped(root);
    },
  },
  {
    name: 'a new Argentine model under the file name of an earlier one',
    rule: 'models',
    says: /models\/birds_ar\.json names models\/birds_ar_v1\.onnx for model_version 2: name it models\/birds_ar_v2\.onnx/,
    plant: root => {
      write(root, 'models/birds_ar.json', JSON.stringify({ file: 'birds_ar_v1.onnx', model_version: 2, labels: [] }));
      bumped(root);
    },
  },
  {
    name: 'a description of the Argentine model that is not JSON',
    rule: 'models',
    says: /models\/birds_ar\.json is not JSON/,
    plant: root => {
      write(root, 'models/birds_ar.json', '{"file": ');
      bumped(root);
    },
  },
  {
    name: 'a bird finder with a part missing',
    rule: 'models',
    says: /bird finder small: missing models\/buscador\/small\.onnx\.parte-b/,
    plant: root => fs.rmSync(path.join(root, 'models/buscador/small.onnx.parte-b')),
  },
  {
    name: 'a bird finder of another size',
    rule: 'models',
    says: /bird finder small: its parts are 23 bytes, models\/buscadores\.json says 22/,
    plant: root => fs.appendFileSync(path.join(root, 'models/buscador/small.onnx.parte-b'), '.'),
  },
  {
    name: 'a bird finder of the declared size with other bytes',
    rule: 'models',
    says: /bird finder small: its SHA-256 is not the one in models\/buscadores\.json/,
    plant: root => edit(root, 'models/buscador/small.onnx.parte-a', 'first', 'FIRST'),
  },
];

test('the small app passes, and the gate says what it read', t => {
  const { status, output } = gate(freshApp(t));
  assert.equal(status, 0, output);
  assert.match(output, new RegExp(`^ok +files +${Object.keys(APP).length} files, none over 25 MiB$`, 'm'));
  assert.match(output, /^ok +scripts +2 inline scripts of 1 pages and 2 files parse$/m);
  assert.match(output, /^ok +versions +v7 in sw\.js and in index\.html$/m);
  assert.match(output, /^ok +offline +14 files saved for offline use, each with the bytes listed for it; every other/m);
  assert.match(output, /^ok +models +Argentine model: 0\.0 MiB$/m);
  assert.match(output, /^ok +models +1 bird finders, sizes and SHA-256 as declared$/m);
  assert.match(output, /^check_app: passed$/m);
});

for (const { name, rule, says, plant } of FAULTS) {
  test(`fails on ${name}`, t => {
    const root = freshApp(t);
    plant(root);
    const { status, output } = gate(root);
    assert.equal(status, 1, output);
    const line = output.split('\n').find(candidate => candidate.startsWith('FAIL'));
    assert.match(line, new RegExp(`^FAIL +${rule} `), output);
    assert.match(line, says, output);
    assert.match(output, new RegExp(`^check_app: FAILED at "${rule}"`, 'm'));
  });
}

for (const type of ['', 'module']) {
  test(`the page's script in a file it loads ${type ? 'as a module' : 'as a classic script'} passes`, t => {
    const root = freshApp(t);
    scriptInFile(root, type);
    if (type) {
      fs.appendFileSync(path.join(root, 'js/app.js'), 'export const loaded = true;\n');
      bumped(root);
    }
    const { status, output } = gate(root);
    assert.equal(status, 0, output);
    assert.match(output, /^ok +scripts +1 inline scripts of 1 pages and 3 files parse$/m);
    assert.match(output, /^ok +versions +v7 in sw\.js and in index\.html$/m);
  });
}

test('a script the page loads from another host is not a file of the folder', t => {
  const root = freshApp(t);
  edit(root, 'index.html', '<body>', '<body>\n<script src="https://example.org/library.js"></script>');
  bumped(root);
  assert.equal(gate(root).status, 0);
});

test('refreshing offline hashes cannot mask mismatched regional names, weights, observations or licences', t => {
  const root = freshApp(t);
  const prefix = 'models/bird-species-us';
  const metadata = {
    name: 'birds_us_v4', model_version: 4, file: 'bird-species-us-v4.onnx', input: { size: 256 },
    labels: [['a', 'b', 'c']], obs: [15], taxon_ids: [100], prior: 0.5,
  };
  const entry = {
    name: metadata.name, version: 4, file: metadata.file, input_px: 256, bytes: 5,
    sha256: sha256('model'), metadata_sha256: sha256(JSON.stringify(metadata)),
  };
  const files = {
    '.json': JSON.stringify(metadata),
    '.versions.json': JSON.stringify({ current: 4, versions: [entry] }),
    '.LICENSE.txt': 'CC BY-NC 4.0',
    '-v4.onnx': 'model',
  };
  const lines = [];
  for (const [suffix, contents] of Object.entries(files)) {
    write(root, prefix + suffix, contents);
    lines.push('  ["' + prefix + suffix + '", "' + sha256(contents) + '"],');
  }
  fs.appendFileSync(path.join(root, 'sw.js'), 'const REGIONAL = [\n' + lines.join('\n') + '\n];\n');
  const good = gate(root);
  assert.equal(good.status, 0, good.output);
  assert.match(good.output, /1 regional package with matching/);
  for (const [suffix, contents] of [
    ['.json', JSON.stringify({ ...metadata, name: 'birds_jp_v4' })],
    ['.LICENSE.txt', 'unrelated notice'],
    ['-v4.onnx', 'other'],
  ]) {
    write(root, prefix + suffix, contents);
    bumped(root);
    const result = gate(root);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /FAIL +models +.*active regional package/);
    write(root, prefix + suffix, files[suffix]);
  }
  const missingCounts = JSON.stringify({ ...metadata, obs: [] });
  write(root, prefix + '.json', missingCounts);
  write(root, prefix + '.versions.json', JSON.stringify({
    current: 4, versions: [{ ...entry, metadata_sha256: sha256(missingCounts) }],
  }));
  bumped(root);
  assert.match(gate(root).output, /FAIL +models +.*active regional package/);
});

test('a folder without the optional Argentine model passes with a warning', t => {
  const root = freshApp(t);
  fs.rmSync(path.join(root, 'models/birds_ar.json'));
  const { status, output } = gate(root);
  assert.equal(status, 0, output);
  assert.match(output, /^warning +models +models\/birds_ar\.json is not in the folder/m);
});

test('a folder that offers no bird finder passes', t => {
  const root = freshApp(t);
  fs.rmSync(path.join(root, 'models/buscadores.json'));
  edit(root, 'sw.js', '["models/buscadores.json", ', '["models/tamanos.json", ');
  write(root, 'models/tamanos.json', '{}');
  bumped(root);
  assert.equal(gate(root).status, 0);
});

test('the rules after the first one that fails do not run', t => {
  const root = freshApp(t);
  edit(root, 'sw.js', "'pajaritos-v7'", "'pajaritos-v8'");
  fs.rmSync(path.join(root, 'img/bird.svg'));
  const { output } = gate(root);
  assert.match(output, /^check_app: FAILED at "versions"; not run: offline, models$/m);
  assert.doesNotMatch(output, /img\/bird\.svg/);
});

test('a script element that holds data is not read as code', t => {
  const root = freshApp(t);
  edit(root, 'index.html', '<body>', '<body>\n<script type="application/json">{"not": "a script"}</script>');
  bumped(root);
  assert.equal(gate(root).status, 0);
});

test('a script inside an HTML comment is not read', t => {
  const root = freshApp(t);
  edit(root, 'index.html', '<body>', '<body>\n<!-- <script>this is not (code</script> -->');
  bumped(root);
  assert.equal(gate(root).status, 0);
});

test('under GitHub Actions a fault and a warning are annotations of the job', t => {
  const root = freshApp(t);
  fs.rmSync(path.join(root, 'models/birds_ar.json'));
  fs.rmSync(path.join(root, 'models/buscador/small.onnx.parte-a'));
  const { status, output } = gate(root, { GITHUB_ACTIONS: 'true' });
  assert.equal(status, 1, output);
  assert.match(output, /^::warning::models: models\/birds_ar\.json is not in the folder/m);
  assert.match(output, /^::error::models: bird finder small: missing models\/buscador\/small\.onnx\.parte-a$/m);
});

test('a model file that is not in the folder comes with the command that puts the models there', t => {
  const root = freshApp(t);
  fs.rmSync(path.join(root, 'models/buscador/small.onnx.parte-b'));
  const { status, output } = gate(root);
  assert.equal(status, 1, output);
  assert.match(output, /^warning +models +the model files are not in git: tools\/fetch_models\.sh puts them in app\/models\/$/m);
  const resized = freshApp(t);
  fs.appendFileSync(path.join(resized, 'models/buscador/small.onnx.parte-b'), '.');
  assert.doesNotMatch(gate(resized).output, /fetch_models/);
});

test('without a folder to read it ends with status 2', () => {
  const { status, output } = gate(path.join(os.tmpdir(), 'check_app_test_no_such_folder'));
  assert.equal(status, 2);
  assert.match(output, /^usage: /);
});

test("a computer's own files and the files not saved on purpose are no fault", t => {
  const root = freshApp(t);
  write(root, '.DS_Store', 'a computer of the family');
  write(root, 'img/.DS_Store', 'a computer of the family');
  write(root, 'models/coco.LICENSE.txt', 'CC BY-NC 4.0');
  const { status, output } = gate(root);
  assert.equal(status, 0, output);
});
