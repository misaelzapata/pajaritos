// The site shows the app at its root (src/index.js answers / with the page in the app's folder) while every file of the
// app stays in that folder, under its cache names. Two changes to the built copy make that work, and the offline list
// names their new bytes:
// - the page gets a base address, the app's folder, so it loads the same files at / and at /app/;
// - the install manifests open and cover the root, so a copy installed from / opens there. Their id stays, so a copy
//   installed from /app/ remains the same app.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { replaceListedHash } from "./offline-list.mjs";

const SITE_ROOT = "/";
const hash = (text) => createHash("sha256").update(text).digest("hex");

/** Prepares the built app in `app`, served from `folder` (for example "/app/"), to be shown at the site's root. */
export function serveAtRoot(app, folder) {
  const changed = new Map();
  const page = readFileSync(join(app, "index.html"), "utf8");
  // The base address must come before the first relative address, which follows the character set.
  const charset = page.match(/^([ \t]*)<meta charset="utf-8" \/>\n/m);
  if (!charset) throw new Error("The app's page has no character set line to put its base address after");
  const at = charset.index + charset[0].length;
  changed.set("index.html", page.slice(0, at) + `${charset[1]}<base href="${folder}" />\n` + page.slice(at));
  for (const name of readdirSync(app).filter((file) => /^manifest(?:\.[\w-]+)?\.json$/.test(file))) {
    const manifest = JSON.parse(readFileSync(join(app, name), "utf8"));
    changed.set(name, JSON.stringify({ ...manifest, start_url: SITE_ROOT, scope: SITE_ROOT }, null, 2) + "\n");
  }
  let worker = readFileSync(join(app, "sw.js"), "utf8");
  for (const [name, text] of changed) {
    writeFileSync(join(app, name), text);
    // The page is listed twice: as itself and as the release's completion marker, "./".
    for (const path of name === "index.html" ? ["./", name] : [name]) {
      worker = replaceListedHash(worker, path, hash(text)) ?? worker;
    }
  }
  writeFileSync(join(app, "sw.js"), worker);
}
