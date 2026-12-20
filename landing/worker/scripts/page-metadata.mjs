// Static search and sharing metadata. The app also uses this template for its default, script-free preview.
import { readFileSync } from "node:fs";
import { alternateLinks, cardLanguage, home, origin } from "./site-languages.mjs";

export const escape = (value) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function openGraphLocale(tag) {
  const locale = new Intl.Locale(tag).maximize();
  return locale.language + "_" + locale.region;
}

function application(name, url, operatingSystem, description) {
  return {
    "@type": "SoftwareApplication",
    name,
    url,
    description,
    operatingSystem,
    applicationCategory: "MultimediaApplication",
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: 0, priceCurrency: "USD", url },
  };
}

export function metadata({ language, locales, section, downloads, app }) {
  const strings = locales[language];
  const languages = Object.keys(locales);
  // The site shows the app at its root.
  const appUrl = origin + "/";
  const isDownload = section === "downloads/";
  const canonical = app ? appUrl : origin + home(language) + section;
  const image = origin + "/img/share/";
  const artwork = cardLanguage(language);
  const tokens = {
    canonical,
    brand: strings.brand,
    title: app?.title ?? (isDownload ? strings.downloadTitle : strings.title),
    description: app?.description ?? (isDownload ? strings.downloadDescription : strings.description),
    ogLocale: openGraphLocale(strings.locale),
    wide: image + "visits." + artwork + ".png",
    square: image + "square." + artwork + ".png",
    shareAlt: app?.imageAlt ?? strings.shareAlt,
  };
  const graph = [
    { "@type": "WebSite", name: strings.brand, url: origin + "/", inLanguage: languages },
    application(strings.brand, appUrl, "Web", app?.description ?? strings.description),
  ];
  if (downloads) {
    graph.push(
      application(
        strings.multivista,
        origin + home(language) + "downloads/",
        ["macOS", "Windows", "Linux"],
        strings.downloadDescription,
      ),
    );
  }
  // Data blocks use JSON escaping, not HTML entities. Never let translated text close the script element.
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2)
    .replaceAll("<", "\\u003c")
    .replace(/^/gm, "      ");
  const blocks = {
    alternates: app ? "" : alternateLinks(languages, section),
    otherLocales: languages
      .filter((code) => code !== language)
      .map((code) => `    <meta property="og:locale:alternate" content="${openGraphLocale(locales[code].locale)}" />\n`)
      .join(""),
    structuredData: json,
  };
  const template = readFileSync(new URL("../../templates/metadata.html", import.meta.url), "utf8");
  return template.replace(/{{(>?)(\w+)}}/g, (_, block, key) => {
    const value = (block ? blocks : tokens)[key];
    if (typeof value !== "string") throw new Error("Missing metadata key " + key);
    return block ? value : escape(value);
  });
}
