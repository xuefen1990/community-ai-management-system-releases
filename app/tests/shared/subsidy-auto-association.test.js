'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const model = require('../../src/shared/contract-fee-model');
const card = '11010519491231002X', now = new Date('2026-11-09T10:00:00Z');
function fixture(record = {}, person = {}) {
  const personnel = [{ id: 'synthetic-person', name: '合成人员', id_card: card, village_group: '合成一组', registeredGroup: '合成一组', phone: '', customZero: 0, customFalse: false, ...person }];
  const ledger = model.createFarmlandSubsidyLedger({ year: 2026, records: [{ groupUsage: 'registered', name: '合成人员', idCard: card, groupName: '合成一组', phone: '13800000000', bankCard: 'synthetic-card', bankName: '合成银行', eligibleArea: 2, standard: 120, ...record }] }, { personnel, id: 'synthetic-auto', now });
  return { ledger, personnel };
}
test('consistent subsidy data automatically links and fills blanks once without creating residents or payments', () => {
  const { ledger, personnel } = fixture(), original = structuredClone(personnel);
  const result = model.autoAssociateFarmlandSubsidyResidents(ledger, personnel, { now });
  assert.deepEqual(personnel, original); assert.equal(result.personnel.length, 1);
  assert.equal(result.summary.merged, 1); assert.equal(result.summary.created, 0);
  assert.equal(result.personnel[0].phone, '13800000000'); assert.equal(result.personnel[0].bankAccounts.length, 1);
  assert.equal(result.personnel[0].customZero, 0); assert.equal(result.personnel[0].customFalse, false);
  assert.equal(result.ledger.records[0].residentSyncStatus, 'synced');
  assert.equal(result.personnel[0].farmlandSubsidyHistory.length, 1);
  assert.equal(result.personnel[0].disbursementHistory, undefined);
  const repeated = model.autoAssociateFarmlandSubsidyResidents(result.ledger, result.personnel, { now: new Date('2026-11-10') });
  assert.equal(repeated.summary.merged, 0); assert.equal(repeated.ledger, result.ledger);
  assert.deepEqual(repeated.personnel, result.personnel);
});
test('same identity and name associate first, leaving phone/group/bank differences for separate review', () => {
  for (const [record, person] of [[{ groupName: '表中另一组' }, {}], [{}, { phone: '13900000000' }], [{}, { bankAccounts: [{ cardNumber: 'another-card', isDefault: true, bankName: '原银行' }], bank_name: '原银行' }], [{}, { bankAccounts: [{ cardNumber: 'synthetic-card', status: 'disabled', isDefault: false, bankName: '原银行' }] }]]) {
    const f = fixture(record, person), before = structuredClone(f);
    const result = model.autoAssociateFarmlandSubsidyResidents(f.ledger, f.personnel, { now });
    assert.equal(result.summary.merged, 1); assert.equal(result.summary.created, 0);
    assert.equal(result.ledger.records[0].residentSyncStatus, 'synced');
    assert.equal(result.ledger.records[0].residentDataReview.status, 'pending');
    assert(result.ledger.records[0].residentDataReview.conflicts.length);
    for (const key of ['village_group', 'registeredGroup', 'phone', 'bankAccounts', 'bank_name']) if (before.personnel[0][key]) assert.deepEqual(result.personnel[0][key], before.personnel[0][key]);
    assert.equal(model.subsidyRecordsNeedingResidentSync(result.ledger).length, 1);
    assert.equal(model.validateFarmlandSubsidyLedger(result.ledger).dataReviewCount, 1);
    const repeated = model.autoAssociateFarmlandSubsidyResidents(result.ledger, result.personnel, { now });
    assert.equal(repeated.summary.merged, 0); assert.deepEqual(repeated.ledger, result.ledger);
  }
});
test('different or missing names still require identity review even when ID is unique', () => {
  for (const [record, person] of [[{ name: '表中另一姓名' }, {}], [{}, { name: '' }]]) {
    const f = fixture(record, person), result = model.autoAssociateFarmlandSubsidyResidents(f.ledger, f.personnel, { now });
    assert.equal(result.summary.merged, 0); assert.deepEqual(result.personnel, f.personnel);
    assert.equal(result.ledger.records[0].residentDataReview, undefined);
  }
});
test('completing difference review preserves original values and audit without re-synchronizing people', () => {
  const f = fixture({ groupName: '表中另一组' }, { phone: '13900000000' });
  const result = model.autoAssociateFarmlandSubsidyResidents(f.ledger, f.personnel, { now });
  const id = result.ledger.records[0].id, previous = structuredClone(result.ledger);
  const completed = model.completeFarmlandSubsidyDataReview(result.ledger, id, { reason: '核实后保留居民原资料', operator: '合成核对员' }, { now });
  assert.deepEqual(result.ledger, previous);
  assert.equal(completed.records[0].residentDataReview.status, 'kept');
  assert.equal(completed.records[0].residentDataReviewHistory.length, 1);
  assert.deepEqual(completed.records[0].residentDataReviewHistory[0].conflicts, previous.records[0].residentDataReview.conflicts);
  assert.equal(model.subsidyRecordsNeedingResidentSync(completed).length, 0);
  assert.equal(model.validateFarmlandSubsidyLedger(completed).pendingRecordCount, 0);
  assert.throws(() => model.completeFarmlandSubsidyDataReview(result.ledger, id, { reason: ' ', operator: 'test' }), /核对说明/);
  assert.throws(() => model.completeFarmlandSubsidyDataReview(completed, id, { reason: '重复', operator: 'test' }), /待核对差异/);
  const recycled = model.changeFarmlandSubsidyRecycle(result.ledger, { reason: 'test', operator: 'test' });
  assert.throws(() => model.completeFarmlandSubsidyDataReview(recycled, id, { reason: 'test', operator: 'test' }), /回收站/);
});
test('only valid genuinely missing residents with known group can be added with their source information', () => {
  const { ledger } = fixture();
  const plan = model.subsidyResidentImportPlan(ledger, [ledger.records[0].id], [], { strict: true }); assert.equal(plan[0].status, 'create');
  const result = model.importFarmlandSubsidyResidents({ ledger, personnel: [], selectedRecordIds: [ledger.records[0].id] }, { now, strict: true });
  const person = result.personnel[0];
  assert.equal(person.name, '合成人员'); assert.equal(person.registeredGroup, '合成一组'); assert.equal(person.village_group, undefined); assert.equal(person.phone, '13800000000');
  assert.equal(person.id_card, card); assert.equal(person.bankAccounts[0].cardNumber, 'syntheticcard');
  assert.equal(person.gender, '女'); assert.equal(person.birth_date, '1949-12-31');
  assert.equal(model.subsidyRecordsNeedingResidentSync(result.ledger).length, 0);
  const repeated = model.importFarmlandSubsidyResidents({ ledger: result.ledger, personnel: result.personnel, selectedRecordIds: [ledger.records[0].id] }, { strict: true });
  assert.equal(repeated.personnel.length, 1);
  for (const record of [{ idCard: '110105194912310021' }, { idCard: '' }, { groupName: '' }]) {
    const f = fixture(record); if (!record.groupName && Object.hasOwn(record, 'groupName')) f.ledger.records[0].groupName = '';
    assert.equal(model.subsidyResidentImportPlan(f.ledger, [f.ledger.records[0].id], [], { strict: true })[0].status, 'manual');
  }
});
test('ambiguous identities, source duplicates, deferred records and same-name missing-ID residents never auto-create', () => {
  const f = fixture(); const ids = [f.ledger.records[0].id];
  assert.equal(model.subsidyResidentImportPlan(f.ledger, ids, [...f.personnel, { ...f.personnel[0], id: 'duplicate' }], { strict: true })[0].status, 'manual');
  assert.equal(model.subsidyResidentImportPlan(f.ledger, ids, [{ id: 'existing-blank', name: '合成人员', village_group: '合成一组' }], { strict: true })[0].status, 'manual');
  f.ledger.records.push({ ...f.ledger.records[0], id: 'duplicate-source' });
  assert.equal(model.subsidyResidentImportPlan(f.ledger, ids, [], { strict: true })[0].status, 'manual');
  f.ledger.records.pop(); f.ledger.records[0].associationStatus = 'deferred';
  assert.equal(model.autoAssociateFarmlandSubsidyResidents(f.ledger, f.personnel).summary.merged, 0);
});
