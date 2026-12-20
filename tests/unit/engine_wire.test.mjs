// These are the same bytes the Go engine encodes for native clients.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import "./app_modules.mjs";

const { engineRequests, readEngineReply, ENGINE_TYPE, engineBody } =
  await import("../../app/js/protocol/engine-wire.js");
const status = JSON.parse(readFileSync(new URL("../fixtures/engine_status.json", import.meta.url)));
const packed = readFileSync(new URL("../fixtures/engine_status.msgpack", import.meta.url));
const body = (bytes, tag = '"status"') => new Response(bytes, { headers: { "Content-Type": ENGINE_TYPE, ETag: tag } });

test("Go and browser use the same field names, counts, arrays and camera signal types", async () => {
  assert.deepEqual(await readEngineReply(body(packed)), status);
  assert.deepEqual(await readEngineReply(body(engineBody(status))), status);
  const join = { invitation: "test", name: "Cámara", deviceKey: "test-device" };
  assert.deepEqual(await readEngineReply(body(engineBody(join))), join);
  await assert.rejects(readEngineReply(body(packed.subarray(0, 40))));
});

test("a conditional request reuses only this query's unmodified bytes and pairing", async () => {
  const received = [];
  const request = engineRequests(async (path, { headers }) => {
    assert.equal(headers.get("accept"), "application/msgpack");
    received.push(headers.get("if-none-match"));
    if (headers.has("if-none-match")) return new Response(null, { status: 304 });
    return body(packed);
  });
  const path = "_status?det=0";
  const first = await readEngineReply(await request(path));
  first.visitas.length = 0;
  assert.deepEqual(await readEngineReply(await request(path)), status);
  await request("_status?det=1");
  const phone = { headers: { Authorization: "Bearer synthetic" } };
  await request(path, phone);
  await request(path, phone);
  await request(path, { method: "POST" });
  assert.deepEqual(received, [null, '"status"', null, null, '"status"', null]);
});

test("a validator without its cached body is retried once for a read", async () => {
  const validators = [];
  const request = engineRequests(async (path, { headers }) => {
    validators.push(headers.get("if-none-match"));
    return validators.length === 1 ? new Response(null, { status: 304 }) : body(packed);
  });
  const answer = await request("_status", { headers: { "If-None-Match": '"lost"' } });
  assert.deepEqual(await readEngineReply(answer), status);
  assert.deepEqual(validators, ['"lost"', null]);
});

test("the Python service can answer in JSON and media bytes pass through unchanged", async () => {
  const request = engineRequests(async (path) =>
    path === "_inventory" ? Response.json({ ids: ["a"] }) : new Response(Uint8Array.of(9, 8, 7), { status: 206 }),
  );
  assert.deepEqual(await readEngineReply(await request("_inventory")), { ids: ["a"] });
  const media = await request("_videos/sample.mp4");
  assert.equal(media.status, 206);
  assert.deepEqual([...new Uint8Array(await media.arrayBuffer())], [9, 8, 7]);
});
