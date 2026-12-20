// Device reports sent to the home Multivista server.
import { checkSpeciesUpdate } from "../species/species-model.js";
import { DIRECT_HOME, IS_MULTIVISTA } from "../core/env.js";
import { debugEnabled } from "../core/flags.js";
import { logError } from "../core/error-report.js";
import { t } from "../i18n/i18n.js";
import { showText } from "../i18n/text-bindings.js";
import { onBacklogProgress, replaceResendTimer, replaceUploadFailed, resendTimer, uploadFailed } from "./uploads.js";
import { reloadWhenStored } from "../shell/update.js";
export function initMultivistaNotice() {
  // always visible while it is on
  if (IS_MULTIVISTA) {
    const notice = document.createElement("div"),
      noticeText = document.createElement("span");
    notice.id = "multivista-banner";
    noticeText.id = "multivista-banner-text";
    noticeText.textContent = t("multivista.multivistaPicturesOnTheHomeComputer");
    const progress = document.createElement("div");
    progress.id = "multivista-backlog";
    progress.setAttribute("role", "status");
    progress.hidden = true;
    onBacklogProgress((n) => {
      progress.hidden = !n;
      if (n) showText(progress, "multivista.uploadingStoredVisits", { n });
    });
    notice.append(noticeText, progress);
    document.body.appendChild(notice);
    // Measure again when the phone turns, text grows, or the live-view notice changes.
    const applyNoticeHeight = () =>
      document.documentElement.style.setProperty(
        "--multivista-banner-height",
        notice.getBoundingClientRect().height + "px",
      );
    new ResizeObserver(applyNoticeHeight).observe(notice, { box: "border-box" });
    applyNoticeHeight();
  }
}
export function hideMultivistaNotice() {
  document.getElementById("multivista-banner")?.remove();
  document.documentElement.style.removeProperty("--multivista-banner-height");
  showReconnectNotice(false);
}
let failedReports = 0;
// A visit's upload that didn't arrive (Multivista down, or out of reach): the visits it lacks are sent again as soon as
// a report arrives again, without a reload (see uploadMissingVisits)
export function trackDelivery(requestPromise) {
  requestPromise
    .then((response) => {
      if (!IS_MULTIVISTA) return;
      // Pairing has its own recovery screen. Reloading would just submit the same refused token.
      if (response.status === 401) {
        showReconnectNotice(false);
        return;
      }
      if (!response.ok) throw response;
      const wasRestored = failedReports > 0 || uploadFailed;
      failedReports = 0;
      showReconnectNotice(false);
      if (wasRestored) {
        if (!DIRECT_HOME) checkSpeciesUpdate();
        replaceUploadFailed();
        clearTimeout(resendTimer);
        replaceResendTimer();
      }
    })
    .catch(() => {
      if (IS_MULTIVISTA && ++failedReports >= 5) showReconnectNotice(true);
    });
}
// The Multivista reconnect action reloads through reloadWhenStored after pending visits are stored.
// A reload also lets the browser request the home certificate again.
function reconnectMultivista() {
  reloadWhenStored();
}
function showReconnectNotice(isVisible) {
  let notice = document.getElementById("multivista-reconnect");
  if (!notice && isVisible) {
    notice = document.createElement("button");
    notice.id = "multivista-reconnect";
    notice.onclick = reconnectMultivista;
    notice.textContent = t("multivista.reconnectMultivista");
    notice.title = t("multivista.canTReachTheHomeComputerTapToReload");
    notice.style.cssText =
      "position:fixed;left:calc(var(--rail,0px) + 12px);right:max(12px,env(safe-area-inset-right));top:calc(max(env(safe-area-inset-top),var(--multivista-banner-height,0px)) + 12px);z-index:10;min-height:48px;background:#fff1c7;color:#5a4300;border-radius:14px;box-shadow:0 2px 12px rgba(0,0,0,.25);font-size:15px";
    document.body.appendChild(notice);
  }
  if (notice) notice.hidden = !isVisible;
}
// Only a paired or home-network page has somewhere to report errors.
let listening = false;
export function initErrorLogging() {
  if (listening || !debugEnabled || !IS_MULTIVISTA) return;
  listening = true;
  addEventListener("error", (event) => {
    const file = event.filename?.split(/[?#]/, 1)[0].split("/").pop();
    const place = file && /^[a-z0-9._-]+\.js$/i.test(file) ? " at " + file + ":" + event.lineno : "";
    logError("uncaught error" + place, event.error || event.message);
  });
  addEventListener("unhandledrejection", (event) => logError("unhandled rejection", event.reason));
}
