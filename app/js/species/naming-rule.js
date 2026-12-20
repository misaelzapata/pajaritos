// The rule that lets a visit's own looks name its species.
export const CLEAR_SPECIES_CONFIDENCE = 0.9,
  CLEAR_CLASSIFICATIONS_MIN = 2,
  SURE_SPECIES_CONFIDENCE = 0.45,
  CANDIDATES_MAX = 3;
export function isClearSpeciesLook(confidence, clearConfidence = CLEAR_SPECIES_CONFIDENCE) {
  return confidence >= clearConfidence;
}
// A model whose right answers score lower declares its own bar (clear_confidence in its metadata); others keep the
// default.
export function declaredClearConfidence(declared) {
  return typeof declared === "number" && declared > 0 && declared < 1 ? declared : CLEAR_SPECIES_CONFIDENCE;
}
// One strong look can be a misclassification. Require agreement across two looks or pictures.
export function canNameVisit(speciesIndex, clearClassificationCount) {
  return speciesIndex >= 0 && clearClassificationCount >= CLEAR_CLASSIFICATIONS_MIN;
}
