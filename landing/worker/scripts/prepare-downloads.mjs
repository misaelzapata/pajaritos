// Generate one manifest for the page, SHA256SUMS and the Worker, without copying binaries into static assets.
// Usage: node scripts/prepare-downloads.mjs <release folder>
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkDownloadVersion, downloadCatalog, packageInfo } from "../src/download-catalog.js";

export async function prepareDownloads(folder) {
  const sums = await readFile(join(folder, "SHA256SUMS"), "utf8");
  const files = [];
  let version;
  for (const line of sums.trim().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64}) [ *](Multivista-([1-9]\d*\.\d+\.\d+(?:-rc\.[1-9]\d*)?)-[\w.-]+)$/.exec(line);
    if (!match) throw new Error("Unexpected entry in SHA256SUMS");
    const [, sha256, name, fileVersion] = match;
    version ??= fileVersion;
    packageInfo(name, version);
    const file = join(folder, name);
    const attributes = await lstat(file);
    if (!attributes.isFile()) throw new Error("Expected a regular file: " + name);
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of createReadStream(file)) {
      hash.update(chunk);
      bytes += chunk.length;
    }
    if (bytes !== attributes.size || hash.digest("hex") !== sha256) throw new Error("Checksum mismatch: " + name);
    files.push({ name, bytes, sha256 });
  }
  const manifest = { version, files };
  downloadCatalog(manifest);
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const folder = process.argv[2];
  if (!folder) throw new Error("Supply a release folder with SHA256SUMS and its Go packages.");
  const manifest = await prepareDownloads(folder);
  const worker = await readFile(new URL("../../../app/sw.js", import.meta.url), "utf8");
  checkDownloadVersion(worker, manifest.version);
  await writeFile(new URL("../src/downloads.json", import.meta.url), JSON.stringify(manifest, null, 2) + "\n");
  for (const entry of downloadCatalog(manifest).values()) console.log(entry.key, entry.bytes, entry.sha256);
}
