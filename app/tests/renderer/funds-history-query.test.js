'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const model = require('../../src/shared/contract-fee-model');

async function setup({ owner = false, fixture = {} } = {}) {
  const database = { settings: {}, personnel: [], disbursementCategories: [{ id: 'salary', code: 'salary', name: '模拟工资' }, { id: 'fee', code: 'other', name: '模拟费用' }], disbursementBatches: [
    { id: 'partial', categoryId: 'salary', categoryName: '模拟工资', status: 'partial', batchDate: '2026-11-08', items: [{ id: 'a', name: '模拟已发', amountCents: 10000, paymentStatus: 'paid' }, { id: 'b', name: '模拟待发', amountCents: 20000, paymentStatus: 'failed' }] },
    { id: 'historical', categoryId: 'fee', categoryName: '模拟费用', status: 'completed', batchDate: '2025-09-01', items: [{ id: 'c', name: '模拟历史', amountCents: 30000 }] },
    ...Array.from({ length: 25 }, (_, index) => ({ id: `batch-${index}`, categoryId: 'salary', categoryName: '模拟工资', status: 'completed', batchDate: '2026-10-01', items: [{ id: `item-${index}`, name: `模拟${index}`, amountCents: 1000, paymentStatus: 'paid' }] })),
    { id: 'test-only', status: 'completed', isTest: true, items: [{ amountCents: 999999 }] },
  ], ...fixture };
  const listeners = {}, controls = {}, notices = [], writes = [], opened = [];
  const target = { innerHTML: '' }, shell = { innerHTML: '', querySelector() { return { addEventListener() {} }; } };
  class Element {}
  const document = {
    getElementById(id) { return id === 'tab-contract-fees' ? {} : id === 'cf-view' ? target : controls[id]; },
    querySelector(selector) { return selector === '#tab-contract-fees .cf-shell' ? shell : controls[selector] || null; },
    addEventListener(type, handler) { listeners[type] = handler; },
  };
  const root = { communityFoundation: true, ContractFeeModel: model, ContractFeeExcelParser: {}, ContractFeeLedgerUI: {}, showToast(message) { notices.push(message); }, communityFoundationApi: { readDb: async () => database, writeDb: async () => { writes.push(true); return { ok: true }; } } };
  root.communityFoundationApi.getLocalAuthStatus = async () => ({ authenticated: true, account: { id: owner ? 'owner' : 'member', mainAccountId: 'owner', role: owner ? 'main_account' : 'member' } });
  root.FundsFinanceLinks = require('../../src/shared/funds-finance-links');
  root.FundsFinanceUI = { labels: { unlinked: '未关联' }, async open(ref) { opened.push(ref); return false; } };
  const source = ['funds-duplicate-review.js', 'contract-fee-views.js', 'contract-fee-workspace.js'].map((name) => fs.readFileSync(path.join(__dirname, '../../src/renderer/js', name), 'utf8')).join('\n');
  vm.runInNewContext(source, { window: root, document, Element, structuredClone, console });
  await root.ContractFeeWorkspace.init(new Element()); await root.ContractFeeWorkspace.loadDatabase();
  const click = (action, extra = {}) => listeners.click({ target: { closest(selector) { return selector === '[data-cf-action]' ? { dataset: { cfAction: action, ...extra } } : null; } }, preventDefault() {} });
  await listeners.click({ target: { closest(selector) { return selector === '[data-cf-view]' ? { dataset: { cfView: 'all' } } : null; } } });
  const input = (value, { isComposing = false, type = 'input', id = 'cf-history-person-query' } = {}) =>
    listeners[type]({ target: { id, value }, isComposing });
  return { target, controls, writes, database, notices, opened, click, input, change: (dataset, value) => listeners.change({ target: { dataset, value } }) };
}

test('流水核对入口仅主账号可见，打开正确来源批次且取消不写库', async () => {
  const owner = await setup({ owner: true });
  assert.match(owner.target.innerHTML, /data-cf-action="finance-link"/);
  await owner.click('finance-link', { id: 'partial' });
  assert.equal(owner.opened[0].collection, 'disbursementBatches'); assert.equal(owner.opened[0].batchId, 'partial'); assert.equal(owner.writes.length, 0);
  const member = await setup(); assert.doesNotMatch(member.target.innerHTML, /data-cf-action="finance-link"/);
  await member.click('finance-link', { id: 'partial' }); assert.equal(member.opened.length, 0); assert.ok(member.notices.some(value => value.includes('主账号')));
});

test('发放历史默认本年度查询，部分批次与旧版已完成记录的金额分别显示', async () => {
  const h = await setup();
  assert.match(h.target.innerHTML, /全部年度/u); assert.match(h.target.innerHTML, /共 26 笔/u);
  assert.doesNotMatch(h.target.innerHTML, /data-id="test-only"/u);
  h.change({ cfHistoryFilter: 'status' }, 'partial');
  assert.match(h.target.innerHTML, /共 1 笔/u);
  assert.match(h.target.innerHTML, /1 \/ 2 人/u);
  assert.match(h.target.innerHTML, /cf-paid-money">¥100\.00/u);
  assert.match(h.target.innerHTML, /cf-pending-money">¥200\.00/u);
  await h.click('history-batch', { id: 'partial' });
  assert.match(h.target.innerHTML, /模拟已发/u); assert.match(h.target.innerHTML, /模拟待发/u);
  await h.click('clear-disbursement-query');
  h.change({ cfHistoryFilter: 'year' }, '2025');
  assert.match(h.target.innerHTML, /共 1 笔/u);
  assert.match(h.target.innerHTML, /cf-paid-money">¥300\.00/u);
  assert.equal(h.writes.length, 0);
});

test('分页跳转会限制到实际末页，筛选和每页条数变化回到第一页', async () => {
  const h = await setup(), before = JSON.stringify(h.database);
  h.controls['[data-cf-funds-jump="batches"]'] = { value: '999' };
  await h.click('funds-list-jump', { scope: 'batches' });
  assert.match(h.target.innerHTML, /第 2 \/ 2 页/u);
  h.change({ cfFundsPageSize: 'batches' }, '10');
  assert.match(h.target.innerHTML, /第 1 \/ 3 页/u);
  await h.click('funds-list-page', { scope: 'batches', page: '3' });
  h.change({ cfHistoryFilter: 'year' }, '2025');
  assert.match(h.target.innerHTML, /第 1 \/ 1 页/u);
  await h.click('clear-disbursement-query');
  assert.match(h.target.innerHTML, /第 1 \/ 3 页/u);
  assert.equal(JSON.stringify(h.database), before);
  assert.equal(h.writes.length, 0);
});

test('查询无结果或无效跳转不会显示上一筛选的人员明细', async () => {
  const h = await setup(); await h.click('history-batch', { id: 'partial' });
  assert.match(h.target.innerHTML, /cf-history-detail/u);
  h.controls['cf-disbursement-query'] = { value: '完全不存在的模拟姓名' };
  await h.click('query-disbursement-batches');
  assert.match(h.target.innerHTML, /共 0 笔/u);
  assert.doesNotMatch(h.target.innerHTML, /cf-history-detail/u);
  h.controls['[data-cf-funds-jump="batches"]'] = { value: '-1' };
  await h.click('funds-list-jump', { scope: 'batches' });
  assert.ok(h.notices.some((message) => message.includes('有效的正整数页码')));
  assert.equal(h.writes.length, 0);
});

test('发放历史列表在中文上屏后按首字筛选批次，继续输入和清空即时更新', async () => {
  const h = await setup();
  const id = 'cf-disbursement-query';
  h.change({ cfHistoryFilter: 'status' }, 'completed');
  h.input('mo', { id, isComposing: true });
  assert.match(h.target.innerHTML, /共 25 笔/u);
  h.input('模', { id, type: 'compositionend' });
  assert.match(h.target.innerHTML, /共 25 笔/u);
  h.input('模拟1', { id });
  assert.match(h.target.innerHTML, /共 11 笔/u);
  h.input('模拟历史', { id });
  assert.match(h.target.innerHTML, /共 0 笔/u);
  assert.match(h.target.innerHTML, /data-cf-action="export-history" disabled/u);
  h.input('', { id });
  assert.match(h.target.innerHTML, /共 25 笔/u);
  assert.equal(h.writes.length, 0);
});

test('杂工详情按姓名跨页和跨批查询，逐笔显示档案关联并保留同名记录', async () => {
  const items = Array.from({ length: 21 }, (_, i) => ({ id: String(i), name: i === 20 ? '张三' : '其他人员', amountCents: 1000 }));
  const labor = { categoryName: '杂工工资', status: 'completed' };
  const h = await setup({ fixture: {
    disbursementBatches: [
      { ...labor, id: 'current', batchDate: '2026-03-13', items },
      { ...labor, id: 'older', batchDate: '2025-03-13', items: [{ id: '20', name: '张三', amountCents: 2000 }] },
      { id: 'salary', categoryName: '固定工资', status: 'completed', batchDate: '2026-04-13', items: [{ id: '20', name: '张三', amountCents: 99900 }] },
    ],
    personnel: [{ id: 'p', name: '张三' }],
    fundsResidentLinks: [
      { collection: 'disbursementBatches', batchId: 'current', rowId: '20', status: 'linked', recipientPersonId: 'p' },
      { collection: 'disbursementBatches', batchId: 'older', rowId: '20', status: 'pending' },
      { collection: 'disbursementBatches', batchId: 'salary', rowId: '20', status: 'linked', recipientPersonId: 'p' },
    ],
  } });
  const detail = () => h.target.innerHTML.split('<aside class="cf-history-detail')[1];
  await h.click('history-batch', { id: 'current' });
  assert.doesNotMatch(h.target.innerHTML, /cf-history-list/);
  assert.match(detail(), /共 21 条/);
  h.input('zhang', { isComposing: true });
  assert.match(detail(), /共 21 条/);
  h.input('张', { type: 'compositionend' });
  assert.match(detail(), /共 1 条/);
  h.controls['cf-history-person-query'] = { value: '张' };
  assert.match(detail(), /已关联/);
  assert.doesNotMatch(detail(), /待人工核对|其他人员/);
  h.controls['cf-history-person-scope'] = { value: 'labor' };
  await h.click('search-history-person');
  assert.match(detail(), /共 2 条/);
  assert.match(detail(), /待人工核对/);
  assert.doesNotMatch(detail(), /¥999.00/);
  h.controls['cf-history-person-query'].value = '无人叫这个名字';
  await h.click('search-history-person');
  assert.match(detail(), /没有找到符合条件的人员明细/);
  await h.click('clear-history-person');
  assert.match(detail(), /共 22 条/);
  await h.click('history-batch', { id: 'current' });
  assert.match(detail(), /共 21 条/);
  await h.click('history-batch', { id: 'salary' });
  assert.match(detail(), /data-cf-action="open-history-resident" data-id="p">已关联/);
  assert.doesNotMatch(detail(), /历次杂工发放/);
  await h.click('close-history-detail');
  assert.match(h.target.innerHTML, /cf-history-list/);
  assert.doesNotMatch(h.target.innerHTML, /cf-history-detail/);
  assert.equal(h.writes.length, 0);
});
