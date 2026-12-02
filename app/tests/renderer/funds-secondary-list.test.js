'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const model = require('../../src/shared/contract-fee-model');

async function setup() {
  const batch = (id, status, extra = {}) => ({ id, title: `模拟${id}`, status, categoryName: '模拟工资', createdAt: '2026-11-09', items: [{ id: `${id}-person`, name: '模拟人员', amountCents: 10000 }], ...extra });
  const database = { settings: {}, personnel: [], disbursementBatches: [batch('草稿', 'draft'), batch('部分发放', 'partial'), batch('已完成', 'completed'), batch('测试', 'draft', { isTest: true }), batch('回收', 'draft', { recycleInfo: { recycledAt: '2026-11-08' } }), batch('删除', 'draft', { deletedAt: '2026-11-08' }), ...Array.from({ length: 22 }, (_, i) => batch(`其他${i}`, 'draft'))] };
  const before = JSON.stringify(database), listeners = {}, controls = {}, writes = [], notices = [];
  const target = { innerHTML: '' }, shell = { innerHTML: '', classList: { toggle() {} }, querySelector() { return { addEventListener() {} }; } };
  class Element {}
  const document = { getElementById(id) { return id === 'tab-contract-fees' ? {} : id === 'cf-view' ? target : controls[id]; }, querySelector(selector) { return selector === '#tab-contract-fees .cf-shell' ? shell : null; }, addEventListener(type, fn) { listeners[type] = fn; } };
  const root = { communityFoundation: true, ContractFeeModel: model, ContractFeeExcelParser: {}, ContractFeeLedgerUI: {}, showToast(message) { notices.push(message); }, communityFoundationApi: { readDb: async () => structuredClone(database), writeDb: async () => { writes.push(true); return { ok: true }; } } };
  const source = ['funds-duplicate-review.js', 'contract-fee-views.js', 'contract-fee-workspace.js'].map(name => fs.readFileSync(path.join(__dirname, '../../src/renderer/js', name), 'utf8')).join('\n');
  vm.runInNewContext(source, { window: root, document, Element, structuredClone, console });
  await root.ContractFeeWorkspace.init(new Element());await root.ContractFeeWorkspace.loadDatabase();
  const dispatch = (selector, dataset) => listeners.click({ target: { closest(value) { return value === selector ? { dataset } : null; } }, preventDefault() {} });
  return { target, shell, controls, writes, notices, database, before, view: value => dispatch('[data-cf-view]', { cfView: value }), action: (value, extra = {}) => dispatch('[data-cf-action]', { cfAction: value, ...extra }) };
}

test('待办入口排除测试及回收资料，状态按钮在同一列表筛选全部、部分和已完成', async () => {
  const h = await setup();await h.view('unfinished');
  assert.match(h.target.innerHTML, /模拟部分发放/u);assert.doesNotMatch(h.target.innerHTML, /模拟测试|模拟回收|模拟删除|模拟已完成/u);
  assert.match(h.target.innerHTML, /未完成发放/u);
  const shell = h.shell.innerHTML;
  await h.action('batch-list-status', { status: 'completed' });
  assert.equal(h.shell.innerHTML, shell);assert.match(h.target.innerHTML, /模拟已完成/u);assert.doesNotMatch(h.target.innerHTML, /模拟部分发放|模拟草稿/u);
  await h.action('batch-list-status', { status: 'all' });
  assert.match(h.target.innerHTML, /全部发放/u);assert.match(h.target.innerHTML, /共 25 笔/u);assert.doesNotMatch(h.target.innerHTML, /模拟测试|模拟回收|模拟删除/u);
  assert.equal(JSON.stringify(h.database), h.before);assert.equal(h.writes.length, 0);
});

test('管理入口明确包含测试批次，切换状态不离开该范围', async () => {
  const h = await setup();await h.view('archive-all');
  assert.match(h.target.innerHTML, /含测试批次/u);assert.match(h.target.innerHTML, /共 26 笔/u);
  await h.action('batch-list-status', { status: 'unfinished' });
  assert.match(h.target.innerHTML, /模拟测试/u);assert.doesNotMatch(h.target.innerHTML, /模拟已完成|模拟回收|模拟删除/u);
  await h.view('unfinished');assert.doesNotMatch(h.target.innerHTML, /含测试批次|模拟测试/u);
  assert.equal(h.writes.length, 0);
});

test('状态切换保留当前搜索并回到首页，无结果隐藏无效分页且可清除搜索', async () => {
  const h = await setup();await h.view('unfinished');await h.action('funds-list-page', { scope: 'batches', page: '2' });
  assert.match(h.target.innerHTML, /第 2 \/ 2 页/u);
  h.controls['cf-disbursement-query'] = { value: '模拟草稿' };
  await h.action('batch-list-status', { status: 'all' });assert.match(h.target.innerHTML, /第 1 \/ 1 页/u);assert.match(h.target.innerHTML, /共 1 笔/u);
  await h.action('batch-list-status', { status: 'completed' });
  assert.match(h.target.innerHTML, /没有匹配的发放批次/u);assert.match(h.target.innerHTML, /共 0 笔/u);
  assert.doesNotMatch(h.target.innerHTML, /data-cf-funds-jump|data-cf-funds-page-size|第 1 \/ 1 页/u);
  await h.action('clear-disbursement-query');assert.match(h.target.innerHTML, /已完成发放/u);assert.match(h.target.innerHTML, /模拟已完成/u);
  await h.action('batch-list-status', { status: 'invalid' });assert.match(h.target.innerHTML, /已完成发放/u);
  assert.equal(h.writes.length, 0);
});
