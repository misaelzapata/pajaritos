// The name of a build of the app: vN for a release, vN.M for revision M of release N. A revision ships changes to a
// published release under a name every phone sees as newer, while people still read the release's number.
//
// Both parts order as numbers, a release before its revisions: v149.10 > v149.9 > v149 > v148.

// The pattern's source, for the expressions that read a name out of a file's text.
export const VERSION_NAME = 'v\\d+(?:\\.\\d+)?';

const WHOLE_NAME = new RegExp(`^${VERSION_NAME}$`);

export const isVersionName = text => typeof text === 'string' && WHOLE_NAME.test(text);

// [release, revision] of a name; a release is its own revision 0.
export function versionParts(name) {
  const [release, revision = '0'] = name.slice(1).split('.');
  return [Number(release), Number(revision)];
}

// Negative when `name` is the older build, positive when it is the newer one, 0 for the same name.
export function compareVersions(name, other) {
  const [release, revision] = versionParts(name), [otherRelease, otherRevision] = versionParts(other);
  return release - otherRelease || revision - otherRevision;
}

// The release a build belongs to, as people read it: v149.1 -> v149.
export const releaseOf = name => `v${versionParts(name)[0]}`;
