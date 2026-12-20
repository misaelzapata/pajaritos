// Bird appearances grouped from a video's looks with recording privacy and length rules.
// The defaults; callers pass the live settings values for the ones the person can change.
export const APPEARANCE_RULES = {
  sureBirdScore: 0.5,
  faintBirdScore: 0.35,
  minBirdLooks: 2,
  gapSeconds: 4,
  preSeconds: 2,
  postSeconds: 4,
  maxSeconds: 600,
  guardMarginSeconds: 2.5,
  skipPets: true,
};

function birdRuns(looks, rules) {
  const runs = [],
    guardTimes = [];
  let run = null,
    lastGuardSeconds = -Infinity;
  for (const [index, look] of looks.entries()) {
    // A privacy sighting ends the run and holds the guard before bird looks can count again.
    if (look.person || (rules.skipPets && look.pet)) {
      guardTimes.push(look.timeSeconds);
      lastGuardSeconds = look.timeSeconds;
      run = null;
      continue;
    }
    if (look.birdScore < rules.faintBirdScore || look.timeSeconds < lastGuardSeconds + rules.guardMarginSeconds)
      continue;
    // Only nearby bird looks without an intervening guard belong to the same run.
    if (!run || look.timeSeconds - looks[run.lookIndices.at(-1)].timeSeconds > rules.gapSeconds) {
      run = { lookIndices: [], lastGuardSeconds, nextGuardIndex: guardTimes.length };
      runs.push(run);
    }
    run.lookIndices.push(index);
  }
  return { runs, guardTimes };
}

// Repeated evidence with at least one sure look keeps faint detections from becoming visits alone.
function qualifies(run, looks, rules) {
  return (
    run.lookIndices.length >= rules.minBirdLooks &&
    run.lookIndices.some((index) => looks[index].birdScore >= rules.sureBirdScore)
  );
}

// Pre-roll cannot reach into the previous guard, and neither end can leave the video.
function stretchOf(run, looks, durationSeconds, rules) {
  return {
    startSeconds: Math.max(
      0,
      looks[run.lookIndices[0]].timeSeconds - rules.preSeconds,
      run.lastGuardSeconds + rules.guardMarginSeconds,
    ),
    endSeconds: Math.min(durationSeconds, looks[run.lookIndices.at(-1)].timeSeconds + rules.postSeconds),
    lookIndices: run.lookIndices,
  };
}

// Privacy discards the whole appearance, including a sighting just beyond its post-roll.
function passesPrivacy(run, stretch, guardTimes, rules) {
  const nextGuardSeconds = guardTimes[run.nextGuardIndex];
  return nextGuardSeconds === undefined || nextGuardSeconds > stretch.endSeconds + rules.guardMarginSeconds;
}

// Length parts retain evidence once: a boundary look belongs to the following part, except at the final end.
function splitStretch(stretch, looks, maxSeconds) {
  if (!(maxSeconds > 0) || stretch.endSeconds - stretch.startSeconds <= maxSeconds) return [stretch];
  const parts = [];
  let lookOffset = 0;
  for (let startSeconds = stretch.startSeconds; startSeconds < stretch.endSeconds; startSeconds += maxSeconds) {
    const endSeconds = Math.min(stretch.endSeconds, startSeconds + maxSeconds),
      lookIndices = [];
    while (lookOffset < stretch.lookIndices.length) {
      const index = stretch.lookIndices[lookOffset],
        timeSeconds = looks[index].timeSeconds;
      if (timeSeconds > endSeconds || (timeSeconds === endSeconds && endSeconds < stretch.endSeconds)) break;
      if (timeSeconds >= startSeconds) lookIndices.push(index);
      lookOffset++;
    }
    if (lookIndices.length) parts.push({ startSeconds, endSeconds, lookIndices });
  }
  return parts;
}

export function findAppearances(looks, durationSeconds, rules = {}) {
  const settings = { ...APPEARANCE_RULES, ...rules },
    { runs, guardTimes } = birdRuns(looks, settings),
    appearances = [];
  for (const run of runs) {
    if (!qualifies(run, looks, settings)) continue;
    const stretch = stretchOf(run, looks, durationSeconds, settings);
    if (passesPrivacy(run, stretch, guardTimes, settings))
      appearances.push(...splitStretch(stretch, looks, settings.maxSeconds));
  }
  return appearances;
}
