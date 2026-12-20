// app/img/species and app/js/species/reference-photos.js: every reference photo the card can show is in the app, under
// CC0 or CC BY only, with its creator and its page; every photo file has its credit; a species without one shows none.
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import './app_modules.mjs';

const folder = new URL('../../app/img/species/', import.meta.url);
const credits = JSON.parse(fs.readFileSync(new URL('credits.json', folder), 'utf8')).photos;

test('each credited photo is in the app, CC0 or CC BY, with a creator and its page on iNaturalist', () => {
  assert.ok(Object.keys(credits).length >= 100);
  for (const [taxon, [creator, licence, page]] of Object.entries(credits)) {
    assert.ok(fs.existsSync(new URL(`${taxon}.webp`, folder)), taxon);
    assert.ok(['CC0 1.0', 'CC BY 4.0'].includes(licence), `${taxon}: ${licence}`);
    assert.ok(creator && /^https:\/\/www\.inaturalist\.org\//.test(page), taxon);
  }
});

test('no photo file is without its credit', () => {
  for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.webp')))
    assert.ok(credits[file.replace('.webp', '')], file);
});

test('a taxon gets its photo once the list is read, and none without one', async () => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ photos: credits }) });
  const { loadReferencePhotos, referencePhoto } = await import('../../app/js/species/reference-photos.js');
  assert.equal(referencePhoto(4715), null, 'not read yet');
  await loadReferencePhotos();
  assert.deepEqual(referencePhoto(4715), {
    src: 'img/species/4715.webp',
    creator: credits['4715'][0],
    licence: credits['4715'][1],
    page: credits['4715'][2],
  });
  assert.equal(referencePhoto(1), null);
});
