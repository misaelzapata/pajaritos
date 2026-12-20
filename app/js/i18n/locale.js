// The first paint and the running app must agree, even before the message tables have loaded.
const locales = { es: "es-AR", en: "en-US", ja: "ja-JP" };

export function preferredLanguage(saved, device) {
  if (typeof saved === "string" && Object.hasOwn(locales, saved)) return saved;
  const code = (device || "").split("-")[0].toLowerCase();
  return Object.hasOwn(locales, code) ? code : "en";
}

export function localeTag(code) {
  return locales[code];
}
