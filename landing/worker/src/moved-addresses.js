// Keep one installable app, with the same manifest, worker scope and verified cache for old and new links.
// A browser which cached the v129 /en/ to /en/info/ redirect must still be able to read that page.
// The root shows the app itself: its page is the asset in the app's folder, where its files stay.
const APP_ROOT = "/";
const APP_PAGE = "/app/";
// The app has one address in every language; it follows the saved or the device language.
const APP_ENTRIES = new Set(["/index.html", "/en", "/en/", "/en/index.html"]);
const PRESENTATION_PAGES = new Map([
  ["/info", "/info/"],
  ["/info/", "/info/"],
  ["/en/info", "/en/info/"],
  ["/en/info/", "/en/info/"],
]);

/** The app's page asset behind this address: only the root, which shows the app without a redirect. */
export function appPage(pathname) {
  return pathname === APP_ROOT ? APP_PAGE : null;
}

/** The localized presentation behind this address, or null for the app and other assets. */
export function presentationPage(pathname) {
  return PRESENTATION_PAGES.get(pathname) ?? null;
}

/** Where a file at a moved address lives now, or null when it did not move. */
export function movedTo(pathname) {
  if (APP_ENTRIES.has(pathname)) return APP_ROOT;
  if (presentationPage(pathname)) return null;
  if (pathname === "/info/index.html") return "/info/";
  if (pathname === "/en/info/index.html") return "/en/info/";
  if (pathname === "/multivista") return "/app/multivista/";
  if (pathname.startsWith("/multivista/")) return `/app${pathname}`;
  if (pathname.startsWith("/info/")) return pathname.slice("/info".length);
  if (pathname === "/_/dev") return "/app/";
  if (pathname.startsWith("/_/dev/")) return `/app${pathname.slice("/_/dev".length)}`;
  return null;
}
