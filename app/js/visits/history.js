// Visit history state and updates.
import { HISTORY_KEY } from "../storage/local-storage.js";
import { savedSpecies, visitSpeciesNames } from "./visit-info.js";
export function readHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || "null");
  } catch (caughtError) {
    return null;
  }
}
// The first five fields still serve older installations. Preserve the identifying names even after media deletion.
function recordNames(row, visit) {
  row[2] = visitSpeciesNames(visit);
  const identities = row[2].map((name) => {
    const entry = savedSpecies(visit, name);
    return entry?.sci ? [entry.sci, entry.en || ""] : null;
  });
  if (identities.some(Boolean)) row[5] = identities;
  else if (row.length > 5) row[5] = null;
}
export function historyRow(visit) {
  const row = [
    visit.recordedAt,
    visit.durationSeconds || 0,
    [],
    visit.distanceMeters ? Math.round(visit.distanceMeters * 100) / 100 : null,
    visit.maxBirds || 1,
  ];
  recordNames(row, visit);
  return row;
}
export function addToHistory(visit) {
  const visitHistory = readHistory() || [];
  visitHistory.push(historyRow(visit));
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(visitHistory.slice(-20000)));
  } catch (caughtError) {}
}
// the idle re-check or a person named another species, or more birds were counted: its history line follows
export function updateHistory(visit) {
  const visitHistory = readHistory(),
    historyEntry =
      visitHistory && visitHistory.findLast((candidateHistoryEntry) => candidateHistoryEntry[0] === visit.recordedAt);
  if (!historyEntry) return;
  recordNames(historyEntry, visit);
  historyEntry[4] = visit.maxBirds || 1;
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(visitHistory));
  } catch (caughtError) {}
}
