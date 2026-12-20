"""Big and odd photos for «Foto», made from the CC0 / CC BY sparrows of sparrow_distances.py (no personal photo).

Each photo is a background cut from a sparrow photo beside its bird, enlarged, blurred and given a little grain (so the
JPEG weighs what a camera's does), with sparrows pasted where the case needs them. index.json lists each file with
its pixel size, its kind and the birds' boxes in the photo as it is shown (after its EXIF rotation).

  big_photos.py --sparrows <sparrow_distances folder> --out DIR [--only NAME ...]

Files: jpeg_12mp, jpeg_24mp, jpeg_48mp, jpeg_100mp, jpeg_200mp (one sparrow at 6 % of the width), png_24mp, panorama
(16000x2000), exif_rotated (stored on its side with EXIF orientation 6), heic_12mp and avif_12mp (heif-enc, when installed),
truncated (the first third of jpeg_12mp), three_birds, no_bird, edge_bird (cut bird_y the right edge), tiny_bird (2 % of
the width). Needs Pillow and numpy.
"""
import argparse
import json
import os
import random
import shutil
import subprocess

import numpy as np
from PIL import Image, ImageFilter

Image.MAX_IMAGE_PIXELS = None
BIRD_SHARE = 0.06

CASES = {
    "jpeg_12mp": ((4032, 3024), "jpeg", [BIRD_SHARE]),
    "jpeg_24mp": ((6000, 4000), "jpeg", [BIRD_SHARE]),
    "jpeg_48mp": ((8000, 6000), "jpeg", [BIRD_SHARE]),
    "jpeg_100mp": ((12240, 8160), "jpeg", [BIRD_SHARE]),
    "jpeg_200mp": ((16320, 12240), "jpeg", [BIRD_SHARE]),
    "png_24mp": ((6000, 4000), "png", [BIRD_SHARE]),
    "panorama": ((16000, 2000), "jpeg", [0.015]),
    "exif_rotated": ((3024, 4032), "jpeg-exif6", [0.08]),
    "three_birds": ((4032, 3024), "jpeg", [0.1, 0.07, 0.05]),
    "no_bird": ((4032, 3024), "jpeg", []),
    "edge_bird": ((4032, 3024), "jpeg-edge", [0.1]),
    "tiny_bird": ((4032, 3024), "jpeg", [0.02]),
}


def sparrow_patches(folder, count):
    """Sparrows cut from the 30 % composites with room around them, and the box of the bird inside each patch."""
    index = [entry for entry in json.load(open(os.path.join(folder, "index.json"))) if entry["fraction"] == 0.3]
    patches = []
    for entry in index[:count]:
        image = Image.open(os.path.join(folder, entry["file"])).convert("RGB")
        x, y, w, h = entry["box"]
        margin = 0.3 * max(w, h)
        crop = (max(0, int(x - margin)), max(0, int(y - margin)), min(image.width, int(x + w + margin)),
                min(image.height, int(y + h + margin)))
        patches.append((image.crop(crop), (x - crop[0], y - crop[1], w, h)))
    return patches


def background(patch, size, rng):
    base = patch.resize((64, 48), Image.BILINEAR).filter(ImageFilter.GaussianBlur(6))
    small = base.resize((max(64, size[0] // 16), max(48, size[1] // 16)), Image.BILINEAR)
    grain = rng.normal(0, 7, (small.height, small.width, 3))
    small = Image.fromarray(np.clip(np.asarray(small, dtype=np.float32) + grain, 0, 255).astype(np.uint8))
    return small.resize(size, Image.BILINEAR)


def make(name, size, kind, shares, patches, out):
    rng = np.random.default_rng(len(name))
    place = random.Random(name)
    frame = background(patches[0][0], size, rng)
    birds = []
    for number, share in enumerate(shares):
        patch, (bird_x, bird_y, bird_width, bird_height) = patches[number % len(patches)]
        scale = share * size[0] / max(bird_width, bird_height)
        pasted = patch.resize((max(1, round(patch.width * scale)), max(1, round(patch.height * scale))), Image.LANCZOS)
        if kind == "jpeg-edge":
            left = size[0] - round((bird_x + bird_width * 0.6) * scale)
        else:
            column = (number + 0.5) / max(1, len(shares))
            left = min(size[0] - pasted.width, max(0, int(column * size[0] - pasted.width / 2)))
        top = place.randint(0, max(0, size[1] - pasted.height))
        frame.paste(pasted, (left, top))
        x, y = left + bird_x * scale, top + bird_y * scale
        birds.append([round(x), round(y), round(min(bird_width * scale, size[0] - x)), round(bird_height * scale)])
    path = os.path.join(out, name + (".png" if kind == "png" else ".jpg"))
    if kind == "png":
        frame.save(path, "PNG", compress_level=6)
    elif kind == "jpeg-exif6":
        exif = Image.Exif()
        exif[0x0112] = 6
        frame.transpose(Image.Transpose.ROTATE_90).save(path, "JPEG", quality=90, exif=exif.tobytes())
    else:
        frame.save(path, "JPEG", quality=90)
    return {"file": os.path.basename(path), "kind": kind, "size": list(size), "birds": birds,
            "bytes": os.path.getsize(path)}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--sparrows", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--only", nargs="*")
    arguments = parser.parse_args()
    os.makedirs(arguments.out, exist_ok=True)
    patches = sparrow_patches(arguments.sparrows, 3)
    index_path = os.path.join(arguments.out, "index.json")
    index = {entry["file"]: entry for entry in (json.load(open(index_path)) if os.path.exists(index_path) else [])}
    for name, (size, kind, shares) in CASES.items():
        if arguments.only and name not in arguments.only:
            continue
        entry = make(name, size, kind, shares, patches, arguments.out)
        index[entry["file"]] = entry
        print(name, entry["bytes"] // 1000, "kB", flush=True)
    twelve = os.path.join(arguments.out, "jpeg_12mp.jpg")
    if os.path.exists(twelve) and (not arguments.only or "truncated" in arguments.only):
        data = open(twelve, "rb").read()
        open(os.path.join(arguments.out, "truncated.jpg"), "wb").write(data[: len(data) // 3])
        index["truncated.jpg"] = {"file": "truncated.jpg", "kind": "truncated", "size": [4032, 3024], "birds": []}
    if os.path.exists(twelve) and shutil.which("heif-enc") and (not arguments.only or "heic_12mp" in arguments.only):
        for file, kind, options in (("heic_12mp.heic", "heic", ["-q", "80"]), ("avif_12mp.avif", "avif", ["-A", "-q", "80"])):
            target = os.path.join(arguments.out, file)
            made = subprocess.run(["heif-enc", *options, "-o", target, twelve], capture_output=True)
            if made.returncode and kind == "heic":
                # Without an HEVC encoder the container still says HEIF; its picture is stored uncompressed.
                made = subprocess.run(["heif-enc", "-U", "-o", target, twelve], capture_output=True)
            if not made.returncode:
                index[file] = {**index["jpeg_12mp.jpg"], "file": file, "kind": kind, "bytes": os.path.getsize(target)}
    json.dump(sorted(index.values(), key=lambda entry: entry["file"]), open(index_path, "w"), indent=0)


if __name__ == "__main__":
    main()
