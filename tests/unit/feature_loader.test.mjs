import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { loadFeature } from '../../app/js/ui/feature-loader.js';

test('a screen starts at first use and initializes once for concurrent entries', async () => {
  let imports = 0;
  let initializations = 0;
  const screen = {};
  const feature = {
    async importModule() { imports++; return screen; },
    initialize(module) { assert.equal(module, screen); initializations++; },
  };
  assert.equal(feature.current, undefined);
  assert.equal(imports, 0);
  const first = loadFeature(feature);
  assert.equal(loadFeature(feature), first);
  assert.equal(await first, screen);
  assert.equal(feature.current, screen);
  assert.equal(await loadFeature(feature), screen);
  assert.equal(imports, 1);
  assert.equal(initializations, 1);
});

test('a failed screen import can be retried without exposing an uninitialized screen', async () => {
  let imports = 0;
  const feature = {
    async importModule() {
      if (++imports === 1) throw new Error('offline');
      return {};
    },
  };
  await assert.rejects(loadFeature(feature), /offline/);
  assert.equal(feature.current, undefined);
  assert.equal(await loadFeature(feature), feature.current);
  assert.equal(imports, 2);
});
