'use strict';

const { basename } = require('node:path');
const { checkVersion, fail, revision } = require('./foundation-data-model');
const { parseAmount, parseDate, parseFinanceGrid } = require('./finance-excel-parser');
const { localToday } = require('./finance-account-balance');
const reconciliation = require('./property-reconciliation');

const root = '/community-housing/property-finance';
const previewPath = root + '/import-preview';
const clean = value => String(value ?? '').trim();
const active = row => !row.voidedAt;
const validType = type => type === 'income' || type === 'expense';

function siteEntries(db, siteId) {
  if (!(db.communitySites || []).some(site => site.id === siteId && !site.deletedAt && !site.deleted_at)) {
    fail('NOT_FOUND', '请选择已有小区');
  }
  return (db.propertyFinanceEntries || []).filter(row => row.siteId === siteId);
}

function sum(rows) {
  let incomeCents = 0, expenseCents = 0;
  for (const row of rows) {
    if (row.recordType === 'income') incomeCents += row.amountCents;
    else expenseCents += row.amountCents;
  }
  if (![incomeCents, expenseCents].every(Number.isSafeInteger)) fail('INVALID_INPUT', '累计金额超过计算范围');
  return { incomeCents, expenseCents, netCents: incomeCents - expenseCents, count: rows.length };
}

function readPropertyFinance(db, params, context) {
  const siteId = params.get('siteId');
  const reconciled = reconciliation.movements(db, siteId);
  const linked = new Set(reconciled.map(row => row.legacyId).filter(Boolean));
  const entries = [...siteEntries(db, siteId).filter(row => !linked.has(row.id)), ...reconciled];
  const year = params.get('year') || localToday(context.now()).slice(0, 4);
  if (!/^[1-9]\d{3}$/u.test(year)) fail('INVALID_INPUT', '请输入有效的财务年度');
  const inYear = entries.filter(row => row.recordDate.startsWith(year + '-')).reverse()
    .sort((a, b) => b.recordDate.localeCompare(a.recordDate));
  const current = inYear.filter(active);
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = String(index + 1).padStart(2, '0');
    return { month, ...sum(current.filter(row => row.recordDate.slice(5, 7) === month)) };
  });
  const summary = { ...sum(current), months };
  if (params.get('view') === 'summary') return summary;
  const items = inYear.map(row => {
    const { changes, ...item } = row;
    return { ...item, version: revision(row) };
  });
  return { summary, items, imports: (db.propertyFinanceImports || []).filter(batch => batch.siteId === siteId).reverse() };
}

function fields(value) {
  const recordDate = clean(value.recordDate), recordType = value.recordType, summary = clean(value.summary);
  const amountCents = value.amountCents ?? parseAmount(value.amount);
  if (!recordDate || parseDate(recordDate) !== recordDate) fail('INVALID_INPUT', '请填写有效的交易日期');
  if (!validType(recordType)) fail('INVALID_INPUT', '请选择收入或支出');
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) fail('INVALID_INPUT', '请输入大于零的金额，最多两位小数');
  if (!summary) fail('INVALID_INPUT', '请填写收支摘要');
  return { recordDate, recordType, amountCents, summary, category: clean(value.category) || '未分类',
    counterparty: clean(value.counterparty), reference: clean(value.reference), remarks: clean(value.remarks) };
}

function signature(row) {
  return JSON.stringify([row.recordDate, row.recordType, row.amountCents, row.summary, row.counterparty, row.reference]);
}

function propertyFinancePreview(db, input) {
  const existing = siteEntries(db, input.siteId);
  const fileName = basename(clean(input.fileName)), sheetName = clean(input.sheetName);
  if (!fileName || !sheetName || !Array.isArray(input.grid) || !input.grid.length || input.grid.length > 20000 ||
    input.grid.some(row => !Array.isArray(row) || row.length > 128 || row.some(cell => typeof cell !== 'string'))) {
    fail('INVALID_INPUT', '请选择有内容的工作表，每表最多 20000 行、128 列');
  }
  const report = parseFinanceGrid(input.grid, { fileName, sheetName, categoryCatalog: { income: [], expense: [] } });
  if (!report.headerRowNumber || !report.rows.length && !report.skipped.some(row => row.totalCheck)) {
    fail('INVALID_INPUT', '未识别到有效收支明细。请核对日期、摘要、收入金额和支出金额列，或使用导入模板。');
  }
  const existingKeys = new Set(existing.flatMap(row => [signature(row), ...(row.changes || []).map(change => signature(change.previous))]));
  const seen = new Set();
  const statusColumn = report.headers.findIndex(header => /^(状态|流水状态)$/u.test(clean(header)));
  const items = report.rows.map(row => {
    const sourceRow = row.sourceRowNumber;
    if (statusColumn >= 0 && /^(已作废|作废)$/u.test(clean(row.raw[statusColumn]))) {
      return { sourceRow, status: 'ignored', message: '原表已作废，跳过' };
    }
    const issues = row.issues.filter(issue => issue !== '请选择现有财务分类');
    if (issues.length) return { sourceRow, status: 'review', message: issues.join('，'),
      recordDate: row.recordDate, recordType: row.recordType, summary: row.summary, amountCents: row.amountCents };
    const record = fields({ ...row, category: row.sourceCategory, reference: row.bankTransactionNo || row.voucherNo });
    const key = signature(record);
    const duplicate = existingKeys.has(key) || seen.has(key);
    seen.add(key);
    return { sourceRow, ...record, status: duplicate ? 'duplicate' : 'ready',
      message: duplicate ? '与台账历史或本表另一行相同，已跳过' : '' };
  });
  const ready = items.filter(row => row.status === 'ready');
  const skipped = report.skipped.filter(row => !/^(?:表头|重复表头)$/u.test(row.reason)).map(row => ({
    sourceRow: row.sourceRowNumber, status: 'ignored', message: row.reason,
  }));
  return { items: [...items, ...skipped].sort((a, b) => a.sourceRow - b.sourceRow),
    ...sum(ready), version: revision([input.siteId, fileName, sheetName, input.grid, items]), fileName, sheetName };
}

function mutatePropertyFinance(db, method, path, body, context) {
  const siteId = clean(body.siteId);
  const entries = siteEntries(db, siteId);
  const now = context.now().toISOString();
  if (method === 'POST' && path === root + '/import') {
    const batchId = clean(body.batchId);
    if (!batchId) fail('INVALID_INPUT', '导入批次缺失，请重新选择文件');
    const batches = db.propertyFinanceImports ||= [];
    const existing = batches.find(batch => batch.id === batchId && batch.siteId === siteId);
    const sourceVersion = revision([body.fileName, body.sheetName, body.grid]);
    if (existing) {
      if (existing.sourceVersion !== sourceVersion) fail('INVALID_INPUT', '导入批次与所选工作表不符');
      return { batch: existing };
    }
    const preview = propertyFinancePreview(db, body);
    if (Number(body.version) !== preview.version) fail('VERSION_CONFLICT', '预览已失效，请重新核对后导入');
    if (!preview.count) fail('INVALID_INPUT', '没有可写入的收支记录');
    const imported = preview.items.filter(item => item.status === 'ready').map(item => ({
      ...fields(item), id: context.uuid(), siteId, createdAt: now, importBatchId: batchId,
      sourceRow: item.sourceRow, sourceFile: preview.fileName, sourceSheet: preview.sheetName,
    }));
    (db.propertyFinanceEntries ||= []).push(...imported);
    const years = [...new Set(imported.map(row => row.recordDate.slice(0, 4)))].sort();
    const batch = { id: batchId, siteId, sourceVersion, fileName: preview.fileName, sheetName: preview.sheetName, years,
      ...sum(imported), skipped: preview.items.length - imported.length, createdAt: now };
    batches.push(batch);
    return { batch };
  }
  if (path !== root || !['POST', 'PATCH'].includes(method)) fail('METHOD_NOT_ALLOWED', '物业财务操作无效');
  const requestId = clean(body.requestId);
  if (!requestId) fail('INVALID_INPUT', '操作标识缺失，请重新打开表单');
  if (method === 'POST') {
    const previous = entries.find(entry => entry.requestId === requestId);
    if (previous) return { id: previous.id };
    const row = { ...fields(body), id: context.uuid(), siteId, requestId, createdAt: now };
    (db.propertyFinanceEntries ||= []).push(row);
    return { id: row.id };
  }
  const entry = entries.find(row => row.id === body.id);
  if (!entry) fail('NOT_FOUND', '本小区没有该流水');
  if (reconciliation.protectedLegacy(db, siteId, entry.id)) fail('CONFLICT', '请先在收支对账撤销关联，再编辑原流水');
  if (entry.changes?.some(change => change.requestId === requestId)) return { id: entry.id };
  checkVersion(entry, body.version);
  if (!active(entry)) fail('CONFLICT', '流水已经作废');
  const previous = fields(entry);
  if (body.void === true) {
    const reason = clean(body.reason);
    if (!reason) fail('INVALID_INPUT', '请填写作废原因');
    Object.assign(entry, { voidedAt: now, voidReason: reason });
  } else Object.assign(entry, fields(body));
  (entry.changes ||= []).push({ at: now, requestId, previous });
  entry.updatedAt = now;
  return { id: entry.id };
}

module.exports = { root, previewPath, readPropertyFinance, propertyFinancePreview, mutatePropertyFinance };
