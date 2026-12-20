// Resolve lexical names without evaluating code or depending on installed packages.
// References are resolved after declarations are collected, so declaration order does not affect the result.

class Scope {
  constructor(parent = null, ownsVariables = false) {
    this.parent = parent;
    this.ownsVariables = ownsVariables;
    this.names = new Set();
  }

  has(name) {
    return this.names.has(name) || Boolean(this.parent?.has(name));
  }

  variableOwner() {
    return this.ownsVariables ? this : this.parent.variableOwner();
  }
}

// Identifier nodes whose names are neither declared in scope nor in the explicit globals list.
export function unresolvedNames(program, allowedGlobals = new Set()) {
  const references = [];
  const root = new Scope(null, true);

  function reference(node, scope) {
    references.push({ node, scope });
  }

  // A binding pattern can contain computed keys and default values, which are expressions, not declarations.
  function pattern(node, owner, evaluationScope) {
    if (!node) return;
    switch (node.type) {
      case 'Identifier':
        owner.names.add(node.name);
        return;
      case 'RestElement':
        pattern(node.argument, owner, evaluationScope);
        return;
      case 'AssignmentPattern':
        pattern(node.left, owner, evaluationScope);
        visit(node.right, evaluationScope);
        return;
      case 'ArrayPattern':
        for (const element of node.elements) pattern(element, owner, evaluationScope);
        return;
      case 'ObjectPattern':
        for (const property of node.properties) {
          if (property.type === 'RestElement') pattern(property.argument, owner, evaluationScope);
          else {
            if (property.computed) visit(property.key, evaluationScope);
            pattern(property.value, owner, evaluationScope);
          }
        }
        return;
      default:
        throw new Error(`Unsupported binding pattern: ${node.type}`);
    }
  }

  function functionNode(node, outer) {
    if (node.type === 'FunctionDeclaration' && node.id) outer.names.add(node.id.name);
    const nameScope = new Scope(outer);
    if (node.type === 'FunctionExpression' && node.id) nameScope.names.add(node.id.name);
    const parameters = new Scope(nameScope);
    if (node.type !== 'ArrowFunctionExpression') parameters.names.add('arguments');
    for (const parameter of node.params) pattern(parameter, parameters, parameters);
    // Body declarations cannot satisfy a reference in a parameter's default value.
    const bodyScope = new Scope(parameters, true);
    visit(node.body, bodyScope);
  }

  function classNode(node, scope) {
    if (node.type === 'ClassDeclaration' && node.id) scope.names.add(node.id.name);
    const inner = new Scope(scope);
    if (node.id) inner.names.add(node.id.name);
    visit(node.superClass, inner);
    visit(node.body, inner);
  }

  function children(node, scope) {
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (child?.type) visit(child, scope);
      } else if (value?.type) visit(value, scope);
    }
  }

  function visit(node, scope) {
    if (!node) return;
    switch (node.type) {
      case 'Identifier':
        reference(node, scope);
        return;
      case 'Program':
        for (const statement of node.body) visit(statement, scope);
        return;
      case 'BlockStatement': {
        const inner = new Scope(scope);
        for (const statement of node.body) visit(statement, inner);
        return;
      }
      case 'VariableDeclaration':
        for (const declaration of node.declarations) {
          const owner = node.kind === 'var' ? scope.variableOwner() : scope;
          pattern(declaration.id, owner, scope);
          visit(declaration.init, scope);
        }
        return;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        functionNode(node, scope);
        return;
      case 'ClassDeclaration':
      case 'ClassExpression':
        classNode(node, scope);
        return;
      case 'CatchClause': {
        const inner = new Scope(scope);
        pattern(node.param, inner, inner);
        visit(node.body, inner);
        return;
      }
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement': {
        const inner = new Scope(scope);
        for (const field of ['init', 'test', 'update', 'left', 'right', 'body']) visit(node[field], inner);
        return;
      }
      case 'SwitchStatement': {
        visit(node.discriminant, scope);
        const inner = new Scope(scope);
        for (const branch of node.cases) visit(branch, inner);
        return;
      }
      case 'ImportDeclaration':
        for (const specifier of node.specifiers) scope.names.add(specifier.local.name);
        return;
      case 'ExportNamedDeclaration':
        visit(node.declaration, scope);
        if (!node.source) for (const specifier of node.specifiers) reference(specifier.local, scope);
        return;
      case 'ExportDefaultDeclaration':
        visit(node.declaration, scope);
        return;
      case 'ExportAllDeclaration':
      case 'MetaProperty':
        return;
      case 'Property':
      case 'MethodDefinition':
        if (node.computed) visit(node.key, scope);
        visit(node.value, scope);
        return;
      case 'MemberExpression':
        visit(node.object, scope);
        if (node.computed) visit(node.property, scope);
        return;
      case 'LabeledStatement':
        visit(node.body, scope);
        return;
      case 'BreakStatement':
      case 'ContinueStatement':
        return;
      default:
        children(node, scope);
    }
  }

  visit(program, root);
  return references.filter(({ node, scope }) => !scope.has(node.name) && !allowedGlobals.has(node.name))
    .map(({ node }) => node);
}
