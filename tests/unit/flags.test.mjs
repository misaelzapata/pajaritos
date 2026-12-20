// Exercise the startup decision without any network or real timer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import "./app_modules.mjs";
import { SCOPE, serviceWorker } from "./service_worker_fixture.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const source = (path) => readFileSync(new URL("../../app/" + path, import.meta.url), "utf8");
function fixture(fetchFlags, saved, unavailable = false) {
  const calls = [];
  let timeout;
  const scope = vm.createContext({
    AbortController,
    localStorage: {
      getItem() {
        if (unavailable) throw Error("disabled");
        return saved;
      },
      setItem(_, value) {
        if (unavailable) throw Error("disabled");
        saved = value;
      },
    },
    fetch(path, init) {
      calls.push({ path, init });
      return fetchFlags();
    },
    setTimeout(fn, ms) {
      assert.equal(ms, 3000);
      timeout = fn;
      return 1;
    },
    clearTimeout() {
      timeout = null;
    },
  });
  vm.runInContext(source("js/core/flags.js").replace(/^export /gm, ""), scope);
  return {
    calls,
    load: scope.loadFlags,
    timeout: () => timeout(),
    saved: () => saved,
    enabled: () => vm.runInContext("debugEnabled", scope),
  };
}

test("each new page reads a fresh boolean once and saves either decision without blocking startup", async () => {
  for (const debug of [true, false]) {
    let respond;
    const f = fixture(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
      String(!debug),
    );
    const ready = f.load();
    assert.equal(ready, f.load());
    assert.equal(f.enabled(), undefined);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].path, "flags.json");
    assert.equal(f.calls[0].init.cache, "no-store");
    respond(Response.json({ debug }));
    assert.equal(await ready, debug);
    assert.equal(f.enabled(), debug);
    assert.equal(f.saved(), String(debug));
    assert.equal(await f.load(), debug);
    assert.equal(f.calls.length, 1);
  }
});

test("offline, malformed JSON, invalid types and HTTP failures keep the saved value before the code default", async () => {
  for (const request of [
    async () => {
      throw Error("offline");
    },
    async () => new Response("broken"),
    async () => Response.json({ debug: "false" }),
    async () => Response.json({ debug: true }, { status: 503 }),
  ]) {
    for (const saved of ["true", "false", undefined, "bad"]) {
      const f = fixture(request, saved);
      assert.equal(await f.load(), saved !== "false");
      assert.equal(f.saved(), saved);
    }
  }
  assert.equal(await fixture(async () => Response.json({ debug: false }), undefined, true).load(), false);
  assert.equal(
    await fixture(
      async () => {
        throw Error();
      },
      undefined,
      true,
    ).load(),
    true,
  );
});

test("the 3 s deadline covers stalled response bodies and late success cannot enable debug", async () => {
  let resolve;
  const f = fixture(
    async () => ({
      ok: true,
      json: () =>
        new Promise((done) => {
          resolve = done;
        }),
    }),
    "false",
  );
  const ready = f.load();
  await Promise.resolve();
  f.timeout();
  assert.equal(await ready, false);
  assert.equal(f.calls[0].init.signal.aborted, true);
  resolve({ debug: true });
  await Promise.resolve();
  assert.equal(f.enabled(), false);
  assert.equal(f.saved(), "false");
});

test("the switch file can change without changing precached bytes", () => {
  const flags = JSON.parse(source("flags.json"));
  assert.deepEqual(Object.keys(flags), ["debug"]);
  assert.equal(typeof flags.debug, "boolean");
  const sw = source("sw.js");
  assert.doesNotMatch(sw, /\[\s*"flags\.json"\s*,/);
  const worker = serviceWorker();
  worker.handlers.get("fetch")({
    request: { url: SCOPE + "flags.json", method: "GET" },
    respondWith: () => assert.fail("the worker intercepted the flag request"),
  });
  assert.match(sw, /\["js\/core\/flags\.js",/);
  assert.doesNotMatch(source("js/main.js"), /await (?:loadFlags|flagsReady)|initErrorReporting/);
});

test("debug off on a Multivista phone installs no listeners, worker port, timers, reports or detailed toast", async (t) => {
  const { stored } = installBrowserFixture();
  location.hostname = "phone.local";
  location.search = "?diag";
  navigator.userAgent = "iPhone";
  const env = await import("../../app/js/core/env.js");
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(env.IS_MULTIVISTA, true);
  const { loadFlags } = await import("../../app/js/core/flags.js");
  const { initPageLifeReport, monitorPage, timePageAction } = await import("../../app/js/multivista/page-life.js");
  const { startLiveDebug } = await import("../../app/js/multivista/live-debug.js");
  const { initErrorLogging } = await import("../../app/js/multivista/report.js");
  const { logError } = await import("../../app/js/core/error-report.js");
  const { screenFailureMessage } = await import("../../app/js/ui/screen-failure.js");
  const { useTransport } = await import("../../app/js/multivista/transport/transport.js");
  const sent = [];
  useTransport({
    kind: "direct",
    fetch: async (...args) => {
      sent.push(args);
      return new Response(null, { status: 204 });
    },
  });
  t.mock.method(globalThis, "fetch", async () => Response.json({ debug: false }));
  assert.equal(await loadFlags(), false);
  const listeners = t.mock.method(globalThis, "addEventListener");
  const timers = t.mock.method(globalThis, "setInterval", () => 0);
  initErrorLogging();
  initPageLifeReport();
  assert.equal(
    startLiveDebug(() => true),
    undefined,
  );
  assert.equal(monitorPage({ postMessage: () => sent.push("worker") }), undefined);
  logError("screen", new Error("private"));
  assert.equal(
    timePageAction("watch-stop", () => 17),
    17,
  );
  assert.equal(screenFailureMessage("settings", new Error("private")).messageId, "status.couldNotOpenScreen");
  assert.equal(listeners.mock.callCount(), 0);
  assert.equal(timers.mock.callCount(), 0);
  assert.equal(stored.has("pajaritos-page-life"), false);
  assert.deepEqual(sent, []);
});

test("an older locale without the new error string still has a closable generic toast", () => {
  const calls = [];
  const scope = vm.createContext({
    debugEnabled: true,
    has: () => false,
    msg: (id) => id,
    logError() {},
    hideToast() {},
    showToast: (...args) => calls.push(args),
  });
  vm.runInContext(
    source("js/ui/screen-failure.js")
      .replace(/^import .*$/gm, "")
      .replace(/^export /gm, ""),
    scope,
  );
  scope.reportScreenFailure("settings", Error("hidden"));
  assert.deepEqual(calls, [["status.couldNotOpenScreen", "watch.close", scope.hideToast]]);
});
