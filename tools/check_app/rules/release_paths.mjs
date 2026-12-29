// A published page must only reach the code directory named by its own version. A previous directory
// is available to open pages over HTTP but is never installed as part of this release.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fault, note } from '../findings.mjs';
import { codePrefix, moduleFiles } from '../modules.mjs';
import { readServiceWorker } from '../service_worker.mjs';
import { VERSION_NAME, compareVersions } from '../../version_name.mjs';

const RELEASE_FOLDER = new RegExp(`^${VERSION_NAME}/`);
const PAGE_ADDRESS = new RegExp(`["'](?:\\./)?((?:${VERSION_NAME}/)?(?:js|locales|css|lib)/[^"']*)["']`, 'g');
const directoryOf = file => file.match(RELEASE_FOLDER)?.[0];
const code = /^(?:(?:js|locales|multivista\/js)\/[\w/-]+\.js|css\/[\w/-]+\.css|lib\/(?:engine-wire|msgpack\.min)\.js|[\w-]+-worker\.js)$/;

// The file of the folder each address of Multivista's page names. The page names them relative to its own folder; the
// site's build names them under the folder's public address instead, the base address of the page the site shows at its
// root (landing/worker/scripts/viewer-page.mjs), so they load the same from the page's own address.
function viewerFiles(app) {
  const page = app.isFile('index.html') ? app.text('index.html') : '';
  const publicFolder = page.match(/<base href="(\/(?:[\w-]+\/)*)"/)?.[1];
  return url => (publicFolder && url.startsWith(publicFolder)
    ? url.slice(publicFolder.length)
    : path.posix.join('multivista', url));
}

export function previousFiles(app, files) {
  const prefix = codePrefix(app);
  return files.filter(file => directoryOf(file) && directoryOf(file) !== prefix);
}

function checkTree(app, files, current) {
  if (!files.length) return [];
  const folder = directoryOf(files[0]);
  const inventory = folder + 'checksums.json';
  if (folder !== current && compareVersions(folder.slice(0, -1), current.slice(0, -1)) >= 0) {
    return [fault('only an older release with a checksum list may be retained')];
  }
  if (!files.includes(inventory)) return [fault('missing release checksums in ' + folder)];
  const expected = app.json(inventory);
  if (!Array.isArray(expected) || expected.length !== files.length - 1 || !files.includes(folder + 'js/main.js')) {
    return [fault('incomplete release')];
  }
  const remaining = new Set(files);
  for (const pair of expected) {
    if (!Array.isArray(pair) || pair.length !== 2) return [fault('invalid release checksum entry')];
    const [file, sha] = pair;
    if (!remaining.delete(file) || !file.startsWith(folder) || !code.test(file.slice(folder.length))) {
      return [fault('unexpected path in release')];
    }
    if (createHash('sha256').update(app.bytes(file)).digest('hex') !== sha) return [fault('wrong bytes in ' + file)];
  }
  return [];
}

export const releasePaths = {
  name: 'paths',
  check(app) {
    const prefix = codePrefix(app);
    const files = app.files();
    if (!prefix && !files.some(directoryOf)) return [note('directly served app')];
    const { version, hashes } = readServiceWorker(app);
    if (prefix !== version + '/') return [fault('the entry module must use this release directory')];
    const previous = previousFiles(app, files);
    const current = files.filter(file => file.startsWith(prefix));
    if (!current.length) return [fault('missing release files')];
    const faults = checkTree(app, current, prefix);
    // A second revision retains the revision it replaces and the release both revise, each with its own checksums.
    for (const folder of new Set(previous.map(directoryOf))) {
      faults.push(...checkTree(app, previous.filter(file => directoryOf(file) === folder), prefix));
    }
    for (const file of files) {
      if (code.test(file)) faults.push(fault('unversioned code: ' + file));
    }
    const viewer = 'multivista/index.html';
    if (app.isFile(viewer)) {
      const addresses = new RegExp(
        `["']((?:\\/(?:[\\w-]+\\/)+|\\.\\.?\\/)?(?:${VERSION_NAME}\\/)?(?:multivista\\/)?(?:js|lib|locales)\\/[^"']+\\.js)["']`, 'g');
      const urls = [...app.text(viewer).matchAll(addresses)].map(match => match[1]);
      const fileOf = viewerFiles(app);
      const entry = prefix + 'multivista/js/start.js';
      if (!urls.some(url => fileOf(url) === entry)) faults.push(fault('missing versioned viewer entry'));
      for (const url of urls) {
        const file = fileOf(url);
        if (!file.startsWith(prefix) || !app.isFile(file)) faults.push(fault('broken viewer address: ' + url));
      }
    }
    for (const file of hashes.keys()) {
      if (file.startsWith(prefix + 'multivista/')) faults.push(fault('phone caches a viewer module: ' + file));
      if (directoryOf(file) && !file.startsWith(prefix)) faults.push(fault('offline list mixes releases: ' + file));
    }
    for (const page of app.filesAtTheTop('.html')) {
      for (const [, address] of app.text(page).matchAll(PAGE_ADDRESS)) {
        if (!address.startsWith(prefix)) faults.push(fault(page + ' loads code outside the release: ' + address));
        else if (!address.endsWith('/') && !app.isFile(address)) faults.push(fault(page + ' names a missing file: ' + address));
      }
    }
    const workers = new Set(files.filter(file => file.startsWith(prefix) && /^[\w-]+-worker\.js$/.test(file.slice(prefix.length))));
    for (const file of moduleFiles(app)) {
      for (const [, address] of app.text(file).matchAll(/new Worker\(\s*["']([^"']+)["']/g)) {
        if (!workers.has(address)) faults.push(fault(file + ' loads worker outside the release: ' + address));
      }
    }
    for (const file of files.filter(file => file.startsWith(prefix + 'css/'))) {
      for (const [, address] of app.text(file).matchAll(/url\(\s*["']?(\.\.\/[^"')]+)["']?\)/g)) {
        const target = path.posix.join(path.posix.dirname(file), address);
        if (!target.startsWith('img/') || !app.isFile(target)) faults.push(fault(file + ' names a missing image: ' + address));
      }
    }
    for (const file of workers) {
      for (const [, address] of app.text(file).matchAll(/["']((?:\.\.\/)?(?:lib|models)\/[^"']+)["']/g)) {
        if (!address.startsWith('../') || (!address.endsWith('/') && !app.isFile(address.slice(3)))) {
          faults.push(fault(file + ' names a missing runtime: ' + address));
        }
      }
    }
    return faults.length ? faults : [note(prefix + ' code and ' + previous.length + ' previous release files checked')];
  },
};
