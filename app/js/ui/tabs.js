// Screen tabs and navigation.
import { $, RUNTIME_PANEL_IDS, RUNTIME_TAB_IDS } from "../core/dom.js";
import { isPublicSite } from "../core/env.js";
import { timePageAction } from "../multivista/page-life.js";
import { leaveZoneMarking } from "../screens/zone-marking.js";
import { drawOverlay } from "../screens/watch-overlay.js";
import { settingsPanel } from "../screens/settings-panel.js";
import { identifyPanel } from "../screens/identify-panel.js";
import { loadFeature } from "./feature-loader.js";
import { reportScreenFailure } from "./screen-failure.js";
import { listDirty, renderVisitsNow } from "../screens/visits-list.js";
import { renderSaveButton } from "../screens/save-button.js";
const TABS = ["watch", "photo", "visits", "species", "settings", "more"];
const guidePanel = { importModule: () => import("../screens/field-guide.js") };
let lastTabRequest = 0;
let loadingTab;
function markLoading(button) {
  if (loadingTab === button) return;
  loadingTab?.removeAttribute("aria-busy");
  loadingTab = button;
  loadingTab?.setAttribute("aria-busy", "true");
}
export function showTab(tab) {
  if (tab === "more" && !isPublicSite()) return;
  const request = ++lastTabRequest;
  const feature = { settings: settingsPanel, photo: identifyPanel, species: guidePanel }[tab];
  if (!feature || feature.current) {
    markLoading(null);
    activateTab(tab);
    return;
  }
  markLoading($(RUNTIME_TAB_IDS[tab]));
  return loadFeature(feature)
    .then(() => {
      if (request === lastTabRequest) activateTab(tab);
    })
    .catch((error) => {
      if (request === lastTabRequest) reportScreenFailure(tab, error);
    })
    .finally(() => {
      if (request === lastTabRequest) markLoading(null);
    });
}
function activateTab(tab) {
  TABS.forEach((candidateTab) => {
    const isActive = candidateTab === tab;
    $(RUNTIME_PANEL_IDS[candidateTab]).classList.toggle("is-active", isActive);
    $(RUNTIME_TAB_IDS[candidateTab]).classList.toggle("is-on", isActive);
    $(RUNTIME_TAB_IDS[candidateTab]).setAttribute("aria-selected", isActive);
    $(RUNTIME_TAB_IDS[candidateTab]).tabIndex = isActive ? 0 : -1;
  });
  $("back-to-watch").hidden = tab === "watch";
  if (tab !== "photo") identifyPanel.current?.leavePhoto();
  if (tab !== "watch") leaveZoneMarking();
  if (tab === "settings") settingsPanel.current.renderFinderList();
  if (tab === "species") guidePanel.current.openFieldGuide();
  if (tab === "visits" && listDirty) renderVisitsNow();
  // Prepares the next share batch when the visits panel opens; see prepareBatch.
  if (tab === "visits") renderSaveButton();
  // With the live preview above it, the active panel has its own scroll position.
  $(RUNTIME_PANEL_IDS[tab]).scrollTop = 0;
  scrollTo(0, 0);
  setTimeout(drawOverlay, 60);
}
// Move focus without opening lazy panels or interrupting a camera. Enter and Space use the button's click.
function moveTabFocus(event, vertical) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.isComposing) return;
  const buttons = TABS.map((tab) => $(RUNTIME_TAB_IDS[tab])).filter((button) => !button.hidden && !button.disabled);
  const index = buttons.indexOf(event.currentTarget);
  if (index < 0) return;
  const next = {
    [vertical ? "ArrowUp" : "ArrowLeft"]: (index + buttons.length - 1) % buttons.length,
    [vertical ? "ArrowDown" : "ArrowRight"]: (index + 1) % buttons.length,
    Home: 0,
    End: buttons.length - 1,
  }[event.key];
  if (!Number.isInteger(next)) return;
  event.preventDefault();
  buttons.forEach((button, at) => (button.tabIndex = at === next ? 0 : -1));
  buttons[next].focus({ preventScroll: true });
}

export function initTabButtons() {
  $(RUNTIME_TAB_IDS.more).hidden = !isPublicSite();
  $(RUNTIME_TAB_IDS.species).hidden = false;
  $(RUNTIME_PANEL_IDS.species).hidden = false;
  const buttons = TABS.map((tab) => $(RUNTIME_TAB_IDS[tab]));
  const rail = matchMedia("(orientation: landscape) and (max-height: 600px)");
  const orient = () =>
    buttons[0].parentElement.setAttribute("aria-orientation", rail.matches ? "vertical" : "horizontal");
  orient();
  rail.addEventListener("change", orient);
  const reset = () =>
    buttons.forEach((button) => (button.tabIndex = button.getAttribute("aria-selected") === "true" ? 0 : -1));
  reset();
  buttons.forEach((button, index) => {
    button.onclick = () => timePageAction(RUNTIME_TAB_IDS[TABS[index]], () => showTab(TABS[index]));
    button.addEventListener("keydown", (event) => moveTabFocus(event, rail.matches));
    button.addEventListener("blur", (event) => {
      if (!buttons.includes(event.relatedTarget)) reset();
    });
  });
  // Leave the initial render and data-saving connections alone. A failed warm-up is reported only on a real tap.
  if (window.requestAnimationFrame && !navigator.connection?.saveData)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!document.hidden && !settingsPanel.current && !settingsPanel.pending)
          settingsPanel.importModule().catch(() => {});
      });
    });
  $("camera-view").addEventListener("click", () => {
    if (!$("panel-watch").classList.contains("is-active")) showTab("watch");
  });
}
