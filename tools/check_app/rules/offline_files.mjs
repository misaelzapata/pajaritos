// Every file a version saves is in the folder with the bytes the service worker lists for it, and every file of the
// folder is saved by the version or is on the list of files not saved on purpose. A phone saves a version whole or
// not at all, checking each file against its listed SHA-256: one file whose bytes differ from the list makes every
// phone refuse the version, and a file the list forgets is asked of the network by a page that runs offline.
//
// Rule 8 of docs/ARCHITECTURE.md, section 12.1, both ways. `node tools/bump_version.mjs` writes the hashes.
import crypto from 'node:crypto';
import { fault, note } from '../findings.mjs';
import { previousFiles } from './release_paths.mjs';
import { SERVICE_WORKER, fileOf, readServiceWorker } from '../service_worker.mjs';
import { VERSION_NAME } from '../../version_name.mjs';

const ONLINE_FILE = new RegExp(`^${VERSION_NAME}/(?:multivista/js/|checksums\\.json$)`);

// The page, its icons, its libraries and the built-in models are more files than this. A shorter list was cut
// by mistake, and an app saved from it does not start offline.
const FEWEST_CORE_FILES = 10;
// Some development copies omit the Argentine package entirely.
const ARGENTINE_MODEL = 'models/birds_ar.json';
// The files of the folder that no version saves, on purpose, each with its reason. A path that ends with / is a
// folder. Names that start with a dot are a computer's own files, not the app's.
const NOT_SAVED = [
  ['flags.json', 'startup flags change independently of an installed release'],
  ['sw.js', 'the browser keeps the service worker itself, and the page reads it from the network'],
  ['models/buscador/', 'the downloadable bird finders: the page keeps the ones a person chose in its own cache'],
  ['models/coco.LICENSE.txt', 'the COCO-SSD weights notice, distributed beside the model for readers'],
  ['multivista/', 'Multivista, the computer\'s page on the public site: only a computer opens it, with a service worker of its own'],
  ['lib/tf-tflite.min.js', 'the previous world-list runtime, kept for pages of earlier versions that still ask for it; this version loads lib/tflite-v2/tf-tflite-single.min.js'],
];
const PAIRS = '[path, SHA-256] pairs';

export const isNotSaved = file => file.split('/').some(part => part.startsWith('.'))
  || NOT_SAVED.some(([path]) => (path.endsWith('/') ? file.startsWith(path) : file === path));
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

export const offlineFiles = {
  name: 'offline',
  check(app) {
    const { core, argentina, regional, world, hashes } = readServiceWorker(app);
    const faults = [];
    if (!core) faults.push(fault(`${SERVICE_WORKER} has no CORE list of ${PAIRS}`));
    if (!argentina) faults.push(fault(`${SERVICE_WORKER} has no ARGENTINA list of ${PAIRS}`));
    if (faults.length) return faults;
    if (core.length < FEWEST_CORE_FILES) {
      return [fault(`${SERVICE_WORKER}: CORE lists ${core.length} files, fewer than ${FEWEST_CORE_FILES}`)];
    }
    const listed = [...core, ...argentina, ...regional, ...world];
    const seen = new Set();
    for (const savedPath of listed) {
      const safePath = savedPath === './' || savedPath && !/^[\/\\]/.test(savedPath)
        && !/[?#:\\]/.test(savedPath) && savedPath.split('/').every(part => part && part !== '.' && part !== '..');
      if (!safePath) faults.push(fault(`${SERVICE_WORKER}: offline path must stay inside the app: ${savedPath}`));
      if (seen.has(savedPath)) faults.push(fault(`${SERVICE_WORKER}: duplicate offline path ${savedPath}`));
      seen.add(savedPath);
      if (fileOf(savedPath) === SERVICE_WORKER) faults.push(fault(`${SERVICE_WORKER} must not cache itself`));
    }
    if (faults.length) return faults;
    const saved = [...core, ...regional, ...world, ...(app.isFile(ARGENTINE_MODEL) ? argentina : [])];
    const absent = saved.filter(path => !app.isFile(fileOf(path)));
    if (absent.length) return [fault(`${SERVICE_WORKER} saves files that are not in the folder: ${absent.join(', ')}`)];
    const otherBytes = listed.filter(path => app.isFile(fileOf(path))
      && sha256(app.bytes(fileOf(path))) !== hashes.get(path));
    if (otherBytes.length) {
      return [fault(`${SERVICE_WORKER} lists other bytes than the folder holds for ${otherBytes.join(', ')}: ` +
        'run node tools/bump_version.mjs')];
    }
    const files = new Set(listed.map(fileOf));
    const present = app.files();
    // releasePaths checks the online viewer, the checksum file and the previous release separately.
    const online = file => ONLINE_FILE.test(file);
    const previous = new Set(previousFiles(app, present));
    const forgotten = present.filter(file => !files.has(file) && !previous.has(file) && !online(file) && !isNotSaved(file));
    if (forgotten.length) {
      return [fault(`files that no version saves and that are not on the list of files not saved on purpose: ${
        forgotten.join(', ')}`)];
    }
    return [note(`${saved.length} files saved for offline use, each with the bytes listed for it; every other file ` +
      'is not saved on purpose')];
  },
};
