// A build's name is the name of its cache on every phone. A phone that holds a build never installs other files
// under the same name: it keeps the old ones and logs a failed update. So a build may only be published under a
// name the site has never served with other files, and never under a name older than the one the site serves.
import { compareVersions, versionParts, workerVersion } from "../src/app-version.js";

// The next free name for a changed build of a published release: v149 -> v149.1, v149.1 -> v149.2.
function nextRevision(name) {
  const [release, revision] = versionParts(name);
  return "v" + release + "." + (revision + 1);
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
