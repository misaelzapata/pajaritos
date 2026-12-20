// Bundles a published release's module graph into a few ES module files, so that opening the app reads a handful of
// files from the offline copy instead of a chain of about two hundred modules. Only the copy under dist changes: the
// repository keeps one module per subject, and directly served or native copies keep loading the modules themselves.
//
// The page's module scripts are the entry points; their facades keep their addresses, so the page and its inline
// scripts still import what they did. Code shared between entries goes into chunks, so each module still runs once.
// Screens imported on demand become chunks too. The two library files that set globals stay separate files at their
// own addresses. The original modules stay beside the bundles: the viewer imports them by address, and a page still open
// on an earlier release can load them after an update. The offline list and the release checksums name every bundle.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, posix, relative, resolve, sep } from "node:path";
import { replaceListedHash } from "./offline-list.mjs";

// The first line of every generated file. tools/check_app reads it to know which files in a release were generated.
export const BUNDLE_BANNER = "// Start-up bundle, generated at build time from the release's checked modules.";
const LIBRARY = /\/lib\/(engine-wire|msgpack\.min)\.js$/;
// Stands for the release's lib/ folder until each output's own relative address to it is known.
const LIBRARY_MARK = "pajaritos-release-lib:";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

// The release modules the page loads first: module script sources and the static imports of inline module scripts.
function pageEntries(page, prefix) {
  const entries = new Set();
  for (const [, attributes, body] of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\btype\s*=\s*["']?module/i.test(attributes)) continue;
    const source = attributes.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1];
    const addresses = source
      ? [source]
      : [...body.matchAll(/\bimport\s+(?:[^"'();]*?\bfrom\s*)?["']([^"']+)["']/g)].map((m) => m[1]);
    for (const address of addresses) {
      const path = address.replace(/^\.\//, "");
      if (path.startsWith(prefix + "js/")) entries.add(path);
    }
  }
  return [...entries];
}

// Every output an entry needs before it runs: its static imports, transitively, including the library files.
function staticClosure(outputs, entries, prefix) {
  const needed = new Set();
  const visit = (path) => {
    if (needed.has(path)) return;
    needed.add(path);
    for (const item of outputs[path]?.imports || []) {
      if (item.kind !== "import-statement") continue;
      if (item.external) needed.add(prefix + "lib/" + item.path.slice(LIBRARY_MARK.length));
      else visit(item.path);
    }
  };
  entries.forEach(visit);
  return [...needed];
}

/** Bundles the release under `prefix` (for example "v150/") inside the built app folder. Resolves with the written files. */
export async function bundleStartup(app, prefix) {
  const read = (path) => readFileSync(join(app, path), "utf8");
  let page = read("index.html");
  const entries = pageEntries(page, prefix);
  if (!entries.includes(prefix + "js/main.js")) throw new Error("The page does not load " + prefix + "js/main.js");
  // esbuild reports paths from the real folder, which differs when the folder is reached through a link.
  const base = realpathSync(resolve(app));
  const root = join(base, prefix);
  // Loaded here so that a build without a versioned release needs no installed package.
  const { build } = await import("esbuild");
  const result = await build({
    absWorkingDir: base,
    entryPoints: entries,
    outdir: root,
    outbase: root,
    entryNames: "[dir]/[name]",
    chunkNames: "js/chunks/[name]-[hash]",
    bundle: true,
    splitting: true,
    format: "esm",
    // The modules already run in the browsers the app supports; the bundle keeps their code as written.
    target: "esnext",
    charset: "utf8",
    banner: { js: BUNDLE_BANNER },
    allowOverwrite: true,
    metafile: true,
    logLevel: "error",
    plugins: [
      {
        name: "release-libraries",
        setup(build) {
          build.onResolve({ filter: LIBRARY }, (args) => ({
            path: LIBRARY_MARK + args.path.match(LIBRARY)[0].slice("/lib/".length),
            external: true,
          }));
        },
      },
    ],
  });
  const local = (path) => relative(base, resolve(base, path)).split(sep).join("/");
  const outputs = Object.fromEntries(
    Object.entries(result.metafile.outputs).map(([path, output]) => [
      local(path),
      {
        ...output,
        imports: output.imports.map((item) => (item.external ? item : { ...item, path: local(item.path) })),
      },
    ]),
  );
  const written = Object.keys(outputs).filter((path) => path.endsWith(".js"));
  for (const path of written) {
    const lib = posix.relative(posix.dirname(path), prefix + "lib") + "/";
    const text = read(path).replaceAll(LIBRARY_MARK, lib.startsWith(".") ? lib : "./" + lib);
    writeFileSync(join(app, path), text);
  }

  // The page preloads exactly what its entries need before running, in place of the individual modules.
  const preloads = staticClosure(outputs, entries, prefix);
  const links = [...page.matchAll(/[ \t]*<link rel="modulepreload" href="([^"]+)" \/>\n/g)];
  if (!links.length) throw new Error("The page has no module preloads to replace");
  const indent = links[0][0].match(/^[ \t]*/)[0];
  const block = preloads.map((path) => `${indent}<link rel="modulepreload" href="${path}" />\n`).join("");
  page =
    page.slice(0, links[0].index) +
    block +
    page.slice(links[0].index).replace(/[ \t]*<link rel="modulepreload" href="[^"]+" \/>\n/g, "");
  writeFileSync(join(app, "index.html"), page);

  // The offline list and the checksums name the final bytes of every bundle and of the page.
  let worker = read("sw.js");
  const added = [];
  for (const path of written) {
    const digest = hash(readFileSync(join(app, path)));
    const replaced = replaceListedHash(worker, path, digest);
    if (replaced) worker = replaced;
    else added.push(`  ${JSON.stringify([path, digest])},\n`);
  }
  if (!worker.includes("const CORE = [\n")) throw new Error("Missing service worker list CORE");
  worker = worker.replace("const CORE = [\n", () => "const CORE = [\n" + added.join(""));
  const pageDigest = hash(Buffer.from(page));
  for (const path of ["./", "index.html"]) {
    const replaced = replaceListedHash(worker, path, pageDigest);
    if (!replaced) throw new Error("The offline list does not name " + path);
    worker = replaced;
  }
  writeFileSync(join(app, "sw.js"), worker);
  const checksumsFile = prefix + "checksums.json";
  const checksums = new Map(JSON.parse(read(checksumsFile)));
  for (const path of written) checksums.set(path, hash(readFileSync(join(app, path))));
  writeFileSync(join(app, checksumsFile), JSON.stringify([...checksums]) + "\n");
  return written;
}
