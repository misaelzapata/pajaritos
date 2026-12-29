// A build's name is the name of its cache on every phone. A phone that holds a build never installs other files
// under the same name: it keeps the old ones and logs a failed update. So a build may only be published under a
// name the site has never served with other files, and never under a name older than the one the site serves.
import { compareVersions, parseVersion, workerVersion } from "../src/app-version.js";

// The next free name for a changed build of a published one: v149 -> v149.1, v149.1 -> v149.2 in the first numbering;
// v1.0.0-rc.1 -> v1.0.0-rc.2 and v1.0.0 -> v1.0.1 in the second.
function nextRevision(name) {
  const { semantic, numbers, candidate } = parseVersion(name);
  if (!semantic) return "v" + numbers[0] + "." + (numbers[1] + 1);
  const [major, minor, patch] = numbers;
  return candidate === null ? `v${major}.${minor}.${patch + 1}` : `v${major}.${minor}.${patch}-rc.${candidate + 1}`;
}

// Both arguments are the text of an assembled sw.js, which lists the SHA-256 of every file of its build.
export function checkPublishedName(candidateWorker, publishedWorker) {
  const candidate = workerVersion(candidateWorker),
    published = workerVersion(publishedWorker);
  if (!candidate || !published) throw new Error("A service worker names no version");
  const order = compareVersions(candidate, published);
  if (order < 0) throw new Error(candidate + " is older than the published " + published + ": versions only go up");
  if (order === 0 && candidateWorker !== publishedWorker) {
    throw new Error(
      candidate + " is already published with other files: name the changed build " + nextRevision(candidate),
    );
  }
}
