// Run the public watch start against a deterministic cache, clock and model boundaries.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const read = (file) => readFileSync(new URL("../../app/js/" + file + ".js", import.meta.url), "utf8");
const source = ["finder/chosen-finder", "finder/finder"]
  .map((file) =>
    read(file)
      .replace(/^import .*?;\n/gms, "")
      .replace(/^export /gm, ""),
  )
  .join("\n");
const builtin = read("finder/built-in-finder");
const select = builtin
  .slice(
    builtin.indexOf("export async function loadBuiltInFinder"),
    builtin.indexOf("// The basic finder\u0027s model description"),
  )
  .replace("export ", "");
const page = builtin.slice(
  builtin.indexOf("async function createBuiltInFinderOnPage"),
  builtin.indexOf("// Record basic-finder page"),
);
const timing = read("core/timing");
const timeout = timing.slice(timing.indexOf("export function withTimeout")).replace("export ", "");
const open = read("watch/watch-session");
const watchStart = open.match(/const finderReady = (loadFinder\([^;]+\));/)[1];
const settle = async () => {
  for (let i = 0; i < 32; i++) await Promise.resolve();
};

function fixture(t, options = {}) {
  const timers = t.mock.timers;
  timers.enable({ apis: ["setTimeout", "Date"], now: 1000000 });
  const events = [],
    saved = new Set(options.cached ?? []);
  const entry = { id: "tuned", name: "Tuned" },
    alternate = { id: "other", name: "Other" };
  const input = { value: options.id ?? entry.id };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const noop = () => {};
  const collect = (value) => events.push([value, Date.now() - 1000000]);
  const scope = vm.createContext({
    setTimeout,
    clearTimeout,
    Date,
    log: noop,
    clockMs: () => Date.now(),
    startupTiming: noop,
    showStatus: noop,
    showText: noop,
    renderFinderList: noop,
    finderName: noop,
    showDownloadStatus: noop,
    storeSettings: noop,
    clearFinderError: noop,
    localizedError: (key) => new Error(key),
    technicalDetail: String,
    noteFinderError: (id) => collect("failed " + id),
    changeFinderWhenIdle: (apply) => apply(),
    AbortController,
    onRecordingStart: () => noop,
    checksPausedForBattery: () => false,
    RUNTIME_DOM_NAMES: {},
    $: (id) => (id === "setting-finder-id" ? input : { style: {} }),
    finderCatalog: [entry, alternate],
    catalogLoadPromise: Promise.resolve(),
    downloadProgress: options.manual ? { tuned: 0.1 } : {},
    IS_IOS: options.ios ?? true,
    IS_MULTIVISTA: options.paired ?? false,
    navigator: { onLine: options.online ?? true },
    recording: options.recording ?? false,
    watching: options.watching ?? false,
    showProgress: () => scope.watchStartRunning && !scope.watchStartCancelled,
    watchStartRunning: true,
    watchStartCancelled: false,
    init: entry,
    async downloadFinder(m, select) {
      collect("download " + m.id + " " + select);
      scope.downloadProgress[m.id] = 0;
      await wait(options.delay ?? 25);
      delete scope.downloadProgress[m.id];
      if (options.failed) {
        scope.finderErrors[m.id] = "failed";
        return false;
      }
      if (!options.evicted) saved.add(m.id);
      return true;
    },
    isFinderDownloaded: async (m) => saved.has(m.id),
    finderErrors: {},
    builtInWorker: { enabled: false },
    window: { cocoSsd: {} },
    tf: { io: { http: noop } },
    readFrom: noop,
    document: { createElement: () => ({ getContext: () => ({ drawImage: noop }) }) },
    lookCanvas: { width: 480, height: 480 },
    resizeLookCanvasWidth: noop,
    resizeLookCanvasHeight: noop,
    BUILT_IN_MODEL_URL: "basic",
    BUILT_IN_PROGRAM_COUNT: 265,
    DISPATCH_DELAY_MS: 0,
    takeModelTurn: async () => noop,
    compileInSteps: (tf, runs) => runs(),
    sleep: wait,
    yieldToPage: async () => {},
    async finderFile(m) {
      return saved.has(m.id) ? { arrayBuffer: async () => m.id } : null;
    },
    async downloadBuiltInModel() {
      collect("files");
      await wait(50);
      return {};
    },
    async loadTf() {
      collect("script");
      await wait(30);
    },
    async prepareTf() {
      collect("backend");
      await wait(15);
    },
    cocoSsd: {
      async load() {
        collect("basic");
        return { detect: async () => [], release: () => collect("release") };
      },
    },
    async createOnnxFinder(m, contents) {
      collect("load " + contents);
      if (options.broken) throw Error("model");
      return { id: m.id };
    },
  });
  vm.runInContext(
    source + "\n" + select + "\n" + page + "\n" + timeout + "\n" + `function start(){return ${watchStart};}`,
    scope,
  );
  return {
    input,
    scope,
    events,
    active: () => vm.runInContext("finder?.id", scope),
    async prepare() {
      await settle();
      for (const ms of [25, 25, 15, 15, 5, 10]) {
        timers.tick(ms);
        await settle();
      }
    },
    async advance(ms) {
      timers.tick(ms);
      await settle();
    },
  };
}

for (const [delay, work] of [
  [25, ["files"]],
  [65, ["files", "script"]],
  [85, ["files", "script", "backend"]],
]) {
  for (const automatic of [true, false]) {
    test("iOS skips basic warmup on verified download at " + delay + " ms, startup fetch " + automatic, async (t) => {
      const { scope, prepare, events, active, advance } = fixture(t, { delay });
      if (automatic) scope.initChosenFinderDownload();
      const start = scope.start();
      assert.equal(scope.loadFinder(), start);
      await prepare();
      assert.equal(active(), "tuned");
      assert.equal(await start, true);
      await advance(2000);
      assert.deepEqual(
        events.map(([name]) => name),
        ["download tuned false", ...work, "load tuned"],
      );
    });
  }
}

for (const [name, opts] of Object.entries({
  "slow network": { delay: 6000 },
  "unreachable network": { delay: 999999, online: false },
  "failed download": { failed: true },
  Android: { ios: false },
  paired: { paired: true },
  "active watch": { watching: true },
  recording: { recording: true },
  "photo or device test": { other: true },
  "explicit basic": { id: "basic" },
  "pending manual download": { manual: true },
}))
  test(name + " does not delay or interrupt the basic finder", async (t) => {
    const { scope, events, prepare, active } = fixture(t, opts);
    const start = opts.other ? scope.loadFinder() : scope.start();
    await prepare();
    assert.equal(active(), "basic");
    assert.equal(await start, true);
    assert.deepEqual(events.at(-1), ["basic", 95]);
    if (opts.id || opts.manual) assert.deepEqual(events[0], ["files", 0]);
  });

test("an existing cached choice never starts a download", async (t) => {
  const { scope, events } = fixture(t, { cached: ["tuned"] });
  assert.equal(await scope.start(), true);
  assert.deepEqual(events, [["load tuned", 0]]);
});

test("changing the choice during preparation uses the new choice", async (t) => {
  const { scope, input, events, prepare } = fixture(t, { cached: ["other"] });
  const start = scope.start();
  await settle();
  input.value = "other";
  await prepare();
  assert.equal(await start, true);
  assert.deepEqual(events, [
    ["download tuned false", 0],
    ["files", 0],
    ["load other", 50],
  ]);
});

test("after a bad selected model the basic finder is still available", async (t) => {
  const { scope, events, prepare, active, advance } = fixture(t, { broken: true });
  const start = scope.start();
  await prepare();
  for (const ms of [5, 30, 15]) await advance(ms);
  assert.equal(active(), "basic");
  assert.equal(await start, true);
  assert.equal(events.filter(([name]) => name === "basic").length, 1);
});

test("a slow download hands off only after the recording is finished", async (t) => {
  const { scope, events, prepare, active, advance } = fixture(t, { delay: 500 });
  const start = scope.start();
  await prepare();
  assert.equal(await start, true);
  scope.watching = true;
  scope.recording = true;
  await advance(405);
  assert.equal(active(), "basic");
  await advance(2000);
  assert.equal(active(), "basic");
  scope.recording = false;
  await advance(2000);
  assert.equal(active(), "tuned");
  assert.deepEqual(events.slice(-2), [
    ["release", 4500],
    ["load tuned", 4500],
  ]);
});

for (const fail of [false, true]) {
  test("retry during a cancelled watch download receives the final status, failure " + fail, async (t) => {
    const { scope, prepare, events } = fixture(t, { id: "basic" });
    const seen = [];
    scope.showStatus = (key) => seen.push(key);
    if (fail)
      scope.cocoSsd.load = async () => {
        throw Error("unavailable");
      };
    let initial = true;
    const one = scope.loadFinder(() => initial, { startingWatch: true });
    await settle();
    initial = false;
    const two = scope.loadFinder(() => true, { startingWatch: true });
    assert.equal(one, two);
    await prepare();
    assert.equal(await one, !fail);
    assert.equal(await two, !fail);
    assert.equal(seen.at(-1), fail ? "status.couldnTGetTheBirdFinderReady" : "status.allSet");
    assert.equal(events.filter(([event]) => event === "files").length, 1);
  });
}
test("a background request cannot take the status from a cancelled watch", async (t) => {
  const { scope, prepare } = fixture(t, { id: "basic" });
  const seen = [];
  scope.showStatus = (key) => seen.push(key);
  const first = scope.loadFinder(() => false, { startingWatch: true });
  await settle();
  const photo = scope.loadFinder();
  assert.equal(first, photo);
  await prepare();
  assert.equal(await first, true);
  assert.deepEqual(seen, ["status.preparingTheBirdDetector"]);
});

for (const [ios, paired, id, inWorker, expected] of [
  [true, false, "basic", true, 3000],
  [true, true, "basic", true, 8000],
  [true, false, "basic", false, 8000],
  [false, false, "basic", true, 8000],
  [true, false, "tuned", true, 8000],
]) {
  test("limit for " + JSON.stringify({ ios, paired, id, inWorker }), (t) => {
    const { scope } = fixture(t, { ios, paired });
    scope.probe = { id, inWorker };
    assert.equal(vm.runInContext("lookTimeoutMs(probe)", scope), expected);
    vm.runInContext("lookMs=600;", scope);
    assert.equal(vm.runInContext("lookTimeoutMs(probe)", scope), expected === 3000 ? 3000 : 12000);
  });
}

for (const step of ["files", "script", "backend", "worker", "transferred", "reread"]) {
  test("a cancelled public iOS start leaves no page warmup after " + step, async (t) => {
    const { scope, events, advance, prepare, active } = fixture(t, { id: "basic" });
    const worker = ["worker", "transferred", "reread"].includes(step);
    let failed;
    if (worker) {
      scope.builtInWorker.enabled = true;
      scope.createBuiltInFinderInWorker = (files) =>
        new Promise((_, reject) => {
          if (step !== "worker") files.model = { byteLength: 0 };
          failed = () => reject(Error("timeout"));
        });
    }
    const started = scope.start();
    await settle();
    if (step !== "files") await advance(50);
    if (step === "backend") await advance(30);
    if (step === "reread") {
      failed();
      await settle();
    }
    scope.watchStartCancelled = true;
    if (worker && step !== "reread") failed();
    await prepare();
    assert.equal(await started, false);
    assert.equal(active(), undefined);
    assert.equal(vm.runInContext("finderLoadRunning", scope), false);
    assert.deepEqual(
      events.map(([name]) => name),
      step === "backend"
        ? ["files", "script", "backend"]
        : step === "script"
          ? ["files", "script"]
          : step === "reread"
            ? ["files", "files"]
            : ["files"],
    );
    scope.watchStartCancelled = false;
    const retry = scope.start();
    await prepare();
    assert.equal(await retry, true);
    assert.equal(active(), "basic");
    assert.equal(events.filter(([name]) => name === "basic").length, 1);
  });
}

for (const options of [{ paired: true }, { ios: false }, { recording: true }, { watching: true }]) {
  test("starting basic still serves " + JSON.stringify(options), async (t) => {
    const { scope, prepare, active } = fixture(t, { id: "basic", ...options });
    const started = scope.start();
    scope.watchStartCancelled = true;
    await prepare();
    assert.equal(await started, true);
    assert.equal(active(), "basic");
  });
}

for (const next of ["photo", "watch"]) {
  test("fallback after worker failure still serves a waiting " + next, async (t) => {
    const { scope, events, prepare, active, advance } = fixture(t, { id: "basic" });
    let failed;
    scope.builtInWorker.enabled = true;
    scope.createBuiltInFinderInWorker = (files) =>
      new Promise((_, reject) => {
        files.model = { byteLength: 0 };
        failed = () => reject(Error("timeout"));
      });
    const first = scope.start();
    await settle();
    await advance(50);
    scope.watchStartCancelled = true;
    const joined = next === "photo" ? scope.loadFinder() : scope.loadFinder(() => true, { startingWatch: true });
    assert.equal(first, joined);
    failed();
    await prepare();
    assert.equal(await joined, true);
    assert.equal(active(), "basic");
    assert.deepEqual(
      events.map(([name]) => name),
      ["files", "files", "script", "backend", "basic"],
    );
  });
}

test("a photo request joining while an abandoned finder settles gets a new load", async (t) => {
  const { scope, advance, prepare, active, events } = fixture(t, { id: "basic" });
  let photo;
  let requested = false;
  const abandoned = scope.loadFinder(
    () => {
      if (!requested) {
        requested = true;
        Promise.resolve().then(() => (photo = scope.loadFinder()));
      }
      return false;
    },
    { startingWatch: true },
  );
  await settle();
  await advance(50);
  await prepare();
  assert.equal(await abandoned, false);
  assert.equal(await photo, true);
  assert.equal(active(), "basic");
  assert.deepEqual(
    events.map(([name]) => name),
    ["files", "files", "script", "backend", "basic"],
  );
});

test("a cancelled download rejection does not paint a finder error over Pause", async (t) => {
  const { scope, events, active } = fixture(t, { id: "basic" });
  let fail;
  scope.showText = (where, key) => events.push(key);
  scope.downloadBuiltInModel = () => new Promise((resolve, reject) => (fail = reject));
  const started = scope.start();
  await settle();
  scope.watchStartCancelled = true;
  fail(Error("offline"));
  assert.equal(await started, false);
  assert.equal(active(), undefined);
  assert.equal(events.includes("watch.error"), false);
  assert.equal(vm.runInContext("finderLoadRunning", scope), false);
});

test("cancelling during the page load disposes the model before the first look", async (t) => {
  const { scope, prepare, active } = fixture(t, { id: "basic" });
  const calls = [];
  let finish;
  scope.cocoSsd.load = () => new Promise((resolve) => (finish = resolve));
  const started = scope.start();
  await prepare();
  scope.watchStartCancelled = true;
  finish({ dispose: () => calls.push("dispose"), detect: async () => calls.push("detect") });
  assert.equal(await started, false);
  assert.deepEqual(calls, ["dispose"]);
  assert.equal(active(), undefined);
});

test("an abandoned start with a chosen download pending cannot spin through the fallback", async (t) => {
  const { scope, events, advance, active, prepare } = fixture(t, { delay: 150 });
  const start = scope.start();
  await settle();
  scope.watchStartCancelled = true;
  await prepare();
  assert.equal(await start, false);
  await advance(55);
  assert.equal(active(), undefined);
  assert.deepEqual(
    events.map(([event]) => event),
    ["download tuned false", "files"],
  );
  scope.watchStartCancelled = false;
  assert.equal(await scope.start(), true);
  assert.equal(active(), "tuned");
});

for (const opts of [
  {},
  { paired: true },
  { paired: true, recording: true },
  { paired: true, watching: true },
  { paired: true, cached: ["tuned"], broken: true },
]) {
  test("no speculative fallback, fetch or camera work for " + JSON.stringify(opts), async (t) => {
    const { scope, events } = fixture(t, opts);
    const lines = [];
    scope.showStatus = (id) => lines.push(id);
    assert.equal(await scope.loadFinder(() => false, { preparing: true }), false);
    assert.deepEqual(events, opts.broken ? [["load tuned", 0]] : []);
    assert.deepEqual(lines, []);
  });
}

for (const concurrent of [true, false]) {
  test("preparing the cached choice once, with concurrent watch " + concurrent, async (t) => {
    const { scope, events, active } = fixture(t, { paired: true, cached: ["tuned"] });
    const lines = [];
    scope.showStatus = (id) => lines.push(id);
    vm.runInContext("initTwoStepEnabled()", scope);
    const warm = scope.loadFinder(() => false, { preparing: true });
    assert.deepEqual(lines, []);
    if (!concurrent) {
      assert.equal(await warm, true);
      assert.deepEqual(lines, []);
    }
    const real = scope.start();
    if (concurrent) assert.equal(real, warm);
    assert.equal(await real, true);
    assert.deepEqual(events, [["load tuned", 0]]);
    assert.equal(active(), "tuned");
    if (concurrent) assert.ok(lines.length);
  });
}

test("a downloaded finder can take over without replacing the active watch or countdown message", async (t) => {
  const { scope, events, active, advance, prepare } = fixture(t, { paired: true, delay: 150 });
  const status = [];
  scope.showStatus = (id) => status.push(id);
  const start = scope.start();
  await prepare();
  assert.equal(await start, true);
  assert.equal(active(), "basic");
  scope.watching = true;
  status.length = 0;
  await advance(150);
  await advance(2000);
  assert.equal(active(), "tuned");
  assert.equal(events.filter(([name]) => name === "load tuned").length, 1);
  assert.deepEqual(status, []);
});

test("a background model finishing after Stop cannot announce a new start", async (t) => {
  const { scope, active, prepare } = fixture(t, { watching: true, id: "basic" });
  const status = [];
  scope.showStatus = (id) => status.push(id);
  scope.showDownloadStatus = () => status.push("progress");
  const load = scope.loadFinder();
  scope.watching = false;
  await prepare();
  assert.equal(await load, true);
  assert.equal(active(), "basic");
  assert.deepEqual(status, []);
});

for (const paired of [false, true]) {
  for (const cached of [false, true]) {
    test(
      "basic keeps watching after a verifier loads for a visit, paired " + paired + ", cached " + cached,
      async (t) => {
        const { scope, input, events, prepare, advance, active } = fixture(t, {
          id: "basic",
          paired,
          cached: cached ? ["tuned"] : [],
        });
        scope.performance = { now: () => Date.now() };
        scope.initTwoStepEnabled();
        const create = scope.createOnnxFinder;
        scope.createOnnxFinder = (...args) => {
          assert.equal(args[2], false);
          return create(...args);
        };
        scope.initChosenFinderDownload();
        const start = scope.start();
        await prepare();
        assert.equal(await start, true);
        assert.equal(active(), "basic");
        assert.equal(input.value, "basic");
        assert.equal(scope.currentConfirmationFinder(), null);
        await advance(5000);
        assert.equal(scope.currentConfirmationFinder(), null, "starting to watch loads no verifier");
        const verifier = scope.loadConfirmationFinder();
        await settle();
        await advance(25);
        assert.equal((await verifier)?.id, "tuned");
        assert.equal(scope.currentConfirmationFinder()?.id, "tuned");
        assert.equal(active(), "basic");
        assert.equal(input.value, "basic");
        assert.equal(events.filter(([name]) => name === "download tuned false").length, cached ? 0 : 1);
        assert.equal(events.filter(([name]) => name === "load tuned").length, 1);
        assert.equal(
          events.some(([name]) => name === "release"),
          false,
        );
      },
    );
  }
}
test("a stalled optional catalog does not block the bundled watch or the first tap", async (t) => {
  const { scope, prepare, events, active } = fixture(t, { id: "basic" });
  scope.initTwoStepEnabled();
  scope.catalogLoadPromise = new Promise(() => {});
  scope.initChosenFinderDownload();
  const ready = scope.start();
  await prepare();
  assert.equal(active(), "basic");
  assert.equal(await ready, true);
  assert.equal(
    events.some(([name]) => name.includes("tuned")),
    false,
  );
});

test("an unavailable verifier has a bounded retry and never prevents basic watching", async (t) => {
  const { scope, active, events, prepare, advance } = fixture(t, { id: "basic", failed: true });
  scope.initTwoStepEnabled();
  scope.initChosenFinderDownload();
  const ready = scope.start();
  await prepare();
  await advance(5000);
  assert.equal(await ready, true);
  assert.equal(active(), "basic");
  assert.equal(await scope.loadConfirmationFinder(), null);
  assert.equal(events.filter(([name]) => name.startsWith("download")).length, 1);
  await advance(600001);
  const retry = scope.loadConfirmationFinder();
  await settle();
  await advance(25);
  assert.equal(await retry, null);
  assert.equal(events.filter(([name]) => name.startsWith("download")).length, 2);
  assert.equal(active(), "basic");
});

test("if a new visit starts during file reading, no second model starts until the visit is over", async (t) => {
  const { scope, active, events, prepare } = fixture(t, { id: "basic", cached: ["tuned"] });
  scope.performance = { now: () => Date.now() };
  scope.initTwoStepEnabled();
  const ready = scope.start();
  await prepare();
  assert.equal(await ready, true);
  const lookup = scope.finderFile;
  scope.finderFile = async (m) => ({
    arrayBuffer: async () => {
      scope.recording = true;
      return m.id;
    },
  });
  assert.equal(await scope.loadConfirmationFinder(), null);
  assert.equal(scope.recording, true);
  assert.equal(await scope.loadConfirmationFinder(), null);
  assert.equal(events.filter(([name]) => name === "load tuned").length, 0);
  scope.recording = false;
  scope.finderFile = lookup;
  const [first, second] = await Promise.all([scope.loadConfirmationFinder(), scope.loadConfirmationFinder()]);
  assert.equal(first, second);
  assert.equal(first.id, "tuned");
  assert.equal(active(), "basic");
  assert.equal(events.filter(([name]) => name === "load tuned").length, 1);
});

test("removing the verifier prevents an automatic redownload and frees its private worker", async (t) => {
  const { scope, events, prepare, advance, active } = fixture(t, { id: "basic", cached: ["tuned"] });
  scope.performance = { now: () => Date.now() };
  const settings = new Map();
  scope.localStorage = {
    getItem: (k) => settings.get(k),
    setItem: (k, v) => settings.set(k, v),
    removeItem: (k) => settings.delete(k),
  };
  scope.initTwoStepEnabled();
  const ready = scope.start();
  await prepare();
  assert.ok(await ready);
  await scope.loadConfirmationFinder();
  let released = 0;
  scope.currentConfirmationFinder().release = () => released++;
  scope.noteConfirmationFile("tuned", false);
  assert.equal(released, 1);
  assert.equal(scope.currentConfirmationFinder(), null);
  assert.equal(active(), "basic");
  assert.equal(settings.get("pajaritos-removed-confirmation"), "1");
  await scope.fetchChosenFinderIfMissing();
  await advance(600001);
  assert.equal(await scope.loadConfirmationFinder(), null);
  assert.equal(events.filter(([name]) => name.startsWith("download")).length, 0);
  scope.selectFinder("tuned");
  assert.equal(settings.has("pajaritos-removed-confirmation"), false);
});

test("a verifier that fails after loading is released and a fresh one is prepared ten minutes later", async (t) => {
  const { scope, events, prepare, advance, active } = fixture(t, { id: "basic", cached: ["tuned"] });
  scope.performance = { now: () => Date.now() };
  scope.initTwoStepEnabled();
  const ready = scope.start();
  await prepare();
  assert.ok(await ready);
  await scope.loadConfirmationFinder();
  const failed = scope.currentConfirmationFinder();
  assert.equal(failed.id, "tuned");
  let released = 0;
  failed.release = () => released++;
  scope.retireConfirmationFinder({ id: "tuned" });
  assert.equal(scope.currentConfirmationFinder(), failed, "only the finder in use can be retired");
  scope.retireConfirmationFinder(failed);
  scope.retireConfirmationFinder(failed);
  assert.equal(released, 1);
  assert.equal(scope.currentConfirmationFinder(), null);
  assert.equal(await scope.loadConfirmationFinder(), null);
  await advance(599000);
  assert.equal(await scope.loadConfirmationFinder(), null);
  assert.equal(events.filter(([name]) => name === "load tuned").length, 1);
  await advance(1001);
  const fresh = await scope.loadConfirmationFinder();
  assert.equal(fresh.id, "tuned");
  assert.notEqual(fresh, failed);
  assert.equal(events.filter(([name]) => name === "load tuned").length, 2);
  assert.equal(active(), "basic");
});

test("a failed replacement download keeps the older offline verification file usable", async (t) => {
  const { scope, events, prepare, advance, active } = fixture(t, { id: "basic", failed: true });
  scope.performance = { now: () => Date.now() };
  scope.finderFile = async (entry, currentOnly) => (currentOnly ? null : { arrayBuffer: async () => "previous" });
  scope.initTwoStepEnabled();
  const ready = scope.start();
  await prepare();
  assert.ok(await ready);
  const verifier = scope.loadConfirmationFinder();
  await settle();
  await advance(25);
  assert.equal((await verifier)?.id, "tuned");
  assert.equal(active(), "basic");
  assert.equal(events.filter(([name]) => name === "load previous").length, 1);
  assert.equal(events.filter(([name]) => name.startsWith("download")).length, 1);
});

test("tuned confirmation cannot take over a basic watch during a concurrent download", async (t) => {
  const { scope, input, events, active, prepare, advance } = fixture(t, { id: "basic", delay: 7000 });
  scope.performance = { now: () => Date.now() };
  scope.initTwoStepEnabled();
  scope.initChosenFinderDownload();
  const ready = scope.start();
  await prepare();
  assert.ok(await ready);
  await advance(5200);
  assert.equal(active(), "basic");
  assert.equal(scope.currentConfirmationFinder(), null);
  const verifier = scope.loadConfirmationFinder();
  await advance(2000);
  assert.equal((await verifier)?.id, "tuned");
  assert.equal(input.value, "basic");
  assert.equal(active(), "basic");
  assert.equal(scope.currentConfirmationFinder()?.id, "tuned");
  assert.equal(events.filter(([name]) => name.startsWith("download")).length, 1);
});

for (const paired of [false, true]) {
  test("the status line names the bird detector: its download in MB, then its preparation in percent, paired " + paired, async (t) => {
    const { scope, prepare } = fixture(t, { id: "basic", paired });
    const seen = [];
    scope.showStatus = (key, values) => seen.push(values ? [key, values] : [key]);
    scope.showDownloadStatus = (texts, progress) =>
      seen.push(progress ? [texts.downloading, progress.receivedBytes, progress.totalBytes] : [texts.preparing]);
    scope.downloadBuiltInModel = async (onDownloadProgress) => {
      onDownloadProgress({ receivedBytes: 2.1e6, totalBytes: 5.4e6 });
      onDownloadProgress(null);
      return {};
    };
    scope.compileInSteps = async (tf, runs, { onProgress, expectedCount }) => {
      assert.equal(expectedCount, 265);
      const loaded = await runs();
      onProgress(0.42);
      onProgress(1);
      return loaded;
    };
    const start = scope.start();
    await prepare();
    assert.equal(await start, true);
    // (the values come from the test's realm and the page's; compared as plain data)
    assert.deepEqual(JSON.parse(JSON.stringify(seen)), [
      ["status.preparingTheBirdDetector"],
      ["status.downloadingTheBirdDetector", 2.1e6, 5.4e6],
      ["status.preparingTheBirdDetector"],
      ["status.preparingTheBirdDetectorPercent", { n: 42 }],
      ["status.preparingTheBirdDetectorPercent", { n: 100 }],
      ["status.allSet"],
    ]);
  });
}

test("a cancelled start shows no more of the detector's progress", async (t) => {
  const { scope, prepare } = fixture(t, { id: "basic", paired: true });
  const seen = [];
  scope.showStatus = (key) => seen.push(key);
  scope.compileInSteps = async (tf, runs, { onProgress }) => {
    const loaded = await runs();
    onProgress(0.3);
    scope.watchStartCancelled = true;
    onProgress(0.6);
    return loaded;
  };
  const start = scope.start();
  await prepare();
  await start;
  assert.deepEqual(seen, ["status.preparingTheBirdDetector", "status.preparingTheBirdDetectorPercent"]);
});
