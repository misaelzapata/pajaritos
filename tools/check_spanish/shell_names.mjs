// The names a shell script gives: its variables (set or read) and its functions. Commands, options and paths name
// other programs and files, and comments, single-quoted text and quoted here-documents are text. A here-document fed
// to python is Python code and is read as such.
import { positionsOf } from "./source_position.mjs";
import { pythonNames } from "./python_names.mjs";

const VARIABLE = /\$\{?#?([A-Za-z_][A-Za-z0-9_]*)/y;
const DECLARED = /([A-Za-z_][A-Za-z0-9_]*)(?:\+?=(?!=)|\s*\(\s*\)|\[)/y;
const FUNCTION_KEYWORD = /function\s+([A-Za-z_][A-Za-z0-9_]*)/y;
const HERE_DOCUMENT = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/y;
const WORD_START = /[\s;&|(!]/;

// Each name with its line and column.
export function shellNames(source) {
  const positionOf = positionsOf(source);
  const names = [];
  const add = (name, index) => names.push({ name, ...positionOf(index) });
  // The open contexts: code (at the top or inside $( )) and double quotes, where only $NAME and $( ) count.
  const stack = [{ kind: "code", depth: 0 }];
  const hereDocuments = [];
  let index = 0;
  while (index < source.length) {
    const context = stack[stack.length - 1];
    const char = source[index];
    if (char === "\n" && hereDocuments.length) {
      index = readHereDocuments(source, index + 1, hereDocuments.splice(0), add, names, positionOf);
      continue;
    }
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "$") {
      if (source[index + 1] === "(") {
        stack.push({ kind: "code", depth: 0 });
        index += 2;
        continue;
      }
      VARIABLE.lastIndex = index;
      const variable = VARIABLE.exec(source);
      if (variable) {
        add(variable[1], index + variable[0].length - variable[1].length);
        index += variable[0].length;
        continue;
      }
      index++;
      continue;
    }
    if (context.kind === "quoted") {
      if (char === '"') stack.pop();
      index++;
      continue;
    }
    const atWordStart = index === 0 || WORD_START.test(source[index - 1]);
    if (char === "#" && atWordStart) {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end;
      continue;
    }
    if (char === "'") {
      const end = source.indexOf("'", index + 1);
      index = end === -1 ? source.length : end + 1;
      continue;
    }
    if (char === '"') {
      stack.push({ kind: "quoted" });
      index++;
      continue;
    }
    if (char === "(") context.depth++;
    if (char === ")") {
      if (context.depth === 0 && stack.length > 1) stack.pop();
      else context.depth--;
      index++;
      continue;
    }
    if (char === "<") {
      HERE_DOCUMENT.lastIndex = index;
      const hereDocument = HERE_DOCUMENT.exec(source);
      if (hereDocument) {
        const lineStart = source.lastIndexOf("\n", index) + 1;
        hereDocuments.push({
          delimiter: hereDocument[2],
          expands: !hereDocument[1],
          python: /\bpython[0-9.]*\b/.test(source.slice(lineStart, index)),
          stripsTabs: source.startsWith("<<-", index),
        });
        index += hereDocument[0].length;
        continue;
      }
    }
    if (atWordStart && /[A-Za-z_]/.test(char)) {
      FUNCTION_KEYWORD.lastIndex = index;
      const keyword = FUNCTION_KEYWORD.exec(source);
      DECLARED.lastIndex = index;
      const declared = keyword ? null : DECLARED.exec(source);
      if (keyword) add(keyword[1], index + keyword[0].length - keyword[1].length);
      else if (declared) add(declared[1], index);
      const word = /[A-Za-z0-9_]+/y;
      word.lastIndex = index;
      index += word.exec(source)[0].length;
      continue;
    }
    index++;
  }
  return names;
}

// Reads the bodies of the here-documents that start on the line just ended; returns the index after the last one.
function readHereDocuments(source, index, hereDocuments, add, names, positionOf) {
  for (const hereDocument of hereDocuments) {
    const start = index;
    let end = index;
    while (end < source.length) {
      const lineEnd = source.indexOf("\n", end) === -1 ? source.length : source.indexOf("\n", end);
      const line = source.slice(end, lineEnd);
      if ((hereDocument.stripsTabs ? line.replace(/^\t+/, "") : line) === hereDocument.delimiter) {
        index = Math.min(lineEnd + 1, source.length);
        break;
      }
      end = lineEnd + 1;
      index = end;
    }
    const body = source.slice(start, Math.min(end, source.length));
    if (hereDocument.python) names.push(...pythonNames(body, positionOf(start).line - 1));
    else if (hereDocument.expands)
      for (const match of body.matchAll(/\$\{?#?([A-Za-z_][A-Za-z0-9_]*)/g))
        add(match[1], start + match.index + match[0].length - match[1].length);
  }
  return index;
}
