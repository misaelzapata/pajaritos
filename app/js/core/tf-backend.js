// TensorFlow backend selection and initialization.
import { log } from "./log.js";
import { loadScript } from "./timing.js";
import { finder, recoverStalledFinder } from "../finder/finder.js";

export async function loadTf() {
  if (window.tf) return;
  // Declare the same binding as the finder worker before either page-side loader imports TensorFlow.
  // The bundle otherwise falls back to Function, which the site's script policy disallows.
  if (!("regeneratorRuntime" in globalThis)) globalThis.regeneratorRuntime = undefined;
  await loadScript("lib/tf.min.js");
}

export function releasePendingReads(gpuContext) {
  try {
    const pendingReads = gpuContext.itemsToPoll || [];
    gpuContext.itemsToPoll = [];
    pendingReads.forEach((pendingRead) => {
      try {
        pendingRead.resolveFn();
      } catch (error) {}
    });
  } catch (error) {}
}
export function isWebglLost() {
  try {
    return !!window.tf && tf.getBackend() === "webgl" && tf.backend().gpgpu.gl.isContextLost();
  } catch (error) {
    return false;
  }
}
// Tracks WebGL loss on the page or in the built-in finder worker; see createBuiltInFinderInWorker.
let tfBackendLost = false;
// Recreates a lost WebGL backend and falls back to CPU if recovery fails.
export async function prepareTf() {
  try {
    tf.env().set("WEBGL_DELETE_TEXTURE_THRESHOLD", 128 * 2 ** 20);
  } catch (error) {}
  if (isWebglLost()) tfBackendLost = true;
  if (tfBackendLost) {
    tfBackendLost = false;
    try {
      const backendFactory = tf.findBackendFactory("webgl");
      try {
        tf.removeBackend("webgl");
      } catch (error) {}
      tf.registerBackend("webgl", backendFactory, 2);
      await tf.setBackend("webgl");
    } catch (error) {
      log("finder: no GPU (" + ((error && error.message) || error) + "), continuing on the CPU");
      try {
        await tf.setBackend("cpu");
      } catch (fallbackError) {}
    }
  }
  try {
    await tf.ready();
  } catch (error) {}
  try {
    const gpuContext = tf.getBackend() === "webgl" && tf.backend().gpgpu,
      gpuCanvas = gpuContext && gpuContext.gl.canvas;
    if (gpuCanvas && !gpuCanvas.pajaritos) {
      gpuCanvas.pajaritos = true;
      gpuCanvas.addEventListener("webglcontextlost", () => {
        tfBackendLost = true;
        releasePendingReads(gpuContext);
        if (finder && !finder.inputSize && !finder.inWorker) recoverStalledFinder(finder, "gpu-lost");
      });
    }
  } catch (error) {}
}
// Marks the backend for recovery on the next prepareTf call.
export function noteTfBackendLost() {
  return (tfBackendLost = true);
}
