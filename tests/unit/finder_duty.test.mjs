// The clock follows actual finder dispatch and completion, independently of the camera tick.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./app_modules.mjs";

const { createFinderDuty, dutyLine, trackingInterval } = await import("../../app/js/watch/finder-duty.js");

test("one 850 ms call and a 750 ms privacy pass pay for both before the next ordinary look", () => {
  let at = 0;
  const meter = createFinderDuty(50, () => at);
  const finish = meter.start();
  at = 850;
  finish();
  at = 950;
  const endPrivacy = meter.start();
  at = 1700;
  endPrivacy();
  at = 3199;
  assert.equal(meter.ready(), false);
  at++;
  assert.ok(meter.ready());
  at = 12000;
  const endAfterIdle = meter.start();
  at = 12850;
  endAfterIdle();
  assert.equal(meter.ready(), false);
  at = 13700;
  assert.ok(meter.ready());
});

test("a slow successful call still receives all of its rest at a lower duty limit", () => {
  let at = 0;
  const meter = createFinderDuty(25, () => at);
  const finish = meter.start();
  at = 1500;
  finish();
  at = 5999;
  assert.equal(meter.ready(), false);
  at++;
  assert.ok(meter.ready());
});

test("a timeout cannot stall recovery indefinitely", () => {
  let at = 0;
  const meter = createFinderDuty(50, () => at);
  const finish = meter.start();
  at = 10000;
  finish(false);
  at += 3000;
  assert.ok(meter.ready());
});

test("the minute report splits a long look without losing or double counting its duration", () => {
  let at = 0;
  const meter = createFinderDuty(50, () => at);
  at = 59000;
  const finish = meter.start();
  assert.equal(meter.report(), null);
  at = 60000;
  assert.deepEqual(meter.report(), { busy: 2, target: 50, perMinute: 0, meanMs: 0 });
  assert.equal(meter.report(), null);
  at = 62000;
  finish();
  at = 120000;
  assert.deepEqual(meter.report(), { busy: 3, target: 50, perMinute: 1, meanMs: 3000 });
  at = 180000;
  assert.deepEqual(meter.report(), { busy: 0, target: 50, perMinute: 0, meanMs: 0 });
});

test("low battery lengthens the rest until charging resumes and a stricter diagnostic limit still wins", () => {
  for (const [percent, expected] of [
    [50, 3000],
    [25, 4000],
    [0, 3000],
    [95, 3000],
  ]) {
    let at = 0;
    const meter = createFinderDuty(percent, () => at);
    meter.update({ charging: false, level: 0.2 });
    const finish = meter.start();
    at = 1000;
    finish();
    at = expected - 1;
    assert.equal(meter.ready(), false);
    at++;
    assert.ok(meter.ready());
    meter.update({ charging: true, level: 0.2 });
    const next = meter.start();
    at += 1000;
    next();
    at += percent === 25 ? 3000 : 1000;
    assert.ok(meter.ready());
  }
});

test("tracking slows only for a confirmed bird, retaining any stronger recorder backoff", () => {
  assert.equal(trackingInterval(500, 70, true), 1000);
  assert.equal(trackingInterval(1700, 850, true), 2550);
  assert.equal(trackingInterval(1700, 850, false), 1700);
  assert.equal(trackingInterval(3000, 850, true), 3000);
  assert.equal(trackingInterval(3600, 1800, true), 3600);
});

for (const [name, ms] of [
  ["iPhone", 850],
  ["Android", 760],
]) {
  test(`${name} sustained motion leaves at least half of each steady minute free`, () => {
    let now = 0;
    const meter = createFinderDuty(50, () => now);
    let finish = null;
    let endsAt = Infinity;
    let reports = 0;
    for (let tick = 0; tick <= 600000; tick += 250) {
      if (finish && endsAt <= tick) {
        now = endsAt;
        finish();
        finish = null;
      }
      now = tick;
      const sample = meter.report();
      if (sample) {
        reports++;
        assert.ok(sample.busy <= 50);
        assert.ok(sample.perMinute >= 33 && sample.perMinute <= 35);
        assert.equal(sample.meanMs, ms);
      }
      if (!finish && meter.ready()) {
        finish = meter.start();
        endsAt = now + ms;
      }
    }
    assert.equal(reports, 10);
  });
}

test("a fresh inference after a template miss includes the pixel read in its duration", () => {
  let at = 0;
  const meter = createFinderDuty(50, () => at);
  at = 25;
  const finish = meter.start(0);
  at = 250;
  finish();
  at = 499;
  assert.equal(meter.ready(), false);
  at++;
  assert.equal(meter.ready(), true);
  at = 60000;
  assert.equal(meter.report().meanMs, 250);
});

test("a 500 ms two-thread look uses a full second of a 50 percent budget", () => {
  let now = 0;
  const meter = createFinderDuty(50, () => now);
  const finish = meter.start(0, 2);
  now = 500;
  finish();
  now = 1999;
  assert.equal(meter.ready(), false);
  now++;
  assert.ok(meter.ready());
  const single = meter.start(now, 1);
  now += 500;
  single();
  now += 499;
  assert.equal(meter.ready(), false);
  now++;
  assert.ok(meter.ready());
});

test("the extra battery limit ends when the visit starts and resumes after stop", () => {
  let now = 0;
  const meter = createFinderDuty(50, () => now);
  for (const active of [false, true, false]) {
    const start = now;
    meter.update({ charging: false, level: 0.2 }, active);
    const finish = meter.start(start, 2);
    now += 500;
    finish();
    now = start + (active ? 2000 : 3000) - 1;
    assert.equal(meter.ready(), false);
    now++;
    assert.ok(meter.ready());
  }
});

test("the minute line names the threads, the battery and the camera's rate", () => {
  const usage = { busy: 12, target: 50, perMinute: 30, meanMs: 61 };
  assert.equal(
    dutyLine(usage, { threads: 2, battery: { level: 0.452, charging: false }, frameRate: 30 }),
    "watch finder duty: 12% busy, target 50%, 30 looks/min, 61 ms/look, 2 threads, battery 45% not charging, camera 30 fps",
  );
  assert.equal(
    dutyLine(usage, { threads: undefined, battery: { level: 1, charging: true }, frameRate: 60 }),
    "watch finder duty: 12% busy, target 50%, 30 looks/min, 61 ms/look, 1 thread, battery 100% charging, camera 60 fps",
  );
  assert.equal(
    dutyLine(usage, { threads: 1, battery: null, frameRate: 0 }),
    "watch finder duty: 12% busy, target 50%, 30 looks/min, 61 ms/look, 1 thread, battery unknown, camera ? fps",
  );
});
