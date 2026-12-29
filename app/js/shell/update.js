// Version guards, waiting updates and safe reloads.
import { $ } from "../core/dom.js";
import { sleep } from "../core/timing.js";
import { PAGE_VERSION, cacheVersion, compareVersions, declaredVersion } from "../core/version.js";
import { log } from "../core/log.js";
import { showText } from "../i18n/text-bindings.js";
import { showToast } from "../ui/status.js";
import { memoryOnlyIds } from "../storage/visit-store.js";
import { recording, storingCount, watching } from "../state/activity.js";
import { downloadProgress } from "../finder/catalog.js";
import { isSharingToGallery, saveRunning } from "../export/saved-state.js";
import { finishVisit } from "../recording/recorder.js";
import { stopWatching, watchStartRunning } from "../watch/watch-session.js";
import { isDeviceTestRunning } from "../screens/settings-panel.js";
import { choosingVisits } from "../screens/save-button.js";
import { reelRunning } from "../screens/reel-dialog.js";
import { pageRegistration, registerWorker, retireFolderRegistration } from "./worker-registration.js";
let controllingWorkerVersion = "";
export function workerVersionParameter() {
  return controllingWorkerVersion ? "&serviceWorker=" + controllingWorkerVersion : "";
}
let reloading = false;
export function initUnloadGuard() {
  addEventListener("beforeunload", (unloadEvent) => {
    // Avoid replacing an outgoing navigation with a deferred update.
    touched = true;
    if (!reloading && (recording || storingCount)) {
      unloadEvent.preventDefault();
      unloadEvent.returnValue = true;
    }
  });
}
// Older browsers require returnValue to trigger the unload warning.
// The one-use request from a successful scan belongs to this tab. Keep this page until the
// computer answers and the camera can start, without setting a persistent resume flag.
let joiningCamera = false;
export function holdJoinedCamera(verification) {
  joiningCamera = true;
  const release = () => {
    joiningCamera = false;
  };
  verification.then(release, release);
}
function isAppBusy() {
  return (
    joiningCamera ||
    watching ||
    reelRunning ||
    !!document.querySelector(".dialog.is-on, dialog[open]") ||
    !$("identify-camera").hidden ||
    !$("tour").hidden ||
    Object.keys(downloadProgress).length > 0 ||
    saveRunning === true ||
    isSharingToGallery() ||
    isDeviceTestRunning() ||
    memoryOnlyIds.size > 0
  );
}
// Busy operations include finder downloads, folder writes, device checks and unstored visits.
// The update rule is defined in docs/UPDATES.md. Automatic takeover occurs only on an untouched new page
// or when a busy operation ends. Watching, starting and storing visits prevent automatic reloads.
// Camera access can require a new tap after reload; a manually stopped visit may finish storing 1.5 s later.
const RESUME_FLAG = "pajaritos-resume";
// Expires a pending resume that cannot start within this interval, including when camera permission needs a tap.
const RESUME_MAX_AGE_MS = 3600e3;
// Bounds the storage wait for a reload requested through Multivista or the UI.
const STORING_MAX_MS = 15000;
// Bounds the wait for controller change after requesting takeover.
const TAKEOVER_MAX_MS = 10000;
// A controller that does not answer within this interval predates the update protocol.
const VERSION_ANSWER_MS = 1500;
// Bounds the guard wait for the matching release and the Multivista update search while watching continues.
const GUARD_UPDATE_MS = 20000,
  GUARD_OLD_WORKER_MS = 60000,
  ORDER_LOOK_MS = 60000;
// The guard tries takeover once, then a clean reload. Persistent version disagreement starts the available app
// instead of looping indefinitely.
const GUARD_ROUND = "pajaritos-guard-round";
let touched = false,
  updateWaiting = false,
  guardUpdating = false,
  askingNow = false,
  reloadStarted = false;
let newerController = false,
  applying = null;
// controllingWorkerVersion is sent with each log line via the serviceWorker field:
// a build name for a current worker, "old" for a worker without this protocol, or "none".
let startAllowed = null;
export let guardAgreed;
export function initGuardAgreement() {
  guardAgreed = new Promise((resolve) => {
    startAllowed = resolve;
  });
}
// A touch defers an update. It does not cancel an automatic start: it can be the hand that
// puts the phone on its stand. Typing, or leaving the page, is a decision to do something else.
let startInterrupted = false;
export function initUpdateTouch() {
  const defer = () => {
    touched = true;
  };
  const interrupt = () => {
    touched = true;
    startInterrupted = true;
  };
  addEventListener("pointerdown", defer, { capture: true, passive: true });
  addEventListener("keydown", interrupt, { capture: true });
  addEventListener("pagehide", interrupt);
  return () => touched;
}
export function automaticStartInterrupted() {
  return startInterrupted;
}
function setResumeFlag() {
  try {
    localStorage.setItem(RESUME_FLAG, String(Date.now()));
  } catch (error) {}
}
export function dropResumeFlag() {
  try {
    localStorage.removeItem(RESUME_FLAG);
  } catch (error) {}
}
// The resume flag stores its timestamp; the legacy value "1" starts its expiry at the first read.
export function resumePending() {
  let value = null;
  try {
    value = localStorage.getItem(RESUME_FLAG);
  } catch (error) {}
  if (value === null) return false;
  if (value === "1") {
    setResumeFlag();
    return true;
  }
  const age = Date.now() - Number(value);
  if (!Number.isSafeInteger(+value) || Number(value) <= 1 || age < 0 || age > RESUME_MAX_AGE_MS) {
    dropResumeFlag();
    return false;
  }
  return true;
}
// A reload would discard the active visit selection.
const isUpdateBusy = () => isAppBusy() || watchStartRunning || choosingVisits || guardUpdating || resumePending();
const isStoringVisits = () => storingCount > 0;
function reloadPage() {
  const url = new URL(location.href);
  url.searchParams.set("r", Date.now().toString(36));
  reloadStarted = reloading = true;
  location.replace(url.toString());
}
// Reload waits until watching, startup and recording have stopped and pending visits are stored.
// An explicit reload may proceed after STORING_MAX_MS.
function reloadOnce(evenWhileStoring) {
  if (reloadStarted || watching || watchStartRunning || recording || (isStoringVisits() && !evenWhileStoring))
    return false;
  reloadPage();
  return true;
}
function askWorker(worker, message, timeoutMs) {
  return new Promise((resolve) => {
    const channel = new MessageChannel(),
      timer = setTimeout(() => resolve(null), timeoutMs);
    channel.port1.onmessage = (messageEvent) => {
      clearTimeout(timer);
      resolve(messageEvent.data || null);
    };
    try {
      worker.postMessage(message, [channel.port2]);
    } catch (error) {
      clearTimeout(timer);
      resolve(null);
    }
  });
}
// Returns true on controller change, false after timeoutMs.
const controllerChanged = (timeoutMs) =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    const changed = () => {
      clearTimeout(timer);
      resolve(true);
    };
    navigator.serviceWorker.addEventListener("controllerchange", changed, { once: true });
  });
// Listens for controller change before asking for takeover because activation can precede the reply.
// A legacy worker may take over without replying. Returns true on takeover or agreement; silence without change refuses.
async function takeOver(waiting) {
  askingNow = true;
  try {
    const changed = controllerChanged(TAKEOVER_MAX_MS);
    const reply = askWorker(waiting, { type: "activate-update" }, TAKEOVER_MAX_MS);
    const first = await Promise.race([reply, changed.then((change) => (change ? { type: "changed" } : null))]);
    if (first && first.type === "changed") return true;
    const answer = first || (await reply);
    if (!answer || answer.type === "refused") return false;
    await changed;
    return true;
  } finally {
    askingNow = false;
  }
}
// Returns the current waiting worker or the first within timeoutMs, otherwise null.
function versionWaiting(registration, timeoutMs) {
  return new Promise((resolve) => {
    const since = Date.now(),
      look = () => {
        if (registration.waiting || Date.now() - since >= timeoutMs) resolve(registration.waiting || null);
        else setTimeout(look, 500);
      };
    look();
  });
}
async function waitForStoredVisits() {
  const since = Date.now();
  while (isStoringVisits() && Date.now() - since < STORING_MAX_MS) await sleep(300);
}
function showUpdateNotice(otherWindow) {
  updateWaiting = true;
  showToast(
    otherWindow
      ? "settings.thereSANewVersionItInstallsWhenYou3"
      : watching
        ? "settings.thereSANewVersionItInstallsWhenYou"
        : "settings.thereSANewVersionItInstallsWhenYou2",
    "settings.updateNow",
    () => {
      if (watching) stopWatching();
      applyUpdate();
    },
  );
  // An explicit update does not request automatic watch resumption.
}
// Checks busy state before takeover, after pending storage, and immediately before reload.
// Any busy check defers the update and shows the notice.
function applyUpdate({ untouchedOnly = false } = {}) {
  return (
    applying ||
    (applying = applyUpdateNow(untouchedOnly).finally(() => {
      applying = null;
    }))
  );
}
async function applyUpdateNow(untouchedOnly) {
  // User input can arrive during storage, registration lookup or another window's reply.
  const mustWait = () => (untouchedOnly && touched) || isUpdateBusy();
  if (reloadStarted || guardUpdating) return;
  if (mustWait()) {
    showUpdateNotice();
    return;
  }
  await waitForStoredVisits();
  if (mustWait() || isStoringVisits()) {
    showUpdateNotice();
    return;
  }
  const registration = await pageRegistration().catch(() => null);
  const waiting = registration && registration.waiting;
  if (!waiting && !newerController) {
    updateWaiting = false;
    return;
  }
  if (mustWait() || isStoringVisits()) {
    showUpdateNotice();
    return;
  }
  showToast("settings.updatingTheApp");
  if (waiting && !(await takeOver(waiting))) {
    showUpdateNotice(true);
    return;
  }
  if (mustWait() || !reloadOnce()) showUpdateNotice();
}
// True when a worker carries this page's own release: the same name published again with other file hashes
// (bump_version.mjs without a number). Nothing a person sees changes, so it needs no notice and no reload.
async function isSameRelease(worker) {
  return (await workerVersion(worker)).version === PAGE_VERSION;
}
// An installed worker takes over on an untouched new page; otherwise the notice defers it. A worker of this page's
// own release waits silently for the next untouched start or for every app page to close.
async function versionIsWaiting(worker) {
  if (guardUpdating || reloadStarted) return;
  if (!touched && !isUpdateBusy() && !isStoringVisits()) applyUpdate({ untouchedOnly: true });
  else if (!(await isSameRelease(worker))) showUpdateNotice();
}
// A busy operation ending allows a waiting update to install.
export function updateIfIdle() {
  if (updateWaiting && !isUpdateBusy()) applyUpdate();
}
// The waiting worker polls every page before takeover. Busy, storing or touched pages refuse to avoid disruption.
// The requesting page refuses only while watching or storing.
function answerTheWorker(messageEvent) {
  const message = messageEvent.data || {};
  if (message.type === "install-error") {
    log(`update: ${message.version} install failed: ${message.reason}`);
    return;
  }
  if (message.type !== "may-update?" || !messageEvent.ports[0]) return;
  const busy = askingNow
    ? watching || watchStartRunning || isStoringVisits()
    : isUpdateBusy() || isStoringVisits() || touched;
  messageEvent.ports[0].postMessage({ type: "may-update", busy });
}
// The Multivista update command searches for a release for at most ORDER_LOOK_MS while watching continues.
// It then follows reloadWhenStored, including when no new worker exists, because the command also requests a reload.
export async function updateOnCommand() {
  const registration = navigator.serviceWorker && (await pageRegistration().catch(() => null));
  if (registration) {
    registration.update().catch(() => {});
    await versionWaiting(registration, ORDER_LOOK_MS);
  }
  await reloadWhenStored();
}
// multivista.reconnectMultivista and the update command store the active visit before reloading.
// A waiting worker uses the same reload; an active watch requests resumption afterward.
// Reconnection may also require accepting the home certificate.
export async function reloadWhenStored() {
  if (reloadStarted) return;
  // Prevents concurrent reload paths.
  reloadStarted = true;
  if (watching) {
    setResumeFlag();
    stopWatching();
  } else if (recording) finishVisit();
  await waitForStoredVisits();
  const registration = navigator.serviceWorker && (await pageRegistration().catch(() => null));
  if (registration && registration.waiting) await takeOver(registration.waiting);
  reloadStarted = false;
  // A watch started during the update takes priority; the notice defers takeover.
  if (!reloadOnce(true)) {
    log("reload: no, watching started");
    if (newerController || updateWaiting) showUpdateNotice();
  }
}
// Once the site answers, removes version caches and the worker, then reloads from the network.
// Visits, settings, downloaded finders and shared assets remain. An unreachable site returns false without deleting data.
async function performCleanUpdate() {
  try {
    const response = await fetch("sw.js?check=" + Date.now(), { cache: "no-store" });
    if (!response.ok) throw new Error(response.status);
  } catch (error) {
    return false;
  }
  try {
    await Promise.all(
      (await caches.keys())
        .filter((cacheName) => cacheVersion(cacheName))
        .map((cacheName) => caches.delete(cacheName)),
    );
  } catch (error) {}
  try {
    await Promise.all(
      (await navigator.serviceWorker.getRegistrations()).map((registration) => registration.unregister()),
    );
  } catch (error) {}
  log("update the app: copy deleted, downloading it again");
  reloadPage();
  return true;
}
// The guard compares the page version with its serving worker, or sw.js from the network when uncontrolled.
// A mismatch updates before automatic startup; without a connection or version reply, the available app starts.
// One reply identifies both the controller's release and its complete cache marker.
async function workerVersion(worker) {
  const answer = await askWorker(worker, { type: "version?" }, VERSION_ANSWER_MS);
  const version = cacheVersion(answer?.version) ?? undefined;
  return { version, whole: answer?.whole === true };
}
async function versionServing() {
  const controller = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (controller) {
    const { version, whole } = await workerVersion(controller);
    if (version) return { served: version, worker: version, completeController: whole ? controller : null };
  }
  let served = null;
  try {
    served = declaredVersion(await (await fetch("sw.js", { cache: "no-store" })).text());
  } catch (error) {}
  if (controller) return { served: served ? "old" : "offline", worker: "old" };
  return { served: served || "offline", worker: "none" };
}
// On agreement, clears the guard notice and leaves any waiting update to the regular update notice.
function startAnyway(versionWaits) {
  guardUpdating = false;
  delete document.documentElement.dataset.updating;
  $("toast").classList.remove("is-on");
  startAllowed();
  if (versionWaits) showUpdateNotice();
}
// A blocked or read-only session store must not restart the same update forever.
// reloadPage already marks the URL, so allow one attempt without deleting a saved release.
function previousGuardRounds() {
  try {
    const rounds = Number(sessionStorage.getItem(GUARD_ROUND)) || 0;
    const next = String(rounds + 1);
    sessionStorage.setItem(GUARD_ROUND, next);
    if (sessionStorage.getItem(GUARD_ROUND) === next) return rounds;
  } catch (error) {}
  return new URL(location.href).searchParams.has("r") ? 2 : 0;
}
// Watching or storing during the guard prevents reload.
const guardMustWait = () => joiningCamera || watching || watchStartRunning || recording || isStoringVisits();
async function guardVersions() {
  const { served, worker, completeController } = await versionServing();
  // A worker that claimed the page while the guard asked has already been noted.
  if (!controllingWorkerVersion) controllingWorkerVersion = worker;
  if (served === PAGE_VERSION || served === "offline") {
    try {
      sessionStorage.removeItem(GUARD_ROUND);
    } catch (error) {}
    startAllowed();
    return;
  }
  guardUpdating = true;
  document.documentElement.dataset.updating = "";
  showToast("settings.updatingTheApp");
  const rounds = previousGuardRounds();
  log(
    served === "old"
      ? "startup: a service worker older than this rule serves the app, updating"
      : `startup: the app is ${PAGE_VERSION} and ${served} serves it, updating`,
  );
  if (rounds >= 2) {
    startAnyway();
    return;
  }
  if (rounds === 1) {
    if (guardMustWait() || !(await performCleanUpdate())) startAnyway();
    return;
  }
  const registration = navigator.serviceWorker && (await pageRegistration().catch(() => null));
  // Without a service worker, the host supplies the complete release.
  if (!registration) {
    if (touched || !reloadOnce()) startAnyway();
    return;
  }
  // Another release can start installing while the page catches up to the active worker.
  const ahead =
    completeController &&
    completeController === navigator.serviceWorker.controller &&
    completeController === registration.active &&
    completeController.state === "activated" &&
    compareVersions(served, PAGE_VERSION) > 0;
  if (ahead) newerController = true;
  const defer = () => touched || guardMustWait() || choosingVisits || isAppBusy() || resumePending();
  if (defer()) {
    startAnyway(!!registration.waiting || newerController);
    return;
  }
  if (ahead && !registration.waiting && !registration.installing) {
    if (!reloadOnce()) startAnyway(true);
    return;
  }
  registration.update().catch(() => {});
  const waiting = await versionWaiting(registration, served === "old" ? GUARD_OLD_WORKER_MS : GUARD_UPDATE_MS);
  if (defer()) {
    startAnyway(!!waiting || newerController);
    return;
  }
  // A busy or legacy window refusing takeover leaves both pages unchanged.
  if (waiting && !(await takeOver(waiting))) {
    startAnyway(true);
    return;
  }
  if (!waiting && served === "old") {
    if (guardMustWait() || !(await performCleanUpdate())) startAnyway();
    return;
  }
  if (defer() || !reloadOnce()) startAnyway(!!waiting || newerController);
}
// The worker of a first installation, once it controls the page.
async function noteFirstController() {
  const controller = navigator.serviceWorker.controller;
  const version = controller && (await workerVersion(controller)).version;
  if (version) controllingWorkerVersion = version;
}
// Registers the worker, checks for updates every 30 minutes and on visibility restoration,
// answers takeover questions and starts the version guard.
function initUpdate() {
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", answerTheWorker);
    if (navigator.serviceWorker.startMessages) navigator.serviceWorker.startMessages();
    let hadController = !!navigator.serviceWorker.controller;
    async function handleServiceWorkerControllerChange() {
      // The first installation already matches its page and needs no reload. It claims the page while it runs, so
      // the log lines name that worker from then on instead of the "none" the page started with.
      if (!hadController) {
        hadController = true;
        noteFirstController();
        return;
      }
      // The requesting page reloads itself; another page that agreed waits until idle.
      // Both may temporarily run under the new worker before reloading.
      if (askingNow || guardUpdating || reloadStarted) {
        newerController = true;
        return;
      }
      // A page that reloaded before the worker of its own release finished taking over is already current.
      const controller = navigator.serviceWorker.controller;
      const version = controller && (await workerVersion(controller)).version;
      if (version === PAGE_VERSION) {
        controllingWorkerVersion = version;
        return;
      }
      newerController = true;
      updateWaiting = true;
      // Input can arrive after this tab agreed and before another tab finished activating the worker.
      if (!isUpdateBusy()) applyUpdate({ untouchedOnly: true });
    }
    navigator.serviceWorker.addEventListener("controllerchange", handleServiceWorkerControllerChange);
    registerWorker()
      .then((registration) => {
        retireFolderRegistration(registration).catch(() => {});
        setInterval(() => registration.update().catch(() => {}), 30 * 60e3);
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") registration.update().catch(() => {});
        });
        // An update can start before register() resolves. Follow its current state as well as future events.
        const observed = new WeakSet();
        function follow(worker) {
          if (!worker || observed.has(worker)) return;
          observed.add(worker);
          function stateChanged() {
            if (worker.state === "installing" || worker.state === "parsed") return;
            worker.removeEventListener("statechange", stateChanged);
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              guardAgreed.then(() => {
                // A veto handled by the guard already left an explicit update action.
                if (!updateWaiting && registration.waiting === worker) versionIsWaiting(worker);
              });
            } else if (worker.state === "redundant") {
              log("update: the new version could not be stored whole, keeping the previous one");
            }
          }
          worker.addEventListener("statechange", stateChanged);
          stateChanged();
        }
        function checkRegistration() {
          follow(registration.installing);
          follow(registration.waiting);
        }
        registration.addEventListener("updatefound", checkRegistration);
        checkRegistration();
      })
      .catch(() => {});
  }
  guardVersions();
}
// settings.updateTheApp checks site reachability and waits for pending storage before clearing the build caches
// (pajaritos-<build>) and the worker, then reloads from the network. IndexedDB visits, localStorage settings, downloaded finders
// and shared libraries/models in pajaritos-files remain available.
async function cleanUpdate() {
  const updateButton = $("clean-update"),
    updateNotice = $("clean-update-notice");
  updateButton.disabled = true;
  try {
    const response = await fetch("sw.js?check=" + Date.now(), { cache: "no-store" });
    if (!response.ok) throw new Error(response.status);
  } catch (error) {
    showText(updateNotice, "settings.iCouldnTReachTheAppSSiteSo");
    updateButton.disabled = false;
    return;
  }
  showText(updateNotice, "settings.updating");
  if (recording) finishVisit();
  if (watching) stopWatching();
  const startedAt = Date.now();
  while (storingCount && Date.now() - startedAt < 15000) await sleep(300);
  if (!(await performCleanUpdate())) {
    showText(updateNotice, "settings.iCouldnTReachTheAppSSiteSo");
    updateButton.disabled = false;
  }
}
export function initCleanUpdate() {
  $("clean-update").onclick = cleanUpdate;
}
export function initUpdateRule() {
  initUpdate();
}
