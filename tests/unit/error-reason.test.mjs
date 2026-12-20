import { test } from "node:test";
import assert from "node:assert/strict";
import { errorReason, stackSummary } from "../../app/js/core/error-reason.js";

test("an error is described by its kind and the first line of its message", () => {
  const error = new TypeError("Importing binding name 'x' is not found.\nsecond line");
  assert.equal(errorReason(error), "TypeError: Importing binding name 'x' is not found.");
});

test("values that are not errors are still described", () => {
  assert.equal(errorReason("offline"), "Error: offline");
  assert.equal(errorReason(undefined), "unknown error");
  assert.equal(errorReason(null), "unknown error");
});

test("long messages are cut to one short line", () => {
  assert.equal(errorReason(new Error("x".repeat(500))).length, "Error: ".length + 160);
});

test("the stack summary keeps the first frames on one line", () => {
  const error = { stack: "TypeError: failed\n  at a (x.js:1)\n  at b (y.js:2)\n  at c (z.js:3)\n  at d (w.js:4)" };
  assert.equal(stackSummary(error, 3), "TypeError: failed | at a (x.js:1) | at b (y.js:2)");
  assert.equal(stackSummary(new Error("no stack") && {}), "");
});

test("details never carry the computer link, a session key or the home address", () => {
  const key = "A".repeat(43);
  const url = "https://private.test/app/settings.js?session=" + key + "#c=" + key;
  const error = new Error("Loading " + url);
  error.stack = "at open (" + url + ")\nBearer " + key + "\nscan#i=" + key;
  for (const summary of [errorReason(error), stackSummary(error)]) {
    assert.ok(summary.includes("settings.js"));
    for (const value of ["private.test", key, "Bearer", "session=", "#i="]) assert.ok(!summary.includes(value));
  }
});

test("a rejection that cannot be converted to text cannot break its own error handler", () => {
  const invalid = Object.create(null);
  assert.equal(errorReason(invalid), "unknown error");
  const bad = {
    get message() {
      throw new Error();
    },
    get stack() {
      throw new Error();
    },
  };
  assert.equal(errorReason(bad), "unknown error");
  assert.equal(stackSummary(bad), "");
});

test("token punctuation is stripped even when the first or last byte is a dash", () => {
  for (const key of ["-" + "B".repeat(42), "C".repeat(63) + "-", "D".repeat(43)])
    assert.equal(errorReason(new Error("key=" + key + " expired")), "Error: key=[redacted] expired");
});
