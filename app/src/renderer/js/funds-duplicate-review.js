'use strict';

(function exposeFundsDuplicateReview(root) {
  const text = (value) => String(value ?? '').normalize('NFKC').trim();
  const compact = (value) => text(value).replace(/\s+/gu, '');
  const escape = (value) => text(value).replace(/[&<>"']/gu, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const amount = (item) => Number(item.amountCents ?? item.finalAmountCents ?? 0);
  const paid = (batch, item) => item.paymentStatus === 'paid' || (batch.status === 'completed' && !text(item.paymentStatus));

  function periodKey(batch, collection) {
    let value = compact(batch.period);
    const year = value.match(/^\d{4}/u)?.[0] || text(batch.batchDate).match(/^\d{4}/u)?.[0] || text(batch.year);
    if (!value && collection === 'contractFeeBatches') value = year;
    if (!value) return '';
    let match = value.match(/^(\d{4})年?$/u);
    if (match) return `year:${match[1]}`;
    match = value.match(/^(\d{4})[-/.年](\d{1,2})月份?$/u) || value.match(/^(\d{4})[-/.](\d{1,2})$/u);
    if (match && +match[2] >= 1 && +match[2] <= 12) return `month:${match[1]}-${match[2].padStart(2, '0')}`;
    match = value.match(/^(\d{1,2})月份?$/u);
    if (match && /^\d{4}$/u.test(year) && +match[1] >= 1 && +match[1] <= 12) return `month:${year}-${match[1].padStart(2, '0')}`;
    match = value.match(/^(\d{4})(?:年?第?([1-4])季度|[- ]?Q([1-4]))$/iu);
    if (match) return `quarter:${match[1]}-${match[2] || match[3]}`;
    // Free-form periods remain distinct; a historical "9月" is never matched across years.
    return `text:${/^\d{4}$/u.test(year) ? year : ''}:${value}`;
  }

  function categoryKey(database, batch, collection) {
    const categories = database.disbursementCategories || [];
    if (text(batch.categoryId)) return `id:${text(batch.categoryId)}`;
    const name = compact(batch.categoryName);
    const category = categories.find((entry) => collection === 'contractFeeBatches' ? entry.code === 'contract_fee' : [entry.name, ...(entry.previousNames || [])].some((value) => compact(value) === name));
    return category ? `id:${text(category.id)}` : collection === 'contractFeeBatches' ? 'name:承包费' : name ? `name:${name}` : '';
  }

  function contractScope(database, batch, collection) {
    return collection === 'contractFeeBatches' || batch.templateKey === 'contract_fee' || Boolean(batch.contractFeeDistributionBatchId) || (database.disbursementCategories || []).some((entry) => entry.id === batch.categoryId && entry.code === 'contract_fee');
  }
  function projectKey(database, batch, collection) {
    if (!contractScope(database, batch, collection)) return '';
    const source = (database.contractFeeDistributionBatches || []).find((entry) => entry.id === batch.contractFeeDistributionBatchId);
    const plan = (database.contractFeeDistributionPlans || []).find((entry) => entry.id === (batch.contractFeePlanId || source?.planId));
    const contractId = text(batch.contractId || source?.contractId || plan?.contractId);
    const projectId = text(batch.projectId || source?.projectId || plan?.projectId);
    return contractId ? `contract:${contractId}` : projectId ? `project:${projectId}` : '';
  }

  function identity(item, people) {
    const personId = text(item.personId || item.residentSnapshot?.personId);
    const person = people.get(personId);
    const idCard = compact(item.idCard || item.id_card || person?.id_card || person?.idCard).toUpperCase();
    return { personId, idCard: /^(?:\d{15}|\d{17}[\dX])$/u.test(idCard) ? idCard : '', name: compact(item.name || person?.name), group: compact(item.groupName || person?.village_group || person?.groupName), card: compact(item.bankCard).replace(/[- ]/gu, '') };
  }
  function identityKeys(value) {
    return [value.personId && `p:${value.personId}`, value.idCard && `i:${value.idCard}`, value.name && /^\d{12,30}$/u.test(value.card) && `b:${value.name}:${value.card}`, value.name && value.group && `n:${value.name}:${value.group}`].filter(Boolean);
  }
  function matchIdentity(left, right) {
    if (left.personId && right.personId) return left.personId === right.personId ? '同一居民档案' : '';
    if (left.idCard && right.idCard) return left.idCard === right.idCard ? '同一身份证' : '';
    if (!left.name || left.name !== right.name) return '';
    if (/^\d{12,30}$/u.test(left.card) && left.card === right.card) return '同名同卡，需核对';
    return left.group && left.group === right.group ? '同组同名，需核对' : '';
  }

  function find(database, requests) {
    const people = new Map((database.personnel || []).map((person) => [text(person.id || person._id), person]));
    const index = new Map(), records = [];
    const addBatch = (collection, batch) => {
      if (batch.isTest || batch.recycleInfo || batch.deletedAt) return;
      const category = categoryKey(database, batch, collection), period = periodKey(batch, collection);
      if (!category || !period) return;
      (batch.items || []).forEach((item, row) => {
        if (!paid(batch, item)) return;
        const value = { collection, batchId: text(batch.id), itemId: text(item.id) || `row-${row}`, title: text(batch.title || batch.contractName || batch.categoryName || batch.period) || '历史批次', period: text(batch.period) || period.replace(/^year:/u, '') + ' 年', date: text(batch.batchDate || item.paidAt).slice(0, 10), name: text(item.name), amountCents: amount(item), identity: identity(item, people), project: projectKey(database, batch, collection), household: contractScope(database, batch, collection) ? text(item.householdId) : '', updatedAt: text(batch.updatedAt), paidAt: text(item.paidAt) };
        const entry = records.push(value) - 1;
        for (const key of identityKeys(value.identity)) { const full = JSON.stringify([category, period, key]); if (!index.has(full)) index.set(full, []); index.get(full).push(entry); }
      });
    };
    for (const collection of ['disbursementBatches', 'contractFeeBatches']) for (const batch of database[collection] || []) addBatch(collection, batch);
    for (const request of requests) if (request.isNew) addBatch(request.collection, request.batch);
    const matches = [];
    for (const request of requests) {
      const { collection, batch } = request;
      if (batch.isTest) continue;
      const category = categoryKey(database, batch, collection), period = periodKey(batch, collection), project = projectKey(database, batch, collection), household = contractScope(database, batch, collection);
      if (!category || !period) continue;
      const results = new Map((request.results || []).map((entry) => [text(entry.itemId), entry]));
      for (const item of batch.items || []) {
        if (results.get(text(item.id))?.status !== 'paid' || (!request.isNew && paid(batch, item))) continue;
        const person = identity(item, people), candidates = new Set();
        for (const key of identityKeys(person)) for (const entry of index.get(JSON.stringify([category, period, key])) || []) candidates.add(entry);
        for (const entry of candidates) {
          const previous = records[entry];
          if (previous.collection === collection && previous.batchId === text(batch.id)) continue;
          if (project && previous.project && project !== previous.project) continue;
          if (household && text(item.householdId) && previous.household && text(item.householdId) !== previous.household) continue;
          const basis = matchIdentity(person, previous.identity); if (!basis) continue;
          const { identity: unused, project: unusedProject, ...source } = previous;
          const categoryName = text(batch.categoryName) || text((database.disbursementCategories || []).find((entry) => entry.id === batch.categoryId)?.name) || (collection === 'contractFeeBatches' ? '承包费' : '未命名类别');
          matches.push({ collection, batchId: text(batch.id), itemId: text(item.id), name: text(item.name), category: categoryName, period: text(batch.period) || period.replace(/^year:/u, '') + ' 年', amountCents: amount(item), basis, previous: source });
        }
      }
    }
    return { matches };
  }
  const signature = (report) => JSON.stringify(report.matches.map((entry) => JSON.stringify(entry)).sort());
  function approval(report, request, reason, now = new Date().toISOString()) {
    const matches = report.matches.filter((entry) => entry.collection === request.collection && entry.batchId === text(request.batch.id));
    return matches.length ? { checkedAt: now, reason: text(reason), matches: structuredClone(matches) } : null;
  }
  function historyHtml(batch) {
    const entries = batch.duplicatePaymentReviews || [];
    return entries.length ? `<details class="cf-duplicate-audit"><summary>重复办理核对说明（${entries.length}）</summary>${entries.map((entry) => `<p><time>${escape(new Date(entry.checkedAt).toLocaleString('zh-CN', { hour12: false }))}</time> · ${escape(entry.reason)} <small>已核对 ${entry.matches?.length || 0} 条历史记录</small></p>`).join('')}</details>` : '';
  }
  function scopeHint(batch, collection) {
    return `<p class="cf-duplicate-scope">${periodKey(batch, collection) ? '保存时核对同类别、同期间的已发记录；身份线索不足的人员仍需人工复核。' : '本批次未填写发放期间，暂不能按同期间核对其他批次；可返回编辑补充。'}</p>`;
  }

  async function confirm(report, { database, reason = '', changed = false } = {}) {
    const document = root.document;
    if (!document?.createElement) throw new Error('当前环境无法显示重复办理核对，请重新打开资金发放中心');
    const overlay = document.createElement('div'); overlay.id = 'cf-duplicate-overlay'; overlay.className = 'cf-modal-overlay cf-duplicate-overlay';
    const original = document.getElementById('cf-modal-overlay'), focused = document.activeElement, previousInert = original?.inert;
    if (original) original.inert = true;
    let page = 1, sourcePage = 1, source = null, explanation = reason, settled = false;
    const money = (cents) => '¥' + (cents / 100).toFixed(2);
    const pager = (count, value, prefix) => `<div class="cf-duplicate-pager"><span>共 ${count} 条 · 第 ${value} / ${Math.max(1, Math.ceil(count / 20))} 页</span><button type="button" data-action="${prefix}-prev"${value <= 1 ? ' disabled' : ''}>上一页</button><button type="button" data-action="${prefix}-next"${value >= Math.ceil(count / 20) ? ' disabled' : ''}>下一页</button></div>`;
    function render() {
      const rows = source ? (database[source.collection] || []).find((batch) => batch.id === source.batchId)?.items || [] : report.matches;
      const current = source ? sourcePage : page;
      const tableRows = rows.slice((current - 1) * 20, current * 20).map((entry, offset) => source ? `<tr><td>${escape(entry.name)}</td><td>${escape(entry.groupName || '未分组')}</td><td>${money(amount(entry))}</td><td>${escape(({ paid: '已发放', failed: '失败', unpaid: '未发放', pending: '待发放' })[entry.paymentStatus] || '历史已完成')}</td></tr>` : `<tr><td><strong>${escape(entry.name)}</strong><small>${escape(entry.basis)}</small></td><td>${escape(entry.category)}<small>${escape(entry.period)}</small></td><td>${money(entry.amountCents)}</td><td><button type="button" data-source="${(current - 1) * 20 + offset}">${escape(entry.previous.title)} ↗</button><small>${escape(entry.previous.period)} · ${escape(entry.previous.date)} · ${escape(entry.previous.name)}</small></td><td>${money(entry.previous.amountCents)}</td></tr>`).join('');
      overlay.innerHTML = `<section class="cf-modal cf-duplicate-dialog" role="dialog" aria-modal="true" aria-labelledby="cf-duplicate-title"><header class="cf-modal-head"><h3 id="cf-duplicate-title">${source ? '原批次只读核对' : '发现同期间已发记录，请核对'}</h3><button type="button" data-action="cancel" aria-label="返回原登记页面">×</button></header><main class="cf-modal-body">${source ? `<p>原批次：${escape(source.title)} · ${escape(source.period)}；这里只查看，不修改原记录。</p>` : `<div class="cf-duplicate-notice">发现 ${report.matches.length} 条可能重复记录。请核对是否为补发、分次发放或不同人员。${changed ? '<strong> 已发记录发生变化，请重新核对本次清单。</strong>' : ''}</div>`}<div class="cf-table-wrap"><table class="cf-table"><thead><tr>${(source ? ['收款人', '组别', '原金额', '原结果'] : ['本次收款人 / 依据', '类别 / 期间', '本次金额', '原批次 / 期间 / 日期', '原已发金额']).map((label) => `<th>${label}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table></div>${pager(rows.length, current, source ? 'source' : 'review')}${source ? '' : `<label class="cf-duplicate-reason">继续登记说明<textarea id="cf-duplicate-reason" maxlength="500" placeholder="例如：本次为补发差额；或核对为不同人员">${escape(explanation)}</textarea></label><p class="cf-error" role="alert" hidden></p>`}</main><footer class="cf-modal-foot">${source ? '<button type="button" data-action="back">返回核对清单</button>' : '<button type="button" data-action="cancel">返回原登记页面</button><button type="button" class="btn btn-primary" data-action="continue">已核对，继续登记</button>'}</footer></section>`;
    }
    render(); document.body.appendChild(overlay);
    return new Promise((resolve) => {
      function finish(value) { if (settled) return; settled = true; overlay.remove(); if (original?.isConnected) original.inert = previousInert; if (focused?.isConnected) focused.focus?.(); resolve(value); }
      overlay.addEventListener('click', (event) => {
        const button = event.target.closest('button'); if (!button || button.disabled) return;
        event.preventDefault(); event.stopPropagation();
        explanation = overlay.querySelector('#cf-duplicate-reason')?.value ?? explanation;
        const action = button.dataset.action;
        if (action === 'cancel') return finish(null);
        if (action === 'continue') {
          if (!text(explanation)) { const error = overlay.querySelector('[role="alert"]'); error.textContent = '请填写本次继续登记的核对说明'; error.hidden = false; overlay.querySelector('textarea').focus(); return; }
          return finish({ reason: text(explanation) });
        }
        if (button.dataset.source !== undefined) { source = report.matches[Number(button.dataset.source)]?.previous; sourcePage = 1; }
        if (action === 'back') source = null;
        if (action === 'review-prev') page -= 1; if (action === 'review-next') page += 1;
        if (action === 'source-prev') sourcePage -= 1; if (action === 'source-next') sourcePage += 1;
        render(); overlay.querySelector('button')?.focus();
      });
      overlay.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); finish(null); }
        if (event.key === 'Tab') {
          const controls = [...overlay.querySelectorAll('button:not(:disabled), textarea')], first = controls[0], last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      });
      overlay.querySelector('button')?.focus();
    });
  }
  const api = Object.freeze({ periodKey, find, signature, approval, historyHtml, scopeHint, confirm });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.FundsDuplicateReview = api;
})(typeof window === 'undefined' ? globalThis : window);
