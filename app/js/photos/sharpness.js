// Tenengrad on the inside of a bird box at a fixed sampling scale.
const INNER_SHARE = 0.7,
  MIN_SOURCE_SIDE = 48,
  SAMPLE_SIDE = 128,
  HALF_SCORE_ENERGY = 1024;

let sampleContext, luma, blurred;

// The source has already been resampled to the measurement scale. Luma conversion is linear in the RGB samples.
function tenengrad(rgba, width, height) {
  const pixelCount = width * height;
  if (!luma || luma.length < pixelCount) {
    luma = new Uint8Array(pixelCount);
    blurred = new Uint16Array(pixelCount);
  }
  for (let pixel = 0, channel = 0; pixel < pixelCount; pixel++, channel += 4)
    luma[pixel] = (54 * rgba[channel] + 183 * rgba[channel + 1] + 19 * rgba[channel + 2] + 128) >> 8;

  // The 3×3 binomial blur suppresses single-pixel noise. Its factor of 16 is removed after Sobel.
  for (let row = 1; row < height - 1; row++)
    for (let at = row * width + 1, end = at + width - 2; at < end; at++) {
      const above = at - width,
        below = at + width;
      blurred[at] =
        luma[above - 1] +
        2 * luma[above] +
        luma[above + 1] +
        2 * (luma[at - 1] + 2 * luma[at] + luma[at + 1]) +
        luma[below - 1] +
        2 * luma[below] +
        luma[below + 1];
    }

  let energy = 0;
  for (let row = 2; row < height - 2; row++)
    for (let at = row * width + 2, end = at + width - 4; at < end; at++) {
      const above = at - width,
        below = at + width,
        topLeft = blurred[above - 1],
        topRight = blurred[above + 1],
        bottomLeft = blurred[below - 1],
        bottomRight = blurred[below + 1];
      const horizontal = topRight - topLeft + 2 * (blurred[at + 1] - blurred[at - 1]) + bottomRight - bottomLeft,
        vertical = bottomLeft - topLeft + 2 * (blurred[below] - blurred[above]) + bottomRight - topRight;
      energy += horizontal * horizontal + vertical * vertical;
    }
  energy /= (width - 4) * (height - 4) * 16 ** 2;
  return energy / (energy + HALF_SCORE_ENERGY);
}

export function birdSharpness(source, box) {
  if (!box) return null;
  const inset = (1 - INNER_SHARE) / 2,
    x = Math.max(0, box.x + box.w * inset),
    y = Math.max(0, box.y + box.h * inset);
  const width = Math.min(source.videoWidth || source.width, box.x + box.w * (1 - inset)) - x,
    height = Math.min(source.videoHeight || source.height, box.y + box.h * (1 - inset)) - y,
    shortSide = Math.min(width, height);
  if (!(shortSide >= MIN_SOURCE_SIDE)) return null;

  const scale = SAMPLE_SIDE / shortSide,
    sampleWidth = Math.round(width * scale),
    sampleHeight = Math.round(height * scale);
  try {
    sampleContext ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!sampleContext) return null;
    const sample = sampleContext.canvas;
    if (sample.width !== sampleWidth) sample.width = sampleWidth;
    if (sample.height !== sampleHeight) sample.height = sampleHeight;
    // Copying replaces pixels left by the previous sample, even in a transparent source.
    sampleContext.globalCompositeOperation = "copy";
    sampleContext.drawImage(source, x, y, width, height, 0, 0, sampleWidth, sampleHeight);
    return tenengrad(sampleContext.getImageData(0, 0, sampleWidth, sampleHeight).data, sampleWidth, sampleHeight);
  } catch {
    // An unavailable canvas still leaves the finder score for ranking.
    return null;
  }
}
