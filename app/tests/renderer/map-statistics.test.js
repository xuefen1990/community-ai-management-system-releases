'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..'),feature=path.join(root,'src/renderer/foundation');
const model=()=>import(path.join(feature,'map-statistics-model.mjs'));
function reference(){const file=fs.readFileSync(path.join(feature,'vendor/statistics-297.mjs'),'utf8');const bindingNames=Object.values(require('../../../scripts/map-statistics-reference-map.json').bindings);const bindings=Object.fromEntries(bindingNames.map(k=>[k,(...args)=>args[0]]));bindings.Kt=component=>component;const context={bindings,console,Date,Map,Set,JSON,Math,Object,Array,String,Number,Boolean,parseInt,parseFloat,isNaN,globalThis:{},window:{},localStorage:{getItem:()=>null},loadStatistics(){},aggregateStatistics(){},openStatisticsScreen(){},statisticsPeopleStore(){},HouseholdStatisticsDetail:{},LandStatisticsDetail:{},StatisticsDomainGate:{},statisticsToast:{},saveStatisticsSettings(){},categoryDefaults:[],statisticsIdentityLabel:v=>String(v),statisticsGraphGroups:()=>[]};
 const code=file.replace(/^import .*;$/gm,'').replace(/export \{aZe as ReferenceStatisticsView,referenceAggregate,j9e as availableStatisticYears\};/,'globalThis.result={referenceAggregate,availableStatisticYears:j9e,views:[MWe,KKe,zqe,LYe,lJe,DQe],root:aZe};');vm.runInNewContext(code,context,{timeout:2000});return context.globalThis.result;}
const raw=()=>Object.fromEntries(['personnel','households','landParcels','financeRecords','serviceRecords','dutyPlans','dutyPeople','documents','certificateRecords','villageGroups','partyMembers','partyDues','partyBranches','partyMeetings','specialCategories','householdLinkGroups','settings','operationLogs'].map(k=>[k,[]]));
test('overview graph stops at groups even when a group is selected',async()=>{
 const {statisticsGroupGraph}=await model();
 const groups=[{id:'east',name:'东一组'},{id:'community',name:'新城家园南苑'}];
 const profile={totalLegalHouseholds:10,groupList:[{name:'东一组',households:7},{name:'新城家园南苑',households:3}],people:[{name:'合成户主',householdId:'h1'}]};
 const all=statisticsGroupGraph(profile,groups,[]);
 assert.deepEqual(all.nodes.map(node=>node.type),['hub','group','group']);
 assert.equal(all.links.length,2);
 assert.ok(all.links.some(edge=>edge.particles.length));
 const group=statisticsGroupGraph(profile,groups,['新城家园南苑']);
 assert.deepEqual(group.nodes.map(node=>node.id),['hub_root','g_community']);
 assert.equal(group.nodes[1].line2,'3户');
 assert.equal(group.links.length,1);
 assert.equal(group.links[0].particles.length,0);
});
test('group drilldown counts each numbered household once and opens its registered head',async()=>{
 const {statisticsGroupHouseholds}=await model();
 const data=[
  {id:'p1',householdNo:'0008',householdId:'home8',name:'合成家属'},
  {id:'p2',householdNo:'8',householdId:'home8',name:'合成户主',relationToHead:'户主'},
  {id:'p3',householdNo:'12',householdId:'home12',name:'另一户居民'},
 ];
 const households=statisticsGroupHouseholds(data);
 assert.deepEqual(households.map(row=>[row.householdNo,row.personId,row.headName,row.memberCount]),
  [['0008','p2','合成户主',2],['12','p3','',1]]);
});
test('drilldown fits connected nodes in the available space',async()=>{
 const {statisticsDrilldownSlots}=await model();
 for(const [width,height] of [[750,196],[450,160],[255,190]]){
  const positions=statisticsDrilldownSlots(width,height);
  assert.ok(positions.length>=6);
  for(const [index,{x,y}] of positions.entries()){
   assert.ok(Math.abs(x)+24<=width/2&&Math.abs(y)+24<=height/2&&Math.hypot(x,y)>=60);
   assert.ok(positions.slice(0,index).every(other=>Math.hypot(x-other.x,y-other.y)>=53));
  }
 }
});
test('group graph fits every household with room between circles, including large groups',async()=>{
 const {statisticsDrilldownLayout}=await model();
 for(const count of [0,6,52,638]){
  const {width,height,slots}=statisticsDrilldownLayout(740,225,count);
  assert.equal(slots.length,count);
  for(const [index,{x,y}] of slots.entries()){
   assert.ok(Math.abs(x)+24<=width/2&&Math.abs(y)+24<=height/2&&Math.hypot(x,y)>=60);
   assert.ok(slots.slice(0,index).every(other=>Math.hypot(x-other.x,y-other.y)>=53));
  }
 }
});
test('map positions validate coordinates and preserve boundary and village name on save',async()=>{const m=await model();assert.deepEqual(m.mapConfiguration({map_center_coordinates:'[34,118]',map_zoom_level:'16',village_name:'测试社区'}),{center:[34,118],zoom:16,villageName:'测试社区'});for(const center of [[91,118],[34,181],[null,1],['',1],'bad'])assert.equal(m.mapConfiguration({map_center_coordinates:center}).center,null);const settings={map_boundary_coords:'[[1,2],[3,4]]',village_name:'原名称',...m.mapChanges([34.12345678,118],15)};assert.equal(settings.map_boundary_coords,'[[1,2],[3,4]]');assert.equal(settings.village_name,'原名称');assert.equal(settings.map_center_coordinates,'[34.123457,118]');const fractional=m.mapChanges([34,118],14.25);assert.equal(m.mapConfiguration(fractional).zoom,14.25);});
test('statistics reads every page and does not silently accept truncated or changing collections',async()=>{const {readAllPages}=await model();let calls=0;const rows=await readAllPages(async()=>({total:5,items:calls++<2?[calls*2-1,calls*2]:[5]}),'/people',{pageSize:2});assert.deepEqual(rows,[1,2,3,4,5]);assert.equal(calls,3);await assert.rejects(readAllPages(async()=>({total:2,items:[]}),'/people'),/不完整/);let counter=0;await assert.rejects(readAllPages(async()=>({total:counter++?3:2,items:[1]}),'/people'),/变动/);});
test('finance totals retain integer cents, date/year validation and existing chart grouping',async()=>{const {financeSummary}=await model();const groups=require('../../src/shared/finance-chart-groups');const records=[{recordDate:'2026-01-01',type:'income',amountCents:10,category:'收入A'},{recordDate:'2026-02-01',type:'income',amountCents:20,category:'收入B'},{recordDate:'2025-01-01',type:'expense',amountCents:400},{recordDate:'2026-02-31',type:'income',amountCents:999},{recordDate:'2026-01-01',type:'unknown',amountCents:999}];const result=financeSummary(records,'2026',groups);assert.equal(result.incomeTotal,.3);assert.equal(result.expenseTotal,0);assert.equal(result.records.length,2);assert.equal(result.incomeCategories.reduce((n,c)=>n+Math.round(c.value*100),0),30);});
test('pinned reference statistics renders real zero data without sample groups',()=>{const {referenceAggregate}=reference(),data=raw();const profile=referenceAggregate(data,new Date(2026,9,30),{selectedYear:'all'});assert.equal(profile.total,0);assert.equal(profile.landCount,0);assert.equal(profile.groupList.length,0);assert.equal(profile.landBrain.groupDistribution.length,0);});
test('reference aggregation covers actual residents, land, finance, duty and yearly data',()=>{const {referenceAggregate}=reference(),data=raw();data.personnel=[{id:'p1',name:'测试居民',gender:'男',birthDate:'1990-01-01',householdId:'h1',householdNo:'001',relationToHead:'户主',registryStatus:'正常',countInPopulation:true}];data.households=[{id:'h1',householdNo:'001'}];data.financeRecords=[{id:'f1',recordType:'income',amountCents:12345,recordDate:'2026-01-01'}];data.landParcels=[{id:'l1',areaSquareMeterX100:250,contractorId:'p1',parcelName:'测试地块'}];const before=JSON.stringify(data),profile=referenceAggregate(JSON.parse(before),new Date(2026,9,30),{selectedYear:'2026'});assert.equal(profile.total,1);assert.equal(profile.householdCount,1);assert.equal(profile.landCount,1);assert.equal(profile.incomeTotal,123.45);assert.equal(JSON.stringify(data),before);});
test('migration has no reference server or embedded map credentials, and all library aliases exist',()=>{const file=fs.readFileSync(path.join(feature,'vendor/statistics-297.mjs'),'utf8');assert.doesNotMatch(file,/https?:\/\/(?!www\.w3\.org)/);assert.doesNotMatch(file,/map_boundary_coords:\s*["']\[\]["']/);assert.match(file,/StatisticsDomainGate/);assert.doesNotMatch(file,/i\.value\.(?:voucherRate|handlerRate|attachmentRate)\|\|100/);assert.doesNotMatch(file,/id:"1",name:"一组"/);assert.doesNotMatch(file,/Me\.push\("第1村民小组"/);const runtime=fs.readFileSync(path.join(feature,'vendor/assets/foundation-runtime.mjs'),'utf8');assert.match(runtime,/export const reference297StatisticsBindings/);});

test('finance completeness retains recorded attachment notes and zero-valued rates',()=>{const {referenceAggregate}=reference(),data=raw();data.financeRecords=[{id:'f1',recordType:'expense',amountCents:100,recordDate:'2026-01-01',attachmentNote:'测试凭证',voucherNo:'',handler:''}];const profile=referenceAggregate(data,new Date(2026,9,30),{selectedYear:'2026'});assert.equal(profile.financeData.auditCompliance.attachmentRate,100);assert.equal(profile.financeData.auditCompliance.voucherRate,0);assert.equal(profile.financeData.auditCompliance.handlerRate,0);});
