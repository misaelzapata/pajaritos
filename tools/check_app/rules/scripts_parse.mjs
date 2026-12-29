// Every script of the app parses: the inline scripts of its pages, the script files the pages load and the script
// files beside them. A script that does not parse stops on every phone that gets it, and takes the app or one of
// its workers with it.
//
// A file a page loads is read the way the page loads it, as a classic
// script or as a module; the files under js/ and locales/ are modules; the other script files at the top and under
// workers/ are the service worker and the workers, all classic. Prettier owns source layout; this rule checks syntax.
import { fault, note } from '../findings.mjs';
import { parseJavaScript } from '../javascript.mjs';
import { loadedScriptFiles, pageScripts } from '../page_scripts.mjs';
import { PAGE, SERVICE_WORKER } from '../service_worker.mjs';
import { fileSourceType, moduleFiles } from '../modules.mjs';
import { VERSION_NAME } from '../../version_name.mjs';

const RELEASE_WORKER = new RegExp(`^${VERSION_NAME}/[\\w-]+-worker\\.js$`);

// The fault of one script, or null. `firstLine` is the line of its file where the code starts.
function faultOf(file, code, sourceType, firstLine = 1) {
  if (code.trim() === '' && sourceType !== 'module') return fault(`${file}:${firstLine}: a script with no code`);
  try {
    parseJavaScript(code, sourceType);
    return null;
  } catch (error) {
    if (!(error instanceof SyntaxError) || !error.loc) throw error;
    const reason = error.message.replace(/ \(\d+:\d+\)$/, '');
    return fault(`${file}:${firstLine + error.loc.line - 1}: does not parse: ${reason}`);
  }
}

export const scriptsParse = {
  name: 'scripts',
  check(app) {
    const absent = [PAGE, SERVICE_WORKER].filter(file => !app.isFile(file));
    if (absent.length) return absent.map(file => fault(`${file} is not in the folder`));

    const checked = [];
    let inlineScripts = 0;
    // file: how it is read. A file a page loads first, as the page loads it.
    const scriptFiles = new Map();
    const pages = app.filesAtTheTop('.html');
    for (const page of pages) {
      const html = app.text(page);
      const scripts = pageScripts(html);
      if (page === PAGE && scripts.length === 0) checked.push(fault(`${page}: no script found`));
      for (const script of scripts.filter(script => script.src === null)) {
        inlineScripts += 1;
        checked.push(faultOf(page, script.code, script.sourceType, script.line));
      }
      for (const { file, sourceType, line } of loadedScriptFiles(html)) {
        if (!app.isFile(file)) checked.push(fault(`${page}:${line}: loads ${file}, which is not in the folder`));
        else if (!scriptFiles.has(file)) scriptFiles.set(file, sourceType);
      }
    }
    const workers = app.files().filter(file =>
      (file.startsWith('workers/') && file.endsWith('.js')) || RELEASE_WORKER.test(file));
    for (const file of [...app.filesAtTheTop('.js'), ...workers, ...moduleFiles(app)]) {
      if (!scriptFiles.has(file)) scriptFiles.set(file, fileSourceType(app, file));
    }
    for (const [file, sourceType] of scriptFiles) checked.push(faultOf(file, app.text(file), sourceType));

    const faults = checked.filter(Boolean);
    if (faults.length) return faults;
    return [note(`${inlineScripts} inline scripts of ${pages.length} pages and ${scriptFiles.size} files parse`)];
  },
};
