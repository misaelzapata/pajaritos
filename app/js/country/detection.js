// A device can have a different display language from the country where the feeder is.
import { countryZones } from "./time-zones.js";

const countryByZone = new Map();
function indexZones() {
  for (const [country, zones] of Object.entries(countryZones)) {
    for (const zone of zones.split(" ")) countryByZone.set(zone, country);
  }
}
// Some territories have a language region but no distinct time zone.
const extraCountries = ["BV", "HM", "XK"];
export function countries() {
  return [...Object.keys(countryZones), ...extraCountries];
}
export function validCountry(code) {
  return typeof code === "string" && (Object.hasOwn(countryZones, code) || extraCountries.includes(code));
}

function zoneCountry(zone) {
  if (!zone || typeof zone !== "string") return;
  if (!countryByZone.size) indexZones();
  if (countryByZone.has(zone)) return countryByZone.get(zone);
  // Older browsers may report a historic spelling that their own time zone database can resolve.
  try {
    const canonical = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
    return countryByZone.get(canonical);
  } catch {}
}

function languageCountry(language) {
  if (typeof language !== "string" || !language) return;
  try {
    // Maximizing a language would turn a preference for English into a guess of the United States.
    const region = Intl.Locale
      ? new Intl.Locale(language).region
      : /^[a-z]{2,3}-(?:[a-z]{4}-)?([a-z]{2})(?:-|$)/i.exec(language)?.[1].toUpperCase();
    if (validCountry(region)) return region;
  } catch {}
}

export function detectCountry(timeZone, language) {
  return zoneCountry(timeZone) || languageCountry(language) || "AR";
}

export function deviceCountry() {
  let timeZone;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {}
  return detectCountry(timeZone, navigator.language);
}
