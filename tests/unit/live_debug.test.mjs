// Compare two-second windows with paint callbacks, delivered taps and a simulated main-thread stall.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
const code = readFileSync(new URL("../../app/js/multivista/live-debug.js", import.meta.url), "utf8")
  .replace(/^import .*$/gm, "")
  .replace(/^export /gm, "");

function fixture(enabled = true, privatePage = true) {
  const lines = [],
    events = new Map();
  let now = 0,
    frame,
    interval,
    overlay = false;
  const listener = (prefix) => (name, callback, options) => {
    assert.ok(options.passive && options.capture);
    events.set(prefix + name, { callback, signal: options.signal });
  };
  const document = {
    visibilityState: "visible",
    addEventListener: listener(""),
    querySelector(selector) {
      if (selector.includes("aria-selected")) return { id: "tab-settings" };
      return overlay ? {} : null;
    },
  };
  const window = {
    innerWidth: 390,
    innerHeight: 791,
    addEventListener: listener("window."),
    visualViewport: { width: 389.7, height: 733.2, addEventListener: listener("vv.") },
  };
  const scope = vm.createContext({
    document,
    window,
    debugEnabled: enabled,
    IS_MULTIVISTA: privatePage,
    AbortController,
    log: (line) => lines.push(line),
    performance: { now: () => now },
    requestAnimationFrame: (fn) => {
      frame = fn;
      return 123;
    },
    cancelAnimationFrame: (id) => {
      assert.equal(id, 123);
      frame = null;
    },
    setInterval(fn, ms) {
      assert.equal(ms, 100);
      interval = fn;
      return 7;
    },
    clearInterval(id) {
      assert.equal(id, 7);
      interval = null;
    },
  });
  vm.runInContext(code, scope);
  const live = scope.startLiveDebug((id) => ["watch-toggle", "tab-settings"].includes(id));
  return {
    live,
    lines,
    events,
    document,
    window,
    scope,
    draw: (n) => {
      for (let i = 0; i < n; i++) frame?.();
    },
    elapse: (ms) => {
      now += ms;
      interval?.();
    },
    overlay: () => {
      overlay = true;
    },
    fire(name, id = "watch-toggle", role = "button") {
      const event = events.get(name);
      if (event && !event.signal.aborted)
        event.callback({ type: name, target: { id, textContent: "secret", getAttribute: () => role } });
    },
  };
}

test("two-second summaries measure timer lag independently of frame callbacks and URL-free tap timing", () => {
  const f = fixture();
  f.draw(42);
  f.fire("pointerdown");
  f.fire("touchstart");
  f.elapse(75);
  f.fire("touchend");
  f.fire("pointerup");
  f.fire("click");
  f.live.detail("tap watch-stop took 4 ms");
  assert.deepEqual(f.lines, [
    "tap pointerdown watch-toggle",
    "tap click watch-toggle pointerdown to click 75 ms",
    "tap watch-stop took 4 ms",
  ]);
  f.fire("window.resize");
  f.fire("window.resize");
  f.fire("window.orientationchange");
  f.fire("vv.resize");
  f.fire("vv.scroll");
  f.overlay();
  f.elapse(1925);
  assert.match(
    f.lines.at(-1),
    /ui 2000 ms lag 1825 ms raf 42 pointer 2 touch 2 click 1 visible overlay 1 tab tab-settings resize 2 turn 1 viewport 2 390x791 vv 390x733/,
  );
  for (let i = 0; i < 20; i++) f.elapse(100);
  assert.match(f.lines.at(-1), /lag 0 ms raf 0 pointer 0 touch 0 click 0 .*resize 0 turn 0 viewport 0/);
});

test("count every input in a burst without logging its label, coordinates or dynamic id", () => {
  const f = fixture();
  for (let i = 0; i < 600; i++) {
    f.fire("pointerdown", "secret-123");
    f.fire("click", "secret-123", "secret");
    f.live.detail("tap tab-settings took 6 ms");
    f.elapse(100);
  }
  assert.equal(f.lines.filter((line) => line.startsWith("ui ")).length, 30);
  assert.ok(f.lines.length <= 46);
  assert.ok(f.lines.some((line) => line.includes("pointer 20 touch 0 click 20")));
  assert.doesNotMatch(f.lines.join(" "), /secret/);
  assert.match(f.lines[0], /^tap pointerdown button$/);
});

test("touch-only taps, cancellation, disconnected pages and public mode", () => {
  const f = fixture();
  f.fire("touchstart", "tab-settings");
  f.elapse(50);
  f.fire("click", "tab-settings");
  assert.match(f.lines[1], /touchstart to click 50 ms/);
  f.fire("pointerdown");
  f.fire("pointercancel");
  f.fire("click");
  assert.equal(f.lines[3], "tap click watch-toggle");
  f.scope.IS_MULTIVISTA = false;
  f.elapse(2000);
  f.fire("click");
  f.draw(60);
  f.elapse(5000);
  assert.equal(f.lines.length, 4);
  assert.ok([...f.events.values()].every(({ signal }) => signal.aborted));
  for (const disabled of [fixture(false, true), fixture(true, false)]) {
    assert.equal(disabled.live, undefined);
    assert.equal(disabled.events.size, 0);
  }
});
