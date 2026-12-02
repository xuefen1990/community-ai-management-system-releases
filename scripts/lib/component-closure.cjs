'use strict';
// Static module dependency analysis. Never evaluates the reference application.
const acorn = require('../../app/node_modules/acorn');
const crypto = require('node:crypto');
const functionTypes = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
function names(pattern, into) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') into.add(pattern.name);
  else if (pattern.type === 'RestElement') names(pattern.argument, into);
  else if (pattern.type === 'AssignmentPattern') names(pattern.left, into);
  else if (pattern.type === 'ArrayPattern') pattern.elements.forEach(p => names(p, into));
  else if (pattern.type === 'ObjectPattern') pattern.properties.forEach(p => names(p.value || p.argument, into));
}
function children(node, visit) {
  for (const [key, value] of Object.entries(node)) {
    if (['start', 'end', 'loc'].includes(key)) continue;
    if (Array.isArray(value)) value.forEach(item => { if (item?.type) visit(item, node, key); });
    else if (value?.type) visit(value, node, key);
  }
}
function freeNames(root) {
  const free = new Set();
  const scope = parent => ({ parent, names: new Set() });
  const bound = (s, name) => s && (s.names.has(name) || bound(s.parent, name));
  function predeclare(statements, s) {
    for (const n of statements) {
      if (n.type === 'VariableDeclaration') n.declarations.forEach(d => names(d.id, s.names));
      if (['FunctionDeclaration', 'ClassDeclaration'].includes(n.type)) names(n.id, s.names);
    }
  }
  function vars(n, s) {
    if (functionTypes.has(n.type)) return;
    if (n.type === 'VariableDeclaration' && n.kind === 'var') n.declarations.forEach(d => names(d.id, s.names));
    children(n, child => vars(child, s));
  }
  function visit(n, s, parent, key) {
    if (!n) return;
    if (functionTypes.has(n.type)) {
      const inner = scope(s); names(n.id, inner.names); n.params.forEach(p => names(p, inner.names)); vars(n.body, inner);
      n.params.forEach(p => { if (p.type === 'AssignmentPattern') visit(p.right, inner, p, 'right'); });
      visit(n.body, inner, n, 'body'); return;
    }
    if (n.type === 'BlockStatement') {
      const inner = scope(s); predeclare(n.body, inner); n.body.forEach(child => visit(child, inner, n, 'body')); return;
    }
    if (n.type === 'VariableDeclarator') { visit(n.init, s, n, 'init'); return; }
    if (n.type === 'CatchClause') {
      const inner = scope(s); names(n.param, inner.names); visit(n.body, inner, n, 'body'); return;
    }
    if (['ForStatement', 'ForInStatement', 'ForOfStatement'].includes(n.type)) {
      const inner = scope(s); predeclare([n.init || n.left].filter(Boolean), inner); children(n, (child, p, k) => visit(child, inner, p, k)); return;
    }
    if (n.type === 'Identifier') {
      if (parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
      if (['Property', 'MethodDefinition', 'PropertyDefinition'].includes(parent?.type) && key === 'key' && !parent.computed) return;
      if (['LabeledStatement', 'BreakStatement', 'ContinueStatement'].includes(parent?.type)) return;
      if (!bound(s, n.name)) free.add(n.name);
      return;
    }
    children(n, (child, p, k) => visit(child, s, p, k));
  }
  const initial = scope(null); if (root.id) names(root.id, initial.names);
  visit(root, initial); return [...free];
}
function canonical(n, parent, key) {
  if (!n || typeof n !== 'object') return typeof n === 'bigint' ? String(n) : n;
  if (Array.isArray(n)) return n.map(item => canonical(item));
  if (n.type === 'Identifier') {
    const property = (parent?.type === 'MemberExpression' && key === 'property' || ['Property', 'MethodDefinition'].includes(parent?.type) && key === 'key') && !parent.computed;
    return ['Identifier', property ? n.name : '_'];
  }
  const out = {};
  for (const [k, v] of Object.entries(n)) if (!['start', 'end', 'loc', 'raw'].includes(k)) out[k] = canonical(v, n, k);
  return out;
}
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
function analyze(source) {
  const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const nodes = new Map();
  for (const statement of ast.body) {
    const s = statement.declaration || statement;
    for (const node of s.type === 'VariableDeclaration' ? s.declarations : ['FunctionDeclaration', 'ClassDeclaration'].includes(s.type) ? [s] : []) {
      if (node.id?.type !== 'Identifier') continue;
      const raw = source.slice(node.start, node.end);
      nodes.set(node.id.name, { name: node.id.name, node, kind: s.kind || '', raw, deps: freeNames(node), signature: digest(JSON.stringify(canonical(node))) });
    }
  }
  return { ast, nodes };
}
module.exports = { analyze, freeNames, canonical, digest };
