// Shared settings state and owner operations.
import { $ } from "../core/dom.js";
import { IS_IOS, USER_AGENT } from "../core/device.js";
import { chooseCamera, storedCameraId } from "../camera/camera.js";
import { noteZoneOrientation, restoreZones, setZone, zoneOrientation, zones } from "../camera/zone.js";
import { ignoredSpots, notBirdSpots, restoreIgnoredSpots, restoreNotBirdSpots } from "../privacy/marked-spots.js";
import { tunedFraction } from "./tuning.js";
const STORED_SETTING_KEYS = {
  "setting-argentina-only": "argentinaOnly",
  "setting-auto-save": "autoSave",
  "setting-finder-id": "finderId",
  "setting-camera-id": "cameraId",
  "setting-full-screen-while-watching": "fullScreenWhileWatching",
  "setting-keep-metadata": "keepMetadata",
  "setting-min-score": "minScore",
  "setting-show-boxes": "showBoxes",
  "setting-name-species": "nameSpecies",
  "setting-language": "language",
  "setting-country": "country",
  "setting-start-delay-seconds": "startDelaySeconds",
  "setting-slow-motion": "slowMotion",
  "setting-record-sound": "recordSound",
  "setting-skip-pets": "skipPets",
  "setting-max-visit-seconds": "maxVisitSeconds",
  "setting-species-model-id": "speciesModelId",
  "setting-sharp-photos": "sharpPhotos",
  "setting-postroll-seconds": "postrollSeconds",
  "setting-check-at-end": "checkAtEnd",
  "setting-near-miss-check": "nearMissCheck",
  "setting-motion-sensitivity": "motionSensitivity",
  "setting-zone-only": "zoneOnly",
  "setting-theme": "theme",
  "setting-appearance": "appearance",
  "setting-transparency": "transparency",
  "setting-logo": "logo",
  "setting-footer": "footer",
  "setting-tall-pole": "tallPole",
};
export const VALUE_SETTINGS = [
    "setting-motion-sensitivity",
    "setting-postroll-seconds",
    "setting-max-visit-seconds",
    "setting-start-delay-seconds",
    "setting-min-score",
    "setting-species-model-id",
    "setting-finder-id",
    "setting-theme",
    "setting-appearance",
    "setting-transparency",
    "setting-logo",
    "setting-footer",
    "setting-language",
    "setting-country",
  ],
  TOGGLE_SETTINGS = [
    "setting-argentina-only",
    "setting-name-species",
    "setting-show-boxes",
    "setting-auto-save",
    "setting-tall-pole",
    "setting-skip-pets",
    "setting-full-screen-while-watching",
    "setting-slow-motion",
    "setting-record-sound",
    "setting-keep-metadata",
    "setting-zone-only",
    "setting-sharp-photos",
    "setting-check-at-end",
    "setting-near-miss-check",
  ];
// Before the roles were separated, a saved tuned value could simply be the default.
// Store the role and its marker together. Never overwrite a subsequent manual choice.
const FINDER_CHOICE_VERSION = 1;
export function watchingFinderId(settings) {
  const id = settings?.finderId;
  if (typeof id !== "string" || !id || (id === "tuned" && !(settings.finderChoiceVersion >= FINDER_CHOICE_VERSION)))
    return "basic";
  return id;
}

export function initStoredSettings() {
  // default: on for Android phones (their bars take a lot of the screen)
  $("setting-full-screen-while-watching").checked = /Android/i.test(USER_AGENT);
  try {
    const storedSettings = JSON.parse(localStorage.getItem("pajaritos-settings") || "{}");
    const watchId = watchingFinderId(storedSettings);
    if (storedSettings.finderId === "tuned" && watchId !== storedSettings.finderId) {
      storedSettings.finderId = watchId;
      storedSettings.finderChoiceVersion = FINDER_CHOICE_VERSION;
      try {
        localStorage.setItem("pajaritos-settings", JSON.stringify(storedSettings));
      } catch (error) {
        // Keep restoring the other controls even on a full or read-only device.
      }
    }
    $("setting-finder-id").value = watchId;
    VALUE_SETTINGS.forEach((controlId) => {
      if (controlId !== "setting-finder-id" && storedSettings[STORED_SETTING_KEYS[controlId]] != null)
        $(controlId).value = storedSettings[STORED_SETTING_KEYS[controlId]];
    });
    TOGGLE_SETTINGS.forEach((controlId) => {
      if (storedSettings[STORED_SETTING_KEYS[controlId]] != null)
        $(controlId).checked = storedSettings[STORED_SETTING_KEYS[controlId]];
    });
    // Migrate the initial iOS 4K preference once, then honor manual changes.
    // Reset the legacy automatic 4K choice to Full HD once to reduce WebGL loss; later manual opt-ins remain.
    // recoverStalledFinder applies the runtime guard.
    if (
      IS_IOS &&
      localStorage.getItem("pajaritos-iphone-4k-enabled") &&
      !localStorage.getItem("pajaritos-iphone-4k-disabled")
    ) {
      $("setting-sharp-photos").checked = false;
      storedSettings.sharpPhotos = false;
      localStorage.setItem("pajaritos-settings", JSON.stringify(storedSettings));
      localStorage.setItem("pajaritos-iphone-4k-disabled", "1");
    }
    // older versions kept a single area
    if (storedSettings.zones) restoreZones(storedSettings.zones);

    // Before the camera opens, show the zone for its last orientation, the sole saved zone, or the screen orientation.
    // This makes zone controls available immediately; syncZoneWithOrientation checks the opened camera.
    const initialOrientation = ["portrait", "landscape"].includes(storedSettings.zoneOrientation)
      ? storedSettings.zoneOrientation
      : zones.portrait && !zones.landscape
        ? "portrait"
        : zones.landscape && !zones.portrait
          ? "landscape"
          : innerWidth >= innerHeight
            ? "landscape"
            : "portrait";
    if (zones[initialOrientation]) {
      noteZoneOrientation(initialOrientation);
      setZone(zones[initialOrientation]);
    }
    if (storedSettings.cameraId) chooseCamera(storedSettings.cameraId);
    if (storedSettings.ignoredSpots) restoreIgnoredSpots(storedSettings.ignoredSpots);
    if (storedSettings.notBirdSpots) restoreNotBirdSpots(storedSettings.notBirdSpots);
  } catch (error) {}
  // Offer sharpPhotos and slowMotion after checking camera capability. If enabled, show their rows immediately
  // so either can be disabled before the camera opens.
  $("sharp-photos-row").hidden = !$("setting-sharp-photos").checked;
  $("slow-motion-row").hidden = !$("setting-slow-motion").checked;
  if (!$("setting-max-visit-seconds").value) $("setting-max-visit-seconds").value = "0";
  // Watch can change settings before the settings screen is loaded. Sound has its own consent flow.
  for (const controlId of [...VALUE_SETTINGS, ...TOGGLE_SETTINGS]) {
    if (controlId !== "setting-record-sound") $(controlId).addEventListener("input", storeSettings);
  }
  function positionMotionThreshold() {
    $("motion-threshold").style.left = 100 - (motionThreshold() * 100) / 0.25 + "%";
  }
  positionMotionThreshold();
  $("setting-motion-sensitivity").addEventListener("input", positionMotionThreshold);
}
// an old free-form length that isn't one of the choices
export function storeSettings() {
  try {
    const settings = {
      ...JSON.parse(localStorage.getItem("pajaritos-settings") || "{}"),
      finderChoiceVersion: FINDER_CHOICE_VERSION,
      zones: zones,
      zoneOrientation: zoneOrientation,
      cameraId: storedCameraId,
      ignoredSpots: ignoredSpots,
      notBirdSpots: notBirdSpots,
    };
    VALUE_SETTINGS.forEach((controlId) => (settings[STORED_SETTING_KEYS[controlId]] = $(controlId).value));
    TOGGLE_SETTINGS.forEach((controlId) => (settings[STORED_SETTING_KEYS[controlId]] = $(controlId).checked));
    localStorage.setItem("pajaritos-settings", JSON.stringify(settings));
  } catch (error) {}
}
export function motionThreshold() {
  return 0.003 + ((100 - $("setting-motion-sensitivity").value) / 99) * 0.247;
}
// The bar a COCO-SSD box must reach to record: the owner's setting, or a debug tuning while testing (state/tuning.js).
export function minScore() {
  return tunedFraction("recordPercent") ?? $("setting-min-score").value / 100;
}
// Two looks in a row this far under the recording bar also record, and a recording goes on at it.
const TWO_IN_A_ROW_GAP = 0.15;
// The bar for two looks in a row, never above the recording bar even when a tuning sets both.
export function twoInARowScore() {
  const recordScore = minScore();
  return Math.min(recordScore, tunedFraction("twoInARowPercent") ?? recordScore - TWO_IN_A_ROW_GAP);
}
// The beta near-miss check (watch/near-miss-check.js), off by default.
export function isNearMissCheckOn() {
  return $("setting-near-miss-check").checked;
}
// Even without a selected duration limit, split long visits to bound video memory use.
export const PART_SECONDS = 600,
  PART_BYTES = 150e6;
export function maxPartSeconds() {
  return +$("setting-max-visit-seconds").value || PART_SECONDS;
}
