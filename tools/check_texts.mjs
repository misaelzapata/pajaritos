#!/usr/bin/env node
// Checks the app's on-screen texts: all language tables hold the same keys, every key is used, and every message
// renders in every language.
//
//   node tools/check_texts.mjs [app folder]
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { pathToFileURL } from "node:url";
import { parse as parseJavaScript } from "acorn";
import { parse as parseHtml } from "parse5";

import { checkTranslations, forms, LANGUAGES, slots } from "./check_translations.mjs";

const LEGACY_LANGUAGES = ["es", "en"];
const SAMPLES = [0, 1, 2, 5, 21, 1000000];
const ID = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)+$/;
const AREAS = new Set([
  "header",
  "tabs",
  "watch",
  "status",
  "badge",
  "box",
  "cameraError",
  "multivista",
  "photo",
  "visits",
  "save",
  "video",
  "summary",
  "settings",
  "finder",
  "species",
  "deviceTest",
  "stats",
  "danger",
  "update",
  "welcome",
  "tour",
  "install",
  "whatsNew",
  "error",
  "unit",
  "list",
  "storage",
  "startup",
]);
const attributes = new Set(["aria-label", "title", "placeholder"]);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== "string") return;
  visit(node, parent);
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach((item) => walk(item, visit, node));
    else if (child && typeof child.type === "string") walk(child, visit, node);
  }
}

function filesBelow(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    return entry.isDirectory() ? filesBelow(file) : [file];
  });
}

export function readTable(file) {
  const source = fs.readFileSync(file, "utf8");
  const program = parseJavaScript(source, { ecmaVersion: 2021, sourceType: "module" });
  if (program.body.length !== 1 || program.body[0].type !== "ExportDefaultDeclaration") {
    throw new Error(`${file}: expected only a default JSON object export`);
  }
  const expression = program.body[0].declaration;
  const table = JSON.parse(source.slice(expression.start, expression.end));
  if (!table || Array.isArray(table) || typeof table !== "object") throw new Error(`${file}: expected a JSON object`);
  return table;
}

function references(app, tables, faults) {
  const used = new Set();
  const known = new Set(Object.keys(tables.es));
  const prefixes = new Set([...AREAS, ...[...known].map((id) => id.split(".")[0])]);
  const add = (id, where) => {
    used.add(id);
    if (!known.has(id)) faults.push(`${where}: missing message ${id}`);
  };
  const inspectSource = (source, file, sourceType = "module", lineOffset = 0) => {
    const program = parseJavaScript(source, { ecmaVersion: 2021, sourceType, locations: true });
    walk(program, (node) => {
      if (node.type === "Literal" && typeof node.value === "string" && ID.test(node.value)) {
        if (prefixes.has(node.value.split(".")[0])) add(node.value, `${file}:${lineOffset + node.loc.start.line}`);
      }
      if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
      const index =
        node.callee.name === "showText" ? 1 : ["t", "msg", "has", "spanishText"].includes(node.callee.name) ? 0 : -1;
      if (index === -1) return;
      const checkArgument = (argument) => {
        if (argument?.type === "Literal" && typeof argument.value === "string" && argument.value !== "") {
          if (!known.has(argument.value))
            faults.push(
              `${file}:${lineOffset + node.loc.start.line}: ${node.callee.name} has an unknown ID ${JSON.stringify(argument.value)}`,
            );
        } else if (argument?.type === "ConditionalExpression") {
          checkArgument(argument.consequent);
          checkArgument(argument.alternate);
        } else if (argument?.type === "ArrayExpression") {
          argument.elements.forEach(checkArgument);
        } else if (
          argument?.type === "TemplateLiteral" &&
          argument.quasis.some((part) => /[^\x00-\x7f]|\s/.test(part.value.cooked))
        ) {
          faults.push(`${file}:${lineOffset + node.loc.start.line}: ${node.callee.name} still builds source text`);
        }
      };
      checkArgument(node.arguments[index]);
    });
  };
  // the app's modules, and Multivista's page's own (app/multivista/js), which use the app's texts too
  const sources = [path.join(app, "js"), path.join(app, "multivista", "js")].filter((folder) => fs.existsSync(folder));
  for (const file of sources.flatMap(filesBelow).filter((file) => file.endsWith(".js"))) {
    inspectSource(fs.readFileSync(file, "utf8"), file);
  }
  const html = fs.readFileSync(path.join(app, "index.html"), "utf8");
  const inspectInline = (node) => {
    const attrs = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
    if (
      node.tagName === "script" &&
      !own(attrs, "src") &&
      (!attrs.type || /^(module|text\/javascript|application\/javascript)$/.test(attrs.type))
    ) {
      const source = (node.childNodes ?? []).map((child) => child.value ?? "").join("");
      inspectSource(
        source,
        "index.html",
        attrs.type === "module" ? "module" : "script",
        (node.sourceCodeLocation?.startTag.endLine ?? 1) - 1,
      );
    }
    for (const child of node.childNodes ?? []) inspectInline(child);
  };
  inspectInline(parseHtml(html, { sourceCodeLocationInfo: true }));
  for (const match of html.matchAll(/\{\{([a-zA-Z0-9.]+)\}\}/g)) add(match[1], "index.html");
  for (const id of known) if (!used.has(id)) faults.push(`unused message ${id}`);
  return used;
}

function sampleValues(entry, n, nested) {
  const values = { n };
  for (const name of new Set(Object.values(forms(entry)).flatMap(slots))) {
    values[name] = name === "n" ? n : (nested ?? `sample_${name}`);
  }
  return values;
}

function renderTables(tables, runtime, faults) {
  let renders = 0;
  const leafId = Object.keys(tables.es).find((id) => typeof tables.es[id] === "string" && !slots(tables.es[id]).length);
  for (const language of LANGUAGES) {
    runtime.setLanguage(language);
    for (const [id, entry] of Object.entries(tables[language])) {
      const numbers = [
        ...new Set([
          ...SAMPLES,
          ...Object.keys(forms(entry))
            .filter((form) => form.startsWith("="))
            .map((form) => +form.slice(1)),
        ]),
      ];
      for (const n of numbers) {
        const values = sampleValues(entry, n);
        let chosen =
          typeof entry === "string"
            ? entry
            : (entry[`=${n}`] ?? entry[new Intl.PluralRules(language).select(n)] ?? entry.other);
        const expected = chosen.replace(/\{(\w+)\}/g, (all, key) => (own(values, key) ? values[key] : all));
        const actual = runtime.t(id, values);
        renders += 1;
        if (actual !== expected)
          faults.push(
            `${language}:${id} at n=${n}: rendered ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
          );
        if (/\{(?:#|\w+)\}/.test(actual)) faults.push(`${language}:${id}: unfilled placeholder`);
        if (leafId && slots(chosen).some((name) => name !== "n")) {
          const nestedValues = sampleValues(entry, n, runtime.msg(leafId));
          const nestedExpected = chosen.replace(/\{(\w+)\}/g, (all, key) => (key === "n" ? n : runtime.t(leafId)));
          const nestedActual = runtime.t(id, nestedValues);
          renders += 1;
          if (nestedActual !== nestedExpected) faults.push(`${language}:${id}: nested message did not resolve`);
        }
      }
    }
  }
  runtime.setLanguage("es");
  return renders;
}

function validateTables(tables, faults) {
  checkTranslations(tables, faults);
  for (const id of new Set(Object.values(tables).flatMap(Object.keys))) {
    if (!ID.test(id)) faults.push(`invalid message ID ${id}`);
    for (const language of LANGUAGES) {
      const entry = tables[language][id];
      if (entry === undefined) continue;
      if (
        typeof entry !== "string" &&
        (!entry || Array.isArray(entry) || typeof entry !== "object" || typeof entry.other !== "string")
      ) {
        faults.push(`${language}:${id}: expected text or plural forms with other`);
        continue;
      }
      for (const [form, text] of Object.entries(forms(entry))) {
        if (typeof text !== "string" || /\{#\}/.test(text))
          faults.push(`${language}:${id}:${form}: expected text with named placeholders`);
        if (typeof entry !== "string" && !/^(zero|one|two|few|many|other|=-?\d+(?:\.\d+)?)$/.test(form))
          faults.push(`${language}:${id}: invalid plural form ${form}`);
      }
    }
  }
}

function staticTexts(app, translate) {
  const result = [];
  const visit = (node) => {
    if (["script", "style", "svg"].includes(node.tagName)) return;
    if (node.nodeName === "#text" && node.value.trim()) {
      result.push(["text", translate(node.value.trim()).replace(/\s+/g, " ")]);
    }
    for (const attribute of node.attrs ?? []) {
      if (attributes.has(attribute.name)) result.push([attribute.name, translate(attribute.value)]);
    }
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(parseHtml(fs.readFileSync(path.join(app, "index.html"), "utf8")));
  return result;
}

function baselineSources(before) {
  const literals = new Set();
  for (const file of filesBelow(path.join(before, "js")).filter((file) => file.endsWith(".js"))) {
    let source = fs.readFileSync(file, "utf8");
    const program = parseJavaScript(source, { ecmaVersion: 2021, sourceType: "module" });
    const dictionary = program.body.find(
      (node) => node.type === "FunctionDeclaration" && node.id.name === "englishDictionary",
    );
    if (dictionary) source = source.slice(0, dictionary.start) + source.slice(dictionary.end);
    walk(parseJavaScript(source, { ecmaVersion: 2021, sourceType: "module" }), (node) => {
      if (node.type === "Literal" && typeof node.value === "string") literals.add(node.value);
      if (node.type === "TemplateLiteral") literals.add(node.quasis.map((part) => part.value.cooked).join("{#}"));
    });
  }
  for (const [, text] of staticTexts(before, (text) => text)) literals.add(text);
  return literals;
}

function legacyDictionary(before) {
  const source = fs.readFileSync(path.join(before, "js/i18n/i18n.js"), "utf8");
  const program = parseJavaScript(source, { ecmaVersion: 2021, sourceType: "module" });
  const declaration = program.body.find(
    (node) => node.type === "FunctionDeclaration" && node.id.name === "englishDictionary",
  );
  if (!declaration) throw new Error("Baseline has no englishDictionary function");
  return vm.runInNewContext(`(${source.slice(declaration.start, declaration.end)})()`, {}, { timeout: 1000 });
}

function oldRender(source, english, language, numbers, values) {
  let cursor = 0;
  const numbered = source.replace(/\{#\}/g, () => numbers[cursor++]);
  let text = language === "en" ? english : source;
  cursor = 0;
  text = text.replace(/\{#\}/g, () => numbers[cursor++]);
  return { text: text.replace(/\{(\w+)\}/g, (all, key) => (own(values, key) ? values[key] : all)), source: numbered };
}

function caseValue(runtime, value, values) {
  if (!value || typeof value !== "object") return value;
  if (own(value, "$value")) return values[value.$value];
  if (own(value, "messageId")) {
    return runtime.msg(
      value.messageId,
      Object.fromEntries(
        Object.entries(value.values ?? {}).map(([key, nested]) => [key, caseValue(runtime, nested, values)]),
      ),
    );
  }
  throw new Error("Invalid baseline message value");
}

function renderCase(runtime, descriptor, values) {
  if (typeof descriptor === "string") return runtime.t(descriptor, values);
  if (Array.isArray(descriptor))
    return descriptor.map((part) => (typeof part === "string" ? part : renderCase(runtime, part, values))).join("");
  const parameters = { ...values };
  for (const [key, value] of Object.entries(descriptor.values ?? {}))
    parameters[key] = caseValue(runtime, value, values);
  for (const [key, from] of Object.entries(descriptor.rename ?? {})) parameters[key] = values[from];
  return runtime.t(descriptor.id, parameters);
}

function compareLegacy(before, app, mappingFile, tables, runtime, faults) {
  const dictionary = legacyDictionary(before);
  const mapping = JSON.parse(fs.readFileSync(mappingFile, "utf8"));
  const beforeLiterals = baselineSources(before);
  let compared = 0;
  let unused = 0;
  for (const [source, english] of Object.entries(dictionary)) {
    const entry = mapping[source];
    if (!entry) {
      faults.push(`baseline text has no mapping: ${JSON.stringify(source)}`);
      continue;
    }
    if (
      entry.samples !== undefined &&
      (!Array.isArray(entry.samples) ||
        !entry.samples.length ||
        entry.samples.some((n) => typeof n !== "number" || !Number.isFinite(n)) ||
        !entry.reason)
    ) {
      faults.push(`baseline text has invalid or unexplained sample bounds: ${JSON.stringify(source)}`);
      continue;
    }
    if (entry.unusedBefore) {
      if (!entry.reason) faults.push(`baseline unused text has no reason: ${JSON.stringify(source)}`);
      if (beforeLiterals.has(source)) faults.push(`baseline marks referenced text unused: ${JSON.stringify(source)}`);
      else unused += 1;
      continue;
    }
    const descriptor =
      entry.render ??
      (entry.replacement ? entry.replacement : { id: entry.id, values: entry.values, rename: entry.rename });
    const namedSlots = [...source.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
    for (const n of entry.samples ?? [0, 1, 2, 5, 21]) {
      const numbers = Array.from({ length: Math.max(4, entry.slots?.length ?? 0) }, (_, index) => String(n + index));
      const values = Object.fromEntries(namedSlots.map((name) => [name, `sample_${name}`]));
      for (const [index, slot] of (entry.slots ?? []).entries()) values[slot] = numbers[index];
      for (const [slot, from] of Object.entries(entry.slotAliases ?? {})) values[slot] = values[from];
      const sourceNumbers = (entry.slots ?? []).map((slot) => values[slot]);
      const numberCount = (source.match(/\{#\}/g) ?? []).length;
      for (const language of LEGACY_LANGUAGES) {
        runtime.setLanguage(language);
        const expected = oldRender(source, english, language, sourceNumbers.slice(0, numberCount), values).text;
        try {
          const actual = renderCase(runtime, descriptor, values);
          compared += 1;
          if (actual !== expected)
            faults.push(
              `baseline ${language}:${entry.id} n=${n}: ${JSON.stringify(actual)} differs from ${JSON.stringify(expected)}`,
            );
        } catch (error) {
          faults.push(`baseline ${language}:${entry.id}: ${error.message}`);
        }
      }
    }
  }
  let staticCompared = 0;
  let normalizedBaselineTexts = 0;
  for (const language of LEGACY_LANGUAGES) {
    runtime.setLanguage(language);
    const expected = staticTexts(before, (text) => {
      if (language !== "en") return text;
      if (own(dictionary, text)) return dictionary[text];
      const normalized = text.replace(/\s+/g, " ");
      if (own(dictionary, normalized)) {
        normalizedBaselineTexts += 1;
        return dictionary[normalized];
      }
      return text;
    });
    const actual = staticTexts(app, (text) => text.replace(/\{\{([a-zA-Z0-9.]+)\}\}/g, (all, id) => runtime.t(id)));
    if (expected.length !== actual.length)
      faults.push(
        `baseline ${language}: static text/attribute counts differ (${expected.length} and ${actual.length})`,
      );
    for (let index = 0; index < Math.min(expected.length, actual.length); index += 1) {
      staticCompared += 1;
      if (!equal(expected[index], actual[index]))
        faults.push(
          `baseline ${language}: static text/attribute ${index}: ${JSON.stringify(actual[index])} differs from ${JSON.stringify(expected[index])}`,
        );
    }
  }
  runtime.setLanguage("es");
  return { compared, unused, staticCompared, normalizedBaselineTexts };
}

export async function checkTexts(appFolder = "app", options = {}) {
  const app = path.resolve(appFolder);
  const faults = [];
  const tables = Object.fromEntries(
    LANGUAGES.map((language) => [language, readTable(path.join(app, `locales/${language}.js`))]),
  );
  validateTables(tables, faults);
  const used = references(app, tables, faults);
  if (faults.length) return { faults, keys: Object.keys(tables.es).length, references: used.size, renders: 0 };
  const runtime = await import(pathToFileURL(path.join(app, "js/i18n/i18n.js")).href);
  const renders = renderTables(tables, runtime, faults);
  const baseline = options.before
    ? compareLegacy(
        path.resolve(options.before),
        app,
        options.mapFile ?? path.resolve(options.before, "../../text-map.json"),
        tables,
        runtime,
        faults,
      )
    : null;
  return { faults, keys: Object.keys(tables.es).length, references: used.size, renders, baseline };
}

async function main(args) {
  let app = "app";
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--before") options.before = args[++index];
    else if (args[index] === "--map") options.mapFile = args[++index];
    else if (args[index].startsWith("-")) throw new Error(`Unknown option ${args[index]}`);
    else app = args[index];
  }
  const result = await checkTexts(app, options);
  if (result.faults.length) {
    result.faults.forEach((fault) => console.error(fault));
    console.error(`RESULT: FAIL; ${result.faults.length} faults`);
    return 1;
  }
  console.log(
    `RESULT: PASS; ${result.keys} keys, ${result.references} references, ${result.renders} renders, no missing or unused keys${result.baseline ? `; ${result.baseline.compared} baseline renders, ${result.baseline.staticCompared} static text/attribute comparisons, ${result.baseline.unused} entries explicitly unused before, ${result.baseline.normalizedBaselineTexts} baseline English lookups normalized across whitespace` : ""}`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(`RESULT: FAIL; ${error.message}`);
    process.exitCode = 1;
  }
}
