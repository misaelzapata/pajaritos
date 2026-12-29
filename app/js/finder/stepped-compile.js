// The basic finder's GPU programs, compiled without holding the page.
//
// tf.js compiles a WebGL program the first time an operation runs and waits for that compile on the spot. The basic
// finder's first runs (the one inside cocoSsd.load and the warm-up look) meet about 265 new programs in one task, so
// the page answers nothing, not even «Cancelar», until the phone's GPU has compiled all of them: on an iPhone that has
// not compiled them before, that is many seconds. tf.js's compile-only mode hands each program to the GPU and goes on
// without waiting. Here the first runs go through that mode while the programs are waited for one at a time, each
// wait no longer than its own compile, with the page free between short slices. The runs that follow find every
// program ready.

// The longest stretch of waits between two turns of the page.
export const SLICE_MS = 30;
// How long to rest when the runs have queued no new program yet.
const IDLE_MS = 16;
const COMPILE_ONLY = "ENGINE_COMPILE_ONLY";

// The WebGL backend when it can compile this way, else null.
export function steppedBackend(tf) {
  try {
    if (tf.getBackend() !== "webgl") return null;
    const backend = tf.backend();
    // An unknown flag throws: a tf.js without compile-only runs the usual way.
    tf.env().get(COMPILE_ONLY);
    const isUsable =
      backend.binaryCache &&
      typeof backend.checkCompletion_ === "function" &&
      typeof backend.getUniformLocations === "function";
    return isUsable ? backend : null;
  } catch (error) {
    return null;
  }
}

// tf.js reads the uniform locations of every program it holds; given only these programs, it reads theirs alone.
function readLocations(backend, binaries) {
  backend.getUniformLocations.call({ gpgpu: backend.gpgpu, binaryCache: binaries });
}

// The share of programs ready, never going back, and whole only once the runs have ended. expectedCount is how many
// programs the runs usually queue: they queue them in batches, so the count so far alone would reach the end early.
export function createProgress(onProgress, expectedCount) {
  let shown = 0;
  return (readyCount, queuedCount, isFinished) => {
    const fraction = isFinished ? 1 : Math.min(0.99, readyCount / Math.max(queuedCount, expectedCount, 1));
    if (fraction <= shown) return;
    shown = fraction;
    onProgress(fraction);
  };
}

// runs(): the first runs of a model; this returns their result. onProgress(fraction) as programs become ready. A
// program that fails to compile is dropped from tf.js's cache, so a later run compiles it again; the failure is thrown
// once the runs end.
export async function compileInSteps(
  tf,
  runs,
  { onProgress = () => {}, expectedCount = 0, yieldToPage, sleep, now = () => performance.now() },
) {
  const backend = steppedBackend(tf);
  if (!backend) return runs();
  const seen = new Set(Object.keys(backend.binaryCache)),
    showProgress = createProgress(onProgress, expectedCount);
  const failedKeys = new Set();
  let settled = false,
    failure = null,
    readyCount = 0;
  tf.env().set(COMPILE_ONLY, true);
  const queued = runs().finally(() => {
    settled = true;
    tf.env().set(COMPILE_ONLY, false);
  });
  queued.catch(() => {});
  for (;;) {
    const waiting = Object.keys(backend.binaryCache).filter((key) => !seen.has(key));
    if (!waiting.length) {
      if (settled) break;
      await sleep(IDLE_MS);
      continue;
    }
    const sliceStartedAt = now(),
      queuedCount = readyCount + waiting.length,
      slice = [];
    for (const key of waiting) {
      seen.add(key);
      readyCount++;
      const binary = backend.binaryCache[key];
      try {
        backend.checkCompletion_(binary);
        slice.push(binary);
      } catch (error) {
        failure ??= error;
        failedKeys.add(key);
        delete backend.binaryCache[key];
      }
      if (now() - sliceStartedAt >= SLICE_MS) break;
    }
    readLocations(backend, slice);
    showProgress(readyCount, queuedCount, false);
    await yieldToPage();
  }
  const result = await queued;
  // A later run of the same batch may have queued a failed program again; it must not stay without its locations.
  for (const key of failedKeys) delete backend.binaryCache[key];
  if (failure) throw failure;
  showProgress(readyCount, readyCount, true);
  return result;
}
