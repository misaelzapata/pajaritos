// Fullscreen controls and state.
import { $ } from "../core/dom.js";
import { t } from "../i18n/i18n.js";
import { drawOverlay } from "../screens/watch-overlay.js";
export const CAN_FULL_SCREEN = !!(document.fullscreenEnabled && document.documentElement.requestFullscreen);
export function initFullScreenAvailability() {
  $("full-screen-toggle").hidden = !CAN_FULL_SCREEN;
  $("full-screen-row").hidden = !CAN_FULL_SCREEN;
}
export function requestFullScreen(isEnabled) {
  if (!CAN_FULL_SCREEN) return;
  try {
    if (isEnabled && !document.fullscreenElement)
      document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    else if (!isEnabled && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  } catch (error) {}
}
export function renderFullScreenLabel() {
  const label = t(document.fullscreenElement ? "watch.exitFullScreen" : "watch.fullScreen");
  $("full-screen-toggle").title = label;
  $("full-screen-toggle").setAttribute("aria-label", label);
}
export function initFullScreenControls() {
  $("full-screen-toggle").onclick = () => requestFullScreen(!document.fullscreenElement);
  document.addEventListener("fullscreenchange", () => {
    renderFullScreenLabel();
    setTimeout(drawOverlay, 300);
  });
}
