// Timing extraction is optional and must remain bounded for corrupt run lengths.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
const { mp4FrameTimes } = await import("../../app/js/video/mp4.js");

function fields(...values) {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => bytes.writeUInt32BE(v, i * 4));
  return bytes;
}
function box(type, ...contents) {
  const payload = Buffer.concat(contents);
  return Buffer.concat([fields(8 + payload.length), Buffer.from(type), payload]);
}
function recording(runs, payload = 50) {
  const track = box("trak", box("tkhd", fields(0,0,0,1)),
    box("mdia", box("mdhd", fields(0,0,0,1000)), box("hdlr", fields(0,0), Buffer.from("vide"))));
  const fragment = box("moof", box("traf", box("tfhd", fields(8,1,40)),
    ...runs.map(values => box("trun", fields(...values)))));
  return new Blob([box("ftyp"), box("moov", track), fragment, box("mdat", Buffer.alloc(payload))]);
}

test("default durations and explicit times are preserved for complete runs", async () => {
  assert.deepEqual(await mp4FrameTimes(recording([[0,3]])), {t:[0,0.04,0.08],real:false});
  assert.deepEqual(await mp4FrameTimes(recording([[256,3,20,30,40]])), {t:[0,0.02,0.05],real:true});
});

test("default durations cannot describe more frames than there are bytes", async () => {
  assert.equal((await mp4FrameTimes(recording([[0,500]])))?.t.length ?? null, null);
  assert.equal((await mp4FrameTimes(recording([[0,150],[0,150]])))?.t.length ?? null, null);
});

test("a short explicit run cannot return a plausible partial timeline", async () => {
  assert.equal(await mp4FrameTimes(recording([[256,4,40,40]])), null);
});

test("a large recording cannot allocate unbounded timing data", async () => {
  assert.equal(await mp4FrameTimes(recording([[0, 150000]], 200000)), null);
});
