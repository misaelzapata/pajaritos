// Preparation and inference for the optional world species model.
import { loadScript } from "../core/timing.js";
import { loadTf, prepareTf } from "../core/tf-backend.js";

export async function prepareWorldModel(getSquare) {
  // A first visit can start before the service worker controls the page. Ask it to retain the full stack once ready.
  navigator.serviceWorker?.ready
    .then(({ active }) => active?.postMessage({ type: "cache-world-species" }))
    .catch(() => {});
  await loadTf();
  await prepareTf();
  // The loader eagerly starts a sibling script. Its directory must also change on phones with old bindings.
  if (!window.tflite) await loadScript("lib/tflite-v2/tf-tflite-single.min.js");
  tflite.setWasmPath("lib/tflite-v2/");
  const [model, labels] = await Promise.all([
    tflite.loadTFLiteModel("models/aves.tflite", { numThreads: 1 }),
    fetch("models/aves.json").then((response) => response.json()),
  ]);
  return {
    kind: "tflite",
    name: "World bird list",
    modelName: "aiy_birds_v1",
    size: 224,
    labels,
    release() {},
    probs() {
      const outputTensor = tf.tidy(() => model.predict(tf.browser.fromPixels(getSquare()).expandDims(0)));
      const quantizedProbabilities = outputTensor.dataSync();
      outputTensor.dispose();
      return Float32Array.from(quantizedProbabilities, (value) => value / 256);
    },
  };
}
