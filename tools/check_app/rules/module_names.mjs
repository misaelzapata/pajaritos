// Missing imports are checked in function bodies too, including paths that only run after a device failure.
import { BROWSER_GLOBALS } from '../browser_globals.mjs';
import { fault, note } from '../findings.mjs';
import { parseJavaScript } from '../javascript.mjs';
import { fileSourceType, moduleFiles } from '../modules.mjs';
import { unresolvedNames } from '../module_scope.mjs';

export const moduleNames = {
  name: 'names',
  check(app) {
    const modules = moduleFiles(app).filter(file => fileSourceType(app, file) === 'module');
    const faults = [];
    for (const file of modules) {
      for (const node of unresolvedNames(parseJavaScript(app.text(file), 'module'), BROWSER_GLOBALS)) {
        faults.push(fault(`${file}:${node.loc.start.line}: unresolved name ${node.name}`));
      }
    }
    return faults.length ? faults : [note(`${modules.length} modules have no unresolved names`)];
  },
};
