// Bounded species effort and closed-run progress during a video scan.
import { CLEAR_CLASSIFICATIONS_MIN, isClearSpeciesLook } from "../species/naming-rule.js";

export function createScanRuns(rules, clearConfidence) {
  let run = null,
    pending = [],
    closedCount = 0,
    lastGuardSeconds = -Infinity;
  const qualifies = (item) => item && item.birdLooks >= rules.minBirdLooks && item.sure;
  const privacyEnd = (item) => item.lastSeconds + rules.postSeconds + rules.guardMarginSeconds;

  function add(look) {
    // A closed run is counted only after a later guard can no longer discard it.
    pending = pending.filter((item) => {
      if (look.timeSeconds <= privacyEnd(item)) return true;
      if (qualifies(item)) closedCount++;
      return false;
    });
    if (look.person || (rules.skipPets && look.pet)) {
      lastGuardSeconds = look.timeSeconds;
      if (run && look.timeSeconds > privacyEnd(run) && qualifies(run)) closedCount++;
      run = null;
      pending = [];
      return false;
    }
    if (run && look.timeSeconds - run.lastSeconds > rules.gapSeconds) {
      if (look.timeSeconds > privacyEnd(run)) {
        if (qualifies(run)) closedCount++;
      } else pending.push(run);
      run = null;
    }
    if (look.birdScore < rules.faintBirdScore || look.timeSeconds < lastGuardSeconds + rules.guardMarginSeconds)
      return false;
    run ||= { birdLooks: 0, sure: false, classifications: 0, votes: new Map(), clearCounts: new Map() };
    run.birdLooks++;
    run.lastSeconds = look.timeSeconds;
    run.sure ||= look.birdScore >= rules.sureBirdScore;
    let leader = -1,
      highestSum = 0;
    for (const [index, sum] of run.votes)
      if (sum > highestSum) {
        leader = index;
        highestSum = sum;
      }
    return (
      run.classifications < 40 &&
      ((run.clearCounts.get(leader) || 0) < CLEAR_CLASSIFICATIONS_MIN || run.birdLooks % 4 === 0)
    );
  }

  function classified(predictions) {
    run.classifications++;
    for (const [index, confidence] of predictions) run.votes.set(index, (run.votes.get(index) || 0) + confidence);
    const [index, confidence] = predictions[0] || [-1, 0];
    if (index >= 0 && isClearSpeciesLook(confidence, clearConfidence))
      run.clearCounts.set(index, (run.clearCounts.get(index) || 0) + 1);
  }

  function count(atEnd = false) {
    return closedCount + (atEnd ? pending.filter(qualifies).length + Number(!!qualifies(run)) : 0);
  }

  return { add, classified, count };
}
