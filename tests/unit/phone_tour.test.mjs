// Exercise the actual guide handlers with a deferred module and a new dialog or input in between.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import vm from "node:vm";

const code = readFileSync(new URL("../../app/js/screens/tour-entry.js", import.meta.url), "utf8")
  .replace(/^import .*$/gm, "")
  .replace(/^export /gm, "");

function fixture() {
  const document = new EventTarget();
  const window = new EventTarget();
  const attributes = new Map();
  const help = {
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
  };
  const runs = [];
  const failures = [];
  const pending = [];
  const dialogStack = [];
  const module = {
    openTour() {
      runs.push("tour");
    },
  };
  const context = vm.createContext({
    document,
    window,
    dialogStack,
    AbortController,
    $: (name) => {
      assert.equal(name, "help");
      return help;
    },
    loadFeature: () => new Promise((resolve, reject) => pending.push({ resolve: () => resolve(module), reject })),
    reportScreenFailure: (name, error) => failures.push([name, error.message]),
    closeDialog: (id) => {
      if (dialogStack.at(-1)?.element.id === id) dialogStack.pop();
    },
  });
  vm.runInContext(code, context);
  context.initTourEntry();
  const busy = () => attributes.get("aria-busy") === "true";
  const clean = () => {
    assert.equal(busy(), false);
    for (const event of ["pointerdown", "click", "keydown", "visibilitychange"]) {
      assert.equal(getEventListeners(document, event).length, 0, event);
    }
    assert.deepEqual(getEventListeners(window, "pagehide"), []);
  };
  const fire = (name, key) => {
    const target = name === "pagehide" ? window : document;
    target.dispatchEvent(Object.assign(new Event(name), { key }));
  };
  return { document, dialogStack, pending, runs, failures, open: help.onclick, busy, clean, fire, module };
}

for (const [event, key] of [["pointerdown"], ["click"], ["keydown", "Escape"], ["visibilitychange"], ["pagehide"]]) {
  test("a late guide yields to " + event, async () => {
    const f = fixture();
    const opening = f.open();
    assert.ok(f.busy());
    f.fire(event, key);
    f.clean();
    f.pending[0].resolve();
    await opening;
    assert.deepEqual(f.runs, []);
    assert.deepEqual(f.failures, []);
    f.clean();
  });
}

test("a native picker opened by code keeps control, even without a second tap", async () => {
  const f = fixture();
  const opening = f.open();
  const picker = { element: { id: "date-picker", localName: "dialog", open: true, inert: false } };
  f.dialogStack.push(picker);
  f.pending[0].resolve();
  await opening;
  await f.open();
  assert.equal(f.pending.length, 1);
  assert.deepEqual(f.runs, []);
  assert.deepEqual(f.dialogStack, [picker]);
  assert.equal(picker.element.inert, false);
  f.clean();
});

test("a second request owns the busy state and can open the guide just once", async () => {
  const f = fixture();
  const old = f.open();
  const latest = f.open();
  f.pending[0].reject(new Error("obsolete"));
  await old;
  assert.ok(f.busy());
  assert.deepEqual(f.failures, []);
  f.fire("keydown", "Shift");
  f.pending[1].resolve();
  await latest;
  assert.deepEqual(f.runs, ["tour"]);
  f.clean();
});

test("visible errors remain actionable, a retry works, and a hidden page cannot open help", async () => {
  const f = fixture();
  f.document.hidden = true;
  await f.open();
  assert.equal(f.pending.length, 0);
  f.document.hidden = false;
  const first = f.open();
  f.pending[0].reject(new Error("offline"));
  await first;
  assert.deepEqual(f.failures, [["tour", "offline"]]);
  f.clean();
  const retry = f.open();
  f.pending[1].resolve();
  await retry;
  assert.deepEqual(f.runs, ["tour"]);
  f.clean();
});

test("a render failure does not leave the background inert behind a broken tour", async () => {
  const f = fixture();
  f.module.openTour = () => {
    f.dialogStack.push({ element: { id: "tour" } });
    throw new Error("step unavailable");
  };
  const first = f.open();
  f.pending[0].resolve();
  await first;
  assert.deepEqual(f.dialogStack, []);
  assert.deepEqual(f.failures, [["tour", "step unavailable"]]);
  f.clean();
});
