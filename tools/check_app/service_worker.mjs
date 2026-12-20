// What the rules read from the service worker: the version it names, the files it saves for offline use and the
// SHA-256 it lists for each.
import { parseJavaScript, topLevelListOfPairs, topLevelListOfStrings } from './javascript.mjs';
import { VERSION_NAME } from '../version_name.mjs';

export const SERVICE_WORKER = 'sw.js';
export const PAGE = 'index.html';

// The version is read as text and in this exact shape, quotes included: pages already on phones, the deploy job,
// Multivista and the tests read it from the file's text the same way.
const VERSION = new RegExp(`const VERSION = 'pajaritos-(${VERSION_NAME})'`);

// { version, core, argentina, regional, world, hashes }: the version (undefined when the constant is missing or has another shape),
// the paths of the saved file lists (null when a list is missing or holds something that is not a pair of a
// quoted path and its SHA-256), and the SHA-256 listed for each path.
export function readServiceWorker(app) {
  const source = app.text(SERVICE_WORKER);
  const program = parseJavaScript(source);
  const core = topLevelListOfPairs(program, 'CORE');
  const argentina = topLevelListOfPairs(program, 'ARGENTINA');
  const regional = topLevelListOfPairs(program, 'REGIONAL');
  const world = topLevelListOfPairs(program, 'WORLD');
  return {
    version: source.match(VERSION)?.[1],
    core: core && core.map(([path]) => path),
    argentina: argentina && argentina.map(([path]) => path),
    regional: (regional ?? []).map(([path]) => path),
    world: (world ?? []).map(([path]) => path),
    hashes: new Map([...(core ?? []), ...(argentina ?? []), ...(regional ?? []), ...(world ?? [])]),
    styles: topLevelListOfStrings(program, 'STYLE_FILES'),
    lastVersion: topLevelString(program, 'LAST_RELEASE_VERSION'),
  };
}

function initializerOf(program, name) {
  for (const statement of program.body) {
    if (statement.type !== 'VariableDeclaration') continue;
    const declaration = statement.declarations.find(item => item.id.name === name);
    if (declaration) return declaration.init;
  }
  return null;
}

export function topLevelString(program, name) {
  const node = initializerOf(program, name);
  return node?.type === 'Literal' && typeof node.value === 'string' ? node.value : null;
}

// The file a saved path stands for: the service worker saves the page under the folder's own address.
export function fileOf(savedPath) {
  return savedPath === './' ? PAGE : savedPath;
}
