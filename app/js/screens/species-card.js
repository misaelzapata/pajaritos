// The species card of an identified bird: its likeliest species, its photo, the other likely species and its facts.
import { hasOwnBirdNames, ownBirdName } from "../i18n/bird-names.js";
import { displayLocale, language, t } from "../i18n/i18n.js";
import { speciesLabels, speciesModel } from "../species/species-model.js";
import { birdLengthsCm } from "../species/distance.js";
import { commonnessMessage } from "../species/commonness.js";
import { referencePhoto } from "../species/reference-photos.js";
const CONFIDENCE_LEVELS = [
  [0.7, "photo.sure", "result-confidence confidence-high"],
  [0.4, "photo.almostSure", "result-confidence confidence-medium"],
  [0.15, "photo.maybe", "result-confidence confidence-low"],
  [0, "photo.notSure", "result-confidence confidence-none"],
];
export function speciesNameAt(speciesIndex) {
  const [scientific, en, es] = speciesLabels[speciesIndex];
  if (hasOwnBirdNames(language)) return ownBirdName(language, scientific) || en || es;
  return (language === "en" ? en : es) || en;
}
// Offline species details use AVONET body lengths and Argentine iNaturalist research-grade observation counts: the
// size on its own line, how common it is as a tag, and the count itself under the links.
function speciesFacts(speciesIndex) {
  const lengthCentimeters = birdLengthsCm && birdLengthsCm[speciesLabels[speciesIndex][0]],
    observationCount =
      speciesModel?.region?.base === "birds_ar" && speciesModel.obs ? +speciesModel.obs[speciesIndex] : NaN;
  return {
    size: lengthCentimeters ? t("photo.sizeAbout", { n: Math.round(lengthCentimeters) }) : "",
    commonness: Number.isFinite(observationCount)
      ? t("photo.inArgentina", { x: t(commonnessMessage(observationCount)) })
      : "",
    records: Number.isFinite(observationCount)
      ? t("photo.recordsOnInaturalist", { count: observationCount.toLocaleString(displayLocale()) })
      : "",
  };
}
function factElement(className, text) {
  const element = document.createElement(className === "result-commonness" ? "span" : "div");
  element.className = className;
  element.textContent = text;
  return element;
}
// External species links open only on activation and send no referrer or device data.
// An available iNaturalist taxon ID links directly to the species page.
function speciesLinks(speciesIndex) {
  const scientificName = speciesLabels[speciesIndex][0],
    taxonId = speciesModel && speciesModel.taxa ? speciesModel.taxa[speciesIndex] : null,
    linksElement = document.createElement("div");
  linksElement.className = "result-links";
  const appendLink = (text, url) => {
    const speciesLink = document.createElement("a");
    speciesLink.href = url;
    speciesLink.textContent = text;
    speciesLink.target = "_blank";
    speciesLink.rel = "noopener noreferrer";
    linksElement.appendChild(speciesLink);
  };
  appendLink(
    t("photo.seeOnInaturalist"),
    taxonId
      ? `https://www.inaturalist.org/taxa/${encodeURIComponent(taxonId)}`
      : `https://www.inaturalist.org/taxa/search?q=${encodeURIComponent(scientificName)}`,
  );
  appendLink(
    "Wikipedia",
    `https://${t("photo.wikipediaHost")}/wiki/Special:Search?search=${encodeURIComponent(scientificName)}&go=Go`,
  );
  return linksElement;
}
// The species' reference photo, with its creator and licence linking to the photo's page (opened only on a tap).
function referencePhotoElement(speciesIndex) {
  const taxonId = speciesModel && speciesModel.taxa ? speciesModel.taxa[speciesIndex] : null,
    photo = referencePhoto(taxonId);
  if (!photo) return null;
  const figureElement = document.createElement("figure"),
    imageElement = document.createElement("img"),
    creditElement = document.createElement("a");
  figureElement.className = "result-photo";
  imageElement.src = photo.src;
  imageElement.alt = speciesNameAt(speciesIndex);
  imageElement.loading = "lazy";
  creditElement.href = photo.page;
  creditElement.target = "_blank";
  creditElement.rel = "noopener noreferrer";
  creditElement.textContent = t("photo.referencePhotoBy", { creator: photo.creator, licence: photo.licence });
  const captionElement = document.createElement("figcaption");
  captionElement.appendChild(creditElement);
  figureElement.append(imageElement, captionElement);
  return figureElement;
}
export function speciesCard(speciesPredictions) {
  const cardElement = document.createElement("div");
  cardElement.className = "identify-result";
  // Redraws species details when the display language changes.
  cardElement._args = [speciesPredictions];
  const contentElement = document.createElement("div");
  if (!speciesPredictions || !speciesPredictions.length) {
    contentElement.innerHTML = `<div class="result-name">${t(
      "photo.iDonTKnowThisBird",
    )}</div><div class="result-others">${t("photo.tryACloserPhotoOrOneWithMoreLight")}</div>`;
  } else {
    const [speciesIndex, confidence] = speciesPredictions[0],
      confidenceLevel = CONFIDENCE_LEVELS.find(([minimumConfidence]) => confidence >= minimumConfidence);
    const nameElement = document.createElement("div");
    nameElement.className = "result-name";
    nameElement.textContent = speciesNameAt(speciesIndex);
    const scientificNameElement = document.createElement("div");
    scientificNameElement.className = "result-scientific";
    scientificNameElement.textContent = speciesLabels[speciesIndex][0];
    const confidenceElement = document.createElement("span");
    confidenceElement.className = confidenceLevel[2];
    // the level in words only: people are never shown a model's probability
    confidenceElement.textContent = t(confidenceLevel[1]);
    contentElement.append(nameElement, scientificNameElement, confidenceElement);
    const photoElement = referencePhotoElement(speciesIndex);
    if (photoElement) contentElement.appendChild(photoElement);
    const facts = speciesFacts(speciesIndex);
    if (facts.size || facts.commonness) {
      const factsElement = document.createElement("div");
      factsElement.className = "result-facts";
      if (facts.size) factsElement.appendChild(factElement("result-size", facts.size));
      if (facts.commonness) factsElement.appendChild(factElement("result-commonness", facts.commonness));
      contentElement.appendChild(factsElement);
    }
    contentElement.appendChild(speciesLinks(speciesIndex));
    if (facts.records) contentElement.appendChild(factElement("result-records", facts.records));
  }
  cardElement.append(contentElement);
  return cardElement;
}
