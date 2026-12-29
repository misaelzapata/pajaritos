#!/usr/bin/env node
// Writes a version of the app: its number, in sw.js and in <html data-version>, and the SHA-256 of every file the
// service worker lists, so that a phone saves exactly these bytes.
//
//   node tools/bump_version.mjs [vN | vN.M] [folder]     the new name (default: the one sw.js names, to write the
//                                                        hashes again), with or without its v: vN for a release,
//                                                        vN.M for revision M of release N (tools/version_name.mjs);
//                                                        folder: an app folder (default: app/, beside tools/)
//
// Run it after every change to a file of the app, then node tools/check_app.mjs: a list whose hashes are not the
// folder's bytes makes every phone refuse the version. Versions only go up: a lower name is refused. A published
// release that changes takes a revision (149.1), which every phone sees as newer than the release. A file of the
// Argentine model that the folder does not hold keeps the hash it had (a folder without the model never saves it).
// It ends with status 0 when it wrote the version, 1 when it refused, and 2 when it was not given what it needs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppFolder } from './check_app/app_folder.mjs';
import { PAGE, SERVICE_WORKER, fileOf, readServiceWorker } from './check_app/service_worker.mjs';
import { VERSION_NAME, compareVersions, isVersionName } from './version_name.mjs';

const DEFAULT_FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'app');
const WORKER_VERSION = new RegExp(`const VERSION = 'pajaritos-(${VERSION_NAME})'`);
const PAGE_VERSION = new RegExp(`(<html\\b[^>]*\\sdata-version=")(${VERSION_NAME})(")`);
// Multivista's worker names its offline copy after the version, so that every release replaces the copy.
const VIEWER_WORKER = 'multivista/sw.js';
const VIEWER_COPY = new RegExp(`const OFFLINE_COPY = "multivista-${VERSION_NAME}"`);
// The name an argument asks for: 149.1 and v149.1 both name v149.1. Anything else is the folder.
const namedBy = arg => (isVersionName(arg) ? arg : isVersionName(`v${arg}`) ? `v${arg}` : null);

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The texts of sw.js and index.html with the version written, or a sentence that says why not.
function withVersion(app, version) {
  const worker = app.text(SERVICE_WORKER), page = app.text(PAGE);
  const current = worker.match(WORKER_VERSION)?.[1];
  if (!current) return `${SERVICE_WORKER} names no version as const VERSION = 'pajaritos-vN'`;
  if (!PAGE_VERSION.test(page)) return `${PAGE} has no <html data-version="vN">`;
  const next = version ?? current;
  if (compareVersions(next, current) < 0) return `${next} is lower than ${current}: versions only go up`;
  return {
    worker: worker.replace(WORKER_VERSION, `const VERSION = 'pajaritos-${next}'`),
    page: page.replace(PAGE_VERSION, `$1${next}$3`),
    version: next,
  };
}

// The viewer's worker with its offline copy named for `version`, or null when the folder has no such worker.
function viewerWithVersion(app, version) {
  if (!app.isFile(VIEWER_WORKER)) return null;
  const worker = app.text(VIEWER_WORKER);
  return VIEWER_COPY.test(worker) ? worker.replace(VIEWER_COPY, `const OFFLINE_COPY = "multivista-${version}"`) : null;
}

// sw.js with the hash of every listed file that the folder holds, the page being `pageText`. Returns
// { text, written, kept } or a sentence that says why not.
function withHashes(app, workerText, pageText) {
  const { core, argentina, regional, world } = readServiceWorker(app);
  if (!core || !argentina) return `${SERVICE_WORKER} has no CORE and ARGENTINA lists of [path, SHA-256] pairs`;
  const absent = [...core, ...world].filter(file => !app.isFile(fileOf(file)));
  if (absent.length) return `${SERVICE_WORKER} lists files that are not in the folder: ${absent.join(', ')}`;
  const bytesOf = file => (fileOf(file) === PAGE ? Buffer.from(pageText) : app.bytes(fileOf(file)));
  let text = workerText;
  const kept = [];
  for (const file of [...core, ...argentina, ...regional, ...world]) {
    if (!app.isFile(fileOf(file))) {
      kept.push(file);
      continue;
    }
    const entry = new RegExp(`(\\[\\s*"${escaped(file)}",\\s*")[0-9a-f]{64}(")`);
    text = text.replace(entry, `$1${sha256(bytesOf(file))}$2`);
  }
  return { text, written: core.length + argentina.length + regional.length + world.length - kept.length, kept };
}

function main(args) {
  const named = args.find(namedBy);
  const version = named && namedBy(named);
  const others = args.filter(arg => arg !== named);
  const folder = path.resolve(others[0] ?? DEFAULT_FOLDER);
  if (others.length > 1 || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    console.error('usage: node tools/bump_version.mjs [vN | vN.M] [folder]     (a folder that holds an app; default: app/)');
    return 2;
  }
  const app = new AppFolder(folder);
  const versioned = withVersion(app, version);
  if (typeof versioned === 'string') {
    console.log(`bump_version: refused: ${versioned}`);
    return 1;
  }
  const hashed = withHashes(app, versioned.worker, versioned.page);
  if (typeof hashed === 'string') {
    console.log(`bump_version: refused: ${hashed}`);
    return 1;
  }
  fs.writeFileSync(path.join(folder, PAGE), versioned.page);
  fs.writeFileSync(path.join(folder, SERVICE_WORKER), hashed.text);
  const viewer = viewerWithVersion(app, versioned.version);
  if (viewer !== null) fs.writeFileSync(path.join(folder, VIEWER_WORKER), viewer);
  console.log(`bump_version: ${versioned.version}, the SHA-256 of ${hashed.written} files written` +
    (hashed.kept.length ? `; kept for files the folder does not hold: ${hashed.kept.join(', ')}` : ''));
  return 0;
}

process.exitCode = main(process.argv.slice(2));
