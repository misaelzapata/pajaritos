// The rules of public text that a pattern can check (AGENTS.md, «Public text»). A rule finds words, not meaning: what
// it cannot see (a paragraph that tells the story of the work, a recipe in other words) is left to review.
//
// Each rule: its id, what a finding means, its pattern, and optionally the kinds of source it applies to and the keys
// of the language tables' lines it leaves alone. The kinds are "screen" (what an app shows), "document" (READMEs,
// docs, model cards) and "store" (store listings).

import { JAPANESE_RULES } from "./japanese.mjs";

// The author is described by what the app does, never as a third person.
const AUTHOR =
  /\b(?:the|our)\s+(?:developer|maintainer|author|owner)\b|\b(?:developer|maintainer|owner)['’]s\b|\b(?:el|la|del|al)\s+(?:desarrollador|desarrolladora|autor|autora)\b|\b(?:o|a|do|da|ao)\s+(?:desenvolvedor|desenvolvedora|autor|autora)\b/iu;

// A bird on screen is «pajarito» or «ave», never «pájaro», and in Portuguese «passarinho» or «ave», never «pássaro».
// Species' own names are data: a name table's species named so are allowed one by one.
const BIRD_WORD = /\bp[áa]jaros?\b|\bp[áa]ssaros?\b/iu;

// A number of species, written as digits, as words or as a placeholder; the counts of the visits' own birds say
// «birds» without «of» and are not species.
const SPECIES_COUNT = new RegExp(
  [
    /\b\d[\d.,]*\+?\s+(?:especies|species|aves\s+del?|birds\s+of|bird\s+species)\b/u.source,
    /\b(?:más\s+de|mas\s+de|more\s+than|over|unos|unas|about|around|casi|almost|nearly)\s+(?:un\s+|a\s+)?(?:mil|miles|thousand|hundred|cien|cientos|\d[\d.,]*)\s+(?:aves|birds|especies|species)\b/u
      .source,
    /\b(?:mil|thousand)\s+(?:aves|birds|especies|species)\s+(?:de|of)\b/u.source,
    /\{\w+\}\s+(?:especies|species|aves\s+del?|birds\s+of)\b/u.source,
    /(?:\b\d[\d.,]*\+?|\{\w+\})\s+(?:espécies|aves\s+d[aeo]s?\b)/u.source,
    /\b(?:mais\s+de|cerca\s+de|quase)\s+(?:mil|milhares\s+de|centenas\s+de|\d[\d.,]*)\s+(?:aves|espécies)/u.source,
  ].join("|"),
  "iu",
);

// A city, a home or a family of a particular person: public text speaks of «your feeder», «tu casa».
const HOME =
  /\bC[óo]rdoba\b|\bcba\b|\b(?:my|our|his)\s+(?:own\s+)?(?:feeder|house|home|garden|yard|patio|window|balcony|family|wife|kids?|children|son|daughter)\b|\b(?:mi|mis|nuestr[oa]s?)\s+(?:propi[oa]\s+)?(?:comedero|casa|patio|jard[íi]n|ventana|balc[óo]n|familia|esposa|hij[oa]s?)\b|\bwindow\s+grille\b|\breja\b/iu;

// How a model was trained, beyond the short summary a card gives: losses, rates, temperatures, schedules, sampling,
// relabelling. The sources, their licences and the evaluation stay. A word that starts with an accented letter needs
// the look-behind: \b only knows ASCII letters.
const RECIPE =
  /\blearning[\s-]rates?\b|\btasa\s+de\s+aprendizaje\b|\bepochs?\b|(?<![\p{L}\p{N}])épocas?\b|\bwarm-?up\b|\blabel\s+smoothing\b|\blosse?s?\b|\btemperatures?\b|\btemperaturas?\b|\bweight\s+decay\b|\bbatch\s+size\b|\bre-?label\w*|\breetiquet\w*|\boversampl\w*|\bmixup\b/iu;

// The bird finders' old labels; documents name the models (COCO-SSD, DEIM-N 480, DEIM-N 480 ajustado). The screens'
// own labels are not checked here.
const FINDER_LABEL = /\b(?:Básico|Basico|Liviano|Afinado)\b/u;

// Marketing adjectives: public text says what the app does and how well, in plain words.
const HYPE =
  /\b(?:amazing|awesome|revolutionary|game-?changing|cutting-edge|state-of-the-art|best-in-class|world-class|stunning|incredible|seamless(?:ly)?|effortless(?:ly)?|magical|unbeatable|incre[íi]bles?|revolucionari[oa]s?|asombros[oa]s?|espectaculares?|m[áa]gic[oa]s?|insuperables?)\b/iu;

// The making of the app: training rounds, dates of the work, what was tried. The app's «Novedades» is its changelog
// and keeps its history.
const HISTORY = new RegExp(
  [
    /\b(?:training\s+)?round\s+\d+[a-z]?\b|\bronda\s+\d+\b/u.source,
    /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+20\d\d\b/u.source,
    /\b\d{1,2}\s+de\s+(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/u
      .source,
    /\b(?:was|were)\s+tried\b|\bwe\s+(?:first\s+)?tried\b|\bfirst\s+evening\b|\bprimera\s+noche\b|\blo\s+hago\s+solo\b/u
      .source,
    /\bI\s+(?:built|build|started|wanted)\b/u.source,
  ].join("|"),
  "iu",
);
// The key of a line of the «Novedades» list, in the web texts, the shared phone texts and the Android resources.
const CHANGELOG_KEY = /^whatsNew[._]/u;

export const RULES = [
  ...JAPANESE_RULES,
  { id: "author", what: "the author in the third person", pattern: AUTHOR },
  { id: "bird-word", what: "a word for a bird that the screens never use", pattern: BIRD_WORD },
  { id: "species-count", what: "a number of species, where the birds of a country are meant", pattern: SPECIES_COUNT },
  { id: "home", what: "a city, home or family of a particular person", pattern: HOME },
  { id: "recipe", what: "a training recipe detail", pattern: RECIPE },
  {
    id: "finder-label",
    what: "an old finder label: name the model",
    pattern: FINDER_LABEL,
    kinds: ["document", "store"],
  },
  { id: "hype", what: "a marketing adjective", pattern: HYPE },
  { id: "history", what: "the history of the work", pattern: HISTORY, skipKeys: CHANGELOG_KEY },
];
