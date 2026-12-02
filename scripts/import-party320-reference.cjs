#!/usr/bin/env node
'use strict';
// Component-only, pinned migration. Reference authentication/bootstrap and data
// are never evaluated or imported. Re-running produces identical artifacts.
const fs=require('node:fs'),path=require('node:path');
const asar=require('../app/node_modules/@electron/asar');
const {analyze,digest}=require('./lib/component-closure.cjs');
const {adaptNode,adaptRoster}=require('./party320-adaptations.cjs');
const manifest=require('./party320-reference-map.json');
const archive=process.argv[2];if(!archive)throw Error('请提供已核对的村务通 3.2.0 app.asar');
const root=path.resolve(__dirname,'..'),vendor=path.join(root,'app/src/renderer/foundation/vendor');
const source=asar.extractFile(archive,'cwt-Fe/dist/assets/'+manifest.bundle).toString();
const css=asar.extractFile(archive,'cwt-Fe/dist/assets/'+manifest.css).toString();
const roster=asar.extractFile(archive,manifest.roster).toString();
if(digest(source)!==manifest.bundleSha256||digest(css)!==manifest.cssSha256||digest(roster)!==manifest.rosterSha256)throw Error('参考资源已变化，停止迁入，请重新核对');
const reference=analyze(source),runtimePath=path.join(vendor,'assets/foundation-runtime.mjs');
let runtime=fs.readFileSync(runtimePath,'utf8').replace(/\nexport const party320Bindings = [^\n]*;\n/g,'');
const target=analyze(runtime);
const special=new Set(['useDialogStore','onMounted','ref','computed','useReferencePeopleStore','ResidentEditor','HouseholdDialog','loadParty320','savePartyMember','ensurePartyMember','removePartyMember','mergePartyPeople','normalizePartyDues','referenceRequest','useRouter','useRoute']);
const names=[...new Set(Object.values(manifest.bindings).filter(n=>!special.has(n)))].sort();
for(const name of names)if(!target.nodes.has(name))throw Error('当前运行库缺少组件依赖：'+name);
runtime+='\nexport const party320Bindings = { '+names.join(', ')+' };\n';
const aliases=Object.entries(manifest.bindings).map(([from,to])=>to==='loadParty320'?`const ${from}=()=>loadParty320({branches:E6,meetings:rj,activists:ij});`:`const ${from}=${special.has(to)?to:'bindings['+JSON.stringify(to)+']'};`).join('\n');
let generated=`// Generated from pinned 村务通 3.2.0 party components. See party320-provenance.json.
import {party320Bindings as bindings,useDialogStore,onMounted,ref,computed,router} from './assets/foundation-runtime.mjs';
import {useReferencePeopleStore,ReferenceResidentEditor,ReferenceHouseholdDialog} from './reference300.mjs';
import {loadParty320,savePartyMember,ensurePartyMember,removePartyMember,removePartyMembers,savePartyDuesBatch,savePartyMeeting,normalizePartyDues,exportPartyDues,referenceRequest} from '../party320-api.mjs';
import {mergePartyPeople} from './party320-roster.mjs';
const ResidentEditor={...ReferenceResidentEditor,__scopeId:'data-v-73527df2'},HouseholdDialog={...ReferenceHouseholdDialog,__scopeId:'data-v-3f389015'};
const useRouter=()=>router,useRoute=()=>router.currentRoute.value;
${aliases}\n`;
const nodes=manifest.nodes.map(name=>{const node=reference.nodes.get(name);if(!node)throw Error('参考声明不存在：'+name);return node;}).sort((a,b)=>a.node.start-b.node.start);
const components=[];
for(const item of nodes){const adapted=adaptNode(item.name,item.raw);generated+=(item.kind?item.kind+' ':'')+adapted+';\n';const name=item.node.init?.properties?.find(p=>p.key?.name==='__name')?.value?.value;if(name)components.push({symbol:item.name,name,sourceSha256:digest(item.raw),adaptedSha256:digest(adapted)});}
generated+=`\nexport {${manifest.root} as PartyView320};\n`;
// Display terminology changes must not alter identity enum values in records.
generated=generated.replaceAll('村民小组','居民小组').replaceAll('搜索村民','搜索居民').replaceAll('在籍村民','在籍居民').replaceAll('一户一档村民','一户一档居民');
analyze(generated);
const scopes=[...new Set([...generated.matchAll(/data-v-[a-f0-9]+/g)].map(m=>m[0]))];
function scopedCss(text){let out='',pos=0;while(pos<text.length){const start=text.indexOf('{',pos);if(start<0)break;const head=text.slice(pos,start);let depth=1,end=start+1,quote='';for(;end<text.length&&depth;end++){const c=text[end];if(quote){if(c==='\\')end++;else if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='{')depth++;else if(c==='}')depth--;}const body=text.slice(start+1,end-1);if(/^\s*@(media|supports|layer)/.test(head)){const child=scopedCss(body);if(child)out+=head+'{'+child+'}';}else if(scopes.some(s=>head.includes(s)))out+=head+'{'+body+'}';pos=end;}return out;}
const generatedCss='/* Generated scoped party 3.2.0 styles. */\n'+scopedCss(css)+'\n';
const adaptedRoster=adaptRoster(roster);analyze(adaptedRoster);
// Finish validation before writing any product files.
fs.writeFileSync(runtimePath,runtime);
fs.writeFileSync(path.join(vendor,'party320.mjs'),generated);
fs.writeFileSync(path.join(vendor,'party320.css'),generatedCss);
fs.writeFileSync(path.join(vendor,'party320-roster.mjs'),'// Generated and adapted for retained historical records and indexed matching.\n'+adaptedRoster);
fs.writeFileSync(path.join(vendor,'party320-provenance.json'),JSON.stringify({...manifest,nodes:nodes.length,bindings:manifest.bindings,components,scopes,scope:'Party only; current resident UI, local/LAN business and permissions retained; no reference data',generatedSha256:digest(generated),generatedCssSha256:digest(generatedCss),adaptedRosterSha256:digest(adaptedRoster)},null,2)+'\n');
console.log(JSON.stringify({nodes:nodes.length,components:components.length,scopes:scopes.length,bytes:generated.length}));
