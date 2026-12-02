'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),L=require('../../src/main/funds-resident-linker'),M=require('../../src/shared/funds-workbook-model'),Fee=require('../../src/shared/contract-fee-model');
function fixture(){const p=M.create({year:2026,unit:'household'},M.defaults()[0]);p.entries=[M.recalc({id:'e',values:{name:'合成甲',businessGroupName:'东三组',quantity:2,unitPrice:100,bankCard:'001111'},sources:[],attempts:[]},p.template.formula)];return {personnel:[],fundsWorkbookProjects:[p]};}
test('missing-ID households are created with known facts, source-only group and no invented family members',()=>{const d=fixture(),r=L.reconcile(d);assert.equal(r.stats.createdPeople,1);assert.equal(r.stats.createdHouseholds,1);const p=d.personnel[0];assert.equal(p.name,'合成甲');assert.equal(p.identityStatus,'待补充');assert.equal(p.include_in_pop,false);assert.equal(p.businessGroupName,'东三组');assert.equal(p.registeredGroup,undefined);assert.equal(Fee.defaultBankCard(p),'001111');assert.equal(d.households[0].isProvisional,true);assert.equal(p.disbursementHistory,undefined);const before=structuredClone(d);assert.equal(L.reconcile(d).stats.changed,0);assert.deepEqual(d,before);});
test('each real attempt survives and repeated reconciliation does not duplicate historical rows',()=>{const d=fixture(),p=d.fundsWorkbookProjects[0];p.entries[0].attempts=[{id:'one',status:'paid',amountCents:20000,date:'2026-01-01',bankCard:'001111'},{id:'return',status:'returned',amountCents:20000,reason:'退回'},{id:'retry',status:'paid',amountCents:20000,date:'2026-01-05',bankCard:'002222'}];const r=L.reconcile(d,{historyOnly:true});assert.equal(r.stats.createdPeople,1);const h=d.personnel[0].disbursementHistory[0];assert.equal(h.amountCents,20000);assert.equal(h.paymentAttempts.length,3);assert.equal(h.bankCard,'002222');assert.equal(L.reconcile(d,{historyOnly:true}).stats.changed,0);assert.equal(d.personnel[0].disbursementHistory.length,1);});
test('same-card different households stay separate and agency payments count only for the beneficiary',()=>{const d={personnel:[],disbursementBatches:[{id:'b',categoryName:'承包费',status:'completed',items:[{id:'i1',householderName:'户主甲',name:'代收人',groupName:'东三组',bankCard:'001111',amountCents:10000,paymentStatus:'paid'},{id:'i2',householderName:'户主乙',name:'另一收款人',groupName:'东三组',bankCard:'001111',amountCents:20000,paymentStatus:'paid'}]}]};L.reconcile(d,{historyOnly:true});assert.equal(d.personnel.length,4);assert.equal(d.households.length,2);assert.equal(d.personnel.find(p=>p.name==='代收人').disbursementHistory[0].amountCents,0);assert.equal(d.personnel.find(p=>p.name==='代收人').disbursementHistory[0].receivedAmountCents,10000);assert.equal(d.personnel.find(p=>p.name==='户主甲').bank_card,undefined);assert.equal(d.personnel.reduce((n,p)=>n+(p.disbursementHistory||[]).reduce((a,r)=>a+r.amountCents,0),0),30000);assert.equal(L.reconcile(d).stats.changed,0);});
test('ambiguous or invalid identities are reported without creating partial households or overwriting known data',()=>{const d=fixture();d.personnel=[{id:'a',name:'合成甲',businessGroupName:'东四组',bank_card:'other',phone:'123',flag:false,zero:0}];const r=L.reconcile(d);assert.equal(r.stats.pending,1);assert.equal(d.personnel.length,1);assert.equal(d.households.length,0);assert.equal(d.personnel[0].bank_card,'other');assert.equal(d.personnel[0].flag,false);assert.equal(d.personnel[0].zero,0);});
test('strong identity fills only blanks, retains default bank and keeps additional source account',()=>{const d=fixture(),e=d.fundsWorkbookProjects[0].entries[0];e.values.idCard='11010519491231002X';e.values.phone='13800000000';d.personnel=[{id:'a',name:'合成甲',id_card:e.values.idCard,registeredGroup:'原组',bank_card:'009999',householdPopulation:9,landArea:7,phone:'13900000000'}];L.reconcile(d);assert.equal(d.personnel.length,1);assert.equal(Fee.defaultBankCard(d.personnel[0]),'009999');assert(Fee.bankAccounts(d.personnel[0]).some(a=>a.cardNumber==='001111'));assert.equal(d.personnel[0].phone,'13900000000');assert.equal(d.personnel[0].householdPopulation,9);assert.equal(d.personnel[0].landArea,7);});
test('historical reconciliation ignores draft/printed amounts and marked test records',()=>{const d=fixture();d.disbursementBatches=[{id:'printed',status:'printed',items:[{id:'x',name:'其他',amountCents:99900}]},{id:'test',isTest:true,status:'completed',items:[{id:'y',name:'测试',amountCents:99900}]}];assert.equal(L.reconcile(d,{historyOnly:true}).stats.processed,0);assert.equal(d.personnel.length,0);});
test('each additional source uses the existing archive and family instead of creating another',()=>{const d=fixture();L.reconcile(d);const q=structuredClone(d.fundsWorkbookProjects[0]);q.id='another';q.entries[0].id='another-entry';q.entries[0].personId='';q.entries[0].values.quantity=6;d.fundsWorkbookProjects.push(q);const r=L.reconcile(d);assert.equal(r.stats.createdPeople,0);assert.equal(r.stats.createdHouseholds,0);assert.equal(d.personnel[0].fundsParticipation.length,2);assert.deepEqual(d.personnel[0].fundsParticipation.map(p=>p.quantity),[2,6]);});

test('a failure followed by successful retry retains both outcomes without treating a repeated save as another payment',()=>{
 const d={personnel:[],disbursementBatches:[{id:'b',items:[{id:'r',name:'合成甲',groupName:'一组',bankCard:'0011',amountCents:10000,paymentStatus:'failed',paymentNote:'账号错误'}]}]};L.reconcile(d);const before=structuredClone(d);d.disbursementBatches[0].items[0].paymentStatus='paid';d.disbursementBatches[0].items[0].paidAt='2026-01-02';L.reconcile(d,{before});const row=d.personnel[0].disbursementHistory[0];assert.deepEqual(row.paymentAttempts.map(a=>a.status),['failed','paid']);assert.equal(row.amountCents,10000);const next=structuredClone(d);assert.equal(L.reconcile(d,{before:next}).stats.changed,0);
});

const {FoundationBusinessService}=require('../../src/main/foundation-business-service');
function serviceFixture(database){let db=structuredClone(database),denyCreate=false,backupOk=true,backups=0;const service=new FoundationBusinessService({store:{read:async()=>structuredClone(db),createBackup:async()=>{backups++;return {ok:backupOk};},update:async f=>{const draft=structuredClone(db),result=await f(draft);db=draft;return {result,data:structuredClone(db)};}},authorize:async r=>{if(denyCreate&&r.path==='/people'&&r.method==='POST')throw Object.assign(Error('没有新增居民权限'),{code:'FORBIDDEN'});}});return {request:input=>service.request({path:'/api/v3/funds-workbooks',...input}),get db(){return db;},get backups(){return backups;},deny:()=>denyCreate=true,failBackup:()=>backupOk=false,mutate:f=>f(db)};}
test('authoritative historical preview is read-only, applies real outcomes once and rejects a stale preview',async()=>{
 const d=fixture();d.fundsWorkbookProjects[0].entries[0].attempts=[{id:'paid',status:'paid',amountCents:20000,date:'2026-01-01',bankCard:'001111'}];const f=serviceFixture(d),before=structuredClone(f.db);let preview=await f.request({path:'/api/v3/funds-workbooks?residentLinks=preview'});assert(preview.ok);assert.deepEqual(f.db,before);let result=await f.request({method:'PATCH',body:{action:'reconcile-residents',fingerprint:preview.data.fingerprint}});assert(result.ok,result.error?.message);assert.equal(f.db.personnel.length,1);assert.equal(f.db.households.length,1);assert.equal(f.db.personnel[0].disbursementHistory.length,1);assert(f.backups>0);preview=await f.request({path:'/api/v3/funds-workbooks?residentLinks=preview'});assert.equal(preview.data.stats.changed,0);f.mutate(db=>db.personnel[0].phone='13900000000');result=await f.request({method:'PATCH',body:{action:'reconcile-residents',fingerprint:preview.data.fingerprint}});assert.equal(result.error.code,'VERSION_CONFLICT');assert.equal(f.db.personnel[0].phone,'13900000000');
});
test('historical archive creation rolls back entirely if resident permission or backup is unavailable',async()=>{
 const d=fixture();d.fundsWorkbookProjects[0].entries[0].attempts=[{id:'paid',status:'paid',amountCents:20000,date:'2026-01-01'}];for(const denied of ['deny','failBackup']){const f=serviceFixture(d),preview=await f.request({path:'/api/v3/funds-workbooks?residentLinks=preview'}),before=structuredClone(f.db);f[denied]();const r=await f.request({method:'PATCH',body:{action:'reconcile-residents',fingerprint:preview.data.fingerprint}});assert.equal(r.ok,false);assert.deepEqual(f.db,before);}
});
test('new workbook save, confirmation and each actual payment are linked under the same authoritative transaction',async()=>{
 const d=fixture();d.fundsWorkbookProjects[0].entries=[];const f=serviceFixture(d),p=d.fundsWorkbookProjects[0],draft=fixture().fundsWorkbookProjects[0];draft.id=p.id;draft.entries[0].values.unitKey='合成地块';let r=await f.request({method:'PATCH',body:{action:'save',id:p.id,baseRevision:p.revision,project:draft}});assert(r.ok,r.error?.message);assert.equal(f.db.personnel.length,1);let current=r.data.project;assert(current.entries[0].personId);r=await f.request({method:'PATCH',body:{action:'confirm',id:p.id,baseRevision:current.revision}});assert(r.ok,r.error?.message);current=r.data.project;r=await f.request({method:'PATCH',body:{action:'results',id:p.id,baseRevision:current.revision,operationId:'one',items:[{entryId:'e',status:'paid',amount:200,date:'2026-01-01'}]}});assert(r.ok,r.error?.message);assert.equal(f.db.personnel[0].disbursementHistory[0].amountCents,20000);assert.equal(f.db.personnel[0].disbursementHistory[0].paymentAttempts.length,1);assert.equal(f.db.personnel.length,1);
});

test('legacy residents without IDs keep a stable archive identity and unrelated households are never reused accidentally',()=>{
 const d=fixture();d.personnel=[{name:'合成甲',businessGroupName:'东三组',bank_card:'001111'}];d.households=[{householdNo:'旧户001',headPersonId:'another'}];L.reconcile(d);assert(d.personnel[0].id.startsWith('foundation:person:'));assert.equal(d.households.length,2);assert.equal(d.fundsWorkbookProjects[0].entries[0].personId,d.personnel[0].id);assert.equal(L.reconcile(d).stats.changed,0);
});

test('an explicit one-time account decision keeps the account only with this payment snapshot',()=>{
 const d={personnel:[{id:'p',name:'合成甲',id_card:'11010519491231002X',bank_card:'009999'}],disbursementBatches:[{id:'b',residentSyncDecisions:{r:{personId:'p',bankCardDecision:'once'}},items:[{id:'r',personId:'p',idCard:'11010519491231002X',name:'合成甲',bankCard:'001111',amountCents:10000,paymentStatus:'paid'}]}]};L.reconcile(d);assert.equal(Fee.bankAccounts(d.personnel[0]).length,1);assert.equal(Fee.defaultBankCard(d.personnel[0]),'009999');assert.equal(d.personnel[0].disbursementHistory[0].bankCard,'001111');
});

test('all payment categories link a unique name without a group and create missing residents once', () => {
 const db = {
  personnel: [{ id:'known', name:'合成甲', phone:'13900000000' }],
  disbursementBatches: ['杂工工资','工资','补贴','自定义发放'].map((categoryName, i) => ({
   id:'batch-'+i, categoryName, period:'2026年4月', batchDate:'2026-07-03', status:'completed',
   importSource:{fileName:'合成明细.xlsx',sheetName:'报表'}, items:[
    {id:'existing-'+i,name:'合成甲',amountCents:12000,workItem:'清理杂草',workDate:'6.5-6.6',sourceRowNumber:4},
    {id:'new-'+i,name:'合成乙',amountCents:15000},
   ],
  })),
 };
 const report = L.reconcile(db, {historyOnly:true});
 assert.equal(report.stats.linked,8);
 assert.equal(report.stats.createdPeople,1);
 const known = db.personnel[0], payment = known.disbursementHistory[0];
 assert.equal(known.phone,'13900000000');
 assert.equal(known.disbursementHistory.length,4);
 assert.deepEqual([payment.amountCents,payment.batchId,payment.workItem,payment.workDate,payment.fileName,payment.sourceRowNumber],
  [12000,'batch-0','清理杂草','6.5-6.6','合成明细.xlsx',4]);
 assert.equal(db.personnel[1].include_in_pop,false);
 assert.equal(db.personnel[1].disbursementHistory.length,4);
 assert.equal(L.reconcile(db,{historyOnly:true}).stats.changed,0);
});

test('same-name recipients require a deliberate choice and only the chosen resident gets the payment', async () => {
 const db = {personnel:[{id:'a',name:'合成重名',groupName:'一组',bank_card:'001111'},{id:'b',name:'合成重名',groupName:'二组',bank_card:'002222'}],
  disbursementBatches:[{id:'b1',categoryName:'杂工工资',batchDate:'2026-07-03',status:'completed',
   items:[{id:'r1',name:'合成重名',groupName:'二组',bankCard:'002222',amountCents:60000,sourceRowNumber:4}]}]};
 const initial = L.reconcile(db,{historyOnly:true});
 assert.equal(initial.stats.pending,1);
 assert.ok(db.personnel.every(person=>!person.disbursementHistory));
 const f = serviceFixture(db), sourceKey = initial.issues[0].sourceKey;
 const result = await f.request({path:'/api/v3/funds-workbooks?' + new URLSearchParams({residentLinks:'review',sourceKey})});
 assert.equal(result.ok,true);
 assert.deepEqual(result.data.targets[0].candidates.map(p=>p.id),['a','b']);
 assert.equal(result.data.accountTail,'2222');
 assert.equal(JSON.stringify(result.data).includes('002222'),false);
 const body = {action:'resolve-resident-link',sourceKey,fingerprint:result.data.fingerprint,headId:'b',reason:'按银行卡核实'};
 assert.equal((await f.request({method:'PATCH',body:{...body,headId:'other'}})).ok,false);
 const confirmed = await f.request({method:'PATCH',body});
 assert.equal(confirmed.ok,true,confirmed.error?.message);
 assert.equal(f.db.personnel[0].disbursementHistory,undefined);
 assert.equal(f.db.personnel[1].disbursementHistory[0].amountCents,60000);
 assert.equal(f.db.fundsResidentLinks[0].manualReview.reason,'按银行卡核实');
 assert.equal(L.reconcile(f.db,{historyOnly:true}).stats.changed,0);
 assert.equal((await f.request({method:'PATCH',body})).ok,false);
});
