// The headers rule of the release app under `mount`: its own policy in place of the presentation's, with the hashes of
// the inline scripts and styles of its pages (the startup and credits scripts, Multivista's page), so the
// offline-verified HTML runs unchanged. The presentation's rule for every file comes first in the headers file and
// still gives Referrer-Policy and X-Content-Type-Options; this rule detaches its policies and sets the app's. The page
// names its folder as its base address (root-page.mjs), and its worker may control the whole origin, where the site
// shows the page at its root.
// Search engines index none of the files below the folder: the pages people reach are at the root and at /multivista/
// (src/moved-addresses.js), and Multivista's page keeps the rule there, as it shows nothing without a home computer.
// The placeholder needs a character after the folder, which leaves out the folder's own address, the app's page that
// the root shows. Detaching the header there would not work: Workers Static Assets applies rules in byte order of their
// paths, and "/app/" comes before "/app/*". Crawlers still load the files a page needs to be rendered.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function appHeaders(app, mount, prefixes = [""]) {
  const html = readPages(app);
  const scriptHashes = hashes(html, /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi);
  const styleHashes = hashes(html, /<style\b[^>]*>([\s\S]*?)<\/style>/gi);
  const policy = [
    "default-src 'none'",
    ["script-src 'self' 'wasm-unsafe-eval'", ...scriptHashes].join(" "),
    ["style-src 'self'", ...styleHashes].join(" "),
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "form-action 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ];
  // no-transform keeps Cloudflare from changing the files the app checks against its own hashes.
  return [
    `${mount}*`,
    "  ! Content-Security-Policy",
    "  ! Permissions-Policy",
    `  Content-Security-Policy: ${policy.join("; ")}`,
    "  Cross-Origin-Opener-Policy: same-origin",
    "  Cross-Origin-Embedder-Policy: require-corp",
    "  Permissions-Policy: camera=(self), microphone=(self), geolocation=()",
    "  Cache-Control: public, max-age=0, must-revalidate, no-transform",
    `${mount}:file*`,
    "  X-Robots-Tag: noindex",
    `${mount}sw.js`,
    "  Service-Worker-Allowed: /",
    // ORT starts pthreads from local Blobs which import their bootstrap script from another Blob.
    // Permit that import only inside the finder worker. The page keeps its existing script policy.
    ...prefixes.flatMap((prefix) => [
      `${mount}${prefix}finder-worker.js`,
      "  ! Content-Security-Policy",
      "  Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'",
    ]),
    "",
  ].join("\n");
}

function readPages(app) {
  return readdirSync(app, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8").replace(/\r\n?/g, "\n"));
}

function hashes(documents, pattern) {
  const sources = documents.flatMap((html) => [...html.matchAll(pattern)].map((match) => match[1]));
  return [...new Set(sources.map((source) => `'sha256-${createHash("sha256").update(source).digest("base64")}'`))];
}
