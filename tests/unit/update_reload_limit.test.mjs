// Run the real update guard across fresh pages sharing one synthetic session.
import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { updateSource as source } from "./helpers/update_module.mjs";

const entry = "https://pajaritos.test/app/?lang=en#pair";

async function openPage(sessionStorage, href = entry, served = "v148") {
  const result = { reloads: [], ready: false, cleared: [], dataset: { version: "v149" } };
  const context = vm.createContext({
    URL, AbortController, sessionStorage, navigator: {},
    location: { href, replace: (url) => result.reloads.push(url) },
    document: { documentElement: { dataset: result.dataset } },
    $: () => ({ classList: { remove() {} } }),
    caches: {
      keys: async () => ["pajaritos-files", "pajaritos-v148"],
      delete: async (name) => result.cleared.push(name),
    },
    fetch: async () => ({ ok: true, text: async () => "const VERSION = 'pajaritos-" + served + "';" }),
    withTimeout: (request) => request,
    watching: false, recording: false, watchStartRunning: false, storingCount: 0,
    log() {}, showToast() {},
  });
  vm.runInContext(source, context);
  context.initGuardAgreement();
  vm.runInContext("guardAgreed", context).then(() => { result.ready = true; });
  await context.guardVersions();
  await new Promise((resolve) => setImmediate(resolve));
  return result;
}

for (const failure of ["read", "write", "ignored"]) {
  test("a persistent mismatch stops after one reload when session storage fails on " + failure, async () => {
    const store = {
      getItem() {
        if (failure === "read") throw new Error("Cannot read");
        return null;
      },
      setItem() {
        if (failure === "write") throw new Error("Cannot write");
      },
    };
    const first = await openPage(store);
    assert.equal(first.reloads.length, 1);
    assert.deepEqual(first.cleared, []);
    const url = new URL(first.reloads[0]);
    assert.equal(url.hash, "#pair");
    assert.equal(url.searchParams.get("lang"), "en");
    assert.ok(url.searchParams.get("r"));
    const next = await openPage(store, url.href);
    assert.deepEqual(next.reloads, []);
    assert.equal(next.ready, true);
    assert.deepEqual(next.cleared, []);
    assert.equal(next.dataset.updating, undefined);
  });
}

test("with a writable session, the guard still retries a clean update once and resets on agreement", async () => {
  const values = new Map();
  const store = {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  const first = await openPage(store);
  assert.equal(first.reloads.length, 1);
  const second = await openPage(store, first.reloads[0]);
  assert.equal(second.reloads.length, 1);
  assert.deepEqual(second.cleared, ["pajaritos-v148"]);
  const third = await openPage(store, second.reloads[0]);
  assert.deepEqual(third.reloads, []);
  assert.equal(third.ready, true);
  const current = await openPage(store, second.reloads[0], "v149");
  assert.equal(current.ready, true);
  assert.equal(values.size, 0);
});
