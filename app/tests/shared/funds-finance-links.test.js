'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../src/shared/funds-finance-links');
const ref = { collection: 'disbursementBatches', batchId: 'batch' };
function fixture() {
  return { settings: {}, personnel: [], disbursementBatches: [{ id: 'batch', title: '模拟工资', status: 'partial', items: [{ id: 'a', amountCents: 10000, paymentStatus: 'paid' }, { id: 'b', amountCents: 20000, paymentStatus: 'failed' }] }, { id: 'second', status: 'completed', items: [{ id: 'c', amountCents: 5000 }] }], finances: [{ id: 'flow', type: 'expense', date: '2026-11-09', amount: 150, summary: '模拟银行转账', counterpartyAccount: '0000123456789012', sourceRaw: [0, false] }, { id: 'flow2', type: 'expense', date: '2026-11-08', amountCents: 5000, summary: '第二笔' }], financeRecords: [] };
}
test('金额使用整数分，拒绝小数分、无效值和超范围', () => {
  assert.equal(M.parseMoney('1,000.01'), 100001); assert.equal(M.parseMoney('0.10'), 10);
  for (const value of ['1.001', '-1', 'NaN', 'Infinity', '1e4', '9007199254740999']) assert.equal(M.parseMoney(value), null);
});
test('一批多笔、一笔多批，只分配已发金额且不修改收支或居民资料', () => {
  const db = fixture(), before = structuredClone(db);
  M.setLink(db, ref, 'flow', 6000, '首笔核对'); M.setLink(db, ref, 'flow2', 4000, '第二笔核对');
  M.setLink(db, { ...ref, batchId: 'second' }, 'flow', 5000, '另一批共用此流水');
  assert.equal(M.summary(db, ref).status, 'matched'); assert.equal(M.summary(db, ref).paidCents, 10000);
  assert.equal(M.allocated(db.finances[0]), 11000);
  assert.deepEqual(db.personnel, before.personnel); assert.deepEqual(db.disbursementBatches, before.disbursementBatches);
  assert.equal(db.finances[0].amount, 150); assert.deepEqual(db.finances[0].sourceRaw, [0, false]); assert.equal(db.finances[0].counterpartyAccount, '0000123456789012');
  M.assertTransition(before, db);
});
test('不能超出流水或批次的可分配额度，不接受收入、草稿和测试批次', () => {
  const db = fixture();
  assert.throws(() => M.setLink(db, ref, 'flow2', 6000, '核对'), /流水剩余/);
  M.setLink(db, ref, 'flow', 8000, '已核对');
  assert.throws(() => M.setLink(db, ref, 'flow2', 3000, '再分配'), /批次已发/);
  db.finances[1].type = 'income'; assert.throws(() => M.setLink(db, ref, 'flow2', 1000, '核对'), /有效支出/);
  assert.throws(() => M.setLink(db, ref, 'flow', 0.1, '核对'), /关联金额/);
  assert.throws(() => M.setLink(db, ref, 'flow', 1000, ''), /核对说明/);
  db.disbursementBatches[0].isTest = true; assert.throws(() => M.setLink(db, ref, 'flow', 1000, '核对'), /正式批次/);
});
test('旧承包费与模板同编号相互隔离，财务镜像只算一笔并保留两份其他字段', () => {
  const db = fixture(); db.contractFeeBatches = [{ id: 'batch', status: 'completed', items: [{ id: 'old', finalAmountCents: 5000 }] }];
  db.financeRecords = [{ ...structuredClone(db.finances[0]), aliasExtra: false }];
  M.setLink(db, ref, 'flow', 5000, '模板核对'); M.setLink(db, { collection: 'contractFeeBatches', batchId: 'batch' }, 'flow', 5000, '承包费核对');
  assert.equal(M.financeRows(db).length, 2); assert.equal(M.summary(db, ref).allocatedCents, 5000);
  assert.equal(M.summary(db, { collection: 'contractFeeBatches', batchId: 'batch' }).status, 'matched');
  assert.equal(db.financeRecords[0].aliasExtra, false); assert.deepEqual(db.finances[0].fundsReconciliation, db.financeRecords[0].fundsReconciliation);
});
test('资料更改后标为待复核，未复核关联仍占额度，重新确认或解除有历史', () => {
  const db = fixture(); M.setLink(db, ref, 'flow', 10000, '原核对');
  db.finances[0].summary = '更正后的摘要'; assert.equal(M.summary(db, ref).status, 'review');
  assert.equal(M.summary(db, ref).remainingCents, 0); assert.equal(M.summary(db, ref).confirmedCents, 0);
  M.setLink(db, ref, 'flow', 10000, '重查凭证后确认'); assert.equal(M.summary(db, ref).status, 'matched');
  assert.throws(() => M.removeLink(db, ref, 'flow', ''), /解除说明/);
  M.removeLink(db, ref, 'flow', '原关联选错，解除');
  assert.equal(M.summary(db, ref).status, 'unlinked'); assert.deepEqual(db.finances[0].fundsReconciliation.history.map(row => row.action), ['link', 'reconfirm', 'unlink']);
  assert.equal(M.batchHistory(db, ref).length, 3); assert.ok(M.batchHistory(db, ref).some(event => event.reason === '原关联选错，解除'));
});
test('已发结果变化、回收、流水删除不会静默算作已对齐', () => {
  const db = fixture(); M.setLink(db, ref, 'flow', 10000, '已核对');
  db.disbursementBatches[0].items[0].amountCents = 9000; assert.equal(M.summary(db, ref).status, 'review');
  db.disbursementBatches[0].recycleInfo = {}; assert.equal(M.summary(db, ref).status, 'review'); delete db.disbursementBatches[0].recycleInfo;
  db.foundationDeletedRecords = [{ id: 'removed', domain: '/finance-records', record: db.finances.shift() }];
  assert.match(M.entries(db, ref)[0].issue, /删除/); assert.equal(M.summary(db, ref).status, 'review');
  const before = structuredClone(db); M.removeLink(db, ref, 'flow', '原流水已删除，解除'); M.assertTransition(before, db);
  assert.equal(M.summary(db, ref).allocatedCents, 0);
});
test('最终事务检查拦截跨流水批次超额、依据变化、镜像冲突和历史清空', () => {
  const db = fixture(), a = structuredClone(db), b = structuredClone(db);
  M.setLink(a, ref, 'flow', 8000, '页面甲'); M.setLink(b, ref, 'flow2', 5000, '页面乙');
  const concurrent = structuredClone(a); concurrent.finances[1] = b.finances[1];
  assert.throws(() => M.assertTransition(a, concurrent), /其他流水分配/);
  const changed = structuredClone(a); changed.finances[0].amount = 100;
  assert.throws(() => M.assertTransition(db, changed), /流水或发放批次已变化/);
  const noHistory = structuredClone(a); noHistory.finances[0].fundsReconciliation.history = [];
  assert.throws(() => M.assertTransition(db, noHistory), /保留原关联历史/);
  const mirror = structuredClone(a); mirror.financeRecords = [db.finances[0]];
  assert.throws(() => M.assertTransition(db, mirror), /镜像资料/);
});
test('年度项目只按净实发关联社区支出，退回后需复核，不动物业流水',()=>{
  const ref={collection:'fundsWorkbookProjects',batchId:'project'};
  const entry={id:'a',personId:'p',values:{name:'合成甲'},amountCents:30000,
    attempts:[{id:'paid',status:'paid',amountCents:20000},{id:'return',status:'returned',amountCents:5000}]};
  const p={id:ref.batchId,name:'补贴',year:'2026',entries:[entry],snapshots:[],status:'partial'};
  const db={fundsWorkbookProjects:[p],financeRecords:[{id:'expense',recordType:'expense',amount:'200'}],
    propertyFinanceRecords:[{id:'property',recordType:'expense',amount:'150'}]};
  const property=structuredClone(db.propertyFinanceRecords);
  assert.equal(M.summary(db,ref).paidCents,0);
  p.snapshots.push({id:'snapshot',externalPayment:true});
  assert.throws(()=>M.setLink(db,ref,'expense',15000,'测试'),/上级直发/);
  assert.equal(M.summary(db,ref).paidCents,0);
  p.snapshots[0].externalPayment=false;
  assert.equal(M.summary(db,ref).paidCents,15000);
  assert.throws(()=>M.setLink(db,ref,'property',15000,'测试'),/有效支出/);
  assert.throws(()=>M.setLink(db,ref,'expense',15001,'测试'),/超过/);
  const before=structuredClone(db);
  M.setLink(db,ref,'expense',15000,'实发金额已核实');
  M.assertTransition(before,db);
  assert.equal(M.summary(db,ref).status,'matched');
  entry.attempts.push({id:'return2',status:'returned',amountCents:5000});
  assert.equal(M.summary(db,ref).status,'review');
  assert.deepEqual(db.propertyFinanceRecords,property);
});
