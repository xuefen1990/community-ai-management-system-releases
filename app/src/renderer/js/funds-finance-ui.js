'use strict';

(function expose(root) {
  const M = root.FundsFinanceLinks;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const money = value => (Number(value || 0) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const labels = { matched: '金额已对齐', partial: '部分关联', unlinked: '未关联', review: '待复核' };
  let opened = false;
  async function ownerIdentity() {
    const status = await (root.api || root.communityFoundationApi)?.getLocalAuthStatus?.();
    const account = status?.account;
    if (!status?.authenticated || !['main_account', 'unit_admin'].includes(account?.role) || String(account.mainAccountId || account.id) !== String(account.id)) throw Error('财务流水核对仅限当前工作区的实际主账号使用');
    return JSON.stringify([account.id, account.mainAccountId || account.id]);
  }
  function button(ref, label = '流水核对') {
    if (!ref?.batchId || !['disbursementBatches', 'contractFeeBatches','fundsWorkbookProjects'].includes(ref.collection)) return '';
    return `<button type="button" data-ff-batch="${esc(ref.batchId)}" data-ff-collection="${esc(ref.collection)}">${esc(label)}</button>`;
  }
  function recordHtml(row) {
    const items = M.links(row), history = row.fundsReconciliation?.history || [];
    if (!items.length && !history.length) return '';
    return `<section class="ff-record"><h3>发放批次关联</h3><p>人工关联用于核对，收支金额与发放结果保持原值。</p>${items.map(link => `<article><div><strong>${esc(link.batchTitle || '发放批次')}</strong><small>${esc(link.period)} · 已分配 ¥${money(link.amountCents)}</small><small>${esc(link.reason)}</small><small class="${link.financeBasis !== M.financeBasis(row) ? 'ff-warning' : ''}">${link.financeBasis !== M.financeBasis(row) ? '流水已变化，待复核' : '打开核对可查看批次与流水的最新状态'}</small></div>${button(link, '查看 / 核对')}</article>`).join('') || '<p>当前无有效关联，历史记录仍保留。</p>'}${history.length ? `<details><summary>关联与解除历史（${history.length}${history.length > 20 ? '，显示最近20条' : ''}）</summary>${history.slice(-20).reverse().map(item => `<p>${esc(new Date(item.at).toLocaleString('zh-CN', { hour12: false }))} · ${esc(({ link: '关联', reconfirm: '重新核对', unlink: '解除' })[item.action] || item.action)} · ¥${money((item.after || item.before)?.amountCents)}<br>${esc(item.reason)} ${button(item.after || item.before, '查看批次核对')}</p>`).join('')}</details>` : ''}</section>`;
  }
  async function open(ref) {
    if (opened) return false;
    opened = true;
    const api = root.communityFoundationApi;
    let identity, database;
    try {
      identity = await ownerIdentity();
      if (!api?.readDb || !api?.writeDb) throw Error('当前连接无法进行流水核对，请重新打开资金发放中心');
      database = await api.readDb();
      if (identity !== await ownerIdentity()) throw Error('账号已变化，请重新打开');
      M.batchFor(database, ref); // Validate the source before showing financial data.
    } catch (error) { opened = false; throw error; }
    const document = root.document, focused = document.activeElement;
    const overlay = document.createElement('div'); overlay.className = 'ff-overlay'; overlay.id = 'ff-overlay';
    const siblings = [...document.body.children].map(node => [node, node.inert]);
    siblings.forEach(([node]) => { node.inert = true; });
    document.body.appendChild(overlay);
    let changed = false, busy = false, error = '', message = '', page = 1, historyPage = 1, historyOpen = false, query = '', from = '', to = '', selected = '', value = '', reason = '', intent = 'link';
    function capture() {
      historyOpen = overlay.querySelector('[data-ff-history]')?.open ?? historyOpen;
      query = overlay.querySelector('[name="query"]')?.value ?? query;
      from = overlay.querySelector('[name="from"]')?.value ?? from; to = overlay.querySelector('[name="to"]')?.value ?? to;
      value = overlay.querySelector('[name="amount"]')?.value ?? value; reason = overlay.querySelector('[name="reason"]')?.value ?? reason;
    }
    const rowById = id => M.financeRows(database).find(row => String(row.id) === id);
    function choose(id, mode = 'link') {
      selected = id; intent = mode;
      const row = rowById(id), existing = M.links(row).find(link => link.collection === ref.collection && String(link.batchId) === String(ref.batchId));
      const maximum = Math.min(M.summary(database, ref).remainingCents + (existing?.amountCents || 0), (M.cents(row) || 0) - M.allocated(row) + (existing?.amountCents || 0));
      value = ((existing?.amountCents || Math.max(0, maximum)) / 100).toFixed(2); reason = ''; error = ''; message = '';
    }
    function render() {
      const batch = M.batchFor(database, ref), totals = M.summary(database, ref);
      const matches = M.financeRows(database).filter(row => M.expense(row) && (!from || (row.recordDate || row.date || '') >= from) && (!to || (row.recordDate || row.date || '') <= to) && [row.summary, row.counterparty, row.counterpartyName, row.counterpartyAccount, row.bankTransactionNo, row.transactionInfo].join(' ').toLowerCase().includes(query.toLowerCase())).sort((a, b) => String(b.recordDate || b.date).localeCompare(String(a.recordDate || a.date)));
      const pages = Math.max(1, Math.ceil(matches.length / 20)); page = Math.max(1, Math.min(page, pages));
      const history = M.batchHistory(database, ref), historyPages = Math.max(1, Math.ceil(history.length / 20));
      historyPage = Math.max(1, Math.min(historyPage, historyPages));
      const historyHtml = history.length ? `<details data-ff-history${historyOpen ? ' open' : ''}><summary>关联与解除历史（${history.length}）</summary>${history.slice((historyPage-1)*20,historyPage*20).map(event=>`<p><strong>${esc(({link:'关联',reconfirm:'重新核对',unlink:'解除'})[event.action] || event.action)}</strong> · ${esc(new Date(event.at).toLocaleString('zh-CN',{hour12:false}))} · ${esc(event.summary)}${event.deleted ? '（流水已删除）' : ''} · ¥${money((event.after || event.before)?.amountCents)}<br>${esc(event.reason)}</p>`).join('')}<div class="ff-pager"><span>第 ${historyPage} / ${historyPages} 页</span><button type="button" data-ff-action="history-prev"${historyPage===1?' disabled':''}>上一页</button><button type="button" data-ff-action="history-next"${historyPage===historyPages?' disabled':''}>下一页</button></div></details>` : '';
      const selectedRow = rowById(selected);
      overlay.innerHTML = `<section class="ff-dialog" role="dialog" aria-modal="true" aria-labelledby="ff-title"><header><div><small>资金发放 × 财务收支</small><h2 id="ff-title">${esc(batch?.title || batch?.contractName || batch?.categoryName || '历史批次')} · 流水核对</h2><p>${esc(batch?.period || batch?.batchDate || '原批次已删除')} · <span class="ff-status ${totals.status}">${labels[totals.status]}</span></p></div><button type="button" data-ff-action="close" aria-label="关闭流水核对">×</button></header><div class="ff-body"><div class="ff-metrics"><div>批次已发<strong>¥${money(totals.paidCents)}</strong></div><div>已确认关联<strong>¥${money(totals.confirmedCents)}</strong></div><div>尚差金额<strong>¥${money(totals.differenceCents)}</strong></div></div><p class="ff-hint">仅关联已有支出，不新增收支、不修改发放结果。待复核关联仍占额度，需重新核对或明确解除。</p><section class="ff-existing"><h3>已分配流水（${totals.entries.length}）</h3>${totals.entries.map(({ row, link, issue }) => `<article><div><strong>${esc(row.summary || '历史流水')}</strong><small>${esc(row.recordDate || row.date)} · 已分配 ¥${money(link.amountCents)} · 原金额 ¥${money(M.cents(row))}</small><small class="${issue ? 'ff-warning' : ''}">${esc(issue || '核对依据未变化')} · ${esc(link.reason)}</small></div><div>${M.expense(row) && batch ? `<button type="button" data-ff-edit="${esc(row.id)}">重新核对</button>` : ''}<button type="button" data-ff-remove="${esc(row.id)}">解除</button></div></article>`).join('') || '<p class="ff-hint">尚未关联支出流水。</p>'}${historyHtml}</section><section><h3>选择支出流水</h3><div class="ff-filters"><input name="query" aria-label="搜索支出流水" placeholder="摘要、对方户名、账号或流水号" value="${esc(query)}"><label>从 <input name="from" type="date" aria-label="流水起始日期" value="${esc(from)}"></label><label>至 <input name="to" type="date" aria-label="流水结束日期" value="${esc(to)}"></label><button type="button" data-ff-action="search">查询</button><button type="button" data-ff-action="reset">清除</button></div><div class="ff-table-wrap"><table><thead><tr><th>选择</th><th>日期 / 摘要</th><th>对方 / 来源</th><th>支出金额</th><th>剩余可分配</th></tr></thead><tbody>${matches.slice((page - 1) * 20, page * 20).map(row => `<tr><td><input type="radio" name="finance" aria-label="选择${esc(row.summary)}" value="${esc(row.id)}"${String(row.id) === selected && intent === 'link' ? ' checked' : ''}></td><td><strong>${esc(row.summary)}</strong><small>${esc(row.recordDate || row.date)}</small></td><td>${esc(row.counterparty || row.counterpartyName || '未填对方户名')}<small>${esc(row.counterpartyAccount || '未填账号')} · ${row.importBatchId || row.source === 'excel' ? '导入台账' : '手工 / 历史台账'}</small></td><td>¥${money(M.cents(row))}</td><td>¥${money((M.cents(row) || 0) - M.allocated(row))}</td></tr>`).join('') || '<tr><td colspan="5">没有符合条件的支出流水。可调整查询范围，或先在财务收支中登记。</td></tr>'}</tbody></table></div><div class="ff-pager"><span>共 ${matches.length} 条 · 第 ${page} / ${pages} 页</span><button type="button" data-ff-action="prev"${page === 1 ? ' disabled' : ''}>上一页</button><button type="button" data-ff-action="next"${page === pages ? ' disabled' : ''}>下一页</button></div></section></div><footer><div class="ff-selected">${selectedRow ? `<strong>${intent === 'unlink' ? '解除关联：' : '核对流水：'}${esc(selectedRow.summary || selectedRow.id)}</strong>` : '请先选择要关联的支出流水'}${selectedRow && intent === 'link' ? `<label>本次分配（元）<input name="amount" inputmode="decimal" aria-label="本次分配金额" value="${esc(value)}"></label>` : ''}</div><label class="ff-reason">${intent === 'unlink' ? '解除说明' : '核对说明'}<input name="reason" maxlength="500" placeholder="填写核对依据；解除时说明原因" value="${esc(reason)}"></label><p class="ff-error" role="alert">${esc(error)}</p><p class="ff-message" role="status">${esc(message)}</p><div class="ff-actions"><button type="button" data-ff-action="refresh">重新读取</button><button type="button" data-ff-action="close">关闭</button><button type="button" class="ff-primary" data-ff-action="save"${!selectedRow ? ' disabled' : ''}>${intent === 'unlink' ? '确认解除' : '确认关联 / 复核'}</button></div></footer></section>`;
    }
    render(); overlay.querySelector('[data-ff-action="close"]').focus();
    return new Promise(resolve => {
      function close() { if (busy) return; overlay.remove(); opened = false; siblings.forEach(([node, inert]) => { if (node.isConnected) node.inert = inert; }); if (focused?.isConnected) focused.focus?.(); resolve(changed); }
      async function save() {
        capture(); const selectedBefore = rowById(selected), batchBefore = M.batchFor(database, ref);
        if (!reason.trim()) { error = '请填写本次核对或解除说明'; render(); overlay.querySelector('[name="reason"]').focus(); return; }
        busy = true; overlay.querySelectorAll('button,input').forEach(node => { node.disabled = true; });
        try {
          if (identity !== await ownerIdentity()) throw Error('账号已切换，请关闭后重新进入');
          const latest = await api.readDb(), row = M.financeRows(latest).find(item => String(item.id) === selected);
          if (identity !== await ownerIdentity()) throw Error('账号已切换，请关闭后重新进入');
          if (!row || M.financeBasis(row) !== M.financeBasis(selectedBefore) || JSON.stringify(row.fundsReconciliation) !== JSON.stringify(selectedBefore.fundsReconciliation) || M.batchBasis(M.batchFor(latest, ref)) !== M.batchBasis(batchBefore)) throw Error('流水或批次已变化，请先点“重新读取”再核对；本次未保存');
          const before = structuredClone(latest);
          if (intent === 'unlink') M.removeLink(latest, ref, selected, reason);
          else M.setLink(latest, ref, selected, M.parseMoney(value), reason);
          M.assertTransition(before, latest);
          const result = await api.writeDb(latest); if (!result?.ok) throw Error(result?.error || '保存失败');
          database = latest; changed = true; error = ''; message = intent === 'unlink' ? '已解除，原关联与说明保留在历史中' : '已保存关联，原收支和发放结果保持不变'; selected = ''; value = ''; reason = ''; intent = 'link';
        } catch (exception) { error = exception.message; message = ''; }
        finally { busy = false; render(); }
      }
      overlay.addEventListener('change', event => { if (event.target.name !== 'finance' || busy) return; capture(); choose(event.target.value); render(); overlay.querySelector('[name="amount"]')?.focus(); });
      overlay.addEventListener('click', async event => {
        const node = event.target.closest('button'); if (!node || busy || node.disabled) return; event.preventDefault(); event.stopPropagation(); capture();
        const action = node.dataset.ffAction;
        if (action === 'close') return close();
        if (action === 'save') return save();
        if (node.dataset.ffEdit || node.dataset.ffRemove) { choose(node.dataset.ffEdit || node.dataset.ffRemove, node.dataset.ffRemove ? 'unlink' : 'link'); render(); overlay.querySelector('[name="reason"]')?.focus(); return; }
        if (action === 'search') { if (from && to && from > to) { error = '起始日期不能晚于结束日期'; } else { page = 1; error = ''; } }
        if (action === 'reset') { query = ''; from = ''; to = ''; page = 1; error = ''; }
        if (action === 'prev') page--; if (action === 'next') page++;
        if (action === 'history-prev') historyPage--; if (action === 'history-next') historyPage++;
        if (action === 'refresh') {
          busy = true;
          try { if (identity !== await ownerIdentity()) throw Error('账号已切换，请重新进入'); database = await api.readDb(); if (identity !== await ownerIdentity()) throw Error('账号已切换，请重新进入'); error = ''; message = '已读取最新资料，请重新核对金额和说明'; }
          catch (exception) { error = exception.message; }
          finally { busy = false; }
        }
        render();
      });
      overlay.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key === 'Enter' && ['query', 'from', 'to'].includes(event.target.name)) { event.preventDefault(); overlay.querySelector('[data-ff-action="search"]').click(); }
        if (event.key === 'Tab') {
          const controls = [...overlay.querySelectorAll('button:not(:disabled),input:not(:disabled)')], first = controls[0], last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      });
    });
  }
  root.FundsFinanceUI = Object.freeze({ open, ownerIdentity, button, recordHtml, labels });
})(window);
