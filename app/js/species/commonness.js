// How common a species is in Argentina, from its research-grade iNaturalist observations there.
// The steps of how common a species is: 2000 observations or more is «Muy común».
const COMMONNESS_STEPS = [
  [2000, "photo.veryCommon"],
  [300, "photo.common"],
  [30, "photo.uncommon"],
  [1, "photo.rare"],
];

// The message id of the words for observationCount: «Muy común», «Común», «Poco común», «Rara», «Casi nunca vista».
export function commonnessMessage(observationCount) {
  const step = COMMONNESS_STEPS.find(([fewest]) => observationCount >= fewest);
  return step ? step[1] : "photo.almostNeverSeen";
}
