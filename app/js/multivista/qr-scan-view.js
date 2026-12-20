// The dedicated scanner's modal, localized guidance and cancellation controls.
import { showText } from "../i18n/text-bindings.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";

function scannerView() {
  let element = document.getElementById("qr-scanner");
  if (element) return element;
  element = document.createElement("div");
  element.id = "qr-scanner";
  element.className = "dialog qr-scanner";
  element.setAttribute("role", "dialog");
  element.setAttribute("aria-modal", "true");
  element.setAttribute("aria-labelledby", "qr-scanner-instruction");
  const video = document.createElement("video");
  video.id = "qr-scanner-video";
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("aria-hidden", "true");
  const instruction = document.createElement("p");
  instruction.id = "qr-scanner-instruction";
  instruction.setAttribute("aria-live", "polite");
  const target = document.createElement("div");
  target.id = "qr-scanner-target";
  target.setAttribute("aria-hidden", "true");
  const cancel = document.createElement("button");
  cancel.id = "qr-scanner-cancel";
  cancel.type = "button";
  element.append(video, instruction, target, cancel);
  document.body.append(element);
  return element;
}

export function openQrScanner(cancel) {
  const element = scannerView();
  const video = element.querySelector("video");
  const button = document.getElementById("qr-scanner-cancel");
  showText("qr-scanner-instruction", "scan.pointAtTheComputersCode");
  showText(button, "scan.cancel");
  button.addEventListener("click", cancel);
  // The shared dialog stack handles Escape and focus. Its dismissal must also release capture immediately.
  const observer = new MutationObserver(() => {
    if (!element.classList.contains("is-on")) cancel();
  });
  openDialog("qr-scanner", "qr-scanner-cancel");
  observer.observe(element, { attributes: true, attributeFilter: ["class"] });
  return {
    video,
    target: document.getElementById("qr-scanner-target"),
    invalid() {
      showText("qr-scanner-instruction", "scan.thatCodeIsNotTheComputers");
    },
    close() {
      observer.disconnect();
      button.removeEventListener("click", cancel);
      video.pause();
      video.srcObject = null;
      closeDialog("qr-scanner");
    },
  };
}
