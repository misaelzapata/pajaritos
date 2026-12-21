import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { release } from "../site/js/release-config.js";
import { prepareDownloads } from "../worker/scripts/prepare-downloads.mjs";
import { availableDownloads, renderPage } from "../worker/scripts/render-pages.mjs";
import { siteLanguages, sitemap } from "../worker/scripts/site-languages.mjs";
import { checkDownloadVersion, downloadCatalog } from "../worker/src/download-catalog.js";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const entry = (suffix) => ({ name: "Multivista-142.0.0-" + suffix, bytes: 3, sha256: hash("abc") });
const mac = entry("darwin-universal.dmg");
const version = "142.0.0";

test("the home and download templates keep all words, descriptions and labels in the two language files", () => {
  const es = JSON.parse(read("../locales/es.json"));
  const en = JSON.parse(read("../locales/en.json"));
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  for (const name of ["head", "metadata", "logo", "home", "downloads", "installer", "footer", "signup"]) {
    const plain = read("../templates/" + name + ".html").replaceAll(/{{>?\w+}}/g, "");
    assert.doesNotMatch(plain.replaceAll(/<[^>]*>/gs, ""), /\p{L}/u);
    assert.doesNotMatch(plain, /(?:alt|aria-label|title|placeholder)="[^"]+"/);
  }
  for (const language of ["es", "en"]) {
    for (const downloads of [true, false]) {
      const html = renderPage(language, downloads);
      assert.doesNotMatch(html, /{{|}}|undefined|data-pending/);
      assert.match(html, /src="\/js\/app-links.js"/);
      assert.match(html, /GTM-5FP7QCNB/);
      assert.match(html, /src="\/img\/cordoba-arch.webp"/);
      assert.equal(html.includes('<form id="signup-form"'), !downloads);
    }
  }
});

test("one build switch controls the repository and Fork me links across all four pages", () => {
  for (const lang of ["es", "en"]) {
    for (const downloads of [false, true]) {
      for (const published of [false, true]) {
        const html = renderPage(lang, downloads, { repository: { ...release, published } });
        assert.equal(html.includes('href="https://github.com/misaelzapata/pajaritos"'), published);
        assert.equal(html.includes('href="https://github.com/misaelzapata/pajaritos/fork"'), published);
        assert.equal(html.includes(">Fork me</a>"), published);
        assert.equal(html.match(/github\.com/g)?.length ?? 0, published ? 2 : 0);
      }
    }
  }
});

test("downloads have a separate publication switch and hide the checksums even with all packages", () => {
  for (const lang of ["es", "en"]) {
    const path = lang === "es" ? "/downloads/" : "/en/downloads/";
    for (const downloads of [true, false]) {
      for (const published of [true, false]) {
        const repository = { ...release, published, downloads };
        const home = renderPage(lang, false, { repository });
        assert.equal(home.includes('href="' + path + '"'), downloads);
        assert.equal(home.includes(release.source), published);
        if (!downloads) assert.doesNotMatch(home, /\/downloads\//);
        const page = renderPage(lang, true, { repository, packages: { version, files: [mac] } });
        assert.doesNotMatch(home + page, /sha256|checksums/i);
        assert.ok(page.includes(mac.name));
      }
    }
  }
});

test("the app and both download pages use the same validated packages and no internal storage fields", () => {
  const files = [mac, entry("windows-amd64.zip"), entry("linux-arm64.AppImage")];
  const data = availableDownloads({ version, files });
  assert.deepEqual(data, {
    version,
    files: [
      { platform: "mac", name: mac.name },
      { platform: "windows", name: files[1].name },
      { platform: "linux", name: files[2].name, architecture: "ARM64" },
    ],
  });
  for (const language of ["es", "en"]) {
    const page = renderPage(language, true, { packages: { version, files } });
    for (const file of data.files) assert.ok(page.includes('href="/downloads/files/' + file.name + '"'));
    assert.ok(page.includes('href="' + (language === "en" ? "/en/info/" : "/info/") + '"'));
  }
  assert.deepEqual(availableDownloads({ version, files: [] }), { version, files: [] });
  assert.throws(() => availableDownloads({ version, files: [entry("../windows-amd64.zip")] }));
});

test("packages appear only when available, including both Linux architectures", () => {
  const files = [mac, entry("linux-amd64.AppImage"), entry("linux-arm64.tar.gz"), entry("windows-amd64.zip")];
  for (const lang of ["es", "en"]) {
    const html = renderPage(lang, true, { packages: { version, files } });
    assert.equal(html.match(/class="package-link"/g).length, 4);
    assert.doesNotMatch(html, /sha256|checksums/i);
    assert.doesNotMatch(html, /Coming soon|Próximamente/);
    for (const file of files) assert.ok(html.includes('href="/downloads/files/' + file.name + '"'));
    const pending = renderPage(lang, true, { packages: { version, files: [] } });
    assert.doesNotMatch(pending, /downloads\/files\/|class="package-link"|SHA256SUMS/);
    assert.equal(pending.match(/class="coming-soon"/g).length, 3);
  }
  const types = [...downloadCatalog({ version, files }).values()].map((file) => file.type);
  assert.deepEqual(types, ["application/x-apple-diskimage", "application/vnd.appimage", "application/gzip", "application/zip"]);
});

test("private, unrecognized, duplicate and mixed releases are rejected", () => {
  checkDownloadVersion("const VERSION = 'pajaritos-v142';", version);
  // The packages of a release stay valid for its revisions.
  checkDownloadVersion("const VERSION = 'pajaritos-v142.1';", version);
  checkDownloadVersion("const VERSION = 'pajaritos-v142.10';", version);
  assert.throws(() => checkDownloadVersion("const VERSION = 'pajaritos-v143';", version));
  assert.throws(() => checkDownloadVersion("const VERSION = 'pajaritos-v143.1';", version));
  assert.throws(() => checkDownloadVersion("const VERSION = 'pajaritos-v14.2';", version));
  assert.throws(() => checkDownloadVersion("", version));
  // Packages built at a revision serve that revision and the later ones, never an earlier build.
  checkDownloadVersion("const VERSION = 'pajaritos-v142.10';", "142.10.0");
  checkDownloadVersion("const VERSION = 'pajaritos-v142.11';", "142.10.0");
  assert.throws(() => checkDownloadVersion("const VERSION = 'pajaritos-v142.9';", "142.10.0"));
  assert.throws(() => checkDownloadVersion("const VERSION = 'pajaritos-v142';", "142.10.0"));
  assert.throws(() => checkDownloadVersion("const VERSION = 'pajaritos-v143.10';", "142.10.0"));
  assert.throws(() => checkDownloadVersion("const VERSION = 'pajaritos-v142.10';", "142.10.1"));
  for (const files of [
    [mac, mac], [{ ...mac, bytes: 0 }], [{ ...mac, sha256: "00" }], [entry("mac-native.dmg")],
    [entry("darwin-universal.dmg?private")], [entry("android.apk")], [entry("models.tar.gz")],
    [entry("../darwin-universal.dmg")], [{ ...mac, name: mac.name.replace("142", "143") }],
  ]) assert.throws(() => downloadCatalog({ version, files }));
});

test("the site build refuses an application newer than the download manifest", (t) => {
  const app = mkdtempSync(join(tmpdir(), "pajaritos-download-version-"));
  t.after(() => rmSync(app, { recursive: true, force: true }));
  // Keep checking mismatched releases even before the first package is available.
  for (const path of ["worker/scripts", "worker/src", "worker/package.json", "site/js/release-config.js"]) {
    cpSync(new URL("../" + path, import.meta.url), join(app, path), { recursive: true });
  }
  writeFileSync(join(app, "worker/src/downloads.json"), JSON.stringify({ version, files: [mac] }));
  const stamp = "v" + (Number(version.split(".")[0]) + 1);
  writeFileSync(join(app, "index.html"), '<html data-version="' + stamp + '"></html>');
  writeFileSync(join(app, "sw.js"), "const VERSION = 'pajaritos-" + stamp + "';");
  const script = join(app, "worker/scripts/build-site.mjs");
  const result = spawnSync(process.execPath, [script, "--app", app], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not match the application version/);
});

test("the manifest is built from verified local bytes and fails when a file or its checksum changes", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "pajaritos-local-downloads-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sums = join(directory, "SHA256SUMS");
  writeFileSync(sums, mac.sha256 + "  " + mac.name + "\n");
  await assert.rejects(prepareDownloads(directory), /ENOENT/);
  writeFileSync(join(directory, mac.name), "abc");
  assert.deepEqual(await prepareDownloads(directory), { version, files: [mac] });
  writeFileSync(join(directory, mac.name), "123");
  await assert.rejects(prepareDownloads(directory), /Checksum mismatch/);
  writeFileSync(sums, mac.sha256 + "  ../" + mac.name + "\n");
  await assert.rejects(prepareDownloads(directory), /Unexpected/);
});

test("a third locale joins each section and sitemap with no hard-coded language pairs", () => {
  const { es, en } = siteLanguages();
  const locales = { es, en };
  const title = 'Test "A & B" </title>';
  const description = "</script><script>unsafe()</script>";
  locales.fr = { ...locales.en, locale: "fr", languageName: "Test", title, description };
  const xml = sitemap(Object.keys(locales), ["info/", "downloads/"]);
  assert.equal((xml.match(/hreflang="fr"/g) ?? []).length, 6);
  assert.doesNotMatch(sitemap(Object.keys(locales), ["info/"]), /downloads\//);
  for (const downloads of [false, true]) {
    const suffix = downloads ? "downloads/" : "info/";
    const html = renderPage("fr", downloads, { locales });
    assert.ok(html.includes(`rel="canonical" href="https://pajaritos.app/fr/${suffix}"`));
    assert.ok(html.includes(`hreflang="x-default" href="https://pajaritos.app/${suffix}"`));
    assert.ok(html.includes('property="og:locale" content="fr_FR"'));
    assert.equal(html.match(/property="og:locale:alternate"/g).length, 2);
    assert.equal(html.match(/ data-language>/g).length, 2);
    assert.ok(renderPage("es", downloads, { locales }).includes(`href="/fr/${suffix}" hreflang="fr"`));
    assert.ok(!html.includes(description));
    const schema = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(schema["@graph"][1].description, description);
    if (!downloads) assert.ok(html.includes("<title>Test &quot;A &amp; B&quot; &lt;/title&gt;</title>"));
  }
});
