import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LANGUAGES } from '../../tools/check_translations.mjs';
import { fileURLToPath } from 'node:url';
import { AppFolder } from '../../tools/check_app/app_folder.mjs';
import { parseJavaScript } from '../../tools/check_app/javascript.mjs';
import { readServiceWorker } from '../../tools/check_app/service_worker.mjs';
import { isVersionName, parseVersion, releaseOf } from '../../tools/version_name.mjs';
import { readTable } from '../../tools/check_texts.mjs';

const appUrl = new URL('../../app/', import.meta.url);
const app = new AppFolder(fileURLToPath(appUrl));

test('every published web version from v116 and the current release have notes in every app language', () => {
  const { version } = readServiceWorker(app);
  assert.ok(isVersionName(version), version);
  // Notes are keyed by release: a revision, a candidate or a patch adds its lines to its release's entry.
  const current = releaseOf(version);
  const program = parseJavaScript(app.text('js/screens/whats-new.js'), 'module');
  const releaseNotes = program.body.flatMap(statement => statement.declarations ?? [])
    .find(declaration => declaration.id.name === 'WHATS_NEW')?.init;
  assert.equal(releaseNotes?.type, 'ArrayExpression', 'Expected the release notes table');
  const entries = new Map(releaseNotes.elements.map(({ elements: [release, notes] }) => [
    release.value, notes.elements.map(note => note.value),
  ]));
  for (const release of entries.keys()) assert.match(release, /^(?:v\d+|\d+\.\d+)$/, 'a release name: ' + release);

  const languages = LANGUAGES.map(code => [code, readTable(new URL(`locales/${code}.js`, appUrl))]);
  const integrationVersions = new Set([124, 125, 126, 127, 128]);
  // The first numbering ended at v150; the second numbering's releases follow it.
  const lastOfFirstNumbering = parseVersion(version).semantic ? 150 : parseVersion(version).numbers[0];
  const required = [];
  for (let release = 116; release <= lastOfFirstNumbering; release++) {
    if (integrationVersions.has(release) && !entries.has('v' + release)) continue;
    required.push('v' + release);
  }
  if (!required.includes(current)) required.push(current);
  for (const release of required) {
    const notes = entries.get(release);
    assert.ok(notes?.some(note => note !== 'whatsNew.watchRenamed'), `${release} needs a release note for all languages`);
    for (const note of notes) {
      assert.match(note, /^whatsNew\./);
      for (const [code, messages] of languages) {
        const text = messages[note];
        assert.ok(typeof text === 'string' && text.trim(), `${release}: ${note} is missing text in ${code}`);
      }
    }
  }
});
