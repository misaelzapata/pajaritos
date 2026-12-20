# AGENTS.md: working on Pajaritos

The rules for every change to this repository, by people and by coding agents. Read it before editing.
[README.md](README.md) says what each folder is; [CONTRIBUTING.md](CONTRIBUTING.md) how a change is proposed;
[docs/RELEASES.md](docs/RELEASES.md) how releases are made.

## Promises that always hold

1. **The app sends nothing on its own.** The web app on the public site fetches only its own files (same origin,
   GET), including the installer list when someone opens Downloads. After someone scans their home computer's code,
   the app can send requests to that computer over the direct mode's channel on the home network. Code that talks to a
   home computer runs only in home-network mode or for the computer whose code was scanned, and each such function
   checks that itself, not only its callers.
2. **No analytics, trackers, cookies, ads, third-party scripts, fonts or CDNs** in the app.
3. **Videos and photos leave without metadata** unless the person turned that off: every way out (share, folder,
   download, summary video) goes through the metadata stripping.
4. **People are never recorded**, and pets are not either while that setting is on (the default): a person or pet in
   view stops the recording and discards the clip in progress. The one exception is a test switch the home server can
   send, which lets one phone record even when it sees people, for at most three days, after asking.
5. **It works offline.** Every file the web app needs is listed in `app/sw.js` with its SHA-256.
6. **Nothing private enters git**: no notes, keys, tokens, home addresses or personal names. `tools/check_private.mjs`
   checks it; turn on its hook once per clone with `git config core.hooksPath .githooks`.

## The web app (`app/`)

- **No build step, package manager or framework**: the files are served as they are. `app/js/main.js` is the module
  entry; modules are grouped by subject under `app/js/`, stylesheets under `app/css/`, in the cascade order
  `index.html` links them ([docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).
- **Versions** ([docs/UPDATES.md](docs/UPDATES.md)): every change to `app/` is followed by
  `node tools/bump_version.mjs [vN]`, which writes the version in `sw.js` and `<html data-version>` and the SHA-256
  of every listed file, and then by gate S, `node tools/check_app.mjs`. Versions only go up. Test an update from the
  version the phones run (`tests/checks/release/update_matrix_check.py`, through `tests/run_all.sh --old`).
- **New bytes take a new path** for files in the shared cache (the models): a phone keeps a shared file by name.
- **Formatting**: Prettier with the root `.prettierrc`. `node tools/format_app.mjs` formats the JavaScript and HTML,
  adds each module's subject header and refreshes the hashes; stylesheets:
  `(cd tools && npx --no-install prettier --write '../app/css/*.css')`, then `bump_version` and gate S. The
  `sw.js` version line keeps its single quotes (`prettier-ignore`): phones and the home server read that exact text.
- **Never a `//` comment in the middle of a line that continues with code.**
- **Layout**: every button stays on one line and inside the screen from 320 px wide phones to desktops, in portrait
  and landscape; touch targets are at least 44 px. An element whose CSS sets `display` also gets
  `.thing[hidden] { display: none }`. Dialogs open and close only through `app/js/ui/dialogs.js`.
- **Phones run the app for hours**: add no work to the per-frame loop; do things on demand.

## Words and brand on screen

- The interface is Rioplatense Spanish with voseo («tocá», «mirá», «guardá») and English. Text a person reads lives
  in the language files (`app/locales/`), never inline in code.
  `node tools/check_texts.mjs` checks that both languages hold every text.
- The screen never says «pájaro» or «pájaros»: a bird is «pajarito» («el/un pajarito», «los pajaritos chiquitos»).
  «Ave» stays only where it names a species list or a model («Aves de Argentina»), describes
  what a model recognizes («reconoce las aves de Argentina») or names a group («aves de mar»). A species' own name
  is data and keeps its words («Pájaro campana»). English says «bird». `tests/unit/screen_wording.test.mjs` checks it.
- «Pajaritos» appears at most once per screen, the logo included; texts say «la app» when the app must be named. The
  logo A appears on the welcome only, drawn by the pixel rule (whole device pixels, nearest-neighbour sampling:
  `app/js/screens/brand-logo.js`). At night the
  action colour is #ffbe2e with #0d0d0d text, and "ok" is #8fd19e.

## Public text

Everything a person outside the project reads (the screens and the credits, this repository's documents, `docs/`,
the model cards and the landing page) describes the app, not the making of it:

- **What a reader needs**: what it is, what it does, how to use it, how well it works (measured results), its limits,
  its licences and its sources with their attribution. Clear, in order, complete, without filler.
- **No third person for whoever makes it** («the developer», «el desarrollador», «the author»): say what the app does.
- **No history of the work**: no story of what was tried, no dates of it, no training rounds. The app's «Novedades» is
  its changelog.
- **Nothing that points to a particular home, city or family**; the app's «Acerca de» keeps its maker's mark.
- **No number of species**: «las aves de Argentina», «the birds of Argentina». The species album counts what a family
  has seen.
- **No training recipe** (losses, learning rates, temperatures, schedules, sampling, relabelling); the sources, their
  licences and the evaluation stay.
- **Plain words**: no marketing adjectives; documents name the bird finders by their models (COCO-SSD, DEIM-N 480,
  DEIM-N 480 ajustado).

`node tools/check_wording.mjs` (part `texts` of `tests/run_checks.sh`) checks the part a pattern can see;
`tools/check_wording_allowlist.json` gives the reason each exception stays.

## Code, everywhere

- **English for everything technical**: identifiers, comments, file and folder names, log lines, test names, docs,
  commit messages. `node tools/check_spanish.mjs` checks the web app, `tools/`, `docs/` and `tests/`;
  `tools/check_spanish_allowlist.json` says why a name keeps a Spanish spelling (stored keys and file names that
  installed phones read).
- **One subject per file**, small enough to read in one sitting, with explicit imports; each piece of state is owned
  by one module.
- **Names say what a thing is; comments say why**, as neutral technical facts: no anecdotes, dates, people or device
  stories.
- **An ordered repository**: no stray files, logs or copies; tests named for their subject; one command for the
  checks, `tests/run_checks.sh`.
- **Dependencies** have permissive licences (MIT, Apache-2.0, BSD, CC BY, CC0) and are credited in
  `app/licencias.html` and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), with the full licence text in
  `app/licencias/`. Model weights under AGPL or GPL (for example Ultralytics YOLO) are not used.

## Models

The model files are not in git: `tools/fetch_models.sh` puts them in `app/models/` from the `models-N` releases that
`tools/models.lock` lists ([docs/RELEASES.md](docs/RELEASES.md)). A new or retrained model gets a new file name, a new
line in `tools/models.lock` and a new `models-N` release; the downloadable bird finders are listed with their SHA-256
in `app/models/buscadores.json`, and a file over 25 MiB is split in parts. Pajaritos licenses its species models and fine-tuned
bird finders under [CC BY-NC 4.0](LICENSE-MODELS). Keep each notice and the offline legal text with the model.

## Checks

- `tests/run_checks.sh` runs every check that needs no browser, part by part (`private web gate texts names
  landing`); CI runs the same parts.
- `tests/run_all.sh <app> <label> --jobs 1` runs the browser checks on a Linux computer with Chrome and Playwright,
  and judges its table against `tests/gate/rows.tsv`: gate T. `--base <app>` adds the equivalence checks (gate D),
  `--old <app>` the update matrix (gate U). Its large fixtures are built by `tests/fixtures/build_fixtures.sh`
  ([tests/fixtures/README.md](tests/fixtures/README.md)).
- A browser check in `tests/e2e/` is one subject per file and is a row of `tests/run_all.sh`; it takes every address,
  port and file it needs as an argument (none of a particular computer's folders, ports or recordings), and writes
  only to its arguments' folders or the temporary folder. What checks share lives in `tests/lib/`.
