// Status messages, badges and announcements.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { showText, textIdOf, renderText } from "../i18n/text-bindings.js";
import { formatNumber } from "../i18n/format.js";
export function showStatus(text, values) {
  return showText(RUNTIME_DOM_NAMES.status, text, values);
}
// A step's status while its files download (progress from createDownloadMeter), and its own text again once they
// have arrived (progress null). texts names the messages: { preparing, downloading, downloadingSizeUnknown }.
export function showDownloadStatus(texts, progress) {
  if (!progress) return showStatus(texts.preparing);
  const received = formatNumber(progress.receivedBytes / 1e6, 1);
  if (!progress.totalBytes) return showStatus(texts.downloadingSizeUnknown, { received });
  return showStatus(texts.downloading, {
    received,
    total: formatNumber(progress.totalBytes / 1e6, 1),
    n: Math.floor((100 * progress.receivedBytes) / progress.totalBytes),
  });
}
export function showBadge(text) {
  const badgeElement = $("camera-badge");
  if (
    textIdOf(badgeElement) === (text && typeof text === "object" ? text.messageId : text) &&
    badgeElement.textContent === renderText(text)
  )
    return;
  showText(badgeElement, text);
}
export function showToast(text, actionLabel, handleAction) {
  showText(RUNTIME_DOM_NAMES.toastText, text);
  showText(RUNTIME_DOM_NAMES.toastAction, actionLabel || "");
  $("toast-action").hidden = !actionLabel;
  $("toast-action").onclick = () => {
    $("toast").classList.remove("is-on");
    handleAction();
  };
  $("toast").classList.add("is-on");
}
export function hideToast() {
  $("toast").classList.remove("is-on");
}
