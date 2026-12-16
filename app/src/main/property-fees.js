'use strict';

const { fail, revision, checkVersion } = require('./foundation-data-model');
const { batchSource, housingIndex, locate, positiveDecimal, text, validateBatch } = require('./housing-import');

const tables = ['propertyFeeRates', 'propertyFeeBills', 'propertyFeeImportBatches', 'propertyCompanies'];
const roomOrder = new Intl.Collator('zh-CN', { numeric: true });
const root = '/community-housing/property-fees';
const routes = {
  ledger: root, company: root + '/company', rate: root + '/rate', issuePreview: root + '/issue-preview', issue: root + '/issue',
  payment: root + '/payment', historyPreview: root + '/history-preview', history: root + '/history',
};

function yearsValue(input) {
  const year = Number(input);
  if (!Number.isInteger(year) || year < 1900 || year > 9999) fail('INVALID_INPUT', '请填写有效的账单年度');
  return year;
}

function dated(value) {
  const date = text(value).replace(/[年/.]/gu, '-').replace(/月/gu, '-').replace(/日$/u, '');
  if (!date) return '';
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(date);
  if (!match) fail('INVALID_INPUT', '缴费日期格式不正确');
  const canonical = match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0');
  const check = new Date(canonical);
  if (Number.isNaN(+check) || check.toISOString().slice(0, 10) !== canonical) fail('INVALID_INPUT', '缴费日期无效');
  return canonical;
}

function centsOf(value) {
  const input = text(value).normalize('NFKC').replace(/^[¥￥]/u, '').replace(/元$/u, '').replace(/,/gu, '');
  if (!input) return null;
  if (!/^\d{1,9}(?:\.\d{1,2})?$/u.test(input)) fail('INVALID_INPUT', '金额应为非负数，最多保留两位小数');
  const [whole, fraction = ''] = input.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function annualCents(area, rate) {
  const decimal = input => {
    const [whole, fraction = ''] = input.split('.');
    return { value: BigInt(whole + fraction), divisor: 10n ** BigInt(fraction.length) };
  };
  const first = decimal(area), second = decimal(rate);
  const divisor = first.divisor * second.divisor;
  const amount = (first.value * second.value * 1200n + divisor / 2n) / divisor;
  if (amount > 99999999999n) fail('INVALID_INPUT', '应缴金额超出范围，请核对建筑面积和费率');
  return Number(amount);
}

function summarize(bill) {
  const payments = bill.payments || [];
  const importedPayments = payments.filter(payment => payment.sourceRow != null);
  const hasPaid = importedPayments.length || bill.historyPaidCents != null || !bill.imported;
  const paidCents = hasPaid ? (bill.historyPaidCents ?? 0) + payments.reduce((sum, item) => sum + item.amountCents, 0) : null;
  const balance = bill.dueCents == null || paidCents == null ? null : bill.dueCents - paidCents;
  const originalBalance = bill.dueCents == null || !hasPaid ? null : bill.dueCents - (bill.historyPaidCents ?? 0)
    - importedPayments.reduce((sum, item) => sum + item.amountCents, 0);
  const flagged = balance != null && balance < 0 || bill.historyOwedCents != null && bill.historyOwedCents !== originalBalance;
  let status = '待核对';
  if (!flagged && balance != null) status = balance <= 0 ? '已缴' : paidCents ? '部分缴纳' : '未缴';
  return { ...bill, paidCents, owedCents: balance == null ? bill.historyOwedCents ?? null : Math.max(0, balance), status,
    version: revision(bill) };
}

function yearScope(db, siteId, inputYear) {
  const year = yearsValue(inputYear);
  const index = housingIndex(db, siteId);
  const rate = (db.propertyFeeRates || []).find(item => item.siteId === siteId && item.year === year);
  // Historical bills remain visible even if the house was removed from the active register.
  const bills = (db.propertyFeeBills || []).filter(item => item.siteId === siteId && item.year === year);
  return { index, year, rate, bills };
}

function houseSnapshot(index, house) {
  const unit = index.byUnit.get(house.unitId);
  return { propertyId: house.id, buildingName: index.byBuildingId.get(unit.buildingId).name, unitName: unit.name,
    roomNo: house.roomNo, ownerName: house.ownerName || '', area: positiveDecimal(house.area) };
}

function issuePreview(db, body) {
  const scope = yearScope(db, body.siteId, body.year);
  const billed = new Set(scope.bills.map(item => item.propertyId));
  const rows = scope.index.properties.map(house => {
    const entry = houseSnapshot(scope.index, house);
    const reason = billed.has(house.id) ? '已有账单'
      : !(Number(entry.area) > 0) ? '缺少有效建筑面积' : !scope.rate ? '尚未设置费率' : '';
    return { ...entry, reason, dueCents: reason ? null : annualCents(entry.area, scope.rate.rate) };
  });
  const result = { rate: scope.rate?.rate || '', ruleName: scope.rate?.name || '住宅物业服务费', rows, count: rows.filter(row => !row.reason).length,
    totalCents: rows.reduce((sum, row) => sum + (row.dueCents ?? 0), 0) };
  return { ...result, version: revision([body.siteId, scope.year, result]) };
}

function historyPreview(db, body) {
  validateBatch(body);
  if (!['summary', 'detail'].includes(body.mode)) fail('INVALID_INPUT', '请选择年度汇总或逐笔缴费');
  const index = housingIndex(db, body.siteId);
  const existing = new Map((db.propertyFeeBills || []).filter(bill => bill.siteId === body.siteId)
    .map(bill => [bill.propertyId + ':' + bill.year, bill]));
  const groups = new Map();
  const items = [];
  const addIssue = (row, message) => items.push({ row: row.row, address: text(row.address), status: 'blocked', message });
  for (const row of body.rows) {
    const location = locate(index, row, body.buildingId, body.noUnit);
    if (!location.existing) { addIssue(row, location.error || '找不到对应房屋，请先完成房屋建档'); continue; }
    const house = houseSnapshot(index, location.existing);
    try {
      const year = yearsValue(text(row.year).replace(/年$/u, '') || body.year);
      const groupKey = house.propertyId + ':' + year;
      const item = groups.get(groupKey) || { ...house, year, row: row.row, sourceRows: [], payments: [], dueValues: [],
        address: text(row.address), current: existing.has(groupKey) ? summarize(existing.get(groupKey)) : null };
      const due = centsOf(row.due), paid = centsOf(row.paid), owed = centsOf(row.owed), date = dated(row.date);
      if (body.mode === 'detail' && !(paid > 0)) fail('INVALID_INPUT', '逐笔缴费的实缴金额应大于零');
      item.sourceRows.push(row.row);
      if (!item.dueValues.includes(due) && due != null) item.dueValues.push(due);
      if (owed != null) {
        if (item.reportedOwed != null && item.reportedOwed !== owed) item.issue = '同一房屋同年原表欠缴金额不一致';
        item.reportedOwed = owed;
      }
      if (body.mode === 'summary') {
        const summary = { historyPaidCents: paid, historyOwedCents: owed, originalStatus: text(row.status) };
        if (item.summary && revision(item.summary) !== revision(summary)) item.issue = '同一房屋同年的汇总存在差异';
        item.summary = summary;
      } else {
        const payment = { amountCents: paid, date, receipt: text(row.receipt), remarks: text(row.remarks), sourceRow: row.row };
        if (item.payments.some(entry => payment.receipt ? entry.receipt === payment.receipt
          : entry.amountCents === paid && entry.date === date && !entry.receipt)) item.issue = '发现疑似重复缴费，请核对付款凭据';
        item.payments.push(payment);
      }
      groups.set(groupKey, item);
    } catch (error) { addIssue(row, error.message); }
  }
  for (const { dueValues, summary, reportedOwed, issue, ...item } of groups.values()) {
    const next = { ...summary, dueCents: dueValues[0] ?? null, historyOwedCents: reportedOwed ?? null, payments: item.payments, imported: true };
    const current = item.current;
    const same = current?.imported && current.historyFingerprint === historyFingerprint(next);
    const protectedPayment = !same && current?.payments?.some(payment => payment.sourceRow == null);
    if (protectedPayment) {
      items.push({ ...item, incoming: summarize(next), status: 'blocked', message: '已有手工登记的实收流水，请核对凭据，原账单已保留' });
      continue;
    }
    items.push({ ...item, incoming: summarize(next), status: issue || dueValues.length > 1 ? 'blocked' : same ? 'same' : current ? 'review' : 'new',
      message: issue || (dueValues.length > 1 ? '同一房屋同年的应缴金额不一致' : '') });
  }
  items.sort((a, b) => a.row - b.row);
  return { items, version: revision([body.siteId, body.mode, items]) };
}

function historyFingerprint(bill) {
  return revision([bill.dueCents, bill.historyPaidCents, bill.historyOwedCents, bill.originalStatus,
    bill.payments?.map(({ amountCents, date, receipt, remarks }) => [amountCents, date, receipt, remarks])]);
}

function getPropertyFees(db, params) {
  const siteId = params.get('siteId'), scope = yearScope(db, siteId, params.get('year'));
  const all = (db.propertyFeeBills || []).filter(bill => bill.siteId === siteId);
  if (params.get('view') === 'payments') {
    const payments = all.flatMap(bill => (bill.payments || []).map(payment => ({
      ...payment, propertyId: bill.propertyId, billId: bill.id, year: bill.year,
      roomNo: bill.roomNo, buildingName: bill.buildingName, unitName: bill.unitName, ownerName: bill.ownerName,
    }))).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return { payments };
  }
  const items = (params.get('propertyId') ? all.filter(bill => bill.propertyId === params.get('propertyId')) : scope.bills)
    .map(summarize).sort((first, next) => next.year - first.year || roomOrder.compare(first.buildingName, next.buildingName)
      || roomOrder.compare(first.roomNo, next.roomNo));
  const imports = (db.propertyFeeImportBatches || []).filter(batch => batch.siteId === siteId).reverse();
  const lastRate = (db.propertyFeeRates || []).find(r => r.siteId === siteId && r.year === scope.year - 1);
  const ledger = { items, rate: scope.rate?.rate || '', rateName: scope.rate?.name || '住宅物业服务费', rateVersion: scope.rate ? revision(scope.rate) : null,
    previousRate: lastRate ? { rate: lastRate.rate, name: lastRate.name || '住宅物业服务费' } : null, imports };
  if (params.get('propertyId')) return ledger;
  const billed = new Set(scope.bills.map(bill => bill.propertyId));
  const houses = scope.index.properties.map(house => houseSnapshot(scope.index, house));
  const pending = houses.filter(house => !billed.has(house.propertyId));
  return { ...ledger, houses, pending, activeCount: houses.length,
    companies: (db.propertyCompanies || []).filter(company => company.siteId === siteId)
      .sort((a, b) => b.start.localeCompare(a.start)).map(company => ({ ...company, version: revision(company) })) };
}

async function mutatePropertyFees(db, path, body, context) {
  for (const table of tables) db[table] ||= [];
  const now = context.now().toISOString();
  if (path === routes.company) {
    housingIndex(db, body.siteId);
    const name = text(body.name), start = dated(body.start), end = dated(body.end);
    if (!name || !start || end && end < start) fail('INVALID_INPUT', '请核对公司名称与服务起止日期');
    const current = body.id && db.propertyCompanies.find(row => row.id === body.id && row.siteId === body.siteId);
    if (body.id && !current) fail('NOT_FOUND', '服务档案不存在');
    if (current) checkVersion(current, body.version);
    if (db.propertyCompanies.some(row => row.siteId === body.siteId && row.id !== body.id &&
      (!end || row.start <= end) && (!row.end || row.end >= start))) fail('CONFLICT', '服务期与现有档案重叠，请先核对原服务结束日期');
    const row = { id: current?.id || context.uuid(), siteId: body.siteId, name, start, end,
      contact: text(body.contact), phone: text(body.phone) };
    for (const key of ['enterpriseCode', 'region', 'street', 'community', 'contractNo', 'sellerName', 'taxNumber']) {
      if (Object.hasOwn(body, key)) row[key] = text(body[key]);
    }
    if (current) Object.assign(current, row);
    else db.propertyCompanies.push(row);
    return { id: row.id };
  }
  if (path === routes.rate) {
    const { rate, year } = yearScope(db, body.siteId, body.year);
    const value = positiveDecimal(body.rate);
    if (!value) fail('INVALID_INPUT', '请填写每平方米月费率，最多六位小数');
    if (Object.hasOwn(body, 'version') && (rate ? revision(rate) : null) !== body.version) fail('VERSION_CONFLICT', '费率已变化，请刷新后核对');
    const rule = { rate: value, name: text(body.name) || rate?.name || '住宅物业服务费', type: '物业服务费', unit: '元/㎡/月',
      start: year + '-01-01', end: year + '-12-31' };
    if (rate) Object.assign(rate, rule);
    else db.propertyFeeRates.push({ siteId: body.siteId, year, ...rule });
    return { rate: value };
  }
  if (path === routes.issue) {
    const preview = issuePreview(db, body);
    if (body.version !== preview.version) fail('VERSION_CONFLICT', '出账依据已变化，请重新预览');
    const year = yearsValue(body.year);
    for (const { reason, ...row } of preview.rows) {
      if (reason) continue;
      db.propertyFeeBills.push({ ...row, id: context.uuid(), siteId: body.siteId, year, rate: preview.rate, ruleName: preview.ruleName,
        periodStart: year + '-01-01', periodEnd: year + '-12-31', payments: [], createdAt: now });
    }
    return { count: preview.count };
  }
  if (path === routes.payment) {
    const bill = db.propertyFeeBills.find(item => item.id === body.billId);
    if (!bill) fail('NOT_FOUND', '年度账单不存在');
    const requestId = text(body.requestId);
    bill.payments ||= [];
    const existing = requestId && bill.payments.find(item => item.id === requestId);
    if (existing) {
      if (existing.amountCents !== centsOf(body.amount) || existing.date !== dated(body.date) || text(existing.receipt) !== text(body.receipt)
        || text(existing.companyId) !== text(body.companyId) || text(existing.remarks) !== text(body.remarks)) fail('CONFLICT', '该缴费请求已使用，请核对原流水');
      return { item: summarize(bill) };
    }
    checkVersion(bill, body.version);
    const amountCents = centsOf(body.amount);
    if (!(amountCents > 0) || !requestId) fail('INVALID_INPUT', '请填写有效的缴费金额');
    const companyId = text(body.companyId);
    const company = companyId && db.propertyCompanies.find(row => row.id === companyId && row.siteId === bill.siteId);
    if (companyId && !company) fail('INVALID_INPUT', '请选择本小区的收款单位');
    if (!dated(body.date)) fail('INVALID_INPUT', '请填写实际缴费日期');
    bill.payments.push({ id: requestId, sellerName: company?.sellerName || company?.name || '', taxNumber: company?.taxNumber || '',
      companyId, companyName: company?.name || '', amountCents, date: dated(body.date), receipt: text(body.receipt), remarks: text(body.remarks), createdAt: now });
    return { item: summarize(bill) };
  }
  const preview = historyPreview(db, body);
  if (body.version !== preview.version) fail('VERSION_CONFLICT', '账单或导入内容已变化，请重新预览');
  const accepted = preview.items.filter(row => row.status === 'new' || row.status === 'review' && body.decisions?.[row.row] === 'replace');
  if (!accepted.length) return { count: 0 };
  if (!(await context.createBackup?.())?.ok) fail('BACKUP_UNAVAILABLE', '备份失败，历史账单未修改');
  const batch = { id: context.uuid(), siteId: body.siteId, ...batchSource(body), importedAt: now, count: accepted.length, rows: [] };
  for (const row of accepted) {
    const { current, incoming, sourceRows, propertyId, year, area, buildingName, unitName, roomNo, ownerName } = row;
    const index = db.propertyFeeBills.findIndex(item => item.id === current?.id);
    const { dueCents, historyPaidCents, historyOwedCents, originalStatus, payments } = incoming;
    const bill = { propertyId, year, area, buildingName, unitName, roomNo, ownerName, dueCents, historyPaidCents, historyOwedCents,
      originalStatus, payments: payments.map(payment => ({ ...payment, id: context.uuid() })), imported: true,
      historyFingerprint: historyFingerprint(incoming), batchId: batch.id, siteId: body.siteId, id: current?.id || context.uuid(),
      periodStart: year + '-01-01', periodEnd: year + '-12-31', createdAt: current?.createdAt || now };
    if (index < 0) db.propertyFeeBills.push(bill);
    else db.propertyFeeBills[index] = bill;
    batch.rows.push({ billId: bill.id, sourceRows, action: current ? 'replaced' : 'created' });
  }
  db.propertyFeeImportBatches.push(batch);
  return { count: accepted.length };
}

module.exports = { getPropertyFees, historyPreview, issuePreview, mutatePropertyFees, routes };
