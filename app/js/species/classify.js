// Bird species classification and scores.
import { currentCountry } from "../country/selection.js";
import { holdSpeciesModel } from "./model-update.js";
import { $ } from "../core/dom.js";
import { withTimeout } from "../core/timing.js";
import { noteStep } from "../core/steps.js";
import { squareAround } from "../camera/frame.js";
import { frameOf } from "../camera/look-frames.js";
import { speciesLabels, speciesModel, speciesSquare, speciesSquareContext } from "./species-model.js";
let speciesQueue;
// Camera classification excludes 43 oceanic and Antarctic species from the Argentine list without redistributing
// their probabilities. Photo identification retains them; species/classify.js owns this filter.
const SEA_BIRD_GENERA =
  /^(Aptenodytes|Pygoscelis|Eudyptes|Eudyptula|Spheniscus|Megadyptes|Diomedea|Thalassarche|Phoebetria|Macronectes|Fulmarus|Thalassoica|Daption|Pagodroma|Pterodroma|Halobaena|Pachyptila|Procellaria|Ardenna|Puffinus|Calonectris|Aphrodroma|Lugensa|Bulweria|Oceanites|Pelagodroma|Fregetta|Garrodia|Hydrobates|Oceanodroma|Pelecanoides|Morus|Sula|Fregata|Phaethon|Stercorarius|Chionis) /;
// label indices of those species, for the labels loaded now
let seaBirdIndices = null,
  seaBirdIndicesFor = null;
const isSeaBird = (speciesIndex) => {
  if (seaBirdIndicesFor !== speciesLabels) {
    seaBirdIndicesFor = speciesLabels;
    seaBirdIndices = new Set();
    (speciesLabels || []).forEach((speciesLabel, labelIndex) => {
      if (SEA_BIRD_GENERA.test(speciesLabel[0] || "")) seaBirdIndices.add(labelIndex);
    });
  }
  return seaBirdIndices.has(speciesIndex);
};
// Exclude species below SPECIES_MIN_OBSERVATIONS Argentine iNaturalist records from feeder classifications,
// like sea birds, to reduce unlikely names. Photo identification can still name them.
const SPECIES_MIN_OBSERVATIONS = 10;
const isRarelyObservedSpecies = (speciesIndex) =>
  !!(speciesModel && speciesModel.obs) && speciesModel.obs[speciesIndex] < SPECIES_MIN_OBSERVATIONS;
// Skip species classification for uncertain boxes over three times wider than tall: they can be background objects.
// Wide flying birds require a confident finder box.
export function isWideUnsureBox(candidateBox) {
  return candidateBox.w > 3 * candidateBox.h && candidateBox.score < 0.5;
}
// Classify a square region of source and return up to five [label index, probability] pairs.
// isCameraClassification excludes species unlikely at the feeder; photo identification keeps them.
export function classifyRegion(source, region, isCameraClassification = true) {
  const model = speciesModel,
    labels = speciesLabels;
  if (!model) return Promise.resolve(null);
  // the region is copied now: when its turn comes the camera picture (or the look's frame) has moved on
  const regionCopy = document.createElement("canvas");
  regionCopy.width = regionCopy.height = Math.max(32, Math.min(512, Math.round(Math.max(region.w, region.h))));
  regionCopy
    .getContext("2d")
    .drawImage(source, region.x, region.y, region.w, region.h, 0, 0, regionCopy.width, regionCopy.height);
  const doneWithModel = holdSpeciesModel();
  const classificationPromise = (speciesQueue ||= Promise.resolve()).then(async () => {
    const startedAt = performance.now(),
      stepName = model.inWorker ? "species (worker)" : "species";
    try {
      if (speciesModel !== model) return null;
      speciesSquareContext.drawImage(regionCopy, 0, 0, speciesSquare.width, speciesSquare.height);
    } finally {
      // Only this queued job owns the snapshot. The worker reads the shared square.
      regionCopy.width = regionCopy.height = 0;
    }
    let probabilities;
    try {
      probabilities = await withTimeout(model.probs(), 30000);
    } catch (error) {
      return null;
    } finally {
      noteStep(stepName, startedAt);
    }
    if (speciesModel !== model) return null;
    // the "only Argentina" filter applies to the global model; the Argentine one has nothing else
    const argentineOnly = currentCountry === "AR" && $("setting-argentina-only").checked && model.kind === "tflite",
      speciesPredictions = [];
    for (let speciesIndex = 0; speciesIndex < probabilities.length; speciesIndex++) {
      const confidence = probabilities[speciesIndex];
      if (confidence < 0.02) continue;
      if (
        labels[speciesIndex][0] === "background" ||
        (argentineOnly && !labels[speciesIndex][2]) ||
        (isCameraClassification &&
          (model.region ? model.region.base === "birds_ar" : currentCountry === "AR") &&
          (isSeaBird(speciesIndex) || isRarelyObservedSpecies(speciesIndex)))
      )
        continue;
      speciesPredictions.push([speciesIndex, confidence]);
    }
    speciesPredictions.sort((leftSpecies, rightSpecies) => rightSpecies[1] - leftSpecies[1]);
    return speciesPredictions.slice(0, 5);
  });
  speciesQueue = classificationPromise.catch(() => {});
  return classificationPromise.finally(doneWithModel);
}
export async function classifyBox(birdBox) {
  if (!speciesModel || !$("setting-name-species").checked || isWideUnsureBox(birdBox)) return null;
  // Use the finder frame, including at arrival, so later movement does not shift the bird outside its crop.
  return classifyRegion(frameOf(birdBox), squareAround(birdBox, 1.25, 48));
}
