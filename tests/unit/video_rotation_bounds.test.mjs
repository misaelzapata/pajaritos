// Legacy orientation repair must preserve adjacent boxes and retry a failed read.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";
import { installBrowserFixture } from "./browser_fixture.mjs";

installBrowserFixture();
const { rotateBox } = await import("../../app/js/video/mp4.js");
const { repairOldRotations } = await import("../../app/js/visits/rotation-repair.js");
const { visits } = await import("../../app/js/storage/visit-store.js");

function box(type, ...children) {
  const bytes = Buffer.concat([Buffer.alloc(8), ...children]);
  bytes.writeUInt32BE(bytes.length);
  bytes.write(type, 4);
  return bytes;
}

for (const version of [0,1]) {
  test("a short version " + version + " track cannot rotate bytes in the next box", () => {
    const payload = Buffer.alloc(5);
    payload[0] = version;
    const bytes = box("trak", box("tkhd", payload), box("free", Buffer.alloc(110, 1)));
    const before = Buffer.from(bytes);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    assert.throws(() => rotateBox(view, 0, bytes.length, () => 90), RangeError);
    assert.deepEqual(bytes, before);
  });
}

test("a malformed legacy header remains unchanged and eligible for repair", async t => {
  t.mock.method(console, "warn", () => {});
  const movie = box("moov", box("trak", box("tkhd", Buffer.alloc(6)), box("free", Buffer.alloc(120, 1))));
  const blob = new Blob([box("ftyp"), movie], { type: "video/mp4" });
  const visit = { id: 99, rotationDegrees: 90, blob };
  visits.push(visit);
  t.after(() => visits.pop());
  await repairOldRotations();
  assert.equal(visit.rotationFixed, undefined);
  assert.equal(visit.blob, blob);
});
