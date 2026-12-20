// About, its details dialogs, and the example photo credits.
// Every example photo the welcome shows is credited here with its link, its licence and the changes made to it.
import { $ } from "../core/dom.js";
import { msg } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { EXAMPLE_PHOTO_LICENSE, EXAMPLE_PHOTOS } from "./example-photos.js";
// One line per photo: the bird and its creator, linked to the photo's page, then the licence and the changes made.
function renderPhotoCredits() {
  $("example-photo-credits").replaceChildren(
    ...EXAMPLE_PHOTOS.map((photo) => {
      const item = document.createElement("li"),
        source = document.createElement("a"),
        license = document.createElement("a"),
        changes = document.createElement("span");
      source.href = photo.source;
      source.target = "_blank";
      source.rel = "noopener";
      showText(source, "settings.examplePhotoBy", { bird: msg(photo.bird), creator: photo.creator });
      license.className = "photo-license";
      license.href = EXAMPLE_PHOTO_LICENSE.file;
      license.target = "_blank";
      license.rel = "noopener";
      license.textContent = EXAMPLE_PHOTO_LICENSE.name;
      showText(changes, "settings.croppedAndResized");
      item.append(source, " · ", license, " · ", changes);
      return item;
    }),
  );
}
function bindDialog(openerId, dialog) {
  const opener = $(openerId);
  opener.onclick = () => openDialog(dialog + "-dialog", dialog + "-close", opener);
}
export function initAbout() {
  renderPhotoCredits();
  bindDialog("about-open", "about");
  bindDialog("more-about", "about");
  bindDialog("about-privacy-open", "about-privacy");
  bindDialog("about-credits-open", "about-credits");
  bindDialog("more-credits", "about-credits");
  $("about-close").onclick = () => closeDialog("about-dialog");
  $("about-privacy-close").onclick = () => closeDialog("about-privacy-dialog");
  $("about-credits-close").onclick = () => closeDialog("about-credits-dialog");
}
