#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const asar = require('../app/node_modules/@electron/asar');
const { analyze, digest } = require('./lib/component-closure.cjs');

const { housingDisposalControls } = require('./lib/housing-disposal-controls.cjs');

const archive = process.argv[2];
if (!archive) throw Error('请提供经过授权的村务通 3.5.0 app.asar');
const root = path.join(__dirname, '../app/src/renderer/foundation/vendor');
const runtimePath = path.join(root, 'assets/foundation-runtime.mjs');
const bundle = 'cwt-Fe/dist/assets/index-Dnk1aesN.js';
const stylesheet = 'cwt-Fe/dist/assets/index-Blchel-O.css';
const source = asar.extractFile(archive, bundle).toString();
const css = asar.extractFile(archive, stylesheet).toString();
const sourceHash = '9cfe957191dfbb79109cc16e243dbef4340f45d001822a5f57a098877331b961';
const cssHash = '9df6c07f4ff23edc18f7ae00b2fe57be566b8e46e01c85ca71b50df173be5d36';
if (digest(source) !== sourceHash || digest(css) !== cssHash) throw Error('参考应用组件版本不一致');

const reference = analyze(source);
const runtime = fs.readFileSync(runtimePath, 'utf8').replace(/\nexport const community350Bindings = [^\n]*;\n/g, '\n');
const local = analyze(runtime);
const signatures = new Map();
for (const node of local.nodes.values()) {
  if (!signatures.has(node.signature)) signatures.set(node.signature, []);
  signatures.get(node.signature).push(node.name);
}

const roots = { '$ka': 'HousingPage', gPt: 'AppealsPage', qkt: 'MeetingsPage' };
const libraryBindings = { z: 'B', H: 'O', g: 'x', V: 'X', b: 'S', r: 'u', yt: 'Vw', Zt: 'Yn' };
const bridge = {
  aa: 'requestCommunity', an: 'useDialogStore', Un: 'useCommunityApp', Ts: 'useCommunityPeople',
  ru: 'listCadres', co: 'useCommunityRouter', Ff: 'useCommunityRoute', Ja: 'onBeforeUnmount', i1: 'router',
  q3t: 'ReferenceHouseholdDialog', vtt: 'ReferenceHouseholdDialog',
  __: 'attachmentUrl', cr: 'attachmentUrl', _pathToServingUrl: 'attachmentUrl',
  nE: 'openCommunityAttachment', ZU: 'saveVisitAttachment', X_t: 'saveMeetingAttachment',
  PIt: 'saveHousingAttachment', JOe: 'VisitAttachmentUploadDialog',
  _5t: 'loadArchiveLibrary', Gf: 'RelatedLandDialog', communityAttachmentBytes: 'attachmentBytes', ui: 'communityNotifications', pa: 'onMounted',
};
const emitNodes = new Map(), aliases = new Map();
const unresolved = [];
const use = name => {
  if (aliases.has(name) || emitNodes.has(name)) return;
  if (bridge[name]) { aliases.set(name, bridge[name]); return; }
  const node = reference.nodes.get(name);
  if (!node) {
    if (!['Array', 'Boolean', 'Date', 'Error', 'File', 'FileReader', 'FormData', 'Function', 'Image', 'Intl', 'JSON',
      'Map', 'Math', 'NaN', 'Number', 'Object', 'Promise', 'RegExp', 'ResizeObserver', 'Set', 'String', 'Symbol',
      'URL', 'URLSearchParams', 'Uint8Array', 'WeakMap', 'clearInterval', 'clearTimeout', 'console', 'decodeURIComponent',
      'document', 'encodeURIComponent', 'fetch', 'globalThis', 'isNaN', 'localStorage', 'location', 'navigator',
      'parseFloat', 'parseInt', 'setInterval', 'setTimeout', 'window'].includes(name)) unresolved.push(name);
    return;
  }
  const equivalent = signatures.get(node.signature);
  // Similar API functions can have identical syntax yet point to different
  // resources through a captured path constant. Retain their original paths.
  const existing = libraryBindings[name] || (!node.deps.includes('aa') && node.raw.length >= 50 && equivalent?.length === 1 ? equivalent[0] : '');
  if (existing) {
    if (!local.nodes.has(existing)) throw Error('当前界面运行库缺少 ' + existing);
    aliases.set(name, 'bindings[' + JSON.stringify(existing) + ']');
    return;
  }
  emitNodes.set(name, node);
  node.deps.forEach(use);
};
Object.keys(roots).forEach(use);
if (emitNodes.has('S5t')) use('communityAttachmentBytes');
if (unresolved.length) throw Error('参考组件有未对应依赖 ' + [...new Set(unresolved)].join(', '));

const declarations = [...emitNodes.values()].sort((a,b) => a.node.start - b.node.start);
function componentCode(item) {
  if (['KAt', 'CXe'].includes(item.name)) return item.raw.replace(/\b(A|s)\("a",\{([^{}]{0,90}?)href:"javascript:void\(0\)"/gu, '$1("button",{$2type:"button"');
  if (item.name === 'vPt') return item.raw.replace(',a.refreshVisitReminders()', '');
  if (item.name === 'Kkt') return item.raw.replace('G_t({limit:500})', 'G_t({limit:100000})');
  if (['_ba', 'YNt'].includes(item.name)) return item.raw.replaceAll('window.api.readExcelColumns', 'window.api.readFoundationExcelColumns');
  if (item.name === 'h1a') return item.raw.replace('"default-expand-all":"",', '');
  if (item.name === 'Ska') return housingDisposalControls(item.raw
    .replace('__name:"index",setup(e)', '__name:"index",props:{openReviewedImport:Function},setup(e)')
    .replace('setup(e){const t=Ff()', 'setup(e){const housingTable=z(null),t=Ff()')
    .replace('function Y(Et){Et==="import_overwrite"?', 'function Y(Et){if(Et==="import_overwrite"&&e.openReviewedImport){const tt=c.value,nt=tt?.type==="buildings"?tt.id:tt?.type==="units"?i.value.find(fe=>fe.id===tt.id)?.buildingId:void 0;e.openReviewedImport({siteId:tt?.type==="sites"?tt.id:o.value.find(fe=>fe.id===nt)?.siteId,buildingId:nt});return}Et==="import_overwrite"?')
    .replace('批量导入（全量覆盖更新）', '导入 Excel（智能识别）')
    .replace('批量导入（仅补充空缺字段）', '高级导入（商户与自定义字段）')
    .replace('da((g(),ee(r(kn),{data:Xe.value,stripe:"",border:"",size:"small",class:"housing-table"',
      's("div",{class:"housing-table-viewport"},[da((g(),ee(r(kn),{ref:housingTable,data:Xe.value,stripe:"",border:"",size:"small",height:"100%",class:"housing-table"')
    .replace('[[nt,_.value]]),b(r(ds),{"current-page":y.value',
      '[[nt,_.value]])]),b(r(ds),{"current-page":y.value')
    .replace('tt[14]||(tt[14]=ne=>y.value=ne),"page-size":w.value,"onUpdate:pageSize":tt[15]||(tt[15]=ne=>w.value=ne),class:"housing-pagination"',
      'tt[14]||(tt[14]=ne=>{y.value=ne;housingTable.value?.setScrollTop(0)}),"page-size":w.value,"onUpdate:pageSize":tt[15]||(tt[15]=ne=>{w.value=ne;housingTable.value?.setScrollTop(0)}),class:"housing-pagination"'));
  if (item.name === 'ZMt') {
    const field = 'b(r(In),{label:"房屋用途"},{default:k(()=>[V(T(r(Qd)(e.property.propertyType)),1)]),_:1})';
    return item.raw.replace(field, 'b(r(In),{label:"户主姓名"},{default:k(()=>[V(T(e.property.ownerName||"—"),1)]),_:1}),'
      + 'b(r(In),{label:"户主手机号"},{default:k(()=>[V(T(e.property.ownerPhone||"—"),1)]),_:1}),' + field);
  }
  if (item.name === 'Wwt') return item.raw.replace('D.url&&window.open(D.url,"_blank")', 'D.url&&nE({url:D.url,name:D.name})');
  if (item.name === 'S5t') return item.raw.replace('const M=await fetch(F);if(!M.ok)throw new Error(`HTTP状态码 ${M.status}`);const N=await M.arrayBuffer();',
    'const N=communityAttachmentBytes(P);');
  if (item.name !== 'Fze') return item.raw;
  const beginning = item.raw.indexOf('async function ce(Ie){');
  const end = item.raw.indexOf('}', item.raw.indexOf('佐证附件上传保存失败', beginning));
  if (beginning < 0 || end < 0) throw Error('无法识别诉求附件入口');
  return (item.raw.slice(0, beginning) + 'async function ce(Ie){return ZU(Ie)}' + item.raw.slice(end + 1))
    .replace('!Fe.relativePath.startsWith("data:")?Fe.relativePath', '(!Fe.relativePath.startsWith("data:")||cr(Fe.relativePath))?Fe.relativePath');
}
const imports = [...new Set(Object.values(bridge))].filter(name => [...aliases.values()].includes(name));
const fromRuntime = imports.filter(name => ['useDialogStore','router','onMounted','onBeforeUnmount'].includes(name));
const fromResident = imports.filter(name => name === 'ReferenceHouseholdDialog');
const fromBridge = imports.filter(name => !fromRuntime.includes(name) && !fromResident.includes(name));
const bindings = [...new Set([...aliases.values()].filter(value => value.startsWith('bindings[')).map(value => JSON.parse(value.slice(9,-1))))].sort();
function updatePlaceLabels(source) {
  return source
    .replace(/String\((\w+)\|\|""\)\.localeCompare\(String\((\w+)\|\|""\),"zh-CN",\{numeric:!0\}\)/gu, 'compareHousingLabels($1,$2)')
    .replace('o.value={...q,siteName:(W', 'o.value={...q,siteId:W?.id,siteName:(W')
    .replace('footer:k(()=>[s("div",vXe,[', 'footer:k(()=>[s("div",vXe,[propertyRepairAction(e.record,o.value?.siteId,e.readOnly),')
    .replaceAll('三小', '九小')
    .replace('isThreeSmall:["是否九小场所","九小场所","九小","isThreeSmall"]',
      'isThreeSmall:["是否九小场所","九小场所","九小","是否三小场所","三小场所","三小","isThreeSmall"]')
    .replace('threeSmallType:["九小场所类别","场所类别","九小类别","九小类型","threeSmallType"]',
      'threeSmallType:["九小场所类别","场所类别","九小类别","九小类型","三小场所类别","三小类别","三小类型","threeSmallType"]')
    .replaceAll('"y","九小","九小场所"].includes', '"y","九小","九小场所","三小","三小场所"].includes');
}
const importsText = [
  "import { community350Bindings as bindings, " + fromRuntime.join(', ') + " } from './assets/foundation-runtime.mjs';",
  fromResident.length ? "import { " + fromResident.join(', ') + " } from './reference300.mjs';" : '',
  "import { compareHousingLabels, propertyRepairAction, " + fromBridge.join(', ') + " } from '../community350-bridge.mjs';",
].join('\n');
const generated = updatePlaceLabels([
  '// Authorized component migration from 村务通 3.5.0. Regenerate with scripts/import-community350-reference.cjs.',
  importsText,
  ...[...aliases].map(([name, value]) => 'const ' + name + ' = ' + value + ';'),
  ...declarations.map(item => (item.kind ? item.kind + ' ' : '') + componentCode(item) + ';'),
  'export { ' + Object.entries(roots).map(([name, exported]) => name + ' as ' + exported).join(', ') + ' };',
].join('\n') + '\n');
analyze(generated);
const scopes = new Set(generated.match(/data-v-[a-f0-9]+/g) || []);
function scopedCss(text) {
  let result = '', offset = 0;
  while (offset < text.length) {
    const start = text.indexOf('{', offset);
    if (start < 0) break;
    const head = text.slice(offset, start);
    let end = start + 1, depth = 1, quoted = '';
    for (; end < text.length && depth; end++) {
      const token = text[end];
      if (quoted) {
        if (token === '\\') end++;
        else if (token === quoted) quoted = '';
      } else if (token === '"' || token === "'") quoted = token;
      else if (token === '{') depth++;
      else if (token === '}') depth--;
    }
    const body = text.slice(start + 1, end - 1);
    if (/^\s*@(media|supports|layer|container)/u.test(head)) {
      const nested = scopedCss(body);
      if (nested) result += head + '{' + nested + '}';
    } else if ([...scopes].some(scope => head.includes(scope))) result += head + '{' + body + '}';
    offset = end;
  }
  return result;
}
const adaptedCss = '/* Authorized scoped components from 村务通 3.5.0. */\n' + scopedCss(css) + '\n';
fs.writeFileSync(runtimePath, runtime + '\nexport const community350Bindings = { ' + bindings.join(', ') + ' };\n');
fs.writeFileSync(path.join(root,'community350.mjs'), generated);
fs.writeFileSync(path.join(root,'community350.css'), adaptedCss);
console.log(JSON.stringify({ declarations: declarations.length, scopes: scopes.size, jsBytes: generated.length, cssBytes: adaptedCss.length }));
