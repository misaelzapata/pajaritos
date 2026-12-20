// Keeping the screen on while watching, and telling the person when the browser refuses.
import { textIdOf } from "../i18n/text-bindings.js";
import { $ } from "../core/dom.js";
import { battery, batteryTag } from "../core/device.js";
import { log } from "../core/log.js";
import { showStatus } from "../ui/status.js";
import { watching } from "../state/activity.js";

const SCREEN_OFF_NOTICE = "status.theScreenWillTurnOffByItselfPlugIn";
let wakeLock = null;
let wakeLockPending = false;
let retryArmed = false;
let refused = false;

// Browsers refuse the lock on a page that reloaded without a tap; the next tap is user activation, so retry then.
function retryOnNextTap() {
  if (retryArmed) return;
  retryArmed = true;
  document.addEventListener(
    "pointerdown",
    () => {
      retryArmed = false;
      requestWakeLock();
    },
    { once: true, capture: true, passive: true },
  );
}

// The notice goes in the status line only, never over the camera and never over the start countdown.
function showRefusal() {
  if (textIdOf($("status")) !== "status.startsInS") showStatus(SCREEN_OFF_NOTICE);
}

// A wake lock keeps the camera active while watching. Reacquire it after visibility or power-saving changes.
export async function requestWakeLock() {
  if (!watching || wakeLockPending || !("wakeLock" in navigator) || document.visibilityState !== "visible") return;
  if (wakeLock && !wakeLock.released) return;
  wakeLockPending = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (!watching || document.visibilityState !== "visible") {
      await lock.release();
      return;
    }
    wakeLock = lock;
    refused = false;
    wakeLock.addEventListener("release", () => {
      if (watching && document.visibilityState === "visible") setTimeout(requestWakeLock, 1000);
    });
    if (textIdOf($("status")) === SCREEN_OFF_NOTICE) showStatus("status.watchingWaitingForBirds");
  } catch (wakeLockError) {
    if (!watching || document.visibilityState !== "visible") return;
    refused = true;
    retryOnNextTap();
    showRefusal();
    log(
      "screen: could not keep it awake (" +
        (wakeLockError.name || wakeLockError) +
        ")" +
        (battery ? `, battery ${batteryTag()}` : ""),
    );
  } finally {
    wakeLockPending = false;
  }
}

// The start countdown hid a refusal; show it once the countdown is over and the lock is still missing.
export function showScreenLockRefusal() {
  if (refused && watching) showRefusal();
}

export function releaseWakeLock() {
  try {
    wakeLock?.release().catch(() => {});
  } catch (wakeLockError) {}
  wakeLock = null;
  refused = false;
}
