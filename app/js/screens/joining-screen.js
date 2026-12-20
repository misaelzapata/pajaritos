// The screen of a phone joining the home computer: the wait for approval and the answer.
import { showText } from "../i18n/text-bindings.js";
import { openJoinScanner } from "../multivista/scan-entry.js";
import { closeDialog, dialogStack, openDialog } from "../ui/dialogs.js";

let screen = null;
function createScreen() {
  const element = document.createElement("div"),
    panel = document.createElement("div"),
    logo = document.createElement("img"),
    title = document.createElement("p"),
    detail = document.createElement("p");
  element.id = "joining-screen";
  element.className = "dialog";
  element.tabIndex = -1;
  element.hidden = true;
  element.setAttribute("role", "alertdialog");
  element.setAttribute("aria-modal", "true");
  element.setAttribute("aria-labelledby", "joining-title");
  element.setAttribute("aria-describedby", "joining-detail");
  panel.className = "dialog-panel joining-panel";
  logo.className = "pole-icon";
  logo.src = "icons/icon-96.png";
  logo.width = 96;
  logo.height = 96;
  logo.alt = "";
  title.id = "joining-title";
  title.setAttribute("aria-live", "polite");
  detail.id = "joining-detail";
  const scan = document.createElement("button");
  scan.id = "joining-scan";
  scan.className = "button-primary";
  scan.type = "button";
  showText(scan, "joining.scanAgain");
  scan.onclick = () => openJoinScanner(scan);
  const offline = document.createElement("button");
  offline.id = "joining-offline";
  offline.type = "button";
  panel.append(logo, title, detail, scan, offline);
  element.append(panel);
  document.body.append(element);
  return element;
}
// Shows the screen above everything else with the message `title` and, when given, the message `detail` below it.
export function showJoiningScreen(title, detail, canScan = false, stayOffline = false, cancel) {
  screen = screen || createScreen();
  const opening = screen.hidden;
  const front = dialogStack.at(-1)?.element;
  // A native picker is above the document. An interrupted QR view must stop its separate capture.
  if (opening && (front?.localName === "dialog" || front?.id === "qr-scanner")) closeDialog(front.id);
  screen.hidden = false;
  showText(screen.querySelector("#joining-title"), title);
  const detailElement = screen.querySelector("#joining-detail");
  detailElement.hidden = !detail;
  showText(detailElement, detail || "");
  const scan = screen.querySelector("#joining-scan");
  const offline = screen.querySelector("#joining-offline");
  offline.hidden = !stayOffline && !cancel;
  showText(offline, cancel ? "scan.cancel" : "joining.useWithoutMultivista");
  offline.onclick = () => {
    if (cancel) cancel();
    // After a disconnect the phone is local already. After a refusal, leave only this tab on request.
    else if (typeof stayOffline === "function") stayOffline();
    closeJoiningScreen();
  };
  scan.hidden = !canScan;
  if (opening) openDialog("joining-screen", canScan ? "joining-scan" : cancel ? "joining-offline" : "joining-screen");
  else if (canScan && front === screen) scan.focus({ preventScroll: true });
}
export function closeJoiningScreen() {
  if (screen) {
    screen.hidden = true;
    screen.querySelector("#joining-scan").hidden = true;
    screen.querySelector("#joining-offline").onclick = null;
    closeDialog("joining-screen");
  }
}
