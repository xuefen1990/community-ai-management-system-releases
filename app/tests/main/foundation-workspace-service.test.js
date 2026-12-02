'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { FoundationWorkspaceService } = require('../../src/main/foundation-workspace-service');
function fixture() {
  let db = { personnel: [{ id: 'one', name: '原姓名', bankAccounts: [] }], workItems: [] };
  let account = 'unit-admin'; const authorizations = [];
  const service = new FoundationWorkspaceService({ store: { createBackup:async()=>({ok:true}),read: async () => structuredClone(db), update: async change => {
    const draft = structuredClone(db), result = await change(draft); db = draft; return { data: structuredClone(db), result };
  } }, auth: { status: async () => ({ authenticated: true, account: { id: account }, entitlement: { type: 'licensed' } }), authorize: async request => authorizations.push(request) } });
  return { service, authorizations, get db() { return db; }, mutate(fn) { fn(db); }, switchAccount() { account = 'another-unit'; } };
}
test('parked account and work editors preserve concurrent resident changes and new records', async () => {
  const f = fixture(), first = await f.service.read(), second = await f.service.read();
  const edit = structuredClone(first.database); edit.personnel[0].bankAccounts.push({ id: 'bank', cardNumber: 'SYNTHETIC' });
  f.mutate(db => { db.personnel[0].name = '新版修改姓名'; db.personnel.push({ id: 'new', name: '另一居民' }); });
  await f.service.write({ before: first.database, after: edit, token: first.token });
  const work = structuredClone(second.database); work.workItems.push({ id: 'work', name: '合成工作' });
  await f.service.write({ before: second.database, after: work, token: second.token });
  assert.equal(f.db.personnel[0].name, '新版修改姓名'); assert.equal(f.db.personnel[0].bankAccounts.length, 1);
  assert.equal(f.db.personnel.length, 2); assert.equal(f.db.workItems.length, 1);
  assert(f.authorizations.some(item => item.method === 'POST' && item.path === '/duty/plans'));
});
test('conflicting edits reject atomically and retain the other page’s value', async () => {
  const f = fixture(), snapshot = await f.service.read(), edit = structuredClone(snapshot.database);
  edit.personnel[0].name = '旧表单的姓名'; edit.workItems.push({ id: 'must-not-save' });
  f.mutate(db => { db.personnel[0].name = '另一页面保存的姓名'; });
  await assert.rejects(f.service.write({ before: snapshot.database, after: edit, token: snapshot.token }), /已被其他页面修改/);
  assert.equal(f.db.personnel[0].name, '另一页面保存的姓名'); assert.equal(f.db.workItems.length, 0);
});
test('an old editor cannot save after account switch or forge its baseline', async () => {
  const f = fixture(), snapshot = await f.service.read(), edit = structuredClone(snapshot.database);
  edit.workItems.push({ id: 'work' }); f.switchAccount();
  await assert.rejects(f.service.write({ before: snapshot.database, after: edit, token: snapshot.token }), /账号已切换/);
  assert.equal(f.db.workItems.length, 0);
  const fresh = await f.service.read(); fresh.database.personnel[0].name = '伪造读入值';
  await assert.rejects(f.service.write({ before: fresh.database, after: edit, token: fresh.token }), /页面数据已失效/);
});

test('recycling a subsidy ledger or nested record requires funds DELETE permission and fails atomically', async () => {
  for (const scope of ['ledger', 'record']) {
    let database = { farmlandSubsidyLedgers: [{ id: 'synthetic', records: [{ id: 'r', name: '合成测试' }] }], personnel: [{ id: 'person', farmlandSubsidyHistory: [{ ledgerId: 'synthetic' }] }] };
    const original = structuredClone(database), requests = [];
    const service = new FoundationWorkspaceService({
      store: { read: async () => structuredClone(database), update: async change => { const draft = structuredClone(database); await change(draft); database = draft; return { data: draft }; } },
      auth: { status: async () => ({ authenticated: true, account: { id: 'member' }, entitlement: { type: 'licensed' } }), authorize: async request => { requests.push(request); if (request.method === 'DELETE') throw Error('没有删除权限'); } },
    });
    const snapshot = await service.read(), after = structuredClone(snapshot.database);
    const target = scope === 'ledger' ? after.farmlandSubsidyLedgers[0] : after.farmlandSubsidyLedgers[0].records[0];
    target.recycleInfo = { deletedAt: '2026-11-09', reason: '合成测试' };
    await assert.rejects(service.write({ before: snapshot.database, token: snapshot.token, after }), /删除权限/);
    assert.deepEqual(database, original);
    assert(requests.some(request => request.path === '/funds' && request.method === 'DELETE'));
  }
});

test('authorized subsidy recycle and restore preserve concurrent resident, finance and history data', async () => {
  const f = fixture(), model = require('../../src/shared/contract-fee-model');
  f.mutate(database => { database.farmlandSubsidyLedgers = [{ id: 'synthetic', year: '2026', records: [{ id: 'r', name: '合成甲', amountCents: 0, flag: false }] }]; database.financeRecords = [{ id: 'finance', amount: 120 }]; database.personnel[0].farmlandSubsidyHistory = [{ ledgerId: 'synthetic', recordId: 'r' }]; });
  const first = await f.service.read(), desired = structuredClone(first.database);
  desired.farmlandSubsidyLedgers[0] = model.changeFarmlandSubsidyRecycle(desired.farmlandSubsidyLedgers[0], { reason: '合成回收', operator: 'test', recordId: 'r' });
  f.mutate(database => { database.personnel[0].name = '并发更新'; database.financeRecords.push({ id: 'new-finance', amount: 3 }); });
  await f.service.write({ before: first.database, after: desired, token: first.token });
  const latest = await f.service.read(), restore = structuredClone(latest.database);
  restore.farmlandSubsidyLedgers[0] = model.changeFarmlandSubsidyRecycle(restore.farmlandSubsidyLedgers[0], { reason: '合成恢复', operator: 'test', recordId: 'r', restore: true });
  await f.service.write({ before: latest.database, after: restore, token: latest.token });
  assert.equal(f.db.personnel[0].name, '并发更新'); assert.equal(f.db.financeRecords.length, 2);
  assert.deepEqual(f.db.personnel[0].farmlandSubsidyHistory, [{ ledgerId: 'synthetic', recordId: 'r' }]);
  assert.equal(f.db.farmlandSubsidyLedgers[0].records[0].flag, false);
  assert.equal(f.db.farmlandSubsidyLedgers[0].recycleHistory.length, 2);
});

test('concurrent import and restore cannot create two active subsidy ledgers for the same year', async () => {
  const f = fixture(); f.mutate(database => { database.farmlandSubsidyLedgers = [{ id: 'old', year: '2026', records: [], recycleInfo: { deletedAt: '2026-11-09' } }]; });
  const snapshot = await f.service.read(), desired = structuredClone(snapshot.database);
  desired.farmlandSubsidyLedgers[0].recycleInfo = null;
  f.mutate(database => { database.farmlandSubsidyLedgers.push({ id: 'concurrent-new', year: '2026', records: [] }); });
  await assert.rejects(f.service.write({ before: snapshot.database, after: desired, token: snapshot.token }), /已有有效/);
  assert(f.db.farmlandSubsidyLedgers[0].recycleInfo);
  assert.equal(f.db.farmlandSubsidyLedgers[1].id, 'concurrent-new');
});

test('local signed writes freeze the generated source group while another group remains editable',async()=>{
 const M=require('../../src/shared/contract-fee-model'),f=fixture(),plan=M.createContractFeeDistributionPlan({year:'2026',projectName:'独立组验证',distributableAmount:200,groups:['一组','二组'].map(groupName=>({groupName,allocationType:'fixed',allocatedAmount:100,items:[{name:'合成户',population:1,fixedAmount:100}]}))},{id:'p'}),batch=M.createContractFeeDistributionBatch({plan,groupIds:[plan.groups[0].id]},{id:'b'});
 f.mutate(db=>{db.contractFeeDistributionPlans=[plan];db.contractFeeDistributionBatches=[batch];});let snapshot=await f.service.read(),edit=structuredClone(snapshot.database);edit.contractFeeDistributionPlans[0].groups[1].notes='二组继续补充';await f.service.write({before:snapshot.database,after:edit,token:snapshot.token});assert.equal(f.db.contractFeeDistributionPlans[0].groups[1].notes,'二组继续补充');
 snapshot=await f.service.read();edit=structuredClone(snapshot.database);edit.contractFeeDistributionPlans[0].groups[0].notes='不应重写';await assert.rejects(f.service.write({before:snapshot.database,after:edit,token:snapshot.token}),/本组已有发放清册/);assert.equal(f.db.contractFeeDistributionPlans[0].groups[0].notes,'');assert.equal(f.db.contractFeeDistributionPlans[0].groups[1].notes,'二组继续补充');
});

test('scoped reads omit unrelated data and scoped writes preserve concurrent records and signed conflict checks',async()=>{
 const f=fixture();f.mutate(db=>{db.foundationDeletedResidents=[{id:'old',payload:'x'.repeat(10000)}];db.financeRecords=[{id:'f',amount:1}];});const collections=['personnel','workItems'],snapshot=await f.service.read({collections});assert.deepEqual(Object.keys(snapshot.database),collections);const after=structuredClone(snapshot.database);after.workItems.push({id:'new',name:'本次修改'});f.mutate(db=>{db.financeRecords[0].amount=2;db.personnel[0].name='最新居民姓名';});const saved=await f.service.write({...snapshot,before:snapshot.database,after,collections});assert(!saved.database.foundationDeletedResidents);assert.equal(f.db.foundationDeletedResidents[0].payload.length,10000);assert.equal(f.db.financeRecords[0].amount,2);assert.equal(saved.database.personnel[0].name,'最新居民姓名');const edit=structuredClone(saved.database);edit.personnel[0].name='旧窗口姓名';f.mutate(db=>db.personnel[0].name='其他页面姓名');await assert.rejects(f.service.write({before:saved.database,after:edit,token:saved.token,collections}),/已被其他页面修改/);assert.equal(f.db.personnel[0].name,'其他页面姓名');
});
test('invalid read scopes fail before any write commits',async()=>{const f=fixture();await assert.rejects(f.service.read({collections:['__proto__']}),/范围/);const s=await f.service.read();const after=structuredClone(s.database);after.workItems.push({id:'must-not-save'});await assert.rejects(f.service.write({before:s.database,after,token:s.token,collections:'bad'}),/范围/);assert.equal(f.db.workItems.length,0);});
