// A credited example occupies the idle frame only until the camera opens.
import { $ } from "../core/dom.js";
import { startExampleRotation, stopExampleRotation } from "./example-rotation.js";

export function initCameraHome() {
  const camera = $("camera-view");
  $("watch-intro").hidden = false;
  if (camera.classList.contains("has-camera")) return;
  const sample = $("watch-example");
  sample.hidden = false;
  startExampleRotation($("watch-photo"), $("example-caption"));
  const observer = new MutationObserver(() => {
    if (!camera.classList.contains("has-camera")) return;
    observer.disconnect();
    sample.hidden = true;
    stopExampleRotation();
  });
  observer.observe(camera, { attributes: true, attributeFilter: ["class"] });
}
