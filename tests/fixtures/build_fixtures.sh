#!/usr/bin/env bash
# Builds the fixtures that tests/run_all.sh reads (its FIXTURES) on the test computer, on disk and from disk sources only.
#
#   FIXTURE_STORE=<store> FIXTURES=<link> tests/fixtures/build_fixtures.sh [--rebuild]
#   FIXTURE_STORE=<store> tests/fixtures/build_fixtures.sh --out DIR
#
# A re-run keeps every file already built and adds only what is missing: after a restart it takes seconds, and the
# next command can be the run (tests/fixtures/README.md). About 600 MB from nothing.
#   --rebuild  removes the store's fixtures/ first and builds all of it again
#   --out DIR  builds into DIR instead, a new folder or one an earlier --out build made, on the store's disk, and
#              leaves FIXTURES as it is: a build beside the one in use
#
# The store (FIXTURE_STORE) holds:
#   kept/           the only copies of inputs that cannot be made again. Never rebuilt: do not delete.
#   kept.sha256     every file of kept/ with its SHA-256 (KEPT_LIST points elsewhere): a build stops when one is
#                   missing or changed.
#   kept_names.txt  which kept files the fixtures take, by fixture name (KEPT_NAMES points elsewhere): one
#                   "<name> <path under kept/, without its extensions>" per line; README.md lists the names.
#   sources/        the other inputs, read only (FIXTURE_SOURCES points elsewhere, and each has a variable of its
#                   own below): usually links to where those files live on the test computer.
#   fixtures/       the default output. FIXTURES, the path run_all.sh reads (in memory, which a restart empties), is
#                   made a link to it.
# The model files come from an app folder that holds every file tools/models.lock lists (MODELS_FROM; by default
# this repository's app/, where tools/fetch_models.sh puts them). They are copied, never linked: the copies are made
# read-only, and a hard link would change the source's mode too.
set -euo pipefail
shopt -s nullglob   # a folder with nothing to take gives no name to build
umask 022

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
die() { echo "build_fixtures.sh: $*" >&2; exit 1; }
[[ -n ${FIXTURE_STORE:-} ]] || die "FIXTURE_STORE is not set: the fixture store's folder (tests/fixtures/README.md)"
STORE=$FIXTURE_STORE
KEPT=$STORE/kept
KEPT_LIST=${KEPT_LIST:-$STORE/kept.sha256}
KEPT_NAMES=${KEPT_NAMES:-$STORE/kept_names.txt}
SOURCES=${FIXTURE_SOURCES:-$STORE/sources}
YARD_SPARROW=${YARD_SPARROW:-$SOURCES/yard_sparrow.jpg}          # one feeder camera's yard, a sparrow by the feeder
YARD_EMPTY=${YARD_EMPTY:-$SOURCES/yard_empty.jpg}                # the same yard, empty
YARD_CLIP=${YARD_CLIP:-$SOURCES/yard_clip.y4m}                   # 10 s of empty yard, then 8 s of a sparrow, 1280x720
IPHONE_FRAGMENTED=${IPHONE_FRAGMENTED:-$SOURCES/iphone_fragmented.mp4}   # an iPhone recording, 9.3 MB
IPHONE_PLAIN=${IPHONE_PLAIN:-$SOURCES/iphone_plain.mp4}          # the same recording, not fragmented
BIRD_PHOTO=${BIRD_PHOTO:-$SOURCES/bird.jpg}                      # a close photo of a bird
SPECIES=${SPECIES:-$SOURCES/species}                             # species_check.py's visit and pictures
MODELS_FROM=${MODELS_FROM:-$HERE/../../app}
MODELS_LOCK=$HERE/../../tools/models.lock
PYTHON=(python3 -I)

F=$STORE/fixtures; REBUILD=0; LINKED=1
while [[ $# -gt 0 ]]; do
  case $1 in
    --rebuild) REBUILD=1 ;;
    --out) [[ $# -ge 2 ]] || die "--out takes a folder"; F=$2; LINKED=0; shift ;;
    *) die "usage: build_fixtures.sh [--rebuild] [--out DIR]" ;;
  esac
  shift
done
((REBUILD && !LINKED)) && die "--rebuild removes the store's fixtures/ only: give --out a new folder"
((LINKED)) && [[ -z ${FIXTURES:-} ]] && die "FIXTURES is not set: the path tests/run_all.sh reads, which this build links"
# yard_sparrow.jpg is the first file a build writes: a folder without it is no build's, and nothing is written into it
[[ ! -d $F || -e $F/yard_sparrow.jpg || -z $(ls -A "$F") ]] || die "$F is neither new nor a folder of fixtures"

[[ -f $KEPT_LIST ]] || die "no list of the kept files at $KEPT_LIST"
(cd "$KEPT" 2>/dev/null && sha256sum --check --quiet --strict "$KEPT_LIST") ||
  die "$KEPT does not hold the files $KEPT_LIST lists, as it lists them"

# The kept files the fixtures take, by fixture name.
declare -A KEPT_FILE=()
[[ -f $KEPT_NAMES ]] || die "no list of the kept files' fixture names at $KEPT_NAMES"
while read -r name path rest; do
  [[ -z $name || $name == \#* ]] && continue
  [[ -n $path && -z $rest ]] || die "$KEPT_NAMES: not \"<name> <path>\": $name $path $rest"
  KEPT_FILE[$name]=$KEPT/$path
done < "$KEPT_NAMES"
for name in odd_visit kiskadee_visit ant_visit side_sparrow basics_honeyeater basics_kiskadee basics_sparrow1 \
    basics_sparrow2 basics_unidentified basics_kiskadee_close; do
  [[ -n ${KEPT_FILE[$name]:-} ]] || die "$KEPT_NAMES names no $name"
done
kept() { echo "${KEPT_FILE[$1]}"; }  # kept <name>: the kept file of that fixture name, without its extensions

# The model files, as the lock lists them: <path under app/> <bytes> <sha256> <release tag> [asset name] per line.
MODEL_PATHS=() MODEL_BYTES=()
while read -r path bytes _; do
  [[ -z $path || $path == \#* ]] && continue
  MODEL_PATHS+=("$path"); MODEL_BYTES+=("$bytes")
done < "$MODELS_LOCK"
((${#MODEL_PATHS[@]})) || die "$MODELS_LOCK lists no model file"

for source in "${MODEL_PATHS[@]/#/$MODELS_FROM/}" "$YARD_SPARROW" "$YARD_EMPTY" "$YARD_CLIP" "$IPHONE_FRAGMENTED" \
    "$IPHONE_PLAIN" "$BIRD_PHOTO" "$SPECIES/visit.mp4" "$SPECIES/sparrow.jpg" "$SPECIES/yard.jpg" "$KEPT/c475.mp4" \
    "$KEPT/still_yard.jpg"; do
  [[ -e $source ]] || die "missing source: $source"
done
((REBUILD)) && rm -rf "${F:?}"
mkdir -p "$F"; F=$(cd "$F" && pwd)

# build <path> <function> [args]: the function writes $OUT, a temporary name beside <path> that keeps its extension,
# which is renamed to <path> once complete. A path already built is kept, so an interrupted run leaves no half file.
build() {
  local path=$1; shift
  [[ -e $path ]] && return 0
  mkdir -p "${path%/*}"
  OUT=${path%/*}/.part.${path##*/}
  rm -rf "$OUT"; "$@"; mv "$OUT" "$path"
}
copy() { cp "$1" "$OUT"; }
link_tree() { cp -al "$1" "$OUT" 2>/dev/null || { rm -rf "$OUT"; cp -a "$1" "$OUT"; }; }
# The camera frames that tests/lib/canvas_camera.py draws: 10 fps, 1280x720.
frames() {
  mkdir "$OUT"
  nice ffmpeg -nostdin -v error -y -i "$1" -vf fps=10,scale=1280:720 -q:v 2 "$OUT/f%04d.jpg"
}
# A 4K camera for live_view_check (Chrome's fake camera reads MJPEG): 4 s of the tray visit at 30 fps, 3840x2160.
camera_4k() { nice ffmpeg -nostdin -v error -y -i "$1" -t 4 -vf fps=30,scale=3840:2160 -q:v 5 -f mjpeg "$OUT"; }
# A visit stored with a quarter turn, for rotation_repair_check: 4 s of a visit with its track matrix turned 270°.
turned_visit() {
  nice ffmpeg -nostdin -v error -y -i "$1" -t 4 -c copy -an -movflags +faststart -f mp4 "$OUT"
  "${PYTHON[@]}" "$HERE/mp4_boxes.py" turn "$OUT"
}
# The header and first fragments of a fragmented MP4: iphone_short.mp4, small enough for five videos to fit in one
# 40 MB share sheet (blobs_check).
first_fragments() { "${PYTHON[@]}" "$HERE/mp4_boxes.py" first-fragments "$1" "$OUT" "$2"; }
# The bird picture of the screen walks: the bird photo cut to 640x480.
bird_picture() {
  nice ffmpeg -nostdin -v error -y -i "$1" -vf "scale=640:480:force_original_aspect_ratio=increase,crop=640:480" \
    -frames:v 1 "$OUT"
}
# A short stored visit: 6 s of the bird picture, 30 fps, H.264.
bird_clip() {
  nice ffmpeg -nostdin -v error -y -loop 1 -t 6 -i "$1" -vf "fps=30,format=yuv420p" -c:v libx264 \
    -movflags +faststart -f mp4 "$OUT"
}
# Three stored photos (the seed's biggest bird photos, with their small copies) and a short video.
photo_seed() {
  mkdir "$OUT"
  local photo
  for photo in $(ls -S "$KEPT"/seed/videos/*.ave.jpg | head -3); do
    cp "$photo" "${photo%.ave.jpg}.ave.mini.jpg" "$OUT/"
  done
  cp "$F/e2e/clip.mp4" "$OUT/clip.mp4"
}
# The seed video whose size is closest to $1 bytes, the smaller one on a tie.
closest_seed_video() {
  stat -c '%s %n' "$KEPT"/seed/videos/*.mp4 | sort -n |
    awk -v target="$1" '{ d = $1 - target; if (d < 0) d = -d; if (NR == 1 || d < best) { best = d; name = $2 } }
                        END { print name }'
}
# save_and_share_check.py's videos: g1-g8 the seed visits closest to these sizes, remuxed as fragmented MP4 with
# ~1 s fragments as Safari's recorder writes; g9 the real iPhone MP4; g10-g12 longer.
save_video() {
  local sizes=(5390000 6130000 7180000 8190000 8630000 10020000 10480000 16530000) target loops=0
  case $1 in
    9) cp "$IPHONE_FRAGMENTED" "$OUT"; return ;;
    10) target=10020000 loops=1 ;;
    11) target=10020000 loops=2 ;;
    12) target=16530000 loops=1 ;;
    *) target=${sizes[$1 - 1]} ;;
  esac
  nice ffmpeg -nostdin -v error -y -stream_loop "$loops" -i "$(closest_seed_video "$target")" -c copy -an \
    -movflags +frag_keyframe+empty_moov+default_base_moof -frag_duration 1000000 -f mp4 "$OUT"
}

# Single files: the yard with a sparrow by the feeder, the same yard empty, the tray visit and a still frame of an
# empty yard, the yard clip (a link: 750 MB), a visit stored with a turn, a 4K camera.
build "$F/yard_sparrow.jpg" copy "$YARD_SPARROW"
build "$F/yard_empty.jpg" copy "$YARD_EMPTY"
build "$F/tray_visit.mp4" copy "$KEPT/c475.mp4"
build "$F/still_yard.jpg" copy "$KEPT/still_yard.jpg"
ln -sfn "$YARD_CLIP" "$F/yard_clip.y4m"
build "$F/turned_visit.mp4" turned_visit "$KEPT/c475.mp4"
build "$F/camera_4k.mjpeg" camera_4k "$KEPT/c475.mp4"

# The screen walks' bird picture and stored visit, and species_check.py's visit and pictures.
build "$F/e2e/bird.png" bird_picture "$BIRD_PHOTO"
build "$F/e2e/clip.mp4" bird_clip "$F/e2e/bird.png"
for file in "$SPECIES"/*; do build "$F/e2e/species/${file##*/}" copy "$file"; done

# species_acceptance_check.py's and two_step_check.py's: kept visits under the names their headers give them.
ODD=$(kept odd_visit) KISKADEE=$(kept kiskadee_visit) ANT=$(kept ant_visit) SIDE_SPARROW=$(kept side_sparrow)
for check in acceptance two_step; do
  build "$F/e2e/$check/sparrow.jpg" copy "$SPECIES/sparrow.jpg"
  build "$F/e2e/$check/sparrow2.jpg" copy "$SIDE_SPARROW.ave.jpg"
  build "$F/e2e/$check/yard.jpg" copy "$SPECIES/yard.jpg"
  build "$F/e2e/$check/kiskadee1.jpg" copy "$KISKADEE.ave.jpg"
  for n in 2 3 4; do build "$F/e2e/$check/kiskadee$n.jpg" copy "$KISKADEE.ave$n.jpg"; done
done
for kind in mp4 json; do
  build "$F/e2e/acceptance/odd.$kind" copy "$ODD.$kind"
  build "$F/e2e/acceptance/kiskadee.$kind" copy "$KISKADEE.$kind"
  build "$F/e2e/two_step/ant.$kind" copy "$ANT.$kind"
done
build "$F/e2e/acceptance/odd.jpg" copy "$ODD.ave.jpg"
build "$F/e2e/two_step/ant.jpg" copy "$ANT.ave.jpg"

# The seeded visits as hard links to kept/ (the runner copies their records and links or copies their media).
build "$F/seed" link_tree "$KEPT/seed"
build "$F/photo_seed" photo_seed
# basic_features_check.py's five visits of the seed (two days, three species and one unnamed: each one's video,
# poster and record) and the close photo of a kiskadee its «Foto» scenes identify.
for role in honeyeater kiskadee sparrow1 sparrow2 unidentified; do
  visit=$(kept "basics_$role")
  for kind in mp4 jpg json; do build "$F/basics_visits/$role.$kind" copy "$visit.$kind"; done
done
build "$F/basics_visits/kiskadee_close.jpg" copy "$(kept basics_kiskadee_close).ave.jpg"

# The app of each release the phones run: the update matrix's older side (run_all.sh --old).
for release in "$KEPT"/releases/*/; do
  release=${release%/}
  build "$F/releases/${release##*/}" link_tree "$release"
done

# The overlay copied into every app under test: the model files git does not hold, and the test media.
for ((i = 0; i < ${#MODEL_PATHS[@]}; i++)); do
  path=${MODEL_PATHS[i]}
  build "$F/app/$path" copy "$MODELS_FROM/$path"
  [[ $(stat -c %s "$F/app/$path") == "${MODEL_BYTES[i]}" ]] ||
    die "$F/app/$path is not the file tools/models.lock lists (a build with other models: give --out a new folder)"
done
build "$F/app/test_media/iphone.mp4" copy "$IPHONE_FRAGMENTED"
build "$F/app/test_media/iphone_plain.mp4" copy "$IPHONE_PLAIN"
build "$F/app/test_media/iphone_short.mp4" first_fragments "$IPHONE_FRAGMENTED" 6
build "$F/app/test_media/feeder" frames "$YARD_CLIP"
build "$F/app/test_media/tray_visit" frames "$KEPT/c475.mp4"
for n in $(seq 12); do build "$F/app/test_media/g$n.mp4" save_video "$n"; done

# run_all.sh links these files into every run where it can: read-only, so nothing changes them through a link. The
# seed's records stay writable: the runner's copies of them must be, for the home server rewrites them.
find "$F/app" "$F/seed/videos" -type f ! -name '*.json' -exec chmod a-w {} +

if ((LINKED)); then
  mkdir -p "${FIXTURES%/*}"
  if [[ -L $FIXTURES || ! -e $FIXTURES ]]; then ln -sfn "$F" "$FIXTURES"
  else echo "build_fixtures.sh: $FIXTURES is a folder: left as it is" >&2; fi
fi
echo "build_fixtures.sh: $(du -sh "$F" | cut -f1) in $F, $(find "$F" -type f | wc -l) files"
