// Species evidence and the final verdict of one video appearance.
import { CANDIDATES_MAX, SURE_SPECIES_CONFIDENCE, canNameVisit, isClearSpeciesLook } from "../species/naming-rule.js";

function countLooks(speciesLooks, clearConfidence) {
  const votes = new Map(),
    sureCounts = new Map(),
    clearCounts = new Map(),
    sureSums = new Map();
  for (const predictions of speciesLooks) {
    for (const [index, confidence] of predictions) votes.set(index, (votes.get(index) || 0) + confidence);
    // Only the leading prediction supplies the confident evidence of a look.
    const [index, confidence] = predictions[0] || [-1, 0];
    if (index < 0 || confidence < SURE_SPECIES_CONFIDENCE) continue;
    sureCounts.set(index, (sureCounts.get(index) || 0) + 1);
    sureSums.set(index, (sureSums.get(index) || 0) + confidence);
    if (isClearSpeciesLook(confidence, clearConfidence)) clearCounts.set(index, (clearCounts.get(index) || 0) + 1);
  }
  return { votes, sureCounts, clearCounts, sureSums, voteCount: speciesLooks.length };
}

function speciesFields(index, speciesLabels) {
  const [sci, en, es] = speciesLabels[index];
  return { i: index, sci, en, es };
}

function canName(index, evidence) {
  return canNameVisit(index, evidence.clearCounts.get(index) || 0);
}

function voteVerdict(evidence, speciesLabels) {
  const { votes, sureCounts, voteCount } = evidence;
  let bestIndex = -1,
    highestSum = 0;
  for (const [index, sum] of votes)
    if (sum > highestSum) {
      bestIndex = index;
      highestSum = sum;
    }
  if (!voteCount) return null;
  if (bestIndex < 0) return { i: -1, sci: "", en: "", es: "", confidence: 0, sure: false, none: true };
  const confidence = highestSum / voteCount,
    sure =
      (voteCount >= 2
        ? confidence >= 0.3 && ((sureCounts.get(bestIndex) || 0) >= 2 || highestSum >= 0.75)
        : confidence >= 0.75) && canName(bestIndex, evidence);
  return { ...speciesFields(bestIndex, speciesLabels), confidence, sure };
}

// Additional species need enough confident looks relative to the appearance as well as clear evidence.
function hasEnoughLooks(index, count, evidence) {
  return count >= 3 && (count >= 8 || count >= 0.15 * evidence.voteCount) && canName(index, evidence);
}

function finalVerdict(evidence, speciesLabels) {
  const mainVerdict = voteVerdict(evidence, speciesLabels);
  if (!mainVerdict || mainVerdict.sure) return mainVerdict;
  let alternativeIndex = -1,
    highestCount = 0;
  for (const [index, count] of evidence.sureCounts)
    if (count > highestCount) {
      alternativeIndex = index;
      highestCount = count;
    }
  // The live fallback checks the most often sure species, even if another could pass the naming rule.
  if (alternativeIndex < 0 || !hasEnoughLooks(alternativeIndex, highestCount, evidence)) return mainVerdict;
  return {
    ...speciesFields(alternativeIndex, speciesLabels),
    confidence: (evidence.sureSums.get(alternativeIndex) || 0) / highestCount,
    sure: true,
  };
}

function candidates(evidence, speciesLabels) {
  if (!evidence.voteCount) return [];
  return [...evidence.votes]
    .sort((left, right) => right[1] - left[1])
    .slice(0, CANDIDATES_MAX)
    .map(([index, sum]) => {
      const [sci, en, es] = speciesLabels[index];
      return { sci, en, es, p: Math.round((sum / evidence.voteCount) * 100) / 100 };
    })
    .filter((candidate) => candidate.p >= 0.01);
}

function otherSpecies(evidence, speciesLabels, mainVerdict) {
  const additional = [];
  for (const [index, count] of evidence.sureCounts) {
    if (!hasEnoughLooks(index, count, evidence) || (mainVerdict && mainVerdict.sure && index === mainVerdict.i))
      continue;
    additional.push({ ...speciesFields(index, speciesLabels), n: count });
  }
  return additional.sort((left, right) => right.n - left.n).slice(0, CANDIDATES_MAX);
}

export function appearanceSpecies(speciesLooks, speciesLabels, model) {
  const evidence = countLooks(speciesLooks, model?.clearConfidence),
    species = finalVerdict(evidence, speciesLabels);
  return {
    species,
    speciesCandidates: candidates(evidence, speciesLabels),
    otherSpecies: otherSpecies(evidence, speciesLabels, species),
  };
}
