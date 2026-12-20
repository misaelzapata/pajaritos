// Display messages selected by stable finder catalog identifiers.
import { msg } from "./i18n.js";
const names = {
  basic: "settings.fast",
  lightweight: "settings.light2",
  tuned: "visits.tunedTest",
  medium: "settings.medium",
  precise: "settings.precise",
};
const descriptions = {
  basic: "settings.theFastestOneItComesWithTheAppAnd",
  lightweight: "settings.findsManyMoreBirdsThanTheFastOneEven",
  tuned: "visits.theLightOneTrainedByPajaritosOnThousandsOf",
  medium: "settings.evenBetterWithFarawayBirdsForPhonesAndTablets",
  precise: "settings.findsTheMostBirdsForNewIphonesOrIpads",
};
const measuredFacts = {
  basic: "settings.basicFinderFacts",
  lightweight: "settings.lightweightFinderFacts",
  tuned: "settings.tunedFinderFacts",
  medium: "settings.mediumFinderFacts",
  precise: "settings.preciseFinderFacts",
};
export function finderName(finderId) {
  return msg(names[finderId] || names.basic);
}
export function finderDescription(finderId) {
  return msg(descriptions[finderId] || descriptions.basic);
}
export function finderFacts(finderId) {
  return msg(measuredFacts[finderId] || measuredFacts.basic);
}
