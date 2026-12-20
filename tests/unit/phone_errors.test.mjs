// Test the home computer's diagnostic path with a local stand-in and a bounded clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { stored } = installBrowserFixture();
const env = await import("../../app/js/core/env.js");
const { loadFlags } = await import("../../app/js/core/flags.js");
const { initErrorLogging } = await import("../../app/js/multivista/report.js");
const { useTransport } = await import("../../app/js/multivista/transport/transport.js");
const { initDeviceName } = await import("../../app/js/protocol/multivista.js");

test("screen and runtime errors cannot install two listeners, flood the computer, or report after unpairing", async (t) => {
  const events = new EventTarget();
  const sent = [];
  t.mock.method(globalThis, "addEventListener", events.addEventListener.bind(events));
  let now = 61000;
  t.mock.method(Date, "now", () => now);
  Object.assign(location, { hostname: "pajaritos.local", search: "?diag", href: "https://pajaritos.local/?diag" });
  env.initPrivateHost();
  env.initMultivistaMode();
  (await import("../../app/js/core/device.js")).initDevicePlatform();
  initDeviceName();
  stored.set("pajaritos-pairing-token", "synthetic");
  useTransport({
    kind: "direct",
    async fetch(path, init) {
      sent.push({ path, body: init.body });
      return new Response(null, { status: 204 });
    },
  });
  t.mock.method(globalThis, "fetch", async () => Response.json({ debug: true }));
  await loadFlags();
  initErrorLogging();
  initErrorLogging();
  const fail = () =>
    events.dispatchEvent(
      Object.assign(new Event("error"), {
        error: new TypeError("test error"),
        filename: "settings.js?secret=value",
        lineno: 2,
      }),
    );
  const reject = () =>
    events.dispatchEvent(
      Object.assign(new Event("unhandledrejection"), {
        reason: new SyntaxError("test module"),
      }),
    );
  fail();
  reject();
  await new Promise(setImmediate);
  assert.equal(sent.length, 2);
  assert.ok(sent.every((item) => item.path.startsWith("_diag?") && !item.body.includes("secret")));
  for (let i = 0; i < 25; i++) fail();
  await new Promise(setImmediate);
  assert.equal(sent.length, 20);
  now += 60000;
  reject();
  await new Promise(setImmediate);
  assert.equal(sent.length, 21);
  globalThis.history = { state: null, replaceState() {} };
  env.leaveMultivista();
  fail();
  reject();
  await new Promise(setImmediate);
  assert.equal(sent.length, 21);
});
