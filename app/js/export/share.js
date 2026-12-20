// Individual photo and video sharing.
import { $, RUNTIME_DOM_NAMES } from "../core/dom.js";
import { IS_IOS, IS_MOBILE } from "../core/device.js";
import { showText } from "../i18n/text-bindings.js";
import { stripMetadata } from "../video/strip-metadata.js";
export function download(blob, fileName) {
  const downloadLink = document.createElement("a"),
    blobUrl = URL.createObjectURL(blob);
  downloadLink.href = blobUrl;
  downloadLink.download = fileName;
  document.body.appendChild(downloadLink);
  downloadLink.click();
  downloadLink.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
}
// Sharing requires a direct tap; return the export method, or null on cancellation.
// Desktop browsers and phones without file sharing download instead. Sharing failures report an error and mark nothing.
// Files over the Android share limit of 50 MiB download with a notice; nextShareBatch excludes them.
// shareStartedAt records when a sheet was requested (0: none). Ignore double taps within two seconds.
// Later taps may retry an unresponsive sheet; a late response still marks its own files.
// sheetFileCount records the file count; noticeTarget selects the visits, visit-dialog or summary notice.
export let shareStartedAt = 0,
  sheetFileCount = 0;
// (a margin under Chrome's 50 MiB)
const ANDROID_SHARE_MAX_BYTES = 50 * 2 ** 20 - 1e5;
export function isTooBigToShare(blob) {
  return IS_MOBILE && !IS_IOS && !!blob && blob.size > ANDROID_SHARE_MAX_BYTES;
}
export async function shareFiles(items, noticeTarget = RUNTIME_DOM_NAMES.saveStatus) {
  if (shareStartedAt && Date.now() - shareStartedAt < 2000) return null;
  const shareRequestedAt = (shareStartedAt = Date.now());
  const showShareNotice = (text, values) => {
    const noticeElement = typeof noticeTarget === "string" ? $(noticeTarget) : noticeTarget;
    showText(noticeElement, text, values);
    noticeElement.hidden = false;
  };
  try {
    // [blob, fileName, isStripped]: a video already cleaned when it was stored goes as it is, so the share sheet opens straight
    // Sharing retains user activation only before awaiting; other files are cleaned here.
    if (items.some(([, , isStripped]) => !isStripped))
      items = await Promise.all(
        items.map(async ([blob, fileName, isStripped]) => [isStripped ? blob : await stripMetadata(blob), fileName]),
      );
    if (items.some(([blob]) => !blob)) {
      showShareNotice("visits.theVideoCanTBeRead");
      return null;
    }
    // The plain MIME type, without codecs, lets the share sheet recognize a video.
    const files = items.map(
      ([blob, fileName]) => new File([blob], fileName, { type: (blob.type || "video/mp4").split(";")[0] }),
    );
    let canShareFiles = false;
    try {
      canShareFiles = !!(navigator.canShare && navigator.canShare({ files }));
    } catch (shareCapabilityError) {}
    if (!canShareFiles || !IS_MOBILE) {
      items.forEach(([blob, fileName]) => download(blob, fileName));
      return "download";
    }
    if (files.some(isTooBigToShare)) {
      items.forEach(([blob, fileName]) => download(blob, fileName));
      showShareNotice(
        items.length === 1 ? "visits.itSTooBigForAndroidSShareMenu" : "visits.theyWereTooBigForAndroidSShareMenu",
      );
      return "download";
    }
    sheetFileCount = files.length;
    try {
      await navigator.share({ files });
      return "photos";
    } catch (shareError) {
      // Only explicit cancellation suppresses the notice; browsers identify it through the error message.
      if (!(shareError && shareError.name === "AbortError" && /cancel/i.test(shareError.message || "")))
        showShareNotice("visits.couldnTOpenTheShareMenuTryAgain");
      return null;
    }
  } finally {
    if (shareStartedAt === shareRequestedAt) shareStartedAt = 0;
  }
}
// The share destination is unknown, so individual sharing sets saved to shared rather than true.
// Saved-visit deletion therefore preserves videos whose only external copy may be in a chat.
// The explicit photo-library batch action counts as saved. Prepare its next batch in memory before the tap:
// sheets require a direct tap, and stored Blob slices can stall iOS sharing.
// Visit id -> a Blob containing the video bytes.
