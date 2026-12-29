#!/usr/bin/env bash
# Runs every check that needs no person against one copy of the app, and prints one table.
#
#   tests/run_all.sh <app dir> <label> [--jobs N] [--only REGEX] [--base DIR] [--old DIR] [--big] [--long] [--gpu]
#                    [--list] [--keep]
#
# The same command serves the app before and after a change: run it on each copy and compare the two tables.
# It runs on the test computer: Linux with ffmpeg, openssl, curl, node, Google Chrome and Playwright's Python (PY below).
# At the end the table is compared with the gate (tests/gate/rows.tsv, by tests/gate/compare.py): the exit status is
# the gate's verdict when the run holds a row of the gate, else 0 only when no row failed.
#
# The memory rule of the test computer (tests/lib/memory_guard.py) is applied by the run itself: a row that starts a
# browser waits until 8 GB are available, and the whole run stops when less than 4 GB are left. The rows it did not
# finish are listed as STOPPED; --only runs them again. Every 5 s the load and the memory are written down.
#
# A run lives in $RUNS/<label>/:
#   logs/        one log per check and browser, and the servers' own output
#   results.tsv  the rows as they finish;  table.txt: the table printed at the end
#   rows.tsv     the rows this run was asked for (number, check, browser), which the gate's comparer reads
#   samples.tsv  every 5 s: time, load (1 min), MB available;  row_starts.tsv: the same when each row starts
#   gate.txt     the comparison with the gate
#   lane<n>/     the working files of one lane (--jobs N runs N lanes side by side; each row runs in the first lane
#                that is free, and the rows that store hundreds of MB one at a time), removed at the end unless --keep:
#     app/       a fresh copy of <app dir> for every check, plus the fixtures' overlay ($FIXTURES/app: the model
#                files that are not in the repository and the test media under test_media/)
#     tmp/       what a check writes (browser profiles, screenshots, downloads), its TMPDIR and working folder:
#                emptied before every check
# Each row gives its check the lane's addresses, ports and files as arguments. WebKit uses GST_PLUGIN_FEATURE_RANK.
# Each lane has a plain server on a free port for the public site (http://127.0.0.1:<port>/app/).
# The development repository adds its own rows from tests/private_apps_rows.sh when it holds that file.
#
# A row passes when its command ends with status 0 within its time, its log holds none of FAILURE_MARKS, and every
# -e pattern is in the log. The older checks only print what they saw: their -e patterns hold what they must say.
# A row whose fixture, browser or hardware is missing is listed as SKIP with what it needs.
#
# Options:  --jobs N      how many lanes (1 to 9; default 1)                  --list  print the rows and stop
#           --only REGEX  run the rows whose "<check> <browser>" matches
#           --base DIR    the base: language_check compares the Spanish texts with it (default: <app dir> itself), and
#                         only with it given do the equivalence checks D1 to D7, their planted proofs and the update
#                         matrix run
#           --old DIR     the release the phones run, the update matrix's older side (default: the base)
#           --long        also the soak checks (20 minutes and more)           --keep  keep the lanes' working files
#           --gpu         also the checks that start Chrome on the real GPU
#           --big         also save_and_share_check, which takes about 3 GB in $RUNS while it runs (46 real-sized
#                         visits, kept several times over); without it a run stays under 2 GB, the fixtures included
# Environment:
#   PY                 Playwright's Python (default: python3 on the path)
#   FIXTURES           the fixtures tests/fixtures/build_fixtures.sh built; without them the rows that need one skip
#   RUNS               where runs live (default: run_all/ in the temporary folder; memory is best)
#   FIRST_PORT         the lowest port a lane may take (default 8900)
#   GST_PLUGIN_FEATURE_RANK  the GStreamer decoders WebKit may use: the WebKit rows skip without it (Playwright's
#                      Linux WebKit plays video through GStreamer, and its NVIDIA or VA-API decoders, which Safari
#                      never uses, start late and miss the first key frame: the ranks turn them off)
#   PERSON_FRAME       a private picture with a person, never stored: the person privacy row
#   REAL_VIEWER        the viewer's address of an engine that serves a copy of a home's visits (thousands of them,
#                      many cameras and species; never the home's own engine): the density and owner-removed rows
#   CARRIED_PROFILES   D7's carried profiles, built as tests/fixtures/profiles/README.md says
# The fixtures are built by tests/fixtures/build_fixtures.sh; after a restart of the test computer, run it once before
# a run (tests/fixtures/README.md: the two commands, and the older release the phones run for --old).
set -uo pipefail
export LC_ALL=C.UTF-8

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
E2E=$REPO/tests/e2e
PY=${PY:-python3}
FIXTURES=${FIXTURES:-}
CARRIED_PROFILES=${CARRIED_PROFILES:-}
RUNS=${RUNS:-${TMPDIR:-/tmp}/run_all}
FIRST_PORT=${FIRST_PORT:-8900}
PERSON_FRAME=${PERSON_FRAME:-}
REAL_VIEWER=${REAL_VIEWER:-}
FAILURE_MARKS='^RESULT.*FAIL|^FAILED|^Traceback \(most recent call last\)'
SUMMARY_LINES='^(RESULT|SUMMARY|== |PASS |FAIL |OK$|FAILED$|ALL PASSED|[0-9]+ (of [0-9]+ checks|problems))'  # the detail column
MEMORY_GUARD=("/usr/bin/python3" -I "$REPO/tests/lib/memory_guard.py")
GATE_COMPARER=("/usr/bin/python3" -I "$REPO/tests/gate/compare.py")
# Chrome refuses a profile socket path longer than this; a check that serves the app itself puts its profile deepest
# in a lane (tmp/own/tmp/).
LONGEST_SOCKET_PATH=107

die() { echo "run_all.sh: $*" >&2; exit 2; }
usage() { awk 'NR > 1 && !/^#/ {exit} NR > 1 {sub(/^# ?/, ""); print}' "${BASH_SOURCE[0]}"; exit 2; }

# ---------------------------------------------------------------------------------------------------- arguments
[[ $# -ge 2 ]] || usage
SOURCE=$(cd "$1" 2>/dev/null && pwd) || die "no such app dir: $1"
LABEL=$2; shift 2
JOBS=1; ONLY=; BASE=$SOURCE; BASE_GIVEN=0; OLD=; BIG=0; LONG=0; GPU=0; LIST=0; KEEP=0
DECLARE=0         # 1 while the rows asked for are written to rows.tsv (declare_row)
while [[ $# -gt 0 ]]; do
  case $1 in
    --jobs) JOBS=$2; shift ;;
    --only) ONLY=$2; shift ;;
    --base) BASE=$(cd "$2" 2>/dev/null && pwd) || die "no such app dir: $2"; BASE_GIVEN=1; shift ;;
    --old) OLD=$(cd "$2" 2>/dev/null && pwd) || die "no such app dir: $2"; shift ;;
    --big) BIG=1 ;; --long) LONG=1 ;; --gpu) GPU=1 ;; --list) LIST=1 ;; --keep) KEEP=1 ;;
    *) usage ;;
  esac
  shift
done
[[ -f $SOURCE/index.html ]] || die "$SOURCE has no index.html"
[[ $LABEL =~ ^[A-Za-z0-9._-]+$ ]] || die "the label names a folder: letters, digits, dot, dash and underscore only"
[[ $JOBS =~ ^[1-9]$ ]] || die "--jobs takes 1 to 9"
OLD_GIVEN=$([[ -n $OLD ]] && echo 1 || echo 0); OLD=${OLD:-$BASE}
app_version() { grep -aoE "pajaritos-v[0-9]+(\.[0-9]+(\.[0-9]+(-rc\.[0-9]+)?)?)?" "$1/sw.js" | head -1; }
UPDATE_MATRIX=0
if ((BASE_GIVEN || OLD_GIVEN)); then
  if [[ $(app_version "$OLD") == "$(app_version "$SOURCE")" ]]; then
    echo "the update matrix is left out: the older release names $(app_version "$OLD"), as the app does" >&2
  else UPDATE_MATRIX=1; fi
fi
socket_path=$RUNS/$LABEL/lane$JOBS/tmp/own/tmp/com.google.Chrome.XXXXXX/SingletonSocket
((LIST || ${#socket_path} <= LONGEST_SOCKET_PATH)) ||
  die "Chrome cannot start under $RUNS/$LABEL: its socket path would have ${#socket_path} characters," \
      "the most is $LONGEST_SOCKET_PATH (a shorter label or RUNS)"
SERVER=${SERVER:-}
PRIVATE_ROWS=$REPO/tests/private_apps_rows.sh
[[ -f $PRIVATE_ROWS ]] && source "$PRIVATE_ROWS"

WORK=$RUNS/$LABEL
LOGS=$WORK/logs; RESULTS=$WORK/results.tsv; QUEUE=$WORK/queue; CLAIMS=$RUNS/.ports
CERT=$WORK/cert.pem; KEY=$WORK/key.pem
ROW=0             # the row being declared: its place in the table
WAIT_FOR_TURN=0   # 1 on a lane's second walk through the rows, HOLDS_TURN while it runs a heavy one (see take_turn)
HOLDS_TURN=0

# ------------------------------------------------------------------------------------------------------- ports
# A port is free when nobody listens on it and no other live run has claimed it (several runs can share the PC).
port_is_free() {
  local port=${1:?} owner
  [[ -z $(ss -ltnH "sport = :$port") ]] || return 1
  owner=$(cat "$CLAIMS/$port" 2>/dev/null) || return 0
  kill -0 "$owner" 2>/dev/null && return 1
  rm -f "${CLAIMS:?}/$port"
}

claim_ports() {  # claim_ports VARIABLE [HOW MANY IN A ROW]: the variable gets the first one
  local first port count=${2:-1}
  for ((first = FIRST_PORT; first < FIRST_PORT + 300; first++)); do
    for ((port = first; port < first + count; port++)); do port_is_free "$port" || continue 2; done
    for ((port = first; port < first + count; port++)); do
      (set -o noclobber; echo $$ > "$CLAIMS/$port") 2>/dev/null || continue 2
    done
    printf -v "$1" %s "$first"; return
  done
  die "no $count free ports in a row from $FIRST_PORT on"
}
release_ports() { grep -lx "$$" "$CLAIMS"/* 2>/dev/null | xargs -r rm -f; }

# ----------------------------------------------------------------------------------------------- a lane's site
write_home_server_script() {  # some checks stop and start the home server themselves: they get this script
  cat > "$LANE/srv.sh" <<EOF
#!/usr/bin/env bash
# The home server of a lane of the run "$LABEL": start | stop | status   (written by tests/run_all.sh)
pid=\$(cat "$LANE/server.pid" 2>/dev/null)
alive() { [[ -n \$pid ]] && kill -0 "\$pid" 2>/dev/null; }
case \${1:-status} in
  start)
    alive && { echo active; exit 0; }
    CUDA_VISIBLE_DEVICES= setsid nice env -u PAJARITOS_RUN /usr/bin/python3 -I "$SERVER" --dir "$APP" \\
      --out "$HOME_DATA" --cert "$CERT" --key "$KEY" --port $HOME_PORT --puerto-ver $VIEWER_PORT \\
      >> "$LOGS/_home_server.$LANE_NAME.log" 2>&1 < /dev/null &
    echo \$! > "$LANE/server.pid"
    for _ in \$(seq 60); do
      curl -sk -o /dev/null --max-time 2 "${HOME_URL}sw.js" && curl -sk -o /dev/null --max-time 2 "$VIEWER_URL" &&
        { echo active; exit 0; }
      sleep 0.5
    done
    echo "the home server did not answer in 30 s"; exit 1 ;;
  stop)
    alive && kill "\$pid"
    for _ in \$(seq 40); do alive || break; sleep 0.25; done
    alive && kill -9 "\$pid"
    : > "$LANE/server.pid"; echo inactive ;;
  status) alive && echo active || echo inactive ;;
esac
EOF
  chmod +x "$LANE/srv.sh"
}

start_public_site() {
  mkdir -p "$LANE/www"; ln -sfn "$APP" "$LANE/www/app"; ln -sfn "$LANE/base" "$LANE/www/base"
  setsid nice /usr/bin/python3 -m http.server "$WEB_PORT" --bind 127.0.0.1 -d "$LANE/www" \
    >> "$LOGS/_public_site.$LANE_NAME.log" 2>&1 < /dev/null &
  echo $! > "$LANE/site.pid"
}

# The fixtures' big files are not copied but linked (where they share the file system with the run): keep them
# read-only, so that nothing can change them through a link.
with_overlay() {
  [[ -d $FIXTURES/app ]] || return 0
  cp -aln "$FIXTURES/app/." "$1/" 2>/dev/null || cp -an "$FIXTURES/app/." "$1/"
}

copy_app() {  # copy_app <to>: the app as it was given, plus the overlay
  rm -rf "${1:?}"; mkdir -p "${1%/*}"; cp -a "$SOURCE" "$1"; with_overlay "$1"
}

fresh_scratch() { rm -rf "${SCRATCH:?}"; mkdir -p "$SCRATCH" "$PROFILES"; }

fresh_home_data() {  # the seeded visits: their records as copies (the server rewrites them), their media as links
  local seed=$FIXTURES/seed
  rm -rf "${HOME_DATA:?}"; mkdir -p "$HOME_DATA/ca" "$HOME_DATA/videos"
  [[ -d $seed/videos ]] || return 0
  find "$seed/videos" -type f ! -name '*.json' -exec cp -al -t "$HOME_DATA/videos" {} + 2>/dev/null ||
    find "$seed/videos" -type f ! -name '*.json' -exec cp -a -t "$HOME_DATA/videos" {} +
  cp "$seed"/videos/*.json "$HOME_DATA/videos/"; cp "$seed/ajustes.json" "$HOME_DATA/"; cp "$seed/ca/"* "$HOME_DATA/ca/"
  python3 - "$HOME_DATA" <<'EOF'   # move every visit (and «new since») forward by whole days: the newest become today's
import datetime, glob, json, sys
visits = [(path, json.load(open(path))) for path in glob.glob(sys.argv[1] + "/videos/*.json")]
recorded = [int(v["fecha"]) for _, v in visits if str(v.get("fecha", "")).isdigit()]
if recorded:
    days = (datetime.date.today() - datetime.date.fromtimestamp(max(recorded) / 1000)).days
    for path, v in visits:
        if str(v.get("fecha", "")).isdigit():
            v["fecha"] = str(int(v["fecha"]) + days * 86400000)
            json.dump(v, open(path, "w"), ensure_ascii=False)
    settings = json.load(open(sys.argv[1] + "/ajustes.json"))
    settings["nuevas_desde"] = int(settings.get("nuevas_desde", 0)) + days * 86400
    json.dump(settings, open(sys.argv[1] + "/ajustes.json", "w"))
EOF
}

# A check may leave a fake update or files of its own behind: every check starts from the app as it was given.
prepare_site() {  # web: the public site · home: the home server with its seeded visits · own: the check serves itself
  copy_app "$APP"; fresh_scratch
  case $1 in
    home) fresh_home_data; "$LANE/srv.sh" start > /dev/null || echo "$LANE_NAME: the home server did not start" >&2 ;;
    own) copy_app "$SCRATCH/own/app" ;;   # a copy for the check's server to serve and change
  esac
}

clear_site() {  # after a check: nothing of it left running or stored (a lane that waits holds only its copy of the app)
  stop_leftovers; fresh_scratch
  "$LANE/srv.sh" stop > /dev/null; rm -rf "${HOME_DATA:?}"
}

# What a check left running (a browser that outlived its script) is found by the mark every check's environment has.
stop_leftovers() {
  local pids
  pids=$(grep -lsa "PAJARITOS_RUN=$LANE" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3)
  [[ -z $pids ]] || kill -9 $pids 2>/dev/null
}

# -------------------------------------------------------------------------------------------------------- rows
record() {  # record <check> <browser> <result> <seconds> <detail>
  local detail=${5//$'\t'/ }
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$ROW" "$1" "$2" "$3" "$4" "${detail:--}" >> "$RESULTS"
  printf '%-36s %-15s %-5s %5s s  %s\n' "$1" "$2" "$3" "$4" "$detail"
}

selected() {  # counts the row being declared; is it one of those asked for?
  ROW=$((ROW + 1))
  [[ -z $ONLY || "$1 $2" =~ $ONLY ]]
}
taken() { [[ -d $QUEUE/$ROW ]]; }
take() { mkdir "$QUEUE/$ROW" 2>/dev/null; }   # a row runs once, in the first lane that takes it
declare_row() { printf '%s\t%s\t%s\n' "$ROW" "$1" "$2" >> "$WORK/rows.tsv"; }

skip() {  # skip <check> <browser> <what it needs>
  selected "$1" "$2" || return 0
  ((DECLARE)) && { declare_row "$1" "$2"; return; }
  ((LIST)) && { printf '%-36s %-15s SKIP  %s\n' "$1" "$2" "$3"; return; }
  take && record "$1" "$2" SKIP 0 "$3"
}

optional() {  # optional <1|0> <what it needs when 0> row <check> <browser> ...
  local on=$1 reason=$2; shift 2
  if ((on)); then "$@"; else skip "$2" "$3" "$reason"; fi
}

# One heavy row at a time, whatever the lanes. A lane that finds the turn taken goes on with the next rows and comes
# back for the heavy ones on its second walk, where it waits. (A folder, not flock: a lock held through a file
# descriptor would pass on to the servers a lane starts.)
take_turn() {
  until mkdir "$WORK/heavy" 2>/dev/null; do ((WAIT_FOR_TURN)) || return 1; sleep 2; done
  HOLDS_TURN=1
}
give_turn() { ((HOLDS_TURN)) && rmdir "$WORK/heavy"; HOLDS_TURN=0; }

# row <check> <browser> <seconds allowed> <web|home|own> [-n FIXTURE]... [-e PATTERN]... [-w heavy] -- <command...>
#   -n  a fixture the check needs (under $FIXTURES, or an absolute path)  -e  a pattern its log must hold
#   -w heavy  it stores hundreds of MB while it runs
row() {
  local name=$1 browser=$2 limit=$3 site=$4; shift 4
  local -a needs=() expects=()
  local weight=light
  while [[ $1 != -- ]]; do
    case $1 in -n) needs+=("$2") ;; -e) expects+=("$2") ;; -w) weight=$2 ;; *) die "row $name: unknown option $1" ;; esac
    shift 2
  done
  shift
  selected "$name" "$browser" || return 0
  ((DECLARE)) && { declare_row "$name" "$browser"; return; }
  ((LIST)) && { printf '%-36s %-15s %5s s  %s %s\n' "$name" "$browser" "$limit" "$site" "${weight#light}"; return; }
  run_stopped || taken && return 0
  [[ $weight == light ]] || take_turn || return 0
  take && run_check "$@"
  give_turn
}

run_check() {  # the command of the row being declared (reads row's name, browser, limit, site, needs and expects)
  local need pattern status verdict=PASS detail started=$SECONDS log="$LOGS/${name//[:\/]/_}.$browser.log"
  for need in "${needs[@]}"; do
    # The served copy keeps the source's files before the fixture overlay fills missing ones.
    [[ $need == app/* && -e $SOURCE/${need#app/} ]] && continue
    [[ $need == /* ]] || need=$FIXTURES/$need
    [[ -e $need ]] || { record "$name" "$browser" SKIP 0 "needs $need"; return; }
  done
  [[ $browser == *webkit* && -z ${GST_PLUGIN_FEATURE_RANK:-} ]] && {
    record "$name" "$browser" SKIP 0 "WebKit needs GST_PLUGIN_FEATURE_RANK (the hardware decoders off)"; return; }
  [[ $browser == - || $browser == node ]] || wait_for_memory || return
  printf '%s\t%s\t%s\n' "$(sample)" "$name" "$browser" >> "$WORK/row_starts.tsv"

  prepare_site "$site"
  # Linux WebKit's media downloader uses its own cache directory.
  (cd "$SCRATCH" && PAJARITOS_RUN=$LANE TMPDIR=$SCRATCH WPE_SHELL_MEDIA_DISK_CACHE_PATH=$SCRATCH \
     CUDA_VISIBLE_DEVICES= PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
     VIEWER_TEST_SITE=$site MULTIVISTA_SERVER=$SERVER exec nice timeout --kill-after=15 "$limit" "$@") > "$log" 2>&1 < /dev/null &
  wait $!; status=$?   # (in the background, so that a signal to the run is not held until the check ends)
  clear_site
  detail=$(grep -aE "$SUMMARY_LINES" "$log" | tail -1); detail=${detail:0:100}
  if ((status == 124 || status == 137)); then verdict=FAIL; detail="not finished in $limit s"
  elif ((status != 0)); then verdict=FAIL; detail="exit $status · ${detail:-$(tail -1 "$log")}"; detail=${detail:0:100}
  elif grep -aEq "$FAILURE_MARKS" "$log"; then verdict=FAIL
  else
    for pattern in "${expects[@]}"; do
      grep -aEq -- "$pattern" "$log" || { verdict=FAIL; detail="does not say: $pattern"; break; }
    done
  fi
  record "$name" "$browser" "$verdict" "$((SECONDS - started))" "$detail"
}

# ------------------------------------------------------------------------------------------------------ memory
# The test computer's memory rule, as tests/lib/memory_guard.py holds it. A row that starts a browser waits for the memory
# to start one; a wait that runs out stops the run, as memory under the stop line does (see watch_memory).
sample() { printf '%s\t%s\t%s' "$(date +%T)" "$(cut -d' ' -f1 /proc/loadavg)" "$("${MEMORY_GUARD[@]}" available)"; }
run_stopped() { [[ -e $WORK/stopped ]]; }
stop_run() { run_stopped || echo "$(date +%T) $1: the memory guard stopped the run" > "$WORK/stopped"; }

wait_for_memory() {
  local reason
  reason=$("${MEMORY_GUARD[@]}" wait 1800) && return 0
  stop_run "$reason, before $name [$browser]"
  return 1
}

# The main process, while the lanes run: a sample every 5 s, and the lanes are ended under the stop line. A lane
# that is ended stops its check, its browsers and its servers (close_lane).
watch_memory() {  # watch_memory <lane pid>...
  local reason
  while lanes_alive "$@"; do
    sample >> "$WORK/samples.tsv"; echo >> "$WORK/samples.tsv"
    if reason=$("${MEMORY_GUARD[@]}" low); then
      stop_run "$reason"; cat "$WORK/stopped" >&2; kill -TERM "$@" 2> /dev/null; return
    fi
    sleep 5
  done
}
lanes_alive() { local pid; for pid; do kill -0 "$pid" 2> /dev/null && return 0; done; return 1; }

# The rows asked for that have no result when the lanes are done: the memory guard stopped them, or their lane ended.
record_unfinished() {
  local number check browser reason
  reason=$(cut -c1-100 "$WORK/stopped" 2> /dev/null) || reason="its lane ended before this row"
  while IFS=$'\t' read -r number check browser; do
    cut -f1 "$RESULTS" | grep -qx "$number" && continue
    ROW=$number; record "$check" "$browser" STOPPED 0 "$reason"
  done < "$WORK/rows.tsv"
}

# -------------------------------------------------------------------------------------------------- the checks
checks() {
  # Shorthands for the rows below (the -n ones are left unquoted on purpose: each is two words or more).
  local HAS_PERSON=0 browser check mode path sign EQUIVALENCE=$REPO/tests/checks/same
  [[ -f $PERSON_FRAME ]] && HAS_PERSON=1
  local HAS_REAL_VIEWER=0
  [[ -n $REAL_VIEWER ]] && HAS_REAL_VIEWER=1
  local PHONE_MEDIA="-n app/test_media/iphone_short.mp4 -n app/test_media/iphone.mp4"
  local YARD="-n yard_sparrow.jpg"
  # The downloadable bird finders, by their ids in the app.
  local LIGHTWEIGHT="-n app/models/buscador/deim-n-480.onnx" MEDIUM="-n app/models/buscador/deim-s-480.onnx"
  local TUNED="-n app/models/buscador/deim-n-480-afinado-q150.onnx"
  local PRECISE="-n app/models/buscador/dfine-m-o365-480.onnx.parte-a -n app/models/buscador/dfine-m-o365-480.onnx.parte-b"

  declare -F private_app_rows > /dev/null && private_app_rows

  # The public site: every screen fits, and says the same in both languages.
  row welcome_journey_check chrome 180 web -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/welcome_journey_check.py" --url "$WEB_URL" --app "$APP"
  row public_entry_check chrome 240 web -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/welcome_journey_check.py" --local-public --app "$APP"
  row style_shell_fit_check chrome 240 web -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/style_shell_fit_check.py" --app "$APP" --browser chrome
  row style_settings_fit_check chrome 300 web $TUNED -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/style_settings_fit_check.py" --app "$APP" --browser chrome
  row visit_history_check chrome 300 web -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/visit_history_check.py" --app "$APP" --browser chrome
  row style_visits_fit_check chrome 300 web -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/style_visits_fit_check.py" --app "$APP" --browser chrome
  row country_check chrome 300 web -n app/models/bird-species-jp.json -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/country_check.py" --url "$WEB_URL" --app "$APP" --out "$LOGS/countries"
  local BOOT_PHOTO="$APP/img/examples/rufous-hornero-573966082.webp"
  for browser in chromium webkit; do
    row camera_interruption_check "$browser" 90 web -e '^RESULT: PASS$' -- \
      "$PY" "$E2E/camera_interruption_check.py" --browser "$browser" --url "$WEB_URL"
    row recorder_recovery_check "$browser" 180 web -e '^RESULT: PASS$' -- \
      "$PY" "$E2E/recorder_recovery_check.py" --browser "$browser" --url "$WEB_URL" --out "$LOGS/recorder-$browser"
    row camera_alert_check "$browser" 90 web -e '^RESULT: PASS$' -- \
      "$PY" "$E2E/camera_alert_check.py" --browser "$browser" --url "$WEB_URL" --out "$LOGS/alerts-$browser"
    row cancel_start_check "$browser" 300 web -e '^RESULT: PASS$' -- \
      "$PY" "$E2E/cancel_start_check.py" --browser "$browser" --url "$WEB_URL"
  done
  row watch_boot_check chrome 90 web -n app/models/birds_ar.json -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/watch_boot_check.py" --url "$WEB_URL" --photo "$BOOT_PHOTO"
  row coco_csp_check chrome 300 own -n app/models/coco/round34/model.json -n app/models/birds_ar.json -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/coco_csp_check.py" --app "$SCRATCH/own/app" --out "$LOGS/coco-csp"
  row world_species_offline_check chrome 300 web -n app/models/birds_ar.json -e '^RESULT: PASS$' -- \
    "$PY" "$E2E/world_species_offline_check.py" --url "$WEB_URL" --app "$APP" --photo "$BOOT_PHOTO"
  for browser in chromium webkit firefox; do
    row fit_check "${browser/chromium/chrome}" 2400 web -n e2e/clip.mp4 -n e2e/bird.png -e '^0 problems' -- \
      "$PY" "$E2E/fit_check.py" --url "$WEB_URL?diag" --media "$FIXTURES/e2e" --browsers "$browser"
  done
  row language_check chrome 2400 web -n e2e/clip.mp4 -n e2e/bird.png $YARD \
    -e 'Spanish left in English: 0, Spanish screens that differ from the base: 0' \
    -e '"layout problems": \[\]' -e '"page errors": \[\]' -e '"one video through both switches": true' -- \
    "$PY" "$E2E/language_check.py" --url "$WEB_URL" --base "http://127.0.0.1:$WEB_PORT/base/" --out "$SCRATCH/language" \
    --media "$FIXTURES/e2e" --photo "$FIXTURES/yard_sparrow.jpg"

  # The public site: what a visit keeps (the seconds before the bird, long visits, the empty tail, slow phones, species).
  for browser in chromium webkit; do
    row preroll_check "${browser/chromium/chrome}" 300 web $YARD -e 'saved visit: \{' -e 'errors: \[\]' -- \
      "$PY" "$E2E/preroll_check.py" $browser --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  done
  row visit_parts_check chrome 600 web $YARD $LIGHTWEIGHT -e '^SUMMARY .*"errors": \[\]' -- \
    "$PY" "$E2E/visit_parts_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  row visit_tail_check chrome 600 web $YARD $LIGHTWEIGHT -e '^SUMMARY ' -- \
    "$PY" "$E2E/visit_tail_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  row look_cost_check chrome 600 web $YARD -e '"mode": "480 no threshold", "median_ms": [0-9]' -- \
    "$PY" "$E2E/look_cost_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  for mode in replay video photos together; do
    row species_check:$mode chrome 600 web -n e2e/species/visit.mp4 -n app/models/birds_ar.json -e 'errors: \[\]|^PASS ' -- \
      "$PY" "$E2E/species_check.py" "$mode" --url "$WEB_URL" --fixtures "$FIXTURES/e2e/species"
  done
  row species_acceptance_check chrome 1800 web -n e2e/acceptance/sparrow2.jpg -n app/models/birds_ar.json -e '^RESULT: PASS' -- \
    "$PY" "$E2E/species_acceptance_check.py" "$WEB_URL" --fixtures "$FIXTURES/e2e/acceptance" --browsers chrome
  row two_step_check chrome 3600 web $TUNED -n e2e/two_step/ant.mp4 -n app/models/birds_ar.json -e '^RESULT: PASS' -- \
    "$PY" "$E2E/two_step_check.py" "$WEB_URL" --fixtures "$FIXTURES/e2e/two_step" --browsers chrome
  for browser in chromium webkit; do
    row watch_check "${browser/chromium/chrome}" 420 web $YARD $LIGHTWEIGHT -e 'Grabando|Recording' -e 'errors: \[\]' -- \
      "$PY" "$E2E/watch_check.py" $browser lightweight --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  done
  row sound_setting_check chrome 600 web $LIGHTWEIGHT -e '^RESULT: PASS' -- \
    "$PY" "$E2E/sound_setting_check.py" --url "$WEB_URL"
  row cover_photo_check chrome 420 web $YARD $MEDIUM -e 'saved visit\(s\): \[\{' -- \
    "$PY" "$E2E/cover_photo_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  row photo_recheck_check chrome 600 web $YARD $MEDIUM $TUNED -e '^RESULT: PASS' -- \
    "$PY" "$E2E/photo_recheck_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  row cover_from_video_check chrome 600 web $YARD $MEDIUM -e '^RESULT: PASS' -- \
    "$PY" "$E2E/cover_from_video_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  for sign in +1 -1; do
    row rotation_check:$sign chrome 300 web $YARD -e 'giro in the last reports: .* errors: \[\]' -e 'after vs before' -- \
      "$PY" "$E2E/rotation_check.py" chromium "${sign#+}" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  done
  row rotation_swing_check chrome 180 web -e 'flips while handled: 0 ' -- "$PY" "$E2E/rotation_swing_check.py" --url "$WEB_URL"
  row rotation_repair_check chrome 180 web -n turned_visit.mp4 -e 'rotationFixed: True' \
    -e "rotation = '' · converted = 1280,720" -- \
    "$PY" "$E2E/rotation_repair_check.py" --url "$WEB_URL" --video "$FIXTURES/turned_visit.mp4"
  # Marking the zone from anywhere over the camera view, and the clean frame sent with a box is the frame the box
  # belongs to (the check stands in for Multivista).
  row zone_marking_check chrome+webkit 900 web -- "$PY" "$E2E/zone_marking_check.py" --url "$WEB_URL"
  row clean_frame_check chrome 420 web -n e2e/two_step/sparrow2.jpg -n e2e/two_step/yard.jpg -- \
    "$PY" "$E2E/clean_frame_check.py" --url "$WEB_URL" --fixtures "$FIXTURES/e2e/two_step"

  # The public site: settings, finders, the photo tab, saving, updates.
  row pets_setting_check chrome 300 web -- "$PY" "$E2E/pets_setting_check.py" --url "$WEB_URL"
  row delete_saved_check chrome 120 web -e "after the 2nd tap, left in the app: \['false'\] · errors: \[\]" -- \
    "$PY" "$E2E/delete_saved_check.py" --url "$WEB_URL"
  row iphone_4k_default_check chrome 120 web -e 'Android: on after first load False' \
    -e 'iPhone .*: on after first load False .* after reload False · after turning it off and reloading True · errors \[\]' -- \
    "$PY" "$E2E/iphone_4k_default_check.py" --url "$WEB_URL"
  row iphone_4k_fallback_check chrome 180 web $YARD \
    -e 'after v82 False · after reload False · turned on by hand and reloaded True' -e '4K still on: False' -- \
    "$PY" "$E2E/iphone_4k_fallback_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  row settings_small_screen_check chrome 300 web -e '^verdict: ' -- "$PY" "$E2E/settings_small_screen_check.py" --url "$WEB_URL"
  row sharp_photos_notices_check chrome+webkit 900 web -e '^0 problems' -- \
    "$PY" "$E2E/sharp_photos_notices_check.py" --url "$WEB_URL"
  row identify_two_photos_check chrome 420 web $YARD $MEDIUM -n yard_empty.jpg -e 'two photos .* final: No encontré' -- \
    "$PY" "$E2E/identify_two_photos_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg" \
    --empty-photo "$FIXTURES/yard_empty.jpg"
  # The distant sparrows join when the fixtures hold them (tests/fixtures/sparrow_distances.py).
  local SPARROWS=(); [[ -f $FIXTURES/sparrow_distances/index.json ]] && SPARROWS=(--distances "$FIXTURES/sparrow_distances")
  row identify_finds_birds_check chrome 1500 web $YARD $TUNED -e '^RESULT [0-9]+/[0-9]+ PASS' -- \
    "$PY" "$E2E/identify_finds_birds_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg" "${SPARROWS[@]}"
  # No model's probability on any screen, in both languages (species, detections, the record threshold).
  for browser in chromium webkit; do
    row no_scores_on_screen_check "${browser/chromium/chrome}" 900 web $YARD -e '^RESULT: PASS' -- \
      "$PY" "$E2E/no_scores_on_screen_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg" \
      --browser "${browser/chromium/chrome}"
  done
  # Big and odd photos (tests/fixtures/big_photos.py), at a phone's size, in both engines.
  for browser in chromium webkit; do
    row identify_any_photo_check "${browser/chromium/chrome}" 1500 web $TUNED -n big_photos/index.json \
      -e '^RESULT [0-9]+/[0-9]+ PASS' -- \
      "$PY" "$E2E/identify_any_photo_check.py" --url "$WEB_URL" --photos "$FIXTURES/big_photos" --browser "$browser"
  done
  row settings_stats_layout_check chrome+webkit 300 web -e '^wk_land_stats ' -- \
    "$PY" "$E2E/settings_stats_layout_check.py" --url "$WEB_URL"
  row stats_charts_check chrome 180 web -e "^320 px .*\[\{'scroll': 0, 'overlaps': 0\}, \{'scroll': 0, 'overlaps': 0\}\]" \
    -e "^390 px .*\[\{'scroll': 0, 'overlaps': 0\}, \{'scroll': 0, 'overlaps': 0\}\]" -- \
    "$PY" "$E2E/stats_charts_check.py" --url "$WEB_URL"
  row clean_update_check chrome 420 web $TUNED -e 'finder still downloaded: True · version: Versi[oó]n v[0-9]+' -- \
    "$PY" "$E2E/clean_update_check.py" --url "$WEB_URL"
  row update_bytes_check chrome 600 own -e '^update: ' -e '^offline after the update: .*"index.html": [0-9]+' -- \
    "$PY" "$E2E/update_bytes_check.py" "$APP" --port "$SPARE_PORT"
  row photo_links_check chrome 420 web $YARD $MEDIUM -e 'inaturalist\.org/taxa/' -- \
    "$PY" "$E2E/photo_links_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  for browser in chromium webkit; do
    row finders_check "${browser/chromium/chrome}" 900 web $YARD $LIGHTWEIGHT $MEDIUM $PRECISE \
      -e "after reload: \{'chosen': 'precise', 'delete_buttons': 3" -e 'back to basic: basic' -e 'console errors: \[\]' -- \
      "$PY" "$E2E/finders_check.py" $browser --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  done
  row summary_species_check chrome 300 web -e "downloaded: \{'name': 'resumen_hornero-benteveo_" -e 'share sheet used: False' \
    -e 'errors: \[\]' -- "$PY" "$E2E/summary_species_check.py" --url "$WEB_URL"
  row fast_finder_name_check chrome+firefox 300 web -- "$PY" "$E2E/fast_finder_name_check.py" --url "$WEB_URL"
  row choose_to_save_check webkit+chrome 900 web -e '^RESULT: PASS' -- \
    "$PY" "$E2E/choose_to_save_check.py" --app "$APP" --media "$FIXTURES/e2e" --shots "$SCRATCH/choose_to_save"
  row release/toast_check chrome+webkit 240 web -e "^chromium 320x568 .*'buttonLines': 1, 'clipped': False" \
    -e "^webkit 320x568 .*'buttonLines': 1, 'clipped': False" -- "$PY" "$E2E/release/toast_check.py" --url "$WEB_URL"
  row screenshots_check chrome 600 web -n e2e/bird.png -e '^screens in ' -- \
    "$PY" "$E2E/screenshots_check.py" --url "$WEB_URL" --media "$FIXTURES/e2e"
  row webkit_video_memory_check webkit 600 web -- \
    "$PY" "$E2E/webkit_video_memory_check.py" --url "${WEB_URL}licencias.html" --profile "$PROFILES/webkit_video_memory"
  # Chrome only: Playwright's Linux WebKit ends the page on drawImage of a playing or seeked video element.
  row video_frames_check chrome 900 web -e '^RESULT [0-9]+/[0-9]+ PASS' -- \
    "$PY" "$E2E/video_frames_check.py" --url "$WEB_URL" --browser chromium
  row video_scan_check chrome 900 web $YARD -n yard_clip.y4m -n yard_empty.jpg -e '^RESULT [0-9]+/[0-9]+ PASS' -- \
    "$PY" "$E2E/video_scan_check.py" --url "$WEB_URL" --clip "$FIXTURES/yard_clip.y4m" \
    --photo "$FIXTURES/yard_empty.jpg" ${PERSON_FRAME:+--person-frame "$PERSON_FRAME"}
  row video_visits_check chrome 900 web $YARD -n yard_clip.y4m -e '^RESULT [0-9]+/[0-9]+ PASS' -- \
    "$PY" "$E2E/video_visits_check.py" --url "$WEB_URL" --clip "$FIXTURES/yard_clip.y4m"
  for browser in chrome webkit; do
    row finder_threads_check "$browser" 240 own -e '^RESULT: PASS$' -- \
      "$PY" "$E2E/finder_threads_check.py" --browser "$browser" --app "$SCRATCH/own/app"
    row public_site_guards_check $browser 600 web $PHONE_MEDIA -n app/test_media/tray_visit/f0001.jpg -- \
      "$PY" "$E2E/public_site_guards_check.py" $browser --url "$WEB_URL" --app "$APP" \
      --tray-visit "$FIXTURES/tray_visit.mp4" --profiles "$PROFILES"
  done

  # Soak checks, the ones that put Chrome on the real GPU, and the one that needs a private picture.
  for mode in hang lose; do
    optional $GPU "starts Chrome on the real GPU: pass --gpu" row stuck_look_check:$mode chrome 420 web $YARD -- \
      "$PY" "$E2E/stuck_look_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg" --mode $mode
  done
  optional $GPU "starts Chrome on the real GPU: pass --gpu" row finder_gpu_memory_check chrome 600 web $YARD -- \
    "$PY" "$E2E/finder_gpu_memory_check.py" --url "$WEB_URL" --photo "$FIXTURES/yard_sparrow.jpg"
  optional $HAS_PERSON "a private picture with a person: PERSON_FRAME=<jpg>" \
    row person_privacy_check chrome 3600 web $YARD $LIGHTWEIGHT -- "$PY" "$E2E/person_privacy_check.py" --url "$WEB_URL" \
    --photo "$FIXTURES/yard_sparrow.jpg" --person "$PERSON_FRAME" --out "$SCRATCH/person_privacy"

  # With no browser and no fixture: the rules of the tests' libraries and of the gates, in seconds.
  for path in "$REPO"/tests/unit/*_check.py; do
    check=${path##*/}; row "unit/${check%.py}" - 300 web -- "$PY" "$path"
  done
  row unit/check_app.test.mjs node 300 web -- node --test "$REPO"/tests/unit/*.test.mjs

  # Base and candidate side by side (only with --base): the equivalence checks D1 to D7, then the planted proof of
  # each on the base. Each serves both apps itself, one browser at a time. A difference the reviewed list
  # tests/checks/same/accepted_differences.json names is printed with its reason and does not count.
  if ((BASE_GIVEN)); then
    local ACCEPTED=(--allowed "$REPO/tests/checks/same/accepted_differences.json")
    local SIDES=(--base "$LANE/base" --candidate "$APP" --overlay "$FIXTURES/app" "${ACCEPTED[@]}")
    local ON_BASE=(--base "$LANE/base" --overlay "$FIXTURES/app")
    local CLIP=(--clip "$FIXTURES/yard_clip.y4m") MEDIA=(--media "$FIXTURES/e2e") PROFILES_DIR=(--profiles "$CARRIED_PROFILES")
    local WALK_MEDIA="-n e2e/clip.mp4 -n e2e/bird.png"
    local HAS_PROFILES=0 NEEDS_PROFILES="D7's carried profiles: CARRIED_PROFILES=<folder>"
    [[ -n $CARRIED_PROFILES && -d $CARRIED_PROFILES ]] && HAS_PROFILES=1
    row same/load_trace_check chrome 1200 web -- "$PY" "$EQUIVALENCE/load_trace_check.py" "${SIDES[@]}"
    row same/start_state_check chrome 1200 web -- "$PY" "$EQUIVALENCE/start_state_check.py" "${SIDES[@]}"
    row same/formats_check chrome 1800 web -n yard_clip.y4m -- "$PY" "$EQUIVALENCE/formats_check.py" "${SIDES[@]}" "${CLIP[@]}"
    row same/text_walk_check chrome 3600 web $WALK_MEDIA -- "$PY" "$EQUIVALENCE/text_walk_check.py" "${SIDES[@]}" "${MEDIA[@]}"
    for browser in chrome webkit firefox; do
      row same/computed_style_check $browser 3600 web $WALK_MEDIA -- \
        "$PY" "$EQUIVALENCE/computed_style_check.py" "${SIDES[@]}" "${MEDIA[@]}" --browsers $browser
    done
    row same/log_shapes_check chrome 3600 web -n yard_clip.y4m -- "$PY" "$EQUIVALENCE/log_shapes_check.py" "${SIDES[@]}" "${CLIP[@]}"
    optional $HAS_PROFILES "$NEEDS_PROFILES" row same/carried_profile_check chrome 3600 web -n "$CARRIED_PROFILES" -- \
      "$PY" "$EQUIVALENCE/carried_profile_check.py" "${SIDES[@]}" "${PROFILES_DIR[@]}"
    row same/load_trace_planted_check chrome 1800 web -- "$PY" "$EQUIVALENCE/load_trace_planted_check.py" "${ON_BASE[@]}"
    row same/start_state_planted_check chrome 1800 web -- "$PY" "$EQUIVALENCE/start_state_planted_check.py" "${ON_BASE[@]}"
    row same/formats_planted_check chrome 3600 web -n yard_clip.y4m -- \
      "$PY" "$EQUIVALENCE/formats_planted_check.py" "${ON_BASE[@]}" "${CLIP[@]}"
    row same/text_walk_planted_check chrome 3600 web $WALK_MEDIA -- \
      "$PY" "$EQUIVALENCE/text_walk_planted_check.py" "${ON_BASE[@]}" "${MEDIA[@]}"
    row same/computed_style_planted_check chrome 3600 web $WALK_MEDIA -- \
      "$PY" "$EQUIVALENCE/computed_style_planted_check.py" "${ON_BASE[@]}" "${MEDIA[@]}"
    row same/log_shapes_planted_check chrome 3600 web -n yard_clip.y4m -- \
      "$PY" "$EQUIVALENCE/log_shapes_planted_check.py" "${ON_BASE[@]}" "${CLIP[@]}"
    optional $HAS_PROFILES "$NEEDS_PROFILES" row same/carried_profile_planted_check chrome 3600 web -n "$CARRIED_PROFILES" -- \
      "$PY" "$EQUIVALENCE/carried_profile_planted_check.py" "${ON_BASE[@]}" "${PROFILES_DIR[@]}"
  fi

  # The update matrix (with --base or --old, when that release is older than the app): an update from it to the
  # app, on a plain host, in each browser. One browser at a time.
  if ((UPDATE_MATRIX)); then
    local MATRIX=("$PY" "$REPO/tests/checks/release/update_matrix_check.py" --old "$LANE/old" --new "$APP"
                  --work "$SCRATCH/update_matrix")
    [[ ! -f $FIXTURES/yard_sparrow.jpg ]] || MATRIX+=(--bird-picture "$FIXTURES/yard_sparrow.jpg")
    for browser in chrome firefox webkit; do
      row release/update_matrix_check:dated $browser 900 web -- "${MATRIX[@]}" --host dated --browser $browser
    done
    row release/update_matrix_check:dated-no-sw chrome 900 web -- \
      "${MATRIX[@]}" --host dated --browser chrome --no-service-worker
  fi

}

# ------------------------------------------------------------------------------------------------------- lanes
set_lane() {  # the folders, ports and addresses of lane $1 (in a listing: placeholders)
  LANE_NAME=lane$1; LANE=$WORK/$LANE_NAME
  APP=$LANE/app; HOME_DATA=$LANE/mv_out; SCRATCH=$LANE/tmp; PROFILES=$SCRATCH/profiles
  WEB_PORT=0; HOME_PORT=0; VIEWER_PORT=0; SPARE_PORT=0; OWN_PORT=0
  if ((!LIST && !DECLARE)); then
    claim_ports WEB_PORT; claim_ports HOME_PORT; claim_ports VIEWER_PORT; claim_ports SPARE_PORT
    claim_ports OWN_PORT 2   # for the checks that start a Multivista of their own (its app port, then its viewer port)
  fi
  WEB_URL=http://127.0.0.1:$WEB_PORT/app/      # the public site
  HOME_URL=https://127.0.0.1:$HOME_PORT/       # the app at home (Multivista serves it; / goes to /?diag)
  VIEWER_URL=https://127.0.0.1:$VIEWER_PORT/   # Multivista's viewer
}

close_lane() {
  give_turn
  [[ -x $LANE/srv.sh ]] && clear_site
  [[ -f $LANE/site.pid ]] && kill "$(cat "$LANE/site.pid")" 2>/dev/null
  ((KEEP)) || rm -rf "${LANE:?}"
}

run_lane() {
  set_lane "$1"
  trap close_lane EXIT; trap 'exit 143' INT TERM HUP
  mkdir -p "$SCRATCH"
  if [[ $BASE == "$SOURCE" ]]; then ln -sfn "$APP" "$LANE/base"; else cp -a "$BASE" "$LANE/base"; with_overlay "$LANE/base"; fi
  if [[ $OLD == "$BASE" ]]; then ln -sfn "$LANE/base" "$LANE/old"; else cp -a "$OLD" "$LANE/old"; with_overlay "$LANE/old"; fi
  write_home_server_script; copy_app "$APP"; start_public_site
  echo "$LANE_NAME: public site :$WEB_PORT · home :$HOME_PORT · viewer :$VIEWER_PORT"
  WAIT_FOR_TURN=0; ROW=0; checks   # first walk: every row nobody took yet, a heavy one only when its turn is free
  WAIT_FOR_TURN=1; ROW=0; checks   # second walk: the heavy rows that are left, each waiting for its turn
}

if ((LIST)); then set_lane 0; checks; exit 0; fi

for tool in ffmpeg ffprobe openssl curl ss timeout setsid column node; do command -v "$tool" > /dev/null || die "missing: $tool"; done
PY=$(command -v "$PY") && "$PY" -c 'import playwright' 2> /dev/null || die "no Playwright Python at ${PY:-the PY given} (set PY)"
[[ -z $SERVER || -f $SERVER ]] || die "no home server at $SERVER (set SERVER)"
[[ -n $FIXTURES && -d $FIXTURES ]] ||
  echo "no fixtures${FIXTURES:+ at $FIXTURES} (tests/fixtures/build_fixtures.sh, then FIXTURES=<folder>):" \
       "the checks that need them will be skipped" >&2
rm -rf "${WORK:?}"; mkdir -p "$LOGS" "$QUEUE" "$CLAIMS"; : > "$RESULTS"
(DECLARE=1; set_lane 0; ROW=0; checks)   # rows.tsv: the rows asked for, which the end of the run and the gate read
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1" \
  -keyout "$KEY" -out "$CERT" 2> /dev/null || die "openssl could not make the certificate"
[[ -z ${GST_PLUGIN_FEATURE_RANK:-} ]] || export GST_PLUGIN_FEATURE_RANK

echo "run $LABEL · app $SOURCE · $JOBS lane(s) · logs $LOGS · load $(cut -d' ' -f1-3 /proc/loadavg) · $("${MEMORY_GUARD[@]}" available) MB available"
trap 'kill $(jobs -p) 2>/dev/null; wait; release_ports; exit 130' INT TERM HUP
lanes=()
for ((lane = 1; lane <= JOBS; lane++)); do (run_lane "$lane") & lanes+=($!); done
watch_memory "${lanes[@]}"
wait
release_ports; rm -rf "${QUEUE:?}"
((KEEP)) || rm -f "${CERT:?}" "${KEY:?}"
record_unfinished

# ------------------------------------------------------------------------------------------------------ table
sort -n "$RESULTS" | cut -f2- > "$RESULTS.sorted" && mv "$RESULTS.sorted" "$RESULTS"
{ printf 'CHECK\tBROWSER\tRESULT\tSECONDS\tDETAIL\n'; cat "$RESULTS"; } | column -t -s $'\t' > "$WORK/table.txt"
echo; cat "$WORK/table.txt"; echo
count() { awk -F'\t' -v result="$1" '$3 == result' "$RESULTS" | wc -l; }
echo "$(wc -l < "$RESULTS") rows: $(count PASS) PASS, $(count FAIL) FAIL, $(count SKIP) SKIP, $(count STOPPED) STOPPED ·" \
  "$((SECONDS / 60)) min $((SECONDS % 60)) s · logs in $LOGS"
awk -F'\t' '$2 != "" {n++; load += $2; if ($2 > most) most = $2; if (least == "" || $3 < least) least = $3}
  END {if (n) printf "load (1 min) on average %.1f, at most %.1f · least memory available %d MB\n", load / n, most, least}' \
  "$WORK/samples.tsv"

# ------------------------------------------------------------------------------------------------------- gate
echo; "${GATE_COMPARER[@]}" "$RESULTS" | tee "$WORK/gate.txt"; gate=${PIPESTATUS[0]}
((gate == 3)) || exit "$gate"   # 3: no row of the gate was in this run
(($(count FAIL) + $(count STOPPED) == 0))
