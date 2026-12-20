// Open the pairing scanner only on request. Explain failures next to the control that launched it.
import { withTimeout } from "../core/timing.js";
import { showText } from "../i18n/text-bindings.js";
import { reportScreenFailure } from "../ui/screen-failure.js";
import { showStatus } from "../ui/status.js";

const SCANNER_LOAD_MS = 8000;
let notice, pending;
export async function openJoinScanner(button) {
  pending?.abort();
  notice?.remove();
  notice = null;
  function report(message) {
    if (!button?.after) return showStatus(message);
    notice?.remove();
    notice = document.createElement("p");
    notice.className = "notice";
    notice.setAttribute("role", "status");
    button.after(notice);
    showText(notice, message);
  }
  // A late import cannot start a camera after the person left the screen, even if they return.
  const request = new AbortController();
  pending = request;
  const { signal } = request;
  const cancel = () => request.abort();
  const left = () =>
    signal.aborted ||
    document.hidden ||
    (button && (!button.isConnected || button.closest("[inert], [hidden]") || !button.getClientRects().length));
  // The module can finish between the start of a new tap and its click.
  document.addEventListener("pointerdown", cancel, { capture: true, passive: true, signal });
  document.addEventListener("click", cancel, { capture: true, signal });
  document.addEventListener("visibilitychange", cancel, { signal });
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") cancel();
    },
    { signal },
  );
  window.addEventListener("pagehide", cancel, { signal });
  const cancelled = new Promise((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true }));
  let progress, scan;
  const hint = setTimeout(() => {
    if (button && !left()) {
      report("watch.gettingReady");
      progress = notice;
    }
  }, 300);
  try {
    const scanner = await withTimeout(Promise.race([import("./join-code-scan.js"), cancelled]), SCANNER_LOAD_MS);
    if (left()) return;
    scan = scanner.scanJoinCode;
  } catch (error) {
    if (left()) return;
    reportScreenFailure("code scan", error);
    // The pairing dialog covers the global notice.
    if (button?.id === "joining-scan") report("status.couldNotOpenScreen");
    return;
  } finally {
    clearTimeout(hint);
    if (progress && notice === progress) {
      progress.remove();
      notice = null;
    }
    if (pending === request) pending = null;
    cancel();
  }
  // The scan session owns its own cancellation, timeout, and dedicated capture from here on.
  await scan(report);
}
