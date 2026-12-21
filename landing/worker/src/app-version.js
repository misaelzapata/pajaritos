// The name of a build of the app: vN for a release, vN.M for revision M of release N. A revision ships changes to a
// published release under a name every phone sees as newer; its installers may be rebuilt at the revision
// (download-catalog.js).
// Both parts order as numbers, a release before its revisions: v149.10 > v149.9 > v149 > v148.
const WORKER_VERSION = /const VERSION = 'pajaritos-(v\d+(?:\.\d+)?)'/;
const PAGE_VERSION = /<html\b[^>]*\bdata-version="(v\d+(?:\.\d+)?)"/;

// The name a service worker's text declares, or null.
export const workerVersion = (worker) => worker.match(WORKER_VERSION)?.[1] ?? null;
// The name a page's text carries, or null for the unversioned development fixture.
export const pageVersion = (page) => page.match(PAGE_VERSION)?.[1] ?? null;

// [release, revision] of a name; a release is its own revision 0.
export function versionParts(name) {
  const [release, revision = "0"] = name.slice(1).split(".");
  return [Number(release), Number(revision)];
}

// Negative when `name` is the older build, positive when it is the newer one, 0 for the same name.
export function compareVersions(name, other) {
  const [release, revision] = versionParts(name),
    [otherRelease, otherRevision] = versionParts(other);
  return release - otherRelease || revision - otherRevision;
}
