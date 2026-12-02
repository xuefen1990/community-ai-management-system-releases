#!/usr/bin/env node
'use strict';
// Targeted, reproducible UI migration. Never run the reference main process.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),asar=require(path.join(root,'app/node_modules/@electron/asar'));
const manifest=require('./map-statistics-reference-map.json');
const vendor=path.join(root,'app/src/renderer/foundation/vendor');
const statisticsFile=path.join(vendor,'statistics-297.mjs');
if(process.argv[2]==='--refresh-presentation'){
 const current=fs.readFileSync(statisticsFile,'utf8'),next=adaptPresentation(current);
 require('../app/node_modules/acorn').parse(next,{ecmaVersion:'latest',sourceType:'module'});
 if(next!==current)fs.writeFileSync(statisticsFile,next);
 process.exit(0);
}
const archive=process.argv[2];if(!archive)throw Error('请提供已核对的村务通 v2.9.7 app.asar');
const source=asar.extractFile(archive,`cwt-Fe/dist/assets/${manifest.bundle}`).toString();
if(crypto.createHash('sha256').update(source).digest('hex')!==manifest.sha256)throw Error('参考包哈希变化，请重新核对模块范围');
const aliases=Object.entries(manifest.bindings).filter(([key])=>!manifest.localBindings.includes(key));
const runtimePath=path.join(vendor,'assets/foundation-runtime.mjs');
let runtime=fs.readFileSync(runtimePath,'utf8').replace(/\nexport const reference297StatisticsBindings = [^\n]*;\n/g,'');
runtime+=`\nexport const reference297StatisticsBindings = { ${[...new Set(aliases.map(([,n])=>n))].join(', ')} };\n`;
// Existing runtime changes are preserved; this adds only reviewed library exports.
fs.writeFileSync(runtimePath,runtime);
const bridge=['loadStatistics','aggregateStatistics','openStatisticsScreen','statisticsPeopleStore','HouseholdStatisticsDetail','LandStatisticsDetail','statisticsToast','saveStatisticsSettings','categoryDefaults','statisticsIdentityLabel','statisticsGraphGroups'];
let code=`// Generated from pinned v2.9.7 statistics UI. No reference authentication, requests or bootstrap.\nimport {reference297StatisticsBindings as bindings} from './assets/foundation-runtime.mjs';\nimport {${bridge.join(',')}} from '../map-statistics-api.mjs';\nconst {${aliases.map(([key,n])=>`${n}:${key}`).join(',')}}=bindings;\nconst q9e=loadStatistics,dk=aggregateStatistics,qb=openStatisticsScreen,Gu=statisticsPeopleStore,N0=HouseholdStatisticsDetail,P0=LandStatisticsDetail,Ht=statisticsToast,Jb=saveStatisticsSettings,yd=categoryDefaults;\nimport {loadScript} from '../extensions.mjs';
async function ensureExportTools() {
  try { await loadScript('js/core/xlsx.full.min.js'); return true; }
  catch (error) { Ht.error(error.message); return false; }
}
const tn=new Proxy({},{get:(_t,k)=>window.XLSX.utils[k]}),Yo=(...args)=>window.XLSX.writeFile(...args);\n`;
function once(text,from,to){if(text.split(from).length!==2)throw Error('迁入适配锚点变化: '+from);return text.replace(from,to);}
for(const item of manifest.nodes){let text=source.slice(item.start,item.end);if(item.name==='dk')text=once(text,'function dk(', 'function referenceAggregate(');
if(item.name==='Iz'){
 text=once(text,'function Iz(e=[],t=[],a=new Map,n=new Map,s=""){const l=new Map,r=new Map;',`function Iz(e=[],t=[],a=new Map,n=new Map,s=""){const l=new Map,r=new Map;const firstCard = new Map(), firstName = new Map();
t.forEach((person,index) => {
  const card = person.idCard || person.id_card;
  if (card && !firstCard.has(card)) firstCard.set(card,index);
  if (person.name && !firstName.has(person.name)) firstName.set(person.name,index);
});
// Preserve the first matching row in source order, including historical name/card conflicts.
const matchResident = (card,name) => t[Math.min(firstCard.get(card) ?? Infinity, firstName.get(name) ?? Infinity)];
`);
 text=once(text,'t.find(W=>d&&(W.idCard||W.id_card)===d||W.name===(i.name||i.nameSnapshot)&&(i.name||i.nameSnapshot))','matchResident(d,i.name||i.nameSnapshot)');
}
if(item.name==='tZe'){
 text=text.replace('label:"村民一户一档"','label:"居民档案"').replace('在浏览器中全屏打开数据大屏（适合汇报与开会展示）','全屏展示本机数据大屏（适合汇报与开会展示）');
 // Never turn partial/denied datasets into apparently valid zero charts.
 for(const [component,domain]of [['MWe','personnel'],['KKe','party'],['zqe','visit'],['LYe','work'],['lJe','finance'],['DQe','land']])text=once(text,`C(${component},{profile:a.value},null,8,["profile"])`,`C(StatisticsDomainGate,{profile:a.value,domain:"${domain}"},{default:()=>[C(${component},{profile:a.value},null,8,["profile"])]})`);
 text=text.replace('hasBusinessData:!0,loadErrors:[]','hasBusinessData:!0,loadErrors:n.value._loadErrors||[]');
}
if(item.name==='EBe')text=once(text,'function D(){var J,K;const H=y.value;', 'async function D(){if(!await ensureExportTools())return;var J,K;const H=y.value;');
if(item.name==='DWe'){
 text=once(text,'at(()=>a.value,Xe=>{if(Xe!=null&&Xe.settings){const Pt=(Array.isArray(Xe.settings)?Xe.settings:Xe.settings.items||[])','at(()=>a.value.settings,settings=>{if(settings){const Pt=(Array.isArray(settings)?settings:settings.items||[])');
 text=once(text,'function De(){const Xe=Se.value;', 'async function De(){if(!await ensureExportTools())return;const Xe=Se.value;');
 const begin=text.indexOf('Oe=z(()=>'),end=text.indexOf('),xt=z(',begin)+1;if(begin<0||end<=begin)throw Error('人口图谱分组锚点变化');
 text=text.slice(0,begin)+'Oe=z(()=>statisticsGraphGroups(t.profile,$t.value||[]))'+text.slice(end);
 text=once(text,'const Ga=((ca=Oe.value[0])==null?void 0:ca.name)||"一组";','const Ga="未分组";');
 text=text.replace('||"一组",ia=rt.filter','||"未分组",ia=rt.filter');
}
if(item.name==='G9e')text=once(text,'return{id:he.id||"",type:', 'return{attachment_note:String(he.attachmentNote||he.attachment_note||""),remarks:String(he.remarks||""),id:he.id||"",type:');
if(item.name==='sJe'){
 for(const field of ['auditScore','voucherRate','handlerRate','attachmentRate'])text=text.replaceAll(`i.value.${field}||100`,`i.value.${field}??100`);
 text=text.replace('本全景画像严格依据农业农村部','统计结果来自本系统已登记的收支记录。请结合').replace('《农村集体经济组织财务制度》','原始凭证').replace('规范进行资产穿透与核算，所有账目均支持凭证追溯。','核对金额、经办人与附件。');
 text=text.replace('审计评价：村级财务凭证与经办人登记齐全，符合农村集体经济组织合规要求。','登记情况：请在财务收支页面核对凭证编号、经办人与原始附件。');
}
if(['DWe','EBe'].includes(item.name))text=text.replace(/I\(([A-Za-z]+)\.idCard\|\|\1\.id_card\|\|"-"\)/g,'I(statisticsIdentityLabel($1.idCard||$1.id_card||"-"))');
// The reference populated sample households when no real data existed. Remove it.
if(item.name==='W9e')text=once(text,'Me.length===0&&Me.push("第1村民小组","第2村民小组","第3村民小组");','');
if(item.name==='DWe')text=text.replace(/rt\.slice\(0,8\)/g,'[]').replace(/rt\.slice\(0,6\)/g,'[]');
code+=(item.type==='VariableDeclarator'?`${item.kind} `:'')+text+';\n';}
code+=`\nexport {aZe as ReferenceStatisticsView,referenceAggregate,j9e as availableStatisticYears};\n`;
code=code.replace("import {loadStatistics", "import {StatisticsDomainGate,loadStatistics");
code=adaptPresentation(code);
fs.writeFileSync(statisticsFile,code);
const ids=[...new Set([...code.matchAll(/data-v-[a-f0-9]+/g)].map(m=>m[0]))],cssBytes=asar.extractFile(archive,`cwt-Fe/dist/assets/${manifest.css}`);
function filterCss(s){let out='',pos=0;while(pos<s.length){const open=s.indexOf('{',pos);if(open<0)break;const head=s.slice(pos,open);let depth=1,end=open+1,quote='';for(;end<s.length&&depth;end++){const c=s[end];if(quote){if(c==='\\')end++;else if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='{')depth++;else if(c==='}')depth--;}const body=s.slice(open+1,end-1);if(/^\s*@(media|supports|layer)/.test(head)){const child=filterCss(body);if(child)out+=head+'{'+child+'}';}else if(ids.some(id=>head.includes(id)))out+=head+'{'+body+'}';pos=end;}return out;}
fs.writeFileSync(path.join(vendor,'statistics-297.css'),'/* Generated scoped v2.9.7 statistics styles. */\n'+filterCss(cssBytes.toString())+'\n');
const assets=[];for(const file of ['leaflet.js','leaflet.css','images/marker-icon-2x.png','images/marker-icon.png','images/marker-shadow.png']){const bytes=asar.extractFile(archive,'cwt-Fe/dist/libs/leaflet/'+file),dest=path.join(vendor,'leaflet',file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,bytes);assets.push({file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});}
fs.writeFileSync(path.join(vendor,'statistics-297-provenance.json'),JSON.stringify({version:manifest.version,bundle:manifest.bundle,sourceSha256:manifest.sha256,cssSha256:crypto.createHash('sha256').update(cssBytes).digest('hex'),nodes:manifest.nodes.length,scopes:ids,assets},null,2)+'\n');
console.log(JSON.stringify({version:manifest.version,nodes:manifest.nodes.length,bytes:code.length,scopes:ids.length,localMapAssets:assets.length}));

function adaptPresentation(source){
 const graphImport="import {statisticsGroupGraph,escapeStatisticsText} from '../map-statistics-model.mjs';";
 if(source.includes(graphImport))return addHousingStatisticsTab(animateStatisticsOverview(openHouseholdLedger(addGroupHouseholdView(lazyStatisticsTabs(markHouseholdSearch(source))))));
 const start=source.indexOf('const DWe='),end=source.indexOf('\nconst ',start+1);
 if(start<0||end<0)throw Error('户情图谱适配范围已变化');
 let graph=source.slice(start,end);
 const change=(from,to)=>{graph=once(graph,from,to);};
 // The all-groups canvas never builds or draws per-household nodes.
 change('function io(){const Xe=ke.value,rt=Kt.value','function io(){const Xe=ke.value;if(Xe==="all")return statisticsGroupGraph(a.value,Oe.value,Re.value);const rt=Kt.value');
 const remove=(from,to)=>{const first=graph.indexOf(from),last=graph.indexOf(to,first+from.length);if(first<0||last<0)throw Error('户情图谱分支已变化');graph=graph.slice(0,first)+graph.slice(last);};
 remove('}else if(Xe==="group_focus"){','}else if(Xe==="linked"){');
 remove('}else{const oa={id:"hub_root",line1:"全村",line2:"在籍户"','}return na.forEach');
 change('rt.length===0?ke.value="all":rt.length===1?ke.value="group_focus":ke.value="all",fa()', 'Re.value=rt,ke.value="all",fa()');
 change('Xe==="all"?(Re.value=[],ke.value="all"):(Re.value=[Xe],ke.value="group_focus"),fa()', 'Re.value=Xe==="all"||Re.value.length===1&&Re.value[0]===Xe?[]:[Xe],ke.value="all",fa()');
 change('C(u(Jt),{modelValue:bt.value','ke.value==="single"?C(u(Jt),{modelValue:bt.value');
 change('_:1},8,["modelValue"]),C(u(Jt),{modelValue:Re.value','_:1},8,["modelValue"]):le("",!0),C(u(Jt),{modelValue:Re.value');
 change('rt[54]||(rt[54]=o("span",{class:"toolbar-hint-text"},"💡 点击组下钻 · 点击户查看台账",-1))','o("span",{class:"toolbar-hint-text"},ke.value==="all"?"点击圆点聚焦小组或小区":ke.value==="single"?"搜索户主或户号查看单户":"点击家庭圆点查看台账",1)');
 change('Kt.value.length===0?(b(),N("div",Eje','(ke.value==="all"?Oe.value.length:Kt.value.length)===0?(b(),N("div",Eje');
 change('💡 点击快速下钻查看该组全景户','点击聚焦本组或小区，再点恢复总览');
 change('${wa.title||wa.line1}', '${escapeStatisticsText(wa.title||wa.line1)}');
 change('${wa.desc}', '${escapeStatisticsText(wa.desc)}');

 // Repaint the overview on input only and dispose window-level listeners.
 change('qt=null,la=[],aa=[];function fa(){lt=0,Dt=0,Lt=1}', 'qt=null,la=[],aa=[],repaint=()=>{},disposeCanvas=()=>{};function fa(){lt=0,Dt=0,Lt=1,repaint()}');
 change('la=Xe.nodes,aa=Xe.links}return at([ke,ut,Re,Kt],()=>{Yi()},{immediate:!0,deep:!0})', 'la=Xe.nodes,aa=Xe.links,qt=null,dt.value=!1,repaint()}return at([ke,ut,Re,()=>ke.value==="all"?Oe.value:Kt.value],Yi,{immediate:!0})');
 change('Pt.scale&&Pt.scale(window.devicePixelRatio,window.devicePixelRatio))}', 'Pt.scale&&Pt.scale(window.devicePixelRatio,window.devicePixelRatio),repaint())}');
 change('Ga(),Yi();function oa(){Pt.clearRect', 'repaint=()=>{if(nt===null&&rt.offsetWidth)nt=requestAnimationFrame(oa)};const release=()=>{Nt=!1};window.addEventListener("mouseup",release);disposeCanvas=()=>{window.removeEventListener("mouseup",release);window.removeEventListener("resize",Ga);Ha?.disconnect();if(nt!==null)cancelAnimationFrame(nt)};Ga();function oa(){nt=null;Pt.clearRect');
 change('Pt.restore(),nt=requestAnimationFrame(oa)}nt=requestAnimationFrame(oa),Xe.addEventListener','Pt.restore();if(aa.some(edge=>edge.particles.length))repaint()}Xe.addEventListener');
 change(',window.addEventListener("mouseup",()=>{Nt=!1}),Xe.addEventListener("mousemove",ia=>{', ',Xe.addEventListener("mousemove",ia=>{repaint();');
 change('Xe.addEventListener("click",()=>{if(!(Bt>6)&&qt)', 'Xe.addEventListener("mouseleave",()=>{qt=null,dt.value=!1,repaint()}),Xe.addEventListener("click",()=>{repaint();if(!(Bt>6)&&qt)');
 change('Lt=Math.max(.5,Math.min(2.5,Lt*da))})}),Ms(()=>{nt&&cancelAnimationFrame(nt)})','Lt=Math.max(.5,Math.min(2.5,Lt*da)),repaint()})}),Ms(()=>disposeCanvas())');

 const result=source.slice(0,start)+graph+source.slice(end);
 const adapted=once(once(result,'const q9e=loadStatistics',graphImport+'\nconst q9e=loadStatistics'),
   'const y=await q9e();','const y=await q9e({force:v});');
 return addHousingStatisticsTab(animateStatisticsOverview(openHouseholdLedger(addGroupHouseholdView(lazyStatisticsTabs(markHouseholdSearch(adapted))))));
}

function addHousingStatisticsTab(source){
 const moduleImport="import {HousingStatistics} from '../housing-statistics.mjs';";
 let result=source;
 if(!result.includes(moduleImport)){
  result=once(result,'import {loadScript}',moduleImport+'\nimport {loadScript}');
  result=once(result,'{key:"demographics",label:"居民档案"},{key:"party-duty"',
    '{key:"demographics",label:"居民档案"},{key:"housing-brain",label:"房屋与场所"},{key:"party-duty"');
  result=once(result,'[[Ma,r.value==="demographics"]]),Vt(o("div",XQe',
    '[[Ma,r.value==="demographics"]]),r.value==="housing-brain"?C(HousingStatistics,{key:"housing-brain",year:i.value,profile:a.value},null,8,["year","profile"]):le("",!0),Vt(o("div",XQe');
 }
 if(!result.includes('o("h2",null,r.value==="housing-brain"?')){
  result=once(result,`g[5]||(g[5]=In('<div class="cwt-header-info header-info" data-v-d5cbcda6><div style="display:flex;align-items:center;gap:8px;" data-v-d5cbcda6><h2 data-v-d5cbcda6>村情数据全景统计</h2></div><div class="cwt-header-subtitle header-subtitle" data-v-d5cbcda6> 管理系统 <span class="sub-sep" data-v-d5cbcda6>/</span> <span class="active-sub" data-v-d5cbcda6>全景统计</span></div></div>',1))`,
    'o("div",{class:"cwt-header-info header-info"},[o("div",{style:"display:flex;align-items:center;gap:8px"},[o("h2",null,r.value==="housing-brain"?"社区数据全景统计":"村情数据全景统计",1)]),o("div",{class:"cwt-header-subtitle header-subtitle"},[o("span",null,"管理系统"),o("span",{class:"sub-sep"},"/"),o("span",{class:"active-sub"},"全景统计")])])');
 }
 if(!result.includes('sectionVisible?.(key)')){
  result=once(result,'Be(c,w=>o("button"', 'Be(c.filter(tab=>{const key=tab.key==="housing-brain"?"community-housing":tab.key==="land-brain"?"land":null;return !key||globalThis.CommunityWorkModeUi?.sectionVisible?.(key)!==!1}),w=>o("button"');
 }
 return result;
}

function animateStatisticsOverview(source){
 if(source.includes('lastGraphFrame=-Infinity'))return source;
 let result=once(source,',repaint=()=>{if(nt===null&&rt.offsetWidth)nt=requestAnimationFrame(oa)};',
  ';let graphInView=true,lastGraphFrame=-Infinity;const reducedGraphMotion=window.matchMedia("(prefers-reduced-motion: reduce)");repaint=()=>{if(nt===null&&graphInView&&rt.offsetWidth&&!document.hidden)nt=requestAnimationFrame(oa)};const graphVisibility=new IntersectionObserver(([entry])=>{graphInView=entry.isIntersecting;repaint()});graphVisibility.observe(rt);document.addEventListener("visibilitychange",repaint);reducedGraphMotion.addEventListener("change",repaint);');
 result=once(result,'Ha?.disconnect();if(nt!==null)cancelAnimationFrame(nt)};Ga();function oa(){nt=null;Pt.clearRect',
  'Ha?.disconnect();graphVisibility.disconnect();document.removeEventListener("visibilitychange",repaint);reducedGraphMotion.removeEventListener("change",repaint);if(nt!==null)cancelAnimationFrame(nt)};Ga();function oa(time){nt=null;if(!graphInView||document.hidden)return;const flow=!focusedGroup.value&&!reducedGraphMotion.matches&&aa.some(edge=>edge.particles.length);if(flow&&time-lastGraphFrame<30){repaint();return}lastGraphFrame=time;Pt.clearRect');
 result=once(result,'Array.isArray(da.particles)&&da.particles.forEach','flow&&Array.isArray(da.particles)&&da.particles.forEach');
 return once(result,'Pt.restore();if(aa.some(edge=>edge.particles.length))repaint()}','Pt.restore();if(flow)repaint()}');
}

function openHouseholdLedger(source){
 if(source.includes('点击住户打开一户一档'))return source;
 const result=source.replace('activeGraphPeople=z(()=>$t.value.filter(person=>!Hd(person))),','')
  .replace('people:activeGraphPeople.value,','')
  .replace(/focusedGroup\.value\?"(?:点击住户查看档案)?":"点击圆点查看组内住户"/,'focusedGroup.value?"点击住户打开一户一档":"点击圆点查看组内住户"');
 return once(result,'onSwitchHousehold:pn,onLocateLand:ys,onRefresh:qi',
  'onSwitchHousehold:pn,onLocateLand:parcel=>{mt.value=null;ys(parcel)},onRefresh:qi');
}

function addGroupHouseholdView(source){
 if(source.includes('C(StatisticsGroupHouseholds,'))return source;
 let result=once(source,'import {StatisticsDomainGate,','import {StatisticsGroupHouseholds,StatisticsDomainGate,');
 result=once(result,'const $t=z(()=>{var Xe;','const focusedGroup=z(()=>ke.value==="all"&&Re.value.length===1?(oe.value.find(group=>group.name===Re.value[0])||{name:Re.value[0],people:[]}):null);const $t=z(()=>{var Xe;');
 result=once(result,'ke.value==="all"?"点击圆点聚焦小组或小区":ke.value==="single"?',
   'ke.value==="all"?(focusedGroup.value?"点击住户查看档案":"点击圆点查看组内住户"):ke.value==="single"?');
 result=once(result,'点击聚焦本组或小区，再点恢复总览','点击查看组内住户');
 result=once(result,'o("div",$je,[C(u(Ce),{size:"small",onClick:fa}',
   'o("div",$je,[focusedGroup.value?le("",!0):C(u(Ce),{size:"small",onClick:fa}');
 return once(result,'ref:Ee},[o("canvas",{ref_key:"sandboxCanvasRef",ref:fe},null,512),',
   'ref:Ee},[o("canvas",{ref_key:"sandboxCanvasRef",ref:fe},null,512),focusedGroup.value?C(StatisticsGroupHouseholds,{key:focusedGroup.value.name,group:focusedGroup.value,onBack:()=>we("all"),onOpenHousehold:ra}):le("",!0),');
}

function markHouseholdSearch(source){
 if(source.includes('"data-testid":"statistics-household-search"'))return source;
 return once(source,'placeholder:"🔍 搜索户主/户号..."','"data-testid":"statistics-household-search",placeholder:"🔍 搜索户主/户号..."');
}

function lazyStatisticsTabs(source){
 const from='r=B("demographics"),i=B("")',to='visited=B({demographics:!0}),r=B("demographics"),i=B("")';
 if(source.includes(to))return source;
 let result=once(source,from,to);
 result=once(result,'onClick:S=>r.value=w.key','onClick:S=>{visited.value[w.key]=!0,r.value=w.key}');
 for(const [domain,tab,component]of [['party','party-duty','KKe'],['visit','visits-brain','zqe'],['work','duty-brain','LYe'],['finance','finance-brain','lJe'],['land','land-brain','DQe']]){
  const gate=`C(StatisticsDomainGate,{profile:a.value,domain:"${domain}"},{default:()=>[C(${component},{profile:a.value},null,8,["profile"])]})`;
  result=once(result,gate,`visited.value["${tab}"]?${gate}:le("",!0)`);
 }
 return result;
}
