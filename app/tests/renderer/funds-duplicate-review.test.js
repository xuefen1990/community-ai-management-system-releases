'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const review = require('../../src/renderer/js/funds-duplicate-review');

const batch = (id, extra = {}) => ({ id, categoryId: 'salary', categoryName: '工资', period: '2026年11月', batchDate: '2026-11-08', status: 'completed', items: [{ id: id + '-row', personId: 'p1', name: '模拟甲', amountCents: 10000, paymentStatus: 'paid' }], ...extra });
const database = (batches = []) => ({ personnel: [], disbursementCategories: [{ id: 'salary', name: '工资', previousNames: ['旧工资'] }, { id: 'contract', code: 'contract_fee', name: '承包费' }], disbursementBatches: batches });
const request = (current, extra = {}) => ({ collection: 'disbursementBatches', batch: current, results: current.items.map((item) => ({ itemId: item.id, status: 'paid' })), ...extra });
const pending = (id = 'current', extra = {}) => batch(id, { status: 'printed', items: [{ id: id + '-row', personId: 'p1', name: '模拟甲', amountCents: 5000, paymentStatus: 'pending' }], ...extra });

test('同类别同期间同档案跨批次提醒，账期写法兼容，当前批次自身不重复', () => {
  const current = pending(), old = batch('old', { period: '2026-11' });
  const report = review.find(database([old, current]), [request(current)]);
  assert.equal(report.matches.length, 1); assert.equal(report.matches[0].basis, '同一居民档案');
  assert.equal(report.matches[0].amountCents, 5000); assert.equal(report.matches[0].previous.amountCents, 10000);
  assert.equal(review.periodKey({ period: '11 月', batchDate: '2026-12-01' }), 'month:2026-11');
  assert.equal(review.periodKey({ period: '2026 年第 3 季度' }), review.periodKey({ period: '2026-Q3' }));
  current.categoryName = '';
  assert.equal(review.find(database([old]), [request(current)]).matches[0].category, '工资');
});

test('类别更名与旧已完成记录兼容；测试、回收站、失败及当前已发人员不纳入', () => {
  const current = pending();
  const db = database([batch('old', { categoryId: '', categoryName: '旧工资', items: [{ id: 'old-row', personId: 'p1', name: '模拟甲', amountCents: 10000 }] }), batch('test', { isTest: true }), batch('recycle', { recycleInfo: {} }), batch('failed', { status: 'partial', items: [{ id: 'f', personId: 'p1', paymentStatus: 'failed' }] })]);
  assert.equal(review.find(db, [request(current)]).matches.length, 1);
  current.items[0].paymentStatus = 'paid';
  assert.equal(review.find(db, [request(current)]).matches.length, 0);
  current.isTest = true;
  assert.equal(review.find(db, [request(current)]).matches.length, 0);
});

test('不同类别、年度、月份或明确不同居民不会因同名同卡误报', () => {
  const current = pending(); current.items[0].bankCard = '000012345678901234';
  const db = database([batch('other-category', { categoryId: 'other' }), batch('other-year', { period: '2025年11月' }), batch('other-month', { period: '2026年10月' }), batch('other-person', { items: [{ id: 'other', personId: 'p2', name: '模拟甲', bankCard: '000012345678901234', paymentStatus: 'paid' }] })]);
  assert.equal(review.find(db, [request(current)]).matches.length, 0);
});

test('同身份证可匹配临时收款人，同组同名仅作为待核对线索', () => {
  const current = pending(); current.items[0] = { id: 'current-row', name: '模拟甲', groupName: '模拟组', idCard: '110101199001010010', paymentStatus: 'pending', amountCents: 5000 };
  const old = batch('old', { items: [{ id: 'old-row', name: '模拟甲', idCard: '110101199001010010', paymentStatus: 'paid', amountCents: 10000 }] });
  assert.equal(review.find(database([old]), [request(current)]).matches[0].basis, '同一身份证');
  old.items[0].idCard = '110101199001010011'; old.items[0].groupName = '模拟组';
  assert.equal(review.find(database([old]), [request(current)]).matches.length, 0);
  delete old.items[0].idCard; delete current.items[0].idCard;
  assert.equal(review.find(database([old]), [request(current)]).matches[0].basis, '同组同名，需核对');
  delete old.items[0].groupName;
  assert.equal(review.find(database([old]), [request(current)]).matches.length, 0);
});

test('旧承包费按年度识别，不同项目或不同家庭可分别领取', () => {
  const current = pending('current', { categoryId: 'contract', categoryName: '承包费', templateKey: 'contract_fee', period: '2026 年', contractId: 'contract-a' });
  current.items[0].householdId = 'family-a';
  const db = database([]);
  db.contractFeeBatches = [{ id: 'old', contractId: 'contract-a', batchDate: '2026-01-01', status: 'completed', items: [{ id: 'old-row', personId: 'p1', name: '模拟甲', finalAmountCents: 10000, paymentStatus: 'paid', householdId: 'family-a' }] }];
  assert.equal(review.find(db, [request(current)]).matches.length, 1);
  db.contractFeeBatches[0].contractId = 'contract-b';
  assert.equal(review.find(db, [request(current)]).matches.length, 0);
  db.contractFeeBatches[0].contractId = 'contract-a'; db.contractFeeBatches[0].items[0].householdId = 'family-b';
  assert.equal(review.find(db, [request(current)]).matches.length, 0);
});

test('同一批次续办不重报已发人员，签名随原已发金额变化而失效', () => {
  const current = pending(), old = batch('old');
  const db = database([old]); const first = review.find(db, [request(current)]);
  old.items[0].amountCents = 20000;
  const next = review.find(db, [request(current)]);
  assert.notEqual(review.signature(first), review.signature(next));
  const record = review.approval(next, request(current), '本次补发差额', '2026-11-08T12:00:00Z');
  assert.equal(record.reason, '本次补发差额'); assert.equal(record.matches.length, 1);
  assert.ok(!JSON.stringify(record).includes('identity'));
  assert.match(review.historyHtml({ duplicatePaymentReviews: [record] }), /本次补发差额/u);
});

test('历史导入同次多段名单互相核对，且检查不修改原始资料', () => {
  const a = batch('a'), b = batch('b'), db = database([]), before = structuredClone(db);
  const report = review.find(db, [request(a, { isNew: true }), request(b, { isNew: true })]);
  assert.equal(report.matches.length, 2); assert.deepEqual(db, before);
  const missing = pending('missing', { period: '' });
  assert.equal(review.find(database([a]), [request(missing)]).matches.length, 0);
});

test('6000人名单用索引核对并保留全部命中', () => {
  const old = batch('old', { items: Array.from({ length: 6000 }, (_, i) => ({ id: 'o' + i, personId: 'p' + i, name: '模拟' + i, amountCents: 100, paymentStatus: 'paid' })) });
  const current = pending('current', { items: old.items.map((item, i) => ({ ...item, id: 'c' + i, paymentStatus: 'pending' })) });
  assert.equal(review.find(database([old]), [request(current)]).matches.length, 6000);
});

test('工资不因关联合同或家庭信息变化而跳过核对；已明确的账期年度优先', () => {
  const current = pending('current', { contractId: 'salary-contract-a', items: [{ id: 'c', personId: 'p1', name: '模拟甲', householdId: 'new-family', paymentStatus: 'pending' }] });
  const old = batch('old', { contractId: 'salary-contract-b', items: [{ id: 'o', personId: 'p1', name: '模拟甲', householdId: 'old-family', paymentStatus: 'paid' }] });
  assert.equal(review.find(database([old]), [request(current)]).matches.length, 1);
  assert.equal(review.periodKey({ period: '2025年上半年', batchDate: '2026-01-01' }), review.periodKey({ period: '2025年上半年', batchDate: '2025-06-01' }));
});
