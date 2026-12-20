"""House sparrows at several distances, for tests/e2e/identify_finds_birds_check.py.

A phone photo of a sparrow 1-3 m away shows the bird at 4-11 % of its width. iNaturalist photos are mostly close-ups, so
each one is made distant: the photo is shrunk until the sparrow spans a given share of a 4032x3024 frame and pasted at
a random place on a background cut from the same photo beside the bird, enlarged and blurred (no second bird in it).
The bird's box comes from D-FINE-M, the strongest finder; photos where it sees more than one clear bird are left out.

  sparrow_distances.py --fetch 40 --photos DIR      download CC0 / CC BY house sparrow photos (original size) and their
                                                    credits (DIR/credits.json) from iNaturalist's open data
  sparrow_distances.py --photos DIR --out DIR --finder PART [PART ...]
                                                    write <out>/<photo>_<per mille>.jpg and <out>/index.json
                                                    (file, source, fraction, box [x, y, w, h], frame); PART: the
                                                    D-FINE-M ONNX file or its parts, in order

Needs Pillow, numpy and onnxruntime (CPU).
"""
import argparse
import glob
import json
import os
import random
import time
import urllib.request

FRAME = (4032, 3024)
FRACTIONS = [0.30, 0.16, 0.10, 0.07, 0.05, 0.035]
COCO_BIRD = 14
SURE_BIRD, ANY_BIRD = 0.6, 0.3


def fetch(folder, wanted):
    """Original-size CC0 / CC BY house sparrow photos of research grade, at least 1200 px on the short side."""
    os.makedirs(folder, exist_ok=True)
    headers = {"User-Agent": "pajaritos-test-fixtures"}
    read = lambda url: urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30).read()
    credits, page = [], 1
    while len(credits) < wanted and page < 10:
        found = json.loads(read(
            "https://api.inaturalist.org/v1/observations?taxon_id=13858&photo_license=cc0,cc-by&quality_grade=research"
            f"&per_page=100&page={page}&order_by=created_at&order=desc&photos=true"))
        page += 1
        for observation in found["results"]:
            photo = observation["photos"][0]
            size = photo.get("original_dimensions") or {}
            if photo.get("license_code") not in ("cc0", "cc-by") or min(size.get("width", 0), size.get("height", 0)) < 1200:
                continue
            name = f"inat_{photo['id']}.jpg"
            with open(os.path.join(folder, name), "wb") as out:
                out.write(read(photo["url"].replace("square.", "original.")))
            credits.append({"file": name, "photo": f"https://www.inaturalist.org/photos/{photo['id']}",
                            "licence": photo["license_code"],
                            "creator": observation["user"].get("name") or observation["user"]["login"]})
            if len(credits) >= wanted:
                break
            time.sleep(0.3)
    with open(os.path.join(folder, "credits.json"), "w") as out:
        json.dump(credits, out, indent=1)


def composite(photos, out_folder, finder_parts):
    import numpy as np
    import onnxruntime
    from PIL import Image, ImageFilter, ImageOps

    session = onnxruntime.InferenceSession(b"".join(open(part, "rb").read() for part in finder_parts),
                                           providers=["CPUExecutionProvider"])

    def birds(image):
        pixels = np.asarray(image.resize((480, 480), Image.BILINEAR), dtype=np.float32).transpose(2, 0, 1)[None] / 255
        labels, boxes, scores = session.run(None, {"images": pixels, "orig_target_sizes": np.array(
            [[image.width, image.height]], dtype=np.int64)})
        return [(float(score), box) for label, box, score in zip(labels[0], boxes[0], scores[0])
                if int(label) == COCO_BIRD and score >= ANY_BIRD]

    os.makedirs(out_folder, exist_ok=True)
    index, rng = [], random.Random(7)
    for path in sorted(glob.glob(os.path.join(photos, "inat_*.jpg"))):
        image = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        found = birds(image)
        sure = [bird for bird in found if bird[0] >= SURE_BIRD]
        if len(sure) != 1 or len(found) > 2:
            continue
        x1, y1, x2, y2 = (float(value) for value in sure[0][1])
        long_side = max(x2 - x1, y2 - y1)
        sides = [(0, 0, int(x1), image.height), (int(x2), 0, image.width, image.height),
                 (0, 0, image.width, int(y1)), (0, int(y2), image.width, image.height)]
        side = max(sides, key=lambda box: (box[2] - box[0]) * (box[3] - box[1]))
        if long_side < 0.12 * max(image.size) or min(side[2] - side[0], side[3] - side[1]) < 64:
            continue
        background = image.crop(side).resize(FRAME, Image.BILINEAR).filter(ImageFilter.GaussianBlur(25))
        name = os.path.splitext(os.path.basename(path))[0]
        for fraction in FRACTIONS:
            scale = fraction * FRAME[0] / long_side
            small_size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
            if scale > 1 or small_size[0] > FRAME[0] or small_size[1] > FRAME[1]:
                continue
            frame = background.copy()
            left, top = rng.randint(0, FRAME[0] - small_size[0]), rng.randint(0, FRAME[1] - small_size[1])
            frame.paste(image.resize(small_size, Image.LANCZOS), (left, top))
            file = f"{name}_{round(fraction * 1000):03d}.jpg"
            frame.save(os.path.join(out_folder, file), "JPEG", quality=88)
            index.append({"file": file, "source": name, "fraction": fraction, "frame": FRAME,
                          "box": [round(left + x1 * scale), round(top + y1 * scale), round((x2 - x1) * scale),
                                  round((y2 - y1) * scale)]})
    with open(os.path.join(out_folder, "index.json"), "w") as out:
        json.dump(index, out, indent=0)
    print(f"{len(index)} photos in {out_folder}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--photos", required=True)
    parser.add_argument("--fetch", type=int, default=0)
    parser.add_argument("--out")
    parser.add_argument("--finder", nargs="+")
    arguments = parser.parse_args()
    if arguments.fetch:
        fetch(arguments.photos, arguments.fetch)
    if arguments.out:
        composite(arguments.photos, arguments.out, arguments.finder)
