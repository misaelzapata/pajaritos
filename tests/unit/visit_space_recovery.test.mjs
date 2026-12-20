// Low-space recovery may remove only folder-backed visits, stopping at the storage reserve.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../../app/js/visits/free-space.js', import.meta.url), 'utf8');
async function recover(photos) {
  const removed = [];
  const visits = Array.from({ length: 6 }, (_, index) => ({
    id: index, recordedAt: index, blob: { size: 100e6 }, saved: index ? 'folder' : 'shared',
  }));
  Object.assign(visits[1], photos);
  const scope = vm.createContext({
    visits, writeFailedUntil: 0, battery: null, SAVE_MODE: 'folder', recording: false, outOfSpace: false,
    navigator: { storage: { estimate: async () => ({ quota: 1e9, usage: 601e6 }) } },
    deleteStoredVisit: id => removed.push(id), removeVisitFromList: index => visits.splice(index, 1),
    renderVisits() {}, showStatus() {}, msg() {}, log() {}, retryMemoryOnly() {}, setOutOfSpace() {},
  });
  vm.runInContext(source.replace(/^import [^;]+;/gm, '').replace(/^export /gm, ''), scope);
  await scope.makeSpaceForRecording();
  return removed;
}

test('additional photos count towards the reserve before deleting another visit', async () => {
  const photos = [{ photo: { size: 600000 } }, { photo: { size: 400000 } }];
  assert.deepEqual(await recover({ photos }), [1, 2, 3, 4]);
});

test('a shared cover counts only once even if it is also an extra species photo', async () => {
  const photo = { size: 600000 };
  assert.deepEqual(await recover({ photo, extras: [{ photo }] }), [1, 2, 3, 4, 5]);
});
