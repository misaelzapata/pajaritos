// The opt-in recording stream and the stored-video path must produce the same bytes.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
const { initDevicePlatform } = await import("../../app/js/core/device.js");
initDevicePlatform();
const env = await import("../../app/js/core/env.js");
const { initDeviceName, storePairingToken } = await import("../../app/js/protocol/multivista.js");
const { useTransport } = await import("../../app/js/multivista/transport/transport.js");
const { setGuardOffUntil } = await import("../../app/js/privacy/people-guard.js");
const { beginVisitStream } = await import("../../app/js/multivista/visit-stream.js");
const { beginPrivacyLook, setOverlappingClip } = await import("../../app/js/recording/privacy-review.js");
const { videoForStorage } = await import("../../app/js/video/strip-metadata.js");
const header = 1 << 16;
const operations = [];
let page, respond;
const ok = () => new Response(null, { status: 204, headers: { "X-Body-Wait-Ms": "12" } });
const opened = () => new Response(null, { status: 201, headers: { "X-Visit-Stream": "synthetic" } });
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate) {
  for (let i = 0; i < 2000 && !predicate(); i++) await tick();
  assert.ok(predicate(), "did not reach expected stream state");
}
beforeEach((t) => {
  page = new EventTarget();
  t.mock.method(globalThis, "addEventListener", (...args) => page.addEventListener(...args));
  operations.length = 0;
  location.hostname = "pajaritos.local";
  location.search = "?diag&streamVisits=1";
  location.hash = "";
  env.initPrivateHost();
  env.initMultivistaMode();
  initDeviceName();
  storePairingToken("test-pairing");
  setGuardOffUntil(0);
  respond = (op) => (op === "open" ? opened() : ok());
  useTransport({
    kind: "direct",
    async fetch(target, init) {
      if (target.startsWith("_diag?")) return ok();
      const url = new URL(target, "http://home.invalid/");
      const query = url.searchParams;
      const op = query.get("op");
      operations.push({ op, query, init, path: url.pathname });
      return respond(op, init);
    },
  });
});

function videoClip(kind = "webm", length = header + 128) {
  const data = new Uint8Array(length).fill(17);
  if (kind === "webm") {
    // The first Cluster separates the encoder header from the synthetic video payload.
    data.set([
      0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0xff, 0x15, 0x49, 0xa9, 0x66, 0x86, 0x4d, 0x80, 0x83, 65,
      66, 67, 0x1f, 0x43, 0xb6, 0x75, 0xff,
    ]);
  } else if (kind === "mp4") {
    const view = new DataView(data.buffer);
    for (const [offset, type, size] of [
      [0, "ftyp", 16],
      [16, "moov", 32],
      [24, "udta", 24],
      [48, "moof", 8],
      [56, "mdat", length - 56],
    ]) {
      view.setUint32(offset, size);
      data.set(new TextEncoder().encode(type), offset + 4);
    }
  }
  return { started: 1800000000001, audioTracks: 0, chunks: [new Blob([data])], bytes: data.length };
}
function start(clip) {
  const stream = beginVisitStream(clip);
  assert.ok(stream);
  clip.visitStream = stream;
  return stream;
}
function add(clip, text) {
  const chunk = new Blob([text]);
  clip.chunks.push(chunk);
  clip.bytes += chunk.size;
}
function clean(clip) {
  beginPrivacyLook([clip]).finish({ verified: true, fullFrame: true });
}

test("requires the explicit switch, home mode, pairing, active guard and video-only capture", () => {
  const clip = videoClip();
  for (const params of ["?diag", "?diag&streamVisits=0"]) {
    location.search = params;
    assert.equal(beginVisitStream(clip), null);
  }
  location.search = "?diag&streamVisits=1";
  for (const fields of [{ audioTracks: 1 }, { hasBlocker: true }, { discard: true }])
    assert.equal(beginVisitStream({ ...clip, ...fields }), null);
  setGuardOffUntil(Date.now() + 60000);
  assert.equal(beginVisitStream(clip), null);
  setGuardOffUntil(0);
  storePairingToken("");
  assert.equal(beginVisitStream(clip), null);
  storePairingToken("test");
  location.hostname = "pajaritos.app";
  env.initPrivateHost();
  env.initMultivistaMode();
  assert.equal(beginVisitStream(clip), null);
  assert.deepEqual(operations, []);
});

for (const kind of ["webm", "mp4"]) {
  test(kind + " holds the mutable header, sends only pre-look bytes and reconstructs the stored video", async () => {
    const clip = videoClip(kind);
    const stream = start(clip);
    const look = beginPrivacyLook([clip]);
    add(clip, "during inference");
    look.finish({ verified: true, fullFrame: true });
    await until(() => operations.length === 2);
    const [open, append] = operations;
    assert.equal(open.init.body, null);
    assert.equal(append.query.get("offset"), String(header));
    assert.equal(append.init.body.size, 128);
    assert.equal(append.init.headers.get("X-Visit-Stream"), "synthetic");
    assert.equal(append.init.headers.get("authorization"), "Bearer test-pairing");
    await tick();
    clean(clip);
    await until(() => operations.length === 3);
    assert.equal(await operations[2].init.body.text(), "during inference");
    add(clip, "after the last look");
    clip.closed = true;
    const original = new Blob(clip.chunks);
    const { blob, metadataStripped } = await videoForStorage(clip.chunks, "video/" + kind, 0);
    assert.equal(metadataStripped, true);
    assert.notDeepEqual(await original.slice(0, 48).arrayBuffer(), await blob.slice(0, 48).arrayBuffer());
    clip.chunks.length = 0;
    assert.equal(
      await stream.commit(blob, new URLSearchParams({ id: clip.started, previousClipId: 1800000000000 })),
      true,
    );
    assert.deepEqual(
      operations.map((r) => r.op),
      ["open", "append", "append", "commit"],
    );
    const final = operations.at(-1);
    assert.equal(final.query.get("previousClipId"), "1800000000000");
    assert.equal(final.query.get("total"), String(blob.size));
    assert.equal(final.init.headers.get("Content-Type"), "video/" + kind);
    const body = final.init.body;
    assert.equal(await body.slice(header).text(), "after the last look");
    const result = new Blob([body.slice(0, header), append.init.body, operations[2].init.body, body.slice(header)]);
    assert.deepEqual(await result.arrayBuffer(), await blob.arrayBuffer());
    assert.ok(operations.every((item) => item.path === "/_video_part"));
  });
}

test("no bytes before full review, including a look already running at standby handoff", async () => {
  const clip = videoClip();
  const standby = beginPrivacyLook([clip]);
  start(clip);
  standby.finish({ verified: true, fullFrame: true });
  beginPrivacyLook([clip]).finish({ verified: true });
  const hold = beginPrivacyLook([clip]);
  clean(clip);
  await tick();
  assert.deepEqual(operations, []);
  hold.finish({ verified: true, blocked: true });
  clean(clip);
  await tick();
  assert.equal(clip.discard, true);
  assert.deepEqual(operations, []);
});

for (const reason of ["blocked", "failed", "override", "pagehide", "overlap"]) {
  test(reason + " cancels the outstanding request and removes the staged copy", async () => {
    const clip = videoClip();
    const stream = start(clip);
    let release;
    respond = (op) =>
      op === "open"
        ? opened()
        : op === "append"
          ? new Promise((resolve) => {
              release = resolve;
            })
          : ok();
    clean(clip);
    await until(() => operations.length === 2);
    add(clip, "must never be sent");
    if (reason === "pagehide") page.dispatchEvent(new Event("pagehide"));
    else if (reason === "override") beginPrivacyLook([clip], { required: false });
    else {
      const target = reason === "overlap" ? {} : clip;
      if (target !== clip) setOverlappingClip(target, clip);
      beginPrivacyLook([target]).finish({
        verified: reason !== "failed",
        blocked: reason !== "failed",
        fullFrame: true,
      });
    }
    assert.equal(operations[1].init.signal.aborted, true);
    release(ok());
    assert.equal(await stream.commit(new Blob(clip.chunks), new URLSearchParams()), false);
    assert.deepEqual(
      operations.map((r) => r.op),
      ["open", "append", "cancel"],
    );
  });
}

test("one in flight at a time, at most 4 MiB, without queuing a second copy of the visit", async () => {
  const clip = videoClip("webm", header + (4 << 20) + 17);
  const stream = start(clip);
  let release;
  respond = (op) =>
    op === "open"
      ? opened()
      : op === "append" && operations.length === 2
        ? new Promise((resolve) => {
            release = resolve;
          })
        : ok();
  clean(clip);
  await until(() => operations.length === 2);
  add(clip, "xyz");
  clean(clip);
  await tick();
  assert.equal(operations.length, 2);
  assert.equal(operations[1].init.body.size, 4 << 20);
  release(ok());
  await until(() => operations.length === 3);
  assert.equal(operations[2].init.body.size, 20);
  assert.equal(operations[2].query.get("offset"), String(header + (4 << 20)));
  stream.cancel();
});

test("unsupported layouts or an engine without the handshake use no speculative body", async () => {
  for (const kind of ["unknown", "webm"]) {
    const clip = videoClip(kind);
    const stream = start(clip);
    respond = () => new Response(null, { status: 400 });
    clean(clip);
    if (kind === "webm") await until(() => operations.length === 1);
    assert.equal(await stream.commit(new Blob(clip.chunks), new URLSearchParams()), false);
  }
  assert.deepEqual(
    operations.map((r) => r.op),
    ["open"],
  );
});

test("a commit failure or a replaced video returns to the whole-file path", async () => {
  for (const replaced of [false, true]) {
    operations.length = 0;
    const clip = videoClip();
    const stream = start(clip);
    respond = (op) => (op === "open" ? opened() : op === "commit" ? new Response(null, { status: 409 }) : ok());
    clean(clip);
    await until(() => operations.length === 2);
    const video = replaced ? new Blob(["different"]) : new Blob(clip.chunks);
    assert.equal(await stream.commit(video, new URLSearchParams()), false);
    assert.deepEqual(
      operations.map((r) => r.op),
      replaced ? ["open", "append", "cancel"] : ["open", "append", "commit", "cancel"],
    );
  }
});

test("a late open response after discard is cancelled without sending any video", async () => {
  const clip = videoClip();
  start(clip);
  let release;
  respond = (op) =>
    op === "open"
      ? new Promise((resolve) => {
          release = resolve;
        })
      : ok();
  clean(clip);
  await until(() => operations.length === 1);
  beginPrivacyLook([clip]).finish({ verified: false });
  release(opened());
  await until(() => operations.length === 2);
  assert.deepEqual(
    operations.map((r) => r.op),
    ["open", "cancel"],
  );
  assert.equal(operations[1].init.headers.get("X-Visit-Stream"), "synthetic");
});
