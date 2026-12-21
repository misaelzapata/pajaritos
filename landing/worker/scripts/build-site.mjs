// Assembles what the Worker serves into landing/dist: the presentation from landing/site at the origin, with the pole
// icons from app/icons (the one place every site takes them from), and the release app under /app/ when --app names its
// folder, its page prepared to be shown at the root (root-page.mjs) and Multivista's at /multivista/ (viewer-page.mjs).
// The app and the icons are copied at build time, so the landing never carries a second copy of them.
// It needs this folder's dependencies (npm ci) for the start-up bundle of a versioned release (startup-bundle.mjs).
// Usage: node scripts/build-site.mjs [--app <app folder>] [--previous-app <previous dist/app> ...]
//                                    [--published-worker <copy of the published /app/sw.js>]
// --previous-app keeps the published release's code folder served, so pages still open on it keep working, and
// refuses a build that reuses the published name with other files. It may be repeated: a revision also keeps the
// release it revises, each named by its own built app. --published-worker makes only the name check.
import { cpSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { publishCode } from "./release-assets.mjs";
import { bundleStartup } from "./startup-bundle.mjs";
import { serveAtRoot } from "./root-page.mjs";
import { serveViewerPage } from "./viewer-page.mjs";
import { checkPublishedName } from "./published-name.mjs";
import { appHeaders } from "./app-headers.mjs";
import { writePages } from "./render-pages.mjs";
import { release } from "../../site/js/release-config.js";
import { checkDownloadVersion } from "../src/download-catalog.js";
import manifest from "../src/downloads.json" with { type: "json" };

const landing = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const site = join(landing, "site");
const icons = join(landing, "..", "app", "icons");
const dist = join(landing, "dist");
// The app's folder on the site. The Worker shows its page at the root and Multivista's at /multivista/, and sends both
// pages' addresses in this folder to those (src/moved-addresses.js).
const APP_PATH = "/app/";

const { values } = parseArgs({
  options: {
    app: { type: "string" },
    "previous-app": { type: "string", multiple: true },
    "published-worker": { type: "string" },
  },
});
// A folder named through a symbolic link is copied as the folder it points to: copying the link itself would make
// dist that link, and the build would then write into the app's own folder.
const folderOf = (path) => (existsSync(path) ? realpathSync(path) : resolve(path));
const app = values.app ? folderOf(values.app) : null;
const previous = (values["previous-app"] ?? []).map(folderOf);
const published = values["published-worker"] ? resolve(values["published-worker"]) : null;
const built = join(dist, APP_PATH);
if (published && !app) throw new Error("--published-worker needs --app");
if (previous.some((folder) => !app || folder === dist || folder.startsWith(dist + "/"))) {
  throw new Error("--previous-app needs --app and a previous release outside the output folder");
}

if (app && !existsSync(join(app, "index.html"))) {
  console.error(`build-site: no index.html in ${app}`);
  process.exit(1);
}

// A versioned release must not advertise packages from a previous build. The development fixture is unversioned.
if (app && manifest.files.length && /<html\b[^>]*\bdata-version=/.test(readFileSync(join(app, "index.html"), "utf8"))) {
  checkDownloadVersion(readFileSync(join(app, "sw.js"), "utf8"), manifest.version);
}

rmSync(dist, { recursive: true, force: true });
// The presentation's headers file is written below, together with the app's.
const buildOnly = new Set([join(site, "_headers"), join(site, "js/release-config.js")]);
if (!release.downloads) buildOnly.add(join(site, "css/downloads.css"));
cpSync(site, dist, { recursive: true, filter: (path) => !buildOnly.has(path) });
writePages(dist);
cpSync(icons, join(dist, "icons"), { recursive: true });
// Browsers and crawlers ask for the site's icon at the root whatever the page links, so the root holds a copy too.
cpSync(join(icons, "favicon.ico"), join(dist, "favicon.ico"));
cpSync(join(icons, "icon-192.png"), join(dist, "favicon.png"));
if (app) copyApp(app, built);
let prefixes = [];
try {
  if (app) prefixes = publishCode(built, ...previous);
  // A versioned release opens from a few bundled files; the retained previous release keeps the files it shipped.
  if (app && prefixes[0]) await bundleStartup(built, prefixes[0]);
  if (app) serveAtRoot(built, APP_PATH);
  if (app) serveViewerPage(built, APP_PATH);
  if (published) checkPublishedName(readFileSync(join(built, "sw.js"), "utf8"), readFileSync(published, "utf8"));
} catch (error) {
  // A refused build leaves no site behind that could still be deployed.
  rmSync(dist, { recursive: true, force: true });
  throw error;
}

// The presentation's rules come first: the app's detach the policies they set (app-headers.mjs).
const presentationHeaders = readFileSync(join(site, "_headers"), "utf8");
writeFileSync(join(dist, "_headers"), app ? `${presentationHeaders}\n${appHeaders(built, APP_PATH, prefixes)}` : presentationHeaders);
console.log(`build-site: ${dist}${app ? ` with the app from ${app} at ${APP_PATH}` : " (presentation only)"}`);

// The app's own headers or redirects files would only confuse the site's rules.
function copyApp(source, destination) {
  cpSync(source, destination, {
    recursive: true,
    filter: (path) => !["_headers", "_redirects"].includes(basename(path)),
  });
}
