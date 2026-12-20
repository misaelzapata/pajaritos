// The recording backoff never delays a scheduled look beyond the chosen limit.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../app/js/recording/look-throttle.js', import.meta.url), 'utf8');
const scope = vm.createContext({});
vm.runInContext(source.replace(/^import .*$/gm, '').replaceAll('export ', ''), scope);

test('the floor, normal eight-look interval and adjustable cap apply only to backoff', () => {
  const interval = scope.throttledLookInterval;
  assert.deepEqual([50, 210, 375, 625, 1000, 3125].map(ms => interval(ms)), [1000, 1680, 3000, 3000, 3000, 3000]);
  assert.equal(interval(800, 4500), 4500);
  const loop = readFileSync(new URL('../../app/js/watch/watch-loop.js', import.meta.url), 'utf8');
  assert.match(loop, /shouldThrottle\s*\? throttledLookInterval\(lookMs\)/);
});
