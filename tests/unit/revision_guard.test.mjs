// The page's version guard with revisions: a page of v149 under the v149.1 worker is the stale one, a page of v149.1
// never treats v149 as newer, and both parts of a build name order as numbers.
import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { updateSource } from "./helpers/update_module.mjs";

// Opens a page of `page` whose controlling worker answers as `served`, complete, and runs the guard to its end.
async function open({ page, served }) {
  const state = { now: 0, reloads: [], ready: false, updateChecks: 0, notices: [], questions: [] };
  const timers = new Map(),
    session = new Map();
  let key = 0;
  const controller = {
    state: "activated",
    postMessage({ type }, [reply]) {
      state.questions.push(type);
      reply({ type: "version", version: "pajaritos-" + served, whole: true });
    },
  };
  const registration = { active: controller, waiting: null, installing: null, update: async () => state.updateChecks++ };
  const scope = vm.createContext({
    URL,
    navigator: { serviceWorker: { controller, getRegistration: async () => registration, addEventListener() {} } },
    location: { href: "https://pajaritos.test/app/", replace: (address) => state.reloads.push(address) },
    MessageChannel: class {
      port1 = {};
      port2 = (data) => queueMicrotask(() => this.port1.onmessage({ data }));
    },
    document: { documentElement: { dataset: { version: page } }, querySelector: () => null },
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
    log() {},
    showToast: (message) => state.notices.push(message),
    localStorage: { getItem: () => null, removeItem() {} },
    sessionStorage: {
      getItem: (name) => session.get(name),
      setItem: (name, value) => session.set(name, value),
      removeItem: (name) => session.delete(name),
    },
    Date: { now: () => state.now },
    setTimeout(callback, milliseconds) {
      timers.set(++key, { at: state.now + milliseconds, callback });
      return key;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  vm.runInContext(updateSource, scope);
  scope.initGuardAgreement();
  vm.runInContext("guardAgreed", scope).then(() => {
    state.ready = true;
  });
  const done = scope.guardVersions();
  for (let turn = 0; turn <= 48; turn++) {
    await new Promise(setImmediate);
    const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    const [id, { at, callback }] = next;
    state.now = at;
    timers.delete(id);
    callback();
  }
  await done;
  await new Promise(setImmediate);
  state.workerInLogs = scope.workerVersionParameter();
  return state;
}

test("a page of v149.1 under its own worker starts at once and names the whole build in its logs", async () => {
  const result = await open({ page: "v149.1", served: "v149.1" });
  assert.equal(result.ready, true);
  assert.deepEqual(result.reloads, []);
  assert.equal(result.workerInLogs, "&serviceWorker=v149.1");
});

test("a page still on an older build reloads at once into the complete newer build that controls it", async () => {
  for (const [page, served] of [
    ["v149", "v149.1"],
    ["v148", "v149.1"],
    ["v147", "v149.1"],
    ["v149.9", "v149.10"],
    ["v149.1", "v150"],
  ]) {
    const result = await open({ page, served });
    assert.deepEqual(result.reloads.length, 1, page + " under " + served);
    assert.equal(result.now, 0, page + " under " + served);
    assert.equal(result.updateChecks, 0, page + " under " + served);
  }
});

test("a page of a newer build never treats the older worker as the newer release", async () => {
  for (const [page, served] of [
    ["v149.1", "v149"],
    ["v149.10", "v149.9"],
    ["v150", "v149.1"],
  ]) {
    const result = await open({ page, served });
    assert.equal(result.updateChecks, 1, page + " asks for its own worker");
    assert.deepEqual(result.reloads.length, 1, page + " under " + served);
    assert.equal(result.now, 20000, page + " waits for its own worker before one reload");
  }
});
