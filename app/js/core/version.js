// The app version read from the page.
// PAGE_VERSION reads html data-version, agrees with the worker VERSION and accompanies diagnostic reports.
import { shownVersion } from "./version-name.js";
export {
  VERSION_NAME,
  cacheVersion,
  compareReleases,
  compareVersions,
  declaredVersion,
  isVersionName,
  parseVersion,
  releaseBuild,
  releaseOf,
  shownRelease,
} from "./version-name.js";
export const PAGE_VERSION = document.documentElement.dataset.version;
// This page's build as people read it («v150», «1.0 RC1»). The whole name stays in logs and diagnostics.
export function releaseVersion() {
  return PAGE_VERSION ? shownVersion(PAGE_VERSION) : PAGE_VERSION;
}
