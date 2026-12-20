// The two tests time the same local image and report the detector that actually ran.
import { $ } from "../core/dom.js";
import { finderName } from "../i18n/finder-text.js";
import { formatMs } from "../i18n/format.js";
import { showText } from "../i18n/text-bindings.js";
import { recording, watching } from "../state/activity.js";
import { isFinderDownloaded } from "../storage/finder-cache.js";
import {
  catalogLoadPromise,
  downloadProgress,
  finderCatalog,
  finderSpeeds,
  noteFinderSpeed,
} from "../finder/catalog.js";
import { finder, loadFinder, lookWithTimeout } from "../finder/finder.js";
import { renderFinderList } from "./settings-panel.js";

function requireIdle() {
  if (watching || recording || document.hidden) throw new Error("busy");
}
export async function measureFinder() {
  requireIdle();
  if (!(await loadFinder()) || !finder) return null;
  const target = finder;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 480;
  const photo = new Image();
  photo.src = "img/examples/rufous-hornero-573966082.webp";
  await photo.decode();
  canvas.getContext("2d").drawImage(photo, 0, 0, 480, 480);
  const check = () => {
    requireIdle();
    if (finder !== target) throw new Error("changed");
  };
  check();
  await lookWithTimeout(canvas, 10, 0.2, target);
  const start = performance.now();
  for (let index = 0; index < 4; index++) {
    check();
    await lookWithTimeout(canvas, 10, 0.2, target);
  }
  check();
  const ms = Math.max(1, Math.round((performance.now() - start) / 4));
  noteFinderSpeed(ms);
  try {
    localStorage.setItem("pajaritos-finder-speeds", JSON.stringify(finderSpeeds));
  } catch (error) {}
  renderFinderList();
  return { ms, target };
}
export async function testSelectedFinder() {
  const result = $("finder-result");
  if (watching || recording || Object.keys(downloadProgress).length) {
    showText(result, "settings.finderBusy");
    return;
  }
  const selected = $("setting-finder-id").value;
  showText(result, "settings.finderInProgress", { name: finderName(selected) });
  try {
    await catalogLoadPromise;
    const entry = finderCatalog.find((item) => item.id === selected);
    if (entry && !(await isFinderDownloaded(entry))) {
      showText(result, "settings.finderDownloadFirst");
      return;
    }
    const measurement = await measureFinder();
    if (!measurement || selected !== $("setting-finder-id").value) {
      showText(result, "settings.finderUnavailable");
      return;
    }
    const id = measurement.target.id || "basic";
    const ms = measurement.ms;
    const values = { name: finderName(id), ms: (code) => formatMs(ms, code) };
    if (id === selected) showText(result, "settings.finderMeasured", values);
    else showText(result, "settings.finderFallback", { ...values, selected: finderName(selected) });
  } catch (error) {
    showText(result, watching || recording ? "settings.finderBusy" : "settings.finderUnavailable");
  }
}
