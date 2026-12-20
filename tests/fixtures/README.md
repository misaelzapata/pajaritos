# Test fixtures

The small fixtures include the faults in `profiles/` and `cover/` (the looks of a visit
whose photo showed a still speck instead of the bird, read from the phone's log, for
`tests/unit/cover_choice.test.mjs`). The large ones (about 600 MB of video, pictures, models and stored visits) are
recordings of real feeders, kept on the test computer and not published. `build_fixtures.sh` builds them
there from the fixture store, and `tests/run_all.sh` reads them at its
`FIXTURES` path; a row whose fixture is missing is skipped and says which one.

## After a restart of the test computer

`FIXTURES` is best kept in memory (a folder under `/dev/shm`), so a restart empties it. Two commands, from a copy of
this repository on the test computer, with `FIXTURE_STORE` the store's folder:

```sh
FIXTURE_STORE=<store> FIXTURES=<fixtures> tests/fixtures/build_fixtures.sh
FIXTURES=<fixtures> RUNS=<runs> PY=<playwright python> \
  tests/run_all.sh app <label> --jobs 2 --old <fixtures>/releases/<version>/app --big --long
```

The first takes seconds when the store's `fixtures/` is still on disk: it checks `kept/`, adds what is missing and
links `FIXTURES` to it again. The second runs every row that needs no person: the table (T) and the update matrix
from a release the phones run (U). The equivalence rows (D) also need `--base <app>`. `--gpu` adds the rows that
start Chrome on the real GPU, and `PERSON_FRAME` the one that needs a picture with a person.

`build_fixtures.sh --out <folder>` builds a second copy beside the one in use, without changing `FIXTURES`. A run
reads that copy with `FIXTURES=<folder> tests/run_all.sh ...`. A new model file needs such a new folder: a build
keeps the model files it already has, and stops when one is not the file `tools/models.lock` lists.

The overlay fills in only the files a copy lacks. When the release given to `--old` has another species model than
the one under test, its copy holds its own `models/birds_ar.json` and the model file that names, so that the
overlay does not give it the newer description.

## The store

- `kept/`: the inputs that cannot be made again. They are never rebuilt; do not delete them.
  - `seed/`: records, photos and videos used by the fixture builder, with any configuration and certificates
    the development checks need.
  - `c475.mp4`: a visit of one home camera, 1280x720, 13.5 s: a sparrow walking by the tray.
  - `still_yard.jpg`: one still frame of that camera's empty yard, 1920x1080.
  - `visits/`: four visits of the home server, as `species_acceptance_check.py` and `two_step_check.py` were
    written against them: the server's photos and videos, and the records as they were then.
  - `releases/<version>/app`: the app of a release the phones run (`git archive <commit> app`), the update
    matrix's older side.
- `kept.sha256`: every file of `kept/` with its SHA-256; a build stops when one is missing or changed.
- `kept_names.txt`: which kept files the fixtures take, one `<name> <path under kept/, without its extensions>` per
  line (`#` starts a comment):

  | Name | The kept visit |
  |---|---|
  | `odd_visit` | a house sparrow seen from behind for a second, once named «Cachilo ceja amarilla» |
  | `kiskadee_visit` | a great kiskadee at the tray, with four photos |
  | `ant_visit` | an ant crossing the floor close to the lens |
  | `side_sparrow` | a house sparrow, side view (its photo) |
  | `basics_honeyeater`, `basics_kiskadee` | two visits of one day in the seed: a «Mielero» and a «Benteveo» |
  | `basics_sparrow1`, `basics_sparrow2`, `basics_unidentified` | three of the next day: two «Gorrión común» (the first a 5 s visit) and one «Sin identificar» |
  | `basics_kiskadee_close` | a seed visit whose photo is a close kiskadee |

- `sources/`: the other inputs, read only; usually links to where they live on the test computer. Each has a
  variable of the same name in capitals that points it elsewhere (`build_fixtures.sh` gives them):
  `yard_sparrow.jpg` and `yard_empty.jpg` (two frames of one feeder camera: a sparrow by the feeder, and the yard
  empty), `yard_clip.y4m` (10 s of that empty yard, then 8 s of a sparrow, 1280x720), `iphone_fragmented.mp4` and
  `iphone_plain.mp4` (one iPhone recording, fragmented as Safari's recorder writes it and not), `bird.jpg` (a close
  photo of a bird), `species/` (`visit.mp4`, a 4.5 s visit where a kiskadee lands next to a sparrow; `sparrow.jpg`,
  its photo; `kiskadee.jpg`, the visit before it; `yard.jpg`, the yard with no bird).
- `fixtures/`: what `build_fixtures.sh` builds by default.

## What a build makes

| Fixture | From |
|---|---|
| `yard_sparrow.jpg`, `yard_empty.jpg` | the sources of the same names |
| `tray_visit.mp4`, `still_yard.jpg` | `kept/c475.mp4`, `kept/still_yard.jpg` |
| `yard_clip.y4m` | a link to the source (750 MB) |
| `turned_visit.mp4` | 4 s of `tray_visit.mp4`, its track matrix turned 270° as v63 to v70 stored it (`mp4_boxes.py turn`) |
| `camera_4k.mjpeg` | 4 s of `tray_visit.mp4` at 30 fps, 3840x2160: the 4K camera of `live_view_check` |
| `e2e/bird.png`, `e2e/clip.mp4` | `bird.jpg` cut to 640x480, and 6 s of it as a stored visit |
| `e2e/species/` | `sources/species/` |
| `e2e/acceptance/`, `e2e/two_step/` | the kept visits and `sources/species/`, under the names the checks' headers give |
| `seed/` | `kept/seed/`, as hard links |
| `photo_seed/` | the seed's three biggest bird photos with their small copies, and `e2e/clip.mp4` |
| `basics_visits/` | `basic_features_check.py`'s five seed visits by role (`<role>.mp4`, `.jpg`, `.json`) and `kiskadee_close.jpg` |
| `releases/<version>/` | `kept/releases/`, as hard links |
| `app/models/` | every file `tools/models.lock` lists, from `MODELS_FROM` (this repository's `app/` by default) |
| `app/test_media/iphone.mp4`, `iphone_plain.mp4` | the iPhone recording, fragmented and not |
| `app/test_media/iphone_short.mp4` | its header and first 6 fragments (`mp4_boxes.py first-fragments`) |
| `app/test_media/feeder/`, `tray_visit/` | the frames of `yard_clip.y4m` and of `tray_visit.mp4`, 10 fps, 1280x720 |
| `app/test_media/g1.mp4` to `g12.mp4` | `save_and_share_check.py`'s videos: seed visits as Safari's recorder writes them |
| `big_photos/` (optional, not built) | `big_photos.py --sparrows <sparrow_distances>`: 12 to 200 MP JPEGs, a 24 MP PNG, a panorama, an EXIF-rotated, AVIF, HEIF and cut file, three, no, edge and tiny birds, all from the CC sparrows of `sparrow_distances/`; `identify_any_photo_check.py` reads it |
| `sparrow_distances/` (optional, not built) | `sparrow_distances.py`: CC0 / CC BY house sparrow photos from iNaturalist made distant (the bird at 3.5-30 % of a 4032x3024 frame), with `index.json` and the photos' `credits.json`; `identify_finds_birds_check.py` reads it when it is there |

## Adding a kept input

Copy it into `kept/`, make it read-only, and write the list again from the store:

```sh
cd <store>/kept && find . -type f -printf '%P\n' | LC_ALL=C sort | xargs -d '\n' sha256sum > ../kept.sha256
```

A release the phones run comes from the history, on a computer that has it:

```sh
git archive <commit> app | ssh <test computer> 'mkdir -p <store>/kept/releases/<version> &&
  tar -x -C <store>/kept/releases/<version>'
```
