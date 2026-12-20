"""Screenshots side by side on one picture, each scaled to the same height and labelled with its file name, so a
reviewer can compare screens, sizes or branches at a glance.

usage: contact_sheet.py --out SHEET.png --height PX [--columns N] SCREENSHOT...
"""
import argparse
import pathlib

from PIL import Image, ImageDraw

LABEL_HEIGHT = 22
GAP = 8


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", required=True)
    parser.add_argument("--height", type=int, required=True)
    parser.add_argument("--columns", type=int, default=0, help="pictures per row (default: all in one row)")
    parser.add_argument("pictures", nargs="+")
    arguments = parser.parse_args()
    tiles = []
    for name in arguments.pictures:
        picture = Image.open(name).convert("RGB")
        width = max(1, round(picture.width * arguments.height / picture.height))
        tiles.append((pathlib.Path(name).stem, picture.resize((width, arguments.height), Image.LANCZOS)))
    columns = arguments.columns or len(tiles)
    rows = [tiles[start:start + columns] for start in range(0, len(tiles), columns)]
    sheet_width = max(sum(tile.width for _, tile in row) + GAP * (len(row) + 1) for row in rows)
    sheet_height = len(rows) * (arguments.height + LABEL_HEIGHT + GAP) + GAP
    sheet = Image.new("RGB", (sheet_width, sheet_height), "white")
    pen = ImageDraw.Draw(sheet)
    top = GAP
    for row in rows:
        left = GAP
        for label, tile in row:
            pen.text((left, top + 4), label[-60:], fill="black")
            sheet.paste(tile, (left, top + LABEL_HEIGHT))
            left += tile.width + GAP
        top += arguments.height + LABEL_HEIGHT + GAP
    sheet.save(arguments.out)
    print(arguments.out, sheet.size)


if __name__ == "__main__":
    main()
