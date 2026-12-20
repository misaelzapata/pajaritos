// Downloaded finder cache access and cleanup.
export const FINDER_CACHE = "pajaritos-finders";
// Pages before v109 kept the same requests in this cache. Startup moves them into FINDER_CACHE
// (storage/data-migration.js); a copy that could not move yet is still found and removed here.
export const OLDER_FINDER_CACHE = "pajaritos-buscadores";
// The request names the catalog file's own id, which every version shares, so a moved copy keeps its request.
export function finderCacheKey(finderEntry) {
  return `models/buscador/${finderEntry.fileId || finderEntry.id}-${finderEntry.sha256.slice(0, 12)}.onnx`;
}
async function openFinderCaches() {
  const names = (await caches.has(OLDER_FINDER_CACHE)) ? [FINDER_CACHE, OLDER_FINDER_CACHE] : [FINDER_CACHE];
  return Promise.all(names.map((name) => caches.open(name)));
}
// Accept the current file or catalog-listed earlier hashes until its replacement is downloaded.
// currentOnly restricts the lookup to the current hash.
export async function finderFile(finderEntry, currentOnly) {
  try {
    const finderCaches = await openFinderCaches();
    for (const fileHash of currentOnly ? [finderEntry.sha256] : [finderEntry.sha256, ...(finderEntry.earlier || [])])
      for (const finderCache of finderCaches) {
        const cachedResponse = await finderCache.match(finderCacheKey({ ...finderEntry, sha256: fileHash }));
        if (cachedResponse) return cachedResponse;
      }
  } catch (error) {}
  return null;
}
export async function isFinderDownloaded(finderEntry) {
  return !!(await finderFile(finderEntry));
}
// Another tab may already have downloaded a later catalog. Remove only known earlier versions.
export async function deleteEarlierFinders(finderEntry) {
  const current = finderCacheKey(finderEntry);
  for (const cache of await openFinderCaches())
    for (const sha256 of finderEntry.earlier || []) {
      const key = finderCacheKey({ ...finderEntry, sha256 });
      if (key !== current) await cache.delete(key);
    }
}
export async function deleteFinderCopies(finderEntry) {
  for (const finderCache of await openFinderCaches())
    for (const cachedRequest of await finderCache.keys())
      if (new URL(cachedRequest.url).pathname.includes(`/models/buscador/${finderEntry.fileId || finderEntry.id}-`))
        await finderCache.delete(cachedRequest);
}
