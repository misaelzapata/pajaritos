#!/usr/bin/env python3
"""Writes the species album's list of Argentina's birds, which the web app reads: app/models/checklist-ar-2022.json.

    tools/build_species_checklist.py --checklist <argentina-checklist.json> --labels app/models/birds_ar.json \\
        --world app/models/aves.json --out app/models/checklist-ar-2022.json

<checklist> is JSON for the national list (Monteleone & Pagano 2022, Listado de las Aves Argentinas). It includes
1,074 counted species with vagrants included and hypothetical species omitted. Scientific and English names
follow the SACC classification. The JSON includes each species' labels in the Argentine species model
(modelLabel, otherModelLabels). A species the national list does
not count but the model names (a SACC split, countsAs) gives its names to the species it counts as.

Each species gets its Spanish name as the app writes names (the list capitalises every word, the phones only the
first: see spanish_name), its English and scientific names, the other names a phone may have given
a visit (the species models' Spanish, English and scientific names, where they differ) and its observations in
Argentina on iNaturalist (the model's), which order the list, the most observed first. The model's labels that are
no counted species (cage birds, out-of-range ones) are not in the list: a visit of one is seen, not counted.

A new list takes a new file name (phones keep a cached file by name), its line in app/sw.js and app/js/species/
checklist.js, and its SHA-256 in tools/check_spanish_allowlist.json, which pins the names it holds.
"""
import argparse
import json
import sys
import unicodedata


def folded(name):
    return " ".join("".join(c for c in unicodedata.normalize("NFD", name.lower()) if not unicodedata.combining(c)).split())


def spanish_name(listed, phone_name, english):
    """The list's Spanish name with a capital only on the first word and on a person's name, which the English name
    has too, as a possessive («Paíño de Wilson», Wilson's Storm-Petrel); the phones' spelling when the words match."""
    if phone_name and folded(listed) == folded(phone_name):
        return phone_name[:1].upper() + phone_name[1:]
    capitals = {word[:-2] for word in english.split() if word.endswith("'s")}
    words = listed.split(" ")
    return " ".join(word if place == 0 or word in capitals else word.lower() for place, word in enumerate(words))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--checklist", required=True, help="the national checklist as JSON")
    parser.add_argument("--labels", required=True, help="the Argentine species model's labels (birds_ar.json)")
    parser.add_argument("--world", required=True, help="the world species model's labels (aves.json)")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    checklist = json.load(open(args.checklist))
    model = json.load(open(args.labels))
    world = json.load(open(args.world))
    model_label = {label[0]: (label, observations) for label, observations in zip(model["labels"], model["obs"])}
    world_label = {label[0]: label for label in world}

    counted = [entry for entry in checklist["species"] if entry.get("counted")]
    if len(counted) != checklist["headlineCount"]:
        sys.exit("the checklist's headline count does not match the entries marked as counted")
    by_scientific = {entry["scientific"]: entry for entry in counted}
    names = {entry["scientific"]: set() for entry in counted}
    observations = {entry["scientific"]: 0 for entry in counted}
    phone_names = {}

    def take(entry, into):
        for scientific in [entry.get("modelLabel"), entry.get("nationalListName"), entry["scientific"],
                           *entry.get("otherModelLabels", [])]:
            if not scientific:
                continue
            names[into].add(scientific)
            if scientific in model_label:
                (label_scientific, english, spanish), seen = model_label[scientific]
                names[into].update(name for name in (english, spanish) if name)
                observations[into] = max(observations[into], seen)
                phone_names.setdefault(into, spanish)
            if scientific in world_label:
                names[into].update(name for name in world_label[scientific][1:] if name)

    for entry in counted:
        take(entry, entry["scientific"])
    for entry in checklist["species"]:
        if not entry.get("counted") and entry.get("countsAs") in by_scientific:
            take(entry, entry["countsAs"])

    rows = []
    for entry in counted:
        scientific = entry["scientific"]
        spanish = spanish_name(entry["es"] or entry["en"], phone_names.get(scientific, ""), entry["en"])
        own = {folded(spanish), folded(entry["en"]), folded(scientific)}
        other = sorted({name for name in names[scientific] if folded(name) not in own}, key=folded)
        rows.append([scientific, spanish, entry["en"], observations[scientific], other])
    rows.sort(key=lambda row: (-row[3], folded(row[1])))

    out = {
        "about": "Argentina's birds for the species album: the counted species of the national list, the most observed "
        "on iNaturalist first; written by tools/build_species_checklist.py.",
        "source": checklist["source"],
        "count": len(rows),
        "columns": ["scientific", "es", "en", "observations", "otherNames"],
    }
    with open(args.out, "w") as file:
        file.write("{\n")
        for key, value in out.items():
            file.write(f" {json.dumps(key)}: {json.dumps(value, ensure_ascii=False)},\n")
        file.write(' "species": [\n')
        file.write(",\n".join("  " + json.dumps(row, ensure_ascii=False) for row in rows))
        file.write("\n ]\n}\n")
    print(f"Wrote the species checklist to {args.out}")


if __name__ == "__main__":
    main()
