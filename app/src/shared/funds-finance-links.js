'use strict';

(function expose(root) {
  const text = value => String(value ?? '').trim();
  const list = value => Array.isArray(value) ? value : [];
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const collections = ['disbursementBatches', 'contractFeeBatches', 'fundsWorkbookProjects'];
  const key = ref => JSON.stringify([ref.collection, text(ref.batchId)]);
  const fail = message => { throw Object.assign(new Error(message), { code: 'FUNDS_RECONCILIATION_CONFLICT', status: 409 }); };
  function parseMoney(value) {
    const match = text(value).replace(/,/g, '').match(/^(\d+)(?:\.(\d{1,2}))?$/u);
    if (!match) return null;
    const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
    return Number.isSafeInteger(cents) ? cents : null;
  }
  const cents = row => row?.amountCents != null ? (Number.isSafeInteger(row.amountCents) ? row.amountCents : null) : parseMoney(row?.amount);
  function financeRows(database) {
    const records = new Map();
    for (const collection of ['finances', 'financeRecords']) for (const row of list(database[collection])) {
      if (row.id != null && !records.has(text(row.id))) records.set(text(row.id), row);
    }
    // Retain links from deleted source rows as unresolved until explicitly removed.
    for (const entry of [...list(database.foundationDeletedRecords)].reverse()) {
      const row = entry.domain === '/finance-records' && entry.record;
      if (row?.id != null && !records.has(text(row.id)) && row.fundsReconciliation) records.set(text(row.id), { ...row, __fundsDeleted: true });
    }
    return [...records.values()];
  }
  const deleted = row => Boolean(row?.deletedAt || row?.deleted_at || row?.__fundsDeleted);
  const expense = row => !deleted(row) && (row.recordType || row.type) === 'expense' && cents(row) > 0;
  const links = row => list(row?.fundsReconciliation?.links);
  const allocated = row => links(row).reduce((sum, link) => sum + (Number.isSafeInteger(link.amountCents) ? link.amountCents : 0), 0);
  function batchFor(database, ref) {
    if (!collections.includes(ref.collection) || !text(ref.batchId)) fail('发放批次来源不正确');
    const batch = list(database[ref.collection]).find(batch => text(batch.id) === text(ref.batchId));
    if (!batch || ref.collection !== 'fundsWorkbookProjects') return batch;
    // Reconcile confirmed receipts net of returns. Never post a ledger entry from a draft.
    const items = list(batch.entries).map(entry => {
      const attempts = list(entry.attempts);
      const amountCents = attempts.reduce((sum, attempt) => {
        if (!['paid', 'returned'].includes(attempt.status)) return sum;
        if (!Number.isSafeInteger(attempt.amountCents) || attempt.amountCents <= 0) return NaN;
        return sum + (attempt.status === 'paid' ? attempt.amountCents : -attempt.amountCents);
      }, 0);
      return { id: entry.id, personId: entry.personId, name: entry.values?.name,
        paymentStatus: 'paid', amountCents, attemptIds: attempts.map(a => a.id) };
    });
    return { id: batch.id, title: batch.name, period: batch.year, status: batch.status,
      workbook: true, externalPayment:list(batch.snapshots).at(-1)?.externalPayment===true, isTest: batch.isTest, deletedAt: batch.deletedAt, recycleInfo: batch.recycleInfo,
      items: list(batch.snapshots).length ? items : [] };

  }
  function paidCents(batch) {
    if (!batch || batch.externalPayment || batch.isTest || batch.recycleInfo || batch.deletedAt) return 0;
    let total = 0;
    for (const row of list(batch.items)) if (row.paymentStatus === 'paid' || (!row.paymentStatus && batch.status === 'completed')) {
      const value = row.amountCents ?? row.finalAmountCents;
      if (!Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger(total + value)) return null;
      total += value;
    }
    return total;
  }
  function financeBasis(row) {
    return JSON.stringify([row.recordType || row.type, row.recordDate || row.date, cents(row), row.summary || '', row.counterparty || row.counterpartyName || row.counterparty_name || '', row.counterpartyAccount || row.counterparty_account || '', row.bankTransactionNo || row.bank_transaction_no || '', row.transactionInfo || row.transaction_info || '', row.transactionTime || row.transaction_time || '', row.voucherNo || row.voucherNumber || row.voucher_no || '']);
  }
  function batchBasis(batch) {
    if (batch?.workbook) return JSON.stringify([batch.status,batch.period,batch.items.map(row =>
      [row.id,row.personId,row.name,row.amountCents,row.attemptIds])]);
    return JSON.stringify([batch?.status, Boolean(batch?.isTest || batch?.recycleInfo || batch?.deletedAt), list(batch?.items).map(row => [row.id, row.personId, row.name, row.paymentStatus || '', row.amountCents ?? row.finalAmountCents])]);
  }
  function issue(database, row, link) {
    if (deleted(row)) return '原流水已删除';
    if (!expense(row)) return '原流水不再是有效支出';
    const batch = batchFor(database, link);
    if (!batch || batch.isTest || batch.recycleInfo || batch.deletedAt) return '原发放批次已删除、回收或标为测试';
    if (link.financeBasis !== financeBasis(row)) return '流水核对依据已变化';
    if (link.batchBasis !== batchBasis(batch)) return '发放名单或结果已变化';
    return '';
  }
  function entries(database, ref) {
    return financeRows(database).flatMap(row => links(row).filter(link => key(link) === key(ref)).map(link => ({ row, link, issue: issue(database, row, link) })));
  }
  function batchHistory(database, ref) {
    return financeRows(database).flatMap(row => list(row.fundsReconciliation?.history).filter(event => key(event.after || event.before || {}) === key(ref)).map(event => ({ ...event, financeId: text(row.id), summary: text(row.summary), deleted: deleted(row) }))).sort((a, b) => text(b.at).localeCompare(text(a.at)));
  }
  function summary(database, ref) {
    const paid = paidCents(batchFor(database, ref)), rows = entries(database, ref);
    const reserved = rows.reduce((sum, entry) => sum + entry.link.amountCents, 0);
    const confirmed = rows.filter(entry => !entry.issue).reduce((sum, entry) => sum + entry.link.amountCents, 0);
    const invalid = rows.some(entry => entry.issue || allocated(entry.row) > cents(entry.row)) || reserved > (paid || 0) || paid === null;
    return { paidCents: paid || 0, allocatedCents: reserved, confirmedCents: confirmed, remainingCents: Math.max(0, (paid || 0) - reserved), differenceCents: (paid || 0) - confirmed, entries: rows,
      status: invalid ? 'review' : paid > 0 && confirmed === paid ? 'matched' : confirmed > 0 ? 'partial' : 'unlinked' };
  }
  function put(database, row, value) {
    let found = false;
    for (const collection of ['finances', 'financeRecords']) for (const target of list(database[collection])) if (text(target.id) === text(row.id)) { target.fundsReconciliation = structuredClone(value); found = true; }
    if (!found) {
      const tombstone = [...list(database.foundationDeletedRecords)].reverse().find(entry => entry.domain === '/finance-records' && text(entry.record?.id) === text(row.id));
      if (!tombstone) fail('原流水不存在，请重新读取');
      tombstone.record.fundsReconciliation = structuredClone(value);
    }
  }
  function setLink(database, ref, financeId, amountCents, reason, at = new Date().toISOString()) {
    const batch = batchFor(database, ref), paid = paidCents(batch);
    if (batch?.externalPayment) fail('上级直发不能关联本级支出');
    if (!paid) fail('只能关联已经登记已发金额的正式批次');
    const row = financeRows(database).find(item => text(item.id) === text(financeId));
    if (!row || !expense(row)) fail('请选择现有的有效支出流水');
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) fail('关联金额必须为大于零且最多两位小数的金额');
    if (!text(reason) || text(reason).length > 500) fail('请填写500字以内的核对说明');
    const old = links(row).find(link => key(link) === key(ref));
    if (allocated(row) - (old?.amountCents || 0) + amountCents > cents(row)) fail('关联金额超过该流水剩余可分配金额');
    if (summary(database, ref).allocatedCents - (old?.amountCents || 0) + amountCents > paid) fail('关联金额超过该批次已发未关联金额');
    const next = { ...ref, batchId: text(ref.batchId), amountCents, reason: text(reason), linkedAt: old?.linkedAt || at, updatedAt: at, financeBasis: financeBasis(row), batchBasis: batchBasis(batch), batchTitle: text(batch.title || batch.contractName || batch.categoryName || batch.period), period: text(batch.period || batch.batchDate) };
    const value = { ...row.fundsReconciliation, links: [...links(row).filter(link => key(link) !== key(ref)), next], history: [...list(row.fundsReconciliation?.history), { action: old ? 'reconfirm' : 'link', at, reason: text(reason), before: old || null, after: next }] };
    put(database, row, value);
    return next;
  }
  function removeLink(database, ref, financeId, reason, at = new Date().toISOString()) {
    const row = financeRows(database).find(item => text(item.id) === text(financeId));
    const previous = links(row).find(link => key(link) === key(ref));
    if (!previous) fail('关联已变化，请重新读取');
    if (!text(reason) || text(reason).length > 500) fail('请填写500字以内的解除说明');
    put(database, row, { ...row.fundsReconciliation, links: links(row).filter(link => key(link) !== key(ref)), history: [...list(row.fundsReconciliation?.history), { action: 'unlink', at, reason: text(reason), before: previous, after: null }] });
  }
  function assertTransition(current, next) {
    const previous = new Map(financeRows(current).map(row => [text(row.id), row]));
    const canonical = new Map(financeRows(next).map(row => [text(row.id), row]));
    for (const collection of ['finances', 'financeRecords']) {
      const originals = new Map(list(current[collection]).map(row => [text(row.id), row]));
      for (const row of list(next[collection])) {
        const old = originals.get(text(row.id));
        if (!equal(old?.fundsReconciliation, row.fundsReconciliation) && !equal(row.fundsReconciliation, canonical.get(text(row.id))?.fundsReconciliation)) fail('流水镜像资料已变化，请重新读取');
      }
    }
    for (const row of financeRows(next)) {
      const old = previous.get(text(row.id));
      if (equal(links(old), links(row))) continue;
      if (!Array.isArray(row.fundsReconciliation?.links)) fail('流水关联格式不正确');
      const seen = new Set();
      for (const link of links(row)) {
        if (!collections.includes(link.collection) || !text(link.batchId) || seen.has(key(link)) || !Number.isSafeInteger(link.amountCents) || link.amountCents <= 0) fail('流水关联重复或金额格式不正确');
        seen.add(key(link));
        if (links(old).some(value => equal(value, link))) continue;
        if (issue(next, row, link)) fail('流水或发放批次已变化，请重新读取核对');
        if (allocated(row) > cents(row)) fail('该流水已被其他操作分配，请重新读取');
        const totals = summary(next, link);
        if (totals.allocatedCents > totals.paidCents) fail('该批次已被其他流水分配，请重新读取');
      }
      const history = list(row.fundsReconciliation.history), prior = list(old?.fundsReconciliation?.history);
      if (history.length <= prior.length || !equal(history.slice(0, prior.length), prior)) fail('请保留原关联历史并填写本次核对说明');
      if (!history.slice(prior.length).every(entry => text(entry.reason) && text(entry.reason).length <= 500)) fail('请填写本次关联或解除说明');
      for (const mirror of [...list(next.finances), ...list(next.financeRecords)].filter(value => text(value.id) === text(row.id))) if (!equal(mirror.fundsReconciliation, row.fundsReconciliation)) fail('流水镜像资料已变化，请重新读取');
    }
  }
  const api = { parseMoney, financeRows, cents, expense, links, allocated, batchFor, paidCents, financeBasis, batchBasis, entries, batchHistory, summary, setLink, removeLink, assertTransition };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.FundsFinanceLinks = Object.freeze(api);
})(typeof window === 'undefined' ? globalThis : window);
