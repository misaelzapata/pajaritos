// Exercise both real diagnostic picture paths with fake canvases, clocks and a memory transport.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const env = await import("../../app/js/core/env.js");
const guard = await import("../../app/js/privacy/people-guard.js");
const { guardedSightingReason } = await import("../../app/js/privacy/guarded-sighting.js");
const { storePairingToken } = await import("../../app/js/protocol/multivista.js");
const { useTransport } = await import("../../app/js/multivista/transport/transport.js");
const { noteLookMs } = await import("../../app/js/finder/finder.js");
const { sendFrame, sendShot } = await import("../../app/js/multivista/pictures.js");
let epoch = 100000;

function fixture(t, kind = "jpeg") {
  let now = (epoch += 100000);
  t.mock.method(Date, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(location, { hostname: "home.local", href: "https://home.local/?diag", search: "?diag", hash: "" });
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(env.IS_MULTIVISTA, true);
  guard.resetBlockers();
  guard.noteBlockersUntil(0);
  guard.setGuardOffUntil(0);
  storePairingToken("fixture");
  noteLookMs(110);
  const jobs = [],
    sent = [],
    canvases = [];
  document.getElementById("setting-skip-pets").checked = true;
  document.createElement = () => {
    const canvas = {
      getContext: () => (kind === "no context" ? null : { drawImage() {} }),
      toBlob(done) {
        if (kind === "throw") throw Error("low memory");
        jobs.push(() => done(kind === "null" ? null : new Blob(["jpeg"])));
      },
    };
    canvases.push(canvas);
    return canvas;
  };
  useTransport({
    kind: "same-origin",
    async fetch(path, init) {
      sent.push(path.split("?")[0]);
      assert.ok(init.body.size);
      return new Response();
    },
  });
  function see(className) {
    const box = { className, score: 0.96, h: 180, w: 140, x: 100, y: 50 };
    if (guardedSightingReason(box, [], 1080, guard.isPetGuardOn()) === "guarded") {
      guard.noteBlockersUntil(guard.noteGuardEndsAt(className === "person"));
      guard.addBlocker({ name: className, t: now });
    }
  }
  function capture() {
    sendShot("synthetic", [], null);
    sendFrame(null, "none");
  }
  function tick(ms) {
    now += ms;
    t.mock.timers.tick(ms);
  }
  async function finish(expected) {
    tick(1500);
    for (const job of jobs) job();
    await Promise.resolve();
    assert.deepEqual(sent.sort(), expected ? ["_frame", "_shot"] : []);
    assert.ok(canvases.every((canvas) => canvas.width === 0 && canvas.height === 0));
  }
  return { see, capture, tick, finish, canvases, jobs };
}

for (const name of Object.keys(guard.GUARDED_CLASSES)) {
  test("no clean or marked image for a guarded " + name, async (t) => {
    const f = fixture(t);
    f.see(name);
    assert.ok(guard.isGuardActive());
    f.capture();
    assert.equal(f.canvases.length, 0);
    await f.finish(false);
  });
}

for (const when of ["queued", "encoding"]) {
  for (const change of ["person", "cat", "expired", "disconnect", "another pairing"]) {
    test("cancel both pictures while " + when + " on " + change, async (t) => {
      const f = fixture(t);
      f.capture();
      assert.equal(f.canvases.length, 2);
      if (when === "encoding") f.tick(1500);
      if (change === "another pairing") storePairingToken("replacement");
      else if (change === "disconnect") {
        const previous = globalThis.history;
        globalThis.history = { state: null, replaceState() {} };
        try {
          env.leaveMultivista();
          assert.equal(env.IS_MULTIVISTA, false);
        } finally {
          if (previous) globalThis.history = previous;
          else delete globalThis.history;
        }
      }
      else if (change === "expired") {
        f.see("dog");
        t.mock.method(Date, "now", () => epoch + 8000);
        guard.resetBlockers();
      } else f.see(change);
      await f.finish(false);
      assert.equal(f.jobs.length, when === "encoding" ? 2 : 0);
    });
  }
}

for (const kind of ["jpeg", "throw", "null", "no context"]) {
  test("free temporary pictures after " + kind, async (t) => {
    const f = fixture(t, kind);
    f.capture();
    assert.equal(f.canvases.length, 2);
    await f.finish(kind === "jpeg");
  });
}

test("the extra second survives pruning boxes", async (t) => {
  const f = fixture(t);
  f.see("cat");
  f.tick(2800);
  guard.replaceBlockers();
  assert.equal(guard.blockers.length, 0);
  f.capture();
  assert.equal(f.canvases.length, 0);
  f.tick(701);
  f.capture();
  await f.finish(true);
});

test("the pet preference does not disable the person guard", async (t) => {
  const f = fixture(t);
  document.getElementById("setting-skip-pets").checked = false;
  f.see("cat");
  assert.equal(guard.isGuardActive(), false);
  f.capture();
  await f.finish(true);
  f.tick(30000);
  f.see("person");
  f.capture();
  assert.equal(f.canvases.length, 2);
});

test("an explicit temporary test cannot outlive its deadline", async (t) => {
  const f = fixture(t);
  f.see("person");
  guard.setGuardOffUntil(Date.now() + 500);
  f.capture();
  assert.equal(f.canvases.length, 2);
  await f.finish(false);
});
