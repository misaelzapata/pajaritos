# Pajaritos architecture

Pajaritos is a browser PWA served directly from `app/`. It has no runtime build step, framework or package
manager. In home-network mode the app uses the browser client modules under `app/js/multivista/` and
`app/js/protocol/`.

JavaScript, HTML and CSS use Prettier defaults with a 120-column print width, and each module and stylesheet starts
with a subject header. Screen text lives in keyed language files.

## Files and loading

```text
app/
  index.html                 markup, pre-paint setup, watchdog, modulepreloads
  css/*.css                  shared, watch, settings, visits, photo, dialogs, layout, language and welcome styles
  img/brand/, img/examples/  the logo renditions and the welcome's example photos
  js/main.js                 entry module, test hooks and ordered startup calls
  js/<subject>/*.js          declarations and explicit imports and exports
  locales/es.js, en.js        Spanish and English message data, keyed by English identifiers
  sw.js                      offline file hashes and complete-version updates
  lib/                       locally served inference runtimes
  models/                    bird finders, species models and their data
  *-worker.js                existing classic worker entry files
  licencias.html, licencias/ credits and license texts
```

The page applies its theme and language before paint. Its inline watchdog can recover a failed startup
without depending on the module graph. The page starts `js/main.js` with one module script and preloads its static dependencies. Settings, the
species album, photo identification and the tour load when opened. The service worker keeps their files available
offline.

The stylesheet links load `shared.css`, `watch.css`, `settings.css`, `visits.css`, `photo.css`, `dialogs.css`,
`layout.css`, `language.css` and `welcome.css` in that order. They retain the original rules and declarations, with
only the settings update row and three visit confirmation rules moved to their screens; `welcome.css` holds the
first-run page that replaced the welcome dialog. Their targets are independent of the rules
they cross; every other rule retains its order, including interleaved shared helpers. Statistics belong to the
settings screen; responsive layout and language overrides follow the screen rules. `sw.js` repeats the link order in
`STYLE_FILES` and saves every sheet
with its hash. Gate S checks the file set, link order and offline hashes.

Main explicitly imports the subject modules in plan order. Named imports resolve dependencies between
modules; function exports use declarations, and shared mutable bindings remain live imports. Reviewed
declaration initializers run as the graph evaluates. Startup effects run through the ordered `init...()`
calls in main, preserving the pre-cut order. Existing dependency cycles remain; the cut's evaluation proof
checks that synchronous loading does not read a binding before it is initialized.

At its original startup position, `initUpdateRule()` calls `initUpdate()`, which runs `guardVersions()`.
Automatic watch resumption and activation of a waiting version await `guardAgreed`. The last startup
initializer translates the page and marks it started for the watchdog.

## Module subjects

Paths in this table are relative to `app/js/`. The original cut emitted 95 files; text extraction adds three i18n modules and two locale tables; the data pass adds one storage migration module. The small test-hook
declarations remain in main, with access enabled only in Multivista mode.

| Path | Files | Responsibility |
| --- | ---: | --- |
| `core/` | 10 | DOM helpers, environment, device, timing, page version, geometry, diagnostics, TensorFlow setup and downloads that report their progress |
| `i18n/` | 6 | Messages, retained/static text, language switching, formatting, finder and species names |
| `ui/` | 9 | Dialog focus, tabs, notices, fullscreen controls, the storage migration's progress, and QR codes: their structure, writing them, and reading them from a square of modules or a camera's picture |
| `storage/` | 5 | Local keys, schema migration, IndexedDB, visit persistence and downloaded finder caches |
| `protocol/` | 1 | Multivista protocol helpers: the phone's name, its token and its requests |
| `state/` | 2 | Activity and settings state |
| `camera/` | 5 | Camera stream, frames, visit zone and arrival pictures |
| `motion/` | 2 | Small-frame reading and motion checks |
| `species/` | 8 | Species model, classification, distance, how common a species is, its reference photo, visit verdicts, the looks kept for a starting visit and Argentina's list for the species album |
| `finder/` | 4 | Built-in and ONNX finders, catalog and finder selection |
| `privacy/` | 3 | Marked spots, people/pet protection and fixed objects |
| `detection/` | 4 | Look locking, bird tracking, still spots and detection |
| `video/` | 3 | MP4/WebM handling and metadata removal |
| `visits/` | 6 | Visit information, stored video checks, repairs, history and free-space handling |
| `export/` | 5 | Saved state, sharing, batches, folder output and reel rendering |
| `photos/` | 5 | Visit photos, their crop, the cover's choice, photo rechecks and a cover from the video |
| `recording/` | 6 | The video bitrate, freeze monitoring, look pacing, end checks, finishing and recording |
| `multivista/` | 19 | Reports, pictures and the marks drawn on them, uploads, live view, home-server instructions, joining the home computer and scanning its code with the app's camera, the computer's own page (its QR and the phones' approval), the connection's state on screen, the connection modes this build carries, the direct mode's join link and the home it keeps, and in `transport/` what carries the requests to the computer: the same origin, or the direct mode's data channel (its session, its frames) |
| `screens/` | 29 | Watch overlays, the bird marker, the species album, the visit video's controls and its route, zone controls, the app's screens and dialogs, the species choice of a visit, the welcome with its logo and example photos, and the computer's own page |
| `track/` | 4 | A visit's looks and its route drawn over its video (docs/TRACK_DRAWING.md): geometry, painting and the bird's tag |
| `watch/` | 4 | Look region, camera changes, watch loop and watch session |
| `shell/` | 2 | Install prompt and updates |
| `main.js` | 1 | Imports, existing Multivista-only test hooks and startup order |

State stays at module scope with the functions that own its writes. Other modules use explicit imports and
the owning module's operations. Stored keys, record fields, request parameters and command values use an English
schema. Before any settings or visit reader starts, `storage/data-migration.js` converts the previous schema. Local preferences migrate before pre-paint reads them. Each visit and its patch
commit together in a separate transaction; copied Blob bytes protect WebKit's stored files. Per-record and global
schema markers make interruption retryable. Unknown fields survive, new fields win partial-migration conflicts,
and later starts also detect records or patches written by an older tab. No-op starts perform no writes.
An unreadable Blob or failed write leaves its source intact for a later start while the other values still move;
startup goes on, readers see what is left in the current schema (`currentVisit`), and the app's own repairs of
unreadable videos and a full device can reach it.

The IndexedDB database remains `pajaritos`, with the existing `clips` and `kv` stores. The shared and finder
caches gain English names (`pajaritos-files`, `pajaritos-finders`). While an original cache (`pajaritos-archivos`,
`pajaritos-buscadores`) exists, every start moves its entries one at a time, keeping a copy the new cache already
holds, and deletes it once emptied, so an update keeps one copy of each model and downloaded finder. An entry that
cannot move stays for the next start, and finder lookups and removals also read the original finder cache until
then. Finder catalog URLs and cache request paths remain asset identities: a downloaded finder's request names the
catalog file's id (`models/buscador/afinado-<hash>.onnx`); the catalog normalizes its selection IDs and fields
when loaded.
The home server accepts both phone schemas and includes both response spellings. Deploy that compatible server
before any phone starts v109.

## Texts

`locales/es.js` and `locales/en.js` export strict JSON objects with the same English message identifiers.
Spanish is the default and fallback. `i18n/i18n.js` imports both tables statically; `t(id, values)` renders named
placeholders and plural forms, using `Intl.PluralRules` and exact count forms where the existing zero wording
differs. Plain string values stay data; `msg(id, values)` explicitly marks a nested translated message.

Markup contains `{{message.id}}` tokens. The independent inline static-text entry fills text nodes and text
attributes before revealing either language, without changing the markup's element structure. It imports only
the text renderer and locale data, so other modules can fail without preventing static text from loading.
`showText` retains live messages through a WeakMap; language changes redraw connected bindings and the existing
screen lists. The startup watchdog independently loads a locale and keeps its recovery button available even
if that load fails. It does not depend on the main module graph.

Species names, finder catalog names and descriptions, language names, shared units, saved file names, stored keys
and sent values remain data. Their display boundaries select message identifiers while the data migration separately defines storage and phone protocol names. Diagnostic log lines are English; the home server reads them and the Spanish lines of earlier releases alike. `spanishText`
preserves the existing error messages, which screens also show and a log line may quote, and the labels drawn on
diagnostic pictures.
Worker error strings remain part of their existing messages. The manifest and credits remain bilingual documents
with text in place, as the extraction design specifies. The historical Spanish-only rename notice is still
omitted from English release notes; both tables contain its text.

`node tools/check_texts.mjs` renders every message in both languages and rejects missing or unused keys,
different placeholders and plural forms, and source text passed directly to translation helpers. Its optional
`--before <app> --map <mapping.json>` comparison checks the texts against an earlier dictionary and static
page wording. `tests/unit/check_texts.test.mjs` plants the failures it must find.

## Offline versions and checks

The service worker lists saved files as path/SHA-256 pairs, including every generated module. It installs a
complete version and checks its bytes before saving the page. An installed update waits until the page asks
and all open pages agree that they are idle. [UPDATES.md](UPDATES.md) describes the protocol and recovery paths.

`node tools/bump_version.mjs [vN]` writes version metadata and refreshes hashes;
`node tools/check_app.mjs` checks the offline lists, versions, module syntax, linkage, preload links and other
static rules. `node tools/format_app.mjs` formats the app's JavaScript and HTML with Prettier and refreshes the
offline hashes; the subject table above describes the files.

The public app reads only its own files, including the installer availability list when someone opens Downloads.
Communication with a home computer is enabled only in home-network mode or, in the direct mode, with the computer whose
code the person scanned.
People/pet detection, metadata removal and model licensing remain the existing behavior described in
[AGENTS.md](../AGENTS.md). The app's checks run through `tests/run_all.sh`; browser work runs on Linux.
