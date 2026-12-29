// The service worker and the page name the same version. A page compares the two to learn that an update is
// waiting: a release in which they differ looks like an update that never arrives.
//
// The page writes its version once, in <html data-version="vN">; its script reads it from there. After the cut,
// the version module and the service worker name that same version, higher than the last release.
//
// Rule 9 of docs/ARCHITECTURE.md, section 12.1.
import { fault, note } from '../findings.mjs';
import { PAGE, SERVICE_WORKER, readServiceWorker } from '../service_worker.mjs';
import { parseJavaScript } from '../javascript.mjs';
import { codePrefix, entryModule, isCutApp } from '../modules.mjs';
import { VERSION_NAME, compareVersions, isVersionName } from '../../version_name.mjs';

const PAGE_VERSION = new RegExp(`<html\\b[^>]*\\sdata-version="(${VERSION_NAME})"`);
const CUT_PAGE_VERSION = new RegExp(`<html\\b[^>]*\\bdata-version\\s*=\\s*["'](${VERSION_NAME})["']`, 'i');
// The page's script named its version in a constant before the cut; this literal keeps that legacy name out of strings.
const CODE_VERSION = /const (?:VERSION_PAGINA|PAGE_VERSION) = '(v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?)'/;

function readsPageVersion(node) {
  for (const property of ['version', 'dataset', 'documentElement']) {
    if (node?.type !== 'MemberExpression' || node.computed || node.property.name !== property) return false;
    node = node.object;
  }
  return node?.type === 'Identifier' && node.name === 'document';
}

export const versionsAgree = {
  name: 'versions',
  check(app) {
    const { version: inWorker, lastVersion } = readServiceWorker(app);
    if (isCutApp(app)) return modularVersions(app, inWorker, lastVersion);
    const inPage = app.text(PAGE).match(PAGE_VERSION)?.[1];
    const faults = [];
    if (!inWorker) faults.push(fault(`${SERVICE_WORKER} has no "const VERSION = 'pajaritos-vN'"`));
    if (!inPage) faults.push(fault(`${PAGE} has no "<html data-version="vN">"`));
    if (faults.length) return faults;
    if (inWorker !== inPage) {
      return [fault(`${SERVICE_WORKER} says ${inWorker} and ${PAGE} says ${inPage}: bump both together`)];
    }
    return [note(`${inWorker} in ${SERVICE_WORKER} and in ${PAGE}`)];
  },
};

function modularVersions(app, inWorker, lastVersion) {
  const faults = [];
  const html = app.text(PAGE);
  const inPage = html.match(CUT_PAGE_VERSION)?.[1];
  const file = codePrefix(app) + 'js/core/version.js';
  let inCode = null;
  if (app.isFile(file)) {
    for (const statement of parseJavaScript(app.text(file), 'module').body) {
      const declaration = statement.declaration ?? statement;
      if (declaration.type !== 'VariableDeclaration') continue;
      for (const item of declaration.declarations) {
        if (!['VERSION', 'APP_VERSION', 'PAGE_VERSION'].includes(item.id.name)) continue;
        if (item.init?.type === 'Literal' && typeof item.init.value === 'string') inCode = item.init.value;
        else if (readsPageVersion(item.init)) inCode = inPage;
      }
    }
  } else if (entryModule(app) === 'js/app.js') {
    inCode = app.text('js/app.js').match(CODE_VERSION)?.[1] ?? null;
  }
  if (!inWorker) faults.push(fault(`${SERVICE_WORKER}: missing version`));
  if (!inPage) faults.push(fault(`${PAGE}: missing html data-version`));
  if (!inCode) faults.push(fault(`${file}: missing VERSION, APP_VERSION or PAGE_VERSION literal or page version read`));
  if (faults.length) return faults;
  if (inWorker !== inPage || inWorker !== inCode) {
    faults.push(fault(`versions differ: ${SERVICE_WORKER}=${inWorker}, ${PAGE}=${inPage}, ${file}=${inCode}`));
  }
  if (!isVersionName(lastVersion)) {
    faults.push(fault(`${SERVICE_WORKER}: LAST_RELEASE_VERSION must name the previous release`));
  } else if (compareVersions(inWorker, lastVersion) <= 0) {
    faults.push(fault(`${inWorker} is not higher than last release ${lastVersion}`));
  }
  return faults.length ? faults : [note(`${inWorker} in worker, page and code; higher than ${lastVersion}`)];
}
