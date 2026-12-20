// Motion pixels are read in this worker so GPU readback cannot block camera frames on the page.
// The page transfers an ImageBitmap; only the reduced 64x48 image is read into CPU memory.
// Request: {n, bmp: transferred ImageBitmap, w, h, delayMs: optional test delay after readback}.
// Reply: {n, px: transferred RGBA ArrayBuffer of w*h pixels, ms: elapsed time} or {n, error}.
let cv = null,
  g = null;
self.onmessage = (e) => {
  const { n, bmp, w, h, delayMs } = e.data,
    t0 = performance.now();
  try {
    if (!cv || cv.width !== w || cv.height !== h) {
      // Omitting willReadFrequently allows GPU downscaling before the reduced image is read back.
      cv = new OffscreenCanvas(w, h);
      g = cv.getContext("2d");
    }
    // Medium smoothing averages each cell like page-side video scaling; default sampling adds motion noise.
    // measureMotion in js/motion/motion.js uses a 22-level threshold.
    g.imageSmoothingQuality = "medium";
    g.drawImage(bmp, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    // ?diag&readDelayMs=N simulates slow readback.
    if (delayMs) {
      const t = performance.now();
      while (performance.now() - t < delayMs);
    }
    self.postMessage({ n, px: px.buffer, ms: performance.now() - t0 }, [px.buffer]);
  } catch (err) {
    self.postMessage({ n, error: String((err && err.message) || err) });
  } finally {
    try {
      bmp.close();
    } catch (err) {}
  }
};
