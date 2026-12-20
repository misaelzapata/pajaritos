"""Edits the boxes of an MP4 file for the test fixtures (tests/fixtures/build_fixtures.sh).

usage: mp4_boxes.py turn FILE
       mp4_boxes.py first-fragments SOURCE OUT COUNT

  turn             turns FILE's first track matrix 270°, in place, as app versions v63 to v70 stored a visit
                   recorded with a quarter turn; the app's rotation repair turns it back to none. The movie header
                   must come first (ffmpeg's -movflags +faststart), so that the first «tkhd» is the track's.
  first-fragments  writes to OUT the header and the first COUNT fragments of the fragmented MP4 SOURCE
"""
import struct
import sys

# A track header's matrix starts this many bytes after its version byte: version 1 has 64-bit times.
MATRIX_OFFSET = {0: 40, 1: 52}
FIXED_16_16 = 1 << 16
FIXED_2_30 = 1 << 30


def turn(path):
    with open(path, "rb") as file:
        data = bytearray(file.read())
    box = data.index(b"tkhd") - 4
    version = data[box + 8]
    matrix = box + 8 + MATRIX_OFFSET[version]
    width = struct.unpack(">I", data[matrix + 36:matrix + 40])[0]
    # a b u / c d v / tx ty w = 0 -1 0 / 1 0 0 / 0 width 1; u, v and w are 2.30 fixed point, the rest 16.16
    struct.pack_into(">9i", data, matrix, 0, -FIXED_16_16, 0, FIXED_16_16, 0, 0, 0, width, FIXED_2_30)
    with open(path, "wb") as file:
        file.write(data)


def first_fragments(source, out, count):
    with open(source, "rb") as file:
        data = file.read()
    at, kept, fragments = 0, [], 0
    while at + 8 <= len(data):
        size = struct.unpack(">I", data[at:at + 4])[0]
        kind = data[at + 4:at + 8]
        if size < 8:
            break
        fragments += kind == b"moof"
        if kind in (b"ftyp", b"moov") or (kind in (b"moof", b"mdat") and fragments <= count):
            kept.append(data[at:at + size])
        at += size
    with open(out, "wb") as file:
        file.write(b"".join(kept))


def main(arguments):
    if arguments[:1] == ["turn"] and len(arguments) == 2:
        turn(arguments[1])
    elif arguments[:1] == ["first-fragments"] and len(arguments) == 4:
        first_fragments(arguments[1], arguments[2], int(arguments[3]))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
