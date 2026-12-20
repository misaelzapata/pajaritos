// A retained status may be rendered again after the person switches language.
import { language, msg, t } from "../i18n/i18n.js";

const names = {
  AR: "country.argentina",
  US: "country.unitedStates",
  GB: "country.unitedKingdom",
  IE: "country.ireland",
  JP: "country.japan",
};
const displayNames = {};

export function countryMessage(code) {
  return Object.hasOwn(names, code) ? msg(names[code]) : (locale) => localizedName(code, locale);
}

export function countryName(code) {
  const name = localizedName(code, language);
  return name === code && Object.hasOwn(names, code) ? t(names[code]) : name;
}

function localizedName(code, language) {
  try {
    displayNames[language] ||= new Intl.DisplayNames([language], { type: "region" });
    return displayNames[language].of(code) || code;
  } catch {
    return code;
  }
}
