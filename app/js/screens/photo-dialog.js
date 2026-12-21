// The photo dialog and its actions.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { language, t } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { formatDay, formatTime } from "../i18n/format.js";
import { displayName, displayNameList } from "../i18n/species-names.js";
import { hasOwnBirdNames } from "../i18n/bird-names.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { storedBlobs } from "../storage/visit-store.js";
import { birdCountSuffix, dataUrlToBlob } from "../visits/visit-info.js";
import { shareFiles } from "../export/share.js";
let openPhotoUrl = null,
  openPhoto = null;
// Stored photos are copied into memory before sharing because direct database-backed files can fail in the share sheet.
// photoCopy holds the copy or a loading/unreadable state; null uses the original, and an unreadable photo uses its thumbnail.
export let photoCopy = null;
export function openPhotoDialog(photo) {
  if (openPhotoUrl) URL.revokeObjectURL(openPhotoUrl);
  openPhotoUrl = photo.photo ? URL.createObjectURL(photo.photo) : null;
  openPhoto = photo;
  $("identify-notice").hidden = true;
  photoCopy = photo.photo && storedBlobs.has(photo.photo) ? "loading" : null;
  if (photoCopy)
    photo.photo.arrayBuffer().then(
      (photoBytes) => {
        if (openPhoto !== photo) return;
        photoCopy = new Blob([photoBytes], { type: "image/jpeg" });
        $("identify-notice").hidden = true;
      },
      () => {
        if (openPhoto === photo) photoCopy = "unreadable";
      },
    );
  // Shows both names when a photo contains two species.
  const displayNames =
    photo.species && photo.species.length > 1
      ? displayNameList(photo.species, hasOwnBirdNames(language) ? photo.saved : undefined)
      : displayName(photo.name, photo.scientific);
  $("photo-large").src = openPhotoUrl || photo.thumb || "";
  $("photo-caption").textContent =
    displayNames +
    (photo.birds > 1 ? t("visits.birds", { n: photo.birds }) : "") +
    " · " +
    formatDay(photo.recordedAt) +
    ", " +
    formatTime(photo.recordedAt);
  openDialog("photo-dialog", "photo-save");
}
// The share sheet must open synchronously from the tap to retain user activation.
export function initPhotoDialogActions() {
  $("photo-save").onclick = () => {
    const photo = openPhoto;
    if (!photo || !(photo.photo || photo.thumb)) return;
    if (photoCopy === "loading") {
      showText(RUNTIME_DOM_NAMES.identifyNotice, "visits.gettingThePhotoReadyTapAgainInAMoment");
      $("identify-notice").hidden = false;
      return;
    }
    const photoBlob =
      photoCopy instanceof Blob
        ? photoCopy
        : photo.photo && !photoCopy
          ? photo.photo
          : photo.thumb
            ? dataUrlToBlob(photo.thumb)
            : null;
    if (!photoBlob) return;
    shareFiles(
      [[photoBlob.type ? photoBlob : new Blob([photoBlob], { type: "image/jpeg" }), photo.fileName, true]],
      RUNTIME_DOM_NAMES.identifyNotice,
    );
  };
  $("photo-close").onclick = () => closeDialog("photo-dialog");
}
