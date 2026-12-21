// The site's addresses: the clean ones its pages are shown at, the files behind them, and the addresses that moved.
//
// - The app's page is shown at the root (/) and Multivista's at /multivista/. Both stay files of the app's folder
//   (/app/), beside the release folders the service worker needs, so the Worker answers each clean address with the
//   file there and the app's headers apply to it. Multivista's own files (its worker, its artwork) answer beside its
//   page too, because the page names them relative to itself and its worker relays only what lies within its scope.
// - Their former addresses in the app's folder move permanently (301): the signal search engines need to keep only the
//   clean address in their index.
// - The other moves are temporary (302): the app's v129 entries, the presentation's v129 files and the retired test
//   copy under /_/dev/. A browser which cached the v129 /en/ to /en/info/ redirect must still be able to read that
//   page.
// - No move is stored by the browser (index.js answers it with no-store), so a later move cannot meet a stored one.
const APP_FOLDER = "/app/";
const APP_PAGE = "/";
const VIEWER_PAGE = "/multivista/";
const PERMANENT = 301;
const TEMPORARY = 302;

// The two pages' other addresses: their files' names in the app's folder, and the viewer's page without its folder.
const CLEAN_PAGES = new Map([
  ["/app", APP_PAGE],
  ["/app/", APP_PAGE],
  ["/app/index.html", APP_PAGE],
  ["/app/multivista", VIEWER_PAGE],
  ["/app/multivista/", VIEWER_PAGE],
  ["/app/multivista/index.html", VIEWER_PAGE],
  ["/multivista", VIEWER_PAGE],
  ["/multivista/index.html", VIEWER_PAGE],
]);
// The app has one address in every language; it follows the saved or the device language.
const APP_ENTRIES = new Set(["/index.html", "/en", "/en/", "/en/index.html"]);
const PRESENTATION_PAGES = new Map([
  ["/info", "/info/"],
  ["/info/", "/info/"],
  ["/en/info", "/en/info/"],
  ["/en/info/", "/en/info/"],
]);
const RETIRED_TEST_COPY = "/_/dev";

/** The file in the app's folder behind a clean address: the app's page, or Multivista's page and files; else null. */
export function pageAsset(pathname) {
  if (pathname === APP_PAGE) return APP_FOLDER;
  if (pathname.startsWith(VIEWER_PAGE)) return APP_FOLDER + pathname.slice(1);
  return null;
}

/** The localized presentation behind this address, or null for the app and other assets. */
export function presentationPage(pathname) {
  return PRESENTATION_PAGES.get(pathname) ?? null;
}

/** Where an address moved, as { address, status }, or null when it did not move. */
export function movedTo(pathname) {
  const clean = CLEAN_PAGES.get(pathname);
  if (clean) return { address: clean, status: PERMANENT };
  const moved = temporaryMove(pathname);
  // A move into the app's folder that names one of its pages goes straight to that page's clean address.
  return moved ? { address: CLEAN_PAGES.get(moved) ?? moved, status: TEMPORARY } : null;
}

function temporaryMove(pathname) {
  if (APP_ENTRIES.has(pathname)) return APP_PAGE;
  if (presentationPage(pathname)) return null;
  if (pathname === "/info/index.html") return "/info/";
  if (pathname === "/en/info/index.html") return "/en/info/";
  if (pathname.startsWith("/info/")) return pathname.slice("/info".length);
  if (pathname === RETIRED_TEST_COPY) return APP_PAGE;
  if (pathname.startsWith(RETIRED_TEST_COPY + "/")) return APP_FOLDER + pathname.slice(RETIRED_TEST_COPY.length + 1);
  return null;
}
