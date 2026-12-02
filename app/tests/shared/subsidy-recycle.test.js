'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../../src/shared/contract-fee-model');
const now = new Date('2026-11-09T03:00:00Z');
const options = { reason: '合成测试：误导入', operator: '合成操作员' };
function fixture() {
  const ledger = model.createFarmlandSubsidyLedger({ year: 2026, records: [{ name: '合成甲', eligibleArea: 1, standard: 120 }, { name: '合成乙', eligibleArea: 2, standard: 120 }] }, { id: 'synthetic-ledger', now });
  Object.assign(ledger.records[0], { customValue: 0, oldFlag: false, historical: { bank: ['original'], paymentId: 'paid-original' } });
  ledger.corrections = [{ reason: '历史更正', before: { oldFlag: false } }];
  return ledger;
}
const recycle = (ledger, changes = {}, extra = {}) => model.changeFarmlandSubsidyRecycle(ledger, { ...options, ...changes }, { now, ...extra });

test('single subsidy recycling excludes summary, validation, sync and restores stable complete data', () => {
  const original = fixture(), recordId = original.records[0].id, before = structuredClone(original);
  const deleted = recycle(original, { recordId });
  assert.deepEqual(original, before);
  assert.equal(deleted.records.length, 2);
  assert.equal(model.summarizeFarmlandSubsidyLedger(deleted).totalAmountCents, 24000);
  assert.equal(model.summarizeFarmlandSubsidyLedger(deleted).totalRecords, 1);
  assert(!model.validateFarmlandSubsidyLedger(deleted).errors.some(message => message.includes('合成甲')));
  assert.equal(model.subsidyRecordsNeedingResidentSync(deleted).length, 1);
  assert.deepEqual(model.subsidyResidentImportPlan(deleted, [recordId], []), []);
  assert.throws(() => model.correctFarmlandSubsidyRecord(deleted, recordId, { correctionReason: 'test' }), /回收站/);
  assert.throws(() => model.resolveFarmlandSubsidyResidentConflict({ ledger: deleted, recordId }), /回收站/);
  const restored = recycle(deleted, { recordId, restore: true, reason: '核实后恢复' });
  const { recycleInfo, updatedAt, ...restoredRecord } = restored.records[0];
  const { updatedAt: oldUpdated, ...sourceRecord } = original.records[0];
  assert.deepEqual(restoredRecord, sourceRecord);
  assert.equal(recycleInfo, null);
  assert.equal(model.summarizeFarmlandSubsidyLedger(restored).totalAmountCents, 36000);
  assert.equal(restored.recycleHistory.length, 2);
  assert.deepEqual(restored.corrections, original.corrections);
});

test('whole ledger recycling preserves individually recycled rows and complete historical values', () => {
  const single = recycle(fixture(), { recordId: 'synthetic-ledger-record-1' });
  const deleted = recycle(single);
  assert.deepEqual(deleted.records, single.records);
  assert.equal(model.summarizeFarmlandSubsidyLedger(deleted).totalAmountCents, 0);
  assert.equal(model.subsidyRecordsNeedingResidentSync(deleted).length, 0);
  assert.throws(() => model.importFarmlandSubsidyResidents({ ledger: deleted }), /回收站/);
  assert.throws(() => recycle(deleted, { recordId: deleted.records[0].id, restore: true }), /先恢复/);
  const restored = recycle(deleted, { restore: true });
  assert.equal(model.activeFarmlandSubsidyRecords(restored).length, 1);
  assert.equal(restored.records[0].customValue, 0);
  assert.equal(restored.records[0].oldFlag, false);
  assert.equal(restored.records[0].historical.paymentId, 'paid-original');
});

test('re-import after recycling allowed, restore with active year conflict rejected without data mutation', () => {
  const deleted = recycle(fixture());
  assert.doesNotThrow(() => model.assertFarmlandSubsidyYearAvailable([deleted], '2026'));
  const other = { ...fixture(), id: 'new-import' }, before = structuredClone(deleted);
  assert.throws(() => recycle(deleted, { restore: true }, { ledgers: [deleted, other] }), /已有有效/);
  assert.deepEqual(deleted, before);
  assert.throws(() => model.assertFarmlandSubsidyYearAvailable([other], '2026'), /已有有效/);
});

test('recycle transitions require reason and operator and reject repeated or missing targets', () => {
  assert.throws(() => recycle(fixture(), { reason: ' ' }), /原因/);
  assert.throws(() => recycle(fixture(), { reason: '字'.repeat(501) }), /500/);
  assert.throws(() => recycle(fixture(), { operator: '' }), /操作账号/);
  assert.throws(() => recycle(fixture(), { recordId: 'missing' }), /未找到/);
  assert.throws(() => recycle(recycle(fixture())), /重复移入/);
  assert.throws(() => recycle(fixture(), { restore: true }), /重复恢复/);
});

test('correction after restore retains recycle audit, unknown fields, sync state and immutable correction snapshots', () => {
  const original = fixture(), recordId = original.records[0].id;
  original.records[0].residentSyncStatus = 'synced';
  const restored = recycle(recycle(original, { recordId }), { recordId, restore: true });
  const corrected = model.correctFarmlandSubsidyRecord(restored, recordId, { phone: '13800000000', correctionReason: '核实电话' }, { now });
  assert.equal(corrected.records[0].oldFlag, false);
  assert.equal(corrected.records[0].customValue, 0);
  assert.equal(corrected.records[0].residentSyncStatus, 'synced');
  assert.deepEqual(corrected.recycleHistory, restored.recycleHistory);
  corrected.records[0].historical.bank.push('new');
  assert.deepEqual(corrected.corrections.at(-1).before.historical.bank, ['original']);
  assert.deepEqual(corrected.corrections.at(-1).after.historical.bank, ['original']);
});
