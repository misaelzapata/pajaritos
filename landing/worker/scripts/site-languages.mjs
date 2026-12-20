// A locale file defines the language for both sections and for the matching entries in the sitemap.
import { existsSync, readdirSync, readFileSync } from "node:fs";

export const origin = "https://pajaritos.app";
export const defaultLanguage = "es";
export const home = (language) => (language === defaultLanguage ? "/" : "/" + language + "/");

export function siteLanguages() {
  const folder = new URL("../../locales/", import.meta.url);
  const files = readdirSync(folder)
    .filter((name) => /^[a-z]{2,3}\.json$/.test(name))
    .sort();
  const locales = files.map((file) => {
    const language = file.split(".")[0];
    const strings = JSON.parse(readFileSync(new URL(file, folder), "utf8"));
    if (new Intl.Locale(strings.locale).language !== language) throw new Error("Wrong locale for " + file);
    return [language, strings];
  });
  const strings = Object.fromEntries(locales);
  if (!strings[defaultLanguage]) throw new Error("No default site language");
  return { [defaultLanguage]: strings[defaultLanguage], ...strings };
}

export function screenLanguage(language) {
  const screen = new URL("../../site/img/screens/visits." + language + ".webp", import.meta.url);
  return existsSync(screen) ? language : "en";
}

// A new translation can use the existing Visits artwork until its own cards have been rendered.
export function cardLanguage(language) {
  const present = ["visits", "square"].every((name) =>
    existsSync(new URL(`../../site/img/share/${name}.${language}.png`, import.meta.url)),
  );
  if (present) return language;
  if (language === defaultLanguage || language === "en") throw new Error("Missing sharing images for " + language);
  return "en";
}

export function alternateLinks(languages, section, tag = "link") {
  return [...languages, "x-default"]
    .map((lang) => {
      const path = home(lang === "x-default" ? defaultLanguage : lang) + section;
      return `    <${tag} rel="alternate" hreflang="${lang}" href="${origin}${path}" />\n`;
    })
    .join("");
}

export function sitemap(languages, sections) {
  let xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n';
  for (const section of sections) {
    const links = alternateLinks(languages, section, "xhtml:link");
    for (const language of languages) {
      xml += `  <url>\n    <loc>${origin}${home(language)}${section}</loc>\n${links}  </url>\n`;
    }
  }
  // All app languages use the same address, the site's root, and offline copy.
  return xml + `  <url>\n    <loc>${origin}/</loc>\n  </url>\n</urlset>\n`;
}
