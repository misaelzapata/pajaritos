#!/usr/bin/env python3
"""Writes the Brazilian Portuguese common names of the app's birds, keyed by scientific name: app/locales/pt-birds.js.

    tools/build_portuguese_names.py --catalog app/models/birds_ar.json --catalog app/models/bird-species-us.json \\
        --world app/models/aves.json --checklist app/models/checklist-ar-2022.json \\
        --also app/locales/ja-birds.js --also app/locales/pt-birds.js \\
        --ioc <Multiling IOC 15.2.xlsx> --cache <answers.json> --out app/locales/pt-birds.js

The species lists carry Spanish and English names only, so the app looks Portuguese names up by scientific name, as
it does for Japanese. Every scientific label of the given catalogs, the world list, the species album and the keys of
the given name tables gets a name:

- iNaturalist's preferred Portuguese name, with Brazil as the preferred place: the names Brazilian birders use
  (Bem-te-vi, Pardal, João-de-barro). A catalog gives each label's taxon id; other labels are looked up by name.
- Otherwise the «Portuguese (Lusophone)» column of the IOC World Bird List's multilingual edition (CC BY 3.0).
- A subspecies without a name of its own takes its species' name.
- The screens never say «pássaro», so a name with that word gives way to another name of the same bird where one
  exists (Graúna for Pássaro-preto), from iNaturalist or from either Portuguese column of the IOC list.

A label with no name in any source is left out, and the app shows its English name. A name starts with a capital
letter, and its other words are written as the Brazilian list in the IOC edition writes them, in lower case
(João-de-barro, Ganso-do-egito, not João-de-Barro).
iNaturalist's answers are kept in the --cache file, so a later run asks only for new labels. A new regional list:
run it again with its catalog, keeping the current table with --also so that names of earlier lists stay.
"""
import argparse
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from xml.etree import ElementTree
import zipfile

API = "https://api.inaturalist.org/v1/taxa"
BRAZIL_PLACE_ID = 6878
IDS_PER_REQUEST = 30
SECONDS_BETWEEN_REQUESTS = 1.0
AVOIDED_WORD = re.compile(r"\bp[áa]ssaros?\b", re.IGNORECASE)
WORD = re.compile(r"[^\s-]+")
HEADER = """// Brazilian Portuguese common names keyed by the scientific labels used by the app.
// From iNaturalist's Portuguese names for Brazil, completed with the IOC World Bird List 15.2 (CC BY 3.0).
// Written by tools/build_portuguese_names.py.
// prettier-ignore
export default """


def request_json(url):
    time.sleep(SECONDS_BETWEEN_REQUESTS)
    request = urllib.request.Request(url, headers={"User-Agent": "pajaritos-names-builder", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def species_root(scientific):
    return " ".join(scientific.split()[:2])


def table_keys(path):
    """The keys of a name table written as a JavaScript module holding one JSON object."""
    source = open(path, encoding="utf-8").read()
    return json.loads(source[source.index("{") : source.rindex("}") + 1]).keys()


def gather_labels(args):
    """Every scientific label, with its iNaturalist taxon id where a catalog gives one."""
    ids = {}
    for path in args.catalog:
        catalog = json.load(open(path, encoding="utf-8"))
        for label, taxon in zip(catalog["labels"], catalog["taxon_ids"]):
            ids.setdefault(label[0], taxon)
    names = set(ids)
    if args.world:
        names.update(label[0] for label in json.load(open(args.world, encoding="utf-8")) if label and label[0])
    if args.checklist:
        names.update(row[0] for row in json.load(open(args.checklist, encoding="utf-8"))["species"])
    for path in args.also:
        names.update(table_keys(path))
    return names, ids


class Answers:
    """iNaturalist's taxon ids by name and Portuguese names by taxon id, kept between runs."""

    def __init__(self, path):
        self.path = path
        saved = json.load(open(path, encoding="utf-8")) if path and os.path.exists(path) else {}
        self.ids = saved.get("ids", {})
        self.names = saved.get("names", {})

    def save(self):
        if self.path:
            with open(self.path, "w", encoding="utf-8") as out:
                json.dump({"ids": self.ids, "names": self.names}, out, ensure_ascii=False, indent=1, sort_keys=True)

    def find_taxon_ids(self, names, known):
        """Looks up, by name, the taxon ids no catalog gave. A name iNaturalist does not know is kept as None."""
        for name in sorted(names - set(known) - set(self.ids)):
            query = urllib.parse.urlencode({"q": name, "per_page": 10, "is_active": "true"})
            results = request_json(f"{API}?{query}")["results"]
            self.ids[name] = next(
                (taxon["id"] for taxon in results if taxon["name"].lower() == name.lower() and taxon.get("iconic_taxon_name") == "Aves"),
                None,
            )
        return {**{name: taxon for name, taxon in self.ids.items() if taxon}, **known}

    def portuguese_names(self, ids):
        """Each taxon's Portuguese names: the preferred one in Brazil first, then the others in iNaturalist's order."""
        missing = sorted({str(taxon) for taxon in ids.values()} - set(self.names))
        query = urllib.parse.urlencode({"locale": "pt-BR", "preferred_place_id": BRAZIL_PLACE_ID, "all_names": "true"})
        for start in range(0, len(missing), IDS_PER_REQUEST):
            batch = missing[start : start + IDS_PER_REQUEST]
            for taxon in request_json(f"{API}/{','.join(batch)}?{query}")["results"]:
                entries = sorted(
                    (entry for entry in taxon.get("names", []) if entry.get("locale") == "pt"),
                    key=lambda entry: entry.get("position", 0),
                )
                names = [entry["name"] for entry in entries]
                preferred = taxon.get("preferred_common_name")
                if preferred in names:
                    names.remove(preferred)
                    names.insert(0, preferred)
                self.names[str(taxon["id"])] = names
            for taxon in batch:
                self.names.setdefault(taxon, [])
        return {int(taxon): names for taxon, names in self.names.items()}


def ioc_columns(path):
    """The IOC multilingual edition's two Portuguese columns by scientific name, read without extra packages."""
    space = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    book = zipfile.ZipFile(path)
    shared = [
        "".join(text.text or "" for text in item.iter(space + "t"))
        for item in ElementTree.fromstring(book.read("xl/sharedStrings.xml")).iter(space + "si")
    ]

    def column(reference):
        number = 0
        for letter in re.match(r"[A-Z]+", reference).group(0):
            number = number * 26 + ord(letter) - 64
        return number - 1

    rows = []
    for _, element in ElementTree.iterparse(book.open("xl/worksheets/sheet1.xml")):
        if element.tag != space + "row":
            continue
        row = {}
        for cell in element.iter(space + "c"):
            value = cell.find(space + "v")
            if value is not None:
                row[column(cell.get("r"))] = shared[int(value.text)] if cell.get("t") == "s" else value.text
        rows.append(row)
        element.clear()
    header = {name: index for index, name in rows[0].items()}
    scientific = next(index for name, index in header.items() if name.startswith("IOC_"))
    brazil, portugal = header["Portuguese (Lusophone)"], header["Portuguese (Portuguese)"]
    return (
        {row[scientific]: row[brazil] for row in rows[1:] if row.get(scientific) and row.get(brazil)},
        {row[scientific]: row[portugal] for row in rows[1:] if row.get(scientific) and row.get(portugal)},
    )


def word_casing(names):
    """The words the IOC list writes in lower case after a name's first word, and those it writes with a capital."""
    lower, capital = set(), set()
    for name in names:
        for word in WORD.findall(unicodedata.normalize("NFC", name))[1:]:
            (capital if word[:1].isupper() else lower).add(word.lower())
    return lower, capital


def written(name, lower, capital):
    """A capital on the first letter, and the other words as the IOC list writes them: João-de-Barro becomes
    João-de-barro. A word the list never writes, or writes both ways, keeps iNaturalist's spelling."""
    name = unicodedata.normalize("NFC", name.strip())
    parts = re.split(r"([\s-])", name)
    for index in range(2, len(parts), 2):
        word = parts[index]
        if word[:1].isupper() and word.lower() in lower and word.lower() not in capital:
            parts[index] = word.lower()
    name = "".join(parts)
    return name[:1].upper() + name[1:]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--catalog", action="append", default=[], help="a regional species catalog (labels, taxon_ids)")
    parser.add_argument("--world", help="the world list's labels")
    parser.add_argument("--checklist", help="the species album's list")
    parser.add_argument("--also", action="append", default=[], help="a name table whose keys need a name too")
    parser.add_argument("--ioc", required=True, help="the IOC World Bird List's multilingual workbook")
    parser.add_argument("--cache", help="a file that keeps iNaturalist's answers between runs")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    labels, known = gather_labels(args)
    # A subspecies label can take its species' name, so the species is looked up too.
    lookups = labels | {species_root(name) for name in labels}
    answers = Answers(args.cache)
    try:
        ids = answers.find_taxon_ids(lookups, known)
        by_taxon = answers.portuguese_names(ids)
    finally:
        answers.save()
    brazil, portugal = ioc_columns(args.ioc)
    lower, capital = word_casing(brazil.values())

    def candidates(name):
        return [*by_taxon.get(ids.get(name), []), *[column[name] for column in (brazil, portugal) if name in column]]

    table, from_inaturalist = {}, 0
    for name in labels:
        found = candidates(name) or candidates(species_root(name))
        if not found:
            continue
        chosen = next((option for option in found if not AVOIDED_WORD.search(option)), found[0])
        table[name] = written(chosen, lower, capital)
        from_inaturalist += chosen in by_taxon.get(ids.get(name), []) + by_taxon.get(ids.get(species_root(name)), [])
    with open(args.out, "w", encoding="utf-8") as out:
        out.write(HEADER + json.dumps(dict(sorted(table.items())), ensure_ascii=False, indent=2) + ";\n")
    print(
        f"{len(table)} of {len(labels)} labels named: {from_inaturalist} from iNaturalist, "
        f"{len(table) - from_inaturalist} from the IOC list",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
