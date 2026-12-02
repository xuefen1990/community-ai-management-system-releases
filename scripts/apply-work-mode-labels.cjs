#!/usr/bin/env node
// Add terminology lookups to built-in display literals. Runtime record values,
// route names, field keys, option values and custom names are never inputs here.
'use strict';

const fs = require('node:fs');
const acorn = require('../app/node_modules/acorn');
const { terms } = require('../shared/mobile/work-mode.json');
const needle = new RegExp(terms.flat().sort((a, b) => b.length - a.length).join('|'), 'u');
const hasTerm = value => typeof value === 'string' && needle.test(value) &&
  !/(?:村委模式|社区居委会模式|村居AI管理系统|陆庄社区)/u.test(value);
const token = value => `(globalThis.CommunityWorkModeUi?.text(${JSON.stringify(value)})??${JSON.stringify(value)})`;
const sharedRendererAliases = new Set(['d', 'P']);
const ordinaryElement = /^[a-z][a-z0-9-]*$/u;
const visibleAttribute = new Set(['placeholder','aria-label','title','alt','description','empty-text','emptyText']);

function presentation(source, file) {
  const edits = new Map();
  const root = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const helper = names => new Set(names);
  const elementNames = helper(['h', 'createElementVNode', 'createElementBlock']);
  const textNames = helper(['createTextVNode']);
  const staticNames = helper(['createStaticVNode']);
  const componentNames = helper(['C','S','component','createVNode','createBlock','A','ee','b']);
  const renderAliases = { d:elementNames, P:elementNames, X:textNames, zn:staticNames, S:componentNames, na:componentNames, ve:componentNames, e7:componentNames };
  const runtime = file.endsWith('/foundation-runtime.mjs');
  if (runtime) {
    for (const name of sharedRendererAliases) elementNames.add(name);
    textNames.add('X'); staticNames.add('zn'); componentNames.add('ve');
  }
  for (const [_, local, original] of source.matchAll(/const ([$\w]+)\s*=\s*bindings\["([$\w]+)"\]/gu)) renderAliases[original]?.add(local);
  for (const [_, original, local] of source.matchAll(/\b(d|P|X|zn|S|na|ve|e7)\s*:\s*([$\w]+)\s*[,}]/gu)) renderAliases[original]?.add(local);
  // Direct destructuring shorthand for Vue helpers in generated modules.
  if (/import \{\w+Bindings/u.test(source) && /\bd[,}]/u.test(source.slice(0, 3500))) elementNames.add('d');

  const keyOf = node => node?.name ?? node?.value;
  function add(start, end, value) {
    if (start < end) edits.set(start, { start, end, value });
  }
  function literal(node) {
    if (node?.type === 'Literal' && hasTerm(node.value)) add(node.start, node.end, token(node.value));
  }
  function writeText(node) {
    if (node?.type === 'ConditionalExpression') { writeText(node.consequent); writeText(node.alternate); return; }
    if (node?.type === 'BinaryExpression' && node.operator === '+') { writeText(node.left); writeText(node.right); return; }
    if (node?.type === 'ArrayExpression') { for (const item of node.elements) writeText(item); return; }
    if (node?.type === 'TemplateLiteral') {
      for (const quasi of node.quasis) {
        const value = quasi.value.raw;
        if (hasTerm(value) && !/[<>\\]/u.test(value)) add(quasi.start,quasi.end,'${'+token(value)+'}');
      }
      return;
    }
    literal(node);
  }
  function props(node) {
    if (node?.type !== 'ObjectExpression') return;
    for (const prop of node.properties) if (prop.type === 'Property' && !prop.computed && visibleAttribute.has(keyOf(prop.key))) writeText(prop.value);
  }
  function componentProps(node) {
    if (node?.type !== 'ObjectExpression') return;
    props(node);
    if (node.properties.some(prop => keyOf(prop.key) === 'value' || keyOf(prop.key) === 'prop')) {
      for (const prop of node.properties) if (keyOf(prop.key) === 'label') writeText(prop.value);
    }
  }

  function htmlParts(raw, start, replace) {
    // Match renderable static text and the textual attributes only. A fragment
    // can start inside a tag because template expressions are separate nodes.
    const boundary = raw.indexOf('>');
    const opener = raw.indexOf('<');
    const contentStart = boundary >= 0 && (opener < 0 || boundary < opener) ? boundary + 1 : 0;
    for (const match of raw.matchAll(/(\b(?:placeholder|title|aria-label|alt)\s*=\s*)(["'])([^"'<>]*?)\2/gu)) {
      if (hasTerm(match[3])) replace(start + match.index + match[1].length + 1, match[3]);
    }
    for (const match of raw.slice(contentStart).matchAll(/(<[^>]*>)|([^<>]+)/gu)) {
      if (!match[2] || !hasTerm(match[2])) continue;
      if (/^\s*[^<]*=/u.test(match[2]) && raw[contentStart+match.index-1] !== '>') continue;
      replace(start + contentStart + match.index, match[2]);
    }
  }

  function markup(node) {
    if (node?.type === 'Literal' && typeof node.value === 'string' && /<[a-z]/iu.test(node.value) && hasTerm(node.value)) {
      const fragments = [];
      htmlParts(node.value, 0, (start, value) => fragments.push({ start, end:start+value.length, value }));
      if (!fragments.length) return;
      const pieces=[]; let offset=0;
      for (const fragment of fragments.sort((a,b)=>a.start-b.start)) {
        if (fragment.start<offset) continue;
        if (fragment.start>offset) pieces.push(JSON.stringify(node.value.slice(offset,fragment.start)));
        pieces.push(token(fragment.value));
        offset=fragment.end;
      }
      if (offset<node.value.length) pieces.push(JSON.stringify(node.value.slice(offset)));
      add(node.start,node.end,'('+pieces.join('+')+')');
    }
  }

  function visit(node) {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier') {
      const [tag, attrs, children] = node.arguments;
      if (elementNames.has(node.callee.name) && ordinaryElement.test(tag?.value || '')) {
        props(attrs);
        // Native option text without an explicit value is itself the stored value.
        if (tag.value !== 'option' || attrs?.properties?.some(prop => keyOf(prop.key) === 'value')) writeText(children);
      }
      if (textNames.has(node.callee.name)) writeText(tag);
      if (staticNames.has(node.callee.name)) markup(tag);
      if (componentNames.has(node.callee.name)) componentProps(attrs);
    }
    if (node.type === 'ObjectExpression') {
      const keys = new Set(node.properties.filter(prop => prop.type === 'Property').map(prop => keyOf(prop.key)));
      for (const prop of node.properties) {
        if (prop.type !== 'Property' || prop.computed) continue;
        const key = keyOf(prop.key);
        if (key === 'label' && ['key','value','prop','testId'].some(name => keys.has(name)) ||
            key === 'message' && keys.has('type') || key === 'title' && (keys.has('content') || keys.has('example')) ||
            key === 'content' && keys.has('title') && (keys.has('target') || keys.has('placement')) ||
            ['addBtnLabel','addBtnTitle','description','example'].includes(key)) writeText(prop.value);
      }
    }
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && ['info','warning','success','bindTooltip'].includes(keyOf(node.callee.property))) writeText(node.arguments[0]);
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && keyOf(node.callee.property) === 'book_append_sheet') writeText(node.arguments[2]);
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && ['notify','showToast'].includes(node.callee.name)) writeText(node.arguments[0]);
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && keyOf(node.left.property) === 'textContent') writeText(node.right);
    if (node.type === 'TemplateLiteral' && node.quasis.some(quasi => /<[a-z]/iu.test(quasi.value.raw))) {
      for (const quasi of node.quasis) htmlParts(quasi.value.raw, quasi.start, (start,value) => {
        // Option text doubles as the value in markup without a value attribute.
        if (/<option(?:\s[^>]*)?>[^<]*$/iu.test(source.slice(Math.max(quasi.start,start-90), start)) &&
          !/<option\s[^>]*\bvalue=/iu.test(source.slice(Math.max(quasi.start,start-90),start))) return;
        if (!value.includes('\\')) add(start,start+value.length,'${'+token(value)+'}');
      });
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }

  visit(root);
  let output = source;
  let cursor = source.length;
  for (const edit of [...edits.values()].sort((a,b) => b.start-a.start || b.end-a.end)) {
    if (edit.end > cursor) continue;
    output = output.slice(0, edit.start) + edit.value + output.slice(edit.end);
    cursor = edit.start;
  }
  if (output !== source) acorn.parse(output, { ecmaVersion: 'latest', sourceType: 'module' });
  return output;
}

module.exports = { presentation };
if (require.main === module) for (const file of process.argv.slice(2)) {
  const original = fs.readFileSync(file, 'utf8');
  const adapted = presentation(original, file);
  if (adapted !== original) {
    fs.writeFileSync(file, adapted);
    console.log(file);
  }
}
