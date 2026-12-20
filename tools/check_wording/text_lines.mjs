// The lines a person reads in a file, each with its line number, by the file's type: the prose of Markdown without its
// code, link targets and comments; the text and the read attributes of HTML; the lines of language tables, string
// resources and pages written in code, without their comments and with each text's key apart (the key is a name, not
// text, but says which text a line is).
import { createRequire } from "node:module";

const require = createRequire(new URL("../package.json", import.meta.url));
const { parse: parseHtml } = require("parse5");

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
// The HTML attributes a person reads or hears.
const READ_ATTRIBUTES = new Set(["alt", "title", "aria-label", "placeholder", "content"]);
// HTML elements whose content is not read as text.
const UNREAD_ELEMENTS = new Set(["script", "style", "svg", "template"]);

function markdownLines(source) {
  const lines = [];
  let fence = null;
  let comment = false;
  source.split("\n").forEach((raw, index) => {
    const opening = raw.match(FENCE);
    if (fence) {
      if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null;
      return;
    }
    if (opening) {
      fence = opening[1];
      return;
    }
    let text = raw;
    if (comment) {
      const end = text.indexOf("-->");
      if (end < 0) return;
      text = text.slice(end + 3);
      comment = false;
    }
    text = text.replace(/<!--[\s\S]*?-->/g, " ");
    if (text.includes("<!--")) {
      text = text.slice(0, text.indexOf("<!--"));
      comment = true;
    }
    text = text
      .replace(/(`+)(?!`)[\s\S]*?[^`]\1(?!`)/g, " ")
      .replace(/\]\([^)]*\)/g, "]")
      .replace(/\b(?:src|srcset|href)="[^"]*"/g, " ");
    lines.push({ line: index + 1, text });
  });
  return lines;
}

function htmlLines(source) {
  const lines = [];
  const visit = (node) => {
    if (UNREAD_ELEMENTS.has(node.tagName)) return;
    if (node.nodeName === "#text" && node.value.trim()) {
      const start = node.sourceCodeLocation?.startLine ?? 1;
      node.value.split("\n").forEach((text, offset) => text.trim() && lines.push({ line: start + offset, text }));
    }
    for (const attribute of node.attrs ?? []) {
      if (!READ_ATTRIBUTES.has(attribute.name)) continue;
      const at = node.sourceCodeLocation?.attrs?.[attribute.name]?.startLine ?? node.sourceCodeLocation?.startLine;
      lines.push({ line: at ?? 1, text: attribute.value });
    }
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  };
  visit(parseHtml(source, { sourceCodeLocationInfo: true }));
  return lines;
}

// A text's key at the start of a line: "key": or "key" = in a language table, name="key" in an Android resource.
const TABLE_KEY = /^\s*"([^"]*)"\s*[:=]\s*/;
const RESOURCE_KEY = /\bname="([^"]*)"/;

// Language tables (JSON or a JavaScript module of JSON), Android string resources, Apple string tables and pages
// written in TypeScript: one text per line, so every line is read except comments.
function codeLines(source) {
  const lines = [];
  let comment = false;
  source.split("\n").forEach((raw, index) => {
    let text = raw;
    if (comment) {
      const end = text.indexOf("*/");
      if (end < 0) return;
      text = text.slice(end + 2);
      comment = false;
    }
    text = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/<!--[\s\S]*?-->/g, " ");
    if (text.includes("/*")) {
      text = text.slice(0, text.indexOf("/*"));
      comment = true;
    }
    if (/^\s*\/\//.test(text)) return;
    const key = text.match(TABLE_KEY)?.[1] ?? text.match(RESOURCE_KEY)?.[1];
    text = text.replace(TABLE_KEY, "").replace(RESOURCE_KEY, "");
    lines.push({ line: index + 1, text, ...(key === undefined ? {} : { key }) });
  });
  return lines;
}

/** Each line of `source` a person reads, as { line, text, key? }, by the type of `file`. */
export function readableLines(file, source) {
  if (/\.md$/i.test(file)) return markdownLines(source);
  if (/\.html?$/i.test(file)) return htmlLines(source);
  return codeLines(source);
}
