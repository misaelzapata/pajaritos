// The module files owned by the app, with a shared syntax-tree walk for the module rules.
import path from 'node:path';
import { parseJavaScript } from './javascript.mjs';
import { pageScripts } from './page_scripts.mjs';
import { VERSION_NAME } from '../version_name.mjs';

const RELEASE_FOLDER = new RegExp(`^${VERSION_NAME}/`);
const MODULE_FILE = new RegExp(`^(?:${VERSION_NAME}/)?(?:js|locales)/.*\\.js$`);

// The source is served directly. Published modules keep their relative imports under one release directory.
export function codePrefix(app) {
  return entryModule(app)?.match(RELEASE_FOLDER)?.[0] ?? '';
}

// The first line of each file the site build bundles (landing/worker/scripts/startup-bundle.mjs) from modules these
// rules already checked in the app's source. Only a release folder holds such files.
export const BUNDLE_BANNER = "// Start-up bundle, generated at build time from the release's checked modules.";

export function isGeneratedBundle(app, file) {
  const prefix = codePrefix(app);
  return prefix !== '' && file.startsWith(prefix) && app.text(file).startsWith(BUNDLE_BANNER + '\n');
}

export function moduleFiles(app) {
  const prefix = codePrefix(app);
  return app.files().filter(file => file.startsWith(prefix) && /^(?:js|locales)\/.*\.js$/.test(file.slice(prefix.length)));
}

// The extraction stage keeps one external script; the cut introduces other module files and main.js.
export function isCutApp(app) {
  const files = moduleFiles(app);
  if (!files.length) return false;
  const entries = pageScripts(app.text('index.html'));
  const isSingleScript = files.length === 1 && files[0] === 'js/app.js'
    && entries.some(script => script.src === 'js/app.js');
  return !isSingleScript;
}

export function entryModule(app) {
  const entries = pageScripts(app.text('index.html')).filter(script => script.sourceType === 'module' && script.src);
  return entries.length === 1 ? entries[0].src : null;
}

export function fileSourceType(app, file) {
  if (file === 'js/app.js' && !isCutApp(app)) {
    return pageScripts(app.text('index.html')).find(script => script.src === file)?.sourceType ?? 'module';
  }
  return MODULE_FILE.test(file) ? 'module' : 'script';
}

export function walkTree(node, visit, parent = null, key = null) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent, key);
  for (const [field, value] of Object.entries(node)) {
    if (Array.isArray(value)) {
      for (const child of value) walkTree(child, visit, node, field);
    } else if (value && typeof value.type === 'string') walkTree(value, visit, node, field);
  }
}

export function declarationNames(pattern) {
  if (!pattern) return [];
  if (pattern.type === 'Identifier') return [pattern.name];
  if (pattern.type === 'RestElement') return declarationNames(pattern.argument);
  if (pattern.type === 'AssignmentPattern') return declarationNames(pattern.left);
  if (pattern.type === 'ArrayPattern') return pattern.elements.flatMap(declarationNames);
  if (pattern.type === 'ObjectPattern') {
    return pattern.properties.flatMap(item => declarationNames(item.type === 'RestElement' ? item.argument : item.value));
  }
  return [];
}

// Preload only the static dependencies of the page's module scripts.
export function startupModules(app) {
  const found = new Set();
  const add = file => {
    if (!app.isFile(file) || found.has(file)) return;
    found.add(file);
    follow(app.text(file), file);
  };
  const follow = (code, owner) => {
    for (const statement of parseJavaScript(code, 'module').body) {
      const source = statement.source?.value;
      if (typeof source === 'string' && /^\.\.?\//.test(source))
        add(path.posix.normalize(path.posix.join(path.posix.dirname(owner), source)));
    }
  };
  for (const script of pageScripts(app.text('index.html'))) {
    if (script.sourceType !== 'module') continue;
    if (script.file) add(script.file);
    else if (!script.src) follow(script.code, 'index.html');
  }
  return found;
}
