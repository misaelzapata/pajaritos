// The models in the folder are whole. The Argentine species model is optional: when its description is there,
// so is every file it needs, and the service worker saves them. Each version of that model has a file name of its
// own, because a phone keeps a shared file by its name and never downloads that name again (docs/UPDATES.md): a
// new model under an earlier name would never reach a phone that has the earlier one. Every bird finder a person
// can download has all its parts, with the size and the SHA-256 its list declares: the app refuses a download
// whose hash differs.
//
// Part of rule 13 of docs/ARCHITECTURE.md, section 12.1. The property names read from the two JSON files are
// formats of the app.
import crypto from 'node:crypto';
import { fault, note, warning } from '../findings.mjs';
import { SERVICE_WORKER, readServiceWorker } from '../service_worker.mjs';

const ARGENTINE_MODEL = 'models/birds_ar.json';
const REGISTRY = 'models/birds_ar.versions.json';
const DEFAULT_ARGENTINE_FILE = 'birds_ar.onnx';
const versionedArgentineFile = modelVersion => `birds_ar_v${modelVersion}.onnx`;
const FINDERS = 'models/buscadores.json';
// The model files are not in git (.gitignore): a checkout without them is told the command that puts them there.
const FETCH_COMMAND = 'the model files are not in git: tools/fetch_models.sh puts them in app/models/';

// A fault about files that are not in the folder at all.
const missing = text => ({ ...fault(text), missing: true });

function argentineModel(app) {
  if (!app.isFile(ARGENTINE_MODEL)) {
    return [warning(`${ARGENTINE_MODEL} is not in the folder: Argentine species naming needs its package`)];
  }
  const description = app.json(ARGENTINE_MODEL);
  const model = `models/${description.file || DEFAULT_ARGENTINE_FILE}`;
  const saved = readServiceWorker(app).argentina;
  const absent = [...new Set([...saved, model])].filter(file => !app.isFile(file));
  if (absent.length) return [missing(`the Argentine model is incomplete, missing: ${absent.join(', ')}`)];
  if (!saved.includes(model)) {
    return [fault(`${ARGENTINE_MODEL} points at ${model}, which ${SERVICE_WORKER} does not save for offline use`)];
  }
  const versionedFile = versionedArgentineFile(description.model_version);
  if (description.file !== versionedFile) {
    return [fault(`${ARGENTINE_MODEL} names ${model} for model_version ${description.model_version}: name it ` +
      `models/${versionedFile}, as phones that hold a model by an earlier name never download that name again`)];
  }
  if (!Array.isArray(description.labels)) {
    return [fault(`${ARGENTINE_MODEL} must list its species labels`)];
  }
  if (!saved.includes(REGISTRY) || !app.isFile(REGISTRY)) {
    return [fault(`${SERVICE_WORKER} must save ${REGISTRY} with the Argentine model`)];
  }
  const registry = app.json(REGISTRY);
  const versions = registry.versions;
  if (!Array.isArray(versions) || !versions.length || versions.some((row, index) =>
    row?.version !== index + 1 || row.replaces !== (index || null) ||
    !/^[a-f0-9]{64}$/.test(row.sha256) || !Number.isSafeInteger(row.bytes) || row.bytes < 1 ||
    !Number.isSafeInteger(row.input_px) || row.input_px < 1 ||
    (row.version >= 3 && row.file !== versionedArgentineFile(row.version)))) {
    return [fault(`${REGISTRY} must list each model version once in order with its predecessor and file details`)];
  }
  const current = versions.find(row => row.version === registry.current);
  const weights = app.bytes(model);
  const digest = crypto.createHash('sha256').update(weights).digest('hex');
  if (!current || current.version !== description.model_version || current.file !== description.file ||
      !current.name || current.name !== description.name || current.input_px !== description.input?.size ||
      current.bytes !== weights.length || current.sha256 !== digest ||
      (current.version >= 5 && current.metadata_sha256 !==
        crypto.createHash('sha256').update(app.bytes(ARGENTINE_MODEL)).digest('hex'))) {
    return [fault(`${REGISTRY}, ${ARGENTINE_MODEL} and ${model} must agree on the active model`)];
  }
  const mebibytes = (app.size(model) / 2 ** 20).toFixed(1);
  return [note(`Argentine model: ${mebibytes} MiB`)];
}

// A refreshed offline hash alone cannot link one country's weights to another country's labels.
function regionalModels(app) {
  const { regional, hashes } = readServiceWorker(app);
  if (!regional.length) return [];
  const registries = regional.filter(file => /^models\/bird-species-[a-z-]+\.versions\.json$/.test(file));
  const required = new Set();
  for (const registry of registries) {
    const prefix = registry.slice(0, -'.versions.json'.length);
    const { current, versions } = app.json(registry);
    const row = Array.isArray(versions) && versions.at(-1);
    const model = prefix + '-v' + current + '.onnx';
    const metadata = prefix + '.json';
    const notice = prefix + '.LICENSE.txt';
    const files = [registry, metadata, model, notice];
    if (!files.every(file => regional.includes(file) && app.isFile(file))) {
      return [fault(`${registry} must list its description, notice and current weights in REGIONAL`)];
    }
    for (const file of files) required.add(file);
    const description = app.json(metadata);
    const count = description.labels?.length;
    if (!Number.isSafeInteger(current) || current < 1 || !row || row.version !== current ||
        row.file !== model.slice('models/'.length) || row.bytes !== app.size(model) ||
        row.sha256 !== hashes.get(model) || row.metadata_sha256 !== hashes.get(metadata) ||
        row.name !== 'birds_' + prefix.slice('models/bird-species-'.length) + '_v' + current ||
        row.name !== description.name || row.file !== description.file || current !== description.model_version ||
        row.input_px !== description.input?.size || !Array.isArray(description.labels) || !count ||
        !Array.isArray(description.taxon_ids) || description.taxon_ids.length !== count ||
        !Array.isArray(description.obs) || description.obs.length !== count ||
        !description.obs.every(n => Number.isSafeInteger(n) && n >= 0) ||
        !Number.isFinite(description.prior) || description.prior < 0 || description.prior > 1 ||
        !app.text(notice).includes('CC BY-NC 4.0')) {
      return [fault(`${registry}, ${metadata}, ${notice} and ${model} must agree on the active regional package`)];
    }
  }
  const extra = regional.filter(file => !required.has(file));
  if (extra.length) return [fault(`REGIONAL has files outside a current package: ${extra.join(', ')}`)];
  const label = registries.length === 1 ? 'regional package' : 'regional packages';
  return [note(`${registries.length} ${label} with matching labels, observations, licences and weights`)];
}

// The fault of one finder, or null.
function finderFault(app, finder) {
  const absent = finder.partes.filter(part => !app.isFile(part));
  if (absent.length) return missing(`bird finder ${finder.id}: missing ${absent.join(', ')}`);
  const bytes = finder.partes.reduce((total, part) => total + app.size(part), 0);
  if (bytes !== finder.bytes) {
    return fault(`bird finder ${finder.id}: its parts are ${bytes} bytes, ${FINDERS} says ${finder.bytes}`);
  }
  const hash = crypto.createHash('sha256');
  for (const part of finder.partes) hash.update(app.bytes(part));
  if (hash.digest('hex') !== finder.sha256) {
    return fault(`bird finder ${finder.id}: its SHA-256 is not the one in ${FINDERS}`);
  }
  return null;
}

function birdFinders(app) {
  if (!app.isFile(FINDERS)) return [];
  const finders = app.json(FINDERS).lista;
  const faults = finders.map(finder => finderFault(app, finder)).filter(Boolean);
  return faults.length ? faults : [note(`${finders.length} bird finders, sizes and SHA-256 as declared`)];
}

export const modelsComplete = {
  name: 'models',
  check(app) {
    const findings = [...argentineModel(app), ...regionalModels(app), ...birdFinders(app)];
    return findings.some(finding => finding.missing) ? [...findings, warning(FETCH_COMMAND)] : findings;
  },
};
