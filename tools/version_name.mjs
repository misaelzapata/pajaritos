// The name of a build of the app and the order of two names, as the app reads them (app/js/core/version-name.js),
// with what the release scripts derive from a name: the packages' version and the installed apps' build number.
//
//   node tools/version_name.mjs package NAME        v1.0.0-rc.1 -> 1.0.0-rc.1, the Multivista packages' version
//   node tools/version_name.mjs build-number NAME   v1.0.0-rc.1 -> 1000001, Android's versionCode and the Mac's
//                                                   CFBundleVersion
//   node tools/version_name.mjs shown NAME          v1.0.0-rc.1 -> 1.0 RC1, as people read it
import { pathToFileURL } from 'node:url';
import { parseVersion, shownVersion } from '../app/js/core/version-name.js';

export {
  VERSION_NAME, compareReleases, compareVersions, isVersionName, parseVersion, releaseBuild, releaseOf, shownRelease,
  shownVersion,
} from '../app/js/core/version-name.js';

// A store installs an update only over a lower build number, and the first numbering's apps used numbers up to its
// release (150) or 100 + N. Two digits for the minor, the patch and the candidate keep every number of the second
// numbering above those and in its order: ((MAJOR × 100 + MINOR) × 100 + PATCH) × 100 + CANDIDATE, 99 for a final.
// v1.0.0-rc.1 -> 1000001, v1.0.0 -> 1000099, v1.0.1-rc.1 -> 1000101. null for a name of the first numbering.
export function buildNumber(name) {
  const parts = parseVersion(name);
  if (!parts?.semantic) return null;
  const [major, minor, patch] = parts.numbers;
  const candidate = parts.candidate ?? 99;
  if (minor > 99 || patch > 99 || (parts.candidate !== null && (candidate < 1 || candidate > 98))) {
    throw new Error(`${name}: a build number holds a minor and a patch up to 99 and a candidate from 1 to 98`);
  }
  return ((major * 100 + minor) * 100 + patch) * 100 + candidate;
}

// The packages' version: the second numbering's name without its v. null for a name of the first numbering.
export function packageVersion(name) {
  const parts = parseVersion(name);
  return parts?.semantic ? String(name).replace(/^v/, '') : null;
}

function main([command, name]) {
  const answers = { package: packageVersion, 'build-number': buildNumber, shown: (text) => parseVersion(text) && shownVersion(text) };
  const answer = answers[command]?.(name);
  if (answer === undefined || answer === null) {
    console.error('usage: node tools/version_name.mjs package|build-number|shown vMAJOR.MINOR.PATCH[-rc.N]');
    return 2;
  }
  console.log(String(answer));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
