#!/usr/bin/env bash
# Puts the model files that git does not hold into app/models/, as tools/models.lock lists them, checks each one's
# size and SHA-256, then runs gate S on app/.
#
#   tools/fetch_models.sh [--from <folder>] [--check]
#
#   --from <folder>  copy them from a folder that holds them under the same paths (app/ of another checkout, or its
#                    models/ folder); without it they are downloaded from this repository's GitHub releases
#   --check          change nothing; exit 1 when a file is missing or differs
#
# A file already in place with the listed bytes is kept. A download uses `gh release download` when gh is installed
# (it also reads a private repository with the token in GH_TOKEN), and plain HTTPS otherwise. PAJARITOS_REPOSITORY
# names another repository (default misaelzapata/pajaritos). PAJARITOS_MODELS_URL names a mirror of the releases
# instead, laid out as <url>/<release tag>/<asset name> (an https:// or file:// address), read with curl.
set -euo pipefail

REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
LOCK=$REPO/tools/models.lock
TARGET=$REPO/app
REPOSITORY=${PAJARITOS_REPOSITORY:-misaelzapata/pajaritos}
MIRROR=${PAJARITOS_MODELS_URL:-}

FROM=""; CHECK_ONLY=0
while (( $# )); do
  case $1 in
    --from) [[ $# -ge 2 && -d $2 ]] || { echo "fetch_models.sh: --from needs a folder" >&2; exit 2; }
            FROM=$(cd "$2" && pwd); shift 2 ;;
    --check) CHECK_ONLY=1; shift ;;
    -h|--help) awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "fetch_models.sh: unknown argument: $1" >&2; exit 2 ;;
  esac
done

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

sha256_of() {
  if command -v sha256sum > /dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}

# has_listed_bytes <file> <bytes> <sha256>
has_listed_bytes() {
  [[ -f $1 && $(wc -c < "$1" | tr -d ' ') == "$2" && $(sha256_of "$1") == "$3" ]]
}

# copy <from> <to>: a clone where the file system can make one, renamed into place only when whole
copy() {
  mkdir -p "$(dirname "$2")"
  if [[ $(uname) == Darwin ]]; then cp -c "$1" "$2.partial" 2> /dev/null || cp "$1" "$2.partial"
  else cp --reflink=auto "$1" "$2.partial"; fi
  mv -f "$2.partial" "$2"
}

# candidate <path> <release tag> [release asset name]: prints a local file that may be the one wanted, or fails
candidate() {
  local name=${3:-${1##*/}}
  if [[ -n $FROM ]]; then
    for file in "$FROM/$1" "$FROM/${1#models/}"; do [[ -f $file ]] && { echo "$file"; return 0; }; done
    return 1
  fi
  mkdir -p "$WORK/$2"
  if [[ -n $MIRROR ]]; then
    curl -fsSL -o "$WORK/$2/$name" "${MIRROR%/}/$2/$name"
  elif command -v gh > /dev/null; then
    gh release download "$2" --repo "$REPOSITORY" --pattern "$name" --dir "$WORK/$2" --clobber > /dev/null 2>&1
  else
    curl -fsSL -o "$WORK/$2/$name" "https://github.com/$REPOSITORY/releases/download/$2/$name"
  fi && [[ -f $WORK/$2/$name ]] && echo "$WORK/$2/$name"
}

failed=0; copied=0; kept=0
while read -r path bytes sha256 tag asset; do
  [[ -z $path || $path == \#* ]] && continue
  if [[ -n $asset && ! $asset =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]]; then
    echo "fetch_models.sh: invalid release asset for $path" >&2
    exit 1
  fi
  if has_listed_bytes "$TARGET/$path" "$bytes" "$sha256"; then kept=$((kept + 1)); continue; fi
  if (( CHECK_ONLY )); then echo "fetch_models.sh: $path is missing or differs" >&2; failed=1; continue; fi
  if file=$(candidate "$path" "$tag" "$asset") && has_listed_bytes "$file" "$bytes" "$sha256"; then
    copy "$file" "$TARGET/$path"; copied=$((copied + 1))
  else
    echo "fetch_models.sh: no source has $path with $bytes bytes and SHA-256 $sha256" >&2; failed=1
  fi
done < "$LOCK"

echo "fetch_models.sh: $copied files copied, $kept already there"
(( ! failed )) || exit 1
(( CHECK_ONLY )) || node "$REPO/tools/check_app.mjs" "$TARGET"
