#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),asar=require('../app/node_modules/@electron/asar');
const manifest=require('./custom-ledger-reference-map.json'),{adaptNode}=require('./custom-ledger-adaptations.cjs');
const root=path.resolve(__dirname,'..'),archive=process.argv[2];if(!archive)throw Error('请提供已核对的村务通 v2.9.7 app.asar');
const source=asar.extractFile(archive,`cwt-Fe/dist/assets/${manifest.bundle}`).toString();
if(crypto.createHash('sha256').update(source).digest('hex')!==manifest.sha256)throw Error('参考代码版本变化，请先核对模块边界');
const vendor=path.join(root,'app/src/renderer/foundation/vendor'),runtimePath=path.join(vendor,'assets/foundation-runtime.mjs');
const bindings=Object.entries(manifest.bindings).filter(([name])=>!manifest.localBindings.includes(name));
const runtime=fs.readFileSync(runtimePath,'utf8').replace(/\nexport const reference297LedgerBindings = [^\n]*;\n/g,'');
fs.writeFileSync(runtimePath,runtime+`\nexport const reference297LedgerBindings = { ${[...new Set(bindings.map(([,value])=>value))].join(', ')} };\n`);
const bridge=['request','canLedger','archiveLedgerAttachment','archiveMobileLedgerAttachment','ledgerAttachmentUrl','openLedgerAttachment','downloadLedgerTemplate','exportLedgerWorkbook','parseLedgerImport','ledgerToday'];
const moduleSource=`// User-authorized, targeted migration of 村务通 v2.9.7 custom ledgers. No app bootstrap or user data.
import {reference297LedgerBindings as bindings} from './assets/foundation-runtime.mjs';
import {bo as PersonSearchAutocomplete,H0 as MobileUploadQrDialog} from './party-duty-286.mjs';
import {${bridge.join(',')}} from '../custom-ledger-reference-api.mjs';
const {${bindings.map(([name,value])=>`${value}:${name}`).join(',')}}=bindings;
const jt=request,Ph=loader=>loader(),wm=new Proxy({},{get:(_target,key)=>window.XLSX[key]}),Xo=PersonSearchAutocomplete,I0=MobileUploadQrDialog;
${manifest.nodes.map(n=>(n.type==='VariableDeclarator'?`${n.kind} `:'')+adaptNode(n.name,source.slice(n.start,n.end))+';').join('\n')}
export {cUt as CustomLedgerReferenceView,_3 as useCustomLedgerReminders};
`;
fs.writeFileSync(path.join(vendor,'custom-ledger-297.mjs'),moduleSource);
// Keep only this feature's original scoped rules; retain enclosing media rules.
const ids=[...new Set([...moduleSource.matchAll(/data-v-[a-f0-9]+/g)].map(m=>m[0]))];
const cssBytes=asar.extractFile(archive,`cwt-Fe/dist/assets/${manifest.css}`),css=cssBytes.toString();
function filterCss(text){let out='',pos=0;while(pos<text.length){const open=text.indexOf('{',pos);if(open<0)break;const head=text.slice(pos,open);let depth=1,end=open+1,quote='';for(;end<text.length&&depth;end++){const c=text[end];if(quote){if(c==='\\')end++;else if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='{')depth++;else if(c==='}')depth--;}
const body=text.slice(open+1,end-1);if(/^\s*@(media|supports|layer)/.test(head)){const nested=filterCss(body);if(nested)out+=head+'{'+nested+'}';}else if(ids.some(id=>head.includes(id))||/\.custom-(?:module|record|reminder|table|tab|filter)/.test(head))out+=head+'{'+body+'}';pos=end;}return out;}
const featureCss=filterCss(css);fs.writeFileSync(path.join(vendor,'custom-ledger-297.css'),'/* Original scoped custom ledger styles from v2.9.7. */\n'+featureCss+'\n');
fs.writeFileSync(path.join(vendor,'custom-ledger-297-provenance.json'),JSON.stringify({version:manifest.version,bundle:manifest.bundle,sourceSha256:manifest.sha256,cssSha256:crypto.createHash('sha256').update(cssBytes).digest('hex'),scopes:ids,nodes:manifest.nodes.length},null,2)+'\n');
const partyPath=path.join(vendor,'party-duty-286.mjs'),party=fs.readFileSync(partyPath,'utf8');if(!/export\s*\{[^}]*\bbo\b[^}]*\bH0\b[^}]*\}/.test(party))fs.writeFileSync(partyPath,party+'\nexport {bo,H0};\n');
console.log(JSON.stringify({version:manifest.version,nodes:manifest.nodes.length,bytes:moduleSource.length,cssBytes:featureCss.length,scopes:ids.length}));
