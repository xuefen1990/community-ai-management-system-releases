'use strict';
// Existing assistant methods grouped by responsibility; invoked with the same service instance.
const { dutySchedule } = require('../../shared/duty-schedule');
const { text, yearFrom, cents, formatMoney, personId, personName, personGroup, paymentYear, plannedPaymentYear, localDate, paymentPeriodLabel, isCountQuestion } = require('./helpers');

const Workbook = require('../../shared/funds-workbook-model');

// Project year is the business period. A partial line contributes the net paid part and only its balance.
function* annualPayments(database) {
  for (const p of database.fundsWorkbookProjects || []) {
    if (p.deletedAt || p.isTest || p.recycleInfo || !p.snapshots?.length) continue;
    const batch = { id: p.id, period: p.year+'年', categoryName: p.template?.name || p.name };
    for (const entry of p.entries || []) {
      const v = entry.values || {}, paid = Workbook.paid(entry);
      const item = { personId: entry.personId, name: v.recipientName || v.name, groupName: v.businessGroupName };
      if (paid > 0) yield {batch, item: {...item,paymentStatus:'paid'},source:'年度项目',amountCents:paid};
      if (p.mode!=='historical' && entry.amountCents > paid) yield {
        batch, item: {...item,paymentStatus:entry.attempts?.at(-1)?.status==='failed'?'failed':'pending'},
        source:'年度项目',amountCents:entry.amountCents-paid
      };
    }
  }
}
module.exports = {
currentYear() {
    return this.now().getFullYear();
  },

resolveDutyDate(message) {
    const requested = text(message);
    const explicitDate = requested.match(/(?:19|20)\d{2}-\d{1,2}-\d{1,2}/u)?.[0];
    if (explicitDate) return localDate(`${explicitDate}T00:00:00`);
    if (/(今天|今日)/u.test(requested)) return localDate(this.now());
    if (/(明天|明日)/u.test(requested)) return localDate(new Date(this.now().getTime() + 24 * 60 * 60 * 1000));
    return '';
  },

resolveYear(message) {
    return yearFrom(message)
      || (/(今年|本年|本年度|这年度|这一年)/u.test(text(message)) ? this.currentYear() : null);
  },

resolveRecipient(database, message) {
    const requested = text(message);
    const people = (database.personnel || [])
      .map((person) => ({ id: personId(person), name: personName(person), groupName: personGroup(person) }))
      .filter((person) => person.name && requested.includes(person.name));
    const longestNameLength = Math.max(0, ...people.map((person) => person.name.length));
    const sameNamePeople = people.filter((person) => person.name.length === longestNameLength);
    const groupSpecified = sameNamePeople.filter((person) => person.groupName && requested.includes(person.groupName));
    const matchedPeople = groupSpecified.length ? groupSpecified : sameNamePeople;
    if (matchedPeople.length === 1) return { kind: 'resident', recipient: matchedPeople[0] };
    if (matchedPeople.length > 1) return { kind: 'ambiguous', candidates: matchedPeople };

    const known = this.collectRecipients(database)
      .filter((recipient) => requested.includes(recipient.name));
    const longestKnownName = Math.max(0, ...known.map((recipient) => recipient.name.length));
    const matchedKnown = known.filter((recipient) => recipient.name.length === longestKnownName);
    if (matchedKnown.length === 1) return { kind: 'temporary', recipient: matchedKnown[0] };
    if (matchedKnown.length > 1) return { kind: 'ambiguous', candidates: matchedKnown };
    return { kind: 'missing' };
  },

collectRecipients(database) {
    const recipients = [];
    const add = (item) => {
      const name = text(item?.name);
      if (!name) return;
      recipients.push({ id: text(item?.personId), name, groupName: text(item?.groupName) });
    };
    for (const batch of database.disbursementBatches || []) for (const item of batch.items || []) add(item);
    for (const batch of database.contractFeeBatches || []) for (const item of batch.items || []) add(item);
    for (const {item} of annualPayments(database)) add(item);
    const distinct = new Map();
    for (const recipient of recipients) {
      const key = `${recipient.id}|${recipient.name}|${recipient.groupName}`;
      distinct.set(key, recipient);
    }
    return [...distinct.values()];
  },

collectAnnualPayments(database, recipient, year) {
    return this.collectPaidPayments(database, { recipient, year });
  },

groupForPayment(database, item) {
    const directGroup = text(item?.groupName || item?.group_name || item?.villageGroup || item?.village_group);
    if (directGroup) return directGroup;
    const related = (database.personnel || []).find((person) => personId(person) && personId(person) === text(item?.personId));
    return personGroup(related);
  },

collectPaidPayments(database, { recipient = null, year = null, groupName = '', categoryName = '' } = {}) {
    const records = [];
    const sameRecipient = (item) => !recipient || (recipient.id
      ? text(item?.personId) === recipient.id
      : text(item?.name) === recipient.name && this.groupForPayment(database, item) === recipient.groupName);
    const append = ({ batch, item, source, amountCents }) => {
      const recordYear = paymentYear(item, batch);
      const recordGroup = this.groupForPayment(database, item);
      const recordCategory = text(batch.categoryName || batch.contractName || source);
      if (item?.paymentStatus !== 'paid' || !sameRecipient(item)) return;
      if (year && recordYear !== year) return;
      if (groupName && recordGroup !== groupName) return;
      if (categoryName && recordCategory !== categoryName) return;
      records.push({
        source,
        categoryName: recordCategory,
        amountCents: cents(amountCents),
        date: text(item.paidAt || batch.completedAt || batch.batchDate || batch.period),
        batchId: text(batch.id),
        groupName: recordGroup,
        recipientName: text(item.name),
        personId: text(item.personId),
      });
    };
    for (const batch of database.disbursementBatches || []) {
      for (const item of batch.items || []) append({ batch, item, source: '通用发放批次', amountCents: item.amountCents });
    }
    for (const batch of database.contractFeeBatches || []) {
      for (const item of batch.items || []) append({ batch, item, source: '合同发放批次', amountCents: item.finalAmountCents ?? item.amountCents });
    }
    for (const row of annualPayments(database)) append(row);
    return records;
  },

collectUnpaidPayments(database, { recipient = null, year = null, groupName = '', categoryName = '' } = {}) {
    const records = [];
    const pendingStatuses = new Set(['pending', 'failed', 'unpaid']);
    const sameRecipient = (item) => !recipient || (recipient.id
      ? text(item?.personId) === recipient.id
      : text(item?.name) === recipient.name && this.groupForPayment(database, item) === recipient.groupName);
    const append = ({ batch, item, source, amountCents }) => {
      const recordYear = plannedPaymentYear(item, batch);
      const recordGroup = this.groupForPayment(database, item);
      const recordCategory = text(batch.categoryName || batch.contractName || source);
      if (!pendingStatuses.has(text(item?.paymentStatus)) || !sameRecipient(item)) return;
      if (year && recordYear !== year) return;
      if (groupName && recordGroup !== groupName) return;
      if (categoryName && recordCategory !== categoryName) return;
      records.push({
        source,
        categoryName: recordCategory,
        amountCents: cents(amountCents),
        status: text(item.paymentStatus),
        date: text(batch.batchDate || batch.period || batch.createdAt),
        batchId: text(batch.id),
        groupName: recordGroup,
        recipientName: text(item.name),
        personId: text(item.personId),
      });
    };
    for (const batch of database.disbursementBatches || []) {
      for (const item of batch.items || []) append({ batch, item, source: '通用发放批次', amountCents: item.amountCents });
    }
    for (const batch of database.contractFeeBatches || []) {
      for (const item of batch.items || []) append({ batch, item, source: '合同发放批次', amountCents: item.finalAmountCents ?? item.amountCents });
    }
    for (const row of annualPayments(database)) append(row);
    return records;
  },

knownGroups(database) {
    const groups = new Set((database.personnel || []).map(personGroup).filter(Boolean));
    for (const record of this.collectPaidPayments(database)) if (record.groupName) groups.add(record.groupName);
    return [...groups].sort((left, right) => left.localeCompare(right, 'zh-CN'));
  },

specifiedGroup(database, message) {
    const matches = this.knownGroups(database).filter((groupName) => text(message).includes(groupName));
    return matches.length === 1 ? matches[0] : null;
  },

specifiedCategory(database, message) {
    const categories = new Set();
    for (const batch of database.disbursementBatches || []) if (text(batch.categoryName)) categories.add(text(batch.categoryName));
    for (const batch of database.contractFeeBatches || []) if (text(batch.contractName)) categories.add(text(batch.contractName));
    for (const category of database.disbursementCategories || []) if (text(category.name)) categories.add(text(category.name));
    for (const p of database.fundsWorkbookProjects || []) {
      if (!p.deletedAt && !p.isTest && !p.recycleInfo && p.snapshots?.length) categories.add(text(p.template?.name||p.name));
    }
    const matches = [...categories].filter((name) => text(message).includes(name));
    return matches.length === 1 ? matches[0] : null;
  },

formatAggregateAnswer({ year, allYears = false, records, subject, scope }) {
    const period = paymentPeriodLabel(year, allYears);
    const total = records.reduce((sum, record) => sum + record.amountCents, 0);
    if (!records.length) return `${period}未查到${subject}已登记发放的资金记录。统计范围：${scope}，只统计状态为“已发放”的记录。`;
    const recipients = new Set(records.map((record) => record.personId || `${record.recipientName}|${record.groupName}`).filter(Boolean));
    return `${period}${subject}已登记发放共计 ${formatMoney(total)}，共 ${records.length} 笔，涉及 ${recipients.size} 人。统计范围：${scope}，只统计状态为“已发放”的记录。`;
  },

formatHighestGroupAnswer(year, records, { allYears = false } = {}) {
    const period = paymentPeriodLabel(year, allYears);
    const totals = new Map();
    for (const record of records) {
      if (!record.groupName) continue;
      totals.set(record.groupName, (totals.get(record.groupName) || 0) + record.amountCents);
    }
    if (!totals.size) return `${period}已发放记录中没有可识别的居民组，暂时无法比较哪个组发放最多。`;
    const sorted = [...totals.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'zh-CN'));
    const [groupName, amount] = sorted[0];
    return `${period}已登记发放金额最高的是${groupName}，共 ${formatMoney(amount)}。统计范围：通用及合同批次已发记录、年度项目净实发。`;
  },

formatPendingFundingAnswer({ year, allYears = false, records, subject, scope }) {
    const period = paymentPeriodLabel(year, allYears);
    const total = records.reduce((sum, record) => sum + record.amountCents, 0);
    const labels = { pending: '待发放', failed: '发放失败', unpaid: '本次未发放' };
    const byStatus = new Map();
    for (const record of records) byStatus.set(record.status, (byStatus.get(record.status) || 0) + 1);
    const statusText = [...byStatus.entries()].map(([status, count]) => `${labels[status] || status}${count}笔`).join('、');
    const fixedScope = '年度项目只计已报送未付余额，其他批次仅统计状态为“待发放”“发放失败”“本次未发放”的明细，不包含未知状态或已发放记录';
    if (!records.length) return `${period}未查到${subject}尚未登记为“已发放”的资金明细。统计范围：${scope}，${fixedScope}。`;
    return `${period}${subject}尚未登记为“已发放”的资金共 ${formatMoney(total)}，共 ${records.length} 笔（${statusText}）。统计范围：${scope}，${fixedScope}。`;
  },

answerModuleCount(database, message) {
    if (!isCountQuestion(message)) return null;
    const value = text(message);
    const counters = [
      { pattern: /(村民|居民|人员)/u, label: "居民档案", items: database.personnel },
      { pattern: /党员/u, label: '党员档案', items: database.partyMembers },
      { pattern: /(民情|走访)/u, label: '民情记录', items: database.visitRecords },
      { pattern: /值班/u, label: '值班排班日期', items: Object.keys(dutySchedule(database)) },
      { pattern: /(财务|收支)/u, label: '财务收支记录', items: database.finances },
      { pattern: /(土地|地块|确权)/u, label: '土地确权记录', items: database.landParcel?.length ? database.landParcel : database.lands },
      { pattern: /合同/u, label: '资源合同', items: database.resourceContracts },
      { pattern: /(工作事项|工作任务|工作管理)/u, label: '工作事项', items: database.workItems },
      { pattern: /(电子档案|档案柜)/u, label: '电子档案', items: database.documents },
      { pattern: /证明/u, label: '证明记录', items: database.certificates },
    ];
    const matched = counters.find((counter) => counter.pattern.test(value));
    if (!matched) return null;
    const count = Array.isArray(matched.items) ? matched.items.length : 0;
    return {
      content: `当前系统共有 ${count} 条${matched.label}。统计口径：${matched.label}台账中的全部记录，未按年份或状态筛选。`,
      provider: 'system', handled: true, data: { module: matched.label, count },
    };
  },

subsidyLedgerNotice(database, recipient, year) {
    const found = (database.farmlandSubsidyLedgers || []).some((ledger) => !ledger.recycleInfo?.deletedAt && (!year || yearFrom(ledger.year) === year) && (ledger.records || []).some((record) => !record.recycleInfo?.deletedAt && (
      recipient.id ? text(record.personId) === recipient.id : text(record.name) === recipient.name && text(record.groupName) === recipient.groupName
    )));
    return found ? '地力补贴台账目前没有“已发放”状态，因此未计入本次实发合计。' : '';
  },

formatAnnualAnswer({ recipient, records, year, allYears = false, subsidyNotice }) {
    const period = paymentPeriodLabel(year, allYears);
    const total = records.reduce((sum, record) => sum + record.amountCents, 0);
    if (!records.length) {
      return `${period}未查到“${recipient.name}”已登记发放的资金记录。${subsidyNotice || '只统计状态为“已发放”的记录。'}`;
    }
    const categories = new Map();
    for (const record of records) categories.set(record.categoryName, (categories.get(record.categoryName) || 0) + 1);
    const sourceText = [...categories.entries()].map(([name, count]) => `${name}${count}笔`).join('、');
    return `${period}“${recipient.name}”已登记发放共计 ${formatMoney(total)}，共 ${records.length} 笔（${sourceText}）。统计范围：通用和合同批次按登记日期计入，年度项目按业务年度计入净实发。${subsidyNotice}`;
  },

paymentStatusLabel(status) {
    return ({ paid: '已发放', pending: '待发放', unpaid: '本次未发放', failed: '发放失败' })[text(status)] || '待核对';
  },

paymentEvidenceRecord(record) {
    return {
      source: record.source,
      batchId: record.batchId,
      categoryName: record.categoryName,
      amountCents: record.amountCents,
      status: text(record.status || 'paid'),
      statusLabel: this.paymentStatusLabel(record.status || 'paid'),
      date: record.date,
      groupName: record.groupName,
      recipientName: record.recipientName,
      sourceAction: {
        type: 'navigate',
        target: 'tab-contract-fees',
        label: '资金发放中心',
        evidenceSource: { source: record.source, batchId: record.batchId },
      },
    };
  },

buildPaymentEvidence({ year, allYears = false, subject, scope, paidRecords = [], pendingRecords = [] }) {
    const byCategory = new Map();
    for (const record of paidRecords) {
      const current = byCategory.get(record.categoryName) || { name: record.categoryName, amountCents: 0, count: 0 };
      current.amountCents += record.amountCents;
      current.count += 1;
      byCategory.set(record.categoryName, current);
    }
    const pendingByStatus = new Map();
    for (const record of pendingRecords) {
      const current = pendingByStatus.get(record.status) || { status: record.status, amountCents: 0, count: 0 };
      current.amountCents += record.amountCents;
      current.count += 1;
      pendingByStatus.set(record.status, current);
    }
    const pendingTotalCents = pendingRecords.reduce((total, record) => total + record.amountCents, 0);
    const paidTotalCents = paidRecords.reduce((total, record) => total + record.amountCents, 0);
    const alerts = [...pendingByStatus.values()].map((item) => ({
      type: item.status,
      label: this.paymentStatusLabel(item.status),
      count: item.count,
      amountCents: item.amountCents,
    }));
    return {
      kind: 'payment-evidence',
      title: `${paymentPeriodLabel(year, allYears)}${subject}资金发放核对`,
      year,
      period: allYears ? 'all' : 'year',
      subject,
      scope,
      paidTotalCents,
      paidCount: paidRecords.length,
      categorySummary: [...byCategory.values()].sort((left, right) => right.amountCents - left.amountCents || left.name.localeCompare(right.name, 'zh-CN')),
      alerts,
      pendingTotalCents,
      empty: paidRecords.length === 0,
      emptyMessage: pendingRecords.length
        ? `未查到已发放记录；另有 ${pendingRecords.length} 笔尚未计入实发合计，请查看待处理明细。`
        : '未查到符合统计范围的发放记录。',
      records: [...paidRecords, ...pendingRecords].map((record) => this.paymentEvidenceRecord(record)),
    };
  },

buildRecordEvidence({ title, scope, metricLabel, metricValue, summary = [], records = [], emptyMessage = '' }) {
    return {
      kind: 'record-evidence',
      title,
      scope,
      metricLabel,
      metricValue,
      summary,
      records,
      empty: records.length === 0,
      emptyMessage: emptyMessage || '未查到符合统计范围的记录。',
    };
  },

navigationEvidenceRecord({ title, meta = '', value = '', target, label, source = '', filters = null, recordSource = null }) {
    return {
      title,
      meta,
      value,
      sourceAction: { type: 'navigate', target, label, source, filters, recordSource },
    };
  }
};
