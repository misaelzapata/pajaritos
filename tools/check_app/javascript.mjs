// The one place that calls the parser, so that every rule reads the app's code at the same level of the language.
import { parse } from '../vendor/acorn/acorn.mjs';

// The oldest browsers the app runs on are iOS 15.4 and Chrome 97. Both read ES2021 whole, and neither reads all of
// what came after it.
const ECMA_VERSION = 2021;

// The syntax tree of the code, read as a classic script or as a module. Throws the parser's SyntaxError, whose
// `loc` is the line (from 1) and the column (from 0) inside the code.
export function parseJavaScript(code, sourceType = 'script', options = {}) {
  return parse(code, { ...options, ecmaVersion: ECMA_VERSION, sourceType, locations: true });
}

// The value of a top-level `const name = [ 'a', 'b', ... ]`, or null when the script has no such list of strings.
export function topLevelListOfStrings(program, name) {
  for (const statement of program.body) {
    if (statement.type !== 'VariableDeclaration') continue;
    for (const declaration of statement.declarations) {
      if (declaration.id.name !== name || declaration.init?.type !== 'ArrayExpression') continue;
      const elements = declaration.init.elements;
      const allStrings = elements.every(element => element?.type === 'Literal' && typeof element.value === 'string');
      return allStrings ? elements.map(element => element.value) : null;
    }
  }
  return null;
}

// The value of a top-level `const name = [ ['path', 'sha256'], … ]` as a list of [path, hash] pairs, or null when the
// script has no such list: every item a pair of a quoted path and a quoted SHA-256 in hexadecimal.
export function topLevelListOfPairs(program, name) {
  const isString = node => node?.type === 'Literal' && typeof node.value === 'string';
  for (const statement of program.body) {
    if (statement.type !== 'VariableDeclaration') continue;
    for (const declaration of statement.declarations) {
      if (declaration.id.name !== name || declaration.init?.type !== 'ArrayExpression') continue;
      const pairs = declaration.init.elements.map(element => element?.type === 'ArrayExpression'
        && element.elements.length === 2 && element.elements.every(isString)
        && /^[0-9a-f]{64}$/.test(element.elements[1].value) ? element.elements.map(item => item.value) : null);
      return pairs.every(Boolean) ? pairs : null;
    }
  }
  return null;
}
