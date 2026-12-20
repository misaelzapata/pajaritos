// Disconnecting a paired phone leaves its local recordings and its identities for other computers in place.
import { closeCamera } from "../camera/camera.js";
import { $ } from "../core/dom.js";
import { DIRECT_HOME, IS_MULTIVISTA, leaveMultivista } from "../core/env.js";
import { withTimeout } from "../core/timing.js";
import { has, msg, t } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { setGuardOffUntil } from "../privacy/people-guard.js";
import { PAIRING_TOKEN_KEY, multivistaFetch, pairingToken } from "../protocol/multivista.js";
import { hideToast, showToast } from "../ui/status.js";
import { closeJoiningScreen, showJoiningScreen } from "../screens/joining-screen.js";
import { initMoreScreen } from "../screens/more.js";
import { watching } from "../state/activity.js";
import { stopWatching, watchStartRunning } from "../watch/watch-session.js";
import { forgetPairingDeviceKey } from "./device-key.js";
import { forgetDirectHome, storedDirectHome } from "./direct-home.js";
import { showHomeConnection } from "./home-status.js";
import { closeLiveViews, renderLiveNotice } from "./live-view.js";
import { hideMultivistaNotice } from "./report.js";
import { closeTransport } from "./transport/transport.js";
import * as pageLife from "./page-life.js";

const DISCONNECT_TIMEOUT_MS = 10000;

function stopRemoteViewing() {
  // A phone resuming an older page may still have a module from before tracing.
  pageLife.forgetPageTrace?.();
  closeLiveViews();
  setGuardOffUntil(0);
  renderLiveNotice();
}

// Stop this page only. A revoked phone can still use its local library without unpairing another tab.
function leaveThisTab() {
  leaveMultivista();
  closeTransport();
  stopRemoteViewing();
  if (watching || watchStartRunning) stopWatching();
  closeCamera();
  hideMultivistaNotice();
  showHomeConnection("none");
  initMoreScreen();
  $("phone-tools").hidden = true;
}

function leaveComputer(replaced = false) {
  leaveThisTab();
  if (replaced) {
    // The earlier computer may have denied this tab before a rescan succeeded elsewhere.
    closeJoiningScreen();
    // A tap in the previous tab can trigger a diagnostic request before its own click handler.
    // Leave the new pairing in storage and let that click finish in the now-local tab.
    if (!$("toast").classList.contains("is-on"))
      showToast(
        storedDirectHome() && has("homeComputer.tabOffline") ? "homeComputer.tabOffline" : "homeComputer.disconnected",
        "watch.close",
        hideToast,
      );
    return;
  }
  showJoiningScreen(msg("homeComputer.disconnected"), msg("homeComputer.videosRemain"), true, true);
}

function sameComputer() {
  return !DIRECT_HOME || storedDirectHome()?.fingerprint === DIRECT_HOME.fingerprint;
}

export function initPhoneTools() {
  const originalToken = DIRECT_HOME && pairingToken();
  const button = $("disconnect-phone");
  const error = $("disconnect-error");
  const computerName = $("phone-computer-name");
  const caption = document.createElement("span");
  button.replaceChildren(caption);
  let name = "";
  // A one-line button can shorten a long name. Keep the complete name beside it on narrow phones.
  function fitName() {
    computerName.hidden = !name || caption.scrollWidth <= caption.clientWidth;
  }
  new ResizeObserver(fitName).observe(caption);
  function available() {
    const paired = IS_MULTIVISTA && Boolean(pairingToken()) && sameComputer();
    $("phone-tools").hidden = !paired;
    return paired;
  }
  function showTools(computer) {
    if (!available()) return;
    name = computer || "";
    computerName.textContent = name;
    showText(caption, name ? "homeComputer.disconnect" : "homeComputer.disconnectFromComputer", { computer: name });
    fitName();
  }
  showTools();
  button.onclick = async () => {
    if (button.disabled || !available()) return;
    const token = pairingToken();
    if (!confirm(t("homeComputer.confirmDisconnect", { computer: name || t("homeComputer.thisComputer") }))) return;
    button.disabled = true;
    error.hidden = true;
    const controller = new AbortController();
    try {
      const result = await withTimeout(
        multivistaFetch("_pairing/disconnect", { method: "POST", signal: controller.signal }),
        DISCONNECT_TIMEOUT_MS,
      );
      if (!available() || pairingToken() !== token) return;
      // If the reply was lost, retrying with the removed token returns a refusal.
      if (result.status !== 204 && result.status !== 401) {
        error.hidden = false;
        return;
      }
      forgetPairingDeviceKey();
      if (DIRECT_HOME) forgetDirectHome();
      localStorage.removeItem(PAIRING_TOKEN_KEY);
      leaveComputer();
    } catch (failure) {
      controller.abort();
      if (available() && pairingToken() === token) error.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
  // Other pages share the token, but each owns its own live connections.
  addEventListener("storage", (event) => {
    if (!IS_MULTIVISTA) return;
    const pairingChanged = event.key === PAIRING_TOKEN_KEY || event.key === null;
    const token = pairingToken();
    if (pairingChanged && !token) return leaveComputer();
    // Only leave after both values have changed. Either part can arrive first during a rescan.
    if (originalToken && token && token !== originalToken && !sameComputer() && storedDirectHome()) {
      error.hidden = true;
      return leaveComputer(true);
    }
    if (!available() || pairingChanged) error.hidden = true;
  });
  function leaveIfReplaced() {
    if (sameComputer()) return false;
    leaveComputer(true);
    return true;
  }
  return { paired: showTools, refused: stopRemoteViewing, leaveIfReplaced, leaveThisTab };
}
