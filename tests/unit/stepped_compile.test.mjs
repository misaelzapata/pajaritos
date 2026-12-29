// The basic finder's GPU programs are compiled in short slices, so the page answers taps while they compile.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SLICE_MS, compileInSteps, createProgress, steppedBackend } from "../../app/js/finder/stepped-compile.js";

// A tf.js stand-in: a WebGL backend whose program checks cost compileMs of a shared clock (the wait for the GPU).
function fakeTf({ compileMs = 10, failing = new Set(), flagKnown = true, backendName = "webgl" } = {}) {
  let clock = 0;
  const flags = { ENGINE_COMPILE_ONLY: false },
    checked = [],
    located = [];
  const gpgpu = {};
  const backend = {
    binaryCache: {},
    gpgpu,
    checkCompletion_(binary) {
      clock += compileMs;
      checked.push(binary.key);
      if (failing.has(binary.key)) throw new Error("Failed to link vertex and fragment shaders.");
    },
    getUniformLocations() {
      assert.equal(this.gpgpu, gpgpu);
      for (const binary of Object.values(this.binaryCache)) located.push(binary.key);
    },
  };
  const tf = {
    getBackend: () => backendName,
    backend: () => backend,
    env: () => ({
      get(name) {
        if (!flagKnown || !(name in flags)) throw new Error("Cannot evaluate flag " + name);
        return flags[name];
      },
      set(name, value) {
        flags[name] = value;
      },
    }),
  };
  const queue = (count, prefix = "p") => {
    const keys = [];
    for (let index = 0; index < count; index++) {
      const key = prefix + index;
      backend.binaryCache[key] = { key, compileOnly: flags.ENGINE_COMPILE_ONLY };
      keys.push(key);
    }
    return keys;
  };
  return { tf, backend, flags, checked, located, queue, now: () => clock };
}

// The page's turns, each a task of its own like the page's: each records how long the page was held since the
// previous one.
function pageTurns(now) {
  const held = [];
  let lastTurnAt = now();
  const nextTask = () => new Promise((resolve) => setImmediate(resolve));
  return {
    held,
    yieldToPage: async () => {
      held.push(now() - lastTurnAt);
      await nextTask();
      lastTurnAt = now();
    },
    sleep: async () => {
      await nextTask();
      lastTurnAt = now();
    },
  };
}

test("programs queued in compile-only mode are each awaited once, with the page free every slice", async () => {
  const gpu = fakeTf({ compileMs: 10 });
  gpu.queue(3, "earlier");
  const turns = pageTurns(gpu.now);
  const result = await compileInSteps(
    gpu.tf,
    async () => {
      assert.equal(gpu.flags.ENGINE_COMPILE_ONLY, true);
      gpu.queue(100);
      // tf.js waits for the GPU's fence before the run's results can be read.
      await new Promise((resolve) => setImmediate(resolve));
      return "model";
    },
    { now: gpu.now, yieldToPage: turns.yieldToPage, sleep: turns.sleep },
  );
  assert.equal(result, "model");
  assert.equal(gpu.flags.ENGINE_COMPILE_ONLY, false);
  assert.equal(new Set(gpu.checked).size, 100, "each new program once");
  assert.equal(gpu.checked.length, 100, "none of the earlier ones");
  assert.ok(gpu.checked.every((key) => !key.startsWith("earlier")));
  assert.deepEqual(gpu.located.toSorted(), gpu.checked.toSorted(), "locations read for the new programs only");
  assert.ok(turns.held.length >= 100 / 3, "the page gets a turn after every slice");
  assert.ok(Math.max(...turns.held) <= SLICE_MS + 10, `longest hold ${Math.max(...turns.held)} ms`);
});

test("programs queued after an await are handled too, and the progress only grows and ends whole", async () => {
  const gpu = fakeTf({ compileMs: 4 });
  const turns = pageTurns(gpu.now);
  const shown = [];
  await compileInSteps(
    gpu.tf,
    async () => {
      gpu.queue(20, "first");
      await new Promise((resolve) => setImmediate(resolve));
      gpu.queue(200, "second");
      await new Promise((resolve) => setImmediate(resolve));
      gpu.queue(5, "third");
    },
    {
      onProgress: (fraction) => shown.push(fraction),
      expectedCount: 225,
      now: gpu.now,
      yieldToPage: turns.yieldToPage,
      sleep: turns.sleep,
    },
  );
  assert.equal(gpu.checked.length, 225);
  assert.ok(shown.length > 3);
  assert.ok(
    shown.every((fraction, index) => index === 0 || fraction > shown[index - 1]),
    "never goes back",
  );
  assert.ok(shown.slice(0, -1).every((fraction) => fraction <= 0.99));
  assert.equal(shown.at(-1), 1);
});

test("a program that fails to compile is dropped, and its failure comes once the runs have ended", async () => {
  const gpu = fakeTf({ failing: new Set(["p7"]) });
  const turns = pageTurns(gpu.now);
  let runsEnded = false;
  await assert.rejects(
    compileInSteps(
      gpu.tf,
      async () => {
        gpu.queue(12);
        await new Promise((resolve) => setImmediate(resolve));
        // The warm-up look meets the failed program again.
        gpu.queue(8);
        runsEnded = true;
      },
      { now: gpu.now, yieldToPage: turns.yieldToPage, sleep: turns.sleep },
    ),
    /Failed to link/,
  );
  assert.ok(runsEnded);
  assert.equal(gpu.flags.ENGINE_COMPILE_ONLY, false);
  assert.equal("p7" in gpu.backend.binaryCache, false, "the next run compiles it again");
  assert.equal(gpu.checked.length, 12);
  assert.ok(!gpu.located.includes("p7"));
});

test("runs that fail still leave every queued program ready before the failure is passed on", async () => {
  const gpu = fakeTf();
  const turns = pageTurns(gpu.now);
  await assert.rejects(
    compileInSteps(
      gpu.tf,
      async () => {
        gpu.queue(9);
        await new Promise((resolve) => setImmediate(resolve));
        throw new Error("model file unreadable");
      },
      { now: gpu.now, yieldToPage: turns.yieldToPage, sleep: turns.sleep },
    ),
    /model file unreadable/,
  );
  assert.equal(gpu.flags.ENGINE_COMPILE_ONLY, false);
  assert.equal(gpu.located.length, 9);
});

for (const [name, options] of [
  ["a backend other than WebGL", { backendName: "cpu" }],
  ["a tf.js without compile-only mode", { flagKnown: false }],
]) {
  test(name + " runs the usual way", async () => {
    const gpu = fakeTf(options);
    const turns = pageTurns(gpu.now);
    assert.equal(steppedBackend(gpu.tf), null);
    const result = await compileInSteps(
      gpu.tf,
      async () => {
        assert.equal(gpu.flags.ENGINE_COMPILE_ONLY, false);
        gpu.queue(4);
        return "usual";
      },
      { now: gpu.now, yieldToPage: turns.yieldToPage, sleep: turns.sleep },
    );
    assert.equal(result, "usual");
    assert.deepEqual(gpu.checked, []);
    assert.deepEqual(turns.held, []);
  });
}

test("the progress counts against the usual number of programs until more are queued", () => {
  const shown = [];
  const show = createProgress((fraction) => shown.push(fraction), 200);
  show(10, 10, false);
  show(10, 10, false);
  show(100, 250, false);
  show(250, 250, false);
  show(50, 60, false);
  show(250, 250, true);
  assert.deepEqual(shown, [0.05, 0.4, 0.99, 1]);
});
