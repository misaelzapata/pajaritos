// Validate the mobile tap fixture against the app's direct protocol without a browser or a network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";

const root = new URL("../../", import.meta.url);
const load = (path) => import(new URL(path, root));
await load("tests/unit/app_modules.mjs");
const { installBrowserFixture } = await load("tests/unit/browser_fixture.mjs");
test("the synthetic peer answers a real direct handshake, authenticated check and retry", async () => {
  installBrowserFixture();
  Object.assign(location, { origin: "https://pajaritos.test", hostname: "pajaritos.test", pathname: "/app/", hash: "", href: "https://pajaritos.test/app/" });
  const session = new Map();
  globalThis.sessionStorage = { setItem:session.set.bind(session), getItem:session.get.bind(session) };
  document.addEventListener = () => {};
  window.addEventListener = () => {};
  const worker = { register: async () => undefined };
  navigator.serviceWorker = worker;
  const oldTimer = globalThis.setInterval;
  globalThis.setInterval = () => {};
  const { address, udpPort, fingerprint } = JSON.parse(readFileSync(new URL("tests/fixtures/direct_join_links.json", root))).valid[0].fields;
  const script = new URL("../lib/phone_taps.js", import.meta.url);
  try {
    runInThisContext(readFileSync(script, "utf8"), { filename:fileURLToPath(script) });
    globalThis.installPhoneTaps({ address, udpPort, fingerprint });
  } finally {
    globalThis.setInterval = oldTimer;
  }
  // The offline mock must reject instead of handing the app an unusable registration.
  assert.equal(navigator.serviceWorker, worker);
  await assert.rejects(worker.register("sw.js"), { name:"SecurityError" });
  assert.deepEqual(phoneTaps.blockedRegistrations, ["sw.js"]);
  const env = await load("app/js/core/env.js");
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(env.IS_MULTIVISTA, true);
  const { initTransport, closeTransport } = await load("app/js/multivista/transport/transport.js");
  const { multivistaFetch } = await load("app/js/protocol/multivista.js");
  await initTransport();
  try {
    const check = await multivistaFetch("_pairing/check");
    assert.deepEqual(await check.json(), {state:"paired", computer:"Synthetic computer"});
    assert.equal((await multivistaFetch("_pairing/disconnect", {method:"POST"})).status, 503);
    phoneTaps.disconnect = 204;
    assert.equal((await multivistaFetch("_pairing/disconnect", {method:"POST"})).status, 204);
    assert.equal(phoneTaps.peers, 1);
    assert.equal(phoneTaps.mediaRequests, 0);
    await assert.rejects(navigator.mediaDevices.getUserMedia(), {name:"NotAllowedError"});
    assert.equal(phoneTaps.mediaRequests, 1);
    assert.deepEqual(phoneTaps.errors, []);
  } finally {
    closeTransport();
  }
});
