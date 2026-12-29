// What asks the finder to look while no visit records: something new in the learned scene (scene-changes.js), not
// every flicker of the raw motion grid. A still or windy yard gets a rare safety look; a new change gets a look at once
// and the ordinary motion pace while it lasts. A recording keeps the raw grid's signals: it follows a bird already
// confirmed, and its own rules (look-throttle.js, light-recording.js) pace it.

// The pace while something changes, as before the scene was learned.
export const CHANGE_LOOK_MS = 500;
// Something new only in the band around the zone gets the edge look's own pace (watch-loop.js, lastEdgeLookAt).
export const EDGE_LOOK_MS = 1500;
// The look that still sweeps a yard where nothing new shows, for a bird that came in without the scene noticing. Replays
// of recorded arrivals start at the same moment without it (tests/perf/clip_replays.mjs), so it only bounds the wait for
// an arrival the scene misses; it matches the overnight pause of a dark iPhone (phone-looks.js).
export const SAFETY_LOOK_MS = 15000;

// motion: the raw grid (motion.js). scene: measureSceneChanges' result. threshold: the share of the zone that is a big
// movement (the sensitivity setting).
export function lookSignals(motion, scene, threshold, { recording = false, zone = false } = {}) {
  if (recording || !scene?.ready) {
    const hasMotion = motion.ratio > threshold;
    const hasSmallMotion = !hasMotion && !!motion.birdBox;
    return {
      fromScene: false,
      news: false,
      ratio: motion.ratio,
      hasMotion,
      hasSmallMotion,
      box: motion.birdBox || null,
      border: motion.borderBox || null,
      outsideCells: motion.outsideChangedCells || 0,
      // A young scene searches as before it was learned: the motion pace, or the ordinary sweep.
      intervalMs: hasMotion || hasSmallMotion ? CHANGE_LOOK_MS : zone ? 1000 : 2000,
    };
  }
  const hasMotion = scene.ratio > threshold;
  const hasSmallMotion = !hasMotion && !!scene.candidate;
  const intervalMs = hasMotion || scene.candidate ? CHANGE_LOOK_MS : scene.border ? EDGE_LOOK_MS : SAFETY_LOOK_MS;
  return {
    fromScene: true,
    // A change no look has covered yet: the first free look goes to it, as to the first motion after a quiet yard.
    news: !!(scene.candidateFresh || (!scene.candidate && scene.borderFresh)),
    ratio: scene.ratio,
    hasMotion,
    hasSmallMotion,
    box: scene.candidate,
    border: scene.border,
    outsideCells: scene.outsideCells,
    intervalMs,
  };
}
