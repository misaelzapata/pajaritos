// The script elements of one of the app's pages, found without an HTML parser.
//
// The pages are the app's own and written by hand, so two things hold that would not for any page: no script tag
// has a `>` inside an attribute, and no script's code contains its own closing tag.
import path from 'node:path';

const COMMENT_OR_SCRIPT = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const CLASSIC_TYPES = new Set(['', 'text/javascript', 'application/javascript']);

function readAttributes(tagText) {
  const attributes = {};
  for (const [, name, doubleQuoted, singleQuoted, bare] of tagText.matchAll(ATTRIBUTE)) {
    attributes[name.toLowerCase()] = doubleQuoted ?? singleQuoted ?? bare ?? '';
  }
  return attributes;
}

// 'script', 'module', or null for a block of data that a browser does not run (JSON, an import map).
function sourceTypeOf(attributes) {
  const type = (attributes.type ?? '').trim().toLowerCase();
  if (type === 'module') return 'module';
  return CLASSIC_TYPES.has(type) ? 'script' : null;
}

// The file of the folder that a script's `src` names, or null for an address outside the folder: another host, a
// path from the server's root, or one that climbs out. The pages sit at the top of the folder.
function fileOfSource(src) {
  if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(src)) return null;
  const file = path.posix.normalize(src.split(/[?#]/)[0]);
  return file === '..' || file.startsWith('../') ? null : file;
}

// Every script element a browser would run, in order: { sourceType, src, file, code, line }. `src` is the address
// an element loads (its `code` is then empty) and `file` the file of the folder it names, or null; `line` is the
// page's line where the code starts.
export function pageScripts(html) {
  const scripts = [];
  for (const match of html.matchAll(COMMENT_OR_SCRIPT)) {
    const [whole, tagText, code] = match;
    if (tagText === undefined) continue;
    const attributes = readAttributes(tagText);
    const sourceType = sourceTypeOf(attributes);
    if (!sourceType) continue;
    const codeStart = match.index + whole.indexOf('>') + 1;
    const line = html.slice(0, codeStart).split('\n').length;
    const src = attributes.src ?? null;
    const file = src === null ? null : fileOfSource(src);
    scripts.push({ sourceType, src, file, code: src === null ? code : '', line });
  }
  return scripts;
}

// The script files of the folder that a page loads, in order, each once: { file, sourceType, line }.
export function loadedScriptFiles(html) {
  const seen = new Set();
  return pageScripts(html).filter(script => script.file !== null && !seen.has(script.file) && seen.add(script.file))
    .map(({ file, sourceType, line }) => ({ file, sourceType, line }));
}
