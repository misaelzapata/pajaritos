// App installation prompts and help.
import { $ } from "../core/dom.js";
import { IS_IOS, USER_AGENT } from "../core/device.js";
import { dialogStack } from "../ui/dialogs.js";
import { t } from "../i18n/i18n.js";
import { initInstallGuide, installPlatform, setInstallAccess, showInstallSteps } from "../screens/install-guide.js";
// Full screen can also be an ordinary tab showing the camera.
let installed = !!navigator.standalone || matchMedia("(display-mode: standalone), (display-mode: minimal-ui)").matches;
let IS_MAC_SAFARI;
export function initMacSafariPlatform() {
  IS_MAC_SAFARI = installPlatform(USER_AGENT, navigator.maxTouchPoints) === "mac";
}
const isInstallHintDismissed = () => {
  try {
    return !!localStorage.getItem("pajaritos-install-dismissed");
  } catch (error) {
    return false;
  }
};
function showInstallHint(installHintHtml) {
  if (isInstallHintDismissed()) return;
  $("install-text")._html = installHintHtml;
  $("install-text").innerHTML = t(installHintHtml);
  $("install-button").hidden = false;
  $("install-hint").classList.add("is-on");
}
function hideInstallHint(returnToHeader = false) {
  const hint = $("install-hint");
  const restore = returnToHeader || hint.contains(document.activeElement);
  hint.classList.remove("is-on");
  if (restore && !installed) $("install-open").focus({ preventScroll: true });
}
// The install hint stays dismissed after closing.
export function initInstallHint() {
  $("install-dismiss").onclick = () => {
    hideInstallHint(true);
    try {
      localStorage.setItem("pajaritos-install-dismissed", "1");
    } catch (error) {}
  };
  if (!installed && IS_IOS) showInstallHint("install.toInstallItShareAddToHomeScreenHtml");
  else if (!installed && IS_MAC_SAFARI) showInstallHint("install.toInstallItFileAddToDockHtml");
}
let installPrompt = null;
let requesting = false;
function finishInstallation() {
  if (installed) return;
  const origin = document.activeElement;
  const inHint = $("install-hint").contains(origin);
  installed = true;
  installPrompt = null;
  hideInstallHint();
  setInstallAccess(false);
  if (inHint || origin === $("install-open")) $("help").focus({ preventScroll: true });
  if (origin === $("more-install")) $("more-multivista").focus();
}
async function requestInstall() {
  if (installed || requesting) return;
  if (!installPrompt) {
    showInstallSteps();
    return;
  }
  // A deferred browser prompt can be used once, synchronously from this click.
  const event = installPrompt;
  const panel = document.querySelector(".panel.is-active");
  installPrompt = null;
  requesting = true;
  let failed = false;
  try {
    const choice = await event.prompt();
    const result = choice?.outcome ? choice : await event.userChoice;
    if (result?.outcome === "accepted") finishInstallation();
  } catch (error) {
    failed = true;
  } finally {
    requesting = false;
    if (!installPrompt) hideInstallHint();
  }
  // A late failure must not cover a new screen or disable an open native picker.
  if (failed && !installed && !document.hidden && !dialogStack.length && panel === document.querySelector(".panel.is-active"))
    showInstallSteps();
}
export function initInstallPrompt() {
  initInstallGuide(requestInstall, installed);
  addEventListener("beforeinstallprompt", (installEvent) => {
    if (installed) return;
    installEvent.preventDefault();
    installPrompt = installEvent;
    showInstallHint("install.youCanInstallTheAppOnThisDevice");
  });
  $("install-button").onclick = requestInstall;
  addEventListener("appinstalled", finishInstallation);
}
