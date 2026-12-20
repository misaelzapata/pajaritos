// Module addresses are resolved against their file, and must remain inside the app.
import path from 'node:path';
import { fault, note } from '../findings.mjs';
import { parseJavaScript } from '../javascript.mjs';
import { codePrefix, declarationNames, fileSourceType, moduleFiles, walkTree } from '../modules.mjs';

function exportedNames(program) {
  const names = new Set();
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') names.add('default');
    if (statement.type !== 'ExportNamedDeclaration') continue;
    for (const specifier of statement.specifiers) names.add(specifier.exported.name);
    const declaration = statement.declaration;
    if (declaration?.type === 'VariableDeclaration') {
      for (const item of declaration.declarations) for (const name of declarationNames(item.id)) names.add(name);
    } else if (declaration?.id) names.add(declaration.id.name);
  }
  return names;
}

export const moduleImports = {
  name: 'imports',
  check(app) {
    const modules = moduleFiles(app).filter(file => fileSourceType(app, file) === 'module');
    if (!modules.length) return [note('no module tree yet')];
    const prefix = codePrefix(app);
    const files = new Set(app.files());
    if (prefix) {
      for (const file of files) if (file.startsWith(prefix + 'multivista/js/') && file.endsWith('.js')) modules.push(file);
    }
    const faults = [];
    for (const file of modules) {
      const program = parseJavaScript(app.text(file), 'module');
      walkTree(program, (node, parent, key) => {
        const where = `${file}:${node.loc.start.line}`;
        if (node.type === 'MetaProperty' && node.meta.name === 'import') {
          faults.push(fault(`${where}: import.meta is forbidden`));
        }
        const isSource = key === 'source' && /^(?:Import|Export)/.test(parent?.type ?? '');
        if (node.type === 'Literal' && typeof node.value === 'string' && /^\.\.?\//.test(node.value) && !isSource) {
          faults.push(fault(`${where}: a relative address is only allowed in an import`));
        }
        if (node.type === 'TemplateElement' && /^\.\.?\//.test(node.value.cooked ?? '')) {
          faults.push(fault(`${where}: a relative address is only allowed in an import`));
        }
        if (!isSource) return;
        const source = node.value;
        if (node.type !== 'Literal' || typeof source !== 'string' || !/^\.\.?\//.test(source) || !source.endsWith('.js') || /[?#%\\]/.test(source)) {
          faults.push(fault(`${where}: import must be a relative .js path without query or fragment`));
          return;
        }
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), source));
        if (prefix && !target.startsWith(prefix)) {
          faults.push(fault(where + ': imported file belongs to a different release: ' + source));
          return;
        }
        if (target.startsWith('../') || !files.has(target)) {
          faults.push(fault(`${where}: imported file does not exist with exact case: ${source}`));
          return;
        }
        if (parent.type === 'ImportExpression') return;
        let provided;
        try {
          provided = exportedNames(parseJavaScript(app.text(target), 'module'));
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          faults.push(fault(`${where}: imported file ${target} does not parse as a module: ${error.message}`));
          return;
        }
        const requested = parent.type === 'ImportDeclaration'
          ? parent.specifiers.filter(item => item.type !== 'ImportNamespaceSpecifier')
            .map(item => item.type === 'ImportDefaultSpecifier' ? 'default' : item.imported.name)
          : parent.type === 'ExportNamedDeclaration' ? parent.specifiers.map(item => item.local.name) : [];
        for (const name of requested) {
          if (!provided.has(name)) faults.push(fault(`${where}: ${target} does not export ${name}`));
        }
      });
    }
    return faults.length ? faults : [note(`${modules.length} modules use relative imports`)];
  },
};
