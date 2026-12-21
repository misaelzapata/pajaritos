// Compare each translation to the same Spanish forms, including repeated named values.
const translations = { en: "English", ja: "Japanese", pt: "Portuguese" };
export const LANGUAGES = ["es", ...Object.keys(translations)];
export const forms = (entry) => (typeof entry === "string" ? { text: entry } : entry);
export const slots = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function checkTranslations(tables, faults) {
  for (const [language, name] of Object.entries(translations)) {
    const translated = tables[language];
    for (const [id, source] of Object.entries(tables.es)) {
      if (!Object.hasOwn(translated, id)) {
        faults.push(`${name} is missing ${id}`);
        continue;
      }
      const original = forms(source);
      const target = forms(translated[id]);
      if (!original || !target) continue;
      if (!equal(Object.keys(original).sort(), Object.keys(target).sort()))
        faults.push(`${language}:${id}: plural forms differ between languages`);
      for (const [form, text] of Object.entries(original)) {
        if (typeof text === "string" && typeof target[form] === "string" && !equal(slots(text), slots(target[form])))
          faults.push(`${language}:${id}:${form}: placeholders differ between languages`);
      }
    }
    for (const id of Object.keys(translated)) {
      if (!Object.hasOwn(tables.es, id)) faults.push(`${name} has extra ${id}`);
    }
  }
}
