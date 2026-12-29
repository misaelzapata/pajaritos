// The name of a build of the app, and the order of two names. The app, the tools and the site's Worker read this one
// module; the service worker and Multivista's page carry a copy (tests/unit/version_name.test.mjs keeps them equal).
//
// Two numberings. The first, up to v150.x, named a build vN, or vN.M for revision M of release N. The second starts at
// v1.0.0-rc.1: vMAJOR.MINOR.PATCH, with -rc.N for release candidate N of that number. Every name of the second
// numbering is newer than every name of the first, so v1.0.0-rc.1 follows v150.7.
//
// Within the first numbering both parts order as numbers, a release before its revisions: v149.10 > v149.9 > v149.
// Within the second, the three numbers order in turn, and a candidate comes before its final: v1.0.0-rc.1 <
// v1.0.0-rc.2 < v1.0.0 < v1.0.1.
//
// A release is what the release notes are keyed by and what people read: «v150» for the first numbering (its
// revisions are shown as the release), MAJOR.MINOR («1.0») for the second (its candidates and patches share it).

// The pattern's source, for the expressions that read a name out of a file's text.
export const VERSION_NAME = "v\\d+(?:\\.\\d+(?:\\.\\d+(?:-rc\\.\\d+)?)?)?";

// VERSION_NAME as a whole text, in a cache's name and in a service worker's declaration (tests/unit/version_name.test.mjs
// keeps the three equal to VERSION_NAME).
const WHOLE_NAME = /^v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?$/;
const CACHE_NAME = /^pajaritos-(v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?)$/;
const WORKER_DECLARATION = /'pajaritos-(v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?)'/;
const FIRST_NUMBERING = /^v?(\d+)(?:\.(\d+))?$/;
const SECOND_NUMBERING = /^v?(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/;

export function isVersionName(text) {
  return typeof text === "string" && WHOLE_NAME.test(text);
}

// The build a release's cache is named for («pajaritos-v1.0.0-rc.1»), or null for another cache.
export function cacheVersion(cacheName) {
  return CACHE_NAME.exec(String(cacheName ?? ""))?.[1] ?? null;
}

// The build a service worker's text declares (`const VERSION = 'pajaritos-v1.0.0-rc.1'`), or null.
export function declaredVersion(workerText) {
  return WORKER_DECLARATION.exec(String(workerText ?? ""))?.[1] ?? null;
}

// The parts of a name: { semantic, numbers: [3], candidate } where `candidate` is the release candidate's number, or
// null for a final build. A stored marker may lack the v or carry a «from:» prefix. null for anything else.
export function parseVersion(text) {
  const name = String(text ?? "").replace(/^from:/, "");
  const semantic = SECOND_NUMBERING.exec(name);
  if (semantic) {
    const [, major, minor, patch, candidate] = semantic;
    return { semantic: true, numbers: [+major, +minor, +patch], candidate: candidate === undefined ? null : +candidate };
  }
  const first = FIRST_NUMBERING.exec(name);
  if (!first) return null;
  return { semantic: false, numbers: [+first[1], +(first[2] ?? 0), 0], candidate: null };
}

// The order of two parsed names: the numbering first, then the numbers, then a candidate before its final.
function orderOf(parts) {
  return [+parts.semantic, ...parts.numbers, parts.candidate ?? Infinity];
}
function compareParts(parts, other) {
  if (!parts || !other) return (parts ? 1 : 0) - (other ? 1 : 0);
  const order = orderOf(parts),
    otherOrder = orderOf(other);
  for (const [index, value] of order.entries()) if (value !== otherOrder[index]) return value < otherOrder[index] ? -1 : 1;
  return 0;
}

// Negative when `name` is the older build, positive when it is the newer one, 0 for the same build. A text that names
// no build is older than every build, so a missing marker never hides a newer one.
export function compareVersions(name, other) {
  return compareParts(parseVersion(name), parseVersion(other));
}

// The release a build belongs to: v149.1 -> "v149", v1.0.0-rc.1 -> "1.0"; null when the text names no build.
export function releaseOf(name) {
  const parts = parseVersion(name);
  if (!parts) return null;
  return parts.semantic ? `${parts.numbers[0]}.${parts.numbers[1]}` : `v${parts.numbers[0]}`;
}

// A release's place in the order, as a build's: "v149" and "1.0" are read as their first build.
function releaseParts(release) {
  const text = String(release ?? "");
  const semantic = /^(\d+)\.(\d+)$/.exec(text);
  if (semantic) return { semantic: true, numbers: [+semantic[1], +semantic[2], 0], candidate: 0 };
  const first = /^v(\d+)$/.exec(text);
  return first ? { semantic: false, numbers: [+first[1], 0, 0], candidate: null } : null;
}
export function compareReleases(release, other) {
  return compareParts(releaseParts(release), releaseParts(other));
}

// A build that stands for a whole release in a stored marker: "v150" -> v150, "1.0" -> v1.0.0.
export function releaseBuild(release) {
  const text = String(release ?? "");
  return /^v/.test(text) ? text : `v${text}.0`;
}

// A build as people read it: the first numbering as its release («v150»), the second as MAJOR.MINOR, its patch when
// there is one, and its candidate («1.0 RC1», «1.0», «1.0.1»). The whole name stays in logs and diagnostics.
export function shownVersion(name) {
  const parts = parseVersion(name);
  if (!parts) return name ?? "";
  if (!parts.semantic) return `v${parts.numbers[0]}`;
  const [major, minor, patch] = parts.numbers;
  return `${major}.${minor}${patch ? "." + patch : ""}${parts.candidate === null ? "" : " RC" + parts.candidate}`;
}

// A release as the release notes title it, «Versión 150» or «Versión 1.0».
export function shownRelease(release) {
  return String(release ?? "").replace(/^v/, "");
}
