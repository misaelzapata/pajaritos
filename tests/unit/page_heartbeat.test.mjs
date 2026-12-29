// Independent page and finder clocks. A blocked page runs no tasks while the worker stays alive.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { isVersionName } from "../../app/js/core/version-name.js";

const source = (path) => readFileSync(new URL("../../app/" + path, import.meta.url), "utf8");
const pageCode = source("js/multivista/page-life.js")
  .replace(/^import [^;]+;/gm, "")
  .replace(/^export /gm, "");
const workerCode = source("finder-worker.js");
const drain = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

function fixture({
  target = null,
  online = true,
  enabled = true,
  pending = false,
  storage = {},
  storeFailed = false,
} = {}) {
  let now = 1800000000000,
    writes = 0,
    listener,
    serial = 0;
  const tasks = new Map(),
    messages = [],
    requests = [],
    events = {};
  function schedule(fn, delay, worker, repeat = 0) {
    tasks.set(++serial, { fn, at: now + delay, worker, repeat });
    return serial;
  }
  const clear = (id) => tasks.delete(id);
  const advance = async (ms, freeze = false) => {
    const until = now + ms;
    for (;;) {
      const next = [...tasks]
        .filter(([, job]) => job.at <= until && (job.worker || !freeze))
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, job] = next;
      now = Math.max(now, job.at);
      if (job.repeat) job.at = now + job.repeat;
      else clear(id);
      job.fn();
      await drain();
    }
    now = until;
    await drain();
  };
  const caches = {
    async open(name) {
      if (storeFailed) throw Error("storage disabled");
      return {
        async put(key, response) {
          storage.block = { name, key, data: JSON.parse(response.body) };
        },
      };
    },
    async match(key, { cacheName }) {
      if (storeFailed) throw Error("storage disabled");
      const block = storage.block;
      if (block && key === block.key && cacheName === block.name) return { json: async () => block.data };
    },
  };
  const worker = createContext({
    self: { caches },
    performance: { now: () => now },
    setTimeout: (fn, ms) => schedule(fn, ms, true),
    clearTimeout: clear,
    Response: class {
      constructor(body) {
        this.body = body;
      }
    },
    fetch: async (path, init) => {
      requests.push({ path, init });
      if (!online) throw Error("offline");
      return { ok: true };
    },
  });
  runInContext(workerCode, worker);
  const channel = class {
    constructor() {
      this.port1 = { close() {}, postMessage: (data) => this.port2.onmessage?.({ data }) };
      this.port2 = { close() {}, postMessage: (data) => this.port1.onmessage?.({ data }) };
    }
  };
  const add = (name, fn, options) => {
    events[name] = fn;
    options?.signal?.addEventListener("abort", () => {
      delete events[name];
    });
  };
  const page = createContext({
    caches,
    AbortController,
    MessageChannel: channel,
    Date: { now: () => now },
    performance: { now: () => now },
    debugEnabled: pending ? undefined : true,
    IS_MOBILE: false,
    DIRECT_HOME: storage.token ? {} : null,
    IS_MULTIVISTA: enabled,
    PAGE_VERSION: "v149",
    isVersionName,
    watching: true,
    recording: false,
    localStorage: {
      getItem: () => storage.life,
      removeItem() {
        delete storage.life;
      },
      setItem(key, value) {
        if (storeFailed) throw Error("storage disabled");
        storage.life = value;
        writes++;
      },
    },
    document: { visibilityState: "visible", addEventListener: add },
    addEventListener: add,
    observeActivity: (fn) => {
      listener = fn;
    },
    pairingToken: () => storage.token || "",
    workerLogTarget: () => target,
    log: (line) => messages.push(line),
    wireClockTime: () => "12:00:00",
    setTimeout: (fn, ms) => schedule(fn, ms, false),
    clearTimeout: clear,
    setInterval: (fn, ms) => schedule(fn, ms, false, ms),
    clearInterval: clear,
  });
  runInContext(pageCode, page);
  page.initPageLifeReport();
  const attach = () => page.monitorPage({ postMessage: (data) => worker.self.onmessage({ data }) });
  const stop = attach();
  return {
    page,
    messages,
    requests,
    storage,
    events,
    advance,
    attach,
    stop,
    writes: () => writes,
    record: () => JSON.parse(storage.life),
    change: (id) => listener(id),
    click: (id) => events.click({ target: { closest: () => ({ id, textContent: "private name" }) } }),
  };
}

test("no heartbeat traffic on healthy pages, one same-origin log per visible stall, no secret saved", async () => {
  const f = fixture({ target: { deviceName: "test phone", token: "private-token" } });
  await f.advance(12000);
  f.click("tab-settings");
  await f.advance(2000, true);
  assert.equal(f.requests.length, 0);
  await f.advance(100, true);
  assert.equal(f.requests.length, 1);
  const { path, init } = f.requests[0];
  assert.equal(path, "_diag?version=v149&deviceName=test%20phone");
  assert.equal(init.mode, "same-origin");
  assert.equal(init.redirect, "error");
  assert.equal(init.headers.Authorization, "Bearer private-token");
  assert.match(init.body, /main thread blocked 2\.05 s .*last tab-settings/);
  assert.doesNotMatch(JSON.stringify(f.storage), /test phone|private-token|private name/);
  await f.advance(12000, true);
  assert.equal(f.requests.length, 1);
  assert.ok(f.storage.block.data.ms > 9000);
  await f.advance(500);
  await f.advance(2200, true);
  assert.equal(f.requests.length, 2);
  assert.equal(f.messages.length, 0);
});

test("a direct link keeps the blocked record for the killed page and reports it on the next start", async () => {
  const f = fixture();
  f.click("watch-toggle");
  f.page.timePageAction("watch-stop", () => new Promise(() => {}));
  assert.equal(f.record().trail.at(-1)[1], "watch-stop-request");
  await f.advance(2500, true);
  assert.equal(f.requests.length, 0);
  const next = fixture({ storage: f.storage });
  await drain();
  assert.equal(next.messages.length, 1);
  assert.match(
    next.messages[0],
    /previous page was killed without closing.*watch-toggle.*watch-stop-request.*main thread blocked .*last watch-stop-request/,
  );
  next.events.pagehide();
  await next.advance(16000);
  assert.equal(next.record().closed, true);
  const clean = fixture({ storage: f.storage });
  await drain();
  assert.deepEqual(clean.messages, []);
});

test("visibility, worker replacement and disconnect cancel pending alarms", async () => {
  const f = fixture();
  f.page.document.visibilityState = "hidden";
  f.events.visibilitychange();
  await f.advance(9000, true);
  f.page.document.visibilityState = "visible";
  f.events.visibilitychange();
  f.attach();
  f.stop();
  await f.advance(2000, true);
  f.page.stopPageMonitor();
  await f.advance(12000, true);
  assert.equal(f.storage.block, undefined);
  assert.deepEqual(f.messages, ["page hidden (another app or tab in front)", "page on screen again"]);
});

test("the two-second timeout allows queued beats from a busy worker to catch up", async () => {
  const f = fixture();
  await f.advance(2010, true);
  await f.advance(500);
  assert.equal(f.storage.block, undefined);
});

test("a failed same-origin POST falls back through the page even when storage is unavailable", async () => {
  const f = fixture({ target: { deviceName: "x", token: "" }, online: false, storeFailed: true });
  await f.advance(2200, true);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].init.headers.Authorization, undefined);
  assert.match(f.messages[0], /main thread blocked/);
});

test("the ring batches writes, drops old actions and never copies dynamic IDs, values or labels", async () => {
  const f = fixture();
  f.click("visit-abc-private");
  f.click("settings-tab-camera");
  f.change("recording-on");
  f.change("personal name");
  await f.advance(249);
  assert.equal(f.writes(), 1);
  await f.advance(1);
  assert.deepEqual(
    f.record().trail.map((entry) => entry[1]),
    ["button", "settings-tab-camera", "recording-on"],
  );
  for (let i = 0; i < 60; i++) f.change("language");
  f.change("country");
  await f.advance(250);
  assert.equal(f.writes(), 3);
  assert.equal(f.record().trail.length, 50);
  assert.equal(f.record().trail[0][1], "language");
  assert.equal(f.record().trail.at(-1)[1], "country");
  assert.doesNotMatch(f.storage.life, /private|personal/);
});

test("tap measurements include lazy panels and preserve sync results, throws and async rejections", async () => {
  const f = fixture();
  const value = {};
  assert.equal(
    f.page.timePageAction("watch-stop", () => value),
    value,
  );
  assert.throws(
    () =>
      f.page.timePageAction("tab-visits", () => {
        throw Error("sync");
      }),
    /sync/,
  );
  await assert.rejects(
    f.page.timePageAction("tab-watch", async () => {
      throw Error("async");
    }),
    /async/,
  );
  const load = f.page.timePageAction("tab-settings", () => f.advance(137));
  await load;
  assert.deepEqual(f.messages, [
    "tap watch-stop took 0 ms",
    "tap tab-visits took 0 ms",
    "tap tab-watch took 0 ms",
    "tap tab-settings took 137 ms",
  ]);
  await f.advance(250);
  assert.equal(f.record().trail.at(-1)[1], "tab-settings-finished");
});

test("outside Multivista, no handler logging, storage, worker channel or heartbeat", async () => {
  const f = fixture({ enabled: false });
  assert.equal(
    f.page.timePageAction("tab-settings", () => 42),
    42,
  );
  await f.advance(60000);
  assert.equal(f.writes(), 0);
  assert.equal(f.stop, undefined);
  assert.deepEqual(f.messages, []);
  assert.deepEqual(f.requests, []);
});

test("disconnect forgets the local trail and prevents queued saves or alarms for the next pairing", async () => {
  const f = fixture({ target: { deviceName: "camera", token: "secret" } });
  f.click("settings-tab-camera");
  f.page.forgetPageTrace();
  assert.deepEqual(f.events, {});
  await f.advance(18000);
  assert.equal(f.storage.life, undefined);
  assert.equal(f.storage.block, undefined);
  assert.equal(f.requests.length, 0);
  assert.equal(f.attach(), undefined);
});

test("a camera that opens before the flags arrive attaches only the active worker when enabled", async () => {
  for (const decision of [true, false]) {
    const f = fixture({ pending: true });
    await f.advance(3100, true);
    assert.equal(f.storage.block, undefined);
    assert.equal(f.writes(), 0);
    f.attach();
    f.stop();
    f.page.debugEnabled = decision;
    f.page.initPageLifeReport();
    f.page.initPageLifeReport();
    await f.advance(2200, true);
    assert.equal(f.writes(), Number(decision));
    assert.equal(f.messages.length, Number(decision));
    assert.equal(!!f.storage.block, decision);
  }
  const closed = fixture({ pending: true });
  closed.stop();
  closed.page.debugEnabled = true;
  closed.page.initPageLifeReport();
  await closed.advance(2200, true);
  assert.equal(closed.storage.block, undefined);
});

for (const state of ["pending", "disabled"]) {
  test("leaving with diagnostics " + state + " cannot forward a past action to the next computer", async () => {
    const first = fixture();
    first.click("settings-tab-camera");
    await first.advance(500);
    assert.match(first.storage.life, /settings-tab-camera/);
    const leaving = fixture({ pending: true, storage: first.storage });
    if (state === "disabled") {
      leaving.page.debugEnabled = false;
      leaving.page.initPageLifeReport();
    }
    leaving.page.forgetPageTrace();
    const next = fixture({ storage: first.storage });
    await next.advance(1500);
    assert.equal(next.messages.some((line) => line.includes("settings-tab-camera")), false, JSON.stringify(next.messages));
  });
}

test("a tab with a pending flag cannot erase a newer paired tab's actions", async () => {
  const old = fixture({ pending: true });
  old.storage.token = "next";
  const current = fixture({ storage: old.storage });
  current.click("tab-settings");
  await current.advance(500);
  const record = current.storage.life;
  old.page.forgetPageTrace();
  assert.equal(current.storage.life, record);
});

test("a background tab cannot overwrite the actions of a new pairing", async () => {
  const first = fixture({ storage: { token: "old" } });
  first.click("settings-tab-camera");
  await first.advance(500);
  first.storage.token = "next";
  delete first.storage.life;
  const current = fixture({ storage: first.storage });
  current.click("tab-settings");
  await current.advance(500);
  const record = current.storage.life;
  await first.advance(20000);
  assert.equal(current.storage.life, record);
  first.page.forgetPageTrace();
  assert.equal(current.storage.life, record);
});

test("a local page approved without a reload keeps reporting its own activity", async () => {
  const local = fixture();
  local.storage.token = "accepted";
  local.click("tab-settings");
  await local.advance(300);
  assert.match(local.storage.life, /tab-settings/);
});
