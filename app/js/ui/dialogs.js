// Dialog focus, dismissal and background interaction.
import { $ } from "../core/dom.js";
import { closeReelDialog } from "../screens/reel-dialog.js";
import { closeTour } from "../screens/tour-entry.js";
import { closeWelcome } from "../screens/welcome.js";
import { reportScreenFailure } from "./screen-failure.js";
import { updateIfIdle } from "../shell/update.js";
// A shared stack keeps focus and Escape on the frontmost dialog, including the tour.
export const dialogStack = [],
  inertBefore = new Map();
const focusableControls = (dialogElement) =>
  [...dialogElement.querySelectorAll("button, select, input, a[href], video[controls], [tabindex]")].filter(
    (control) =>
      !control.disabled && control.tabIndex >= 0 && !control.closest("[hidden]") && control.getClientRects().length,
  );
function syncDialogStack() {
  const frontDialog = dialogStack.at(-1);
  // Pairing and scanning can append their dialogs while another one is already open.
  if (frontDialog) {
    for (const element of document.body.children) {
      // Most body children are resource hints for the next screen. They contain no controls.
      if (element.localName === "link" || element.localName === "script") continue;
      if (!inertBefore.has(element)) inertBefore.set(element, element.inert);
    }
  }
  inertBefore.forEach((wasInert, element) => {
    const inactive = frontDialog ? !element.contains(frontDialog.element) : wasInert;
    if (element.inert !== inactive) element.inert = inactive;
  });
  if (!frontDialog) inertBefore.clear();
  dialogStack.forEach((dialog, index) => {
    dialog.element.style.zIndex = 20 + index;
  });
}
// A native picker can close itself through a backdrop tap. A queued close event may follow a new opening.
function nativeClosed(event) {
  if (!event.target.open) closeDialog(event.target.id);
}
export function openDialog(dialogId, focusId, focusOrigin) {
  const dialogElement = $(dialogId);
  if (dialogStack.some((dialog) => dialog.element === dialogElement)) return;
  dialogStack.push({
    element: dialogElement,
    focusOrigin: focusOrigin || (document.activeElement === document.body ? $("help") : document.activeElement),
  });
  if (dialogElement.localName === "dialog") {
    dialogElement.addEventListener("close", nativeClosed);
    // A cancelled opening has no close event. Never leave a closed picker in charge of the page.
    try {
      dialogElement.showModal();
    } catch (error) {
      closeDialog(dialogId);
      reportScreenFailure("picker", error);
      return;
    }
    if (!dialogElement.open) return closeDialog(dialogId);
  } else if (dialogId === "tour") dialogElement.hidden = false;
  else dialogElement.classList.add("is-on");
  syncDialogStack();
  ((focusId && $(focusId)) || focusableControls(dialogElement)[0] || dialogElement).focus({ preventScroll: true });
}
export function closeDialog(dialogId) {
  const dialogIndex = dialogStack.findIndex((dialog) => dialog.element.id === dialogId);
  if (dialogIndex < 0) return;
  const [{ element: dialogElement, focusOrigin: focusOrigin }] = dialogStack.splice(dialogIndex, 1),
    wasFrontDialog = dialogIndex === dialogStack.length;
  if (dialogElement.localName === "dialog") {
    dialogElement.removeEventListener("close", nativeClosed);
    if (dialogElement.open) dialogElement.close();
  } else if (dialogId === "tour") dialogElement.hidden = true;
  else dialogElement.classList.remove("is-on");
  dialogElement.style.removeProperty("z-index");
  syncDialogStack();
  if (wasFrontDialog) {
    const frontDialog = dialogStack.at(-1),
      focusTarget =
        focusOrigin &&
        focusOrigin.isConnected &&
        !focusOrigin.closest("[inert]") &&
        focusOrigin.getClientRects().length &&
        (!frontDialog || frontDialog.element.contains(focusOrigin))
          ? focusOrigin
          : frontDialog
            ? focusableControls(frontDialog.element)[0] || frontDialog.element
            : $("help");
    focusTarget.focus({ preventScroll: true });
  }
  // Closing a dialog lets a waiting update install when idle.
  setTimeout(() => updateIfIdle(), 0);
}
function dismissFrontDialog() {
  const dialogId = dialogStack.at(-1)?.element.id;
  if (dialogId === "visit-dialog") {
    $("visit-video").pause();
    closeDialog(dialogId);
  } else if (dialogId === "reel-dialog") closeReelDialog();
  else if (dialogId === "welcome-dialog") closeWelcome();
  else if (dialogId === "tour") closeTour();
  else if (dialogId === "joining-screen") {
    // Escape cancels an invitation or dismisses a completed disconnect. It cannot approve a request.
    if (!$("joining-offline").hidden) $("joining-offline").click();
  } else if (dialogId) closeDialog(dialogId);
}
export function initDialogs() {
  function handleDialogKeydown(domEvent) {
    const frontDialog = dialogStack.at(-1);
    if (!frontDialog) return;
    if (domEvent.key === "Escape") {
      domEvent.preventDefault();
      domEvent.stopImmediatePropagation();
      dismissFrontDialog();
    } else if (domEvent.key === "Tab") {
      const controls = focusableControls(frontDialog.element),
        firstControl = controls[0] || frontDialog.element,
        lastControl = controls.at(-1) || frontDialog.element;
      if (
        domEvent.shiftKey &&
        (document.activeElement === firstControl || !controls.includes(document.activeElement))
      ) {
        domEvent.preventDefault();
        lastControl.focus();
      } else if (
        !domEvent.shiftKey &&
        (document.activeElement === lastControl || !controls.includes(document.activeElement))
      ) {
        domEvent.preventDefault();
        firstControl.focus();
      }
    }
  }
  document.addEventListener("keydown", handleDialogKeydown, true);
  document.addEventListener("focusin", (domEvent) => {
    const frontDialog = dialogStack.at(-1);
    if (frontDialog && !frontDialog.element.contains(domEvent.target))
      (focusableControls(frontDialog.element)[0] || frontDialog.element).focus({ preventScroll: true });
  });
  [
    "visit-dialog",
    "photo-dialog",
    "guide-dialog",
    "reel-dialog",
    "whats-new-dialog",
    "install-guide",
    "about-dialog",
    "about-privacy-dialog",
    "about-credits-dialog",
    "sound-dialog",
  ].forEach((dialogId) =>
    $(dialogId).addEventListener("click", (domEvent) => {
      if (domEvent.target === $(dialogId) && dialogStack.at(-1)?.element === $(dialogId)) dismissFrontDialog();
    }),
  );
}
