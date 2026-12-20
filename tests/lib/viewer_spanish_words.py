"""The Spanish left on an English page of Multivista's viewer.

A word is Spanish when the Spanish messages (the viewer's and the app's) or the Spanish lexicon of tools/check_spanish
use it and no English message the page can show does: «visitas», «hoy», «cámara» are Spanish, «video», «normal», «no»
are English too. A letter or a sign only Spanish writes (á, ñ, ¿, «) is Spanish as well, unless an English word carries
it, and so is a species' Spanish name where its English one is missing. Names the person chose (a camera's name) are
data, given apart.
"""
import json
import pathlib
import re
import unicodedata

ROOT = pathlib.Path(__file__).resolve().parents[2]
VIEWER = ROOT / "tools" / "multivista" / "viewer"
WORD = re.compile(r"[^\W\d_]+", re.UNICODE)
SPANISH_SIGNS = re.compile(r"[¿¡«»]")
# a decimal comma («1,2 m»): the page writes English numbers with a point, and counts without separators
SPANISH_DECIMAL = re.compile(r"\d,\d")
# an address's query a person types as it is («?diag»): not a word
QUERY = re.compile(r"\?\w+")
SPANISH_LETTERS = re.compile(r"[áéíóúüñÁÉÍÓÚÜÑ]")
# English words too short or too plain to be in a message, which Spanish also writes
ENGLISH_EXTRA = {"a", "i", "e", "o", "s", "h", "m", "min", "km", "cm", "mb", "gb", "hd", "sw", "ok", "ios", "iphone"}
# names the page writes the same in both languages: the brand, the place it is made, and the finders («DEIM-N 480»)
NAMES = {"pajaritos", "multivista", "cordoba", "córdoba", "deim", "coco", "ssd"}


def fold(word):
    return unicodedata.normalize("NFD", word).encode("ascii", "ignore").decode().lower()


def messages(path, prefixes=("",)):
    """The words of a messages file (a script holding one JSON object), of the messages whose id starts with one of
    `prefixes`."""
    source = path.read_text(encoding="utf-8")
    table = json.loads(source[source.index("{"):source.rindex("}") + 1])
    texts = []
    for key, value in table.items():
        if key.startswith(prefixes):
            texts += value.values() if isinstance(value, dict) else [value]
    return [word for text in texts for word in WORD.findall(re.sub(r"\{\w+\}", " ", text))]


# the app's messages the viewer's page shows on the public site (app/multivista/js); the app's other English
# messages are not all translated yet, so they are no proof that a word is English
APP_MESSAGES_ON_THE_PAGE = ("computer.", "homeComputer.")


def vocabulary():
    """(Spanish-only words folded, English words as written lower-cased)."""
    english_words = messages(VIEWER / "locales" / "en.js") + messages(ROOT / "app" / "locales" / "en.js",
                                                                       APP_MESSAGES_ON_THE_PAGE)
    species = json.loads((VIEWER / "art" / "species-names-en.json").read_text(encoding="utf-8"))
    english_words += [word for name in species.values() for word in WORD.findall(name)]
    english = {word.lower() for word in english_words} | ENGLISH_EXTRA
    lexicon = json.loads((ROOT / "tools" / "check_spanish" / "lexicon.json").read_text(encoding="utf-8"))["words"]
    spanish_words = messages(VIEWER / "locales" / "es.js") + messages(ROOT / "app" / "locales" / "es.js")
    spanish = {fold(word) for word in spanish_words}
    spanish |= {word for word in lexicon if word.isalpha()}
    # a lone letter is no proof of a language («N» of a finder's name), but for «y», Spanish's «and»
    spanish = {word for word in spanish if len(word) > 1 or word == "y"}
    return spanish - {fold(word) for word in english} - NAMES, english


SPANISH_ONLY, ENGLISH = vocabulary()
# each species' Spanish name and its English one, and one pattern that finds a Spanish name in a text
SPECIES = {spanish: english for spanish, english in json.loads(
    (VIEWER / "art" / "species-names-en.json").read_text(encoding="utf-8")).items() if spanish != english}
SPECIES_NAME = re.compile(r"(?<!\w)(" + "|".join(re.escape(name) for name in sorted(SPECIES, key=len, reverse=True))
                          + r")(?!\w)")


def spanish_in(text, data_words=()):
    """The Spanish words and signs in a text of an English page; `data_words` are words the person chose."""
    found = SPANISH_SIGNS.findall(text) + SPANISH_DECIMAL.findall(text)
    text = QUERY.sub(" ", text)
    found += [name for name in SPECIES_NAME.findall(text) if SPECIES[name] not in text]
    data = {fold(word) for words in data_words for word in WORD.findall(words)} | NAMES
    for word in WORD.findall(text):
        folded = fold(word)
        if folded in data:
            continue
        if folded in SPANISH_ONLY or (SPANISH_LETTERS.search(word) and word.lower() not in ENGLISH):
            found.append(word)
    return found
