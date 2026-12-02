'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const model = require('../../src/shared/contract-fee-model');

async function setup() {
  const categories = ['salary', 'public_service_salary', 'casual_labor', 'custom'].map(code => ({ id: code, code, name: `模拟${code}`, active: true }));
  const make = (id, categoryId, extra = {}) => ({ id, categoryId, categoryName: `模拟${categoryId}`, title: `模拟批次${id}`, templateKey: 'position_salary', status: 'draft', createdAt: '2026-11-09', items: [{ name: '模拟人员', amountCents: 10000 }], ...extra });
  const batches = [...Array.from({ length: 24 }, (_, i) => make(`工资${i}`, 'salary')), make('空草稿', 'salary', { items: [] }), make('完成', 'salary', { status: 'completed' }), make('已删除', 'salary', { deletedAt: '2026-11-09' }), make('测试', 'salary', { isTest: true }), make('回收', 'salary', { recycleInfo: {} }), ...categories.slice(1).map(c => make(c.id, c.id))];
  const database = { settings: {}, personnel: [], disbursementCategories: categories, disbursementBatches: batches, disbursementTemplates: [] };
  const target = { innerHTML: '' }, shell = { innerHTML: '', classList: { toggle() {} }, querySelector() { return { addEventListener() {} }; } }, listeners = {}, controls = {}, writes = [];
  class Element {}
  const document = { getElementById(id) { return id === 'tab-contract-fees' ? {} : id === 'cf-view' ? target : controls[id]; }, querySelector(selector) { return selector === '#tab-contract-fees .cf-shell' ? shell : null; }, addEventListener(type, handler) { listeners[type] = handler; } };
  const window = { communityFoundation: true, ContractFeeModel: model, ContractFeeExcelParser: {}, ContractFeeLedgerUI: {}, communityFoundationApi: { readDb: async () => structuredClone(database), writeDb: async () => { writes.push(true); return { ok: true }; } } };
  const source = ['funds-duplicate-review.js', 'contract-fee-views.js', 'contract-fee-workspace.js'].map(name => fs.readFileSync(path.join(__dirname, '../../src/renderer/js', name), 'utf8')).join('\n');
  vm.runInNewContext(source, { window, document, Element, structuredClone, console });
  await window.ContractFeeWorkspace.init(new Element());await window.ContractFeeWorkspace.loadDatabase();
  const action = (value, extra = {}) => listeners.click({ target: { closest(selector) { return selector === '[data-cf-action]' ? { dataset: { cfAction: value, ...extra } } : null; } }, preventDefault() {} });
  return { action, target, controls, database, before: JSON.stringify(database), writes };
}

test('分类待办分页与搜索保持类别范围，切换类别和查看历史清除旧查询，浏览不写库', async () => {
  const h = await setup();await h.action('open-management-category', { id: 'salary' });
  assert.match(h.target.innerHTML, /共 25 笔/u);assert.doesNotMatch(h.target.innerHTML, /模拟批次完成|模拟批次已删除|模拟批次测试|模拟批次回收|模拟批次custom/u);
  assert.equal((h.target.innerHTML.match(/data-cf-batch-id=/gu) || []).length, 20);
  await h.action('funds-list-page', { page: '2' });assert.match(h.target.innerHTML, /第 2 \/ 2 页/u);
  h.controls['cf-disbursement-query'] = { value: '模拟批次工资2' };await h.action('query-disbursement-batches');
  assert.match(h.target.innerHTML, /共 5 笔/u);assert.match(h.target.innerHTML, /第 1 \/ 1 页/u);
  for (const id of ['public_service_salary', 'casual_labor', 'custom']) {
    await h.action('open-management-category', { id });assert.match(h.target.innerHTML, /共 1 笔/u);assert.ok(h.target.innerHTML.includes(`模拟批次${id}`));assert.doesNotMatch(h.target.innerHTML, /模拟批次工资/u);
  }
  await h.action('open-management-category', { id: 'salary' });h.controls['cf-disbursement-query'].value = '不存在';await h.action('query-disbursement-batches');
  assert.match(h.target.innerHTML, /没有匹配的待办批次/u);assert.doesNotMatch(h.target.innerHTML, /data-cf-funds-jump/u);
  await h.action('category-history');assert.match(h.target.innerHTML, /模拟批次完成/u);assert.doesNotMatch(h.target.innerHTML, /模拟批次custom/u);
  assert.equal(JSON.stringify(h.database), h.before);assert.equal(h.writes.length, 0);
});

test('空草稿显示添加人员，保留原编辑和回收操作，隐藏零人打印同步及复用入口', async () => {
  const h = await setup();await h.action('open-management-category', { id: 'salary' });h.controls['cf-disbursement-query'] = { value: '空草稿' };await h.action('query-disbursement-batches');
  const row = h.target.innerHTML.match(/<tr data-cf-batch-id="空草稿">.*?<\/tr>/u)?.[0];assert.ok(row);
  assert.match(row, /待添加人员/u);assert.match(row, /data-cf-action="edit-template-batch"[^>]*>添加人员/u);assert.match(row, /recycle-disbursement-batch/u);
  assert.doesNotMatch(row, /preview-template|copy-disbursement-batch|待同步 0/u);
  assert.equal(h.writes.length, 0);
});
