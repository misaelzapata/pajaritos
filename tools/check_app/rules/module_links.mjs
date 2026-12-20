// Preload links enumerate the startup modules once; stylesheet links follow their written order.
import { fault, note } from '../findings.mjs';
import { codePrefix, isCutApp, startupModules } from '../modules.mjs';
import { readServiceWorker } from '../service_worker.mjs';

function attributesOf(tag) {
  const result = {};
  const pattern = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const match of tag.matchAll(pattern)) result[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4];
  return result;
}

function sameSet(left, right) {
  return left.length === right.length && new Set(left).size === left.length
    && [...left].sort().every((item, index) => item === [...right].sort()[index]);
}

export const moduleLinks = {
  name: 'links',
  check(app) {
    if (!isCutApp(app)) return [note('exact modulepreloads apply after the cut')];
    const modules = [...startupModules(app)];
    const faults = [];
    const html = app.text('index.html').replace(/<!--[\s\S]*?-->/g, '');
    const links = [...html.matchAll(/<link\b[^>]*>/gi)].map(match => attributesOf(match[0]));
    const preloads = links.filter(link => link.rel?.toLowerCase() === 'modulepreload').map(link => link.href);
    if (!sameSet(preloads, modules)) faults.push(fault('modulepreload links must list every startup module exactly once'));
    const expectedStyles = readServiceWorker(app).styles;
    const styles = links.filter(link => link.rel?.toLowerCase() === 'stylesheet').map(link => link.href);
    const directory = codePrefix(app) + 'css/';
    const styleFiles = app.files().filter(file => file.startsWith(directory) && file.endsWith('.css'));
    if (!expectedStyles || !sameSet(expectedStyles, styleFiles)) {
      faults.push(fault('STYLE_FILES must list every css/ stylesheet exactly once'));
    } else if (JSON.stringify(styles) !== JSON.stringify(expectedStyles)) {
      faults.push(fault('stylesheet links differ from STYLE_FILES order'));
    }
    for (const file of styleFiles) {
      const css = app.text(file).replace(/\/\*[\s\S]*?\*\//g, '');
      if (/(?:^|[;{}])\s*@import\b/im.test(css)) faults.push(fault(`${file}: CSS @import is forbidden`));
    }
    return faults.length ? faults : [note(`${modules.length} modulepreloads and stylesheet order match`)];
  },
};
