# Releases

Pajaritos lives in one repository, `misaelzapata/pajaritos`. The web app, its models and the landing page are built
and released from it. This document says what each release is, where the models come from and what never enters git.

## The repository

| Path | What | Released as |
| --- | --- | --- |
| `app/` | the web app (PWA): no build step, served as it is | `web-vN`, deployed to the site |
| `landing/` | the landing page at `pajaritos.app`, a Cloudflare Worker and its static site | deployed |
| `tools/` | the repository's tools: version bumps, gate S, the names, texts and private-material checks, the model fetcher | — |
| `tests/` | the checks: `run_checks.sh` (everything without a browser), `run_all.sh` (the browser checks, on Linux), `unit/`, `checks/`, `e2e/`, `gate/`, `lib/`, `fixtures/` | — |
| `docs/` | the web app's architecture, its update rule, and this document | — |
| `models/` | the models' public names (`names.json`) and links to their cards on Hugging Face | Hugging Face |

`main` holds what is released. Work happens on short branches that come back to `main` through pull requests, each
checked by `.github/workflows/checks.yml`, which runs the parts of `tests/run_checks.sh`.

## Versions

- **The web app** is `vMAJOR.MINOR.PATCH`, with `-rc.N` for release candidate N: `app/sw.js`
  (`const VERSION = 'pajaritos-v1.0.0-rc.1'`) and `<html data-version="v1.0.0-rc.1">`, written by
  `node tools/bump_version.mjs v1.0.0-rc.1` with the SHA-256 of every file. People read it as «1.0 RC1», «1.0»,
  «1.0.1». Versions only go up; a release is taken back with a higher number and the older code
  ([UPDATES.md](UPDATES.md)). A candidate comes before its final: `v1.0.0-rc.1` < `v1.0.0-rc.2` < `v1.0.0` < `v1.0.1`.
- **The first numbering**, up to `v150.7`, was `vN`, and `vN.M` for revision M of release N, shown to people as `vN`.
  Every name of the current numbering is newer than every name of the first (`app/js/core/version-name.js` orders
  both), so phones, home computers and caches of v150 update to v1.0.0-rc.1.
- **The models** are `models-N` releases that never change once published.
- **The landing page** is deployed from a released commit; it has no version of its own.

## Tags and releases

| Tag | Kind | What it holds | Made by |
| --- | --- | --- | --- |
| `web-vN-rc.M` | pre-release | a zip of `app/` without the models | a release script, every hour, from `main` |
| `web-vN` | release | the same zip; the site is deployed from this commit | by hand (below) |
| `models-N` | release | the model files git does not hold | by hand, once per new model file (below) |

## The models

The [Argentina model registry](MODELS.md) lists the files, their hashes and measured results.

GitHub releases named `models-N` hold the model files. Pajaritos’ species models and fine-tuned finders are
licensed under [CC BY-NC 4.0](../LICENSE-MODELS). The base models retain their original licences.

[`tools/models.lock`](../tools/models.lock) records each app path, byte count, SHA-256, release tag and optional
asset name. Without an explicit asset name, the download uses the last component of the app path.
`tools/fetch_models.sh` verifies each download, installs it under `app/models/` and runs gate S.
Use `--from <folder>` to copy the files from another checkout.

The next release uses the model repository name and version. Each model includes a `.LICENSE.txt` notice.

| Release asset | Installed path under `app/models/` |
| --- | --- |
| `bird-species-ar-v5.onnx` | `birds_ar_v5.onnx` |
| `bird-species-ar-v5.json` | `birds_ar.json` |
| `bird-species-us-v6.onnx` and `bird-species-us-v6.json` | `bird-species-us-v6.onnx` and `bird-species-us.json` |
| `bird-species-uk-v5.onnx` and `bird-species-uk-v5.json` | `bird-species-uk-v5.onnx` and `bird-species-uk.json` |
| `bird-species-jp-v5.onnx` and `bird-species-jp-v5.json` | `bird-species-jp-v5.onnx` and `bird-species-jp.json` |
| `bird-finder-deim-n-480-v1.onnx` | `buscador/deim-n-480-afinado-q150.onnx` |
| `bird-finder-ssdlite-v1-model.json` | `coco/round34/model.json` |
| `bird-finder-ssdlite-v1-group1-shard1of5` through `…5of5` | `coco/round34/group1-shard1of5` through `…5of5` |

Keep published assets immutable. For new weights, use a new app path and release tag, update the lock and run
`node tools/bump_version.mjs vN`. Publish the assets before the lock reaches `main`.
Google’s AIY Birds model (`app/models/aves.tflite`, Apache-2.0) stays in git.

A mirror of the releases, or a folder laid out as `<release tag>/<asset name>`, stands in for GitHub:
`PAJARITOS_MODELS_URL=file:///path/to/mirror tools/fetch_models.sh` (or an `https://` address).

## What stays private

Nothing private is in git, and nothing in git points at it:

- **Notes and training material** (working notes, the training notebooks, the dataset and training scripts,
  reports made from a home's own visits) are kept outside the repository, in a folder `.gitignore` keeps out.
- **The training data and runs** stay on the training computer.
- **Secrets** stay in their services: Cloudflare (Worker secrets, `wrangler secret put`) and GitHub tokens from
  `gh auth token`.

The guard is [`tools/check_private.mjs`](../tools/check_private.mjs): it refuses the notes folder, environment files,
Wrangler's `.dev.vars`, key stores, private keys, tokens and paths into the notes, plus the patterns a clone keeps
outside git in `.git/info/private-patterns` (names, addresses and paths that must not be published, which therefore
cannot be listed in a published file). It runs as the pre-commit hook (`git config core.hooksPath .githooks`), as the
`private` part of `tests/run_checks.sh`, in CI, and as a unit test.

## The public history

The public repository's history has one commit per release, dated when its release was made. The first is
«Pajaritos: first public release»; each later one is named for its version, with its Novedades in English in the
message. Each commit is made from the private development repository: its tree without what is never published,
checked by the private-material guard, a strict scan for addresses, home folders and secrets, and a check that the
top-level documents' links resolve. Each release's commit builds on the one before, so the public history is never
rewritten. The history before the first commit stays in the private development repository.

## Making a release

1. `tests/run_checks.sh` passes, and `tests/run_all.sh` on the Linux test computer passes the gate's rows
   (`--old <the release the phones run>` for the update matrix).
2. `node tools/bump_version.mjs vN` and gate S, in the commit that becomes the release.
3. Tag and publish the web release: `gh release create web-vN --target <commit> --title "Pajaritos web vN" --notes-file
   <notes>` with the zip of `app/` the pre-releases hold; deploy the site from that commit.
