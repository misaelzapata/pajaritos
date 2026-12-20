// The phone can remove a visit for space after a successful folder write.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './app_modules.mjs';
import { installBrowserFixture } from './browser_fixture.mjs';

installBrowserFixture();
const { adoptSaveFolder, flushPendingIfAllowed, writeToFolder } = await import('../../app/js/export/save-folder.js');
const { initSaveMode } = await import('../../app/js/export/saved-state.js');
const { addVisit, clearVisitList } = await import('../../app/js/storage/visit-store.js');
const { videoFileName, visitPhotos } = await import('../../app/js/visits/visit-info.js');

function visit(id) {
  return {
    id, recordedAt: id, metadataStripped: true,
    blob: new Blob([String(id)], { type: 'video/mp4' }),
    photo: new Blob([String(id)], { type: 'image/jpeg' }),
  };
}

function useFolder(getFileHandle) {
  adoptSaveFolder({ getDirectoryHandle: async () => ({ getFileHandle }) });
}

test('same-second visits preserve existing videos, photos and directories in the chosen folder', async () => {
  const first = visit(10001), second = visit(10002);
  const movie = videoFileName(first), photo = visitPhotos(first)[0].fileName;
  const files = new Map([[movie, 'original movie'], [photo, 'original photo']]);
  useFolder(async (name, options) => {
    if (name === movie.replace('.mp4', ' (2).mp4')) throw new DOMException('directory', 'TypeMismatchError');
    if (!options?.create && !files.has(name)) throw new DOMException('unused', 'NotFoundError');
    if (options?.create && !files.has(name)) files.set(name, null);
    return { createWritable: async () => ({
      write: async blob => files.set(name, blob), close: async () => {},
    }) };
  });
  await Promise.all([writeToFolder(first), writeToFolder(second)]);
  assert.equal(files.get(movie), 'original movie');
  assert.equal(files.get(photo), 'original photo');
  assert.equal(files.size, 6);
  for (const item of [first, second]) {
    assert.ok([...files.values()].includes(item.blob));
    assert.ok([...files.values()].includes(item.photo));
  }
});

test('a failed folder lookup cannot authorize overwriting a file', async () => {
  const calls = [];
  useFolder(async (name, options) => {
    calls.push(options);
    throw new DOMException('denied', 'NotAllowedError');
  });
  await assert.rejects(writeToFolder(visit(20000)), { name: 'NotAllowedError' });
  assert.deepEqual(calls, [undefined]);
});

test('a failed video write aborts its writer and skips the photos', async () => {
  const operations = [];
  useFolder(async (name, options) => {
    if (!options?.create) throw new DOMException('unused', 'NotFoundError');
    return { createWritable: async () => ({
      async write() { operations.push('write'); throw new Error('full'); },
      async close() { operations.push('close'); },
      async abort() { operations.push('abort'); },
    }) };
  });
  await assert.rejects(writeToFolder(visit(30000)), /full/);
  assert.deepEqual(operations, ['write', 'abort']);
});

test('a queued folder save reads metadata once and skips unreadable videos', async t => {
  const item = { ...visit(40000), saved: false, metadataStripped: false };
  const webm = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0x80);
  item.blob = new Blob([webm], { type: 'video/webm' });
  const missing = { ...visit(41000), saved: false, blob: null };
  const reads = t.mock.method(item.blob, 'slice');
  const files = [];
  window.showDirectoryPicker = async () => {};
  initSaveMode();
  document.getElementById('setting-auto-save').checked = true;
  document.getElementById('panel-visits').classList = { contains: () => false };
  document.getElementById('save-panel').hidden = true;
  document.getElementById('delete-saved').dataset = { armed: '1' };
  adoptSaveFolder({
    queryPermission: async () => 'granted',
    getDirectoryHandle: async () => ({
      async getFileHandle(name, options) {
        if (!options?.create) throw new DOMException('unused', 'NotFoundError');
        return { createWritable: async () => ({
          write: async blob => files.push(blob), close: async () => {},
        }) };
      },
    }),
  });
  addVisit(item);
  addVisit(missing);
  t.after(clearVisitList);
  await flushPendingIfAllowed();
  assert.equal(item.saved, 'folder');
  assert.equal(missing.saved, false);
  assert.equal(files.length, 2);
  assert.deepEqual(new Uint8Array(await files[0].arrayBuffer()), webm);
  assert.equal(files[1], item.photo);
  assert.equal(reads.mock.calls.filter(({ arguments: [start, end] }) => start === 0 && end === 8).length, 1);
});
