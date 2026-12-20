// The static pages work before scripts run. Only checked-in templates can contribute markup.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { home, screenLanguage, siteLanguages, sitemap } from "./site-languages.mjs";
import { escape, metadata } from "./page-metadata.mjs";
import { release } from "../../site/js/release-config.js";
import { downloadCatalog, downloadPrefix } from "../src/download-catalog.js";
import manifest from "../src/downloads.json" with { type: "json" };

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const template = (name) => read("templates/" + name + ".html");

function packageRows(catalog, strings) {
  const rows = [];
  for (const platform of ["mac", "windows", "linux"]) {
    const files = [...catalog.values()].filter((file) => file.platform === platform);
    const title = strings[platform];
    const links = files.map(({ name, architecture }) => {
      const suffix = architecture ? " " + architecture : "";
      const label = strings.downloadFor.replace("{platform}", title + suffix);
      return `          <a class="package-link" href="${downloadPrefix}${name}" aria-label="${escape(label)}" download>${escape(strings.downloadAction + suffix)}</a>\n`;
    });
    rows.push(
      `        <li>\n          <h2>${escape(title)}</h2>\n` +
        (links.join("") || `          <p class="coming-soon">${escape(strings.later)}</p>\n`) +
        "        </li>\n",
    );
  }
  return rows.join("");
}

export function renderPage(language, downloads, { repository = release, packages = manifest, locales = siteLanguages() } = {}) {
  const strings = locales[language];
  const root = home(language);
  const section = downloads ? "downloads/" : "info/";
  const catalog = downloadCatalog(packages);
  const tokens = {
    ...strings,
    lang: language,
    home: root + "info/",
    screen: screenLanguage(language),
    downloadsPath: root + "downloads/",
  };
  const published = repository.published === true;
  const available = repository.downloads === true;
  const source = escape(repository.source);
  const styles = downloads ? ["downloads"] : ["products", "device", "signup"];
  const scripts = downloads ? [] : ["product-tabs", "signup"];
  const partials = {
    head: template("head"),
    metadata: () => metadata({ language, locales, section, downloads: available }),
    languages: () => Object.keys(locales).filter((code) => code !== language).map((code) =>
      `      <a href="${home(code)}${section}" hreflang="${code}" lang="${code}" data-language>${escape(locales[code].languageName)}</a>\n`).join(""),
    logo: template("logo"),
    signup: template("signup"),
    footer: template("footer"),
    styles: styles.map((name) => `    <link rel="stylesheet" href="/css/${name}.css" />\n`).join(""),
    scripts: scripts.map((name) => `    <script type="module" src="/js/${name}.js"></script>\n`).join(""),
    source: published ? `          <a class="source-link" href="${source}" rel="noreferrer">{{source}}</a>\n` : "",
    fork: published ? `      <a class="fork-link" href="${source}/fork" lang="en" rel="noreferrer">{{fork}}</a>\n` : "",
    packages: downloads ? packageRows(catalog, strings) : "",
    downloadsLink: available ? '      <a href="{{downloadsPath}}">{{downloads}}</a>\n' : "",
    downloadLink: available ? '            <a href="{{downloadsPath}}">{{downloadMultivista}}</a>\n' : "",
    installer: available ? template("installer") : "",
  };
  function render(markup) {
    return markup.replace(/{{(>?)(\w+)}}/g, (_, partial, key) => {
      const data = partial ? partials : tokens;
      if (partial && Object.hasOwn(data, key) && typeof data[key] === "function") return data[key]();
      if (!Object.hasOwn(data, key) || typeof data[key] !== "string") throw new Error("Missing page key " + key);
      return partial ? render(data[key]) : escape(data[key]);
    });
  }
  return render(template(downloads ? "downloads" : "home"));
}

// The app asks only when Downloads opens. Share the validated catalog without exposing storage keys.
export function availableDownloads(packages) {
  const files = Array.from(downloadCatalog(packages).values(), ({ name, platform, architecture }) =>
    architecture ? { name, platform, architecture } : { name, platform },
  );
  return { version: packages.version, files };
}

export function writePages(dist) {
  const locales = siteLanguages();
  const languages = Object.keys(locales);
  const sections = release.downloads ? ["info/", "downloads/"] : ["info/"];
  for (const language of languages) {
    for (const section of sections) {
      const directory = join(dist, home(language), section);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "index.html"), renderPage(language, section === "downloads/", { locales }));
    }
  }
  if (release.downloads) {
    writeFileSync(join(dist, "downloads/available.json"), JSON.stringify(availableDownloads(manifest)) + "\n");
  }
  writeFileSync(join(dist, "sitemap.xml"), sitemap(languages, sections));
}
