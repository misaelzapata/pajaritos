// The site shows Multivista's page, a file of the app's folder, at /multivista/ (src/moved-addresses.js). There the
// names the page gives inside its own folder (its service worker, its artwork, the home computer's paths that its
// worker relays within its scope) resolve beside it, and the Worker answers them from the same files. Two changes to
// the built copy make the rest work:
// - the names it gives outside its folder (the release's modules, the credits page) start at the app's folder, so they
//   load the same files from /multivista/ as they did from /app/multivista/;
// - its head names /multivista/ as its one address and keeps it out of search results: without a home computer the
//   page has nothing of its own to show.
// The page is online only: no offline list names it, and the app's headers hash its inline scripts after this change.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { origin } from "./site-languages.mjs";

const PAGE = "multivista/index.html";
export const VIEWER_ADDRESS = origin + "/multivista/";

/** Prepares the built viewer page in `app`, served from `folder` (for example "/app/"), to be shown at /multivista/. */
export function serveViewerPage(app, folder) {
  const file = join(app, PAGE);
  if (!existsSync(file)) return;
  const page = readFileSync(file, "utf8").replace(/(["'])\.\.\//g, `$1${folder}`);
  const title = page.match(/<title>[^<]*<\/title>/);
  if (!title) throw new Error("Multivista's page has no title to put its address after");
  const at = title.index + title[0].length;
  const head = `<link rel="canonical" href="${VIEWER_ADDRESS}"><meta name="robots" content="noindex">`;
  writeFileSync(file, page.slice(0, at) + head + page.slice(at));
}
