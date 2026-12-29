// Only signed-off Go package names may become object keys. The page and the Worker use the same list.
import { compareVersions, parseVersion, releaseOf, workerVersion } from "./app-version.js";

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

// A package version: N.M.0 in the first numbering, MAJOR.MINOR.PATCH with an optional -rc.N in the second.
const PACKAGE_VERSION = /^[1-9]\d*\.\d+\.\d+(?:-rc\.[1-9]\d*)?$/;

export function downloadCatalog({ version, files }) {
  if (!PACKAGE_VERSION.test(version) || !Array.isArray(files)) throw new Error("Invalid downloads manifest");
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

// The build a package version names, read in the numbering of the app it ships (150.7.0 is v150.7 beside a build of
// the first numbering), or null.
function buildOfPackage(version, semantic) {
  if (semantic) return PACKAGE_VERSION.test(version) ? "v" + version : null;
  const built = /^([1-9]\d*)\.(\d+)\.0$/.exec(version);
  return built ? `v${built[1]}.${built[2]}` : null;
}

// Packages carry the build they were made at and stay valid for the later builds of its release. In the first
// numbering a package is N.M.0: 149.0.0 serves v149 and v149.1, 149.10.0 serves v149.10 and v149.11 but not v149.9
// or v150. In the second it is the build's name without its v: 1.0.0-rc.1 serves v1.0.0-rc.1, v1.0.0-rc.2 and v1.0.1,
// but not v1.1.0.
export function checkDownloadVersion(worker, version) {
  const name = workerVersion(worker);
  const packageBuild = buildOfPackage(version, parseVersion(name)?.semantic);
  if (!packageBuild || releaseOf(packageBuild) !== releaseOf(name) || compareVersions(packageBuild, name) > 0) {
    throw new Error("The package release " + version + " does not match the application version");
  }
}
