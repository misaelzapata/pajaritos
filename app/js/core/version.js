// The app version read from the page.
// PAGE_VERSION reads html data-version, agrees with the worker VERSION and accompanies diagnostic reports.
export const PAGE_VERSION = document.documentElement.dataset.version;
// A build is vN, or vN.M for revision M of release N. Stored markers may hold the number without its letter.
export function versionParts(version) {
  const [, release = 0, revision = 0] = String(version || "").match(/(\d+)(?:\.(\d+))?/) || [];
  return [+release, +revision];
}
// Both parts order as numbers, a release before its revisions: v149.10 > v149.9 > v149 > v148.
export function compareVersions(version, other) {
  const [release, revision] = versionParts(version),
    [otherRelease, otherRevision] = versionParts(other);
  return release - otherRelease || revision - otherRevision;
}
// A revision is shown to people as its release. The whole name stays in logs and diagnostics.
export function releaseVersion() {
  return PAGE_VERSION ? "v" + versionParts(PAGE_VERSION)[0] : PAGE_VERSION;
}
