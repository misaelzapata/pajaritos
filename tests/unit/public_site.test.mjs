// Public site and home-network origins for the More tab.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const { initMultivistaMode, initPrivateHost, isPublicSite } = await import('../../app/js/core/env.js');

const publicUrls = [
  'https://pajaritos.app/',
  'https://pajaritos.app/_/dev/',
  'https://pajaritos.app/?diag',
  'https://preview.pajaritos.app/',
  'https://test.pajaritos.app/',
  'https://dev.pajaritos.app/',
  'https://pajaritos.test/',
];
const otherUrls = [
  'https://abcdefgh2345.pajaritos.casa/',
  'https://abcdefgh2345.pajaritos.casa/?diag=1',
  'https://feeder.pajaritos.casa/',
  'http://localhost:8080/',
  'http://127.0.0.1/?diag',
  'http://127.0.0.2/',
  'http://[::1]/',
  'https://10.0.0.3/',
  'http://172.16.0.3/',
  'http://192.168.1.20:8443/',
  'http://192.168.1.20:8443/?diag=1#i=synthetic',
  'https://[fd00::1]/',
  'http://169.254.0.5/',
  'http://camera.local/',
  'http://pajaritos.app/',
  'https://pajaritos.app:8443/',
  'https://pajaritos.app.example.test/',
  'https://other.example.test/',
  'file:///index.html',
];

for (const [urls, expected] of [[publicUrls, true], [otherUrls, false]]) {
  for (const url of urls) {
    test(`More eligibility for ${url}`, () => {
      globalThis.location = new URL(url);
      initPrivateHost();
      initMultivistaMode();
      assert.equal(isPublicSite(), expected);
    });
  }
}
