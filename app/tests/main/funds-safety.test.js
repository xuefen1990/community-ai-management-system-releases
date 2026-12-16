'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const M=require('../../src/shared/funds-workbook-model');
const {mutateFunds}=require('../../src/main/funds-workbook-service');
function fixture(){
  const p=M.create({year:2026},M.defaults()[0]);
  p.entries=[M.recalc({id:'a',personId:'',values:{name:'模拟甲',quantity:3,unitPrice:120,
    idCard:'11010519491231002X',businessGroupName:'东组',bankCard:'00000121',bankName:'甲行'},sources:[],attempts:[],localValues:{}},p.template.formula)];
  const db={personnel:[],fundsWorkbookProjects:[p]};
  const step=async(action,args={})=>(await mutateFunds(db,'PATCH','/funds-workbooks',
    {id:p.id,baseRevision:db.fundsWorkbookProjects[0].revision,action,...args},
    {createBackup:async()=>({ok:true}),authorize:async()=>{},now:()=>new Date(),uuid:randomUUID})).project;
  return {p,db,step};
}
test('补贴双重查重，按地块和工次保留不同明细',()=>{
  const {p}=fixture(),e=p.entries[0];
  e.personId='resident';const b={...structuredClone(e),id:'b'};p.entries.push(b);
  b.values.idCard='';
  assert.throws(()=>M.confirm(p),/重复/);
  b.personId='other';b.values.idCard=e.values.idCard;
  assert.throws(()=>M.confirm(p),/重复/);
  b.personId=e.personId;
  for(const unit of ['work','parcel']){
    p.unit=unit;e.values.unitKey='明细1';b.values.unitKey='明细2';
    assert.equal(M.confirm(p).snapshots[0].totalCents,72000);
    b.values.unitKey='明细1';assert.throws(()=>M.confirm(p),/重复/);
  }
});
test('自动建档、确认、换卡、退回的参与记录唯一，银行与卡号取自同一笔',async()=>{
  const {p,db,step}=fixture();
  await step('save',{project:p});await step('confirm');
  const pay=(operationId,status,amount,originalPaymentId)=>step('results',{operationId,
    items:[{entryId:'a',status,amount,originalPaymentId,reason:'核对'}]});
  const first=await pay('pay','paid',100);
  const original=first.entries[0].attempts[0].id;
  await step('correct',{entryId:'a',changes:{bankCard:'00000345',bankName:'乙行'},reason:'更换收款卡'});
  await pay('return','returned',50);
  const person=db.personnel[0];
  assert.equal(person.fundsParticipation.length,1);
  assert.equal(person.disbursementHistory.length,1);
  const history=person.disbursementHistory[0];
  assert.deepEqual([history.bankCard,history.bankName,history.amountCents],['00000121','甲行',5000]);
  assert.equal(history.paymentAttempts[1].originalPaymentId,original);
  await pay('pay2','paid',150);
  await assert.rejects(pay('ambiguous','returned',20),/原成功流水/);
  await assert.rejects(pay('tooMuch','returned',51,original),/可退/);
  const r=await pay('ok','returned',50,original);
  assert.equal(r.entries[0].attempts.at(-1).bankCard,'00000121');
  assert.equal(M.paid(r.entries[0]),15000);
  assert.deepEqual(r.snapshots,first.snapshots);
  assert.equal((await pay('ok','returned',50,original)).entries[0].attempts.length,4);
  await assert.rejects(pay('ok','returned',50,'other'),/已用于/);
});
test('银行报送拦截空卡，保留有说明的非银行登记',async()=>{
  const {p,step}=fixture();
  p.entries[0].values.bankCard='';
  await step('save',{project:p});
  await assert.rejects(step('confirm'),/未填写收款账号/);
  await assert.rejects(step('confirm',{paymentChannel:'offline'}),/填写实际/);
  const q=await step('confirm',{paymentChannel:'offline',reason:'历史签领单'});
  assert.equal(q.snapshots[0].paymentChannel,'offline');
});
test('档案换卡后须重新预览，已报送项目拒绝回填',async()=>{
  const {p,step,db}=fixture();
  await step('save',{project:p});
  const person=db.personnel[0];
  person.bankAccounts[0].status='historical';
  person.bankAccounts.push({cardNumber:'00000222',bankName:'乙行',paymentUsage:'subsidy',isDefault:true});
  await assert.rejects(step('confirm'),/停用/);
  const account=()=>require('../../src/main/funds-workbook-service').peoplePlan(db.fundsWorkbookProjects[0],db)[0];
  const adopt=signature=>step('resident-review',{entryId:'a',adoptAccount:true,signature});
  const stale=account().signature;
  person.bankAccounts[1].bankName='丙行';
  await assert.rejects(adopt(stale),/变化/);
  await adopt(account().signature);
  const q=await step('confirm');
  assert.equal(q.snapshots[0].entries[0].values.bankName,'丙行');
  assert.equal(q.snapshots[0].entries[0].values.bankCard,'00000222');
  await assert.rejects(adopt(account().signature),/已报送/);
});
test('重复项目按工资月份重叠提示，需提供当前核对依据，非重叠不提示',async()=>{
  const {p,step,db}=fixture();
  p.category='salary';p.salaryPeriod='2';
  const saved=await step('save',{project:p});
  const other=M.confirm({...structuredClone(saved),id:'prior',salaryPeriod:'Q2'});
  db.fundsWorkbookProjects.push(other);
  const review=()=>require('../../src/main/funds-workbook-service').readFunds(db,'/funds-workbooks/residents-preview',new URLSearchParams({id:p.id})).review;
  assert.equal(review().matches.length,0);
  other.salaryPeriod='Q1';assert.equal(review().matches.length,1);
  await assert.rejects(step('confirm'),/分批/);
  const q=await step('confirm',{matchSignature:review().signature,matchReason:'补差另列'});
  assert.equal(q.snapshots[0].matchReason,'补差另列');
});
test('回单预检、整表去重、补发和退回，公示只含脱敏字段',async()=>{
  const D=require('../../src/shared/funds-delivery');
  const {p,step}=fixture();
  await step('save',{project:p});const q=await step('confirm');
  const invalid=structuredClone(q);
  invalid.entries[0].values.bankCard='****0121';
  assert.throws(()=>D.material(invalid,'bank'),/完整卡号/);
  const {headers,rows}=D.material(q,'feedback'),row=rows[0];
  row.splice(5,4,'成功','合成流水1','2026-12-01','');
  const preview=(p,...rows)=>D.receiptPreview(p,[headers,...rows]);
  assert.equal(preview(q,row,row).items.length,0);
  const custom=[['单位回执'],headers.map(h=>h==='交易流水号'?'我行凭证标记':h),row];
  const mapping=D.receiptMapping(custom);
  assert.equal(mapping.index,1);assert.throws(()=>D.receiptPreview(q,custom),/映射/);
  mapping.columns[6]=5;assert.throws(()=>D.receiptPreview(q,custom,mapping),/同一列/);
  mapping.columns[6]=6;assert.equal(D.receiptPreview(q,custom,mapping).items.length,1);
  for(const [index,v] of [[0,'其他批次'],[2,'他人'],[3,'****0121'],[4,10],[4,'36,0'],[5,''],[6,'1.2E+15'],[6,''],[7,'2026-02-30']]){
    const bad=[...row];bad[index]=v;assert.equal(preview(q,bad).items.length,0);
  }
  const paid=await step('results',{items:preview(q,row).items,operationId:'bank'});
  assert.equal(preview(paid,row).items.length,0);
  assert.equal(D.material(paid,'bank').rows.length,0);
  await assert.rejects(step('results',{items:preview(q,row).items,operationId:'other'}),/已登记/);
  row.splice(4,6,'25','退回','合成流水2','2026-12-02','退回原因','合成流水1');
  const returned=await step('results',{items:preview(paid,row).items,operationId:'return'});
  assert.equal(D.material(returned,'retry').rows[0].at(-1),25);
  assert.equal(D.material(returned,'summary').rows[0][3],335);
  assert.doesNotMatch(JSON.stringify(D.material(returned,'public')),/模拟甲|00000121|11010519491231002X/);
});
test('独立导出归档 ZIP 和公示 Excel，原项目不变',async t=>{
  const {FundsWorkbookFiles}=require('../../src/main/funds-workbook-files');
  const fs=require('node:fs/promises'),path=require('node:path'),XLSX=require('xlsx'),Zip=require('pizzip');
  const {p,step,db}=fixture();
  await step('save',{project:p});const q=await step('confirm');
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'funds-synthetic-'));
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  const files=new FundsWorkbookFiles({store:{read:async()=>db},userDataPath:dir,dialog:{showSaveDialog:async({defaultPath})=>({filePath:path.join(dir,defaultPath)})}});
  const write=async material=>fs.readFile((await files.export({format:'material',material,id:p.id,baseRevision:q.revision})).file.path);
  const raw=await write('public'),wb=XLSX.read(raw);
  assert.doesNotMatch(JSON.stringify(wb.Sheets),/00000121|模拟甲/);
  const zip=new Zip(await write('archive'));
  assert.equal(Object.keys(zip.files).length,8);assert(zip.file('归档说明.txt'));
  assert.equal(db.fundsWorkbookProjects[0].revision,q.revision);
});
test('AI 资金问答按业务年度计算净实发和待发余额，排除草稿和回收数据',async()=>{
  const {AiAssistantService}=require('../../src/main/ai-assistant-service');
  const {p,step,db}=fixture();
  await step('save',{project:p});await step('confirm');
  for(const [status,amount] of [['paid',100],['returned',20]])await step('results',{operationId:status,
    items:[{entryId:'a',status,amount,date:'2026-11-01',reason:'模拟'}]});
  for(const flags of [{isTest:true},{deletedAt:'2026-12-01'},{snapshots:[]}]){
    db.fundsWorkbookProjects.push({...db.fundsWorkbookProjects[0],id:randomUUID(),...flags});
  }
  const assistant=new AiAssistantService({databaseStore:{read:async()=>structuredClone(db)},aiRouter:{chat:async()=>{throw Error('应使用本地查询')}}});
  for(const [question,amt] of [['模拟甲 2026 年共计发了多少钱？',80],['模拟甲 2026 年还有多少待发资金？',280]]){
    const res=await assistant.converse({messages:[{role:'user',content:question}]});
    assert.ok(res.content.includes('¥'+amt.toFixed(2)),res.content);
    assert.doesNotMatch(JSON.stringify(res),/00000121|11010519491231002X/);
  }
});
test('AI 沿用上年补贴仅建议项目，预览后确认新草稿，档案变更需重新核对',async()=>{
  const {AiAssistantService}=require('../../src/main/ai-assistant-service');
  const {readFunds}=require('../../src/main/funds-workbook-service');
  const {p,db,step}=fixture();
  await step('save',{project:p});await step('confirm');
  const assistant=new AiAssistantService({databaseStore:{read:async()=>structuredClone(db)},now:()=>new Date('2027-04-01'),aiRouter:{chat:async()=>{throw Error('应走本地预览')}}});
  const ask=content=>assistant.converse({messages:[{role:'user',content}]});
  const q='沿用去年地力保护补贴，生成今年的草稿，标准改为每亩125元';
  const response=await ask(q),draft=response.data?.fundsDraft;
  assert.ok(draft,response.content);assert.doesNotMatch(JSON.stringify(response),/00000121|11010519491231002X/);
  const preview=()=>readFunds(db,'/funds-workbooks/residents-preview',new URLSearchParams({id:p.id,draftYear:draft.year,standard:draft.standard}));
  const first=preview();assert.equal(first.rows[0].after,37500);assert.equal(db.fundsWorkbookProjects.length,1);
  const execute=signature=>mutateFunds(db,'POST','/funds-workbooks',{id:p.id,action:'reuse',baseRevision:draft.revision,year:draft.year,standard:draft.standard,draftSignature:signature},
    {authorize:async()=>{},now:()=>new Date(),uuid:randomUUID});
  db.personnel[0].phone='待核对';
  await assert.rejects(execute(first.signature),/档案已变化/);
  const people=structuredClone(db.personnel),second=preview(),result=await execute(second.signature);
  assert.equal(result.project.status,'draft');assert.equal(result.project.entries[0].amountCents,37500);
  assert.deepEqual(db.personnel,people);assert.equal(result.project.snapshots.length,0);
  await assert.rejects(execute(second.signature),/已沿用/);
  db.fundsWorkbookProjects.push({...db.fundsWorkbookProjects[0],id:'other'});
  assert.match((await ask(q)).content,/多个/);
  assistant.agentModes=new Map([['local','read']]);assert.match((await ask(q)).content,/只读/);
});
test('同户换收款人及旧记录缺档案编号仍提示跨项目重复',async()=>{
  const {p,step,db}=fixture();p.template.unit='household';
  const saved=await step('save',{project:p});
  const other=M.confirm({...structuredClone(saved),id:'prior'});db.fundsWorkbookProjects.push(other);
  const review=()=>require('../../src/main/funds-workbook-service').readFunds(db,'/funds-workbooks/residents-preview',new URLSearchParams({id:p.id})).review;
  other.entries[0].personId='';
  assert.equal(review().matches.length,1);
  db.personnel[0].household_id='H';db.personnel.push({id:'p2',name:'模拟乙',household_id:'H'});
  other.entries[0].personId='p2';other.entries[0].values={name:'模拟乙'};
  assert.equal(review().matches.length,1);
  db.personnel[1].household_id='another';
  assert.equal(review().matches.length,0);
});
test('收款人汇总按档案与卡片区分，保留杂工原始工次',()=>{
  const D=require('../../src/shared/funds-delivery'),{p}=fixture();
  p.category='labor';p.unit='work';const e=p.entries[0];
  e.personId='p1';e.values.unitKey='第一天';
  const lines=[['p1','00000121'],['p1','00000222'],['p2','00000121']];
  for(const [personId,bankCard] of lines)p.entries.push({...structuredClone(e),id:randomUUID(),personId,values:{...e.values,bankCard,unitKey:'工次'+p.entries.length}});
  const rows=D.material(p,'recipients').rows;
  assert.equal(rows.length,3);assert.deepEqual(rows[0].slice(2),[2,720,0,720,'1、2']);
  assert.equal(D.material(p,'detail').rows.length,4);
});
