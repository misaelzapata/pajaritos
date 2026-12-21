#!/usr/bin/env node
// Technical names are checked separately from visible translations and compatibility data.
//
//   node tools/check_spanish.mjs [--app <folder>] [--json]
//
// It reads the app (app/ or --app) and this repository's tools/, docs/ and tests/: every file and folder name, their
// code (JavaScript, JSON, HTML, CSS, Python and shell) and the technical parts of their Markdown
// (code and link targets). The allowlists give the reason a name keeps its Spanish spelling. Paths are relative
// to the app folder for the app's files and to the repository for tools/, docs/ and tests/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { markdownCode } from "./check_spanish/markdown_code.mjs";
import { pythonNames } from "./check_spanish/python_names.mjs";
import { shellNames } from "./check_spanish/shell_names.mjs";

const require = createRequire(new URL("./package.json", import.meta.url));
const { parse } = require("acorn");
const parse5 = await import("parse5");
const postcss = require("postcss");
const selectorParser = require("postcss-selector-parser");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_ALLOWLIST = path.join(ROOT, "tools/check_spanish_allowlist.json");
const PRIVATE_ALLOWLIST = path.join(ROOT, "tools/check_spanish_allowlist_private.json");
const REPOSITORY_FOLDERS = ["tools", "docs", "tests"];
// Installed packages and Python bytecode are made by tools, not written in this repository.
const GENERATED_FOLDERS = new Set(["node_modules", "__pycache__"]);
// Browser checks write these gitignored outputs rather than repository source.
const GENERATED_REPOSITORY_PATHS = new Set(["tests/e2e/out", "tests/e2e/fixtures"]);
const fold = (value) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (value) =>
  value
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .match(/[\p{L}\p{N}]+/gu) || [];

// The Spanish words that technical names are checked against (see the file's "about").
export function spanishLexicon(file = path.join(ROOT, "tools/check_spanish/lexicon.json")) {
  const { words: entries } = JSON.parse(fs.readFileSync(file, "utf8"));
  return new Set(entries.filter((word) => word.length > 1).map(fold));
}
const patterns = new Map();
function glob(pattern, name) {
  if (patterns.has(pattern)) return patterns.get(pattern).test(name);
  const expression = pattern
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((piece) => piece.replace(/[|\\{}()[\]^$+?.]/g, "\\$&"))
        .join("[^/]*"),
    )
    .join(".*");
  const compiled = new RegExp("^" + expression + "$", "u");
  patterns.set(pattern, compiled);
  return compiled.test(name);
}
function loadAllowlist(file) {
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const entry of [...list.entries, ...list.excludedSources]) {
    if (!entry.reason || !entry.path) throw new Error("Every allow-list entry needs a path and reason");
  }
  return list;
}
function loadDefaultAllowlist() {
  const list = loadAllowlist(DEFAULT_ALLOWLIST);
  if (fs.existsSync(PRIVATE_ALLOWLIST)) {
    const development = loadAllowlist(PRIVATE_ALLOWLIST);
    list.entries.push(...development.entries);
    list.excludedSources.push(...development.excludedSources);
  }
  return list;
}
function walkFiles(folder, prefix = "", repositoryPrefix = "") {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => !(entry.isDirectory() && GENERATED_FOLDERS.has(entry.name)))
    .flatMap((entry) => {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (repositoryPrefix && entry.isDirectory() && GENERATED_REPOSITORY_PATHS.has(repositoryPrefix + relative))
        return [];
      return entry.isDirectory() ? walkFiles(path.join(folder, entry.name), relative, repositoryPrefix) : [relative];
    })
    .sort();
}
// The app's files, named relative to the app folder.
export function checkSpanish(appDirectory = path.join(ROOT, "app"), options = {}) {
  const scan = createScan(options);
  scan.folder(appDirectory, "");
  return scan.result();
}
// The tools/, docs/ and tests/ folders of a repository, named relative to it.
export function checkRepository(rootDirectory = ROOT, options = {}) {
  const scan = createScan(options);
  for (const name of REPOSITORY_FOLDERS) scan.folder(path.join(rootDirectory, name), `${name}/`);
  return scan.result();
}
function createScan(options) {
  const allowlist =
    options.allowlist || (options.allowlistPath ? loadAllowlist(options.allowlistPath) : loadDefaultAllowlist());
  const lexicon = options.lexicon || spanishLexicon();
  const findings = [],
    allowed = [],
    checked = [];
  const entriesByFile = new Map();
  function entriesFor(file) {
    if (!entriesByFile.has(file))
      entriesByFile.set(
        file,
        allowlist.entries.filter((entry) => glob(entry.path, file)),
      );
    return entriesByFile.get(file);
  }
  function candidate(file, kind, value, location, context = "") {
    if (!value || typeof value !== "string") return;
    const pieces = new Set([fold(value), ...words(value).map(fold)]);
    const hits = [...pieces].filter((word) => lexicon.has(word));
    if (!hits.length) return;
    const explained = hits.map((hit) =>
      entriesFor(file).find(
        (entry) =>
          (!entry.kinds || entry.kinds.includes(kind)) &&
          (!entry.context || entry.context === context) &&
          (entry.value === value || entry.values?.includes(value) || (entry.words && entry.words.includes(hit))),
      ),
    );
    const finding = {
      file,
      kind,
      value,
      line: location?.line || 1,
      column: (location?.column || 0) + 1,
      hits,
      context,
    };
    if (explained.every(Boolean))
      allowed.push({ ...finding, reason: [...new Set(explained.map((entry) => entry.reason))].join("; ") });
    else findings.push({ ...finding, hits: hits.filter((hit, index) => !explained[index]) });
  }
  function javascript(file, source, lineOffset = 0) {
    const ast = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true });
    const localized =
      /^locales\/(es|en|ja(?:-birds|-credits|-display)?|pt(?:-birds|-credits)?)\.js$/.test(file) ||
      allowlist.excludedSources.some((entry) => entry.translatedValuesOnly && glob(entry.path, file));
    function visit(node, parent, key) {
      if (!node || typeof node !== "object") return;
      const location = node.loc && { line: node.loc.start.line + lineOffset, column: node.loc.start.column };
      if (["Identifier", "PrivateIdentifier"].includes(node.type)) {
        const isProperty =
          (parent?.type === "MemberExpression" && key === "property" && !parent.computed) ||
          (["Property", "MethodDefinition", "PropertyDefinition"].includes(parent?.type) &&
            key === "key" &&
            !parent.computed);
        candidate(file, isProperty ? "property" : "identifier", node.name, location);
      }
      if (node.type === "Literal" && typeof node.value === "string") {
        const isKey = parent?.type === "Property" && key === "key";
        const localeValue = localized && parent?.type === "Property" && key === "value";
        if (!localeValue) candidate(file, isKey ? "property" : "string", node.value, location);
      }
      if (node.type === "TemplateElement") candidate(file, "string", node.value.cooked || node.value.raw, location);
      for (const [childKey, child] of Object.entries(node)) {
        if (["loc", "start", "end"].includes(childKey)) continue;
        if (Array.isArray(child)) for (const item of child) visit(item, node, childKey);
        else if (child && typeof child === "object") visit(child, node, childKey);
      }
    }
    visit(ast);
  }
  function html(file, source) {
    const document = parse5.parse(source, { sourceCodeLocationInfo: true });
    function visit(node) {
      for (const attribute of node.attrs || []) {
        const location = node.sourceCodeLocation?.attrs?.[attribute.name];
        const at = { line: location?.startLine || 1, column: (location?.startCol || 1) - 1 };
        if (["class", "id"].includes(attribute.name)) candidate(file, "selector", attribute.value, at);
        else if (/^on/i.test(attribute.name))
          javascript(file, `function inlineHandler(event) {${attribute.value}\n}`, at.line - 1);
        else if (attribute.name === "style") css(file, `*{${attribute.value}}`);
        else if (
          [
            "src",
            "href",
            "poster",
            "for",
            "name",
            "value",
            "type",
            "role",
            "aria-controls",
            "aria-labelledby",
            "aria-describedby",
          ].includes(attribute.name) ||
          attribute.name.startsWith("data-")
        )
          candidate(file, "string", attribute.value, at);
        if (attribute.name.startsWith("data-")) candidate(file, "property", attribute.name, at);
      }
      if (node.tagName === "script" && !(node.attrs || []).some((attribute) => attribute.name === "src")) {
        const text = (node.childNodes || []).map((child) => child.value || "").join("");
        const type = node.attrs?.find((attribute) => attribute.name === "type")?.value;
        if (type === "application/ld+json") json(file, text, true);
        else if (text.trim()) javascript(file, text, (node.sourceCodeLocation?.startTag?.endLine || 1) - 1);
      }
      if (node.tagName === "style") css(file, (node.childNodes || []).map((child) => child.value || "").join(""));
      for (const child of node.childNodes || []) visit(child);
      if (node.content) visit(node.content);
    }
    visit(document);
  }
  function css(file, source) {
    const tree = postcss.parse(source, { from: file });
    tree.walkRules((rule) =>
      selectorParser((selectors) =>
        selectors.walk((node) => {
          if (["class", "id"].includes(node.type)) candidate(file, "selector", node.value, rule.source?.start);
          if (node.type === "attribute" && node.value) candidate(file, "selector", node.value, rule.source?.start);
        }),
      ).processSync(rule.selector),
    );
    tree.walkAtRules((rule) => {
      // At-rule conditions can contain selectors nested inside arbitrary functions or scope parentheses.
      for (const match of rule.params.matchAll(
        /([.#])((?:\\[0-9a-fA-F]{1,6}\s?|\\[^\r\n]|[-_\p{L}])(?:\\[0-9a-fA-F]{1,6}\s?|\\[^\r\n]|[-_\p{L}\p{N}])*)/gu,
      )) {
        selectorParser((selectors) =>
          selectors.walk((node) => {
            if (["class", "id"].includes(node.type)) candidate(file, "selector", node.value, rule.source?.start);
          }),
        ).processSync(match[0]);
      }
      if (["keyframes", "-webkit-keyframes"].includes(rule.name))
        candidate(file, "identifier", rule.params, rule.source?.start);
      if (rule.name === "import") candidate(file, "string", rule.params, rule.source?.start);
    });
    tree.walkDecls((declaration) => {
      if (declaration.prop.startsWith("--")) candidate(file, "property", declaration.prop, declaration.source?.start);
      if (["animation", "animation-name"].includes(declaration.prop))
        candidate(file, "identifier", declaration.value, declaration.source?.start);
      for (const match of declaration.value.matchAll(/url\(["']?([^"')]+)["']?\)/g))
        candidate(file, "string", match[1], declaration.source?.start);
    });
  }
  function json(file, source, structuredData = false) {
    const tree = JSON.parse(source);
    const localized = structuredData || /^manifest(?:\.[a-z]{2,3})?\.json$/.test(file);
    function visit(value, pointer = "") {
      if (Array.isArray(value)) return value.forEach((item, index) => visit(item, `${pointer}/${index}`));
      if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
          candidate(file, "property", key, null, pointer);
          // Names and descriptions in install manifests and JSON-LD are translated copy.
          if (localized && typeof child === "string" && ["name", "short_name", "description"].includes(key)) continue;
          visit(child, `${pointer}/${key}`);
        }
      } else if (typeof value === "string") candidate(file, "string", value, null, pointer);
    }
    visit(tree);
  }
  function scriptNames(file, names) {
    for (const { name, line, column } of names) candidate(file, "identifier", name, { line, column });
  }
  function markdown(file, source) {
    for (const { value, line, column } of markdownCode(source)) candidate(file, "code", value, { line, column });
  }
  const readers = [
    [/\.(?:js|mjs)$/, javascript],
    [/\.(?:html|svg)$/, html],
    [/\.css$/, css],
    [/\.json$/, json],
    [/\.py$/, (file, source) => scriptNames(file, pythonNames(source))],
    [/\.sh$/, (file, source) => scriptNames(file, shellNames(source))],
    [/\.md$/, markdown],
  ];
  function folder(directory, prefix) {
    for (const relative of walkFiles(directory, "", prefix)) {
      const file = prefix + relative;
      candidate(file, "filename", file, null);
      const exclusion = allowlist.excludedSources.find(
        (entry) => !entry.translatedValuesOnly && glob(entry.path, file),
      );
      if (exclusion) {
        if (exclusion.sha256) {
          const digest = createHash("sha256")
            .update(fs.readFileSync(path.join(directory, relative)))
            .digest("hex");
          if (digest !== exclusion.sha256)
            findings.push({
              file,
              kind: "distribution",
              value: "Excluded distribution bytes changed; review the source and its digest",
              line: 1,
              column: 1,
              hits: [],
            });
        }
        continue;
      }
      checked.push(file);
      const reader = readers.find(([pattern]) => pattern.test(file))?.[1];
      if (!reader) continue;
      try {
        reader(file, fs.readFileSync(path.join(directory, relative), "utf8"));
      } catch (error) {
        findings.push({ file, kind: "parse", value: error.message, line: 1, column: 1, hits: [] });
      }
    }
  }
  return { folder, result: () => ({ findings, allowed, checked, lexiconSize: lexicon.size }) };
}
function main(args) {
  let appDirectory = path.join(ROOT, "app"),
    jsonOutput = false;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--app" && args[index + 1]) appDirectory = path.resolve(args[++index]);
    else if (args[index] === "--json") jsonOutput = true;
    else throw new Error("usage: node tools/check_spanish.mjs [--app <folder>] [--json]");
  }
  const shared = { allowlist: loadDefaultAllowlist(), lexicon: spanishLexicon() };
  const app = checkSpanish(appDirectory, shared),
    repository = checkRepository(ROOT, shared);
  const result = {
    findings: [...app.findings, ...repository.findings],
    allowed: [...app.allowed, ...repository.allowed],
    checked: [...app.checked, ...repository.checked],
    lexiconSize: app.lexiconSize,
  };
  if (jsonOutput) console.log(JSON.stringify(result, null, 2));
  else {
    for (const finding of result.findings)
      console.log(
        `${finding.file}:${finding.line}:${finding.column} ${finding.kind} ${JSON.stringify(finding.value)} (${finding.hits.join(", ")})`,
      );
    console.log(
      `check_spanish: ${result.findings.length ? "FAILED" : "passed"}; ${result.findings.length} unexplained hits, ${result.allowed.length} explained hits, ${result.lexiconSize} reviewed terms`,
    );
  }
  return result.findings.length ? 1 : 0;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
