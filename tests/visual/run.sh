#!/usr/bin/env bash
# Use the same Debian userspace, browser build and fonts on Linux and hosted runners.
set -euo pipefail
out=${1:?output directory}
mkdir -p "$out"
options=()
if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  options+=(-e CI=true -e GITHUB_ACTIONS=true -e PAJARITOS_CI_MEMORY_PROFILE=isolated)
fi
docker run --rm --shm-size=1g --workdir /src \
  -v "$PWD:/src:ro" -v "$(realpath "$out"):/out" "${options[@]}" \
  -e TMPDIR=/dev/shm -e PLAYWRIGHT_BROWSERS_PATH=/out/browsers \
  python:3.12-slim-bookworm@sha256:782412e85d0f0984994c290652577d4018aff08145c85b262bb63dc0c7522254 \
  bash -ec 'bash tests/visual/install.sh && python -u tests/visual/check.py --out /out/diffs "$@"' bash "${@:2}"
