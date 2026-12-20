// Visit descriptions and display information.
import { foldSpeciesName } from "../species/checklist.js";
import { dateStamp, isNamedSpecies, joinNames } from "../i18n/format.js";
import { displayNameList, englishSpeciesNames, rememberEnglishSpeciesName } from "../i18n/species-names.js";
export function isVisitListed(visit) {
  return !visit.unconfirmed;
}
// Decided by the second finder or by a person. Older versions confirmed some visits by a usual visitor's name
// ("usual-name"): a name never confirms, so those are looked at again.
export function isVisitConfirmationSettled(visit) {
  const confirmation = visit.confirmation;
  return !!(confirmation && ((confirmation.by && confirmation.by !== "usual-name") || confirmation.frames));
}
export function slugify(text) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .toLowerCase();
}
export function videoFileName(visit) {
  const visitDate = new Date(visit.recordedAt),
    padNumber = (number) => String(number).padStart(2, "0"),
    extension = (visit.blob.type || "").includes("webm") ? "webm" : "mp4";
  return `${slugify(visitName(visit))}_${visitDate.getFullYear()}-${padNumber(
    visitDate.getMonth() + 1,
  )}-${padNumber(visitDate.getDate())}_${padNumber(visitDate.getHours())}-${padNumber(
    visitDate.getMinutes(),
  )}-${padNumber(visitDate.getSeconds())}.${extension}`;
}
const photoFileName = (visit) => videoFileName(visit).replace(/\.\w+$/, ".jpg");
export function dataUrlToBlob(dataUrl) {
  const [dataUrlPrefix, encodedData] = dataUrl.split(","),
    binaryData = atob(encodedData),
    bytes = new Uint8Array(binaryData.length);
  for (let byteIndex = 0; byteIndex < binaryData.length; byteIndex++)
    bytes[byteIndex] = binaryData.charCodeAt(byteIndex);
  return new Blob([bytes], { type: dataUrlPrefix.slice(5).split(";")[0] });
}
// The species a person chose for the visit stands before the model's; «Ninguno» (none) leaves it unnamed. One name
// for every unknown visit.
const mainSpeciesName = (visit) =>
  visit.personSpecies
    ? visit.personSpecies.none
      ? "Sin identificar"
      : visit.personSpecies.es || visit.personSpecies.en
    : visit.species && visit.species.sure
      ? visit.species.es || visit.species.en
      : "Sin identificar";
// Every species seen in a visit: the main one first, then the others that showed up clearly.
export function visitSpeciesNames(visit) {
  const speciesNames = [mainSpeciesName(visit)];
  for (const additionalSpecies of visit.otherSpecies || []) {
    const speciesNameText = additionalSpecies.es || additionalSpecies.en;
    if (!speciesNames.includes(speciesNameText)) speciesNames.push(speciesNameText);
  }
  if (speciesNames.length > 1 && !isNamedSpecies(speciesNames[0])) speciesNames.shift();
  return speciesNames;
}
export function visitName(visit) {
  return joinNames(visitSpeciesNames(visit));
}
// Send only the recorded choice fields, apart from the model's verdict. A species without a name in one language
// sends an empty name, which the servers accept, rather than a missing field, which they refuse.
export function visitPersonSpecies(visit) {
  const choice = visit.personSpecies;
  if (!choice) return "";
  const { sci, en, es, p, chosenAt } = choice;
  return JSON.stringify(
    choice.none === true ? { none: true, chosenAt } : { sci, en: en || "", es: es || "", p, chosenAt },
  );
}
// A person's choice has no model score; an uncertain visit keeps candidates without naming a main species.
export function visitScoreDetails(visit) {
  if (visit.personSpecies) return { score: "", alternatives: [] };
  const species = visit.species?.sure ? visit.species : null,
    roundScore = (score) => Math.round(score * 100) / 100;
  const alternatives = (visit.speciesCandidates || [])
    .filter(
      (candidate) =>
        (!species || candidate.sci !== species.sci) &&
        Number.isFinite(candidate.p) &&
        candidate.p >= 0.01 &&
        candidate.p <= 1 &&
        (candidate.es || candidate.en),
    )
    .sort((first, second) => second.p - first.p)
    .slice(0, 3)
    .map((candidate) => ({
      name: candidate.es || candidate.en,
      ...(candidate.sci ? { scientific: candidate.sci } : {}),
      score: roundScore(candidate.p),
    }));
  return {
    score:
      species && Number.isFinite(species.confidence) && species.confidence >= 0 && species.confidence <= 1
        ? roundScore(species.confidence)
        : "",
    alternatives,
  };
}
// Count birds seen together during recording or in one photo; use the shorter suffix on visit cards.
export function birdCountSuffix(count, isShort) {
  return count > 1 ? " · " + count + (isShort ? " aves" : " pajaritos") : "";
}
// The selected species replaces the model choice. Additional species still belong to the visit.
export function savedSpecies(visit, name) {
  return [visit.personSpecies || visit.species, ...(visit.otherSpecies || [])].find(
    (entry) => entry && (entry.es || entry.en) === name,
  );
}
export function visitHasSpecies(visit, name, bird) {
  if (name === "all") return true;
  if (!visitSpeciesNames(visit).includes(name)) return false;
  if (!bird) return true;
  const saved = savedSpecies(visit, name);
  if (typeof bird === "string") return !saved?.sci || saved.sci === bird;
  // Use the actual scientific names admitted by this album tile. A former synonym can now
  // be another region's species, even when the two still share the same Spanish name.
  if (!saved?.sci) return bird.includeUnnamed !== false;
  const key = foldSpeciesName(saved.sci);
  if (bird.scientificNames) return bird.scientificNames.has(key);
  return !bird.scientific || key === foldSpeciesName(bird.scientific) || !!bird.words?.includes(key);
}
// A visit can contain several species. Only the cover or a photo of this particular bird is a match.
export function visitThumbnail(visit, name) {
  const cover = visit.personSpecies ? mainSpeciesName(visit) : visit.photoName || mainSpeciesName(visit);
  if (cover === name && visit.thumb) return visit.thumb;
  return visit.extras?.find((photo) => (photo.es === name || photo.en === name) && photo.thumb)?.thumb;
}
// Visit photos: the cover, up to three more from visit.photos, then one per additional species from visit.extras.
export function visitPhotos(visit) {
  const baseFileName = photoFileName(visit);
  const saved = [visit.personSpecies || visit.species, ...(visit.otherSpecies || [])];
  const additionalPhotos = visit.photos || [],
    coverName = visit.photoName || mainSpeciesName(visit);
  // birds and species contain the idle recheck count and confident species for that photo.
  return [
    {
      photo: visit.photo,
      thumb: visit.thumb,
      name: coverName,
      saved,
      scientific: savedSpecies(visit, coverName)?.sci,
      recordedAt: visit.recordedAt,
      fileName: baseFileName,
      birds: visit.photoBirds,
      species: visit.photoSpecies,
    },
    ...additionalPhotos.map((photo, photoIndex) => ({
      photo: photo.photo,
      thumb: photo.thumb,
      name: coverName,
      saved,
      scientific: savedSpecies(visit, coverName)?.sci,
      recordedAt: photo.t || visit.recordedAt,
      fileName: baseFileName.replace(/\.jpg$/, `_${photoIndex + 2}.jpg`),
      birds: photo.birds,
      species: photo.species,
    })),
    ...(visit.extras || []).map((otherSpeciesPhoto, photoIndex) => ({
      photo: otherSpeciesPhoto.photo,
      thumb: otherSpeciesPhoto.thumb,
      name: otherSpeciesPhoto.es || otherSpeciesPhoto.en,
      saved,
      scientific: otherSpeciesPhoto.sci || savedSpecies(visit, otherSpeciesPhoto.es || otherSpeciesPhoto.en)?.sci,
      recordedAt: otherSpeciesPhoto.t || visit.recordedAt,
      fileName: baseFileName.replace(/\.jpg$/, `_${additionalPhotos.length + photoIndex + 2}.jpg`),
      birds: otherSpeciesPhoto.birds,
      species: otherSpeciesPhoto.species,
    })),
  ];
}
export { dateStamp };
export function visitLabel(visit) {
  for (const species of [visit.personSpecies, visit.species, ...(visit.otherSpecies || [])])
    if (species && species.es && species.en && !englishSpeciesNames.has(species.es))
      rememberEnglishSpeciesName(species.es, species.en);
  return displayNameList(visitSpeciesNames(visit), [
    visit.personSpecies || visit.species,
    ...(visit.otherSpecies || []),
  ]);
}
