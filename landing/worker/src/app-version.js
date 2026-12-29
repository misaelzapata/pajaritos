// The name of a build of the app and the order of two names: the app's own module (app/js/core/version-name.js),
// with what the site reads out of an assembled app. A changed build of a published release ships under a name every
// phone sees as newer; its installers may be rebuilt at that name (download-catalog.js).
import { VERSION_NAME } from "../../../app/js/core/version-name.js";

export { compareVersions, parseVersion, releaseOf } from "../../../app/js/core/version-name.js";

const WORKER_VERSION = new RegExp(`const VERSION = 'pajaritos-(${VERSION_NAME})'`);
const PAGE_VERSION = new RegExp(`<html\\b[^>]*\\bdata-version="(${VERSION_NAME})"`);

// The name a service worker's text declares, or null.
export const workerVersion = (worker) => worker.match(WORKER_VERSION)?.[1] ?? null;
// The name a page's text carries, or null for the unversioned development fixture.
export const pageVersion = (page) => page.match(PAGE_VERSION)?.[1] ?? null;
