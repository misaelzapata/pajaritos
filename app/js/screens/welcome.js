// First-run setup on local installations. The public app opens directly on Watch.
// It holds the logo A, the example photos, the promise and one action, «Preparar la cámara», which opens the camera:
// the browser asks for it then, never because the welcome appeared. «¿Cómo se usa?» opens the tour instead.
import { $ } from "../core/dom.js";
import { DIRECT_HOME, IS_COMPUTER_PAGE, IS_JOINING_LOCALLY, isPublicSite } from "../core/env.js";
import { initCameraHome } from "./camera-home.js";
import { initBrandOptions } from "./brand-options.js";
import { cameraErrorMessage, openCamera } from "../camera/camera.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";
import { showStatus } from "../ui/status.js";
import { showTab } from "../ui/tabs.js";
import { drawFullLogo, stopDrawingFullLogo } from "./brand-logo.js";
import { startExampleRotation, stopExampleRotation } from "./example-rotation.js";
import { openJoinScanner } from "../multivista/scan-entry.js";
import { openTour } from "./tour-entry.js";
// Earlier releases set this key when their welcome or tour was seen; a person who saw either is not new.
const WELCOME_SEEN = "pajaritos-tour";
// The page itself takes focus, not «Preparar la cámara»: a button focused by script before any key is pressed draws
// the keyboard focus ring on load. A screen reader still starts at the page's headline.
function openWelcome() {
  openDialog("welcome-dialog", "welcome-dialog");
  drawFullLogo($("welcome-logo"));
  startExampleRotation($("example-photo"));
}
export function closeWelcome() {
  closeDialog("welcome-dialog");
  stopDrawingFullLogo();
  stopExampleRotation();
  initCameraHome();
  try {
    localStorage.setItem(WELCOME_SEEN, "1");
  } catch (error) {}
}
// Goes straight into aiming: the watch screen with the camera's picture and the cue beside it.
async function prepareCamera() {
  closeWelcome();
  showTab("watch");
  try {
    await openCamera();
    showStatus("watch.pointAtTheFeeder");
  } catch (error) {
    showStatus(cameraErrorMessage(error));
  }
}
export function initWelcome() {
  $("welcome-start").onclick = prepareCamera;
  $("welcome-skip").onclick = closeWelcome;
  // a phone the home computer will receive scans the computer's code here, in this app and its session
  $("welcome-scan").onclick = () => {
    closeWelcome();
    openJoinScanner();
  };
  $("welcome-help").onclick = () => {
    closeWelcome();
    openTour();
  };
  // The computer manages pairing separately. A phone opened through a QR goes straight to its joining flow.
  if (IS_COMPUTER_PAGE) return;
  initBrandOptions();
  if (!isPublicSite() && !DIRECT_HOME && !IS_JOINING_LOCALLY) {
    try {
      if (!localStorage.getItem(WELCOME_SEEN)) return openWelcome();
    } catch (error) {}
  }
  initCameraHome();
}
