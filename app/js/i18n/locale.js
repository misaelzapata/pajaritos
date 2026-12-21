// The first paint and the running app must agree, even before the message tables have loaded.
const locales = { es: "es-AR", en: "en-US", ja: "ja-JP", pt: "pt-BR" };

// Brazilian plural rules put 0 with 1, but the singular messages write the number 1 itself. The European rule keeps
// only 1 singular, so zero takes the plural message.
const pluralLocales = { pt: "pt-PT" };

export function preferredLanguage(saved, device) {
  if (typeof saved === "string" && Object.hasOwn(locales, saved)) return saved;
  const code = (device || "").split("-")[0].toLowerCase();
  return Object.hasOwn(locales, code) ? code : "en";
}

export function localeTag(code) {
  return locales[code];
}

export function pluralLocale(code) {
  return Object.hasOwn(pluralLocales, code) ? pluralLocales[code] : locales[code];
}
