// How the previous page ended, for the home computer's log (Multivista mode only).
// A page the browser kills (out of memory, or discarded in the background) gets no event and logs nothing, so its
// last line is all the log shows. While it runs, the page leaves a small record of being alive; a page that closes
// normally (a reload, an update, the tab closed) marks it closed. A start that finds the record still open reports
// that the page before it was killed, when it was last alive, whether it was on screen and how much memory it used.
import { debugEnabled } from "../core/flags.js";
import { IS_MOBILE } from "../core/device.js";
import { startLiveDebug } from "./live-debug.js";
import { DIRECT_HOME, IS_MULTIVISTA } from "../core/env.js";
import { PAGE_VERSION } from "../core/version.js";
import { log } from "../core/log.js";
import { wireClockTime } from "../i18n/format.js";
import { pairingToken, workerLogTarget } from "../protocol/multivista.js";
import { observeActivity, recording, watching } from "../state/activity.js";

const PAGE_LIFE_KEY = "pajaritos-page-life";
const ALIVE_EVERY_MS = 15e3,
  MEMORY_LINE_EVERY_MS = 300e3;

// The JS heap of the page itself in MB (Chrome only; workers and media are not counted), or null.
function heapMegabytes() {
  const memory = performance.memory;
  return memory && memory.usedJSHeapSize ? Math.round(memory.usedJSHeapSize / 1e6) : null;
}

function writeRecord(record) {
  try {
    localStorage.setItem(PAGE_LIFE_KEY, JSON.stringify(record));
  } catch (error) {}
}

function readRecord() {
  try {
    return JSON.parse(localStorage.getItem(PAGE_LIFE_KEY) || "null");
  } catch (error) {
    return null;
  }
}

// The log line for a previous page that never closed, or "" when it closed normally or there was none.
export function previousEndLine(record, nowAt, wasDiscarded) {
  if (!record || record.closed || !record.aliveAt) return "";
  const state = [
    record.visible ? "on screen" : "in the background",
    record.recording ? "recording" : record.watching ? "watching" : "not watching",
    Number.isFinite(record.heapMb) ? `JS heap ${record.heapMb} MB` : "",
    /^v[0-9]+(?:\.[0-9]+)?$/.test(record.version) ? record.version : "",
  ].filter(Boolean);
  return (
    `the previous page was killed without closing: last alive at ${wireClockTime(record.aliveAt)} (${state.join(", ")}), ` +
    `${Math.round((nowAt - record.aliveAt) / 60e3)} min before this start` +
    (wasDiscarded ? " · the browser discarded it" : "")
  );
}

// Only fixed app actions can enter the trace, including when reading an older page's storage.
// Never use a label, input value, filename, visit id or a dynamic control's id.
const BUTTONS =
  " appearance-calm appearance-glass install-open full-screen-toggle help install-button install-dismiss " +
  " tab-watch tab-identify tab-visits tab-species tab-settings tab-more example-pause nobody-here " +
  " back-to-watch watch-toggle watch-sound-toggle zone-toggle zone-clear identify-shoot identify-choose " +
  " photo-return identify-shutter identify-cancel reel-open show-videos show-photos choose-visits " +
  " visit-filters visit-earlier visit-day-label visit-later visit-open-species visit-clear-species " +
  " visit-open-saved visit-clear-saved visit-only-unconfirmed visit-clear finish-selection save-pending " +
  " visit-select-results visit-review visit-previous visit-next visit-previous-end visit-next-end " +
  " guide-recent guide-name guide-credits guide-more guide-next show-settings show-stats about-open " +
  " stats-earlier stats-day-label stats-later stats-hourly stats-weekdays stats-more scan-computer-code " +
  " disconnect-phone country-retry device-test-start pick-folder ignored-spots-forget finder-device " +
  " reset-ranges delete-saved delete-all settings-tab-camera settings-tab-species settings-tab-privacy " +
  " settings-tab-appearance settings-tab-connection settings-tab-advanced clean-update more-install " +
  " more-scan more-about more-privacy more-credits picker-by-day picker-by-week picker-close " +
  " picker-previous picker-next picker-full-month picker-all picker-interval picker-recent filter-close " +
  " filter-unconfirmed filter-clear filter-apply guide-close visit-close video-play visit-sound " +
  " video-full-screen speed-normal speed-slow frame-back frame-forward video-track visit-save photo-save " +
  " photo-close reel-close reel-create reel-save sound-enable sound-cancel whats-new-ok install-finish " +
  " whats-new-open about-privacy-open about-credits-open about-close about-privacy-close " +
  " about-credits-close welcome-help welcome-start welcome-scan welcome-skip tour-back tour-next tour-skip " +
  " toast-action ";
function isButton(id) {
  return typeof id === "string" && /^[a-z-]+$/.test(id) && BUTTONS.includes(" " + id + " ");
}
const ACTIONS = [
  "button",
  "visible",
  "hidden",
  "watch-on",
  "watch-off",
  "recording-on",
  "recording-off",
  "language",
  "country",
];
const HANDLER = /^(watch-start|watch-stop|tab-(?:watch|identify|visits|species|settings|more))$/;
function knownAction(id) {
  return (
    typeof id === "string" &&
    (ACTIONS.includes(id) ||
      isButton(id) ||
      (/(?:-request|-finished)$/.test(id) && HANDLER.test(id.replace(/-(request|finished)$/, ""))))
  );
}

let page,
  watchWorker,
  disconnected = false;
export function notePageAction(id) {
  if (debugEnabled && IS_MULTIVISTA && page && knownAction(id)) page.note(id);
}

// Include asynchronous panel loading. Never wait for diagnostics before invoking a user gesture.
export function timePageAction(id, run) {
  if (!debugEnabled || !IS_MULTIVISTA || !page || !HANDLER.test(id)) return run();
  notePageAction(id + "-request");
  const start = performance.now();
  const finish = () => {
    const ms = Math.round(performance.now() - start);
    notePageAction(id + "-finished");
    if (IS_MULTIVISTA && page) (page.live?.detail || log)(`tap ${id} took ${ms} ms`);
  };
  let result;
  try {
    result = run();
  } catch (error) {
    finish();
    throw error;
  }
  if (result?.then) return Promise.resolve(result).finally(finish);
  finish();
  return result;
}

export function blockedLine(record, startedAt) {
  if (!record || record.startedAt !== startedAt || !Number.isSafeInteger(record.ms) || record.ms <= 2000) return "";
  const last = knownAction(record.last) ? record.last : "none";
  return `main thread blocked ${(record.ms / 1000).toFixed(2)} s (heartbeat gap), last ${last}`;
}

export async function previousPageReport(record, nowAt, wasDiscarded) {
  let line = previousEndLine(record, nowAt, wasDiscarded);
  if (!line || !Number.isSafeInteger(record.startedAt)) return line;
  let blocked = "";
  try {
    const response = await caches.match("_diag-page-blocked", { cacheName: "pajaritos-page-life" });
    if (response) blocked = blockedLine(await response.json(), record.startedAt);
  } catch (error) {}
  const suffix = blocked ? " · " + blocked : "";
  if (Array.isArray(record.trail)) {
    const trail = record.trail
      .slice(-50)
      .filter((item) => Array.isArray(item) && Number.isSafeInteger(item[0]) && knownAction(item[1]))
      .map(([at, id]) => `+${at - record.startedAt} ${id}`);
    // Multivista cuts each line at 2,000 characters, including the phone clock.
    // Keep the latest actions and the stall even on a very long-running page.
    const prefix = " · actions (+ms) ";
    const room = 2000 - 9 - line.length - prefix.length - suffix.length;
    while (trail.length && trail.join(",").length > room) trail.shift();
    if (trail.length) line += prefix + trail.join(",");
  }
  return line + suffix;
}

// Only the watching finder owns a heartbeat. Termination and a single-thread retry detach the old port.
export function monitorPage(worker) {
  if (!IS_MULTIVISTA || disconnected || debugEnabled === false) return;
  // The camera can start before the independent flag request resolves.
  watchWorker = worker;
  if (debugEnabled && page) attachMonitor(worker);
  return () => {
    if (watchWorker !== worker) return;
    watchWorker = null;
    stopPageMonitor();
  };
}

function attachMonitor(worker) {
  try {
    const { port1, port2 } = new MessageChannel();
    const { startedAt } = page;
    worker.postMessage(
      { type: "watchPage", port: port2, startedAt, target: workerLogTarget(), version: PAGE_VERSION },
      [port2],
    );
    port1.onmessage = ({ data }) => {
      const line = blockedLine(data, startedAt);
      if (line && IS_MULTIVISTA && page?.port === port1) log(line);
    };
    stopPageMonitor();
    page.port = port1;
    page.beat();
    page.timer = setInterval(page.beat, 500);
  } catch (error) {}
}

export function stopPageMonitor() {
  if (!page?.port) return;
  clearInterval(page.timer);
  try {
    page.port.postMessage(null);
    page.port.close();
  } catch (error) {}
  page.port = null;
}

// Never carry this computer's action history over to the next pairing.
export function forgetPageTrace() {
  disconnected = true;
  watchWorker = null;
  // Unpairing can precede the flag decision, or happen while diagnostics are disabled.
  // A suspended tab must leave a newer pairing's record untouched.
  if (!pairingToken() || (page?.samePairing() && readRecord()?.startedAt === page.startedAt)) {
    try {
      localStorage.removeItem(PAGE_LIFE_KEY);
    } catch (error) {}
  }
  if (!page) return;
  page.dispose();
  stopPageMonitor();
  page = null;
  observeActivity(null);
}

export function initPageLifeReport() {
  if (!debugEnabled || !IS_MULTIVISTA || page || disconnected) return;
  const startedAt = Date.now();
  // Direct pairings share one public origin. A local computer has its own origin and can approve on this page.
  const token = DIRECT_HOME ? pairingToken() : null;
  const samePairing = () => token === null || pairingToken() === token;
  previousPageReport(readRecord(), startedAt, !!document.wasDiscarded).then((line) => {
    if (line && IS_MULTIVISTA && page?.startedAt === startedAt && samePairing()) log(line);
  });
  const trail = [];
  let flush,
    closed = false;
  const visible = () => !closed && document.visibilityState === "visible";
  const markAlive = () => {
    clearTimeout(flush);
    flush = null;
    if (!IS_MULTIVISTA || page?.startedAt !== startedAt) return;
    if (!samePairing()) return forgetPageTrace();
    writeRecord({
      startedAt,
      trail,
      aliveAt: Date.now(),
      closed,
      visible: visible(),
      watching,
      recording,
      heapMb: heapMegabytes(),
      version: PAGE_VERSION,
    });
  };
  function beat() {
    if (!IS_MULTIVISTA || !page) return stopPageMonitor();
    try {
      page.port?.postMessage({ visible: visible(), last: trail.at(-1)?.[1] });
    } catch (error) {
      stopPageMonitor();
    }
  }
  function note(id) {
    if (closed) return;
    if (trail.length === 50) trail.shift();
    trail.push([Date.now(), id]);
    // A handler that freezes before returning must already have a durable request entry.
    if (id.endsWith("-request")) markAlive();
    else flush ??= setTimeout(markAlive, 250);
    beat();
  }
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const live = IS_MOBILE && startLiveDebug(isButton);
  const aliveTimer = setInterval(markAlive, ALIVE_EVERY_MS);
  const memoryTimer = setInterval(() => {
    const heapMb = heapMegabytes();
    if (heapMb && IS_MULTIVISTA) log(`memory: JS heap ${heapMb} MB`);
  }, MEMORY_LINE_EVERY_MS);
  function dispose() {
    listeners.abort();
    clearTimeout(flush);
    clearInterval(aliveTimer);
    clearInterval(memoryTimer);
    if (live) live.stop();
  }
  page = { startedAt, note, beat, live, dispose, samePairing };
  if (watchWorker) attachMonitor(watchWorker);
  observeActivity(notePageAction);
  document.addEventListener(
    "click",
    (event) => {
      const button = event.target?.closest?.("button");
      if (!button) return;
      notePageAction(isButton(button.id) ? button.id : "button");
    },
    { capture: true, signal: listeners.signal },
  );
  markAlive();
  addEventListener(
    "pagehide",
    () => {
      closed = true;
      beat();
      markAlive();
    },
    options,
  );
  // A page in the back-forward cache can become active again.
  addEventListener(
    "pageshow",
    () => {
      closed = false;
      beat();
      markAlive();
    },
    options,
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      notePageAction(visible() ? "visible" : "hidden");
      markAlive();
      log(visible() ? "page on screen again" : "page hidden (another app or tab in front)");
    },
    options,
  );
}
