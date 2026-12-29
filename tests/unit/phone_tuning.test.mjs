// The computer's tuning tool: which phone it tunes, the ranges it holds numbers to, and that it keeps every other order.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "./app_modules.mjs";

const TOOL = fileURLToPath(new URL("../../tools/multivista/phone_tuning.mjs", import.meta.url));
// The tool reads the app's own ranges (app/js/state/tuning-numbers.js), which an older Node loads only with the hook.
const APP_MODULES = new URL("./app_modules.mjs", import.meta.url).href;
const { chosenPhones, parseArguments, tuningSummary, withTuning } = await import(TOOL);
const PHONES = ["iPhone · 4ce6", "Android · 1d65"];

test("numbers are named as the phone's log names them, and each must sit inside its range", () => {
  const request = parseArguments([
    "--data",
    "/d",
    "--phone",
    "Android",
    "record=40",
    "near-miss-every=1.5",
    "tuned-bar=default",
  ]);
  assert.deepEqual(request.changes, { recordPercent: 40, nearMissEverySeconds: 1.5, tunedBarPercent: null });
  assert.throws(() => parseArguments(["--data", "/d", "--phone", "A", "record=5"]), /record goes from 15 to 90 %/);
  assert.throws(() => parseArguments(["--data", "/d", "--phone", "A", "record="]), /record goes from/);
  assert.throws(() => parseArguments(["--data", "/d", "--phone", "A", "speed=3"]), /unknown argument speed=3/);
  assert.throws(() => parseArguments(["--phone", "A", "record=40"]), /--data/);
  assert.throws(() => parseArguments(["--data", "/d", "record=40"]), /--phone or --all/);
  assert.equal(parseArguments([], { MULTIVISTA_DATA: "/env" }).data, "/env");
});

test("the live picture's height and frame rate are tuned in pixels and frames a second, on their steps", () => {
  const request = parseArguments(["--data", "/d", "--phone", "1ab7", "live-height=480", "live-frame-rate=8"]);
  assert.deepEqual(request.changes, { liveHeightPx: 480, liveFrameRate: 8 });
  assert.throws(() => parseArguments(["--data", "/d", "--phone", "A", "live-height=240"]), /from 360 to 1080 px/);
  assert.throws(() => parseArguments(["--data", "/d", "--phone", "A", "live-height=481"]), /steps of 2 px/);
  assert.throws(() => parseArguments(["--data", "/d", "--phone", "A", "live-frame-rate=7.5"]), /steps of 1 fps/);
  assert.throws(() => parseArguments(["--data", "/d", "--phone", "A", "live-frame-rate=60"]), /from 5 to 30 fps/);
  const tuned = withTuning({}, ["Android · 1ab7"], request);
  assert.deepEqual(tuningSummary(tuned, ["Android · 1ab7"]), [
    "Android · 1ab7: live height 480 px, live frame rate 8 fps",
  ]);
});

test("a part of a name tunes the one phone it names; --all tunes every phone", () => {
  assert.deepEqual(chosenPhones({ phone: "android" }, PHONES), ["Android · 1d65"]);
  assert.deepEqual(chosenPhones({ phone: "iPhone · 4ce6" }, PHONES), ["iPhone · 4ce6"]);
  assert.deepEqual(chosenPhones({ all: true }, PHONES), PHONES);
  assert.throws(() => chosenPhones({ phone: "·" }, PHONES), /names 2 phones/);
  assert.throws(() => chosenPhones({ phone: "Pixel" }, PHONES), /names 0 phones/);
});

test("a tuning adds to the phone's numbers and keeps every other order; a reset removes it", () => {
  const commands = { "iPhone · 4ce6": { olvidar: 1797370807131 }, "Android · 1d65": { tuning: { recordPercent: 40 } } };
  const tuned = withTuning(commands, ["Android · 1d65", "iPhone · 4ce6"], { changes: { tunedBarPercent: 30 } });
  assert.deepEqual(tuned, {
    "iPhone · 4ce6": { olvidar: 1797370807131, tuning: { tunedBarPercent: 30 } },
    "Android · 1d65": { tuning: { recordPercent: 40, tunedBarPercent: 30 } },
  });
  assert.deepEqual(commands["Android · 1d65"].tuning, { recordPercent: 40 }, "the file read is left as it was");
  const oneBack = withTuning(tuned, ["Android · 1d65"], { changes: { recordPercent: null } });
  assert.deepEqual(oneBack["Android · 1d65"], { tuning: { tunedBarPercent: 30 } });
  const reset = withTuning(tuned, PHONES, { reset: true, changes: {} });
  assert.deepEqual(reset, { "iPhone · 4ce6": { olvidar: 1797370807131 }, "Android · 1d65": {} });
  assert.deepEqual(tuningSummary(tuned, ["Android · 1d65"]), ["Android · 1d65: record 40 %, tuned bar 30 %"]);
  assert.deepEqual(tuningSummary(reset, ["iPhone · 4ce6"]), ["iPhone · 4ce6: the app's own numbers"]);
});

test("the tool writes the engine's orders file and prints what each phone gets", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "phone-tuning-"));
  try {
    writeFileSync(path.join(folder, "camaras.json"), JSON.stringify({ [PHONES[0]]: {}, [PHONES[1]]: {} }));
    writeFileSync(path.join(folder, "ordenes.json"), JSON.stringify({ [PHONES[0]]: { actualizar: 1 } }));
    const run = (...args) =>
      execFileSync(process.execPath, ["--import", APP_MODULES, TOOL, "--data", folder, ...args], {
        encoding: "utf8",
        stdio: "pipe",
      });
    assert.match(run("--phone", "Android", "record=40", "near-miss=12"), /Android · 1d65: record 40 %, near miss 12 %/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(folder, "ordenes.json"), "utf8")), {
      [PHONES[0]]: { actualizar: 1 },
      [PHONES[1]]: { tuning: { recordPercent: 40, nearMissFloorPercent: 12 } },
    });
    assert.match(run(), /iPhone · 4ce6: the app's own numbers\nAndroid · 1d65: record 40 %, near miss 12 %/);
    run("--all", "--reset");
    assert.deepEqual(JSON.parse(readFileSync(path.join(folder, "ordenes.json"), "utf8")), {
      [PHONES[0]]: { actualizar: 1 },
      [PHONES[1]]: {},
    });
    assert.throws(
      () => run("--phone", "Android", "record=99"),
      (error) => error.status === 2,
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
