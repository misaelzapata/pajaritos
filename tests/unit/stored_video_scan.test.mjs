// Background readability checks and the pending badge.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

const { document } = installBrowserFixture();
const { storedBlobs, visits } = await import("../../app/js/storage/visit-store.js");
const { videoStates } = await import("../../app/js/visits/stored-video.js");
const { checkStoredVideos } = await import("../../app/js/visits/unreadable-videos.js");

function storedVisit(id) {
  const blob = new Blob([Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3), new Uint8Array(64)]);
  storedBlobs.add(blob);
  visits.push({ id, recordedAt: id, saved: false, blob });
  return blob;
}

function trackBadge(isActive) {
  const counts = [];
  document.getElementById("panel-visits").classList = { contains: () => isActive(counts) };
  document.getElementById("save-panel").hidden = true;
  document.getElementById("delete-saved").dataset = { armed: "1" };
  Object.defineProperty(document.getElementById("pending-count"), "textContent", {
    configurable: true,
    set: (count) => counts.push(count),
  });
  return counts;
}

test.afterEach(() => {
  visits.length = 0;
  videoStates.clear();
});

test("hidden Visits updates the badge for unavailable videos and once after the scan", async () => {
  const counts = trackBadge(() => false);
  storedVisit(1);
  // The signature can be intact while a later piece of the stored header is unreadable.
  const broken = storedVisit(2);
  const slice = broken.slice.bind(broken);
  broken.slice = (start, end) => {
    const part = slice(start, end);
    if (part.size > 40)
      part.arrayBuffer = async () => {
        throw new DOMException("Missing piece", "NotReadableError");
      };
    return part;
  };
  videoStates.set("3", { kind: "repaired", blob: storedVisit(3) });
  storedVisit(4);
  videoStates.set("4", { kind: "missing" });
  storedVisit(5);
  await checkStoredVideos();
  assert.deepEqual(
    visits.map(({ id }) => videoStates.get(String(id)).kind),
    ["ready", "unreadable", "repaired", "missing", "ready"],
  );
  assert.deepEqual(counts, [3, 3, 3]);
});

test("leaving Visits during a scan stops intermediate updates for readable videos", async () => {
  // Three readable videos. Leave the panel after the first update.
  const counts = trackBadge((updates) => !updates.length);
  storedVisit(1);
  storedVisit(2);
  storedVisit(3);
  await checkStoredVideos();
  assert.deepEqual(counts, [3, 3]);
});

function observeVisibleList(context) {
  const counts = trackBadge(() => true);
  const frames = [];
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  context.after(() => {
    if (original) globalThis.requestAnimationFrame = original;
    else delete globalThis.requestAnimationFrame;
  });
  return { counts, frames };
}

test("an empty startup scan leaves the visible list in place", async (context) => {
  const { frames } = observeVisibleList(context);
  await checkStoredVideos();
  assert.equal(frames.length, 0);
});

test("stored-video timing distinguishes a new watch from one already running when the scan began", async () => {
  const source = readFileSync(new URL("../../app/js/visits/unreadable-videos.js", import.meta.url), "utf8")
    .replace(/^import [^;]+;/gm, "")
    .replace(/^export /gm, "");
  for (const mode of ["started", "already", "public", "empty"]) {
    const calls = [];
    const blob = new Blob(["synthetic"]);
    let now = 2100;
    const scope = vm.createContext({
      watchStartCount: 1,
      IS_MULTIVISTA: mode !== "public",
      clockMs: () => now,
      startupTiming: line => calls.push(line),
      log: line => calls.push(line),
      storedBlobs: new Set([blob]), visits: mode === "empty" ? [] : [{ id: 1, blob }],
      pendingVisits: () => [], videoStates: new Map(), needsSaving: () => false,
      isRecorderRunning: () => false, renderSaveButton() {},
      setTimeout: callback => callback(),
      checkVideo: async () => {
        now += 30;
        if (mode === "started") scope.watchStartCount++;
        return { kind: "ready" };
      },
    });
    vm.runInContext(source, scope);
    await scope.checkStoredVideos();
    if (mode === "empty") assert.deepEqual(calls, []);
    else {
      assert.match(calls.pop(), /^stored videos: 1, unreadable 0 .* · 30 ms$/);
      const began = mode === "started" ? "yes" : "no";
      assert.deepEqual(calls, mode === "public" ? [] : [`began 2100 ms after start, watching began during it ${began}`]);
    }
  }
});

test("seven readable videos update Save without replacing the visible play button", async (context) => {
  const { counts, frames } = observeVisibleList(context);
  for (let id = 1; id <= 7; id++) storedVisit(id);
  await checkStoredVideos();
  assert.equal(videoStates.size, 7);
  assert.equal(counts.at(-1), 7);
  assert.equal(frames.length, 0);
});

test("a burst of readable checks refreshes progress once per 100 ms plus the final count", async (context) => {
  const { counts, frames } = observeVisibleList(context);
  let now = 0;
  context.mock.method(performance, "now", () => now);
  for (let id = 1; id <= 22; id++) {
    const blob = storedVisit(id);
    const slice = blob.slice.bind(blob);
    blob.slice = (...args) => {
      now += 5;
      return slice(...args);
    };
  }
  await checkStoredVideos();
  assert.equal(videoStates.size, 22);
  assert.deepEqual(counts, ["9+", "9+", "9+"]);
  assert.equal(frames.length, 0);
});

test("a new unreadable video still refreshes the visit card and eligibility", async (context) => {
  const { counts, frames } = observeVisibleList(context);
  storedVisit(1);
  const broken = storedVisit(2);
  broken.slice = () => new Blob([]);
  await checkStoredVideos();
  assert.equal(videoStates.get("2").kind, "unreadable");
  assert.equal(counts.at(-1), 1);
  assert.equal(frames.length, 1);
});
