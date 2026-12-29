# Updates: how a phone moves from one version of the app to the next

**A version is a set of files, listed with the SHA-256 of each in `app/sw.js`. A phone shows a page only with the
files of that page's version, and moves to the next version only when every required file of it is on the phone, checked
byte for byte, and no page of the app is busy.**

The code is `app/sw.js` and `app/js/shell/update.js`, called by `app/js/main.js`, with the independent watchdog
script (`startup-watchdog`) in the page's head. `app/js/core/version.js` reads the page's `data-version` attribute.

## Making a release

1. Change the app.
2. `node tools/bump_version.mjs v1.0.0` writes the new name in `sw.js` (`const VERSION = 'pajaritos-v1.0.0'`, this
   exact shape: older pages, Multivista and the tests read it as text) and in `<html data-version="v1.0.0">`, and the
   SHA-256 of every file the lists of `sw.js` name. With no number it writes the hashes again. A lower number is
   refused.
3. `node tools/check_app.mjs` must pass. Rule 9: `sw.js` and `<html data-version>` name the same version. Rule 8:
   every listed file is in the folder with its listed bytes, and every file of the folder is listed or is on the
   written list of files not saved on purpose (`tools/check_app/rules/offline_files.mjs`). A file whose bytes are not
   the listed ones makes every phone refuse the version, so a hash is never written by hand.
4. On the home server, the release is put in a folder of its own, whole, and one link is switched to it.

**Names.** A build is `vMAJOR.MINOR.PATCH`, with `-rc.N` for release candidate N (`v1.0.0-rc.1`): the service
worker, its cache (`pajaritos-v1.0.0-rc.1`), the page's `data-version`, the published code folder
(`/app/v1.0.0-rc.1/`), the logs and the diagnostics carry that whole name. People read «1.0 RC1» in Settings. A
candidate comes before its final and the numbers order as numbers: v1.0.0-rc.1 < v1.0.0-rc.2 < v1.0.0 < v1.0.1 <
v1.10.0 (`app/js/core/version-name.js`; `tools/version_name.mjs` reads it). The release notes are keyed by MAJOR.MINOR:
a phone that updates to a later candidate or a patch sees the 1.0 entry once more, with the lines it added, and the
installers of a build stay valid for the later builds of its release.

**The first numbering** (up to v150.7) named a build `vN`, and a changed published release `vN.M`, revision M of
release N, shown as `vN`; both parts ordered as numbers (v149.10 > v149.9 > v149). Every name of the current
numbering is newer than every name of the first. Pages, workers and engines of the first numbering cannot read a
name like v1.0.0-rc.1, and treat it as a name they do not know: a worker of v150 still finds the page's version
changed and updates, a page of v150 still takes the new worker over and reloads into it, and the release notes keep
their markers under new keys (`pajaritos-seen-build`, `pajaritos-notes-build`) so that a v150 tab left open does not
roll them back.

**A name is never used for two builds.** A phone names its cache after the build. If it holds a build and the site
serves other files under the same name, the install is refused on the phone (`saveVersion` in `sw.js`: «already
saved with another page») and the phone keeps the old build until a higher name is published. The site builder
refuses such a build before it is deployed ([landing/README.md](../landing/README.md#keeping-open-pages-on-their-original-release)).

**Versions only go up.** Taking a release back is a new, higher number with the older code. An older tree is never
put back in place: a host that answers by date would call its files unchanged, and a phone would keep the newer ones
or mix the two.

Add new required files to `CORE` in `sw.js`. Optional species packages have separate lists. Keep the Argentine
files in `ARGENTINA`, the other regional files in `REGIONAL` and the world files in `WORLD`. Each entry pairs the
path with a 64-digit hexadecimal value that the version tool replaces with the file’s SHA-256.

## Published module addresses

An existing page can run briefly under the next worker. If that page opens Settings for the first time,
its new imports must link against the translations it already has in memory. The [site build](../landing/README.md#keeping-open-pages-on-their-original-release)
puts the entry point and every relative module, including locales and the two engine protocol scripts, under
the page’s release directory. CSS and the classic workers move with them. The site builder adjusts the
paths back to the shared runtime, image and model files. It computes the final page and file hashes and
the policy for inline scripts from the published bytes. Direct source hosting keeps the existing paths.

The online Multivista viewer loads its own modules alongside the phone's in that release directory.
Its entry page, artwork and service worker retain their addresses. The site build records the hashes of
both sets of modules in the directory's `checksums.json` and checks them before carrying a release forward.

During installation the worker can reuse a module from an earlier directory if its SHA-256 matches. The
verified bytes are saved under the requesting release’s own URL. Activation keeps the preceding complete
cache, including legacy unversioned code, and removes its navigable page. A request for past code uses
the exact cached URL first. A versioned URL can also reach its own static archive without a redirect.
A legacy URL missing from the cache fails closed. Reloading then opens the current complete page.

Check the source and built app independently. Exercise a legacy update and a versioned update with a
watch in progress, both reloads, every tab and an offline launch using a saved regional model. Inspect
the module URLs and the digests of late imports from both generations. A successful navigation alone
does not establish which modules ran.

## Where the worker is registered

The site shows the app at its root, `/`, while the app's files, `sw.js` included, stay in `/app/`; the built page names
`/app/` as its base address, so it loads the same files at both addresses. The page registers `sw.js` for the whole
origin (`app/js/shell/worker-registration.js`), which the site allows with `Service-Worker-Allowed: /`, and the worker
treats both `/` and `/app/` as the app's page and leaves the site's other pages to the network. A host that refuses
that scope keeps the worker's own folder, as the home computer does by serving the app at its root.

Releases before this one registered the worker for `/app/`. Once the worker for the whole origin is active, the page
unregisters that older registration: both run the same script with the same cache names, so nothing is downloaded
again, and an installed copy that opens `/app/` is served by the one remaining worker. Until a page of this release
runs, the older registration keeps updating and serving `/app/` as before.

The site answers `/app/` and `/app/index.html` with a permanent redirect to `/`, keeping the query; the browser keeps
the fragment. The worker fetches its page as `./` and `index.html` in its folder, follows that redirect and gets the
same bytes the root shows, which match the hash it lists. A page the worker controls can still open `/app/` from its
cache without asking the site.

## What the service worker guarantees

1. **Whole, by content.** The install saves every required file into the version's cache (`pajaritos-<build>`). A copy the
   phone already has is kept only when its bytes have the listed hash. Immutable shared assets can also reuse a
   verified HTTP cache entry. A network fetch bypasses the browser cache for release files or after a failed
   shared-asset check. The page, `./`, is written last: with it saved, every required file is there and is
   the listed one. A missing file, or bytes of another release (one published during the install), fails the whole
   install: the version before stays whole, and the next look for an update tries again.
2. **One source.** While `./` is saved, the page and the app's files come from that cache and from nowhere else.
   Without it they come from the network alone, and the version is saved again.
3. **Optional species packages.** The page asks the active worker to save the selected region for offline use.
   It checks the metadata, version registry, licence and weights against the release hashes. Missing files can be
   retried from Settings. Countries without a regional list use the world list. The worker records only the
   last requested list ID locally. An update prepares that list before taking over. If an older installation
   has no such record, its saved descriptions identify the lists to preserve on that upgrade. A failed update
   leaves the previous release in control.
4. A file of the shared cache (`pajaritos-files`: `lib/`, `models/coco/`, the `.tflite` and `.onnx` models) never
   changes under the same name: a copy there is kept by its name, and a file is hashed when it is first downloaded.
   New regional weights use `models/bird-species-<region>-vN.onnx`. Argentina keeps `models/birds_ar_vN.onnx`
   for compatibility with installed copies. The metadata's `file` names the matching weights. Activation removes
   weights that no list names. New COCO-SSD weights likewise take a folder of
   their own (`models/coco/round34/`), with the file names the model's `model.json` gives its shards.
   A version's install also takes a file from the cache of v108 and earlier (`pajaritos-archivos`) when its bytes
   are the listed ones; the page then moves what is left there into the shared cache and deletes it.
5. **An installed version waits.** It takes over only when a page asks (`{type: 'activate-update'}`) and every open
   page of the app then answers that it is idle within 2 s (`{type: 'may-update?'}`). One page that is busy, or that
   does not answer (a page still loading, a page of a version from before this rule), refuses for all. With no page
   of the app open, the browser lets it take over.
6. It answers `{type: 'version?'}` with its version and whether its cache is whole.

After it takes over, the worker keeps the previous version's cache (the newest other one saved whole: a picture or
a model the network no longer has comes from it) and deletes the others.

The page is still asked of the network at every opening. The saved page is what is shown; the network's answer is
used for two things only: a page of another version means a version was published (the worker looks for it), and a
redirect is passed through, because Multivista answers `/` with a redirect to `/?diag` and an installed app opens
at `/`.

## Updating a regional model while watching

A page with a regional classifier loaded checks its own description at startup, every 30 minutes,
after the home connection recovers and on returning to the page. These same-origin requests use
`no-cache` and bypass the worker's installed copy. An unchanged file and name end the check.

For a changed model the page verifies the metadata and weights against the [registry](MODELS.md),
then warms up a separate worker. Recording, saving, queued classifications, photo rechecks and video
scans defer the switch. A changed selection discards the candidate. A failed check or worker startup leaves
the active classifier in place for the next check. No camera, connection or page restart is needed.
An offline startup uses the last complete package saved for that release and country.

A paired phone includes `speciesModel` in its existing reports and pictures. The computer shows that
loaded identifier in `/_status`. A missing field means the phone has not reported it. Older open pages
first need to receive a release that includes this updater.

## What the page does

- **A version waits, and the page takes it at two moments only:** when the page has just loaded and nobody has
  touched it (a pointer or a key), and when something that kept the app busy has just ended. At any other moment it
  shows the notice "Hay una versión nueva…" with "Actualizar ya".
- **Busy** is: watching, a watch that is starting (the camera and the finder are getting ready), a resume that is
  pending, an open dialog, the photo camera, the tour, a finder downloading, a folder being written, the device test,
  a visit kept only in memory, a person choosing which visits to save, and the guard updating. A visit being stored is not busy, but no reload comes before
  it is written.
- **Taking a version** (`applyUpdate`) checks three times: busy before anything; busy once the visits being stored
  are written (15 s at most); busy right before the reload. It asks the waiting worker, and reloads when the
  controller changes, or 10 s after asking. Busy at any check: no reload, the notice. When another window refuses,
  the notice says the version installs when that window is closed.
- **The worker's question** is answered "busy" by a page that is busy, storing a visit, or touched by a person (an
  update must not reload it under their hand); the page that asked answers "busy" only while it watches or stores.
- **Three paths stop the watch in order to reload**, each with one reload within its bound:

  | Path | What it does |
  | --- | --- |
  | Multivista's order "Actualizar ahora" (`updateOnCommand`) | keeps watching while it looks for the version, 60 s at most; then as "Reconectar Multivista". With no version, or no service worker, it reloads all the same: the order also means "reload this phone" |
  | "Reconectar Multivista" (`reloadWhenStored`) | sets the resume flag if it was watching, stops the watch, waits for the visit to be stored (15 s at most), asks a waiting version so that one reload serves both, and reloads when the controller changes or 10 s after asking |
  | "Actualizar ya" on the notice | stops the watch and takes the version as above; a person is there, so no resume |

- **The resume flag** (`pajaritos-resume`; the data migration renames `pajaritos-reanudar`, which the pages before
  v109 set) holds the time it was set. After the stored visits load and the guard agrees, the page rechecks the
  flag and starts watching if it is still idle. The flag keeps the app busy for updates until the watch starts.
  A flag older than one hour is dropped. A flag of a page from before this rule (`1`) counts from its first reading.
- **`sw=`**: every log line and picture sent to Multivista names the controlling worker's version (`v108`), `old`
  for a worker from before this rule, or `none`. Multivista's list of phones shows it.

## Two facts from the home phones

- **An iPhone that is watching needs a person's tap after a reload**: iOS asks for the camera again. So no update
  reloads a watching page by itself. Only an order of a person reloads one (Multivista's "Actualizar ahora",
  "Reconectar Multivista", "Actualizar ya"); on an iPhone the watch then comes back only with a tap, which is why a
  release reaches the home phones with someone next to them.
- **A visit stopped by hand is written up to 1.5 s after the tap** (when its newest photo is still being encoded). No
  update reloads a page while a visit is being stored: the reload of `applyUpdate` waits for it, and the paths
  ordered by a person wait up to 15 s.

## The guard and the watchdog

**The guard** runs as the script starts. The page (`<html data-version>`, which the script reads) and whoever served
it must name the same version: the controlling worker's answer to `version?`, or with no worker `sw.js` read from
the network.

| The guard finds | It does |
| --- | --- |
| they agree | the app starts; a resume that is pending goes ahead |
| they disagree | "Actualizando la app…"; it asks for an update, takes the version when it waits (20 s at most) and reloads once; a second round in the same tab takes the clean path |
| a controller that does not answer in 1.5 s (a worker from before this rule) | "Actualizando la app…"; it waits up to 60 s for the new version installing or waiting, asks it to take over and reloads; if none comes, the clean path |
| no connection and no answer | the app starts with what it has |

Startup runs its existing ordered init calls while the guard checks the version. The guard holds back automatic
resume and the taking of a waiting version until it agrees, and reloads at the first moment it may. A person who
starts watching meanwhile is not reloaded: the notice says a version waits.

**The watchdog** is the script `startup-watchdog` in the head of the page, so it works when the main script does not.
The last line of the main script sets `data-started`; if that has not happened 15 s after the page loaded (and the
guard is not updating, `data-updating`), it shows "La app no pudo arrancar." with one button, the clean path written
in the watchdog itself. While the stored data is being migrated (`data-migrating`, which on the first start after an
update can last longer than that), it waits for the migration to end and checks again 15 s later. With a resume flag
less than an hour old nobody is there to tap: it takes the clean path by itself after 5 s, then 10 s, doubling up to
5 minutes. It also reads the flag under `pajaritos-reanudar`, because the pre-paint module that renames it may be the
one that failed to load.

**The clean path** ("Actualizar la app" in Ajustes, the guard's last resort, the watchdog's button) checks that the
site answers, deletes the version caches and the service worker, and loads the page from the network. Visits,
settings, downloaded finders and the shared cache stay.

## From a version before this rule (v107 and older)

| The phone has | And then | What happens |
| --- | --- | --- |
| v107 or older, the page open | the first version with this rule is served | its worker installs and waits; the old page cannot ask, and keeps working as it is |
| v107 or older | the page loads again (opened afresh, Multivista's order, "Actualizar la app") | the old worker shows the new page from the network; the guard gets no answer from it, says "Actualizando la app…", asks the new worker and reloads once. Or the old worker is already gone because no page was open, and the new page comes whole from its own cache |
| v107 or older, no connection | the page loads again | the guard gets no answer and cannot read `sw.js`: the app starts with what it has, under the old worker |

## What a person notices

- After a version is published, the first time the app is opened it is still the previous one for the few seconds
  the download takes; then it says "Actualizando la app…" and reloads once. Before this rule the new one showed at
  once.
- If someone has already touched the screen, the app does not reload under their hands: the notice appears, and the
  version comes when what they were doing ends, when they tap "Actualizar ya", or the next time the app is opened.
- If someone is watching, the notice appears and the update waits.
- Multivista's "Actualizar ahora" keeps the camera watching until the new version is ready; before, it stopped first.
- Without a connection the app that opens is always complete. Visits, settings and downloaded finders are never
  touched by an update.

## Where it is checked

- `node tools/check_app.mjs`: rules 8 and 9 above. `tests/unit/check_app.test.mjs` and
  `tests/unit/bump_version.test.mjs` plant each fault they must find.
- `tests/checks/release/update_matrix_check.py`: copies of the app served as releases by a plain host that answers by
  date and by Multivista, on Chrome and WebKit, with every answer marked with its release. Its rows
  (`tests/lib/update_rows.py`, `tests/lib/update_page_rows.py`) cover the worker (a release that lacks a file, a
  second release switched in during the install, a changed file with an older date, one window, two windows, a
  window that does not answer) and the page (just opened, touched, recording a visit, a tap on start during the
  install, Multivista's order with and without a version, a worker from before this rule, a version switched in
  during a load, no connection after the update, a release taken back).
- By hand, on an iPhone and an Android, before a release: an hour watching, an update while watching, a start with
  no connection, and a watch stopped in the middle of a visit and reloaded at once (the visit is there).
