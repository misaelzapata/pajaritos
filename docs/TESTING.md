# Testing inventory

This inventory maps the web app and the landing Worker to their automated checks.
Fixtures use synthetic data.

## Run the checks

`tests/run_checks.sh` is the entry point for checks that need no browser or phone. Pass the parts for the web app,
repository checks and Workers as arguments.

| Part | Checks |
| --- | --- |
| `private` | Tracked private material: `tools/check_private.mjs` |
| `web` | `tests/unit/*.test.mjs`, Python unit checks |
| `gate` | Gate S: app files, model completeness and SHA-256 hashes |
| `texts` | Both languages contain every screen message |
| `names` | English technical names, including documentation and tests |
| `landing` | Landing Worker tests in the Workers runtime |

```sh
tests/run_checks.sh names private gate web texts landing
```

Use Node 24. Gate S needs the model files from `tools/fetch_models.sh`. The Workers suites use their local test runtimes.
The default web run reports two known exclusions. Direct joining and the request helper each make a request
in public mode. Run the unchanged assertions with:

```sh
PAJARITOS_TEST_KNOWN_FAILURES=1 node --test tests/unit/public_network_guards.test.mjs
```

The browser runner needs Linux, Chrome and Playwright. It gives each check its lane's addresses, ports and files:

```sh
tests/run_all.sh app coverage --jobs 1
tests/run_all.sh app welcome --jobs 1 --only welcome_journey_check
```

`tests/gate/rows.tsv` judges the runner's rows: gate T for browser checks, D for equivalence with `--base APP`,
and U for the update matrix with `--old APP`. The welcome row is `welcome_journey_check`, browser `chrome`,
rule `pass`; it runs with `--url` and `--app` and must print `RESULT: PASS`. Its first-run contexts cover Spanish
and English, tour Back/Escape, every public tab, reload, skip and camera permission refusal. It needs no media
fixture. Checks needing media use `tests/fixtures/build_fixtures.sh`; see `tests/fixtures/README.md`.

## Web application

Paths are relative to `tests/` unless specified.

| Journey or rule | Coverage | Test |
| --- | --- | --- |
| Welcome, skip, guided tour, no initial camera permission, four tabs, reload and both languages | Covered | `e2e/welcome_journey_check.py`, registered in `run_all.sh` and gate T |
| Start/watch/stop, camera/photo screens, settings, language/theme and finder choices | Covered | `e2e/watch_check.py`, `finders_check.py`, `language_check.py` |
| Silent rear-camera Full HD default; explicit 4K/60 fps; exact device choice; removed-device recovery and permission refusal | Covered | `unit/camera_requests.test.mjs` |
| Person/pet blocker classification, pet-setting independence, home-only override and blocker deadlines | Covered | `unit/people_guard.test.mjs` |
| A privacy blocker stops/discards the recording, including pet scenarios | Covered | `e2e/person_privacy_check.py`, `pets_setting_check.py` |
| Pre-roll requires clean full-frame evidence for motion and rejects stopped-recorder/wrong-stream/rotation/blocker evidence | Covered | `unit/preroll_privacy.test.mjs` |
| Pre-roll species, tails, splitting, freezing, inference stalls and bounded processing | Covered | `unit/preroll_looks.test.mjs`, `e2e/preroll_check.py`, `visit_tail_check.py`, `visit_parts_check.py`, `stuck_look_check.py` |
| Public mode blocks uploads, frame/shot/log entry points, report setup, polling and queued callbacks. Direct joining and the request helper are the known exclusions above | Covered | `unit/public_network_guards.test.mjs` |
| MP4 timestamp versions, nested metadata boxes, split recorder chunks, WebM metadata, original bytes and opt-out | Covered | `unit/metadata_exports.test.mjs` |
| Photo/video share, folder, download and species summary output paths | Covered | `e2e/choose_to_save_check.py`, `summary_species_check.py` |
| Stored visits survive reload/restart; playback, safe deletion, photos and recovered recordings | Covered | `e2e/delete_saved_check.py`, `photo_links_check.py` |
| Species identification, crop ordering, two-stage finder and feeder zone | Covered | `e2e/species_check.py`, `species_acceptance_check.py`, `two_step_check.py`, `zone_marking_check.py` |
| Offline file list and SHA-256 integrity | Covered | `unit/offline_list_check.py`, `unit/check_app.test.mjs`, `unit/bump_version.test.mjs`, `../tools/check_app.mjs` |
| Real service worker validates bytes, reuses matching cache, rejects incomplete/unchanged-version release, serves offline | Covered | `unit/offline_worker.test.mjs` |
| Offline activation preserves downloaded finders and unrelated caches; home/API requests bypass interception | Covered | `unit/offline_worker.test.mjs` |
| Update requires every app page idle; busy, silent, malformed and null replies refuse activation | Covered | `unit/update_consent.test.mjs` |
| Release switching, rollback, busy/touched pages, recording, old workers and offline update | Covered | `checks/release/update_matrix_check.py` (gate U) |
| Downloaded model cache migration and progress | Covered | `unit/finder_cache_update.test.mjs`, `fetch_progress.test.mjs` |
| Narrow/landscape layout, dialogs, language and photos fit | Covered | `e2e/fit_check.py`, `language_check.py`, `screenshots_check.py` |

The service-worker tests execute the real worker with synthetic Cache/Client/MessageChannel implementations.
The welcome browser context blocks service workers and permits only same-origin GET requests. Each journey fails if
the app attempts any other request.

## Landing page

Paths are under `landing/worker/test/`.

| Journey or rule | Coverage | Test |
| --- | --- | --- |
| Spanish/English page, hero/form, promises, credits, CSP and static routes | Covered | `site.test.js`, `signup-form.test.js` |
| `POST /api/signup`: validation, honeypot, duplicate, hashed-IP rate limit and no-JS success/invalid redirects | Covered | `signup.test.js` |
| Unsupported signup methods cannot subscribe | Covered | `signup-methods.test.js` |
| Storage error followed by retry, failed notification persistence, deduplication and bilingual no-JS busy/error | Covered | `signup-recovery.test.js` |
| Actual form script: pending button, status/focus, network retry, unknown response and success hiding | Covered | `signup-screen.test.js` |
| Analytics event omits email and retains choice/language | Covered | `signup-screen.test.js` |
| Owner notice includes submitted fields; request logs omit email/IP | Covered | `owner-notice.test.js`, `request-log.test.js` |
| The retired test copy's /_/dev/ addresses redirect to the same file under /app/, with no password | Covered | `app.test.js`, `moved-addresses.test.js` |

The landing form script is executed with synthetic DOM/form doubles. Browser rendering at 320 px, landscape,
keyboard layout and external analytics behavior still need browser acceptance. The application's no-analytics
promise is distinct from the landing site's existing analytics policy; no test makes external analytics calls.

## Review tools

The browser review tools produce screenshots and measurements from synthetic media. Run them with Playwright
and Chrome. The contact sheet tool needs Pillow.

| Tool | Inputs and output |
| --- | --- |
| `tests/qa/web/app_walk.py` | `--url URL --media DIR --out DIR`; public screens, seeded visits, screenshots and measures |
| `tests/qa/web/contact_sheet.py` | `--out FILE --height N`, optional `--columns N`, then picture files |
| `tests/qa/web/page_measures.js` | Shared browser measurement helper |
