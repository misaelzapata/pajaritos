#!/usr/bin/env node
// Checks the words of the text a person outside the project reads, by the mechanical rules of public text (AGENTS.md,
// «Public text»; the rules are tools/check_wording/rules.mjs): the app's screens and credits, the top-level documents,
// docs/, the model cards and the landing page and, in the development repository, the private apps' screens and store
// texts (tools/check_wording_allowlist_private.json names them). tools/check_wording_allowlist.json gives the reason
// each exception stays; an exception that no longer matches anything is a fault too.
//
//   node tools/check_wording.mjs [repository folder]
//
// It ends with status 0 when nothing is found and 1 when something is, after one line per finding.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RULES } from "./check_wording/rules.mjs";
import { readableLines } from "./check_wording/text_lines.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST = "tools/check_wording_allowlist.json";
const PRIVATE_ALLOWLIST = "tools/check_wording_allowlist_private.json";
// Installed packages are not written in this repository.
const SKIPPED_FOLDERS = new Set(["node_modules", ".git"]);
// How much of a line a finding shows around the words it found.
const AROUND = 40;

// The public text, by kind: what an app shows ("screen") and what is read about it ("document").
export const PUBLIC_SOURCES = [
  { path: "app/locales/*.js", kind: "screen" },
  { path: "app/index.html", kind: "screen" },
  { path: "app/licencias.html", kind: "screen" },
  { path: "app/manifest.json", kind: "screen" },
  { path: "landing/site/**.html", kind: "screen" },
  { path: "landing/locales/*.json", kind: "screen" },
  { path: "*.md", kind: "document" },
  // The release guide stays in the development repository: make_public_snapshot.sh leaves it out.
  { path: "docs/*.md", kind: "document", except: ["docs/PUBLISHING.md"] },
  { path: "models/**.md", kind: "document" },
  { path: "models/names.json", kind: "document" },
  { path: "landing/README.md", kind: "document" },
  { path: "tests/**README.md", kind: "document" },
  { path: "tools/vendor/README.md", kind: "document" },
];

function globPattern(pattern) {
  const expression = pattern
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((piece) => piece.replace(/[|\\{}()[\]^$+?.]/g, "\\$&"))
        .join("[^/]*"),
    )
    .join(".*");
  return new RegExp(`^${expression}$`, "u");
}

// The files in `folder` of `root`, and in its subfolders too when `recursive`.
function filesIn(root, folder, recursive) {
  const absolute = path.join(root, folder);
  if (!fs.existsSync(absolute)) return [];
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED_FOLDERS.has(entry.name)) return [];
    const relative = folder ? `${folder}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return recursive ? filesIn(root, relative, recursive) : [];
    return entry.isFile() ? [relative] : [];
  });
}

/** The files of `root` that `sources` name, each with its kind; a source that names no file is left out. */
export function sourceFiles(root, sources) {
  const files = new Map();
  for (const source of sources) {
    const fixed = source.path.split("*")[0];
    const folder = fixed.includes("/") ? fixed.slice(0, fixed.lastIndexOf("/")) : "";
    const matcher = globPattern(source.path);
    const below = source.path.includes("*") ? filesIn(root, folder, source.path.includes("**")) : [source.path];
    for (const file of below) {
      if (!matcher.test(file) || source.except?.includes(file) || files.has(file)) continue;
      if (fs.existsSync(path.join(root, file))) files.set(file, source.kind);
    }
  }
  return files;
}

function readAllowlist(file) {
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const entry of list.entries ?? []) {
    if (!entry.path || !entry.rule || !entry.text || !entry.reason)
      throw new Error(`${file}: every entry needs a path, a rule, a text and a reason`);
  }
  return { sources: list.sources ?? [], entries: list.entries ?? [] };
}

/** The sources and the exceptions of the repository at `root`: the public ones, plus the private ones when it has them. */
export function loadConfiguration(root) {
  const lists = [ALLOWLIST, PRIVATE_ALLOWLIST]
    .map((name) => path.join(root, name))
    .filter((file) => fs.existsSync(file))
    .map(readAllowlist);
  return {
    sources: [...PUBLIC_SOURCES, ...lists.flatMap((list) => list.sources)],
    entries: lists.flatMap((list) => list.entries),
  };
}

function excerpt(text, index, length) {
  const start = Math.max(0, index - AROUND);
  const end = Math.min(text.length, index + length + AROUND);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

/** Every finding in the files `configuration.sources` names under `root`, and every exception that matched nothing. */
export function checkWording(root = ROOT, configuration = loadConfiguration(root), rules = RULES) {
  const files = sourceFiles(root, configuration.sources);
  const entries = configuration.entries.map((entry) => ({ ...entry, matcher: globPattern(entry.path), used: false }));
  const findings = [];
  for (const [file, kind] of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    for (const { line, text, key } of readableLines(file, source)) {
      for (const rule of rules) {
        if (rule.files && !rule.files.test(file)) continue;
        if (rule.kinds && !rule.kinds.includes(kind)) continue;
        if (key !== undefined && rule.skipKeys?.test(key)) continue;
        const pattern = new RegExp(rule.pattern.source, rule.pattern.flags.replace("g", "") + "g");
        for (const match of text.matchAll(pattern)) {
          const allowed = entries.find(
            (entry) => entry.rule === rule.id && entry.matcher.test(file) && text.includes(entry.text),
          );
          if (allowed) {
            allowed.used = true;
            continue;
          }
          findings.push(`${file}:${line}: ${rule.id}, ${rule.what}: «${excerpt(text, match.index, match[0].length)}»`);
        }
      }
    }
  }
  const unused = entries
    .filter((entry) => !entry.used && [...files.keys()].some((file) => entry.matcher.test(file)))
    .map((entry) => `${entry.path}: the ${entry.rule} exception «${entry.text}» matches nothing any more`);
  return { files: files.size, findings: [...findings, ...unused] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(process.argv[2] ?? ROOT);
  try {
    const { files, findings } = checkWording(root);
    for (const finding of findings) console.error(finding);
    console.log(
      `check_wording: ${findings.length ? "FAILED" : "passed"}; ${files} files of public text, ${findings.length} findings`,
    );
    process.exitCode = findings.length ? 1 : 0;
  } catch (error) {
    console.error(`check_wording: FAILED; ${error.message}`);
    process.exitCode = 1;
  }
}
