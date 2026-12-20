// Shared timing and scheduling helpers.
import { localizedError } from "../i18n/i18n.js";
export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
// Recorder frame delivery needs page tasks to finish; long tasks can exhaust camera buffers and drop frames.
// Each heavy recording step yields through MessageChannel, whose task boundary lets pending frames reach the recorder.
// A microtask would not provide that boundary. Remaining gaps are measured in recording/freeze-monitor.js.
const yieldChannel = new MessageChannel(),
  yieldWaiters = [];
export function initPageYield() {
  yieldChannel.port1.onmessage = () => {
    const resolve = yieldWaiters.shift();
    if (resolve) resolve();
  };
}
export function yieldToPage() {
  return new Promise((resolve) => {
    yieldWaiters.push(resolve);
    yieldChannel.port2.postMessage(0);
  });
}

export function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
}
// A lost WebGL context can leave inference pending indefinitely. A timeout rejects the look so the finder can recover.
export function withTimeout(operationPromise, timeoutMs) {
  let timeoutTimer;
  return Promise.race([
    operationPromise,
    new Promise((resolve, reject) => {
      timeoutTimer = setTimeout(() => {
        const error = localizedError("error.timeout");
        error.code = "timeout";
        reject(error);
      }, timeoutMs);
    }),
  ]).finally(() => clearTimeout(timeoutTimer));
}
