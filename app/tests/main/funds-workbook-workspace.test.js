'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),XLSX=require('xlsx');
const {LanWorkspaceService}=require('../../src/main/lan-workspace-service');
const {RemoteDatabaseStore}=require('../../src/main/remote-database-store');
const {JsonDatabaseStore}=require('../../src/main/database-store');
const {FoundationBusinessService}=require('../../src/main/foundation-business-service');
const {FoundationAuthService}=require('../../src/main/foundation-auth-service');
const {FundsWorkbookFiles}=require('../../src/main/funds-workbook-files');
const M=require('../../src/shared/funds-workbook-model');
const card='11010519491231002X';
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'funds-workspace-'));
 const profiles={owner:{id:'owner',mainAccountId:'owner',role:'main_account',isActive:true,name:'合成主账号'},viewer:{id:'viewer',mainAccountId:'owner',role:'member',isActive:true,permissions:{funds:['view'],personnel:['view']}},editor:{id:'editor',mainAccountId:'owner',role:'member',isActive:true,permissions:{funds:['view','create','update','delete'],personnel:['view']}}};
 const lan=new LanWorkspaceService({userDataPath:root,port:0,mobilePort:0,miniProgramPort:0,host:'127.0.0.1',discovery:false,fetchImpl:async(url,options)=>({ok:true,status:200,json:async()=>url.endsWith('/entitlement')?{valid:true,plan:'permanent'}:{user:profiles[options.headers.Authorization.slice(7)]}})});
 t.after(async()=>{await lan.stop();await fs.rm(root,{recursive:true,force:true});});
 await lan.initialize({ownerId:'owner',cloudBaseUrl:'https://synthetic.invalid',data:{personnel:[{id:'p',name:'合成甲',id_card:card,phone:'无',oldFalse:false,oldZero:0}],financeRecords:[{id:'untouched',amount:123}],settings:{villageName:'合成社区'}}});
 const calls=[];
 function client(who='owner'){
  const authService={session:{user:profiles[who],token:who},getStatus:async()=>({authenticated:true,account:profiles[who],entitlement:{type:'licensed'}}),getWorkspaceBaseUrl:async()=>`http://127.0.0.1:${lan.info().port}`,subscribeWorkspaceChanges:async callback=>{lan.events.on('change',callback);return()=>lan.events.off('change',callback);},request:async(route,options={})=>{calls.push({route,method:options.method||'GET'});const response=await fetch(`http://127.0.0.1:${lan.info().port}/api${route}`,{method:options.method||'GET',headers:{Authorization:`Bearer ${who}`,'Content-Type':'application/json'},...(options.body?{body:JSON.stringify(options.body)}:{})});const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error||'请求失败'),{status:response.status});return data;}};
  const store=new RemoteDatabaseStore({authService,localStore:new JsonDatabaseStore({userDataPath:root}),localWorkspaceService:{dataDirectoryFor:()=>path.join(root,'data'),info:()=>lan.info(),config:lan.config}});
  const auth=new FoundationAuthService({authService}),business=new FoundationBusinessService({store,authorize:scope=>auth.authorize(scope)});
  return {store,business};
 }
 return {root,lan,calls,profiles,client};
}
const command=(business,action,body={})=>business.request({path:'/api/v3/funds-workbooks',method:['create','reuse','copy','template'].includes(action)?'POST':'PATCH',body:{action,...body}});
test('real host workspace can create/save/reopen/import annual project without generic database PUT',async t=>{
 const f=await fixture(t),{store,business}=f.client();await store.read();
 let r=await command(business,'create',{year:2026,templateId:'workbook-farmland',name:'2026年合成补贴'});assert.equal(r.ok,true,JSON.stringify(r));let p=r.data.project;
 r=await command(business,'save',{id:p.id,baseRevision:p.revision,project:{...p,name:'已保存年度项目'}});assert.equal(r.ok,true,JSON.stringify(r));p=r.data.project;
 const reopened=f.client();assert.equal((await reopened.business.request({path:'/api/v3/funds-workbooks?id='+p.id})).data.project.name,'已保存年度项目');
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['姓名','身份证号','亩数','补贴标准','补贴金额','联系电话'],['合成甲',card,3,120,360,'13800000000']]),'主表');const file=path.join(f.root,'synthetic.xlsx');XLSX.writeFile(wb,file);
 const files=new FundsWorkbookFiles({userDataPath:f.root,store}),book=await files.read(file);
 r=await command(business,'import',{id:p.id,baseRevision:p.revision,workbook:book,options:{primarySheet:'主表',useSourceLayout:true}});assert.equal(r.ok,true,JSON.stringify(r));p=r.data.project;
 assert.equal(p.entries.length,1);assert.equal(p.entries[0].personId,'p');assert.equal(p.entries[0].amountCents,36000);
 const persisted=await f.lan.readWorkspace();assert.equal(persisted.data.personnel[0].phone,'13800000000');assert.equal(persisted.data.personnel[0].oldFalse,false);assert.equal(persisted.data.personnel[0].oldZero,0);assert.equal(persisted.data.financeRecords[0].id,'untouched');
 assert.equal((await store.read()).fundsWorkbookProjects[0].entries.length,1);assert(!f.calls.some(c=>c.route==='/unit/workspace/data'&&c.method==='PUT'));
 assert((await fs.readdir(path.join(f.root,'data','backups'))).length>0);
 const snapshot=await store.read();await assert.rejects(()=>store.write({...snapshot,fundsWorkbookProjects:[]}),/专用办理入口/);assert.equal((await f.lan.readWorkspace()).data.fundsWorkbookProjects.length,1);
});
test('shared annual project command still enforces funds/resident permissions and revision checks',async t=>{
 const f=await fixture(t),owner=f.client(),editor=f.client('editor'),viewer=f.client('viewer');
 let r=await command(owner.business,'create',{year:2026,templateId:'workbook-farmland'});assert.equal(r.ok,true,JSON.stringify(r));const p=r.data.project;
 r=await command(viewer.business,'create',{year:2026,templateId:'workbook-farmland'});assert.equal(r.error.code,'FORBIDDEN');
 r=await command(editor.business,'save',{id:p.id,baseRevision:p.revision,project:{...p,name:'无居民修改权限'}});assert.equal(r.error.code,'FORBIDDEN');
 r=await command(owner.business,'save',{id:p.id,baseRevision:p.revision-1,project:p});assert.equal(r.error.code,'VERSION_CONFLICT');assert.equal((await f.lan.readWorkspace()).data.fundsWorkbookProjects[0].name,p.name);
 const direct=await fetch(`http://127.0.0.1:${f.lan.info().port}/api/unit/workspace/business`,{method:'POST',headers:{Authorization:'Bearer viewer','Content-Type':'application/json'},body:JSON.stringify({path:'/api/v3/funds-workbooks',method:'POST',body:{action:'create',year:2026,templateId:'workbook-farmland'}})});assert.equal((await direct.json()).error.code,'FORBIDDEN');
});

test('real workspace copy -> roster template -> fresh period -> standard -> export keeps source and histories isolated',async t=>{
 const f=await fixture(t),{business,store}=f.client();let r=await command(business,'create',{year:2026,templateId:'workbook-farmland'});let source=r.data.project;
 const file=path.join(f.root,'template-source.xlsx'),wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['2026年地力保护补贴'],['姓名','身份证号','亩数','补贴标准','补贴金额'],['合成甲',card,3,120,360]]),'主表');XLSX.writeFile(wb,file);
 const files=new FundsWorkbookFiles({userDataPath:f.root,store,dialog:{showSaveDialog:async()=>({filePath:path.join(f.root,'new-template.xlsx')})}}),book=await files.read(file);
 r=await command(business,'import',{id:source.id,baseRevision:source.revision,workbook:book,options:{primarySheet:'主表',useSourceLayout:true}});assert.equal(r.ok,true,JSON.stringify(r));source=r.data.project;const original=M.copy(source);
 r=await command(business,'copy',{id:source.id,baseRevision:source.revision,year:2026,category:'straw',name:'2026年秸秆还田补贴'});assert.equal(r.ok,true,JSON.stringify(r));let copy=r.data.project;assert.equal(copy.entries.length,1);assert.equal(Number(copy.entries[0].values.quantity),3);assert.equal(copy.entries[0].personId,'p');assert.equal(copy.entries[0].values.unitPrice,'');
 r=await command(business,'standard',{id:copy.id,baseRevision:copy.revision,standard:100});assert.equal(r.ok,true,JSON.stringify(r));copy=r.data.project;assert.equal(copy.entries[0].amountCents,30000);
 const template=await command(business,'template',{id:copy.id,baseRevision:copy.revision,name:'常用秸秆名单模板',category:'straw',includeRoster:true});assert.equal(template.ok,true,JSON.stringify(template));assert.equal(template.data.template.rosterCount,1);
 r=await command(business,'create',{year:2027,templateId:template.data.template.id,includeRoster:true});assert.equal(r.ok,true,JSON.stringify(r));let next=r.data.project;assert.equal(Number(next.entries[0].values.quantity),3);assert.equal(next.entries[0].values.unitPrice,'');assert.equal(next.entries[0].amountCents,0);assert(next.imports.length);assert.equal(next.template.sourceImports,undefined);
 r=await command(business,'standard',{id:next.id,baseRevision:next.revision,standard:90});assert.equal(r.ok,true,JSON.stringify(r));next=r.data.project;await files.excel(next,next.template.sheets);const output=XLSX.readFile(path.join(f.root,'new-template.xlsx'));assert(JSON.stringify(XLSX.utils.sheet_to_json(output.Sheets[output.SheetNames[0]],{header:1})).includes('270'));
 const db=await store.read();assert.deepEqual(db.fundsWorkbookProjects.find(p=>p.id===source.id),original);assert.equal(db.personnel[0].disbursementHistory,undefined);assert.equal(db.financeRecords[0].id,'untouched');assert.equal(db.personnel[0].fundsParticipation.find(p=>p.projectId===next.id).amountCents,27000);
 const listing=await business.request({path:'/api/v3/funds-workbooks'});const listed=listing.data.templates.find(t=>t.id===template.data.template.id);assert.equal(listed.rosterCount,1);assert.equal(listed.rosterSeed,undefined);
});

test('seeded creation/copy/bulk standard need resident permissions and recycle remains recoverable without touching paid history',async t=>{
 const f=await fixture(t),owner=f.client(),editor=f.client('editor');let r=await command(owner.business,'create',{year:2026,templateId:'workbook-farmland'});let p=r.data.project;
 p.entries=[{id:'row',personId:'p',values:{name:'合成甲',idCard:card,quantity:3,unitPrice:120,amount:360},sources:[],attempts:[]}];r=await command(owner.business,'save',{id:p.id,baseRevision:p.revision,project:p});assert.equal(r.ok,true,JSON.stringify(r));p=r.data.project;
 for(const action of ['copy','standard']){r=await command(editor.business,action,{id:p.id,baseRevision:p.revision,year:2026,category:'straw',standard:100});assert.equal(r.ok,false);assert.equal(r.error.code,'FORBIDDEN');}
 const saved=await command(owner.business,'template',{id:p.id,baseRevision:p.revision,name:'合成名单模板',includeRoster:true});r=await command(editor.business,'create',{year:2027,templateId:saved.data.template.id});assert.equal(r.ok,false);assert.equal(r.error.code,'FORBIDDEN');
 r=await command(owner.business,'recycle',{id:p.id,baseRevision:p.revision,kind:'project',targetId:p.id,reason:'测试清理草稿'});assert.equal(r.ok,true,JSON.stringify(r));assert(r.data.project.deletedAt);r=await command(owner.business,'restore-project',{id:p.id,baseRevision:r.data.project.revision,reason:'恢复测试'});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.data.project.deletedAt,undefined);assert.equal(r.data.project.entries.length,1);assert.equal((await owner.store.read()).financeRecords[0].id,'untouched');
});

test('actual LAN host rejects editing or paying a reserved contract source and keeps original schemes intact',async t=>{
 const f=await fixture(t),owner=f.client(),C=require('../../src/shared/contract-fee-model');
 const make=id=>C.createContractFeeDistributionPlan({year:2026,projectName:id,distributableAmount:600,groups:[{id:id+'g',groupName:'合成组',allocationType:'population',allocatedAmount:600,items:[{id:id+'i',householdId:'family',name:'合成甲',population:6}]}]},{id});
 let db=await owner.store.read();db.contractFeeDistributionPlans=[make('a'),make('b')];await owner.store.write(db);db=await owner.store.read();
 const merged=C.contractFeeMerge(db.contractFeeDistributionPlans,db.contractFeeDistributionPlans.map(p=>({planId:p.id,groupId:p.groups[0].id})),{year:2026});db.contractFeeDistributionPlans.push(merged);await owner.store.write(db);
 const changed=structuredClone(db);changed.contractFeeDistributionPlans[0].groups[0].items[0].population=5;await assert.rejects(owner.store.write(changed),/纳入|来源|方案/);
 const latest=await owner.store.read();assert.equal(latest.contractFeeDistributionPlans[0].groups[0].items[0].population,6);
 latest.contractFeeDistributionBatches=[{id:'illegal-batch',planId:'a',groups:[]}];await assert.rejects(owner.store.write(latest),/重复|来源|方案/);
 assert.equal((await owner.store.read()).financeRecords[0].id,'untouched');
});
