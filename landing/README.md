# Pajaritos web app and presentation

`/` shows the web app itself, with no redirect; `/en/` and `/index.html` redirect there. The app uses the saved
language or the device language. Its files stay in `/app/`: the built page names that folder as its base address
(`worker/scripts/root-page.mjs`), and one service worker, registered for the whole origin, keeps the app offline.
Multivista's browser viewer is at `/multivista/`; its page is a file of the same folder
(`worker/scripts/viewer-page.mjs`). No page people reach has `/app/` in its address: `/app/` and `/app/multivista/`
move permanently to `/` and `/multivista/`.

The presentation pages at `/info/` and `/en/info/` offer beta and program sign-up. A Cloudflare Worker saves
sign-ups in Workers KV and sends a notice through Email Routing.

The presentation pages load Google Tag Manager (container GTM-5FP7QCNB), which loads Google Analytics and its cookies.
The Content-Security-Policy in `site/_headers` lists the allowed analytics hosts. A completed sign-up pushes a
`sign_up` event to the data layer with only the choice and language. The form also works without JavaScript.
Workers Logs record presentation page views and sign-ups without email or IP addresses. The web app uses a
same-origin content policy and has no analytics scripts or page-view logging.

On the presentation pages the phone tab is the default. The product tabs support keyboard navigation and direct links in both languages.
The countries tab retains the previous `#modelos` fragment. The download pages are `/downloads/` and `/en/downloads/`.
The main button opens the web app at `/`. The `--app` build option stages the release at `/app/`. The address
remains the same across updates.

## Links, installations and updates

- **App links** keep the query. Every redirect has no fragment of its own, so the browser keeps the link's fragment
  (a QR's invitation, Multivista's state), no body, no view log and `no-store`, so no browser keeps it. If a previous
  presentation document still loads `site/js/app-links.js` at the root, that script stops the presentation and opens
  the app.
- **The pages' addresses in `/app/`.** `/app/`, `/app/index.html`, `/app/multivista/` and `/app/multivista/index.html`
  answer with a 301 to `/` and `/multivista/`, which search engines need to keep only the clean addresses. A page the
  app's service worker controls may still open `/app/` from its cache; it is the same app. Never send `/` or
  `/multivista/` back into `/app/`.
- **Multivista at `/multivista/`.** The Worker answers `/multivista/<file>` with `/app/multivista/<file>`, so the
  page's own names (its service worker, its artwork, the home computer's paths) stay beside it, and its service worker,
  registered at `/multivista/sw.js`, relays the computer's paths within its scope. The build names the release's
  files on that page from `/app/`, so they load the same from both addresses.
- **Package availability** comes from the same validated catalog that renders both downloads pages. The
  static response at `/downloads/available.json` lists the version and files, each with its name, platform
  and optional architecture. An empty list means there are no available installers.
- **v129's service worker at the root.** v129 kept the app's files at the root with a worker of their own, `/sw.js`.
  `site/sw.js` replaces it as a new version of the app would: it takes over once no open copy of that app is busy,
  removes that copy's files from the caches (the files under `/app/` and `/_/` stay), unregisters itself and reloads
  those pages, which then register the app's worker, `/app/sw.js`, for the whole origin.
- **The app's worker registered for `/app/`.** Releases before the app moved to the root registered `/app/sw.js` for
  `/app/` only. A page of the newer release registers it for the whole origin and, once that worker is active,
  unregisters the older registration ([docs/UPDATES.md](../docs/UPDATES.md#where-the-worker-is-registered)).
- **The presentation's v129 addresses.** `/info/` and `/en/info/` keep showing the pages (a browser that saw v129 holds
  a permanent redirect from `/en/` to `/en/info/`), and `/info/<file>` redirects to `/<file>`.
- **The retired test copy.** The app had a password-protected copy at `/_/dev/` until v130. The Worker sends every
  address under it to the same page or file of the public app, so an installed copy, a kept link or an older engine's
  QR opens the public app.

| Path | Purpose |
| --- | --- |
| `locales/es.json`, `locales/en.json` | Visitor-facing copy for both pages |
| `templates/`, `worker/scripts/render-pages.mjs` | Shared markup rendered at build time in both languages |
| `site/css/` | The shared theme and the styles for the brand, product tabs, phone preview, form and footer |
| `site/js/app-links.js` | The pages' first script: the app's links and installed copies go on to the app |
| `site/js/product-tabs.js` | Product navigation |
| `site/js/release-config.js` | Build-time source URL and the one switch for both repository links |
| `worker/src/downloads.json` | Verified Go packages, version, byte sizes and checksums |
| `site/img/` | Brand assets, the footer mark and the web app's Visits screen in both languages |
| `site/sw.js` | The service worker that retires v129's copy of the app at the root |
| `site/_headers` | The presentation's policies, for every file outside the app |
| `worker/scripts/app-headers.mjs` | The app's policy under `/app/`, the hashes of its inline scripts and styles, its worker's scope and `noindex` for its files |
| `worker/scripts/root-page.mjs` | The built page's base address and the manifests that open the root |
| `worker/scripts/viewer-page.mjs` | Multivista's built page shown at `/multivista/`: the release's files named from `/app/`, its address and `noindex` |
| `worker/src/` | The presentation's routes, the addresses that moved and sign-up handling |
| `worker/test/` | Offline tests in the Workers runtime |

## Search and sharing

The site reads the language files in `landing/locales/` for its home pages, download pages, language links and
sitemap. Spanish is the default at `/info/`. Each other language has its own path. The sign-up form accepts Spanish
and English. Download information follows the same release switch as the links.

The app's address is the root, `/`. Its first response includes the Spanish preview for readers without scripts.
Its title, description, social cards and install manifest follow the app language, including offline. Each manifest
keeps the same installation identity, start address, scope and icons. Each build gives its code a release directory.
The app has one address for every language, so its page names `/` as its canonical address and no language
alternates; the presentation and download pages are each language's own address, each naming itself as canonical
and the others with `hreflang` (Spanish is `x-default`). The sitemap lists those pages and `/`.

Search engines index none of the files under `/app/` (`X-Robots-Tag: noindex`); `robots.txt` still lets them load
every file a page needs. Multivista's page names `/multivista/` as its address and asks not to be indexed: without a
home computer it shows nothing of its own, and the presentation and download pages describe it.

Render the wide and square PNGs in `landing/site/img/share/` with Node, Playwright and Chrome on a hardware GPU.
The landing locales supply the question and second line. `landing/artwork/locales/` adds regional captions and
app-only languages without creating new pages. Review both shapes for every country.

```sh
nice -n 10 python3 landing/artwork/render.py
```

The site shares the Argentina and US cards for Spanish and English. The UK, Ireland and Japan cards are also
available as `en-GB`, `en-IE` and `ja`. To also render Australia's card, add
`--unreleased-out ../pajaritos-unreleased` with a separate folder outside the site and build outputs.

The cards use the original Visits screens or the country captures in `landing/artwork/screens/`. Those captures
show the real Visits screen in a clean profile with credited photos from the app. The photo IDs, in reading
order, and their licenses are in `landing/site/img/share/credits.json`. Keep the credits with the exported artwork.
New countries can use the matching language's Visits screen, falling back to English until a capture is ready.

When adding a language or editing the app's `sharing.*` messages, refresh the app's checked-in preview and
manifests from the repository root before the usual app version and hash update. This uses the existing formatter
in `tools/`. A language available only in the app uses the English card until there is a matching pair of PNGs.

```sh
node landing/worker/scripts/sync-app-metadata.mjs
node landing/worker/scripts/sync-app-metadata.mjs --check
```

## Keeping open pages on their original release

Give `--app` the checked source folder. The build uses its release number, keeps the source intact and writes
the web app under `landing/dist/app/`. Its page, service worker and install scope keep their public URLs.
The entry module, its dependencies, styles and four camera workers use a directory such as `/app/v150/`.
The site serves those files directly. An old module URL must never redirect to a newer file.
Multivista's page, artwork and service worker stay files of `/app/multivista/`, shown at `/multivista/`. Its entry
module and preloads resolve inside the same release directory as the phone modules that it imports. The phone
does not install the viewer's modules in its offline cache.

For the first build with versioned paths, the ordinary `--app` command is sufficient. On subsequent releases,
keep the previous published `dist/app/` outside the output directory. From the repository root, include it
when assembling the new site so tabs without local copies can still load their previous code.

The build bundles the release's modules into a few files under its directory (`landing/worker/scripts/startup-bundle.mjs`),
so a phone opens the app from a handful of offline files instead of about two hundred modules. The page keeps its
entry addresses, the original modules stay beside the bundles for the viewer and for pages still open on the previous
release, and the offline list names every bundle. The bundler is esbuild, a development dependency of the Worker:
run `npm ci` in `landing/worker` once before building.

```sh
(cd landing/worker && npm ci)
node landing/worker/scripts/build-site.mjs --app app --previous-app /path/to/previous/dist/app
node tools/check_app.mjs landing/dist/app
python3 landing/test/metadata_check.py
```

A revision of a published release (`v149.1`) gets its own directory, `/app/v149.1/`, beside the retained `/app/v149/`.
`--previous-app` may be repeated: a second revision names the published `v149.1` site and the built `v149` app, and
keeps both directories, `/app/v149.1/` and `/app/v149/`, for pages still open on either.

The build refuses a release whose name the published site already uses with other files, and one older than the
published release: a phone never installs other files under a name it already holds. `--previous-app` makes that
check. `--published-worker <copy of the live /app/sw.js>` makes it when the published folder is not at hand.
A refused build leaves no `landing/dist`.

The build checks retained files against each named release’s `checksums.json`. It copies only that
release’s code and its checksums. No earlier page, model, private state or older archive is copied. An unversioned
predecessor relies on the installed app’s cache. Use the generated `_headers` from this same build.

## Preparing a release

Keep `release.published` false until the source repository is public. Setting it to true and rebuilding
adds the source link and the small “Fork me” link together. The build omits the configuration file from the site.

The independent `release.downloads` switch in `landing/site/js/release-config.js` is enabled. It controls the
two download pages, the site navigation and sitemap, the web viewer and the Mac Settings links. After changing it,
run `node tools/build_multivista_page.mjs` from the repository root before rebuilding the site
and the two viewers. The command also generates their two destination lists. Its `--check` mode rejects stale
destinations. The checksums stay available at their direct address for automated verification.

Use the release folder with the Go edition of Multivista and its `SHA256SUMS`. From the repository root, run

```sh
node landing/worker/scripts/prepare-downloads.mjs /path/to/multivista-vN
```

This checks every listed file against its digest, rejects mixed versions and writes the single manifest used by
the pages and the Worker. The package version names the app in `app/sw.js` it was built at, `142.0.0` for `v142`
and `142.10.0` for `v142.10`; it stays valid for the later revisions of that release.
The site build checks the version again against the release passed to `--app` before replacing the output folder.
A missing platform displays a localized “Coming soon” label. Keep private builds and model archives out of this folder.

The command prints object keys, sizes and hashes. Once approved, the release operator places those exact files in
the private `pajaritos-downloads` bucket bound as `DOWNLOADS` at `multivista/<version>/<filename>`. Set the SHA-256
checksum or `sha256` custom metadata on upload. The Worker requires the listed size and a matching digest, streams
only listed packages under `/downloads/files/` and generates `/downloads/files/SHA256SUMS` from the same manifest.
Check a HEAD request, a byte range and the full file digest for every package before announcing availability.

## What a sign-up does

`POST /api/signup` takes the form's fields (`email`, `choice` = `beta` or `program`, `language` = `es` or `en`, and the
hidden `web`):

1. **Rate limit:** at most 10 attempts per IP address per hour; the next ones get «busy» (HTTP 429).
2. **Honeypot:** if the hidden `web` field is filled, the answer is «done» and nothing is saved or sent.
3. **Checks:** the email must be valid (as `type="email"`, with a dot in the domain); otherwise «invalid» (HTTP 400).
4. **Saving:** the email lower-cased, the choice, the language, the time, and an HMAC of the IP address under the
   `IP_HASH_KEY` secret, never the address itself. An email already on the list keeps its first sign-up and gets the
   same «done», so the page never reveals who signed up.
5. **Notice:** for a new email only, a short plain-text email to `NOTICE_TO`: who, which choice, which language, and
   the running count.

The page's script asks for JSON and shows the matching message in place. Without the script the Worker redirects back
to the localized presentation page with the message's id in the address (`/info/#signup-done` or `/en/info/#signup-done`), and
the stylesheet shows it.

## Run it locally

Node 22.12 or newer (what wrangler needs). From `landing/worker/`:

```sh
npm ci
cp .dev.vars.example .dev.vars
npm run build -- --app /path/to/release/app
npm run dev
```

The release folder needs the model files named by its service worker and model manifest. Open `http://localhost:8787/`
for the app or `http://localhost:8787/info/` for the presentation.

Everything stays on the machine: KV is a local store under `.wrangler/`, and the email is not sent. Wrangler
logs `send_email binding called with the following message:` and the path of the `.eml` file it wrote instead.
To see the saved sign-ups:

```sh
npx wrangler kv key list --binding SIGNUPS --local --prefix signup:
```

## Tests

```sh
cd landing/worker && npm ci && npm test
```

Vitest runs them inside the Workers runtime (Miniflare) with fresh local KV per test: a valid sign-up, a duplicate,
the honeypot, the rate limit, bad emails, the notice being built, the form without JavaScript, both pages being
served with the same form and the security headers, the app at the root and under `/app/` with its own policy, the
addresses that moved, the app-link script and the worker at the root. The tests exercise downloads against local R2,
including resumed downloads, missing objects and the permitted file list.

After building, check the HTML, sitemap, images and manifests with `python3 landing/test/metadata_check.py`.
The browser check below includes that check. Run it from the repository root with Python Playwright and Chrome available.
It serves the build on loopback, blocks external requests and captures both languages and themes.

```sh
nice -n 10 python3 landing/test/pages_check.py --out /path/to/preview
```

## Deploying

The site uses the Workers custom domain `pajaritos.app`. Build with the release app before deploying from
`landing/worker/` with `npx wrangler deploy`. Cloudflare Web Analytics injects its beacon into the presentation
pages. The app's responses use `Cache-Control: no-transform`, which keeps their verified files intact and the beacon
out (the app's policy would block it as well).
[Cloudflare Web Analytics rules](https://developers.cloudflare.com/web-analytics/configuration-options/rules/).

The Worker uses the KV namespace `pajaritos-landing-signups` configured in `wrangler.toml` and needs two secrets,
`NOTICE_TO` and `IP_HASH_KEY`. Keep `IP_HASH_KEY` once it is set. Changing it resets the rate limit for recent
attempts and makes old hashes stop matching new ones.

Enable Email Routing under the `pajaritos.app` zone in the Cloudflare dashboard, add the destination address for
notices and verify it through the link Cloudflare sends. The Worker saves sign-ups even when it logs a failed
notice. The sender is `landing@pajaritos.app` (`NOTICE_FROM` in `wrangler.toml`).

To read the sign-ups: `npx wrangler kv key list --binding SIGNUPS --remote --prefix signup:`, and one of them with
`npx wrangler kv key get --binding SIGNUPS --remote "signup:<email>"`.
