// During a UI freeze the finder can still be running. Compare timer progress, animation
// callbacks, input delivery and viewport churn in the same two-second window.
import { debugEnabled } from "../core/flags.js";
import { IS_MULTIVISTA } from "../core/env.js";
import { log } from "../core/log.js";

export function startLiveDebug(isButton) {
  if (!debugEnabled || !IS_MULTIVISTA) return;
  const listeners = new AbortController();
  const options = { capture: true, passive: true, signal: listeners.signal };
  const viewport = window.visualViewport;
  let start = performance.now(),
    lastTick = start,
    lag = 0,
    frames = 0,
    frameRequest;
  let pointer = 0,
    touch = 0,
    clicks = 0,
    resize = 0,
    turn = 0,
    visual = 0;
  let downAt = null,
    downType = "",
    recent = "";
  // A short burst may log a complete tap immediately. During a flood keep the last
  // detail in the periodic line. Never spend more than one additional line per 5 s sustained.
  let tokens = 4,
    refilled = start;
  function detail(line) {
    if (!IS_MULTIVISTA || listeners.signal.aborted) return;
    const now = performance.now();
    tokens = Math.min(4, tokens + (now - refilled) / 5000);
    refilled = now;
    if (tokens >= 1) {
      tokens--;
      log(line);
    } else recent = line;
  }
  function targetId(target) {
    const control = target?.closest?.("button,[role],input,select,a") || target;
    if (isButton(control?.id)) return control.id;
    const role = control?.getAttribute?.("role") || control?.localName;
    return /^(button|tab|link|switch|checkbox|radio|option|input|select|a)$/.test(role) ? role : "other";
  }
  function input(event) {
    const type = event.type;
    if (type === "click") {
      clicks++;
      const delay = downAt === null ? "" : ` ${downType} to click ${Math.round(performance.now() - downAt)} ms`;
      detail(`tap click ${targetId(event.target)}${delay}`);
      downAt = null;
      return;
    }
    if (type.startsWith("pointer")) pointer++;
    else touch++;
    if (type.endsWith("cancel")) downAt = null;
    if (type !== "pointerdown" && type !== "touchstart") return;
    const now = performance.now();
    // iOS delivers both for the same finger.
    if (type === "touchstart" && downType === "pointerdown" && downAt !== null && now - downAt < 100) return;
    downAt = now;
    downType = type;
    detail(`tap ${type} ${targetId(event.target)}`);
  }
  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "touchstart",
    "touchmove",
    "touchend",
    "touchcancel",
    "click",
  ])
    document.addEventListener(type, input, options);
  window.addEventListener("resize", () => resize++, options);
  const orientation = window.screen?.orientation;
  if (orientation?.addEventListener) orientation.addEventListener("change", () => turn++, options);
  else window.addEventListener("orientationchange", () => turn++, options);
  viewport?.addEventListener("resize", () => visual++, options);
  viewport?.addEventListener("scroll", () => visual++, options);
  function frame() {
    frames++;
    frameRequest = requestAnimationFrame(frame);
  }
  frameRequest = requestAnimationFrame(frame);
  const timer = setInterval(() => {
    if (!IS_MULTIVISTA) return stop();
    const now = performance.now();
    lag = Math.max(lag, now - lastTick - 100);
    lastTick = now;
    if (now - start < 2000) return;
    const tab = document.querySelector('[role="tab"][aria-selected="true"]')?.id;
    const overlay = !!document.querySelector(
      "dialog[open],.dialog.is-on,#tour:not([hidden]),#toast.is-on,#joining-screen:not([hidden])",
    );
    const size = viewport ? ` vv ${Math.round(viewport.width)}x${Math.round(viewport.height)}` : "";
    log(
      `ui ${Math.round(now - start)} ms lag ${Math.round(lag)} ms raf ${frames} pointer ${pointer} touch ${touch} click ${clicks}` +
        ` ${document.visibilityState} overlay ${Number(overlay)} tab ${isButton(tab) ? tab : "none"}` +
        ` resize ${resize} turn ${turn} viewport ${visual} ${window.innerWidth}x${window.innerHeight}${size}` +
        (recent ? " · " + recent : ""),
    );
    start = now;
    lag = frames = pointer = touch = clicks = resize = turn = visual = 0;
    recent = "";
  }, 100);
  function stop() {
    listeners.abort();
    cancelAnimationFrame(frameRequest);
    clearInterval(timer);
  }
  return { detail, stop };
}
