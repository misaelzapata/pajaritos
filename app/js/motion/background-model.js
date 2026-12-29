// A per-cell Gaussian mixture background model for the 64x48 motion grid: Zivkovic's adaptive mixture, the method
// behind OpenCV's BackgroundSubtractorMOG2 (BSD licence), written here for a few thousand cells instead of loading
// OpenCV's several-megabyte WASM build.
//   Z. Zivkovic, «Improved adaptive Gaussian mixture model for background subtraction», ICPR 2004.
//   Z. Zivkovic and F. van der Heijden, «Efficient adaptive density estimation per image pixel for the task of
//   background subtraction», Pattern Recognition Letters 27(7), 2006.
// Each cell keeps up to five colour modes with a weight and one variance each. A waving leaf or a swaying cable
// becomes two modes, or one wide one, and stops counting as a change; a new thing that stays still becomes background
// after about a tenth of the history. The parameters are OpenCV's defaults.
const DEFAULTS = {
  history: 500,
  modes: 5,
  // Squared Mahalanobis distance under which a cell matches a background mode (OpenCV varThreshold).
  backgroundThreshold: 16,
  // Share of the strongest modes that make the background (OpenCV backgroundRatio).
  backgroundRatio: 0.9,
  // Squared distance under which a sample updates an existing mode instead of starting one (varThresholdGen).
  generateThreshold: 9,
  initialVariance: 15,
  minVariance: 4,
  maxVariance: 75,
  // Complexity reduction prior: a mode that gets no support fades out and is dropped (fCT).
  complexity: 0.05,
  // A darker copy of a background colour, between this share of its brightness and all of it, is a shadow (fTau).
  shadows: false,
  shadowRatio: 0.5,
};

export const BACKGROUND = 0;
export const FOREGROUND = 1;
export const SHADOW = 2;
const CHANNELS = 3;

export function createBackgroundModel(cells, options = {}) {
  const settings = { ...DEFAULTS, ...options };
  const modeCount = settings.modes;
  const weights = new Float32Array(cells * modeCount);
  const means = new Float32Array(cells * modeCount * CHANNELS);
  const variances = new Float32Array(cells * modeCount);
  const modesUsed = new Uint8Array(cells);
  const mask = new Uint8Array(cells);
  const sample = new Float32Array(CHANNELS);
  let frames = 0;

  function reset() {
    weights.fill(0);
    means.fill(0);
    variances.fill(0);
    modesUsed.fill(0);
    mask.fill(BACKGROUND);
    frames = 0;
  }

  function squaredDistance(mode) {
    const offset = mode * CHANNELS;
    let distance = 0;
    for (let channel = 0; channel < CHANNELS; channel++) {
      const difference = means[offset + channel] - sample[channel];
      distance += difference * difference;
    }
    return distance;
  }

  function swapModes(first, second) {
    const weight = weights[first];
    weights[first] = weights[second];
    weights[second] = weight;
    const variance = variances[first];
    variances[first] = variances[second];
    variances[second] = variance;
    for (let channel = 0; channel < CHANNELS; channel++) {
      const mean = means[first * CHANNELS + channel];
      means[first * CHANNELS + channel] = means[second * CHANNELS + channel];
      means[second * CHANNELS + channel] = mean;
    }
  }

  // OpenCV's detectShadowGMM: the sample is a darker copy of one of the background modes.
  function isShadow(firstMode, used) {
    let totalWeight = 0;
    for (let mode = firstMode; mode < firstMode + used; mode++) {
      let numerator = 0,
        denominator = 0;
      for (let channel = 0; channel < CHANNELS; channel++) {
        numerator += sample[channel] * means[mode * CHANNELS + channel];
        denominator += means[mode * CHANNELS + channel] * means[mode * CHANNELS + channel];
      }
      if (denominator === 0) return false;
      if (numerator <= denominator && numerator >= settings.shadowRatio * denominator) {
        const ratio = numerator / denominator;
        let distance = 0;
        for (let channel = 0; channel < CHANNELS; channel++) {
          const difference = ratio * means[mode * CHANNELS + channel] - sample[channel];
          distance += difference * difference;
        }
        if (distance < settings.backgroundThreshold * variances[mode] * ratio * ratio) return true;
      }
      totalWeight += weights[mode];
      if (totalWeight > settings.backgroundRatio) return false;
    }
    return false;
  }

  // A frozen cell is classified against its modes without learning from this sample.
  function classifyOnly(cell) {
    const firstMode = cell * modeCount;
    let totalWeight = 0;
    for (let mode = firstMode; mode < firstMode + modesUsed[cell]; mode++) {
      if (totalWeight >= settings.backgroundRatio) break;
      if (squaredDistance(mode) < settings.backgroundThreshold * variances[mode]) return BACKGROUND;
      totalWeight += weights[mode];
    }
    return settings.shadows && isShadow(firstMode, modesUsed[cell]) ? SHADOW : FOREGROUND;
  }

  // One update of a cell, as in OpenCV's MOG2Invoker: decay every weight, update the first mode the sample fits,
  // drop modes that faded out, and start a mode from the sample when none fits.
  function learn(cell, rate) {
    const firstMode = cell * modeCount;
    const keep = 1 - rate;
    const prune = -rate * settings.complexity;
    let used = modesUsed[cell];
    let background = false,
      fits = false,
      totalWeight = 0;
    for (let index = 0; index < used; index++) {
      const mode = firstMode + index;
      let weight = keep * weights[mode] + prune;
      let position = mode;
      if (!fits) {
        const variance = variances[mode];
        const distance = squaredDistance(mode);
        if (totalWeight < settings.backgroundRatio && distance < settings.backgroundThreshold * variance)
          background = true;
        if (distance < settings.generateThreshold * variance) {
          fits = true;
          weight += rate;
          const gain = rate / weight;
          for (let channel = 0; channel < CHANNELS; channel++)
            means[mode * CHANNELS + channel] -= gain * (means[mode * CHANNELS + channel] - sample[channel]);
          variances[mode] = Math.min(
            settings.maxVariance,
            Math.max(settings.minVariance, variance + gain * (distance - variance)),
          );
          weights[mode] = weight;
          while (position > firstMode && weight >= weights[position - 1]) {
            swapModes(position, position - 1);
            position--;
          }
        }
      }
      weights[position] = weight;
      totalWeight += weight;
    }
    // Modes sorted by weight keep the faded ones last: drop them from the end.
    while (used > 0 && weights[firstMode + used - 1] < -prune) {
      totalWeight -= weights[firstMode + used - 1];
      weights[firstMode + used - 1] = 0;
      used--;
    }
    if (totalWeight > 0) for (let mode = firstMode; mode < firstMode + used; mode++) weights[mode] /= totalWeight;
    if (!fits) {
      const index = used === modeCount ? modeCount - 1 : used++;
      const mode = firstMode + index;
      if (used === 1) weights[mode] = 1;
      else {
        weights[mode] = rate;
        for (let other = firstMode; other < firstMode + used; other++) if (other !== mode) weights[other] *= keep;
      }
      for (let channel = 0; channel < CHANNELS; channel++) means[mode * CHANNELS + channel] = sample[channel];
      variances[mode] = settings.initialVariance;
      for (let position = mode; position > firstMode && rate >= weights[position - 1]; position--)
        swapModes(position, position - 1);
    }
    modesUsed[cell] = used;
    if (background) return BACKGROUND;
    return settings.shadows && isShadow(firstMode, used) ? SHADOW : FOREGROUND;
  }

  // rgba: the grid as RGBA bytes. gain divides every sample first (a global change of light, see scene-changes.js).
  // frozen: cells that must not learn from this picture (where a bird may be). Returns the mask, one entry per cell:
  // BACKGROUND, FOREGROUND or SHADOW. The mask is reused by the next call.
  function apply(rgba, { gain = 1, frozen = null } = {}) {
    frames++;
    // OpenCV's automatic rate: a young model averages its first pictures, then follows the history.
    const rate = 1 / Math.min(2 * frames, settings.history);
    for (let cell = 0; cell < cells; cell++) {
      for (let channel = 0; channel < CHANNELS; channel++)
        sample[channel] = Math.min(255, rgba[cell * 4 + channel] / gain);
      mask[cell] = frozen && frozen[cell] && modesUsed[cell] ? classifyOnly(cell) : learn(cell, rate);
    }
    return mask;
  }

  // The brightness of a cell's strongest mode: what the cell looks like without visitors.
  function backgroundBrightness(cell) {
    if (!modesUsed[cell]) return 0;
    const offset = cell * modeCount * CHANNELS;
    return (means[offset] + means[offset + 1] + means[offset + 2]) / 3;
  }

  return { apply, reset, backgroundBrightness, frames: () => frames };
}
