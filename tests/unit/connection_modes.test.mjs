// The connection modes a build of the app carries (app/js/multivista/connection-modes.js): the paid build opens the
// app at the casa mode's public name as at the home network's names; a build whose modes leave casa out does not; and
// the casa mode's address lives in that one file, so the open build's copy of it is all that differs.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import './app_modules.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'app');
const { CONNECTION_MODES } = await import('../../app/js/multivista/connection-modes.js');
const { isHomeServerHost } = await import('../../app/js/core/env.js');

const HOME_NETWORK = ['localhost', '127.0.0.1', 'pajaritos.local', '192.168.1.37', '10.0.0.5', '172.20.1.2'];
const CASA_HOME = 'k3xbq2m7c4v5.pajaritos.casa';
const OPEN_BUILD = { direct: CONNECTION_MODES.direct };

test('this build carries the casa mode and the direct one', () => {
  assert.deepEqual(Object.keys(CONNECTION_MODES).sort(), ['casa', 'direct']);
});

test("the paid build takes the casa mode's public name for a home server, as the home network's names", () => {
  for (const host of [...HOME_NETWORK, CASA_HOME]) assert.equal(isHomeServerHost(host), true, host);
  for (const host of ['pajaritos.app', 'pajaritos.casa', `x.${CASA_HOME}`, 'k3xbq2m7c4v8.pajaritos.casa']) {
    assert.equal(isHomeServerHost(host), false, host);
  }
});

test('the open build takes the home network for a home server, and no public name', () => {
  for (const host of HOME_NETWORK) assert.equal(isHomeServerHost(host, OPEN_BUILD), true, host);
  assert.equal(isHomeServerHost(CASA_HOME, OPEN_BUILD), false);
});

test("no module but the modes' own holds the casa mode's address", () => {
  const holders = [];
  const visit = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (/\.(js|html|json)$/.test(entry.name) && /pajaritos(\.|\\\.)casa/.test(fs.readFileSync(file, 'utf8'))) {
        holders.push(path.relative(APP, file));
      }
    }
  };
  visit(path.join(APP, 'js'));
  for (const file of ['index.html', 'sw.js', 'manifest.json']) {
    if (/pajaritos(\.|\\\.)casa/.test(fs.readFileSync(path.join(APP, file), 'utf8'))) holders.push(file);
  }
  assert.deepEqual(holders, [path.join('js', 'multivista', 'connection-modes.js')]);
});
