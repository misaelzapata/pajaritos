// The guard of the screen's wording, shared by the tests that read a screen's texts: where a text says «pájaro», in
// any form, once the Spanish species names that hold the word are taken out (a species' own name is data and keeps
// its words, «Pájaro campana»).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const APP = path.join(ROOT, 'app');
const WORD = /pájaro/iu;
// How much of the text around a find a failure shows.
const AROUND = 30;

export const read = file => fs.readFileSync(file, 'utf8');
export const readJson = file => JSON.parse(read(file));

// The Spanish species names that hold the word, longest first. The Argentine list is not in git: without it, the
// world list's names are the exemption.
function speciesNames() {
  const lists = ['models/aves.json', 'models/birds_ar.json'].map(file => path.join(APP, file)).filter(fs.existsSync);
  const names = lists.flatMap(file => {
    const data = readJson(file);
    return (Array.isArray(data) ? data : data.labels).map(label => label[2] || '');
  });
  return [...new Set(names.filter(name => WORD.test(name)))].sort((a, b) => b.length - a.length);
}
const SPECIES = speciesNames();

// Each place in a text where the word is, with the text around it, once the species names are taken out.
export function finds(text, species = SPECIES) {
  if (!WORD.test(text)) return [];
  const rest = species.reduce((left, name) => left.split(name).join(''), text);
  const pattern = new RegExp(`.{0,${AROUND}}pájaro.{0,${AROUND}}`, 'giu');
  return rest.match(pattern) || [];
}

// Every string in a JSON value.
export const stringsOf = value =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(stringsOf) : [];

// The Spanish messages of a screen's folder: its locale table is strict JSON after the export line.
export function spanishMessages(folder) {
  const text = read(path.join(folder, 'locales/es.js'));
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}
