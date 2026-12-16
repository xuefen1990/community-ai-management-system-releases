'use strict';

const { basename } = require('node:path');
const { evidence } = require('./property-operations');
const { fail, revision, checkVersion } = require('./foundation-data-model');
const { parseAmount, parseDate } = require('./finance-excel-parser');
const { housingIndex, locate, text } = require('./housing-import');

const root = '/community-housing/property-finance/reconciliation';
const previewPath = root + '/import-preview';
const collection = 'propertyReconciliation';
const storageKeys = [collection, 'communitySites', 'communityBuildings', 'communityUnits', 'communityProperties', 'propertyFinanceEntries'];
const ledgerNames = { service: '物业服务费', public: '公共收益', agency: '代收代交费' };
const primaryFees = {
  service: '物业服务费应缴金额（元）', agency: '代收代缴费应缴金额（元）',
  parking: '车位费总金额（元）', defense: '人防车位费应缴金额（元）',
};
const subFees = ['物业服务费（元）', '产权车位管理费（元）', '电梯运行电费（元）', '电梯维护费（元）',
  '电梯年检费（元）', '公共水电费（元）', '地上车位停放费（元）', '地下人防车位租赁费（元）', '人防车位费（元）'];
const feeStatuses = { service: '物业服务费是否缴纳', agency: '代收代缴费是否缴纳', parking: '车位费是否缴纳', defense: '人防车位费是否缴纳' };
const locationHeaders = ['小区名称', '楼栋号', '单元号', '门牌号'];
const signatures = {
  bill: [...locationHeaders, '应缴总金额', '缴费开始', '缴费结束', ...Object.values(primaryFees)],
  order: [...locationHeaders, '下单编号', '缴费状态', '缴费时间', '交易金额'],
  bank: ['小区名称', '交易类型', '平台交易流水', '交易日期', '收支类型', '交易金额（元）'],
};
const bankLedger = { 物业费: 'service', 物业服务费: 'service', 代收代缴: 'agency', 代收代交: 'agency', 公共收益: 'public' };
const titleKey = value => text(value).normalize('NFKC').replace(/\s+/gu, '');
const ledgerKey = key => Object.hasOwn(ledgerNames, key);
const locationKey = row => JSON.stringify([row.building, row.unit, row.roomNo].map(titleKey));
const scopeOf = (db, siteId) => (db[collection] || []).find(row => row.siteId === siteId)
  || { siteId, entries: [], batches: [], allocations: [], opening: [], notices: [], documents: [] };

function checkSite(db, siteId) {
  const site = (db.communitySites || []).find(row => row.id === siteId && !row.deletedAt && !row.deleted_at);
  if (!site) fail('NOT_FOUND', '请选择已有小区');
  return site;
}

function cents(value, { zero = false, signed = false } = {}) {
  const amount = parseAmount(value);
  if (!Number.isSafeInteger(amount) || (!signed && (amount < 0 || (!zero && !amount)))) {
    fail('INVALID_INPUT', '请核对金额，最多保留两位小数');
  }
  return amount;
}

function date(value, optional = false) {
  if (optional && !text(value)) return '';
  const formatted = titleKey(value);
  const compact = /^(\d{4})(\d{2})(\d{2})(?:\d{6})?$/u.exec(formatted);
  const result = parseDate(compact ? compact.slice(1).join('-') : value);
  if (!result) fail('INVALID_INPUT', '请核对日期');
  return result;
}

function alternativeUnitName(value) {
  const key = titleKey(value).replace(/单元$/u, '');
  const digit = '零一二三四五六七八九';
  const numeric = /^[1-9]\d?$/u.test(key) ? Number(key) : null;
  if (numeric !== null) {
    if (numeric < 10) return digit[numeric];
    return (numeric >= 20 ? digit[Math.floor(numeric / 10)] : '') + '十' + (numeric % 10 ? digit[numeric % 10] : '');
  }
  if (/^[一二三四五六七八九]$/u.test(key)) return String(digit.indexOf(key));
  const match = /^([二三四五六七八九])?十([一二三四五六七八九])?$/u.exec(key);
  if (match) return String((match[1] ? digit.indexOf(match[1]) : 1) * 10 + (match[2] ? digit.indexOf(match[2]) : 0));
  return value;
}

function houseMatch(index, row) {
  if (!row.building || !row.unit || !row.roomNo) return null;
  const units = [...new Set([row.unit, alternativeUnitName(row.unit)])];
  const homes = new Set(units.map(unit => locate(index, { ...row, site: '', unit }).existing?.id).filter(Boolean));
  return homes.size === 1 ? [...homes][0] : null;
}

function sharedAddress(read) {
  return { building: read('楼栋号'), unit: read('单元号'), floor: read('楼层'), roomNo: read('门牌号'), ownerName: read('业主姓名') };
}

function sourceNumber(value) {
  if (!value || /^\d+(?:\.\d+)?e[+-]?\d+$/iu.test(value)) fail('INVALID_INPUT', '请提供完整文本格式的原始编号');
  return value;
}

function parseBill(read) {
  const dueCents = cents(read('应缴总金额'), { zero: true });
  const fees = Object.fromEntries(Object.entries(primaryFees).map(([key, header]) => [key, cents(read(header), { zero: true })]));
  if (Object.values(fees).reduce((sum, value) => sum + value, 0) !== dueCents) fail('INVALID_INPUT', '四项应缴金额与应缴总金额不一致');
  const start = date(read('缴费开始')), end = date(read('缴费结束'));
  if (end < start) fail('INVALID_INPUT', '账期结束早于开始');
  return {
    ...sharedAddress(read), start, end, recordDate: start, dueCents, fees,
    area: read('面积'), sourceStatus: read('是否缴纳物业费'), paidAt: read('付款时间'), createdTime: read('创建时间'),
    remarks: read('备注'), feeStatus: Object.fromEntries(Object.entries(feeStatuses).map(([key, title]) => [key, read(title)])),
    items: Object.fromEntries(subFees.filter(title => read(title)).map(title => [title, cents(read(title), { zero: true })])),
    billNo: read('账单编号'),
  };
}

function parseOrder(read) {
  const sourceStatus = read('缴费状态');
  const paidAt = read('缴费时间');
  const orderedAt = read('下单时间');
  return {
    ...sharedAddress(read), orderNo: sourceNumber(read('下单编号')), orderedAt, paidAt, sourceStatus,
    recordDate: date(paidAt || orderedAt, true), paid: /^(已缴(?:费)?|已支付|缴费成功|支付成功|交易成功)$/u.test(sourceStatus) && !!paidAt,
    feeType: read('缴费类型'), amountCents: cents(read('交易金额')),
  };
}

function parseBank(read) {
  const recordType = { 收入: 'income', 支出: 'expense' }[read('收支类型')];
  if (!recordType || !['income', 'expense'].includes(recordType)) fail('INVALID_INPUT', '收支类型须为收入或支出');
  const transactionType = read('交易类型');
  return {
    statementNo: sourceNumber(read('平台交易流水')), bankNo: read('银行流水号') ? sourceNumber(read('银行流水号')) : '',
    recordDate: date(read('交易日期')), transactionTime: read('交易时间'), recordType,
    amountCents: cents(read('交易金额（元）')), transactionType, voucher: read('凭证号码'),
    ownAmount: read('自身金额（元）'), counterpartyAccount: read('对方账号'),
    counterparty: read('对方账户户名'), purpose: read('用途'),
    suggestedLedger: Object.hasOwn(bankLedger, transactionType) ? bankLedger[transactionType] : '',
  };
}

function importKey(kind, row) {
  if (kind === 'bank') return JSON.stringify([kind, titleKey(row.account), row.statementNo]);
  if (kind === 'order') return JSON.stringify([kind, row.orderNo]);
  if (row.billNo) return JSON.stringify([kind, row.billNo]);
  return JSON.stringify([kind, row.building, row.unit, row.roomNo, row.start, row.end].map(titleKey));
}

function preview(db, input) {
  const { siteId, kind, grid } = input;
  const site = checkSite(db, siteId);
  const fileName = basename(text(input.fileName)), sheetName = text(input.sheetName);
  if (!Object.hasOwn(signatures, kind) || !fileName || !sheetName || !Array.isArray(grid) || !grid.length || grid.length > 20000 ||
      grid.some(row => !Array.isArray(row) || row.length > 128 || row.some(cell => typeof cell !== 'string'))) {
    fail('INVALID_INPUT', '请选择有效的工作表，每表最多 20000 行、128 列');
  }
  const account = text(input.account);
  if (kind === 'bank' && (!account || account.length > 80)) fail('INVALID_INPUT', '请填写本方账户标识，例如“物业监管账户尾号”');
  const headerAt = grid.slice(0, 40).findIndex(row => signatures[kind].every(header => row.map(titleKey).includes(titleKey(header))));
  if (headerAt < 0) fail('INVALID_INPUT', '表头与所选来源不符，请核对导出文件类型');
  const columns = new Map(grid[headerAt].map((header, at) => [titleKey(header), at]));
  if (columns.size !== grid[headerAt].length && signatures[kind].some(header => grid[headerAt].filter(cell => titleKey(cell) === titleKey(header)).length !== 1)) {
    fail('INVALID_INPUT', '必填列名有重复，请核对工作表');
  }
  const index = kind === 'bank' ? null : housingIndex(db, siteId);
  const scope = scopeOf(db, siteId);
  const known = new Map(scope.entries.map(row => [row.key, row.fingerprint]));
  const sourceSite = text(input.sourceSite) || site.name;
  const items = grid.slice(headerAt + 1).flatMap((cells, at) => {
    if (!cells.some(cell => text(cell))) return [];
    const sourceRow = headerAt + at + 2;
    const read = title => text(cells[columns.get(titleKey(title))]);
    try {
      if (titleKey(read('小区名称')) !== titleKey(sourceSite)) fail('INVALID_INPUT', '原表小区与已确认的平台小区名称不一致');
      const parsed = { bank: parseBank, bill: parseBill, order: parseOrder }[kind](read);
      if (kind !== 'bank' && (!parsed.building || !parsed.roomNo)) fail('INVALID_INPUT', '缺少楼栋或门牌');
      const record = { ...parsed, kind, sourceSite: read('小区名称'), ...(kind === 'bank' ? { account } : {}) };
      const key = importKey(kind, record);
      const fingerprint = revision({ ...record, ...(kind === 'bank' ? { account: titleKey(record.account) } : {}) });
      const existing = known.get(key);
      const propertyId = index ? houseMatch(index, record) : null;
      let status = 'ready';
      let message = index && !propertyId ? '原表可留存，房屋对应需核对' : '';
      if (existing === fingerprint) { status = 'duplicate'; message = '已登记相同记录'; }
      else if (existing !== undefined) { status = 'conflict'; message = '同一编号或房屋账期有差异，保留原记录'; }
      else known.set(key, fingerprint);
      return [{ ...record, key, fingerprint, propertyId, sourceRow, status, message }];
    } catch (error) {
      if (error.code !== 'INVALID_INPUT') throw error;
      return [{ sourceRow, status: 'invalid', message: error.message }];
    }
  });
  const conflicting = new Set(items.filter(row => row.status === 'conflict').map(row => row.key));
  for (const row of items) if (row.status === 'ready' && conflicting.has(row.key)) {
    row.status = 'conflict';
    row.message = '同一文件中该编号或房屋账期出现不同内容';
  }
  return {
    fileName, sheetName, items, count: items.filter(row => row.status === 'ready').length,
    version: revision([siteId, kind, account, sourceSite, fileName, sheetName, items]),
  };
}

function registerImport(db, scope, body, context) {
  const requestId = text(body.requestId);
  if (!requestId) fail('INVALID_INPUT', '请重新打开导入预览');
  const payload = revision([body.kind, body.fileName, body.sheetName, body.sourceSite, body.account, body.grid]);
  const existing = scope.batches.find(item => item.id === requestId);
  if (existing) {
    if (existing.payload !== payload) fail('VERSION_CONFLICT', '导入文件已变化');
    return { batch: existing };
  }
  const result = preview(db, body);
  if (result.version !== body.version) fail('VERSION_CONFLICT', '预览已变化，请重新核对');
  if (!result.count) fail('INVALID_INPUT', '没有可写入的明细');
  const batch = {
    id: requestId, fileName: result.fileName, sheetName: result.sheetName, kind: body.kind, payload,
    count: result.count, createdAt: context.now().toISOString(),
    issues: result.items.filter(row => row.status !== 'ready' || row.message).map(({ sourceRow, status, message }) => ({ sourceRow, status, message })),
  };
  for (const { status, message, ...row } of result.items.filter(item => item.status === 'ready')) {
    scope.entries.push({ ...row, id: context.uuid(), batchId: batch.id });
  }
  scope.batches.push(batch);
  return { batch };
}

function movements(db, siteId) {
  const scope = scopeOf(db, siteId);
  const bank = new Map(scope.entries.filter(row => row.kind === 'bank').map(row => [row.id, row]));
  const cash = new Map((db.propertyFinanceEntries || []).filter(row => row.siteId === siteId).map(row => ['cash:' + row.id, row]));
  return scope.allocations.flatMap(match => {
    const source = bank.get(match.bankId) || cash.get(match.bankId);
    if (!source) return [];
    return match.parts.flatMap((part, index) => {
      const entry = {
      id: match.bankId + ':' + index, siteId, bankId: source.id, recordDate: source.recordDate, reconciled: true,
      recordType: source.recordType, ledger: part.ledger, amountCents: part.amountCents,
      category: part.category, summary: source.purpose || source.transactionType,
      counterparty: source.counterparty, reference: source.statementNo || source.reference, sourceRow: source.sourceRow,
      batchId: source.batchId, legacyId: match.legacyId, evidenceId: part.evidenceId, billId: part.billId,
      };
      if (!part.feeCents) return [entry];
      return [entry, { ...entry, id: entry.id + ':fee', recordType: 'expense', amountCents: part.feeCents,
        category: '支付手续费', billId: '', evidenceId: '' }];
    });
  });
}

function protectedLegacy(db, siteId, id) {
  return !!id && scopeOf(db, siteId).allocations.some(match => match.legacyId === id);
}

function allocation(db, scope, body, context) {
  const legacy = (db.propertyFinanceEntries || []).filter(row => row.siteId === scope.siteId && !row.voidedAt);
  const cash = legacy.find(row => 'cash:' + row.id === body.bankId);
  const movement = scope.entries.find(row => row.id === body.bankId && row.kind === 'bank') || cash;
  if (!movement) fail('NOT_FOUND', '本小区没有该账户流水');
  const movementId = cash ? 'cash:' + cash.id : movement.id;
  const existing = scope.allocations.find(row => row.bankId === movementId);
  if (existing?.transferId) fail('INVALID_INPUT', '账户划转请从两笔流水同时撤销');
  if (existing && body.requestId && existing.requestId === body.requestId) return { id: movementId };
  if (body.undo && body.requestId && scope.audit?.some(row => row.type === 'undo' && row.requestId === body.requestId && row.previous.bankId === movementId)) return { id: movementId };
  if ((existing ? revision(existing) : null) !== (body.version ?? null)) fail('VERSION_CONFLICT', '对账记录已变化，请刷新');
  const priorBills = new Set((existing?.parts || []).map(part => part.billId).filter(Boolean));
  const billTotals = new Map();
  if (priorBills.size || (Array.isArray(body.parts) && body.parts.some(p => p?.billId))) {
    for (const row of movements(db, scope.siteId)) {
      if (!row.billId || row.bankId === movement.id) continue;
      billTotals.set(row.billId, (billTotals.get(row.billId) || 0) + (row.recordType === 'income' ? row.amountCents : -row.amountCents));
    }
  }
  function checkPriorBills() {
    for (const bill of scope.entries) {
      if (bill.kind !== 'bill' || !priorBills.has(bill.id)) continue;
      const total = billTotals.get(bill.id) || 0;
      if (total < 0 || total > bill.dueCents) fail('CONFLICT', '请先核对此账单关联的其他收款和退款，再修改当前流水');
    }
  }
  if (body.undo === true) {
    if (!existing || !text(body.reason)) fail('INVALID_INPUT', '请填写撤销原因');
    checkPriorBills();
    scope.allocations = scope.allocations.filter(row => row !== existing);
    (scope.audit ||= []).push({ type: 'undo', previous: existing, reason: text(body.reason), requestId: body.requestId, at: context.now().toISOString(), actor: context.actor });
    return { id: movementId };
  }
  if (!text(body.requestId) || !text(body.reason) || !Array.isArray(body.parts) || !body.parts.length || body.parts.length > 100) {
    fail('INVALID_INPUT', '请填写对账依据和分账明细');
  }
  const other = scope.allocations.filter(row => row !== existing);
  const used = new Map();
  for (const part of other.flatMap(row => row.parts)) if (part.evidenceId) used.set(part.evidenceId, (used.get(part.evidenceId) || 0) + part.amountCents);
  const evidence = new Map([...scope.entries, ...scope.documents].map(row => [row.id, row]));
  const parts = body.parts.map(value => {
    if (!value || !ledgerKey(value.ledger)) fail('INVALID_INPUT', '请选择三类账本之一');
    const amountCents = cents(value.amount);
    const evidenceId = text(value.evidenceId);
    const billId = text(value.billId);
    const bill = billId && evidence.get(billId);
    if (billId && bill?.kind !== 'bill') fail('INVALID_INPUT', '本小区没有所选缴费单');
    const row = evidence.get(evidenceId);
    if (bill) {
      if (movement.recordType === 'expense' && row?.type !== 'refund') fail('INVALID_INPUT', '账单支出须关联对应退款申请');
      const signed = movement.recordType === 'income' ? amountCents : -amountCents;
      const total = (billTotals.get(billId) || 0) + signed;
      if (total > bill.dueCents || total < 0) fail('INVALID_INPUT', '该账单累计核对金额超过应缴金额或可退金额');
      billTotals.set(billId, total);
    }
    if (evidenceId) {
      const valid = row && (row.kind === 'order' && row.paid && movement.recordType === 'income'
        || row.kind === 'document' && canAllocateDocument(row) && row.recordType === movement.recordType && row.ledger === value.ledger);
      if (!valid) fail('INVALID_INPUT', '关联凭据与本小区、收支方向或账本不一致');
      if (bill && row.kind === 'document' && row.type !== 'refund') fail('INVALID_INPUT','房屋缴费单只可关联缴费及对应退款');
      const original = row.type === 'refund' ? evidence.get(row.orderId) : row;
      if (bill && original?.kind === 'order' && locationKey(bill) !== locationKey(original)) fail('INVALID_INPUT', '缴费订单和账单的房屋位置不同');
      const total = (used.get(evidenceId) || 0) + amountCents;
      if (total > row.amountCents) fail('INVALID_INPUT', '累计核对金额超过关联凭据金额');
      used.set(evidenceId, total);
    }
    const feeCents = text(value.fee) ? cents(value.fee, { zero: true }) : 0;
    if (feeCents && (cash || movement.recordType !== 'income' || feeCents >= amountCents)) fail('INVALID_INPUT', '手续费须小于本项银行收入');
    return { ledger: value.ledger, amountCents, ...(feeCents ? { feeCents } : {}), evidenceId, billId,
      category: text(value.category) || row?.feeType || ledgerNames[value.ledger] };
  });
  if (parts.reduce((sum, row) => sum + row.amountCents - (row.feeCents || 0), 0) !== movement.amountCents) fail('INVALID_INPUT', '分账金额合计减手续费须等于账户流水金额');
  checkPriorBills();
  const legacyId = cash?.id || text(body.legacyId);
  if (legacyId) {
    const row = legacy.find(item => item.id === legacyId);
    if (!row || row.recordDate !== movement.recordDate || row.recordType !== movement.recordType || row.amountCents !== movement.amountCents ||
        other.some(match => match.legacyId === legacyId)) fail('INVALID_INPUT', '原物业流水的日期、方向、金额不符，或已核对');
  }
  const record = { bankId: movementId, parts, legacyId, reason: text(body.reason), requestId: body.requestId, at: context.now().toISOString(), actor: context.actor };
  if (existing) (scope.audit ||= []).push({ type: 'edit', previous: existing, at: record.at });
  scope.allocations = [...other, record];
  return { id: movementId };
}

function transfer(db, scope, body, context) {
  const reason = text(body.reason), requestId = text(body.requestId);
  if (!reason || !requestId) fail('INVALID_INPUT', '请填写划转核对依据');
  const existing = scope.allocations.find(row => row.bankId === body.bankId);
  if (existing?.requestId === requestId) return { id: body.bankId };
  if (body.undo === true) {
    if (existing?.transferId !== body.transferId || !existing?.transferId || revision(existing) !== body.version) {
      fail('VERSION_CONFLICT', '账户划转已变化，请刷新');
    }
    const previous = scope.allocations.filter(row => row.transferId === body.transferId);
    scope.allocations = scope.allocations.filter(row => row.transferId !== body.transferId);
    (scope.audit ||= []).push({ type: 'transfer-undo', previous, requestId, reason, actor: context.actor, at: context.now().toISOString() });
    return { id: body.bankId };
  }
  const source = scope.entries.find(row => row.id === body.bankId && row.kind === 'bank');
  const target = scope.entries.find(row => row.id === body.targetId && row.kind === 'bank');
  if (!source || !target || source.amountCents !== target.amountCents || source.recordType === target.recordType ||
      titleKey(source.account) === titleKey(target.account) || scope.allocations.some(row => [source.id, target.id].includes(row.bankId))) {
    fail('INVALID_INPUT', '请选择不同账户中金额相同、方向相反且未核对的两笔流水');
  }
  const transferId = context.uuid();
  for (const [bank, counterpart] of [[source, target], [target, source]]) scope.allocations.push({
    bankId: bank.id, otherBankId: counterpart.id, transferId, parts: [], reason, requestId, actor: context.actor, at: context.now().toISOString(),
  });
  return { id: body.bankId };
}

const canAllocateDocument = row => !row.approval || row.approval === '已批准';
function reviewDocument(db, scope, body, context) {
  const row = scope.documents.find(doc => doc.id === body.id);
  if (!row) fail('NOT_FOUND', '本小区没有该申请');
  checkVersion(row, body.version);
  const note = text(body.note);
  if (row.approval !== '待审核' || !['已批准','已驳回'].includes(body.status) || !note) fail('INVALID_INPUT', '请核对申请状态并填写审核依据');
  row.approval = body.status;
  row.review = { note, at: context.now().toISOString(), actor: context.actor };
  return { id: row.id };
}
function sourceEvidence(db, scope, body, context) {
  if (!text(body.requestId)) fail('INVALID_INPUT', '请重新打开登记表单');
  const existing = scope.documents.find(row => row.requestId === body.requestId);
  if (existing) return { id: existing.id };
  const types = { refund: 'expense', application: 'expense', revenue: 'income' };
  if (!Object.hasOwn(types, body.type) || !ledgerKey(body.ledger) || !text(body.title)) fail('INVALID_INPUT', '请填写凭据类型、名称和账本');
  if (body.type === 'revenue' && body.ledger !== 'public') fail('INVALID_INPUT', '公共收益凭据请选择公共收益账本');
  if (body.type === 'revenue' && !text(body.feeType)) fail('INVALID_INPUT','请选择公共收益类别');
  const amountCents = cents(body.amount), orderId = body.type === 'refund' ? text(body.orderId) : '';
  if (body.type === 'refund' && orderId) {
    const order = scope.entries.find(row => row.kind === 'order' && row.id === orderId && row.paid);
    const applied = scope.documents.filter(row => row.type === 'refund' && row.approval !== '已驳回' && row.orderId === orderId)
      .reduce((total, row) => total + row.amountCents, 0);
    if (!order || applied + amountCents > order.amountCents) fail('INVALID_INPUT', '退款金额超过原缴费金额，或找不到原订单');
  }
  if (body.type === 'refund' && !orderId) fail('INVALID_INPUT', '请选择退款对应的原订单');
  const document = {
    id: context.uuid(), kind: 'document', requestId: body.requestId, type: body.type, recordType: types[body.type],
    ledger: body.ledger, title: text(body.title), recordDate: date(body.recordDate), amountCents, orderId,
    approval: body.type === 'revenue' ? '' : '待审核', company: text(body.company), feeType: text(body.feeType),
    transferDate: date(body.transferDate, true), photos: evidence(body.photos), reference: text(body.reference), note: text(body.note), createdAt: context.now().toISOString(), actor: context.actor,
  };
  scope.documents.push(document);
  return { id: document.id };
}

function previousMonth(month) {
  const [year, value] = month.split('-').map(Number);
  return value === 1 ? String(year - 1) + '-12' : month.slice(0, 5) + String(value - 1).padStart(2, '0');
}

function publication(scope, id) {
  if (!scope.notices.some(r => r.id === id) && !(scope.periodNotices || []).some(r => r.id === id)) fail('NOT_FOUND','该公示版本不存在');
  const events = (scope.deliveries || []).filter(r => r.noticeId === id);
  const state = events.filter(r => r.status !== '已导出').at(-1)?.status || (events.length ? '已导出' : '待导出');
  return { events, state, version:revision(events) };
}

function recordDelivery(db, scope, body, context) {
  const status = text(body.status), noticeId = text(body.noticeId), reference = text(body.reference), requestId = text(body.requestId);
  const current = publication(scope, noticeId);
  if (!requestId) fail('INVALID_INPUT','请重新打开公示版本');
  const previous = current.events.find(r => r.requestId === requestId);
  if (previous) {
    if (previous.status !== status || previous.reference !== reference) fail('CONFLICT','提交内容已变更，请刷新');
    return { id:previous.id };
  }
  if (status !== '已导出') {
    if (current.version !== body.version) fail('VERSION_CONFLICT','报送记录已变更，请刷新');
    const allowed = {已导出:['已提交'],已提交:['已接收','被退回'],被退回:['已提交']};
    if (!allowed[current.state]?.includes(status) || !reference) fail('INVALID_INPUT','请核对办理顺序并填写提交依据或平台回执');
  }
  const item = {id:context.uuid(),noticeId,status,reference,requestId,at:context.now().toISOString(),actor:context.actor};
  (scope.deliveries ||= []).push(item);
  return {id:item.id};
}

function saveLedgerRule(db, scope, body, context) {
  const feeType = text(body.feeType), start = date(body.start), ledger = body.ledger, reason = text(body.reason);
  if (!feeType || !reason || !ledgerKey(ledger)) fail('INVALID_INPUT','请填写原表交易类型、归属账本和依据');
  const rules = scope.ledgerRules ||= [];
  const current = rules.find(r => titleKey(r.feeType) === titleKey(feeType) && r.start === start);
  if ((current ? revision(current) : null) !== (body.version ?? null)) fail('VERSION_CONFLICT','该生效日的规则已变化，请重新核对');
  const row = {feeType, start, ledger, reason, at:context.now().toISOString(), actor:context.actor};
  if (current) {
    (scope.audit ||= []).push({type:'ledger-rule', previous:{...current}, at:row.at, actor:row.actor});
    Object.assign(current, row);
  } else rules.push(row);
  return {feeType, start};
}

function accountBalances(scope, month) {
  const accounts = new Map();
  function account(label) {
    const key = titleKey(label);
    if (!accounts.has(key)) accounts.set(key, { account: label, count: 0, incomeCents: 0, expenseCents: 0 });
    return accounts.get(key);
  }
  for (const row of scope.entries) {
    if (row.kind !== 'bank' || row.recordDate.slice(0, 7) !== month) continue;
    const totals = account(row.account);
    totals.count++;
    totals[row.recordType === 'income' ? 'incomeCents' : 'expenseCents'] += row.amountCents;
  }
  for (const item of scope.statements || []) {
    if (item.month !== month) continue;
    Object.assign(account(item.account), { openingCents: item.openingCents, closingCents: item.closingCents,
      reference: item.reference, actor: item.actor, at: item.at });
  }
  return Array.from(accounts.values(), row => {
    const expected = row.openingCents == null ? null : row.openingCents + row.incomeCents - row.expenseCents;
    const difference = expected == null ? null : row.closingCents - expected;
    if (difference !== null && ![expected,difference].every(Number.isSafeInteger)) fail('INVALID_INPUT','账户合计超出金额范围');
    return { ...row, expected, difference, version: revision(row) };
  });
}

function saveStatement(db, scope, body, context) {
  const month = validMonth(body.month), name = text(body.account), key = titleKey(name);
  if (!key || !text(body.reference)) fail('INVALID_INPUT', '请填写账户标识和银行对账单依据');
  const current = accountBalances(scope, month).find(r => titleKey(r.account) === key);
  if ((current?.version ?? null) !== (body.version ?? null)) fail('VERSION_CONFLICT', '账户余额或原始流水已变化，请重新核对');
  const row = { month, account: current?.account || name, openingCents: cents(body.opening, { signed:true }),
    closingCents: cents(body.closing, { signed:true }), reference:text(body.reference), actor:context.actor, at:context.now().toISOString() };
  const stored = scope.statements ||= [];
  const index = stored.findIndex(r => r.month === month && titleKey(r.account) === key);
  if (index < 0) stored.push(row);
  else {
    (scope.audit ||= []).push({ type:'bank-statement', previous:stored[index], at:row.at, actor:row.actor });
    stored[index] = row;
  }
  return { month, account: row.account };
}

function noticeDraft(db, scope, month, ledger) {
  const inMonth = row => row.recordDate?.slice(0, 7) === month;
  const reconciled = movements(db, scope.siteId);
  const rows = reconciled.filter(row => row.ledger === ledger && inMonth(row));
  const opening = scope.opening.find(row => row.month === month && row.ledger === ledger);
  const inherited = scope.notices.filter(row => row.month === previousMonth(month) && row.ledger === ledger).at(-1);
  const openingCents = opening?.amountCents ?? inherited?.closingCents ?? null;
  const bankIds = new Set(scope.allocations.map(row => row.bankId));
  const legacyIds = new Set(scope.allocations.map(row => row.legacyId).filter(Boolean));
  const pendingCount = scope.entries.filter(row => row.kind === 'bank' && inMonth(row) && !bankIds.has(row.id)).length
    + (db.propertyFinanceEntries || []).filter(row => row.siteId === scope.siteId && inMonth(row) && !row.voidedAt && !legacyIds.has(row.id)).length;
  const groups = new Map();
  let incomeCents = 0, expenseCents = 0;
  for (const row of rows) {
    const group = groups.get(row.category) || { category: row.category, incomeCents: 0, expenseCents: 0 };
    if (row.recordType === 'income') { incomeCents += row.amountCents; group.incomeCents += row.amountCents; }
    else { expenseCents += row.amountCents; group.expenseCents += row.amountCents; }
    groups.set(row.category, group);
  }
  const netCents = incomeCents - expenseCents;
  const closingCents = openingCents === null ? null : openingCents + netCents;
  if (![incomeCents, expenseCents, netCents, closingCents ?? 0].every(Number.isSafeInteger)) fail('INVALID_INPUT', '公示合计超出金额范围');
  const snapshot = {
    month, ledger, pendingCount, openingCents, incomeCents, expenseCents, netCents, closingCents, groups: [...groups.values()],
    openingEvidence: opening?.reason || (inherited ? '上月公示第 ' + inherited.sequence + ' 版' : ''),
    rows: rows.map(({ id, recordDate, recordType, category, amountCents, reference, bankId, evidenceId, billId, sourceRow }) => ({
      id, recordDate, recordType, category, amountCents, reference, bankId, evidenceId, billId, sourceRow,
    })),
  };
  const accounts = accountBalances(scope, month);
  const balances = accounts.filter(r => r.difference != null);
  if (balances.length) snapshot.statements = balances.map(({account, reference, difference, version}) => ({account, reference, difference, version}));
  return { ...snapshot, version: revision(snapshot), accountsWithoutStatement: accounts.filter(r => r.difference == null).length };
}

function validMonth(input) {
  const month = text(input);
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u.test(month)) fail('INVALID_INPUT', '请选择有效的公示月份');
  return month;
}

function periodNotice(db, scope, options) {
  const start = date(options.start), end = date(options.end), ledger = options.ledger;
  if (end < start || !ledgerKey(ledger)) fail('INVALID_INPUT', '请核对起止日期和账本');
  const monthNumber = value => Number(value.slice(0,4)) * 12 + Number(value.slice(5,7)) - 1;
  const first = monthNumber(start), last = monthNumber(end);
  const releases = new Map(scope.notices.filter(row => row.ledger === ledger).map(row => [row.month,row]));
  const rows = [], sources = [], groups = new Map();
  let openingCents, previousClose, incomeCents = 0, expenseCents = 0;
  for (let m = first; m <= last; m++) {
    const month = Math.floor(m / 12) + '-' + String(m % 12 + 1).padStart(2,'0');
    const source = releases.get(month);
    if (!source) fail('INVALID_INPUT', month + ' 的该账本尚未定稿');
    if (noticeDraft(db, scope, month, ledger).version !== source.version) fail('CONFLICT', month + ' 的月报已经变化，请先复核');
    if (m === first) openingCents = source.openingCents;
    else if (source.openingCents !== previousClose) fail('CONFLICT', month + ' 的期初与上月期末不一致，请核对');
    previousClose = source.closingCents;
    sources.push({month,id:source.id,sequence:source.sequence});
    for (const row of source.rows) {
      const income = row.recordType === 'income';
      if (row.recordDate < start) { openingCents += income ? row.amountCents : -row.amountCents; continue; }
      if (row.recordDate > end) continue;
      rows.push(row);
      if (income) incomeCents += row.amountCents;
      else expenseCents += row.amountCents;
      const group = groups.get(row.category) || {category:row.category,incomeCents:0,expenseCents:0};
      group[income ? 'incomeCents' : 'expenseCents'] += row.amountCents;
      groups.set(row.category,group);
    }
  }
  const netCents = incomeCents - expenseCents, closingCents = openingCents + netCents;
  if (![openingCents,incomeCents,expenseCents,netCents,closingCents].every(Number.isSafeInteger)) fail('INVALID_INPUT','合计超出金额范围');
  const draft = {start,end,ledger,sources,openingCents,incomeCents,expenseCents,netCents,closingCents,siteName:checkSite(db,scope.siteId).name,
    rows,groups:[...groups.values()]};
  return {...draft,version:revision(draft)};
}

function savePeriod(db, scope, body, context) {
  const draft = periodNotice(db,scope,body);
  if (draft.version !== body.version) fail('VERSION_CONFLICT','月报已变更，请重新核算');
  const history = scope.periodNotices ||= [];
  const prior = history.filter(row => row.start === draft.start && row.end === draft.end && row.ledger === draft.ledger).at(-1);
  if (prior?.version === draft.version) return {id:prior.id};
  if (!text(body.reason)) fail('INVALID_INPUT','请填写复核说明');
  const saved = {...draft,id:context.uuid(),sequence:(prior?.sequence || 0) + 1,at:context.now().toISOString(),actor:context.actor,reason:text(body.reason)};
  history.push(saved);
  return {id:saved.id};
}

function saveNotice(db, scope, body, context, step) {
  if (!ledgerKey(body.ledger) || !text(body.requestId)) fail('INVALID_INPUT', '请选择账本');
  const month = validMonth(body.month), ledger = body.ledger;
  const when = context.now().toISOString(), reason = text(body.reason);
  const draft = noticeDraft(db, scope, month, ledger);
  const collection = step === '/opening' ? scope.opening : scope.notices;
  const replay = collection.find(row => row.requestId === body.requestId);
  if (replay) return { id: replay.id };
  if (draft.version !== body.version) fail('VERSION_CONFLICT', '收支已变化，请重新加载并核对');
  if (step === '/opening') {
    if (!reason) fail('INVALID_INPUT', '请填写期初余额的来源');
    const amountCents = cents(body.amount, { signed: true });
    const existing = scope.opening.find(row => row.month === month && row.ledger === ledger);
    if (existing) (scope.audit ||= []).push({ type: 'opening', previous: existing, at: when, actor: context.actor });
    const entry = { id: context.uuid(), month, ledger, amountCents, reason, requestId: body.requestId, at: when, actor: context.actor };
    scope.opening = [...scope.opening.filter(row => row !== existing), entry];
    return { id: entry.id };
  }
  if (draft.statements?.some(row => row.difference !== 0)) fail('CONFLICT', '银行账面期末与对账单存在差额，请先核实');
  if (draft.openingCents === null || draft.pendingCount) fail('INVALID_INPUT', '请先核实期初和当月全部待核对资金');
  const samePeriod = scope.notices.filter(row => row.month === month && row.ledger === ledger);
  const previous = samePeriod.at(-1);
  if (previous?.version === draft.version) return { id: previous.id };
  if (!reason) fail('INVALID_INPUT', '请填写复核说明，更正时请填写更正原因');
  const notice = { ...draft, id: context.uuid(), sequence: samePeriod.length + 1, at: when, reason,
    requestId: body.requestId, actor: context.actor, siteName: checkSite(db, scope.siteId).name };
  scope.notices.push(notice);
  return { id: notice.id };
}

function pendingMovements(db,scope) {
  const matched = new Set(scope.allocations.map(a => a.bankId));
  const linked = new Set(scope.allocations.map(a => a.legacyId));
  return [...scope.entries.filter(r => r.kind === 'bank' && !matched.has(r.id)),
    ...(db.propertyFinanceEntries || []).filter(r => r.siteId === scope.siteId && !r.voidedAt && !linked.has(r.id))
      .map(r => ({...r, bankId:'cash:' + r.id}))];
}

function read(db, path, params) {
  const siteId = params.get('siteId');
  const site = checkSite(db, siteId);
  const scope = scopeOf(db, siteId);
  if (path === root + '/delivery') return publication(scope,params.get('noticeId'));
  if (path === root + '/ledger-rules') return {items:(scope.ledgerRules || []).map(r=>({...r,version:revision(r)})).sort((a,b)=>b.start.localeCompare(a.start))};
  if (path === root + '/period-preview') return periodNotice(db,scope,Object.fromEntries(params));
  if (path === root + '/period-history') return { items:(scope.periodNotices || []).filter(r => r.start === params.get('start') && r.end === params.get('end') && r.ledger === params.get('ledger')) };
  if (path === root + '/statements') return { items: accountBalances(scope, validMonth(params.get('month'))) };
  if (path === root + '/notices') {
    const month = validMonth(params.get('month'));
    return {
      siteName: site.name,
      drafts: Object.keys(ledgerNames).map(ledger => noticeDraft(db, scope, month, ledger)),
      notices: scope.notices.filter(row => row.month === month),
    };
  }
  if (path === root + '/document') {
    const row = scope.documents.find(item => item.id === params.get('id'));
    if (!row) fail('NOT_FOUND', '本小区没有该凭据');
    return { ...row, version: revision(row) };
  }
  if (path !== root && path !== root + '/queue' && path !== root + '/bank-export') fail('NOT_FOUND', '物业对账页面不存在');
  const year = text(params.get('year'));
  if (!/^[1-9]\d{3}$/u.test(year)) fail('INVALID_INPUT', '请选择财务年度');
  if (path === root + '/queue') {
    const pending = pendingMovements(db,scope).filter(r => r.recordDate.startsWith(year));
    const month = validMonth(params.get('month'));
    const notices = Object.keys(ledgerNames).filter(ledger => {
      const last = scope.notices.filter(n => n.ledger === ledger && n.month === month).at(-1);
      const draft = noticeDraft(db, scope, month, ledger);
      return last ? last.version !== draft.version : (draft.rows.length > 0 || draft.openingCents !== null || draft.pendingCount > 0);
    }).length;
    return { pending: pending.length, amountCents: pending.reduce((n, r) => n + r.amountCents, 0), notices, month };
  }
  const kind = path === root + '/bank-export' ? 'bank' : params.get('kind') || 'bank';
  if (!Object.hasOwn(signatures, kind) && !['documents', 'batches', 'legacy', 'pending'].includes(kind)) fail('INVALID_INPUT', '请选择对账资料类型');
  const index = ['bill', 'order'].includes(kind) ? housingIndex(db, siteId) : null;
  const matchById = new Map(scope.allocations.map(row => [row.bankId, row]));
  const source = kind === 'pending' ? pendingMovements(db,scope) : kind === 'documents' ? scope.documents : kind === 'batches' ? scope.batches
    : kind === 'legacy' ? (db.propertyFinanceEntries || []).filter(row => row.siteId === siteId && !row.voidedAt)
      : scope.entries.filter(row => row.kind === kind);
  const query = titleKey(params.get('keyword'));
  const month = text(params.get('month'));
  const items = source.filter(row => {
    const recordYear = row.recordDate?.slice(0, 4);
    return (!params.get('documentType') || row.type === params.get('documentType')) && (!recordYear || (row.kind === 'bill' ? row.start.slice(0, 4) <= year && row.end.slice(0, 4) >= year : recordYear === year))
      && (!month || row.recordDate?.slice(5, 7) === month)
      && (!query || [row.statementNo, row.orderNo, row.building, row.unit, row.roomNo, row.ownerName, row.title, row.reference, row.purpose, row.summary, row.fileName].some(value => titleKey(value).includes(query)));
  }).slice().sort((a, b) => String(b.recordDate || b.createdAt).localeCompare(String(a.recordDate || a.createdAt)));
  if (path === root + '/bank-export') return {items:items.map(row => ({...row,status:matchById.has(row.id) ? '已核对' : '待核对'}))};
  const page = Math.max(1, Math.min(Math.ceil(items.length / 50) || 1, Number.parseInt(params.get('page'), 10) || 1));
  const batchNames = new Map(scope.batches.map(row => [row.id, row.fileName]));
  const totals = kind === 'bank' ? items.reduce((result, row) => {
    if (row.recordType === 'income') result.incomeCents += row.amountCents;
    else result.expenseCents += row.amountCents;
    if (!matchById.has(row.id)) result.pending++;
    return result;
  }, { incomeCents: 0, expenseCents: 0, pending: 0 }) : null;
  const paidById = new Map();
  if (['bill', 'documents', 'order'].includes(kind)) {
    for (const row of movements(db, siteId)) {
      const id = kind === 'bill' ? row.billId : row.evidenceId;
      if (!id) continue;
      const amount = kind === 'bill' && row.recordType === 'expense' ? -row.amountCents : row.amountCents;
      paidById.set(id, (paidById.get(id) || 0) + amount);
    }
  }
  return {
    total: items.length, page, totals,
    items: items.slice((page - 1) * 50, page * 50).map(row => {
      const match = matchById.get(kind === 'legacy' ? 'cash:' + row.id : row.id);
      const linkedToBank = kind === 'legacy' && scope.allocations.some(entry => entry.legacyId === row.id && entry.bankId !== 'cash:' + row.id);
      const paid = paidById.get(row.id) || 0;
      const { photos, ...listed } = row;
      if (row.kind === 'bank' && !match) {
        const rule = (scope.ledgerRules || []).filter(r => titleKey(r.feeType) === titleKey(row.transactionType) && r.start <= row.recordDate).sort((a,b) => b.start.localeCompare(a.start))[0];
        if (rule) { listed.suggestedLedger = rule.ledger; listed.ledgerRule = rule; }
      }
      return { ...listed, ...(kind === 'documents' ? { version: revision(row), photoCount: photos?.length || 0 } : {}), ...(kind === 'legacy' ? { linkedToBank, bankId: 'cash:' + row.id } : {}), ...(index ? { propertyId: row.propertyId || houseMatch(index, row) } : {}), paid, sourceFile: batchNames.get(row.batchId),
        match: match ? { ...match, version: revision(match) } : null };
    }),
  };
}

function evidenceChoices(db, params) {
  const siteId = params.get('siteId');
  checkSite(db, siteId);
  const scope = scopeOf(db, siteId);
  const recordType = params.get('recordType');
  const keyword = titleKey(params.get('keyword'));
  const orders = scope.entries.filter(row => row.kind === 'order' && row.paid).map(row => ({ ...row, recordType: 'income' }));
  const options = params.get('kind') === 'bill' ? scope.entries.filter(row => row.kind === 'bill')
    : [...orders, ...scope.documents].filter(row => row.recordType === recordType && canAllocateDocument(row));
  return options.filter(row => [row.orderNo, row.reference, row.title, row.roomNo, row.ownerName]
    .some(value => titleKey(value).includes(keyword))).slice(-100).reverse().map(row => ({
    id: row.id, kind: row.kind, title: row.title || [row.orderNo, row.building, row.unit, row.roomNo, row.start].filter(Boolean).join(' / '),
    amountCents: row.amountCents ?? row.dueCents,
  }));
}

function legacyCandidates(db, params) {
  const siteId = params.get('siteId');
  checkSite(db, siteId);
  const scope = scopeOf(db, siteId);
  const bank = scope.entries.find(row => row.id === params.get('bankId') && row.kind === 'bank');
  if (!bank) fail('NOT_FOUND', '本小区没有该账户流水');
  const occupied = new Set(scope.allocations.filter(row => row.bankId !== bank.id).map(row => row.legacyId));
  return (db.propertyFinanceEntries || []).filter(row => row.siteId === siteId && !row.voidedAt && !occupied.has(row.id) &&
    row.recordDate === bank.recordDate && row.recordType === bank.recordType && row.amountCents === bank.amountCents)
    .map(({ id, summary, reference }) => ({ id, summary, reference }));
}

function transferCandidates(db, params) {
  const siteId = params.get('siteId');
  checkSite(db, siteId);
  const scope = scopeOf(db, siteId);
  const source = scope.entries.find(row => row.kind === 'bank' && row.id === params.get('bankId'));
  if (!source) fail('NOT_FOUND', '本小区没有该账户流水');
  const used = new Set(scope.allocations.map(row => row.bankId));
  return scope.entries.filter(row => row.kind === 'bank' && row.recordType !== source.recordType &&
    row.amountCents === source.amountCents && titleKey(row.account) !== titleKey(source.account) && !used.has(row.id))
    .map(({ id, recordDate, account, statementNo }) => ({ id, recordDate, account, statementNo }));
}

function write(db, method, path, body, context) {
  const operations = new Map([
    ['/delivery', recordDelivery], ['/ledger-rules', saveLedgerRule], ['/period-finalize', savePeriod], ['/statements', saveStatement], ['/import', registerImport], ['/allocate', allocation], ['/documents', sourceEvidence], ['/document-review', reviewDocument], ['/transfer', transfer],
    ['/opening', (db, scope, input, ctx) => saveNotice(db, scope, input, ctx, '/opening')],
    ['/finalize', (db, scope, input, ctx) => saveNotice(db, scope, input, ctx, '/finalize')],
  ]);
  const action = operations.get(path.slice(root.length));
  if (method !== 'POST' || !action) fail('METHOD_NOT_ALLOWED', '请选择有效的物业对账操作');
  checkSite(db, body.siteId);
  const scope = scopeOf(db, body.siteId);
  const result = action(db, scope, body, context);
  const records = db[collection] ||= [];
  if (!records.includes(scope)) records.push(scope);
  return result;
}

module.exports = { houseMatch, root, previewPath, collection, storageKeys, preview, read, evidenceChoices, legacyCandidates, transferCandidates, write, movements, protectedLegacy };
