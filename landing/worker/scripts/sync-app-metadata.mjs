// Keep the checked-in first response and install manifests in sync with the app's own translations.
// The site build always copies the verified release byte for byte.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { metadata } from "./page-metadata.mjs";
import { cardLanguage, defaultLanguage, siteLanguages } from "./site-languages.mjs";

const app = new URL("../../../app/", import.meta.url);
const { format } = createRequire(new URL("../tools/package.json", app))("prettier");
const read = (path) => readFileSync(new URL(path, app), "utf8");
const check = process.argv.includes("--check");
function sync(path, text) {
  const url = new URL(path, app);
  if (existsSync(url) && read(path) === text) return;
  if (check) throw new Error("Regenerate app metadata for " + path);
  writeFileSync(url, text);
}

const site = siteLanguages();
const manifest = JSON.parse(read("manifest.json"));
const locales = { [defaultLanguage]: null };
const files = ["js/i18n/page-metadata.js"];
for (const file of readdirSync(new URL("locales/", app)).sort()) {
  if (!/^[a-z]{2,3}\.js$/.test(file)) continue;
  const code = file.split(".")[0];
  const { default: strings } = await import(new URL("locales/" + file, app));
  const locale = new Intl.Locale(site[code]?.locale ?? code).maximize();
  const lang = locale.language + "-" + locale.region;
  const description = strings["sharing.description"];
  if (!description || !strings["sharing.title"] || !strings["sharing.imageAlt"]) {
    throw new Error("Missing sharing messages in " + file);
  }
  locales[code] = {
    locale: lang,
    brand: manifest.name,
    title: strings["sharing.title"],
    description,
    imageAlt: strings["sharing.imageAlt"],
  };
  const path = code === defaultLanguage ? "manifest.json" : "manifest." + code + ".json";
  sync(path, JSON.stringify({ ...manifest, lang, description }, null, 2) + "\n");
  if (code !== defaultLanguage) files.push(path);
}
const language = defaultLanguage;
const head = metadata({ language, locales, app: locales[language] });
const cards = Object.keys(locales)
  .filter((code) => cardLanguage(code) === code)
  .join(" ");
const page = read("index.html");
const block = /    <!-- Sharing metadata -->[\s\S]*?    <!-- End sharing metadata -->/;
const headEnd = page.indexOf("</head>");
if (headEnd < 0 || !block.test(page.slice(0, headEnd))) throw new Error("Missing metadata markers in the app head");
// Format only the generated block. The rest of the page belongs to the app.
const fragment =
  `<!-- Sharing metadata -->\n<link rel="manifest" href="manifest.json" data-card-languages="${cards}" />\n` +
  head +
  "<!-- End sharing metadata -->";
const html = await format(`<!doctype html><html><head>${fragment}</head></html>`, {
  ...JSON.parse(read("../.prettierrc")),
  parser: "html",
});
sync(
  "index.html",
  page.replace(block, () => html.match(block)[0]),
);

// Register newly generated files once. The normal version command refreshes every existing release hash.
let worker = read("sw.js");
for (const file of files) {
  if (worker.includes(`["${file}",`)) continue;
  const hash = createHash("sha256").update(read(file)).digest("hex");
  if (!worker.includes('  ["manifest.json",')) throw new Error("No manifest in the offline list");
  worker = worker.replace('  ["manifest.json",', `  ["${file}", "${hash}"],\n  ["manifest.json",`);
}
sync("sw.js", worker);
