// Both first use and a live replacement must bind one ordered label list to the exact weights that produced it.
import { createDownloadMeter, fetchWithProgress } from "../core/fetch-progress.js";
import { regionFiles, weightName } from "./regions.js";

async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function requestOptions(signal, cache = "default") {
  return { mode: "same-origin", redirect: "error", cache, signal };
}

async function readFile(path, signal) {
  const response = await fetch(path, requestOptions(signal, signal ? "no-cache" : "default"));
  if (!response.ok) throw new Error(path + ": " + response.status);
  return response;
}

export async function readDescription(region, signal) {
  const response = await readFile(regionFiles(region).description, signal);
  const bytes = await response.arrayBuffer();
  const metadata = JSON.parse(new TextDecoder().decode(bytes));
  return { metadata, bytes };
}

export function validateDescription(region, metadata, entry) {
  const { file, model_version: version, input, labels, output, obs, prior, taxon_ids: taxa } = metadata;
  if (
    !entry ||
    entry.version !== version ||
    entry.file !== file ||
    entry.name !== metadata.name ||
    entry.input_px !== input?.size ||
    !/^[a-f0-9]{64}$/.test(entry.sha256) ||
    !Number.isSafeInteger(entry.bytes) ||
    entry.bytes < 1 ||
    entry.bytes > 25 * 1024 * 1024 ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    file !== weightName(region, version) ||
    !/^[a-zA-Z0-9_.-]{1,80}$/.test(metadata.name || "") ||
    !Number.isInteger(input?.size) ||
    input.size < 1 ||
    input.size > 1024 ||
    input.layout !== "NHWC" ||
    !["logits", "probs"].includes(output?.kind) ||
    !Array.isArray(labels) ||
    !labels.length ||
    !labels.every((label) => Array.isArray(label) && typeof label[0] === "string" && label[0]) ||
    (taxa != null && (!Array.isArray(taxa) || taxa.length !== labels.length)) ||
    (prior != null && (!Number.isFinite(prior) || prior < 0 || prior > 1)) ||
    ((obs != null || prior > 0) &&
      (!Array.isArray(obs) ||
        obs.length !== labels.length ||
        !obs.every((count) => Number.isSafeInteger(count) && count >= 0)))
  )
    throw new Error("Invalid species model description");
}

export async function verifyDescription(region, description, signal) {
  const { metadata, bytes } = description;
  const registry = await (await readFile(regionFiles(region).registry, signal)).json();
  const entry = registry.versions.find((row) => row.version === registry.current);
  validateDescription(region, metadata, entry);
  if (entry.metadata_sha256 !== (await digest(bytes))) throw new Error("Species metadata hash mismatch");
  return entry;
}

export async function regionalCatalog(region) {
  const description = await readDescription(region);
  await verifyDescription(region, description);
  return description.metadata;
}

export async function readWeights(entry, onProgress, signal) {
  const meter = createDownloadMeter(onProgress);
  try {
    const options = requestOptions(signal, signal ? "no-cache" : "force-cache");
    const bytes = await fetchWithProgress("models/" + entry.file, meter, options);
    if (bytes.length !== entry.bytes) throw new Error("Incomplete species model");
    if ((await digest(bytes)) !== entry.sha256) throw new Error("Species model hash mismatch");
    return bytes;
  } finally {
    meter.end();
  }
}
