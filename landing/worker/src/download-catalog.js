// Only signed-off Go package names may become object keys. The page and the Worker use the same list.
import { versionParts, workerVersion } from "./app-version.js";

export const downloadPrefix = "/downloads/files/";
const packages = new Map([
  ["darwin-universal.dmg", ["mac", "application/x-apple-diskimage"]],
  ["windows-amd64.zip", ["windows", "application/zip"]],
  ["linux-amd64.AppImage", ["linux", "application/vnd.appimage", "x64"]],
  ["linux-arm64.AppImage", ["linux", "application/vnd.appimage", "ARM64"]],
  ["linux-amd64.tar.gz", ["linux", "application/gzip", "x64"]],
  ["linux-arm64.tar.gz", ["linux", "application/gzip", "ARM64"]],
]);

export function packageInfo(name, version) {
  const prefix = "Multivista-" + version + "-";
  const info = typeof name === "string" && name.startsWith(prefix) && packages.get(name.slice(prefix.length));
  if (!info) throw new Error("Unknown package or different version: " + name);
  const [platform, type, architecture] = info;
  return { platform, type, architecture };
}

export function downloadCatalog({ version, files }) {
  if (!/^[1-9]\d*\.\d+\.\d+$/.test(version) || !Array.isArray(files)) throw new Error("Invalid downloads manifest");
  const catalog = new Map();
  const targets = new Set();
  for (const { name, bytes, sha256 } of files) {
    const info = packageInfo(name, version);
    const target = info.platform + "-" + (info.architecture ?? "");
    if (targets.has(target)) throw new Error("Duplicate download for " + target);
    if (!Number.isSafeInteger(bytes) || bytes < 1 || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error("Invalid size or checksum for " + name);
    }
    targets.add(target);
    catalog.set(name, { name, bytes, sha256, ...info, key: "multivista/" + version + "/" + name });
  }
  return catalog;
}

export function checksumList(catalog) {
  return Array.from(catalog.values(), ({ name, sha256 }) => sha256 + "  " + name + "\n").join("");
}

// Packages carry the release and revision they were built at, as N.M.0, and stay valid for the later revisions of
// that release: 149.0.0 serves v149 and v149.1, 149.10.0 serves v149.10 and v149.11 but not v149.9 or v150.
export function checkDownloadVersion(worker, version) {
  const name = workerVersion(worker);
  const match = /^([1-9]\d*)\.(\d+)\.0$/.exec(version);
  const [release, revision] = name ? versionParts(name) : [];
  if (!match || Number(match[1]) !== release || Number(match[2]) > revision) {
    throw new Error("The package release " + version + " does not match the application version");
  }
}
