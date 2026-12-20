"""A data folder of 400 made-up days of visits for a Multivista engine, for the checks of the viewer's dates: from 399
days ago to today, more visits in spring and summer than in winter, two weeks away (no visits) and a few quiet days, two
cameras and the patio's species, each visit with one of the app's public example photos (as JPEG: the engine serves a
visit's photos only as .jpg). A seeded generator makes the same folder every time; only the dates follow today.

    python3 tests/lib/viewer_many_days.py DATA_FOLDER        writes DATA_FOLDER/videos/ and DATA_FOLDER/ajustes.json

The engine then runs on it as on any folder (`--out DATA_FOLDER`), with no ffmpeg: every visit is already «listo».
Every visit has been seen but LATE_VISITS of LATE_BACK days ago: a phone that uploaded them late, still unseen.
"""
import datetime
import json
import pathlib
import random
import sys

from PIL import Image

EXAMPLES = pathlib.Path(__file__).resolve().parents[2] / "app" / "img" / "examples"
DAYS = 400
# The species of the made-up visits and how often each comes; "" is a visit the phone could not name.
SPECIES = [("Gorrión común", 30), ("Benteveo", 10), ("Hornero", 9), ("Calandria grande", 6), ("Zorzal colorado", 5),
           ("Cardenal", 4), ("Picaflor común", 3), ("Naranjero", 2), ("Chingolo", 4), ("Torcaza", 4), ("", 6)]
# a photo of the right bird where the examples have one
PHOTOS = {"Benteveo": "great-kiskadee-188781851", "Hornero": "rufous-hornero-573966082",
          "Calandria grande": "chalk-browed-mockingbird-50458740", "Zorzal colorado": "rufous-bellied-thrush-12698109",
          "Cardenal": "red-crested-cardinal-445222630", "Picaflor común": "glittering-bellied-emerald-606161831",
          "Naranjero": "blue-and-yellow-tanager-98228359"}
OTHER_PHOTOS = ["great-kiskadee-225023154", "rufous-hornero-172570900", "rufous-hornero-703057388"]
# January first: more visits in spring and summer (Córdoba)
SEASON = [0.86, 0.8, 0.74, 0.62, 0.52, 0.45, 0.44, 0.55, 0.8, 0.92, 1, 1]
CAMERAS = ["Patio", "Ventana"]
# the late upload: the first visits of a day this many days back, left unseen
LATE_BACK, LATE_VISITS = 3, 3


def away(day, today):
    """Two weeks with the phones off (the summer holidays and a week in winter), counted back from today."""
    back = (today - day).days
    return 330 <= back < 337 or 150 <= back < 157


def write(folder, today=None):
    """Writes the made-up days into `folder` (a Multivista's --out) and returns how many visits each day has."""
    today = today or datetime.date.today()
    folder = pathlib.Path(folder)
    videos = folder / "videos"
    videos.mkdir(parents=True, exist_ok=True)
    for name in [*PHOTOS.values(), *OTHER_PHOTOS]:
        target = videos / f"{name}.jpg"
        if not target.exists():
            Image.open(EXAMPLES / f"{name}.webp").convert("RGB").save(target, "JPEG", quality=80)
    generator = random.Random(20261213)
    names, weights = zip(*SPECIES)
    counts = {}
    for back in range(DAYS - 1, -1, -1):
        day = today - datetime.timedelta(days=back)
        quiet = generator.random() < 0.02
        visits = 0 if away(day, today) or quiet else max(2, round(28 * SEASON[day.month - 1] * (0.5 + generator.random())))
        if back == 0:
            # today so far: the morning's and the afternoon's visits until the check's hour
            visits = 18
        counts[day.isoformat()] = visits
        late = back == LATE_BACK
        for index in range(visits):
            moment = datetime.datetime.combine(day, datetime.time(7)) + datetime.timedelta(
                minutes=int(index * (11 * 60 / max(visits, 1))) + generator.randrange(0, 8), seconds=generator.randrange(60))
            species = generator.choices(names, weights)[0]
            photo = PHOTOS.get(species) or generator.choice(OTHER_PHOTOS)
            stem = f"{moment:%Y%m%d_%H%M%S}_{index:06d}"
            record = {"f": f"{stem}.mp4", "estado": "listo", "id": f"{stem}", "cam": generator.choice(CAMERAS),
                      "nombre": species, "dur": str(generator.randrange(6, 40)), "hora": f"{moment:%H:%M:%S}",
                      "fecha": str(int(moment.timestamp() * 1000)), "ave": f"{photo}.jpg", "avemini": f"{photo}.jpg",
                      "aves": [], "poster": f"{photo}.jpg", "birds": 1 + (generator.random() < 0.1)}
            if not (late and index < LATE_VISITS):
                record["visto"] = True
            (videos / f"{stem}.json").write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    # «Nueva» since the first day: every visit not marked seen is unseen (only the late ones)
    (folder / "ajustes.json").write_text(json.dumps({"nuevas_desde": 1}), encoding="utf-8")
    return counts


if __name__ == "__main__":
    made = write(sys.argv[1])
    print(f"{sum(made.values())} visits on {sum(1 for n in made.values() if n)} of {len(made)} days")
