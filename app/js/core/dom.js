// Shared DOM lookups and element helpers.
import { localizedError } from "../i18n/i18n.js";
export const RUNTIME_DOM_NAMES = {
  finderStatus: "finder-status",
  finderProgressPrefix: '.finder-option[data-id="',
  finderProgressSuffix: '"] [data-action=downloading]',
  zoneNotice: "zone-notice",
  deviceTestStart: "device-test-start",
  status: "status",
  watchToggle: "watch-toggle",
  saveStatus: "save-status",
  identifyNotice: "identify-notice",
  mediaNotice: "media-notice",
  identifyStatus: "identify-status",
  selectionClose: "finish-selection",
  savePendingNotice: "save-pending-notice",
  selectionCount: "selection-text",
  reelInfo: "reel-info",
  reelClose: "reel-close",
  appVersion: "app-version",
  tourCameraView: "#camera-view",
  tourZoneToggle: "#zone-toggle",
  tourWatchToggle: "#watch-toggle",
  tourTabVisits: "#tab-visits",
  tourTabIdentify: "#tab-identify",
  toastText: "toast-text",
  toastAction: "toast-action",
};
export const RUNTIME_PANEL_IDS = {
  watch: "panel-watch",
  photo: "panel-identify",
  visits: "panel-visits",
  species: "panel-species",
  settings: "panel-settings",
  more: "panel-more",
};
export const RUNTIME_TAB_IDS = {
  watch: "tab-watch",
  photo: "tab-identify",
  visits: "tab-visits",
  species: "tab-species",
  settings: "tab-settings",
  more: "tab-more",
};

export function $(id) {
  return document.getElementById(id);
}

export function escapeHtml(text) {
  return String(text).replace(
    /[&<>"']/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
  );
}

const escapeHtmlCharacters = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
  );
export function iconHtml(iconName) {
  return `<img class="icon" src="img/icon-${iconName}.svg" alt="">`;
}

export function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}
export function waitForEvent(element, eventName) {
  return new Promise((resolve, reject) => {
    const handleReady = () => {
        removeListeners();
        resolve();
      },
      handleError = () => {
        removeListeners();
        reject(localizedError("error.videoReadFailed"));
      };
    const removeListeners = () => {
      element.removeEventListener(eventName, handleReady);
      element.removeEventListener("error", handleError);
    };
    element.addEventListener(eventName, handleReady);
    element.addEventListener("error", handleError);
  });
}
export function loadImage(sourceUrl) {
  return new Promise((resolve) => {
    if (!sourceUrl) return resolve(null);
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = sourceUrl;
  });
}
