# Release checks

Browser checks of what a release changes for the phones. `tests/run_all.sh` runs each of them as a row of its table,
against a copy of the app; none needs anything outside that run.

| Script | What it checks |
|---|---|
| `toast_check.py` | the update notice's button fits on iPhone-size screens (WebKit and Chromium) |

The update itself (a phone on the release the phones run, moving to the candidate) is
`tests/checks/release/update_matrix_check.py`, which `tests/run_all.sh --old <release>` runs.
