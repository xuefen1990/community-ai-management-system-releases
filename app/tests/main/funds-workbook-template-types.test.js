'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../../src/shared/funds-workbook-model'),R=require('../../src/shared/funds-workbook-reuse');
const {readFunds,mutateFunds}=require('../../src/main/funds-workbook-service');
const Types=require('../../src/main/funds-workbook-template-types');
const ctx={authorize:async()=>{},uuid:M.id,now:()=>new Date('2026-11-15T10:00:00Z'),createBackup:async()=>({ok:true})};
const get=(db,id)=>readFunds(db,'/funds-workbooks',new URLSearchParams({templateId:id}));
function body(db,{id='type-party',name='党小组长工资',source='workbook-cadre',category='salary'}={}){const r=get(db,source),template=R.cleanTemplate(r.template,{name,category});return {action:'type-create',id,operationId:M.id(),sourceTemplateId:source,sourceTemplateRevision:r.templateRevision,template:{...template,id,typeDefinition:true},includeRoster:true};}
async function execute(db,v){return mutateFunds(db,v.action==='type-create'?'POST':'PATCH','/funds-workbooks',v,ctx);}
test('新建类型仅保存模板，不生成空项目，不改原居民或已有已发快照；新项目独立使用默认字段',async()=>{
 const original=M.create({year:'2025'},M.defaults().find(t=>t.category==='salary'));original.snapshots=[{id:'paid-snapshot',template:M.copy(original.template),entries:[]}];original.status='completed';
 const db={settings:{},personnel:[{id:'p',name:'原居民',disbursementHistory:[{id:'paid',amountCents:100}]}],fundsWorkbookProjects:[original],financeRecords:[{id:'keep'}]};const before=M.copy(db);
 const request=body(db);request.template.rosterColumns.push(M.column({key:'custom_fire',label:'防火津贴',type:'money'}));request.template.sheets[0].columns.push(M.column({key:'custom_fire',label:'防火津贴',type:'money'}));request.template.sheets[0].layout={...request.template.sheets[0].layout,fontFamily:'FangSong',fontSize:12,rowHeight:9,headerRepeat:'first-page',alignment:'left'};
 const result=await execute(db,request);assert.equal(db.fundsWorkbookTemplates.length,1);assert.deepEqual(db.fundsWorkbookProjects,before.fundsWorkbookProjects);assert.deepEqual(db.personnel,before.personnel);assert.deepEqual(db.financeRecords,before.financeRecords);
 const created=await mutateFunds(db,'POST','/funds-workbooks',{action:'create',templateId:result.template.id,year:'2026',includeRoster:false},ctx);assert(created.project.template.rosterColumns.some(c=>c.label==='防火津贴'));assert.equal(created.project.template.sheets[0].layout.fontFamily,'FangSong');assert.equal(created.project.template.sheets[0].layout.headerRepeat,'first-page');
 const latest=get(db,result.template.id),changed=M.copy(latest.template);changed.sheets[0].layout.rowHeight=13;await execute(db,{action:'type-save',id:latest.template.id,templateRevision:latest.templateRevision,template:changed,operationId:M.id()});assert.equal(db.fundsWorkbookProjects.at(-1).template.sheets[0].layout.rowHeight,9);assert.deepEqual(db.fundsWorkbookProjects[0],original);
});
test('复制名单清空金额和支付结果，保留前导零账户，默认固定金额能在新期应用',async()=>{
 const source=M.defaults().find(t=>t.id==='workbook-cadre');source.id='seed-type';source.rosterSeed=[{id:'row',personId:'p',values:{name:'合成居民',businessGroupName:'东一组',quantity:2,bankCard:'001234567890',basePay:'999',unitPrice:'99',amount:'999'},amountCents:99900,attempts:[{status:'paid',amountCents:99900}],sources:[]}];const db={fundsWorkbookTemplates:[source]};
 const v=body(db,{source:'seed-type'});v.template.formula={mode:'fixed',amount:'120.00'};await execute(db,v);const saved=get(db,v.id).template;
 assert.equal(saved.rosterSeed[0].values.bankCard,'001234567890');assert.equal(saved.rosterSeed[0].amountCents,0);assert.equal(saved.rosterSeed[0].values.basePay,'');assert.equal(saved.rosterSeed[0].attempts.length,0);
 const p=R.instantiate({year:'2026'},saved);assert.equal(p.entries[0].amountCents,12000);assert.equal(p.entries[0].attempts.length,0);assert.equal(p.snapshots.length,0);
});
test('内置类型覆盖、重命名和停用可恢复，不改历史且停用后禁止新建',async()=>{
 const db={settings:{fundsNavigation:{businesses:[{key:'template:workbook-cadre',name:'原名称',order:0}]}}},defaultType=get(db,'workbook-cadre');
 await execute(db,{action:'type-rename',id:'workbook-cadre',templateRevision:defaultType.templateRevision,name:'干部工资新名称',operationId:M.id()});assert.equal(Types.templates(db).filter(t=>t.id==='workbook-cadre').length,1);assert.equal(db.settings.fundsNavigation.businesses[0].name,'干部工资新名称');
 let row=get(db,'workbook-cadre');await execute(db,{action:'type-status',id:row.template.id,templateRevision:row.templateRevision,active:false,operationId:M.id()});const catalog=readFunds(db,'/funds-workbooks',new URLSearchParams());assert(!catalog.templates.some(t=>t.id==='workbook-cadre'));assert(catalog.inactiveTemplates.some(t=>t.id==='workbook-cadre'));
 await assert.rejects(()=>mutateFunds(db,'POST','/funds-workbooks',{action:'create',templateId:'workbook-cadre',year:'2026'},ctx),/可用模板/);
 row=get(db,'workbook-cadre');await execute(db,{action:'type-status',id:row.template.id,templateRevision:row.templateRevision,active:true,operationId:M.id()});assert(Types.templates(db).find(t=>t.id===row.template.id).active);
});
test('冲突、来源变化、错误方法和不正确计算字段拒绝保存；相同请求重试不重复创建',async()=>{
 const db={},v=body(db);await execute(db,v);const count=db.operationLogs.length;const replay=await execute(db,v);assert(replay.replayed);assert.equal(db.fundsWorkbookTemplates.length,1);assert.equal(db.operationLogs.length,count);
 const old=get(db,v.id);await execute(db,{action:'type-rename',id:v.id,templateRevision:old.templateRevision,name:'新名称',operationId:M.id()});await assert.rejects(()=>execute(db,{action:'type-save',id:v.id,templateRevision:old.templateRevision,template:old.template,operationId:M.id()}),/其他操作修改/);
 const invalid=body(db,{id:'invalid'});invalid.template.formula={mode:'product',quantity:'missing',price:'unitPrice'};await assert.rejects(()=>execute(db,invalid),/引用的字段/);
 const copy=body(db,{id:'copy',source:v.id});await execute(db,{action:'type-rename',id:v.id,templateRevision:get(db,v.id).templateRevision,name:'再次变化',operationId:M.id()});await assert.rejects(()=>execute(db,copy),/复制来源已变化/);
 await assert.rejects(()=>mutateFunds(db,'PATCH','/funds-workbooks',{...body(db,{id:'wrong'}),operationId:M.id()},ctx),/请求方式/);assert.equal(db.fundsWorkbookTemplates.length,1);
});
test('分类以明确选择为准，伪造名单、付款结果和文件来源不能进入模板',async()=>{
 const db={},v=body(db,{id:'fire',name:'防火补贴',category:'salary'});v.template.rosterSeed=[{id:'forged',attempts:[{status:'paid'}]}];v.template.sourceImports=[{fileRef:{id:'secret'}}];await execute(db,v);assert.equal(get(db,'fire').template.category,'salary');assert.equal(get(db,'fire').template.rosterSeed.length,0);assert.equal(get(db,'fire').template.sourceImports.length,0);
 const invalid=body(db,{id:'files'});invalid.template.sheets[0].sourceFileRef='unrelated-file';await assert.rejects(()=>execute(db,invalid),/原件来源/);
});
