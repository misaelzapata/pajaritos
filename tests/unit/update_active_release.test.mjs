// Real version guard with a synthetic, already active controller and deterministic time.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { updateSource as source } from "./helpers/update_module.mjs";

async function open({
  page = "v148",
  served = "v149",
  whole = true,
  resume = false,
  scan,
  install,
  duringLookup = () => {},
} = {}) {
  const state = {
    now: resume ? 100 : 0,
    requests: [],
    notices: [],
    reloads: [],
    ready: false,
    updates: 0,
    resumptions: 0,
  };
  const listeners = {},
    timers = new Map(),
    storage = new Map();
  let key = 0;
  const controller = {
    state: "activated",
    postMessage({ type }, [reply]) {
      state.requests.push(type);
      reply({ type: "version", version: "pajaritos-" + served, whole });
    },
  };
  const registration = Object.assign(new EventTarget(), {
    active: controller,
    waiting: null,
    installing: null,
    update: async () => {
      state.updates++;
    },
  });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller,
    register: async () => registration,
    getRegistration: async () => {
      duringLookup({ scope, registration, listeners, serviceWorker });
      return registration;
    },
  });
  const scope = vm.createContext({
    URL,
    navigator: { serviceWorker },
    location: {
      href: "https://pajaritos.test/app/?lang=en#qr",
      replace: (address) => state.reloads.push({ at: state.now, address }),
    },
    MessageChannel: class {
      port1 = {};
      port2 = (data) => queueMicrotask(() => this.port1.onmessage({ data }));
    },
    document: { documentElement: { dataset: { version: page } }, querySelector: () => null, addEventListener() {} },
    $: () => ({ hidden: true, classList: { remove() {} } }),
    recording: false,
    watching: false,
    watchStartRunning: false,
    storingCount: 0,
    reelRunning: false,
    downloadProgress: {},
    memoryOnlyIds: new Set(),
    saveRunning: false,
    choosingVisits: false,
    isSharingToGallery: () => false,
    isDeviceTestRunning: () => false,
    addEventListener: (name, fn) => {
      listeners[name] = fn;
    },
    log() {},
    showToast: (message) => state.notices.push(message),
    setInterval() {},
    localStorage: {
      getItem: (name) => (name === "pajaritos-resume" && resume ? "100" : null),
      removeItem: () => {
        resume = false;
      },
    },
    sessionStorage: {
      getItem: (name) => storage.get(name),
      setItem: (name, value) => storage.set(name, value),
      removeItem: (name) => storage.delete(name),
    },
    Date: { now: () => state.now },
    setTimeout(fn, ms) {
      timers.set(++key, { at: state.now + ms, fn });
      return key;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  vm.runInContext(source, scope);
  scope.initUpdateTouch();
  scope.initGuardAgreement();
  vm.runInContext("guardAgreed", scope).then(() => {
    state.ready = true;
    if (scope.resumePending()) {
      state.resumptions++;
      scope.watching = true;
      scope.dropResumeFlag();
    }
  });
  const finishScan = scan && startScan({ scope, state, scan, storage });
  let done;
  if (install) {
    const finish = install({ scope, registration, listeners, serviceWorker, state });
    scope.initUpdateRule();
    await new Promise(setImmediate);
    finish();
  } else done = scope.guardVersions();
  for (let turn = 0; turn <= 48; turn++) {
    await new Promise(setImmediate);
    const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    const [id, { at, fn }] = next;
    state.now = at;
    timers.delete(id);
    fn();
  }
  await done;
  if (finishScan && !state.reloads.length) await finishScan();
  return state;
}

test("a newer, complete controlling release does not wait for another installation", async () => {
  const result = await open();
  assert.deepEqual(
    result.reloads.map((r) => r.at),
    [0],
  );
  assert.deepEqual(result.requests, ["version?"]);
  assert.equal(result.updates, 0);
  const url = new URL(result.reloads[0].address);
  assert.equal(url.hash, "#qr");
  assert.equal(url.searchParams.get("lang"), "en");
  assert.ok(url.searchParams.has("r"));
});

test("a stale page never reloads over input, camera, pending storage or a selection", async () => {
  for (const activity of [
    "pointerdown",
    "keydown",
    "watching",
    "watchStartRunning",
    "recording",
    "storingCount",
    "choosingVisits",
    "saveRunning",
    "reelRunning",
  ]) {
    const result = await open({
      duringLookup({ scope, listeners }) {
        if (listeners[activity]) listeners[activity]();
        else scope[activity] = true;
      },
    });
    assert.deepEqual(result.reloads, [], activity);
    assert.equal(result.ready, true, activity);
    assert.equal(result.now, 0, activity);
    assert.match(result.notices.at(-1), /thereSANewVersion/, activity);
  }
});

test("only the same verified active controller allows an immediate reload", async () => {
  for (const config of [
    { served: "v147" },
    { whole: false },
    { whole: null },
    {
      duringLookup: ({ registration }) => {
        registration.active = {};
      },
    },
    {
      duringLookup: ({ serviceWorker }) => {
        serviceWorker.controller = {};
      },
    },
    {
      duringLookup: ({ registration }) => {
        registration.installing = {};
      },
    },
    {
      duringLookup: ({ registration }) => {
        registration.active.state = "activating";
      },
    },
  ]) {
    const result = await open(config);
    assert.deepEqual(
      result.reloads.map((r) => r.at),
      [20000],
    );
    assert.equal(result.updates, 1);
  }
  const matched = await open({ served: "v148" });
  assert.equal(matched.ready, true);
  assert.deepEqual(matched.reloads, []);
  assert.equal(matched.updates, 0);
});

test("a second waiting release still asks all clients and respects a refusal", async () => {
  const requests = [];
  const result = await open({
    duringLookup({ registration }) {
      registration.waiting = {
        postMessage({ type }, [reply]) {
          requests.push(type);
          reply({ type: "refused" });
        },
      };
    },
  });
  assert.deepEqual(requests, ["activate-update"]);
  assert.deepEqual(result.reloads, []);
  assert.equal(result.ready, true);
});

function installing(order, activity) {
  return ({ scope, registration, listeners, serviceWorker, state }) => {
    if (activity === "tap") listeners.pointerdown();
    if (activity === "watch") scope.watching = true;
    const worker = Object.assign(new EventTarget(), {
      state: "installing",
      postMessage({ type }, [reply]) {
        // The page asks a waiting worker which release it carries before announcing it: a newer one here.
        if (type === "version?") return reply({ type: "version", version: "pajaritos-v149", whole: true });
        state.requests.push(type);
        if (activity === "refuse") return reply({ type: "refused" });
        registration.waiting = null;
        registration.active = serviceWorker.controller = worker;
        worker.state = "activated";
        serviceWorker.dispatchEvent(new Event("controllerchange"));
        reply({ type: "activating" });
      },
    });
    function announce() {
      registration.installing = worker;
      registration.dispatchEvent(new Event("updatefound"));
    }
    function finish() {
      registration.installing = null;
      registration.waiting = worker;
      worker.state = "installed";
      worker.dispatchEvent(new Event("statechange"));
    }
    if (order !== "later" && order !== "late-event") announce();
    if (order === "waiting") finish();
    return () => {
      if (order === "waiting") return;
      if (order === "later" || order === "duplicate") announce();
      if (order === "duplicate") announce();
      finish();
      if (order === "late-event") registration.dispatchEvent(new Event("updatefound"));
      worker.dispatchEvent(new Event("statechange"));
    };
  };
}

test("the installation already under way at registration is handled once, like later and waiting releases", async () => {
  for (const order of ["early", "later", "waiting", "duplicate", "late-event"]) {
    const result = await open({ served: "v148", install: installing(order) });
    assert.deepEqual(result.requests, ["version?", "activate-update"], order);
    assert.equal(result.ready, true, order);
    assert.deepEqual(
      result.reloads.map(({ at }) => at),
      [0],
      order,
    );
  }
});

test("an early installation honors active watches, prior taps and a veto from another window", async () => {
  for (const activity of ["watch", "tap", "refuse"]) {
    const result = await open({ served: "v148", install: installing("early", activity) });
    assert.deepEqual(result.reloads, [], activity);
    assert.equal(result.requests.length, activity === "refuse" ? 2 : 1, activity);
    assert.equal(result.notices.filter((key) => key.includes("thereSANewVersion")).length, 1, activity);
  }
  const twice = await open({ served: "v148", install: installing("duplicate", "tap") });
  assert.equal(twice.notices.length, 1);
});

test("a pending watch resumes once, including when the controller is already newer", async () => {
  for (const scenario of [{}, { served: "v148", install: installing("early") }]) {
    const result = await open({ ...scenario, resume: true });
    assert.equal(result.resumptions, 1);
    assert.equal(result.ready, true);
    assert.deepEqual(result.reloads, []);
    assert.deepEqual(result.requests, ["version?"]);
  }
});

test("a second release cannot overtake a pending resume or a tap while reconciling the active release", async () => {
  for (const order of ["waiting", "early", "later"]) {
    for (const activity of ["tap", "resume", "watch"]) {
      const result = await open({ install: installing(order, activity), resume: activity === "resume" });
      assert.deepEqual(result.requests, ["version?"], order + " " + activity);
      assert.deepEqual(result.reloads, []);
      assert.equal(result.resumptions, Number(activity === "resume"));
      assert.equal(result.notices.filter((key) => key.includes("thereSANewVersion")).length, 1);
    }
  }
});

test("a refused guard attempt cannot repeat when the guard releases its callbacks", async () => {
  for (const order of ["waiting", "early"]) {
    const result = await open({ install: installing(order, "refuse") });
    assert.deepEqual(result.requests, ["version?", "activate-update"]);
    assert.equal(result.notices.filter((key) => key.includes("thereSANewVersion")).length, 1);
    assert.equal(result.ready, true);
    assert.deepEqual(result.reloads, []);
  }
});

test("a gesture during an automatic registration lookup prevents activation and reload", async () => {
  for (const served of ["v148", "v149"]) {
    for (const order of ["early", "waiting"]) {
      const result = await open({
        served,
        install: installing(order),
        duringLookup: ({ listeners }) => listeners.pointerdown(),
      });
      assert.deepEqual(result.requests, ["version?"], served + " " + order);
      assert.deepEqual(result.reloads, []);
      assert.equal(result.ready, true);
    }
  }
});

// Another tab can activate the worker after this page agreed to an update.
function activatedElsewhere(action) {
  return ({ scope, registration, listeners, serviceWorker }) => {
    scope.initUnloadGuard();
    return () => {
      let permission;
      serviceWorker.dispatchEvent(
        Object.assign(new Event("message"), {
          data: { type: "may-update?" },
          ports: [{ postMessage: (reply) => (permission = reply) }],
        }),
      );
      assert.equal(permission?.busy, false);
      action?.(scope, listeners);
      registration.active = serviceWorker.controller = { state: "activating" };
      serviceWorker.dispatchEvent(new Event("controllerchange"));
    };
  };
}

test("another tab activating an update refreshes an untouched page once", async () => {
  const result = await open({ served: "v148", install: activatedElsewhere() });
  assert.equal(result.ready, true);
  assert.equal(result.reloads.length, 1);
  const address = new URL(result.reloads[0].address);
  assert.equal(address.searchParams.get("lang"), "en");
  assert.equal(address.hash, "#qr");
});

test("input after consent in another tab takes priority over automatic refresh", async () => {
  for (const event of ["pointerdown", "keydown", "beforeunload", "pagehide"]) {
    const result = await open({
      served: "v148",
      install: activatedElsewhere((scope, listeners) => listeners[event]?.({})),
    });
    assert.deepEqual(result.reloads, [], event);
    assert.ok(result.notices.includes("settings.thereSANewVersionItInstallsWhenYou2"), event);
    assert.equal(result.ready, true);
  }
});

test("a tap while looking up an already activated update still prevents navigation", async () => {
  const result = await open({
    served: "v148",
    install: activatedElsewhere(),
    duringLookup: ({ listeners }) => listeners.pointerdown(),
  });
  assert.deepEqual(result.reloads, []);
  assert.ok(result.notices.includes("settings.thereSANewVersionItInstallsWhenYou2"));
});

test("activation in another tab leaves active camera, visit selection and pending saves alone", async () => {
  for (const property of ["watching", "recording", "watchStartRunning", "choosingVisits", "saveRunning"]) {
    const result = await open({
      served: "v148",
      install: activatedElsewhere((scope) => {
        scope[property] = true;
      }),
    });
    assert.deepEqual(result.reloads, [], property);
    assert.equal(result.ready, true);
  }
});

test("a deferred update can still be applied from its notice", async () => {
  let apply;
  const result = await open({
    served: "v148",
    install: activatedElsewhere((scope, listeners) => {
      scope.showToast = (message, action, run) => {
        if (action === "settings.updateNow") apply = run;
      };
      listeners.pointerdown();
    }),
  });
  assert.deepEqual(result.reloads, []);
  assert.equal(typeof apply, "function");
  apply();
  await new Promise(setImmediate);
  assert.equal(result.reloads.length, 1);
});

test("beforeunload still protects an unsaved recording and prevents a competing reload", async () => {
  let prevented = false;
  const result = await open({
    served: "v148",
    install: activatedElsewhere((scope, listeners) => {
      scope.recording = true;
      const event = {
        preventDefault() {
          prevented = true;
        },
      };
      listeners.beforeunload(event);
      assert.equal(event.returnValue, true);
      scope.recording = false;
    }),
  });
  assert.equal(prevented, true);
  assert.deepEqual(result.reloads, []);
});

// Run the real one-use scan check with a delayed reply. The session is isolated to this synthetic page.
function startScan({ scope, state, scan, storage }) {
  const joining = readFileSync(new URL("../../app/js/multivista/joining.js", import.meta.url), "utf8");
  const code =
    joining.match(/^const START_AFTER_JOIN.*$/m)[0] +
    "\n" +
    joining.slice(joining.indexOf("function takeCameraStart("));
  const key = "pajaritos-start-after-join";
  const fingerprint = "synthetic";
  storage.set(key, JSON.stringify({ fingerprint, time: scan === "stale" ? -60000 : scan === "future" ? 5000 : 0 }));
  let reply,
    token = "old";
  state.starts = 0;
  Object.assign(scope, {
    DIRECT_HOME: { fingerprint: scan === "other" ? "different" : fingerprint },
    storedDirectHome: () => ({ fingerprint: scan === "rescan" ? "different" : fingerprint }),
    IS_MULTIVISTA: true,
    IS_JOINING_DIRECTLY: false,
    readInvitation: () => null,
    onTokenRefused() {},
    pairingToken: () => token,
    multivistaFetch() {},
    answerOf: () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  });
  vm.runInContext(code.replace(/^export /gm, ""), scope);
  const checking = scope.initJoining(
    async (stillPaired) => {
      await vm.runInContext("guardAgreed", scope);
      if (stillPaired() && !scope.watching && !scope.watchStartRunning) {
        scope.watchStartRunning = true;
        state.starts++;
      }
    },
    "v148",
    null,
    scope.holdJoinedCamera,
  );
  assert.equal(storage.has(key), false);
  return async () => {
    if (scan === "replaced") token = "new";
    if (scan === "cancel") scope.IS_MULTIVISTA = false;
    reply({ state: scan === "deny" ? "denied" : "paired" });
    await checking;
    assert.equal(vm.runInContext("joiningCamera", scope), false);
    assert.equal(scope.resumePending(), false);
  };
}

test("a delayed confirmation after a QR keeps the single camera start on the current page", async () => {
  for (const mode of ["active", "waiting", "early", "later", "duplicate"]) {
    const result = await open({
      scan: "approved",
      served: mode === "active" ? "v149" : "v148",
      install: mode === "active" ? undefined : installing(mode),
    });
    assert.equal(result.starts, 1, mode);
    assert.deepEqual(result.requests, ["version?"], mode);
    assert.deepEqual(result.reloads, [], mode);
  }
});

test("a rejected, cancelled, replaced or invalid scan can never start the watch", async () => {
  for (const scan of ["deny", "cancel", "replaced", "stale", "future", "other", "rescan"]) {
    const result = await open({ scan, served: "v148" });
    assert.equal(result.starts, 0, scan);
    assert.deepEqual(result.reloads, []);
  }
});

test("a future, malformed or expired marker never requests a hands-free start", () => {
  for (const value of ["-1", "0", "999999999", "Infinity", "abc", "3.4", "40", "1", "4000000"]) {
    let marker = value;
    const scope = vm.createContext({
      Date: { now: () => 4000000 },
      document: { documentElement: { dataset: { version: "v149" } } },
      localStorage: {
        getItem: () => marker,
        removeItem: () => {
          marker = null;
        },
        setItem: (_, next) => {
          marker = next;
        },
      },
    });
    vm.runInContext(source, scope);
    const valid = value === "1" || value === "4000000";
    assert.equal(scope.resumePending(), valid, value);
    assert.equal(marker, valid ? "4000000" : null);
  }
});
