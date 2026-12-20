// Pending recording privacy decisions gate new bytes without rechecking previously saved visits against the live scene.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";

const { beginPrivacyLook, waitForPrivacyLooks } = await import("../../app/js/recording/privacy-review.js");
const endCheckSource = fs
  .readFileSync(new URL("../../app/js/recording/end-check.js", import.meta.url), "utf8")
  .replace(/^import[\s\S]*?;\n/gm, "");
let nextFixture = 0;
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const settle = async () => {
  for (let index = 0; index < 40; index++) await Promise.resolve();
};

function clock(t) {
  let now = 100000,
    next = 1;
  const timers = new Map();
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "setTimeout", (callback, delay = 0) => {
    const id = next++;
    timers.set(id, { callback, at: now + Math.max(0, delay) });
    return id;
  });
  t.mock.method(globalThis, "clearTimeout", (id) => timers.delete(id));
  return {
    async tick(milliseconds) {
      const end = now + milliseconds;
      for (;;) {
        const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0] || [];
        if (!timer || timer.at > end) break;
        now = timer.at;
        timers.delete(id);
        timer.callback();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

async function endCheckFixture(options = {}) {
  const state = {
    busy: false,
    cameraRunning: true,
    finder: {},
    lookMs: 100,
    overrideUntil: 0,
    recording: false,
    person: true,
    calls: 0,
    lockReleased: 0,
    running: false,
    discardedContinuation: 0,
    logs: [],
    statuses: [],
    beginPrivacyLook,
    async detect(outcome) {
      Object.assign(outcome, { completed: true, blocked: false });
    },
    ...options,
  };
  state.running = state.busy;
  const key = "__recordingPrivacyFixture" + ++nextFixture;
  globalThis[key] = state;
  try {
    const module = await import(
      "data:text/javascript," +
        encodeURIComponent(`
      const fixture = globalThis[${JSON.stringify(key)}];
      const IS_MULTIVISTA = true, guardOffUntil = fixture.overrideUntil;
      const finder = fixture.finder, lookMs = fixture.lookMs, recording = fixture.recording;
      let lookRunning = fixture.busy;
      const sleep = delay => new Promise(resolve => setTimeout(resolve, delay));
      const log = text => fixture.logs.push(text), showStatus = text => fixture.statuses.push(text);
      const isCameraRunning = () => fixture.cameraRunning, isBlockerAPerson = () => fixture.person;
      const frameWidth = () => 1920, frameHeight = () => 1080;
      const beginPrivacyLook = fixture.beginPrivacyLook;
      const beginEndCheckLook = () => { lookRunning = fixture.running = true; };
      const endLook = () => { lookRunning = fixture.running = false; fixture.lockReleased++; };
      const noteLookStartedAt = () => {}, noteLookStartedByMotion = () => {};
      const discardVisit = () => { fixture.discardedContinuation++; };
      const detectIn = (region, retry, keepFrame, outcome) => { fixture.calls++; return fixture.detect(outcome); };
      ${endCheckSource}
    `)
    );
    return { state, module };
  } finally {
    delete globalThis[key];
  }
}

test("a deferred positive look blocks its deduplicated recording and standby snapshots before release", async () => {
  const recording = {},
    standby = {};
  const review = beginPrivacyLook([recording, recording, standby]);
  let released = false;
  const waiting = waitForPrivacyLooks(recording).then((allowed) => {
    released = true;
    return allowed;
  });
  await settle();
  assert.equal(released, false);
  review.finish({ verified: true, blocked: true });
  assert.equal(await waiting, false);
  for (const clip of [recording, standby]) {
    assert.equal(clip.discard, true);
    assert.equal(clip.hasBlocker, true, "an affected standby cannot later become a visit");
  }
  review.finish({ verified: true, blocked: false });
  assert.equal(await waitForPrivacyLooks(recording), false, "later completion cannot clear a rejection");
});

test("only verified clear completion releases all pending looks, including a newly attached review", async () => {
  const clip = {};
  const first = beginPrivacyLook([clip]),
    second = beginPrivacyLook([clip]);
  let released = false;
  const waiting = waitForPrivacyLooks(clip).then((allowed) => {
    released = true;
    return allowed;
  });
  first.finish({ verified: true });
  await settle();
  assert.equal(released, false);
  second.finish({ verified: true });
  const third = beginPrivacyLook([clip]);
  await settle();
  assert.equal(released, false, "a later bound look is included before the barrier releases");
  third.finish({ verified: true });
  assert.equal(await waiting, true);
  assert.equal(clip.discard, undefined);
  assert.equal(clip.hasBlocker, undefined);
});

test("required failed or unknown looks permanently reject the clip", async () => {
  for (const outcome of [{ verified: false }, {}]) {
    const clip = {};
    const review = beginPrivacyLook([clip]);
    review.finish(outcome);
    assert.equal(await waitForPrivacyLooks(clip), false);
    assert.equal(clip.discard, true);
    assert.equal(clip.hasBlocker, true);
  }
});

test("a bounded wait fails closed and a late clean result cannot revive the timed-out clip", async (t) => {
  const time = clock(t),
    clip = {};
  const review = beginPrivacyLook([clip]);
  const waiting = waitForPrivacyLooks(clip, { timeoutMs: 50 });
  await time.tick(49);
  assert.equal(clip.discard, undefined);
  await time.tick(1);
  assert.equal(await waiting, false);
  review.finish({ verified: true });
  assert.equal(await waitForPrivacyLooks(clip), false);
  assert.equal(clip.hasBlocker, true);
});

test("the owner trial is a no-op and already saved bytes are not changed or checked against a live guard", async () => {
  const blob = new Blob(["previously checked synthetic bird bytes"]);
  const saved = Object.freeze({ id: 123, blob });
  beginPrivacyLook([saved], { required: false }).finish({ verified: false, blocked: true });
  assert.equal(await waitForPrivacyLooks(saved), true);
  assert.equal(saved.blob, blob);
  assert.equal(await saved.blob.text(), "previously checked synthetic bird bytes");
  const newClip = {},
    required = beginPrivacyLook([newClip]);
  beginPrivacyLook([newClip], { required: false }).finish({ verified: true });
  required.finish({ verified: false });
  assert.equal(await waitForPrivacyLooks(newClip), false, "a trial no-op cannot clear another required look");
});

test("a successful empty final frame is verified even though detectIn returns no bird box", async () => {
  const { module, state } = await endCheckFixture();
  const clip = {};
  await module.checkPrivacyAtEnd(clip);
  assert.equal(await waitForPrivacyLooks(clip), true);
  assert.equal(state.calls, 1);
  assert.equal(state.lockReleased, 1);
  assert.equal(state.running, false);
  assert.match(state.logs.at(-1), /nobody/);
});

test("a positive final person or pet rejects the clip and its already-running continuation", async () => {
  for (const person of [true, false]) {
    const { module, state } = await endCheckFixture({
      person,
      recording: true,
      async detect(outcome) {
        Object.assign(outcome, { completed: true, blocked: true });
      },
    });
    const clip = {};
    await module.checkPrivacyAtEnd(clip);
    assert.equal(await waitForPrivacyLooks(clip), false);
    assert.equal(clip.hasBlocker, true);
    assert.equal(state.discardedContinuation, 1);
  }
});

test("a rejected inference or unknown outcome cannot be mistaken for an empty clear frame", async () => {
  for (const detect of [
    async () => {
      throw new Error("Synthetic finder failure");
    },
    async () => null,
  ]) {
    const { module, state } = await endCheckFixture({ detect });
    const clip = {};
    await module.checkPrivacyAtEnd(clip);
    assert.equal(await waitForPrivacyLooks(clip), false);
    assert.equal(state.lockReleased, 1);
    assert.equal(
      state.logs.some((line) => line.includes("nobody")),
      false,
    );
  }
});

test("a busy final-check timeout discards without releasing another look owner", async (t) => {
  const time = clock(t);
  const { module, state } = await endCheckFixture({ busy: true });
  const clip = {},
    checking = module.checkPrivacyAtEnd(clip);
  await time.tick(1230);
  await checking;
  assert.equal(await waitForPrivacyLooks(clip), false);
  assert.equal(state.calls, 0);
  assert.equal(state.lockReleased, 0);
  assert.equal(state.running, true);
  assert.equal(module.endChecksWaiting, 0);
});

test("an inference timeout rejects saving while retaining the lock until the actual look settles", async (t) => {
  const time = clock(t),
    inference = deferred();
  const { module, state } = await endCheckFixture({
    async detect(outcome) {
      await inference.promise;
      Object.assign(outcome, { completed: true, blocked: false });
    },
  });
  const clip = {},
    checking = module.checkPrivacyAtEnd(clip);
  await settle();
  await time.tick(1200);
  await checking;
  assert.equal(await waitForPrivacyLooks(clip), false);
  assert.equal(state.running, true);
  assert.equal(state.lockReleased, 0);
  inference.resolve();
  await settle();
  assert.equal(state.running, false);
  assert.equal(state.lockReleased, 1);
  assert.equal(clip.discard, true);
});

test("the active owner trial skips the final check without rejecting the clip", async () => {
  const { module, state } = await endCheckFixture({ overrideUntil: Date.now() + 60000 });
  const clip = {};
  await module.checkPrivacyAtEnd(clip);
  assert.equal(await waitForPrivacyLooks(clip), true);
  assert.equal(state.calls, 0);
  assert.equal(clip.discard, undefined);
});
