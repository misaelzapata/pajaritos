// Sharper photos (the 4K picture) given up when they hurt the videos, and the person told so.
// The first frozen visit with the 4K picture offers, once on this phone, to turn them off with one tap; three in a row
// (sharp-photos-fallback.js), or the finder losing the GPU twice, turn them off by themselves. Either way the notice
// says so and the setting's row in Ajustes keeps the reason until they are turned on again.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { log } from "../core/log.js";
import { showText, textIdOf } from "../i18n/text-bindings.js";
import { hideToast, showToast } from "../ui/status.js";
import { SHARP_PHOTOS_OFFER_KEY } from "../storage/local-storage.js";
import { frameHeight, frameWidth } from "../camera/frame.js";
import { FULL_HD_PIXELS } from "../recording/bitrate.js";
import { isFrozenVisit } from "../recording/frozen-visit.js";
import { FROZEN_SHARP_VISITS_TO_LEAVE, countFrozenSharpVisits } from "../recording/sharp-photos-fallback.js";

const SHARP_PHOTOS_DESCRIPTION = [
    "settings.eachVisitSPhotosComeOutTwiceAsSharp",
    "settings.onSomePhonesItMakesTheVideoStutter",
  ],
  TURNED_OFF_IN_SETTINGS = "settings.itTurnedItselfOffWithSharperPhotos",
  OFFER = "watch.theVideosAreGettingStuckWithSharperPhotos",
  TURNED_OFF = "watch.sharperPhotosTurnedThemselvesOff",
  OFFER_SHOWN_MS = 20000,
  TURNED_OFF_SHOWN_MS = 12000;
let frozenSharpVisits = 0;

// the events of a tap on the switch: the settings are stored, then the camera reopens (after the visit if one records)
function switchOff() {
  const setting = $("setting-sharp-photos");
  setting.checked = false;
  setting.dispatchEvent(new Event("input"));
  setting.dispatchEvent(new Event("change"));
}
function hideToastLater(messageId, delayMs) {
  setTimeout(() => {
    if (textIdOf(RUNTIME_DOM_NAMES.toastText) === messageId) hideToast();
  }, delayMs);
}
export function turnOffSharpPhotos(reason) {
  if (!$("setting-sharp-photos").checked) return;
  frozenSharpVisits = 0;
  log(`▣ sharper photos (4K) off by themselves: ${reason}`);
  showText("sharp-photos-notice", TURNED_OFF_IN_SETTINGS);
  switchOff();
  showToast(TURNED_OFF);
  hideToastLater(TURNED_OFF, TURNED_OFF_SHOWN_MS);
}
function offerToTurnOff() {
  try {
    if (localStorage.getItem(SHARP_PHOTOS_OFFER_KEY)) return;
  } catch {}
  // another notice (an update) keeps its place: the offer waits for the next frozen visit
  if ($("toast").classList.contains("is-on")) return;
  try {
    localStorage.setItem(SHARP_PHOTOS_OFFER_KEY, "1");
  } catch {}
  showToast(OFFER, "watch.turnThemOff", () => {
    log("sharper photos (4K) off from the notice of frozen videos");
    frozenSharpVisits = 0;
    switchOff();
  });
  hideToastLater(OFFER, OFFER_SHOWN_MS);
}
// After each stored visit, from its freeze measure (measureFreeze).
export function noteVisitFreezeForSharpPhotos(freezeStats) {
  if (!freezeStats || freezeStats.source === "none") return;
  frozenSharpVisits = countFrozenSharpVisits(frozenSharpVisits, {
    sharpPicture: $("setting-sharp-photos").checked && frameWidth() * frameHeight() > FULL_HD_PIXELS * 1.5,
    frozen: isFrozenVisit(freezeStats),
  });
  if (frozenSharpVisits >= FROZEN_SHARP_VISITS_TO_LEAVE)
    turnOffSharpPhotos(`${FROZEN_SHARP_VISITS_TO_LEAVE} visits in a row froze with the 4K picture`);
  else if (frozenSharpVisits) offerToTurnOff();
}
// Turned on again: the row describes the setting instead of why it went off.
export function restoreSharpPhotosNotice() {
  if (textIdOf("sharp-photos-notice") === TURNED_OFF_IN_SETTINGS)
    showText("sharp-photos-notice", SHARP_PHOTOS_DESCRIPTION);
}
