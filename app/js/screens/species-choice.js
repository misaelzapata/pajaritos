// The species model's likeliest species for a visit it did not name for sure, for a person to choose from.
import { t } from "../i18n/i18n.js";
import { speciesName } from "../i18n/species-names.js";
import { changeVisit, storeVisit } from "../storage/visit-store.js";
import { updateHistory } from "../visits/history.js";
import { uploadVisitData } from "../multivista/uploads.js";
import { renderVisits } from "./visits-list.js";
// A person's answer is kept apart from the model's names, so it can later label the species model's training:
// personSpecies is {sci, en, es, p: the model's share for it, chosenAt}, or {none: true, chosenAt} for «Ninguno».
export function chooseVisitSpecies(visit, candidate) {
  changeVisit(
    visit,
    "personSpecies",
    candidate
      ? { sci: candidate.sci, en: candidate.en, es: candidate.es, p: candidate.p, chosenAt: Date.now() }
      : { none: true, chosenAt: Date.now() },
  );
  updateHistory(visit);
  storeVisit(visit);
  changeVisit(visit, "uploadPending", true);
  uploadVisitData(visit);
  renderVisits();
}
export function isSpeciesChoiceOpen(visit) {
  return !visit.personSpecies && !(visit.species && visit.species.sure) && (visit.speciesCandidates || []).length > 0;
}
// The candidates as buttons, best first, by name only (people are never shown the model's share); «Ninguno» keeps
// the visit unnamed.
export function speciesChoiceElement(visit) {
  const choiceElement = document.createElement("div");
  choiceElement.className = "species-choice";
  const questionElement = document.createElement("span");
  questionElement.textContent = t("visits.whichBirdIsIt");
  choiceElement.append(questionElement);
  for (const candidate of visit.speciesCandidates) {
    const candidateButton = document.createElement("button");
    candidateButton.textContent = speciesName(candidate);
    candidateButton.onclick = () => chooseVisitSpecies(visit, candidate);
    choiceElement.append(candidateButton);
  }
  const noneButton = document.createElement("button");
  noneButton.textContent = t("visits.noneOfThem");
  noneButton.onclick = () => chooseVisitSpecies(visit, null);
  choiceElement.append(noneButton);
  return choiceElement;
}
