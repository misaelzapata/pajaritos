#!/usr/bin/env bash
# Run only in the disposable visual-test container.
set -euo pipefail
python -m pip install --no-cache-dir playwright==1.55.0 Pillow==11.3.0 pixelmatch==0.3.0
python -m playwright install --with-deps --only-shell chromium
apt-get install -y --no-install-recommends ffmpeg
