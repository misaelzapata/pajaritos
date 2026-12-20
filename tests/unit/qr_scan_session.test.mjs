// Only a successfully accepted code and completed camera restoration produce a timing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../../app/js/multivista/qr-scan-session.js", import.meta.url), "utf8")
  .replace(/^import [^;]+;/gm, "")
  .replace(/^export /gm, "");

function scanner(mode) {
  const events = [];
  const document = new EventTarget();
  let now = 0,
    cancel,
    reads = 0;
  const noop = () => {};
  const scope = vm.createContext({
    AbortController,
    document,
    window: new EventTarget(),
    clockMs: () => now,
    startupTiming: (line) => events.push(line),
    showStatus: noop,
    setTimeout: noop,
    clearTimeout: noop,
    cancelAnimationFrame: noop,
    requestAnimationFrame: (next) => queueMicrotask(next),
    openQrScanner(stop) {
      cancel = stop;
      return {
        invalid() {
          now += 900;
        },
        close() {
          events.push("closed");
        },
      };
    },
    openQrCamera: async () => ({ getVideoTracks: () => [] }),
    stopQrCamera: noop,
    createQrReader: async () => ({
      read: async () => (reads++ ? "synthetic secret" : "invalid"),
      close: noop,
    }),
    createQrFeedback: () => ({
      found() {
        now += 70;
        if (mode === "cancel") cancel();
      },
      close: noop,
    }),
    preserveWatchCamera: () => async () => {
      events.push("restoring");
      if (mode === "failed") throw Error("restore failed");
      if (mode === "hidden") document.hidden = true;
      now += 1130;
      events.push("restored");
    },
  });
  vm.runInContext(source, scope);
  return { events, run: () => scope.scanCameraCode((text) => (text === "invalid" ? null : text)) };
}

test("the scanner times only the accepted read through feedback and restoration without recording the text", async () => {
  const scan = scanner();
  assert.equal(await scan.run(), "synthetic secret");
  assert.deepEqual(scan.events, ["closed", "restoring", "restored", "scan: code read, camera restored in 1200 ms"]);
});

test("cancelled, failed and deferred restorations cannot claim success", async () => {
  for (const mode of ["cancel", "failed", "hidden"]) {
    const scan = scanner(mode);
    if (mode === "failed") await assert.rejects(scan.run(), /restore failed/);
    else assert.equal(await scan.run(), mode === "cancel" ? null : "synthetic secret");
    assert.deepEqual(scan.events.slice(0, 2), ["closed", "restoring"]);
    assert.equal(
      scan.events.some((line) => line.startsWith("scan:")),
      false,
    );
  }
});
