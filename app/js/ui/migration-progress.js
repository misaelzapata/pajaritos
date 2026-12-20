// Startup visit migration status, limited to four screen updates per second.
import { has, setLanguage, t } from "../i18n/i18n.js";
import { showStatus } from "./status.js";
import { textIdOf } from "../i18n/text-bindings.js";

export function createMigrationProgress() {
  let lastUpdate = -Infinity;
  return (progress) => {
    // The screen is in use by the time the pass ends, so another message may have taken the line: clear only this one.
    if (!progress) {
      if (textIdOf("status") === "status.preparingYourVisits") showStatus("");
      return;
    }
    const now = performance.now();
    if (progress.done !== progress.total && now - lastUpdate < 250) return;
    lastUpdate = now;
    showStatus("status.preparingYourVisits", progress);
  };
}

// The lock or the database can be waiting for a different tab. Do not skip the lock or clear
// local data. Remove the retry action before any visit migration can start writing.
export function startStorageWait() {
  const cover = document.getElementById?.("first-status");
  if (cover?.lang) setLanguage(cover.lang);
  const original = cover?.textContent;
  let notice, message;
  let finished = false;
  let writing = false;
  function show(longWait) {
    if (finished || (writing && longWait)) return;
    if (!longWait && cover && has("status.openingVisits")) {
      cover.textContent = t("status.openingVisits");
      return;
    }
    if (!notice) {
      notice = document.createElement("div");
      notice.id = "storage-wait";
      message = document.createElement("span");
      message.setAttribute("role", "status");
      notice.append(message);
      document.body.append(notice);
    }
    const text = longWait ? "status.waitingForStorage" : "status.openingVisits";
    message.textContent = has(text) ? t(text) : t("error.appCouldNotStart");
    if (!longWait) return;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button-primary";
    retry.textContent = t("country.retry");
    retry.onclick = () => {
      // The screen is usable while storage waits, so a reload must not end a watch.
      if (!finished && !writing && !document.querySelector?.("#watch-toggle.is-on")) location.reload();
    };
    notice.append(retry);
  }
  const hint = setTimeout(() => show(false), 500);
  const action = setTimeout(() => show(true), 8000);
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(hint);
    clearTimeout(action);
    notice?.remove();
    if (cover) cover.textContent = original;
  }
  // Keep the hint through the read-only scan, but never offer a reload during a write.
  finish.beginPass = () => {
    writing = true;
    clearTimeout(action);
    notice?.remove();
    notice = null;
  };
  return finish;
}
