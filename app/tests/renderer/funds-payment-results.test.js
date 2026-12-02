'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const model = require('../../src/shared/contract-fee-model');

async function harness(options = {}) {
  const database = {
    settings: {},
    personnel: [{ id: 'person-a', name: '模拟甲' }, { id: 'person-b', name: '模拟乙' }],
    contractFeeBatches: [{ id: 'shared-batch', status: 'exported', exportedAt: '2026-11-01', items: [
      { id: 'old-a', name: '模拟甲', groupName: '模拟组', finalAmountCents: 10000, paymentStatus: 'pending' },
      { id: 'old-b', name: '模拟乙', groupName: '模拟组', finalAmountCents: 20000, paymentStatus: 'pending' },
    ] }],
    disbursementBatches: [{ id: 'shared-batch', templateKey: 'position_salary', status: 'printed', categoryName: '模拟工资', period: '2026-11', batchDate: '2026-11-08', items: [
      { id: 'new-a', personId: 'person-a', name: '模拟甲', amountCents: 30000, paymentStatus: 'pending' },
      { id: 'new-b', personId: 'person-b', name: '模拟乙', amountCents: 40000, paymentStatus: 'pending' },
    ] }],
  };
  const notices = [], writes = [], listeners = {}, choices = new Map(), controls = {};
  let modal = null;
  const statusControl = (id) => choices.get(id)?.missing ? null : { value: choices.get(id)?.status || 'pending' };
  const noteControl = (id) => ({ value: choices.get(id)?.note || '' });
  function queryRows(selector) {
    if (selector === '[data-cf-payment-status]') return database.contractFeeBatches[0].items.map((item) => ({ dataset: { cfPaymentStatus: item.id }, value: statusControl(item.id)?.value }));
    if (selector === '[data-cf-payment-result]') return database.disbursementBatches[0].items.map((item) => ({
      dataset: { cfPaymentResult: item.id },
      querySelector(selector) { return selector === '[name="status"]' ? item.paymentStatus === 'paid' ? null : statusControl(item.id) : noteControl(item.id); },
    }));
    return [];
  }
  function queryControl(selector) {
    const id = selector.match(/data-cf-payment-note="([^"]+)"/u)?.[1];
    return id ? noteControl(id) : null;
  }
  const shell = { innerHTML: '', querySelector() { return { addEventListener() {} }; } };
  const target = { innerHTML: '' };
  class Element {}
  const document = {
    body: { appendChild(node) { modal = node; } },
    head: { appendChild(node) { node.onload?.(); } },
    getElementById(id) { return id === 'tab-contract-fees' ? {} : id === 'cf-modal-overlay' ? modal : id === 'cf-view' ? target : controls[id] || null; },
    querySelector(selector) { return selector === '#tab-contract-fees .cf-shell' ? shell : controls[selector] || queryControl(selector); },
    querySelectorAll: queryRows,
    addEventListener(type, handler) { listeners[type] = handler; },
    createElement() { return { innerHTML: '', addEventListener() {}, contains() { return true; }, querySelectorAll: queryRows, querySelector: queryControl, remove() { modal = null; } }; },
  };
  const root = { communityFoundation: true, ContractFeeModel: model, ContractFeeExcelParser: {}, ContractFeeLedgerUI: {},
    showToast(message) { notices.push(message); },
    communityFoundationApi: { async readDb() { return structuredClone(database); }, async writeDb(value) { writes.push(structuredClone(value)); if (options.writeError) return { ok: false, error: options.writeError }; for (const key of Object.keys(database)) delete database[key]; Object.assign(database, structuredClone(value)); return { ok: true }; } },
  };
  const source = ['funds-duplicate-review.js', 'contract-fee-views.js', 'contract-fee-workspace.js'].map((name) => fs.readFileSync(path.join(__dirname, '../../src/renderer/js', name), 'utf8')).join('\n');
  vm.runInNewContext(source, { window: root, document, Element, structuredClone, CSS: { escape: (value) => value }, FormData: class { constructor(form) { this.form = form; } entries() { return Object.entries(this.form.values); } }, console });
  if (options.confirm) root.FundsDuplicateReview = { ...root.FundsDuplicateReview, confirm: options.confirm };
  await root.ContractFeeWorkspace.init(new Element());
  await root.ContractFeeWorkspace.loadDatabase();
  const click = (action, id = 'shared-batch') => listeners.click({ target: { closest(selector) { return selector === '[data-cf-action]' ? { dataset: { cfAction: action, id } } : null; } }, preventDefault() {} });
  return { database, writes, notices, choices, controls, click, reload: () => root.ContractFeeWorkspace.loadDatabase(), get modal() { return modal; },
    async save() { const action = modal.innerHTML.match(/data-cf-action="([^"]+)">保存(?:发放)?结果/u)?.[1]; assert.ok(action, '弹窗应提供保存结果按钮'); return click(action); },
  };
}

test('旧承包费保存逐人结果，两个集合同名批次保持隔离', async () => {
  const h = await harness(), templateBefore = structuredClone(h.database.disbursementBatches[0]);
  await h.click('payment-results');
  h.choices.set('old-a', { status: 'paid', note: '线下已办' });
  h.choices.set('old-b', { status: 'failed', note: '银行退回' });
  await h.save();
  assert.equal(h.writes.length, 1);
  assert.equal(h.database.contractFeeBatches[0].status, 'partial');
  assert.deepEqual(h.database.contractFeeBatches[0].items.map((item) => item.paymentStatus), ['paid', 'failed']);
  assert.equal(h.database.contractFeeBatches[0].items[1].paymentNote, '银行退回');
  assert.deepEqual(h.database.disbursementBatches[0], templateBefore);
  assert.equal(h.modal, null);
});

test('旧承包费失败原因未填时保留输入，不写入任何结果', async () => {
  const h = await harness(); await h.click('payment-results');
  h.choices.set('old-a', { status: 'failed' });
  await h.save();
  assert.equal(h.writes.length, 0);
  assert.ok(h.notices.some((message) => message.includes('失败必须填写原因')));
  assert.ok(h.modal);
  assert.equal(h.database.contractFeeBatches[0].items[0].paymentStatus, 'pending');
});

test('模板部分发放续办仅新增已发人员历史，已发人员不会重复登记', async () => {
  const h = await harness(), legacyBefore = structuredClone(h.database.contractFeeBatches[0]);
  await h.click('complete-template');
  h.choices.set('new-a', { status: 'paid', note: '第一笔' });
  await h.save();
  assert.equal(h.database.disbursementBatches[0].status, 'partial');
  assert.equal(h.database.personnel[0].disbursementHistory.length, 1);
  assert.equal(h.database.personnel[1].disbursementHistory?.length || 0, 0);
  await h.click('complete-template');
  h.choices.set('new-b', { status: 'paid', note: '补办成功' });
  await h.save();
  assert.equal(h.database.disbursementBatches[0].status, 'completed');
  assert.equal(h.database.personnel[0].disbursementHistory.length, 1);
  assert.equal(h.database.personnel[1].disbursementHistory.length, 1);
  assert.equal(h.database.disbursementBatches[0].items[0].paymentNote, '第一笔');
  assert.deepEqual(h.database.contractFeeBatches[0], legacyBefore);
});

test('结果选择控件缺失不能默认为已发放', async () => {
  const h = await harness(); await h.click('complete-template');
  h.choices.set('new-a', { missing: true });
  await h.save();
  assert.equal(h.writes.length, 0);
  assert.ok(h.modal);
  assert.equal(h.database.disbursementBatches[0].items[0].paymentStatus, 'pending');
  assert.equal(h.database.personnel[0].disbursementHistory?.length || 0, 0);
});

test('旧承包费弹窗拒绝模板保存动作', async () => {
  const h = await harness(); await h.click('payment-results');
  h.choices.set('new-a', { status: 'paid' });
  await h.click('save-template-payment-results');
  assert.equal(h.writes.length, 0);
  assert.ok(h.notices.some((message) => message.includes('重新打开')));
  assert.equal(h.database.disbursementBatches[0].status, 'printed');
});

function addPaidHistory(h) {
  h.database.disbursementBatches.push({ id: 'previous-paid', categoryName: '模拟工资', period: '2026年11月', batchDate: '2026-11-01', status: 'completed', items: [{ id: 'previous-item', personId: 'person-a', name: '模拟甲', amountCents: 20000, paymentStatus: 'paid' }] });
}

test('发现其他批次已发记录时先核对，取消后零写入且选择备注保留', async () => {
  let calls = 0;
  const h = await harness({ confirm: async (report) => { calls++; assert.equal(report.matches.length, 1); assert.equal(h.writes.length, 0); return null; } });
  addPaidHistory(h); await h.click('complete-template');
  h.choices.set('new-a', { status: 'paid', note: '需核对' });
  await h.save();
  assert.equal(calls, 1); assert.equal(h.writes.length, 0); assert.ok(h.modal);
  assert.equal(h.choices.get('new-a').note, '需核对');
  assert.equal(h.database.disbursementBatches[0].status, 'printed');
});

test('补发说明只追加到当前批次，原历史不改动且不重复个人历史', async () => {
  const h = await harness({ confirm: async () => ({ reason: '本次补发差额' }) });
  addPaidHistory(h); const old = structuredClone(h.database.disbursementBatches[1]);
  await h.click('complete-template'); h.choices.set('new-a', { status: 'paid' }); await h.save();
  assert.equal(h.writes.length, 1);
  assert.equal(h.database.disbursementBatches[0].duplicatePaymentReviews[0].reason, '本次补发差额');
  assert.equal(h.database.disbursementBatches[0].duplicatePaymentReviews[0].matches[0].previous.batchId, 'previous-paid');
  assert.deepEqual(h.database.disbursementBatches[1], old);
  assert.equal(h.database.personnel[0].disbursementHistory.length, 1);
  await h.click('complete-template'); h.choices.set('new-b', { status: 'paid' }); await h.save();
  assert.equal(h.database.personnel[0].disbursementHistory.length, 1);
  assert.equal(h.database.disbursementBatches[0].duplicatePaymentReviews.length, 1);
});

test('确认期间新增已发记录需要重新核对，空说明不允许登记', async () => {
  let calls = 0;
  const h = await harness({ confirm: async (_report, options) => {
    calls++;
    if (calls === 1) h.database.disbursementBatches.push({ ...structuredClone(h.database.disbursementBatches[1]), id: 'new-concurrent-paid' });
    else assert.equal(options.changed, true);
    return { reason: calls === 1 ? '初次核对' : '' };
  } });
  addPaidHistory(h); await h.click('complete-template'); h.choices.set('new-a', { status: 'paid' }); await h.save();
  assert.equal(calls, 2); assert.equal(h.writes.length, 0);
  assert.ok(h.notices.some((message) => message.includes('核对说明')));
});

test('目标批次在核对期间被修改时拒绝覆盖，重复点击仅登记一次', async () => {
  const changed = await harness({ confirm: async () => { changed.database.disbursementBatches[0].updatedAt = 'external-change'; return { reason: '补发' }; } });
  addPaidHistory(changed); await changed.click('complete-template'); changed.choices.set('new-a', { status: 'paid' }); await changed.save();
  assert.equal(changed.writes.length, 0); assert.ok(changed.notices.some((message) => message.includes('其他操作修改')));
  let decide;
  const h = await harness({ confirm: () => new Promise((resolve) => { decide = resolve; }) });
  addPaidHistory(h); await h.click('complete-template'); h.choices.set('new-a', { status: 'paid' });
  const first = h.save(); await new Promise((resolve) => setImmediate(resolve));
  await h.save(); assert.equal(h.writes.length, 0);
  decide({ reason: '确认补发' }); await first;
  assert.equal(h.writes.length, 1);
});

test('旧承包费重复发放也需核对，核对说明保存在旧批次', async () => {
  const h = await harness({ confirm: async (report) => { assert.equal(report.matches[0].previous.collection, 'contractFeeBatches'); return { reason: '年度第二次分配' }; } });
  Object.assign(h.database.contractFeeBatches[0], { batchDate: '2026-11-08', contractId: 'contract-a' });
  h.database.contractFeeBatches.push({ id: 'old-fee', contractId: 'contract-a', batchDate: '2026-01-01', status: 'completed', items: [{ id: 'old-fee-item', personId: 'person-a', name: '模拟甲', groupName: '模拟组', finalAmountCents: 5000, paymentStatus: 'paid' }] });
  h.database.contractFeeBatches[0].items[0].personId = 'person-a';
  await h.reload(); await h.click('payment-results'); h.choices.set('old-a', { status: 'paid' }); await h.save();
  assert.equal(h.writes.length, 1);
  assert.equal(h.database.contractFeeBatches[0].duplicatePaymentReviews[0].reason, '年度第二次分配');
});

test('直接登记为已发放的旧表单也经过核对，取消后按钮和输入可继续使用', async () => {
  let cancel = true;
  const h = await harness({ confirm: async () => cancel ? null : { reason: '临时事项独立补发' } });
  h.database.disbursementCategories = [{ id: 'salary', name: '模拟工资', active: true }];
  addPaidHistory(h); await h.reload();
  const values = { categoryId: 'salary', period: '2026-11', batchDate: '2026-11-08', directPaid: 'on', directPaymentReason: '已线下办理' };
  const row = { dataset: {}, querySelector(selector) { return { value: ({ personId: 'person-a', name: '模拟甲', bankCard: '', amount: '50' })[selector.match(/name="([^"]+)"/u)[1]] }; } };
  const button = { disabled: false, setAttribute() { this.disabled = true; }, removeAttribute() { this.disabled = false; } };
  h.controls['cf-disbursement-form'] = { values, querySelectorAll() { return [row]; } };
  h.controls['[data-cf-action="save-disbursement"]'] = button;
  await h.click('save-disbursement'); assert.equal(h.writes.length, 0); assert.equal(button.disabled, false);
  cancel = false; await h.click('save-disbursement');
  assert.equal(h.writes.length, 1);
  const saved = h.database.disbursementBatches.find((batch) => batch.directPaymentReason === '已线下办理');
  assert.equal(saved.status, 'completed'); assert.equal(saved.duplicatePaymentReviews[0].reason, '临时事项独立补发');
});

test('权限或保存失败不会将核对结果和个人资金记录提前写入资料库', async () => {
  const h = await harness({ confirm: async () => ({ reason: '核对后补发' }), writeError: '当前账号无写入权限' });
  addPaidHistory(h); await h.click('complete-template'); h.choices.set('new-a', { status: 'paid' }); await h.save();
  assert.equal(h.database.disbursementBatches[0].status, 'printed');
  assert.equal(h.database.disbursementBatches[0].duplicatePaymentReviews, undefined);
  assert.equal(h.database.personnel[0].disbursementHistory, undefined);
  assert.ok(h.notices.some((message) => message.includes('无写入权限')));
});
