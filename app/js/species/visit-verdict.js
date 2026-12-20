// Species evidence and the final visit verdict.
import { speciesLabels, speciesModel } from "./species-model.js";
import { distanceTo } from "./distance.js";
import {
  CLEAR_SPECIES_CONFIDENCE,
  CLEAR_CLASSIFICATIONS_MIN,
  SURE_SPECIES_CONFIDENCE,
  CANDIDATES_MAX,
  canNameVisit,
  isClearSpeciesLook as isClearLook,
} from "./naming-rule.js";
export { CLEAR_SPECIES_CONFIDENCE, CLEAR_CLASSIFICATIONS_MIN, SURE_SPECIES_CONFIDENCE, CANDIDATES_MAX, canNameVisit };
export let votes = new Map(),
  voteCount = 0,
  lastClassifiedAt = 0,
  currentSpeciesName = null;
// Count confident looks per species and retain the first species seen in the visit.
export let sureClassifications = new Map(),
  firstSpecies = -1;
// the sum of those sure looks' probabilities, per species
export let sureConfidenceSums = new Map();
export let distances = [];
export let maxBirds = 0;
// Retain confident bird-box sizes. If the species is uncertain, estimate distance using house-sparrow size
// and mark it approximate.
export let boxSizes = [];
// Looks at or above the loaded model's naming threshold, per species.
export let clearClassifications = new Map();
export function isClearSpeciesLook(confidence, clearConfidence = speciesModel?.clearConfidence) {
  return isClearLook(confidence, clearConfidence);
}
const canNameCurrentVisit = (speciesIndex) => canNameVisit(speciesIndex, clearClassifications.get(speciesIndex) || 0);
// Count one look at the visit's bird: its votes, a sure or clear look of its leading species, and the distance that
// species' size implies. Returns the leading species, its confidence and its sure-look count, or null without one.
export function countSpeciesLook(speciesPredictions, birdBox) {
  addVote(speciesPredictions);
  const [speciesIndex, confidence] = speciesPredictions[0] || [-1, 0];
  if (speciesIndex < 0 || confidence < SURE_SPECIES_CONFIDENCE) return null;
  const sureClassificationCount = (sureClassifications.get(speciesIndex) || 0) + 1;
  sureClassifications.set(speciesIndex, sureClassificationCount);
  sureConfidenceSums.set(speciesIndex, (sureConfidenceSums.get(speciesIndex) || 0) + confidence);
  noteClearSpeciesLook(speciesIndex, confidence);
  const distanceMeters = distanceTo(birdBox, speciesLabels[speciesIndex][0]);
  if (distanceMeters) distances.push([speciesIndex, distanceMeters]);
  return { speciesIndex, confidence, sureClassificationCount, distanceMeters };
}
// The visit's likeliest species from its own looks, best first: each one's mean share of the looks' votes.
export function speciesCandidates() {
  if (!voteCount) return [];
  return [...votes]
    .sort((leftVote, rightVote) => rightVote[1] - leftVote[1])
    .slice(0, CANDIDATES_MAX)
    .map(([speciesIndex, confidenceSum]) => ({
      sci: speciesLabels[speciesIndex][0],
      en: speciesLabels[speciesIndex][1],
      es: speciesLabels[speciesIndex][2],
      p: Math.round((confidenceSum / voteCount) * 100) / 100,
    }))
    .filter((candidate) => candidate.p >= 0.01);
}
export function addVote(speciesPredictions) {
  voteCount++;
  for (const [speciesIndex, confidence] of speciesPredictions)
    votes.set(speciesIndex, (votes.get(speciesIndex) || 0) + confidence);
}
// Classify other confident boxes from the current look (since lastLookAt), excluding the main bird's older position.
// Process one box per species step on slow devices, two otherwise. Confident alternative species contribute
// to otherSpecies; the third confident look captures that species' photo.
export function otherSpecies(mainVerdict) {
  const additionalSpecies = [];
  for (const [speciesIndex, sureClassificationCount] of sureClassifications) {
    if (
      sureClassificationCount < 3 ||
      (sureClassificationCount < 8 && sureClassificationCount < 0.15 * voteCount) ||
      (mainVerdict && mainVerdict.sure && speciesIndex === mainVerdict.i) ||
      !canNameCurrentVisit(speciesIndex)
    )
      continue;
    additionalSpecies.push({
      i: speciesIndex,
      sci: speciesLabels[speciesIndex][0],
      en: speciesLabels[speciesIndex][1],
      es: speciesLabels[speciesIndex][2],
      n: sureClassificationCount,
    });
  }
  return additionalSpecies.sort((leftSpecies, rightSpecies) => rightSpecies.n - leftSpecies.n).slice(0, 3);
}
export function verdict() {
  let bestSpeciesIndex = -1,
    highestConfidenceSum = 0;
  for (const [speciesIndex, confidenceSum] of votes)
    if (confidenceSum > highestConfidenceSum) {
      highestConfidenceSum = confidenceSum;
      bestSpeciesIndex = speciesIndex;
    }
  if (!voteCount) return null;
  if (bestSpeciesIndex < 0) return { i: -1, sci: "", en: "", es: "", confidence: 0, sure: false, none: true };
  const confidence = highestConfidenceSum / voteCount;
  // A single look must be very clear to count as sure. With more looks, the leading species needs two sure
  // looks or confidence equivalent to one very clear look, and must pass canNameVisit.
  const isSure =
    (voteCount >= 2
      ? confidence >= 0.3 && ((sureClassifications.get(bestSpeciesIndex) || 0) >= 2 || highestConfidenceSum >= 0.75)
      : confidence >= 0.75) && canNameCurrentVisit(bestSpeciesIndex);
  return {
    i: bestSpeciesIndex,
    sci: speciesLabels[bestSpeciesIndex][0],
    en: speciesLabels[bestSpeciesIndex][1],
    es: speciesLabels[bestSpeciesIndex][2],
    confidence: confidence,
    sure: isSure,
  };
}
// Use the votes' verdict, or a species confidently seen at least three times in other boxes when that verdict
// is uncertain. This avoids leaving a visit unnamed when its initial box was too small to classify.
export function finalVerdict() {
  const mainVerdict = verdict();
  if (!mainVerdict || mainVerdict.sure) return mainVerdict;
  let alternativeSpeciesIndex = -1,
    highestSureClassificationCount = 0;
  for (const [speciesIndex, sureClassificationCount] of sureClassifications)
    if (sureClassificationCount > highestSureClassificationCount) {
      highestSureClassificationCount = sureClassificationCount;
      alternativeSpeciesIndex = speciesIndex;
    }
  if (
    alternativeSpeciesIndex < 0 ||
    highestSureClassificationCount < 3 ||
    (highestSureClassificationCount < 8 && highestSureClassificationCount < 0.15 * voteCount) ||
    !canNameCurrentVisit(alternativeSpeciesIndex)
  )
    return mainVerdict;
  return {
    i: alternativeSpeciesIndex,
    sci: speciesLabels[alternativeSpeciesIndex][0],
    en: speciesLabels[alternativeSpeciesIndex][1],
    es: speciesLabels[alternativeSpeciesIndex][2],
    confidence: (sureConfidenceSums.get(alternativeSpeciesIndex) || 0) / highestSureClassificationCount,
    sure: true,
  };
}
export function noteBoxSize(item) {
  return boxSizes.push(item);
}
export function noteClearSpeciesLook(speciesIndex, confidence, clearConfidence) {
  if (isClearSpeciesLook(confidence, clearConfidence))
    clearClassifications.set(speciesIndex, (clearClassifications.get(speciesIndex) || 0) + 1);
}
export function noteDistance(item) {
  return distances.push(item);
}
export function noteSureClassification(item, item2) {
  return sureClassifications.set(item, item2);
}
export function noteSureConfidenceSum(item, item2) {
  return sureConfidenceSums.set(item, item2);
}
export function replaceBoxSizes() {
  return (boxSizes = []);
}
export function replaceClearClassifications() {
  return (clearClassifications = new Map());
}
export function replaceDistances() {
  return (distances = []);
}
export function replaceFirstSpecies(value) {
  return (firstSpecies = value);
}
export function replaceLastClassifiedAt(value) {
  return (lastClassifiedAt = value);
}
export function replaceMaxBirds(value) {
  return (maxBirds = value);
}
export function replaceSureClassifications() {
  return (sureClassifications = new Map());
}
export function replaceSureConfidenceSums() {
  return (sureConfidenceSums = new Map());
}
export function replaceVoteCount() {
  return (voteCount = 0);
}
export function replaceVotes() {
  return (votes = new Map());
}
export function resetCurrentSpeciesName() {
  return (currentSpeciesName = null);
}
export function setCurrentSpeciesName(value) {
  return (currentSpeciesName = value);
}
