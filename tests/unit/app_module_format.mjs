// The module hook that app_modules.mjs registers: every .js file under app/ loads as an ES module.
import { readFile } from 'node:fs/promises';

const APP = new URL('../../app/', import.meta.url).href;

export async function load(url, context, nextLoad) {
  if (!url.startsWith(APP) || !url.endsWith('.js')) return nextLoad(url, context);
  return { format: 'module', source: await readFile(new URL(url), 'utf8'), shortCircuit: true };
}
