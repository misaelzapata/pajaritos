// Localized sharing metadata and installation manifest.
import japanese from "../../locales/ja-display.js";
import { language, t } from "./i18n.js";

export function applyPageMetadata() {
  const manifest = document.head.querySelector('link[rel="manifest"][data-card-languages]');
  if (!manifest) return;
  const primary = document.head.querySelector('meta[property="og:locale"]');
  const locales = document.head.querySelectorAll('meta[property="og:locale:alternate"]');
  const next = Array.from(locales).find((tag) => tag.content.startsWith(language + "_"));
  if (!next) return;
  [primary.content, next.content] = [next.content, primary.content];

  const title = t("sharing.title");
  const description = t("sharing.description");
  const imageLanguage = manifest.dataset.cardLanguages.split(" ").includes(language) ? language : "en";
  const alt = language === "ja" && imageLanguage === "en" ? japanese.englishCardAlt : t("sharing.imageAlt");
  const images = "https://pajaritos.app/img/share/";
  const wide = images + "visits." + imageLanguage + ".png";
  const square = images + "square." + imageLanguage + ".png";
  const set = (selector, value) => {
    for (const tag of document.head.querySelectorAll(selector)) tag.content = value;
  };
  document.title = title;
  set('[property="og:title"], [name="twitter:title"]', title);
  set('[name="description"], [property="og:description"], [name="twitter:description"]', description);
  set('[property="og:image:alt"], [name="twitter:image:alt"]', alt);
  const [landscape, thumbnail] = document.head.querySelectorAll('[property="og:image"]');
  landscape.content = wide;
  thumbnail.content = square;
  set('[name="twitter:image"]', wide);
  manifest.href = language === "es" ? "manifest.json" : "manifest." + language + ".json";

  const data = document.head.querySelector('script[type="application/ld+json"]');
  const schema = JSON.parse(data.textContent);
  schema["@graph"].find((item) => item["@type"] === "SoftwareApplication").description = description;
  data.textContent = JSON.stringify(schema);
}
