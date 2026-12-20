import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LANGUAGES } from '../../tools/check_translations.mjs';
import { fileURLToPath } from 'node:url';
import { AppFolder } from '../../tools/check_app/app_folder.mjs';
import { parseJavaScript } from '../../tools/check_app/javascript.mjs';
import { readServiceWorker } from '../../tools/check_app/service_worker.mjs';
import { isVersionName, versionParts } from '../../tools/version_name.mjs';
import { readTable } from '../../tools/check_texts.mjs';

const appUrl = new URL('../../app/', import.meta.url);
const app = new AppFolder(fileURLToPath(appUrl));

test('every published web version from v116 and the current release have notes in every app language', () => {
  const { version } = readServiceWorker(app);
  assert.ok(isVersionName(version), version);
  // Notes are keyed by release: a revision adds its lines to the entry of the release it revises.
  const [currentVersion] = versionParts(version);
  const program = parseJavaScript(app.text('js/screens/whats-new.js'), 'module');
  const releaseNotes = program.body.flatMap(statement => statement.declarations ?? [])
    .find(declaration => declaration.id.name === 'WHATS_NEW')?.init;
  assert.equal(releaseNotes?.type, 'ArrayExpression', 'Expected the release notes table');
  const entries = new Map(releaseNotes.elements.map(({ elements: [release, notes] }) => [
    release.value, notes.elements.map(note => note.value),
  ]));

  const languages = LANGUAGES.map(code => [code, readTable(new URL(`locales/${code}.js`, appUrl))]);
  const integrationVersions = new Set([124, 125, 126, 127, 128]);
  for (let release = 116; release <= currentVersion; release++) {
    if (release !== currentVersion && integrationVersions.has(release) && !entries.has(release)) continue;
    const notes = entries.get(release);
    assert.ok(notes?.some(note => note !== 'whatsNew.watchRenamed'), `v${release} needs a release note for all languages`);
    for (const note of notes) {
      assert.match(note, /^whatsNew\./);
      for (const [code, messages] of languages) {
        const text = messages[note];
        assert.ok(typeof text === 'string' && text.trim(), `v${release}: ${note} is missing text in ${code}`);
      }
    }
  }
});
