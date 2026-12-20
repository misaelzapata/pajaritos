// The reference photos and their captions use known names. A personal photo always goes to the normal identifier.
import { $ } from "../core/dom.js";
import { showText } from "../i18n/text-bindings.js";
import { EXAMPLE_PHOTOS } from "./example-photos.js";

export function initPhotoExamples() {
  const samples = $("photo-samples");
  if (!samples.hidden) return;
  const choices = $("photo-choices");
  const items = [1, 2, 0, 7, 5, 4].map((index) => EXAMPLE_PHOTOS[index]);
  const select = (photo) => {
    $("photo-example-image").src = photo.file;
    showText($("photo-example-name"), photo.bird);
    showText($("photo-example-credit"), "welcome.photoBy", { creator: photo.creator });
    $("photo-example-scientific").textContent = photo.scientific;
    $("photo-portrait").dataset.cell = String(photo.drawing);
    items.forEach((item, index) => choices.children[index].setAttribute("aria-pressed", String(item === photo)));
  };
  for (const photo of items) {
    const button = document.createElement("button");
    const image = document.createElement("img");
    const name = document.createElement("span");
    image.src = photo.file;
    image.alt = "";
    image.decoding = "async";
    showText(name, photo.bird);
    button.type = "button";
    button.append(image, name);
    button.onclick = () => select(photo);
    choices.append(button);
  }
  select(items[0]);
  samples.hidden = false;
  $("photo-example").hidden = false;
}
