// The service worker's offline lists name every file with its SHA-256. A build step that changes a listed file writes
// that file's new hash in place, without evaluating the worker.
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The worker's source with `path`'s listed hash replaced by `digest`, or null when no list names `path`. */
export function replaceListedHash(worker, path, digest) {
  const entry = new RegExp(`(\\[\\s*"${escaped(path)}",\\s*")[0-9a-f]{64}(")`);
  return entry.test(worker) ? worker.replace(entry, `$1${digest}$2`) : null;
}
