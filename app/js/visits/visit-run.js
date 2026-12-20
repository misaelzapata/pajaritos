// As in Multivista, a run joins adjacent visits on one local day up to ten minutes apart.
// The history is newest first. Filtering and pagination must not shorten the run at a page boundary.
import { dateStamp, isNamedSpecies, wireClockTime } from "../i18n/format.js";
import { t } from "../i18n/i18n.js";
import { foldSpeciesName } from "../species/checklist.js";

const gapLimit = 10 * 60 * 1000;
export function visitRunHeading(rows, visit, speciesNames) {
  const index = rows.indexOf(visit);
  if (index < 0) return "";
  const day = dateStamp(visit.recordedAt);
  const names = (row) => speciesNames(row).filter(isNamedSpecies).map(foldSpeciesName);
  const keys = names(visit);
  const matches = (row, gap) => {
    if (!(gap >= 0 && gap <= gapLimit) || dateStamp(row.recordedAt) !== day) return false;
    const next = names(row);
    return next.length === keys.length && next.every((key, i) => key === keys[i]);
  };
  let newest = index,
    oldest = index;
  while (newest > 0 && matches(rows[newest - 1], rows[newest - 1].recordedAt - rows[newest].recordedAt)) newest--;
  while (oldest + 1 < rows.length && matches(rows[oldest + 1], rows[oldest].recordedAt - rows[oldest + 1].recordedAt))
    oldest++;
  if (oldest === newest) return "";
  const time = (row) => wireClockTime(row.recordedAt, false).replace(/^0(?=\d:)/, "");
  return t("visits.consecutive", { n: oldest - newest + 1, from: time(rows[oldest]), to: time(rows[newest]) });
}
