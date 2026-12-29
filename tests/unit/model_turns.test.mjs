// Models are prepared one at a time, first come first served, and a preparation that gives up leaves the line.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inModelTurn, takeModelTurn } from "../../app/js/core/model-turns.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("one preparation at a time, in the order they asked", async () => {
  const order = [];
  const ask = (name) =>
    takeModelTurn().then((release) => {
      order.push(name);
      return release;
    });
  const finder = ask("basic finder"),
    species = ask("species"),
    verifier = ask("verifier");
  await settle();
  assert.deepEqual(order, ["basic finder"]);
  (await finder)();
  await settle();
  assert.deepEqual(order, ["basic finder", "species"]);
  (await species)();
  await settle();
  assert.deepEqual(order, ["basic finder", "species", "verifier"]);
  (await verifier)();
});

test("a second release gives back nothing more", async () => {
  const first = await takeModelTurn();
  const second = takeModelTurn(),
    third = takeModelTurn();
  let thirdStarted = false;
  third.then(() => (thirdStarted = true));
  first();
  const releaseSecond = await second;
  first();
  await settle();
  assert.equal(thirdStarted, false, "the stale release did not end the second turn");
  releaseSecond();
  (await third)();
});

test("an abort while waiting leaves the line, and the next one goes on", async () => {
  const holding = await takeModelTurn();
  const leaving = new AbortController();
  const left = takeModelTurn(leaving.signal);
  const next = takeModelTurn();
  leaving.abort();
  await assert.rejects(left, { name: "AbortError" });
  holding();
  (await next)();
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(takeModelTurn(aborted.signal), { name: "AbortError" });
  (await takeModelTurn())();
});

test("a preparation that fails gives its turn back", async () => {
  await assert.rejects(
    inModelTurn(async () => {
      throw new Error("no WebGL in the worker");
    }),
    /no WebGL/,
  );
  assert.equal(await inModelTurn(async () => "ready"), "ready");
});
