import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { createSpeciesLoader, speciesModelChoice } from '../../app/js/species/model-loader.js';

test('automatic species naming uses the regional model when restricted to Argentina', () => {
  assert.equal(speciesModelChoice('auto', true), 'auto');
  assert.equal(speciesModelChoice('auto', false), 'world');
  assert.equal(speciesModelChoice('aiy', true), 'world');
  assert.equal(speciesModelChoice('ar', false), 'argentina');
});

test('watching and photo identification share one in-flight model and reuse it after it is installed', async () => {
  const model = { release() {} };
  let started = 0;
  const installed = [];
  const loader = createSpeciesLoader(async () => { started++; return model; }, value => installed.push(value));

  const first = loader.load('auto');
  assert.equal(loader.load('auto'), first);
  assert.equal(await first, model);
  assert.equal(await loader.load('auto'), model);
  assert.equal(started, 1);
  assert.deepEqual(installed, [model]);
});

test('changing the model releases a stale result even when it finishes after its replacement', async () => {
  let finishFirst, released = false;
  const firstModel = { release() { released = true; } };
  const nextModel = { release() {} };
  const installed = [];
  const loader = createSpeciesLoader(
    choice => choice === 'world' ? new Promise(resolve => { finishFirst = resolve; }) : nextModel,
    value => installed.push(value),
  );

  const first = loader.load('world');
  await Promise.resolve();
  loader.reset();
  assert.equal(await loader.load('argentina'), nextModel);
  finishFirst(firstModel);
  assert.equal(await first, null);
  assert.equal(released, true);
  assert.deepEqual(installed, [null, nextModel]);
});

test('a failed model load can be retried', async () => {
  const model = { release() {} };
  let attempts = 0;
  const loader = createSpeciesLoader(() => {
    if (++attempts === 1) throw new Error('offline');
    return model;
  }, () => {});

  await assert.rejects(loader.load('world'), /offline/);
  assert.equal(await loader.load('world'), model);
});
