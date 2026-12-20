// The names written in Python code: every identifier outside comments and strings. Comments and strings are text
// for people or data read elsewhere, and keywords belong to the language.
import { positionsOf } from "./source_position.mjs";

const KEYWORDS = new Set(
  `False None True and as assert async await break class continue def del elif else except finally for from global if
import in is lambda nonlocal not or pass raise return try while with yield`.split(/\s+/),
);
const STRING_START = /[rRbBuUfF]{0,2}("""|'''|"|')/y;
const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/y;
const NUMBER = /[0-9][0-9A-Za-z_.]*/y;

function stringEnd(source, index, delimiter) {
  while (index < source.length) {
    if (source.startsWith(delimiter, index)) return index + delimiter.length;
    if (source[index] === "\\") index += 2;
    else if (source[index] === "\n" && delimiter.length === 1) return index;
    else index++;
  }
  return index;
}

// Each name with its line and column; lineOffset places code that starts inside another file.
export function pythonNames(source, lineOffset = 0) {
  const positionOf = positionsOf(source);
  const names = [];
  let index = 0;
  while (index < source.length) {
    if (source[index] === "#") {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end;
      continue;
    }
    STRING_START.lastIndex = index;
    const string = STRING_START.exec(source);
    if (string) {
      index = stringEnd(source, index + string[0].length, string[1]);
      continue;
    }
    NUMBER.lastIndex = index;
    const number = NUMBER.exec(source);
    if (number) {
      index += number[0].length;
      continue;
    }
    IDENTIFIER.lastIndex = index;
    const identifier = IDENTIFIER.exec(source);
    if (identifier) {
      if (!KEYWORDS.has(identifier[0])) {
        const { line, column } = positionOf(index);
        names.push({ name: identifier[0], line: line + lineOffset, column });
      }
      index += identifier[0].length;
      continue;
    }
    index++;
  }
  return names;
}
