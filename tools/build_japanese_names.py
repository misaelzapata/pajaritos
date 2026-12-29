#!/usr/bin/env python3
"""Adds the Japanese common names of a regional list's birds to the app's table, app/locales/ja-birds.js.

    tools/build_japanese_names.py --catalog app/models/bird-species-cn.json --ioc <Multiling IOC 15.2.xlsx> \\
        --table app/locales/ja-birds.js

The species lists carry Spanish and English names only, so the app looks Japanese names up by scientific name. The
table was adapted from the Japanese column of the IOC World Bird List's multilingual edition (CC BY 3.0), with
regional splits and additional names. This adds, for every scientific label of the given catalogs that the table
lacks, the IOC list's Japanese name; a subspecies without a name of its own takes its species' name. Every name
already in the table is kept as it is. A label with no name in the IOC list is left out, and the app shows its
English name.
"""
import argparse
import json
import re
import sys
import zipfile
from xml.etree import ElementTree

SHEET = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def ioc_japanese(path):
    """The IOC multilingual edition's Japanese names by scientific name, read without extra packages."""
    book = zipfile.ZipFile(path)
    shared = [
        "".join(text.text or "" for text in item.iter(SHEET + "t"))
        for item in ElementTree.fromstring(book.read("xl/sharedStrings.xml")).iter(SHEET + "si")
    ]

    def column(reference):
        number = 0
        for letter in re.match(r"[A-Z]+", reference).group(0):
            number = number * 26 + ord(letter) - 64
        return number - 1

    rows = []
    for _, element in ElementTree.iterparse(book.open("xl/worksheets/sheet1.xml")):
        if element.tag != SHEET + "row":
            continue
        row = {}
        for cell in element.iter(SHEET + "c"):
            value = cell.find(SHEET + "v")
            if value is not None:
                row[column(cell.get("r"))] = shared[int(value.text)] if cell.get("t") == "s" else value.text
        rows.append(row)
        element.clear()
    header = {name: index for index, name in rows[0].items()}
    scientific = next(index for name, index in header.items() if name.startswith("IOC_"))
    japanese = header["Japanese"]
    return {row[scientific]: row[japanese].strip() for row in rows[1:] if row.get(scientific) and row.get(japanese)}


def read_table(path):
    """The table's opening comment lines and its names, from a JavaScript module holding one JSON object."""
    source = open(path, encoding="utf-8").read()
    start = source.index("export default ") + len("export default ")
    return source[:start], json.loads(source[source.index("{") : source.rindex("}") + 1])


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--catalog", action="append", required=True, help="a regional species catalog (labels)")
    parser.add_argument("--ioc", required=True, help="the IOC World Bird List's multilingual workbook")
    parser.add_argument("--table", required=True, help="the Japanese names table to complete")
    args = parser.parse_args()
    ioc = ioc_japanese(args.ioc)
    header, table = read_table(args.table)
    labels = {label[0] for path in args.catalog for label in json.load(open(path, encoding="utf-8"))["labels"]}
    added = missing = 0
    for name in sorted(labels - set(table)):
        found = ioc.get(name) or ioc.get(" ".join(name.split()[:2]))
        if found:
            table[name] = found
            added += 1
        else:
            missing += 1
    with open(args.table, "w", encoding="utf-8") as out:
        out.write(header + json.dumps(dict(sorted(table.items())), ensure_ascii=False, indent=2) + ";\n")
    print(f"{added} names added from the IOC list; {missing} labels without a Japanese name", file=sys.stderr)


if __name__ == "__main__":
    main()
