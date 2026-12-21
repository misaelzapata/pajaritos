// Scientific names distinguish birds that share a common name, including visits saved in another country.
import { ownBirdName } from "./bird-names.js";

export function japaneseName(scientific) {
  return ownBirdName("ja", scientific);
}

// Guide and visit searches accept hiragana, katakana and half-width kana. Stored names stay untouched.
export function foldKana(text) {
  return text.normalize("NFKC").replace(/[\u3041-\u3096]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 96));
}
