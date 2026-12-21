// Common names looked up by scientific name, for the languages the species lists do not carry. The lists hold
// Spanish and English names; Japanese and Portuguese have their own offline tables.
import japanese from "../../locales/ja-birds.js";
import portuguese from "../../locales/pt-birds.js";

const tables = { ja: japanese, pt: portuguese };

export function hasOwnBirdNames(code) {
  return Object.hasOwn(tables, code);
}

export function ownBirdName(code, scientific) {
  if (!scientific || !hasOwnBirdNames(code)) return "";
  return Object.hasOwn(tables[code], scientific) ? tables[code][scientific] : "";
}

// Each language with its own table, mapped to its name for the bird or else to the given name.
export function ownBirdNames(scientific, fallback) {
  return Object.fromEntries(Object.keys(tables).map((code) => [code, ownBirdName(code, scientific) || fallback]));
}
