// Importing a feature declares its values; start-up effects belong to main's guarded calls.
import { fault, note } from '../findings.mjs';
import { parseJavaScript } from '../javascript.mjs';
import { declarationNames, entryModule, isCutApp, isGeneratedBundle, moduleFiles } from '../modules.mjs';
import { VERSION_NAME } from '../../version_name.mjs';

const LOCALE_FILE = new RegExp(`^(?:${VERSION_NAME}/)?locales/`);

const VALUE_CONSTRUCTORS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'MessageChannel']);
const LOOKUP_CALLS = new Set(['$', 'matchMedia', 'document.createElement']);

function callName(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type !== 'MemberExpression' || node.computed) return null;
  const owner = callName(node.object);
  return owner ? `${owner}.${node.property.name}` : null;
}

function pureValue(node) {
  if (!node) return true;
  switch (node.type) {
    case 'Literal':
    case 'Identifier':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression': return true;
    case 'ArrayExpression': return node.elements.every(pureValue);
    case 'ObjectExpression':
      return node.properties.every(item => item.type === 'SpreadElement' ? pureValue(item.argument)
        : (!item.computed || pureValue(item.key)) && pureValue(item.value));
    case 'UnaryExpression': return node.operator !== 'delete' && pureValue(node.argument);
    case 'BinaryExpression':
    case 'LogicalExpression': return pureValue(node.left) && pureValue(node.right);
    case 'ConditionalExpression': return [node.test, node.consequent, node.alternate].every(pureValue);
    case 'SequenceExpression': return node.expressions.every(pureValue);
    case 'TemplateLiteral': return node.expressions.every(pureValue);
    case 'SpreadElement': return pureValue(node.argument);
    case 'ChainExpression': return pureValue(node.expression);
    case 'MemberExpression': return pureValue(node.object) && (!node.computed || pureValue(node.property));
    case 'NewExpression':
      return VALUE_CONSTRUCTORS.has(node.callee.name) && node.arguments.every(pureValue);
    case 'CallExpression': {
      const name = callName(node.callee);
      const contextLookup = node.callee.type === 'MemberExpression' && !node.callee.computed
        && node.callee.property.name === 'getContext' && pureValue(node.callee.object);
      return (LOOKUP_CALLS.has(name) || contextLookup) && node.arguments.every(pureValue);
    }
    default: return false;
  }
}

export const moduleDeclarations = {
  name: 'declarations',
  check(app) {
    if (!isCutApp(app)) return [note('declaration-only feature modules apply after the cut')];
    const faults = [];
    // A start-up bundle carries the bundler's own helpers; the modules it was built from passed this rule.
    const modules = moduleFiles(app).filter(file => !isGeneratedBundle(app, file));
    const entry = entryModule(app);
    for (const file of modules) {
      const locale = LOCALE_FILE.test(file);
      const program = parseJavaScript(app.text(file), 'module');
      const declarations = new Map();
      const exported = [];
      for (const statement of program.body) {
        const where = `${file}:${statement.loc.start.line}`;
        if (statement.type === 'ExportAllDeclaration') faults.push(fault(`${where}: export * is forbidden`));
        if (statement.type === 'ExportDefaultDeclaration' && !locale) {
          faults.push(fault(`${where}: default export is only allowed in locales/`));
        }
        if (statement.type === 'ExportDefaultDeclaration'
          && ['ArrowFunctionExpression', 'FunctionExpression'].includes(statement.declaration.type)) {
          faults.push(fault(`${where}: exported function must be a function declaration`));
        }
        if (statement.type === 'ImportDeclaration' || statement.type === 'ExportAllDeclaration') continue;
        const declaration = statement.declaration ?? statement;
        if (declaration.type === 'FunctionDeclaration') {
          if (declaration.id) declarations.set(declaration.id.name, 'function');
        } else if (declaration.type === 'VariableDeclaration') {
          for (const item of declaration.declarations) {
            for (const name of declarationNames(item.id)) declarations.set(name, item.init?.type ?? 'value');
          }
        }
        if (statement.type === 'ExportNamedDeclaration') {
          if (statement.declaration?.type === 'VariableDeclaration') {
            exported.push(...statement.declaration.declarations.flatMap(item => declarationNames(item.id)));
          }
          exported.push(...statement.specifiers.map(item => item.local.name));
        }
        if (file === entry || statement.type === 'ExportNamedDeclaration' && !statement.declaration) continue;
        if (declaration.type === 'FunctionDeclaration') continue;
        if (declaration.type === 'VariableDeclaration' && declaration.kind !== 'var'
          && declaration.declarations.every(item => pureValue(item.init))) continue;
        if (locale && statement.type === 'ExportDefaultDeclaration' && pureValue(declaration)) continue;
        faults.push(fault(`${where}: top level must only declare values; move effects to init`));
      }
      for (const name of exported) {
        if (['ArrowFunctionExpression', 'FunctionExpression'].includes(declarations.get(name))) {
          faults.push(fault(`${file}: exported function ${name} must be a function declaration`));
        }
      }
    }
    return faults.length ? faults : [note(`${modules.length} modules have declaration-only top levels` )];
  },
};
