// Both the installable app and the file preview can explain the steps without opening another site.
import { $ } from "../core/dom.js";
import { closeDialog, openDialog } from "../ui/dialogs.js";

export function installPlatform(agent, touches) {
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touches > 1)) return "apple";
  if (/Android/i.test(agent)) return "android";
  if (/Macintosh/.test(agent) && /Safari\//.test(agent) && !/Chrome|Chromium|Edg|Firefox/.test(agent)) return "mac";
  return "computer";
}
export function showInstallSteps() {
  openDialog("install-guide", "install-platform");
}
export function setInstallAccess(enabled) {
  for (const name of ["install-open", "more-install"]) $(name).hidden = !enabled;
}
export function initInstallGuide(action = showInstallSteps, installed = false) {
  const platform = $("install-platform");
  const draw = () => {
    for (const steps of $("install-steps").children) steps.hidden = steps.dataset.device !== platform.value;
  };
  platform.value = installPlatform(navigator.userAgent, navigator.maxTouchPoints);
  platform.onchange = draw;
  draw();
  $("install-finish").onclick = () => closeDialog("install-guide");
  $("install-open").onclick = $("more-install").onclick = action;
  setInstallAccess(!installed);
}
