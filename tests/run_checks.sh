#!/usr/bin/env bash
# Every check that needs no browser and no phone, for every part of the repository, with one table at the end:
#
#   tests/run_checks.sh [part ...]       parts: private web gate texts names landing
#                                        (all of them by default, in that order)
#   tests/run_checks.sh qr-scanner     explicit Linux browser check, including scanner fit/screenshots
#   tests/run_checks.sh phone-address    explicit Linux Chromium/WebKit navigation and address-bar evidence
#
#   private   tools/check_private.mjs: no private notes, secret files, keys or tokens are tracked
#   web       the web app's unit tests (Node) and the rules of the browser checks
#   gate      gate S, tools/check_app.mjs, on app/ (with the model files tools/fetch_models.sh puts in place)
#   texts     tools/check_texts.mjs: both languages hold every on-screen text; tools/check_wording.mjs: the public
#             text's words (AGENTS.md, «Public text»)
#   names     tools/check_spanish.mjs: technical names in app/, tools/, docs/ and tests/ are English
#   landing   the landing page's Worker (landing/worker): its tests in the Workers runtime
#
# The development repository adds its own parts from tests/private_apps_checks.sh when it holds that file.
# A part with missing prerequisites is skipped and says why. The browser checks are tests/run_all.sh, on a
# Linux computer with Chrome and Playwright.
# It ends with status 1 when a part failed, else 0.
set -uo pipefail

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ALL=(private web gate texts names landing)
PRIVATE_PARTS=$REPO/tests/private_apps_checks.sh
if [[ -f $PRIVATE_PARTS ]]; then
  source "$PRIVATE_PARTS"
  ALL+=("${PRIVATE_APP_PARTS[@]}")
fi
if (( $# )); then PARTS=("$@"); else PARTS=("${ALL[@]}"); fi
LOGS=$(mktemp -d)
RESULTS=()
failed=0

say() { printf '%s\n' "$*"; }

# run_part <part>: runs check_<part> with its output in its log; records PASS, FAIL or SKIP and the time
run_part() {
  local part=$1 start status
  start=$(date +%s)
  say "== $part"
  ( set -e; cd "$REPO"; "check_$part" ) > "$LOGS/$part.log" 2>&1
  status=$?
  local seconds=$(( $(date +%s) - start ))
  if (( status == 3 )); then
    RESULTS+=("$(printf '%-8s SKIP %5ss  %s' "$part" "$seconds" "$(tail -n 1 "$LOGS/$part.log")")")
  elif (( status == 0 )); then
    RESULTS+=("$(printf '%-8s PASS %5ss' "$part" "$seconds")")
  else
    failed=1
    RESULTS+=("$(printf '%-8s FAIL %5ss  log: %s' "$part" "$seconds" "$LOGS/$part.log")")
    tail -n 30 "$LOGS/$part.log"
  fi
}

skip() { echo "skipped: $*"; exit 3; }
needs() { command -v "$1" > /dev/null || skip "$1 is not installed"; }
quiet() { nice -n 10 "$@"; }
# the parsers tools/check_texts.mjs and tools/check_spanish.mjs import (tools/package.json), for every part that runs one
tool_packages() { [[ -d tools/node_modules ]] || (cd tools && quiet npm ci --no-audit --no-fund); }

check_private() { quiet node tools/check_private.mjs; }

check_web() {
  tool_packages
  quiet node --test tests/unit/*.test.mjs
  local check
  for check in tests/unit/*_check.py; do
    echo "-- $check"
    quiet python3 -I "$check"
  done
}

check_gate() {
  tools/fetch_models.sh --check > /dev/null 2>&1 || skip "the model files are not in app/models: tools/fetch_models.sh"
  quiet node tools/check_app.mjs
}

check_texts() {
  tool_packages
  quiet node tools/check_texts.mjs app
  quiet node tools/check_wording.mjs
}

check_names() {
  tool_packages
  quiet node tools/check_spanish.mjs
}

# Browser verification is explicit so the default non-browser checks stay lightweight.
check_qr-scanner() {
  [[ $(uname) == Linux ]] || skip "QR camera/browser checks run on the Linux PC"
  needs ffmpeg
  needs flock
  local browser_python=${PLAYWRIGHT_PY:-${PY:-python3}} qr_out browser_name
  "$browser_python" -c 'import playwright.sync_api' || skip "Playwright Python: PLAYWRIGHT_PY=<python>"
  [[ -n ${GST_PLUGIN_FEATURE_RANK:-} ]] || skip "WebKit GStreamer ranks: GST_PLUGIN_FEATURE_RANK"
  qr_out=${QR_SCANNER_OUT:-$(mktemp -d /tmp/pajaritos-qr-scanner.XXXXXX)}
  for browser_name in chrome webkit; do
    flock /tmp/pajaritos-e2e.lock nice -n 10 "$browser_python" tests/e2e/qr_scanner_check.py \
      --app "$REPO/app" --browser "$browser_name" --fit --out "$qr_out/$browser_name"
  done
  say "QR scanner evidence: $qr_out"
}

# The phone route crosses the viewer and the saved direct session, so this explicit part needs real browsers.
check_phone-address() {
  [[ $(uname) == Linux ]] || skip "phone-address browser checks run on the Linux PC"
  needs ffmpeg
  needs xvfb-run
  [[ -x ${MULTIVISTA_ENGINE:-} ]] || skip "set MULTIVISTA_ENGINE to the isolated test engine binary"
  [[ -n ${GST_PLUGIN_FEATURE_RANK:-} ]] || skip "set GST_PLUGIN_FEATURE_RANK for WebKit's software decoders"
  local browser_python=${PLAYWRIGHT_PY:-${PY:-python3}} browser_name executable
  local address_out=${PHONE_ADDRESS_OUT:-$(mktemp -d)}
  local options
  "$browser_python" -c 'import playwright.sync_api, PIL' || skip "Playwright Python: PLAYWRIGHT_PY=<python>"
  for browser_name in chromium webkit; do
    options=()
    if [[ $browser_name == chromium ]]; then executable=${PHONE_ADDRESS_CHROMIUM_EXE:-};
    else executable=${PHONE_ADDRESS_WEBKIT_EXE:-}; fi
    [[ -z $executable ]] || options+=(--browser-executable "$executable")
    quiet xvfb-run -a -s '-screen 0 1600x1100x24' "$browser_python" -I tests/e2e/phone_address_check.py \
      --engine "$MULTIVISTA_ENGINE" --app "$REPO/app" --browser "$browser_name" \
      --work "${TMPDIR:-/tmp}" --screenshots "$address_out/$browser_name" "${options[@]}"
  done
  say "Phone-address evidence: $address_out"
}

check_landing() {
  cd landing/worker
  [[ -d node_modules ]] || quiet npm ci --no-audit --no-fund
  quiet npm test
}

for part in "${PARTS[@]}"; do
  declare -F "check_$part" > /dev/null || { echo "run_checks.sh: no part $part (parts: ${ALL[*]})" >&2; exit 2; }
done
for part in "${PARTS[@]}"; do run_part "$part"; done

say ""
say "part     result  time"
printf '%s\n' "${RESULTS[@]}"
exit "$failed"
