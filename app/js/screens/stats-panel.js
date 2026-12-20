// Settings and statistics navigation, including the on-demand species album.
import { $ } from "../core/dom.js";
import { loadFeature } from "../ui/feature-loader.js";
import { reportScreenFailure } from "../ui/screen-failure.js";

const stats = { importModule: () => import("./stats.js") };
export function refreshStats() {
  if (!$("stats-view").hidden) stats.current?.renderStats();
}
function displaySettingsMode(showStats) {
  for (const [button, panel, active] of [
    ["show-settings", "settings-view", !showStats],
    ["show-stats", "stats-view", showStats],
  ]) {
    $(button).classList.toggle("is-on", active);
    $(button).setAttribute("aria-pressed", String(active));
    $(panel).hidden = !active;
  }
}
export function initSettingsPanels() {
  let statsSelected = false;
  $("show-settings").onclick = () => {
    statsSelected = false;
    displaySettingsMode(false);
  };
  $("show-stats").onclick = async () => {
    statsSelected = true;
    try {
      await loadFeature(stats);
      if (!statsSelected) return;
      displaySettingsMode(true);
      refreshStats();
    } catch (error) {
      if (statsSelected) reportScreenFailure("stats", error);
    }
  };
}
