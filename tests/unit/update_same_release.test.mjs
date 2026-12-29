// The same release published again (other file hashes under the same name) installs a new worker. The page already
// runs that release, so it shows no update notice and does not reload for it; another release still does both.
import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { updateSource as source } from "./helpers/update_module.mjs";

// A page of `page` controlled by a complete worker of the same build, which a worker naming `next` then follows.
// `touched` taps the page first, so an update can only be announced, never applied by itself.
async function open({ page = "v148", next, touched = true, takeOver = false }) {
  const state = { notices: [], reloads: [], requests: [] };
  const listeners = {};
  const workerOf = (version, onMessage = () => {}) =>
    Object.assign(new EventTarget(), {
      state: "activated",
      postMessage(message, [reply]) {
        state.requests.push(message.type + " " + version);
        if (message.type === "version?") reply({ type: "version", version: "pajaritos-" + version, whole: true });
        else onMessage(message, reply);
      },
    });
  const controller = workerOf(page);
  const registration = Object.assign(new EventTarget(), {
    active: controller,
    waiting: null,
    installing: null,
    update: async () => {},
  });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller,
    register: async () => registration,
    getRegistration: async () => registration,
  });
  const scope = vm.createContext({
    URL,
    navigator: { serviceWorker },
    location: { href: "https://pajaritos.test/app/", replace: (address) => state.reloads.push(address) },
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
    addEventListener: (name, listener) => {
      listeners[name] = listener;
    },
    log() {},
    showToast: (message) => state.notices.push(message),
    setInterval() {},
    localStorage: { getItem: () => null, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout: (listener) => setTimeout(listener, 0),
    clearTimeout,
  });
  vm.runInContext(source, scope);
  scope.initUpdateTouch();
  scope.initGuardAgreement();
  scope.initUpdateRule();
  for (let turn = 0; turn < 20; turn++) await new Promise(setImmediate);
  if (touched) listeners.pointerdown();
  const worker = workerOf(next, (message, reply) => {
    registration.waiting = null;
    registration.active = serviceWorker.controller = worker;
    serviceWorker.dispatchEvent(new Event("controllerchange"));
    reply({ type: "activating" });
  });
  worker.state = "installed";
  if (takeOver) {
    // Another tab agreed and the new worker took this page over.
    registration.active = serviceWorker.controller = worker;
    serviceWorker.dispatchEvent(new Event("controllerchange"));
  } else {
    registration.waiting = worker;
    registration.dispatchEvent(new Event("updatefound"));
  }
  for (let turn = 0; turn < 20; turn++) await new Promise(setImmediate);
  return state;
}
const updateNotices = (state) => state.notices.filter((key) => key.includes("thereSANewVersion"));

test("a worker of the page's own release, published again, waits without a notice", async () => {
  const same = await open({ next: "v148" });
  assert.deepEqual(updateNotices(same), []);
  assert.deepEqual(same.reloads, []);
  assert.ok(same.requests.includes("version? v148"), "the page asked the waiting worker which release it carries");
});

test("a worker of another release is still announced on a page in use", async () => {
  for (const next of ["v149", "v149.1"]) {
    const other = await open({ next });
    assert.equal(updateNotices(other).length, 1, next);
    assert.deepEqual(other.reloads, [], next);
  }
});

test("a page taken over by a worker of its own release stays as it is", async () => {
  const same = await open({ page: "v149.1", next: "v149.1", touched: false, takeOver: true });
  assert.deepEqual(same.reloads, []);
  assert.deepEqual(updateNotices(same), []);
  const other = await open({ page: "v149", next: "v149.1", touched: false, takeOver: true });
  assert.equal(other.reloads.length, 1, "a page of an older release reloads into the new one");
});
