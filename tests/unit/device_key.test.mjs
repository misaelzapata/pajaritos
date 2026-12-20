// A remembered phone's identity is a random per-engine secret, not a name, camera tag, token or certificate digest.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import { beforeEach, test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

const { stored } = installBrowserFixture();
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
const env = await import('../../app/js/core/env.js');
const { getPairingDeviceKey } = await import('../../app/js/multivista/device-key.js');
const links = JSON.parse(fs.readFileSync(new URL('../fixtures/direct_join_links.json', import.meta.url), 'utf8'));
const first = links.valid[0];
const fragment = first.link.slice(links.app.length);
const otherFingerprint = first.fields.fingerprint === 'A'.repeat(43) ? 'B'.repeat(43) : 'A'.repeat(43);

function openDirect(fingerprint = first.fields.fingerprint) {
  const fields = new URLSearchParams(fragment.replace(/^#/, ''));
  fields.set('f', fingerprint);
  Object.assign(location, { hostname: 'pajaritos.app', origin: 'https://pajaritos.app', hash: '#' + fields, search: '' });
  env.initPrivateHost();
  env.initMultivistaMode();
}

beforeEach(() => stored.clear());

test('a direct key has 32 secure random bytes and remains stable across reload and token loss', async () => {
  openDirect();
  const key = getPairingDeviceKey();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(key, 'base64url').length, 32);
  assert.notEqual(key, first.fields.fingerprint);
  stored.set('pajaritos-pairing-token', 'replaceable-token');
  stored.delete('pajaritos-pairing-token');
  openDirect();
  const source = fs.readFileSync(new URL('../../app/js/multivista/device-key.js', import.meta.url), 'utf8')
    .replace('"../core/env.js"', JSON.stringify(new URL('../../app/js/core/env.js', import.meta.url).href));
  const reloaded = await import('data:text/javascript,' + encodeURIComponent(source));
  assert.equal(reloaded.getPairingDeviceKey(), key);
});

test('scanning another certificate on the same public origin selects a different secret', () => {
  openDirect();
  const original = getPairingDeviceKey();
  openDirect(otherFingerprint);
  const another = getPairingDeviceKey();
  assert.notEqual(another, original);
  openDirect();
  assert.equal(getPairingDeviceKey(), original);
});

test('the same certificate retains its key when the computer address and UDP port change', () => {
  openDirect();
  const key = getPairingDeviceKey();
  const fields = new URLSearchParams(location.hash.slice(1));
  fields.set('a', '10.0.0.8');
  fields.set('u', '40000');
  location.hash = '#' + fields;
  env.initMultivistaMode();
  assert.equal(getPairingDeviceKey(), key);
});

test('same-origin and private-host identities are isolated by origin', () => {
  const open = (hostname) => {
    Object.assign(location, { hostname, origin: 'https://' + hostname, hash: '', search: '?diag' });
    env.initPrivateHost();
    env.initMultivistaMode();
  };
  open('pajaritos.local');
  const local = getPairingDeviceKey();
  open('k3xbq2m7c4v5.pajaritos.casa');
  const privateHostKey = getPairingDeviceKey();
  assert.notEqual(privateHostKey, local);
  open('pajaritos.local');
  assert.equal(getPairingDeviceKey(), local);
});

test('clearing site storage loses the credential; a matching name and camera tag cannot recover it', () => {
  openDirect();
  stored.set('pajaritos-device', 'same-camera-tag');
  stored.set('pajaritos-device-name', 'Same phone');
  const original = getPairingDeviceKey();
  stored.clear();
  stored.set('pajaritos-device', 'same-camera-tag');
  stored.set('pajaritos-device-name', 'Same phone');
  openDirect();
  assert.notEqual(getPairingDeviceKey(), original);
});

test('a malformed stored identity is replaced with fresh secure random bytes', () => {
  openDirect();
  getPairingDeviceKey();
  const storageKey = [...stored.keys()].find(key => key.startsWith('pajaritos-device-key:'));
  stored.set(storageKey, 'a display name is not a credential');
  const key = getPairingDeviceKey();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(key, 'base64url').length, 32);
});

test('a stored 43-character key with noncanonical padding bits is replaced', () => {
  openDirect();
  getPairingDeviceKey();
  const storageKey = [...stored.keys()].find(key => key.startsWith('pajaritos-device-key:'));
  const malformed = 'A'.repeat(42) + 'B';
  stored.set(storageKey, malformed);
  const key = getPairingDeviceKey();
  assert.notEqual(key, malformed);
  assert.equal(Buffer.from(key, 'base64url').toString('base64url'), key);
  assert.equal(stored.get(storageKey), key);
});

test('the public app without a joined computer creates no identity', () => {
  Object.assign(location, { hostname: 'pajaritos.app', origin: 'https://pajaritos.app', hash: '', search: '' });
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.throws(getPairingDeviceKey, /Home-network mode required/);
  assert.equal(stored.size, 0);
});

test('there is no name-based fallback when secure randomness is unavailable', (t) => {
  openDirect();
  t.mock.method(globalThis.crypto, 'getRandomValues', () => { throw new Error('Secure randomness unavailable'); });
  assert.throws(getPairingDeviceKey, /Secure randomness unavailable/);
  assert.equal(stored.size, 0);
});
