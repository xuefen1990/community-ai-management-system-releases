(function () {
  'use strict';
  const api = window.api;
  const presentation = window.CommunityFinancePresentation;
  const reviewModel = window.CommunityFinanceImportReview;
  const chartGroups = window.CommunityFinanceChartGroups;
  const defaultPeriod = window.CommunityFinanceDefaultPeriod;
  const income = [...reviewModel.categories.income], expense = [...reviewModel.categories.expense];
  const categories = { income, expense };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const money = cents => (Number(cents || 0) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const today = () => new Date().toLocaleDateString('sv-SE');
  const dateShift = (year, month, day) => new Date(year, month, day).toLocaleDateString('sv-SE');
  const state = { host: null, mode: 'ledger', records: [], report: null, allReport: null, periodMode: 'all', loadError: '', startDate: '', endDate: '', search: '', type: '',
    chartMode: 'auto', chartSelection: null, chartMonth: '', chartCategory: '', categoryType: '', refinement: null, refinementError: '', refinementBusy: false, canRefine: false, accountBalance: null, balanceError: '', balanceCutoff: '', canSetBalance: false, openingForm: null, openingError: '', ledgerPage: 0, pageSize: 20, chartType: 'expense', selectedIds: new Set(), form: null, formError: '', workbook: null, sheets: [], selectedSheets: new Set(), rows: [], selectedRows: new Set(),
    totalAcknowledgements: {}, importIntegrity: null, importPending: 0, importUncertain: 0, importError: '', importBusy: false, importStatus: '', importPage: 0, detailsOpen: false, editingKey: '', importBatchId: '', narrative: '', deepNarrative: '', narrativeRevision: '', deepRevision: '', narrativeError: '', narrativeBusy: false, narrativeBusyMode: '', busy: false, message: '' };
  let messageTimer, composing = false, pendingRender = false;
  let charts = [], resizeObserver, loadSequence = 0, narrativeGeneration = 0;
  state.datesDirty = false; state.balanceReview = null; state.reviewPage = 0; state.reviewReturn = false; state.orderRows = [];
  Object.assign(state, {tab:'ledger',categoryFilter:'',counterpartyFilter:'',amountMin:'',amountMax:'',balanceFilter:'',batchFilter:'',preferences:presentation.preferences(),preferenceKey:'',columnSettings:false,columnDraft:null,detailId:'',batches:[],batchError:'',batchBusy:false,batchLoaded:false,batchPage:0,batchId:'',auditPage:0});
  let batchSequence=0;
  function rememberPreferences(){state.preferences=presentation.preferences({...state.preferences,pageSize:state.pageSize});try{window.localStorage?.setItem(state.preferenceKey,JSON.stringify(state.preferences));}catch{}}
  function resetExtraFilters(){state.categoryFilter='';state.counterpartyFilter='';state.amountMin='';state.amountMax='';state.balanceFilter='';state.batchFilter='';}
  function extraResult(rows){return presentation.filterRecords(rows,{category:state.categoryFilter,counterparty:state.counterpartyFilter,minimum:state.amountMin,maximum:state.amountMax,balanceStatus:state.balanceFilter,batchId:state.batchFilter});}
  function navigation(){return `<nav class="fin-nav" aria-label="财务功能">${[['ledger','收支明细'],['analysis','统计分析'],['batches','导入记录'],['balance','余额核对']].map(([key,label])=>`<button data-fin-tab="${key}" class="${state.tab===key?'active':''}" aria-pressed="${state.tab===key}">${label}${key==='balance'&&state.balanceReview?.pendingCount?` <span>${state.balanceReview.pendingCount}</span>`:''}</button>`).join('')}</nav>`;}
  async function loadBatches(){const generation=++batchSequence,identity=state.preferenceKey;state.batchBusy=true;state.batchError='';render();try{if(!api.readFoundationWorkspace)throw new Error('当前连接未提供导入记录，请重新连接主电脑');const result=await api.readFoundationWorkspace();if(generation!==batchSequence||identity!==state.preferenceKey)return;if(result?.ok===false||!result?.database)throw new Error(result?.error?.message||'无法读取当前账号的导入记录');state.batches=(result.database.financeImportBatches||[]).slice().sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));state.batchLoaded=true;}catch(error){if(generation===batchSequence&&identity===state.preferenceKey)state.batchError=error.message;}finally{if(generation===batchSequence&&identity===state.preferenceKey){state.batchBusy=false;if(state.mode==='ledger'&&(state.tab==='batches'||state.detailId)){render();if(state.detailId)state.host.querySelector?.('[data-action="close-detail"]')?.focus?.();}}}}
  function selectTab(tab){if(!['ledger','analysis','batches','balance'].includes(tab))return;state.mode='ledger';state.tab=tab;state.detailId='';render();if(tab==='batches'&&!state.batchLoaded&&!state.batchBusy)void loadBatches();}
  function clearDetail(){state.detailId='';render();state.host.querySelector?.(`[data-detail-id="${CSS.escape(state.lastDetailId||'')}"]`)?.focus?.();}
  function openDetail(id){state.detailId=String(id);state.lastDetailId=String(id);render();if(!state.batchLoaded&&!state.batchBusy&&state.records.find(r=>String(r.id)===String(id))?.importBatchId)void loadBatches();state.host.querySelector?.('[data-action="close-detail"]')?.focus?.();}
  function readonlyDetail(){const row=state.records.find(r=>String(r.id)===state.detailId);if(!row)return '';const batch=state.batches.find(b=>String(b.id)===String(row.importBatchId));const evidence=batch?.sourceAudit?.balanceRows?.find(r=>(r.sheetName||r.sourceSheetName)===row.sourceSheetName&&Number(r.sourceRowNumber)===Number(row.sourceRowNumber));const sameCategory=evidence?.category===row.category&&evidence?.categorySource===row.categorySource;const cls=presentation.classification(sameCategory?{...evidence,...row}:row);const text=(label,value)=>`<div class="fin-detail-field"><dt>${label}</dt><dd>${esc(value??'—')||'—'}</dd></div>`;const currency=value=>Number.isSafeInteger(value)?'¥ '+money(value):'未提供';return `<div class="fin-detail-backdrop" data-action="close-detail"></div><aside class="fin-detail-panel" role="dialog" aria-modal="true" aria-label="收支记录详情" tabindex="-1"><header><div><small>只读查看 · 收支档案</small><h2>${esc(row.summary||'收支详情')}</h2></div><button data-action="close-detail" aria-label="关闭收支详情">×</button></header><div class="fin-detail-content"><div class="fin-detail-amount ${(row.recordType||row.type)==='income'?'fin-income-amount':'fin-expense-amount'}">${(row.recordType||row.type)==='income'?'+':'−'} ¥ ${money(row.amountCents??Math.round(Number(row.amount||0)*100))}<span>${esc(row.recordDate||row.date)} · ${(row.recordType||row.type)==='income'?'收入':'支出'}</span></div><h3>交易信息</h3><dl>${text('科目',row.category)}${text('对方户名',row.counterparty)}${text('对方账号',row.counterpartyAccount)}${text('交易信息',row.transactionInfo)}${text('交易时间',row.transactionTime)}${text('交易流水号',row.bankTransactionNo)}${text('经办人',row.handler)}${text('凭证号',row.voucherNo||row.voucherNumber)}${text('附件说明',row.attachmentNote)}${text('备注',row.remarks)}</dl>${window.FundsFinanceUI?.recordHtml(row) || ''}<h3>余额核对</h3><dl>${text('账面计算余额',currency(row.calculatedBalanceCents))}${text('银行原表余额',currency(row.sourceBalanceCents))}${text('导入时原始余额',currency(row.originalSourceBalanceCents??row.sourceBalanceCents))}${text('差额（计算 − 原表）',currency(row.balanceDifferenceCents))}${text('核对状态',balanceLabels[row.balanceStatus]||'未核对')}${row.balanceReason?text('说明',row.balanceReason):''}</dl><h3>分类依据</h3><span class="fin-category-source" data-tone="${esc(cls.tone)}">${esc(cls.label)}</span><p>${esc(cls.description)}</p><h3>原表来源</h3><dl>${text('来源',row.importBatchId||row.source==='excel'?'Excel 导入':'手工或历史登记')}${text('文件',row.sourceFileName)}${text('工作表',row.sourceSheetName)}${text('原表行',row.sourceRowNumber)}${text('登记时间',row.createdAt||row.created_at)}${text('修改时间',row.updatedAt||row.updated_at)}</dl>${Array.isArray(row.sourceRaw)&&row.sourceRaw.length?`<details><summary>查看保留的原始行</summary><p>${esc(row.sourceRaw.map(v=>v??'').join(' ｜ '))}</p></details>`:'<p class="fin-hint">此记录未保留原始行内容。</p>'}</div><footer><button data-action="close-detail">关闭</button>${state.canRefine?`<button class="primary" data-detail-edit="${esc(row.id)}">编辑这条记录</button>`:''}</footer></aside>`;}
  function columnSettings(){if(!state.columnSettings)return '';const pref=state.columnDraft||state.preferences;return `<section class="fin-column-settings"><div class="fin-panel-title"><h3>列显示与宽度</h3><button data-action="close-columns">收起</button></div><p class="fin-hint">基本字段保留；其他列按需显示。宽度和每页条数保存在当前账号的本机偏好中。Excel 导出字段可在导出时选择。</p><div class="fin-column-grid">${presentation.columns.map(c=>`<label><span><input type="checkbox" data-column-visible="${c.key}" ${pref.visible.includes(c.key)?'checked':''} ${c.required?'disabled':''}>${c.label}</span><span>宽度 <input type="number" aria-label="${c.label}列宽" data-column-width="${c.key}" min="80" max="480" value="${pref.widths[c.key]}" ${c.key==='date'?'disabled':''}> px</span></label>`).join('')}</div><div class="fin-inline"><button data-action="reset-columns">恢复默认列</button><button class="primary" data-action="apply-columns">应用设置</button></div></section>`;}
  function batchesView(){const pages=Math.max(1,Math.ceil(state.batches.length/20));state.batchPage=Math.min(state.batchPage,pages-1);const selected=state.batches.find(b=>String(b.id)===state.batchId);const audit=selected?presentation.batchAudit(selected):[],auditPages=Math.max(1,Math.ceil(audit.length/20));state.auditPage=Math.min(state.auditPage,auditPages-1);return `<section class="fin-panel"><div class="fin-panel-title"><div><h2>导入记录</h2><p class="fin-hint">查看整批导入结果与保留的核对依据，覆盖全部历史日期。</p></div><button data-action="reload-batches" ${state.batchBusy?'disabled':''}>刷新记录</button></div>${state.batchBusy?'<p role="status">正在读取导入记录…</p>':state.batchError?`<p class="fin-error" role="alert">${esc(state.batchError)}</p>`:`<div class="fin-table-wrap"><table><thead><tr><th>文件 / 时间</th><th>导入时笔数</th><th>当前保留</th><th>收入（元）</th><th>支出（元）</th><th>已入账跳过</th><th>操作</th></tr></thead><tbody>${state.batches.slice(state.batchPage*20,(state.batchPage+1)*20).map(b=>`<tr><td>${esc(b.fileName||'历史导入')}<small>${esc(b.createdAt||'时间未记录')}</small></td><td>${Number.isSafeInteger(b.count)?b.count:'—'}</td><td>${state.records.filter(r=>String(r.importBatchId)===String(b.id)).length}</td><td>${Number.isSafeInteger(b.incomeCents)?money(b.incomeCents):'—'}</td><td>${Number.isSafeInteger(b.expenseCents)?money(b.expenseCents):'—'}</td><td>${Number.isSafeInteger(b.alreadyImportedCount)?b.alreadyImportedCount:'—'}</td><td><button data-batch-records="${esc(b.id)}">查看本批明细</button><button data-batch-audit="${esc(b.id)}">核对依据</button></td></tr>`).join('')||'<tr><td colspan="7" class="fin-empty">暂无导入批次记录；手工和未记录批次的历史收支仍可在明细查看。</td></tr>'}</tbody></table></div><div class="fin-pages"><span>共 ${state.batches.length} 批 · 第 ${state.batchPage+1} / ${pages} 页</span><button data-action="previous-batch-page" ${state.batchPage===0?'disabled':''}>上一页</button><button data-action="next-batch-page" ${state.batchPage>=pages-1?'disabled':''}>下一页</button></div>`}</section>${selected?`<section class="fin-panel"><div class="fin-panel-title"><h2>${esc(selected.fileName||'历史批次')} · 核对依据</h2><button data-action="close-batch-audit">关闭核对依据</button></div><p class="fin-hint">以下为导入时保存的处理决定，不会重新写入或修改账本。</p><div class="fin-table-wrap"><table><thead><tr><th>原表位置</th><th>处理决定</th><th>保留的说明</th></tr></thead><tbody>${audit.slice(state.auditPage*20,(state.auditPage+1)*20).map(a=>`<tr><td>${esc(a.position)}</td><td>${esc(a.status)}</td><td>${esc(a.reason)}</td></tr>`).join('')||'<tr><td colspan="3" class="fin-empty">此历史批次没有保留逐行核对说明。</td></tr>'}</tbody></table></div><div class="fin-pages"><span>共 ${audit.length} 行 · ${state.auditPage+1} / ${auditPages} 页</span><button data-action="previous-audit-page" ${!state.auditPage?'disabled':''}>上一页</button><button data-action="next-audit-page" ${state.auditPage>=auditPages-1?'disabled':''}>下一页</button></div></section>`:''}`;}

  function clearNarratives() { narrativeGeneration++; state.narrative = ''; state.deepNarrative = ''; state.narrativeRevision = ''; state.deepRevision = ''; state.narrativeError = ''; state.narrativeBusy = false; state.narrativeBusyMode = ''; }
  function clearNarrativeDisplay() { clearNarratives(); const panel = state.host?.querySelector?.('[data-narrative-panel]'); if (panel) { for (const node of panel.querySelectorAll('[data-narrative-content]')) node.innerHTML = ''; } }
  function notify(message, type = 'success') {
    clearTimeout(messageTimer); state.message = message; state.messageType = type; render();
    messageTimer = setTimeout(() => { state.message = ''; render(); }, 6000);
  }
  async function request(method, path, body) {
    const response = await api.businessRequest({ method, path: `/api/v3${path}`, body });
    if (!response?.ok) throw new Error(response?.error?.message || '操作失败');
    return response.data;
  }
  function setPreset(preset) {
    const now = new Date(), y = now.getFullYear(), m = now.getMonth();
    if (preset === 'last') { state.startDate = dateShift(y, m - 1, 1); state.endDate = dateShift(y, m, 0); }
    else if (preset === 'year') { state.startDate = dateShift(y, 0, 1); state.endDate = dateShift(y, 11, 31); }
    else { state.startDate = dateShift(y, m, 1); state.endDate = dateShift(y, m + 1, 0); }
  }
  function resetDateFilters() {
    if (state.chartMonth || state.chartCategory) state.type = '';
    state.chartMonth = ''; state.chartCategory = ''; state.chartSelection = null; state.categoryType = '';
    state.ledgerPage = 0; state.selectedIds.clear();
  }
  async function readCompleteLedger() {
    const first = await request('GET', '/finance-records?limit=100000');
    let items = [...(first.items || [])];
    while (items.length < first.total) {
      const next = await request('GET', `/finance-records?limit=100000&offset=${items.length}`);
      if (!next.items?.length || next.total !== first.total || next.revision !== first.revision) throw new Error('台账读取期间已变化，请刷新后重试');
      items = items.concat(next.items);
    }
    return items;
  }
  async function load() {
    const sequence = ++loadSequence;
    const previousPeriod = `${state.report?.startDate}/${state.report?.endDate}`;
    state.loadError = '';
    if (state.periodMode === 'manual' && (!defaultPeriod.validDate(state.startDate) || !defaultPeriod.validDate(state.endDate) || state.startDate > state.endDate)) {
      state.busy = false; state.loadError = '请选择有效的起止日期，结束日期不能早于开始日期'; render(); return;
    }
    state.busy = true; render();
    try {
      const [catalog, balanceReview] = await Promise.all([
        request('GET', '/finance-categories'), request('GET', '/finance-balance-review'),
      ]);
      const ledger = balanceReview?.includesFullLedger && Array.isArray(balanceReview.items) ? balanceReview.items : await readCompleteLedger();
      if (sequence !== loadSequence) return;
      state.records = ledger; state.balanceReview = balanceReview;
      if (state.periodMode === 'all') {
        Object.assign(state, defaultPeriod.allHistory(state.records, today()));
        state.balanceCutoff = today();
      }
      if (catalog?.categories) { categories.income = catalog.categories.income; categories.expense = catalog.categories.expense; }
      const [report, balance] = await Promise.all([
        request('GET', `/finance-analysis?startDate=${state.startDate}&endDate=${state.endDate}`),
        request('GET', `/finance-account-balance?asOfDate=${state.balanceCutoff || today()}`).then(data => ({data}), error => ({error})),
      ]);
      if (sequence !== loadSequence) return;
      state.report = report; state.datesDirty = false;
      state.accountBalance = balance.data || null; state.balanceError = balance.error?.message || '';
      if (previousPeriod !== `${report.startDate}/${report.endDate}`) { clearNarratives(); resetDateFilters(); }
      state.narrativeError = ''; state.ledgerPage = 0; state.selectedIds.clear();
      if (window.dispatchEvent && typeof Event === 'function') window.dispatchEvent(new Event('community-finance-changed'));
    } catch (error) { if (sequence === loadSequence) state.loadError = error.message; }
    finally { if (sequence === loadSequence) { state.busy = false; render(); } }
  }
  const visible = () => extraResult((state.report?.records || []).filter(row => {
    const type = row.recordType || row.type;
    const word = `${row.summary || ''} ${row.category || ''} ${row.voucherNo || ''} ${row.counterparty || ''} ${row.counterpartyAccount || ''} ${row.transactionInfo || ''} ${row.bankTransactionNo || ''}`.toLowerCase();
    const query = state.search.normalize('NFKC').trim().toLowerCase();
    const amountQuery = query.replace(/[,，\s￥¥]/gu, '').replace(/元$/u, '');
    const cents = row.amountCents ?? Math.round(Number(row.amount || 0) * 100);
    const amountMatches = /^\d+(?:\.\d{1,2})?$/u.test(amountQuery) && Number.isSafeInteger(cents)
      && [String(cents / 100), (cents / 100).toFixed(2)].some(value => value.includes(amountQuery));
    return (!state.chartMonth || String(row.recordDate || row.date).startsWith(state.chartMonth)) && (!state.chartCategory || (state.chartSelection?.grouped ? chartGroups.groupFor(type, row.category, row.summary) === state.chartCategory : state.chartSelection?.categories?.includes(row.category) || row.category === state.chartCategory)) && (!state.type || state.type === type) && (!query || word.includes(query) || amountMatches);
  })).rows;
  const options = (type, selected) => (categories[type] || []).map(value => `<option value="${esc(value)}" ${selected === value ? 'selected' : ''}>${esc(value)}</option>`).join('');
  const toolbar = () => `<div class="fin-head"><div><h1>财务收支</h1><p>查询、核对和导出收支台账</p></div><div class="fin-head-actions"><button data-action="reload">刷新</button>${state.canExport ? '<button data-action="export">导出</button>' : ''}<button data-action="import">导入 Excel</button><button class="primary" data-action="add">新增收支</button></div></div>`;

  function exportPanel() {
    const draft = state.exportDraft;
    if (!draft) return '';
    const pdf = draft.format === 'pdf';
    return `<section class="fin-panel fin-export-panel" aria-labelledby="finance-export-heading">
      <div class="fin-panel-title"><h2 id="finance-export-heading">导出财务收支</h2><button data-action="close-export" ${draft.busy ? 'disabled' : ''}>关闭</button></div>
      <fieldset ${draft.busy ? 'disabled' : ''}>
        <div class="fin-export-options">
          <label>导出范围 <select data-export-option="scope"><option value="filtered" ${draft.scope === 'filtered' ? 'selected' : ''}>当前筛选结果</option><option value="all" ${draft.scope === 'all' ? 'selected' : ''}>全部收支</option><option value="range" ${draft.scope === 'range' ? 'selected' : ''}>指定时间段</option></select></label>
          <label>文件格式 <select data-export-option="format"><option value="xlsx" ${pdf ? '' : 'selected'}>Excel（.xlsx）</option><option value="pdf" ${pdf ? 'selected' : ''}>PDF（A4 横向）</option></select></label>
          ${draft.scope === 'range' ? `<label>开始日期 <input type="date" data-export-option="startDate" value="${esc(draft.startDate)}"></label><label>结束日期 <input type="date" data-export-option="endDate" value="${esc(draft.endDate)}"></label>` : ''}
        </div>
        ${pdf ? '<p class="fin-hint">PDF 包含日期、类型、科目、摘要、金额、余额、对方户名和凭证号。</p>' : `
          <div class="fin-export-field-title"><strong>Excel 字段</strong><button data-action="select-export-fields">全选</button><button data-action="clear-export-fields">清空</button></div>
          <div class="fin-export-fields">${presentation.exportColumns.map(({ key, label }) => `<label><input type="checkbox" data-export-field="${key}" ${draft.fields.has(key) ? 'checked' : ''}>${label}</label>`).join('')}</div>`}
        <div class="fin-inline"><button class="primary" data-action="save-export">${draft.busy ? '处理中…' : pdf ? '保存 PDF' : '保存 Excel'}</button>${pdf ? '<button data-action="print-export">打印</button>' : ''}</div>
      </fieldset>
      ${draft.error ? `<p class="fin-error" role="alert">${esc(draft.error)}</p>` : ''}
    </section>`;
  }

  async function submitExport(print) {
    const draft = state.exportDraft;
    if (!draft || draft.busy || !state.canExport) return;
    const input = { scope: draft.scope, format: draft.format };
    if (print) input.print = true;
    if (draft.format === 'xlsx') input.fields = [...draft.fields];
    draft.error = '';
    if (draft.scope === 'filtered') {
      draft.error = state.datesDirty ? '请先查询已修改的日期范围' : state.busy || state.loadError ? '请先刷新并确认当前筛选结果' : extraResult([]).error;
      if (!draft.error) {
        input.ids = visible().map(row => row.id);
        if (!input.ids.length) draft.error = '当前筛选没有可导出的收支记录';
      }
    } else if (draft.scope === 'range') {
      input.startDate = draft.startDate; input.endDate = draft.endDate;
      if (!defaultPeriod.validDate(input.startDate) || !defaultPeriod.validDate(input.endDate) || input.startDate > input.endDate) draft.error = '请选择有效的起止日期';
    }
    if (!draft.error && input.fields?.length === 0) draft.error = '请至少选择一个 Excel 字段';
    if (draft.error) return render();
    draft.busy = true; render();
    try {
      const result = await api.exportFinanceRecords(input);
      if (state.exportDraft !== draft || result.canceled) return;
      state.exportDraft = null;
      notify(print ? '已提交打印' : `已导出 ${draft.format === 'pdf' ? 'PDF' : 'Excel'}`);
    } catch (error) {
      draft.error = error.message;
    } finally {
      draft.busy = false;
      if (state.exportDraft === draft) render();
    }
  }
  function pageRows() {
    const rows = visible(), pages = Math.max(1, Math.ceil(rows.length / state.pageSize));
    state.ledgerPage = Math.max(0, Math.min(state.ledgerPage, pages - 1));
    return { rows, pages, items: rows.slice(state.ledgerPage * state.pageSize, (state.ledgerPage + 1) * state.pageSize) };
  }
  function pageNumbers(pages) {
    const current = state.ledgerPage + 1;
    const numbers = pages <= 7 ? Array.from({ length: pages }, (_, i) => i + 1) : [...new Set([1, pages, ...Array.from({ length: 5 }, (_, i) => current - 2 + i).filter(value => value >= 1 && value <= pages)])].sort((a, b) => a - b);
    return numbers.map((value, index) => `${index && value - numbers[index - 1] > 1 ? '<span class="fin-page-gap">…</span>' : ''}<button data-ledger-page="${value}" ${value === current ? 'class="active" aria-current="page"' : ''}>${value}</button>`).join('');
  }
  function ledgerResults() {
    const { rows, pages, items } = pageRows();
    const totals = { income: 0, expense: 0 };
    for (const row of rows) {
      const type = row.recordType || row.type;
      const amount = Number.isSafeInteger(row.amountCents) ? row.amountCents : Math.round(Number(row.amount || 0) * 100);
      if (['income', 'expense'].includes(type) && Number.isSafeInteger(amount) && amount >= 0) totals[type] += amount;
    }
    if(extraResult([]).error)return `<p role="alert" class="fin-error">${esc(extraResult([]).error)}</p>` + ledgerTable(rows,pages,items);
    const scope = state.search || state.type || state.chartMonth || state.chartCategory || state.categoryFilter || state.counterpartyFilter || state.amountMin || state.amountMax || state.balanceFilter || state.batchFilter ? '当前筛选合计' : state.periodMode === 'all' ? '全部收支合计' : '当前日期范围合计';
    return `<div class="fin-filter-totals" data-filter-totals role="status"><strong>${scope}</strong><span>${rows.length} 笔 · 覆盖全部 ${pages} 页</span><span>收入 <b class="fin-income-amount">¥ ${money(totals.income)}</b></span><span>支出 <b class="fin-expense-amount">¥ ${money(totals.expense)}</b></span><span>收支结余 <b>¥ ${money(totals.income - totals.expense)}</b></span></div>` + ledgerTable(rows, pages, items);
  }
  function ledgerTable(rows, pages, items) {
    const columns=presentation.columns.filter(c=>state.preferences.visible.includes(c.key));
    // Keep the chosen widths, but put the amount immediately after the identifying fields.
    const rank={date:0,summary:1,amount:2,type:3};
    columns.sort((a,b)=>(rank[a.key]??4)-(rank[b.key]??4));
    const width=c=>`style="width:${state.preferences.widths[c.key]}px;min-width:${state.preferences.widths[c.key]}px;max-width:${state.preferences.widths[c.key]}px"`;
    const cell=(row,c)=>{const size=state.preferences.widths[c.key],text=value=>`<span class="fin-cell-text" style="max-width:${size-20}px" title="${esc(value??'')}">${esc(value??'—')||'—'}</span>`;const type=row.recordType||row.type;const value={date:row.recordDate||row.date,category:row.category,counterparty:row.counterparty,account:row.counterpartyAccount,info:row.transactionInfo,time:row.transactionTime,serial:row.bankTransactionNo,source:row.importBatchId?'Excel':'手工'}[c.key];const content=c.key==='summary'?`<button class="fin-summary-link" data-detail-id="${esc(row.id)}" title="查看完整收支详情">${text(row.summary)}</button>`:c.key==='type'?`<span class="fin-tag ${esc(type)}">${type==='income'?'收入':'支出'}</span>`:c.key==='amount'?money(row.amountCents??Math.round(Number(row.amount||0)*100)):c.key==='balance'?balanceCell(row):c.key==='category'?`<span class="fin-category-chip">${text(value)}</span>`:text(value);const cls={date:'fin-sticky-date',summary:'fin-sticky-summary fin-summary-cell',amount:`fin-amount ${type==='income'?'fin-income-amount':'fin-expense-amount'}`,balance:'fin-balance-cell',counterparty:'fin-counterparty-cell',account:'fin-account-cell',info:'fin-info-cell',serial:'fin-serial-cell'}[c.key]||'';return `<td class="${cls}" ${width(c)}>${content}</td>`;};
    return `<div class="fin-table-wrap fin-ledger-scroll" tabindex="0" role="region" aria-label="收支明细，可左右滚动查看更多字段"><table class="fin-ledger-table"><thead><tr><th class="fin-sticky-select"><input aria-label="选择本页记录" type="checkbox" data-action="select-all-records" ${items.length&&items.every(r=>state.selectedIds.has(String(r.id)))?'checked':''}></th>${columns.map(c=>`<th class="${c.key==='date'?'fin-sticky-date':c.key==='summary'?'fin-sticky-summary':''} ${['amount','balance'].includes(c.key)?'fin-number':''}" ${width(c)}>${c.label}</th>`).join('')}<th class="fin-sticky-actions">操作</th></tr></thead><tbody>${items.map(row=>`<tr data-ledger-row="${esc(row.id)}"><td class="fin-sticky-select"><input aria-label="选择记录" type="checkbox" data-record-id="${esc(row.id)}" ${state.selectedIds.has(String(row.id))?'checked':''}></td>${columns.map(c=>cell(row,c)).join('')}<td class="fin-sticky-actions"><button data-detail-id="${esc(row.id)}">查看</button>${state.canRefine?`<button data-edit-id="${esc(row.id)}">编辑</button><button data-delete-id="${esc(row.id)}">删除</button>`:''}</td></tr>`).join('')||`<tr><td colspan="${columns.length+2}" class="fin-empty">没有符合当前筛选条件的记录</td></tr>`}</tbody></table></div><p class="fin-scroll-hint">点击摘要或“查看”打开完整详情；左右滚动查看更多字段。</p>
      <div class="fin-ledger-pagination"><span>共 ${rows.length} 笔${rows.length?` · 显示 ${state.ledgerPage*state.pageSize+1}–${state.ledgerPage*state.pageSize+items.length} 笔`:''}</span><span class="fin-page-position">第 ${state.ledgerPage+1} / ${pages} 页</span><label>每页 <select data-field="pageSize" aria-label="每页显示条数">${[10,20,50,100].map(size=>`<option value="${size}" ${state.pageSize===size?'selected':''}>${size} 条</option>`).join('')}</select></label><div class="fin-pages"><button data-action="first-ledger-page" ${!state.ledgerPage?'disabled':''}>首页</button><button data-action="previous-ledger-page" ${!state.ledgerPage?'disabled':''}>上一页</button>${pageNumbers(pages)}<button data-action="next-ledger-page" ${state.ledgerPage>=pages-1?'disabled':''}>下一页</button><button data-action="last-ledger-page" ${state.ledgerPage>=pages-1?'disabled':''}>尾页</button></div><div class="fin-page-jump"><label>跳至 <input type="number" min="1" max="${pages}" step="1" value="${state.ledgerPage+1}" data-page-jump aria-label="跳转页码"> 页</label><button data-action="jump-ledger-page">跳转</button><span data-page-error role="status"></span></div></div>`;
  }
  const balanceLabels = { matched: '核对一致', mismatch: '余额不一致 · 待审核', 'order-review': '交易顺序待审核', 'invalid-source': '原表余额格式异常', 'no-source': '无原表余额', unavailable: '暂无法核对' };
  function balanceCell(row) {
    const amount = Number.isSafeInteger(row.calculatedBalanceCents) ? money(row.calculatedBalanceCents) : '—';
    const status=row.balanceStatus||'no-source', label=balanceLabels[status]||'未核对';
    const warning=['mismatch','order-review','invalid-source'].includes(status);
    const hint=`${label}；银行原表余额：${Number.isSafeInteger(row.sourceBalanceCents)?money(row.sourceBalanceCents)+' 元':'未提供'}${Number.isSafeInteger(row.balanceDifferenceCents)?'；差额：'+money(row.balanceDifferenceCents)+' 元':''}${row.balanceReason?'；'+row.balanceReason:''}`;
    return `<span class="fin-balance-line"><strong title="账面计算余额">${amount}</strong><button class="fin-balance-status ${warning?'is-warning':status==='matched'?'is-matched':'is-neutral'}" data-detail-id="${esc(row.id)}" title="${esc(hint)}" aria-label="查看余额详情：${esc(hint)}">${({matched:'✓',mismatch:'待核','order-review':'顺序','invalid-source':'异常','no-source':'—',unavailable:'待查'})[status]||'待查'}</button></span>`;
  }
  function balanceReviewBanner() {
    const review = state.balanceReview || {}, candidate = review.openingCandidate;
    if(!review.pendingCount&&!review.unavailableCount&&!candidate)return '';
    const first=(review.items||[]).find(r=>String(r.id)===String(review.firstPendingId));
    return `<div class="fin-balance-review-banner ${review.pendingCount?'has-warning':'is-quiet'}"><span>${review.pendingCount ? `完整台账 ${review.pendingCount} 笔余额待审核，优先核对最早差异。${first?` 最早：${esc(first.recordDate||first.date)} · ${esc(first.summary)}${Number.isSafeInteger(first.balanceDifferenceCents)?` · 差额 ¥ ${money(first.balanceDifferenceCents)}`:''}`:''}` : '账面余额按完整历史台账计算，银行原表余额在明细中单独保留。'}${review.unavailableCount ? ` ${review.unavailableCount} 笔暂无法核对。` : ''}</span><button data-action="balance-review">查看余额核对</button>${candidate && state.canSetBalance ? '<button data-action="candidate-opening">确认候选期初余额</button>' : ''}</div>`;
  }
  function reviewRows() { return (state.balanceReview?.items || []).filter(row => ['mismatch','order-review','invalid-source'].includes(row.balanceStatus) || row.balanceStatus === 'unavailable' && Number.isSafeInteger(row.sourceBalanceCents)).sort((a,b) => String(a.recordDate || a.date).localeCompare(String(b.recordDate || b.date)) || (a.dayPosition || 0) - (b.dayPosition || 0)); }
  function balanceReviewView() {
    const rows = reviewRows(), pages = Math.max(1, Math.ceil(rows.length / 20)); state.reviewPage = Math.min(state.reviewPage, pages - 1);
    return `<div class="fin-panel-title fin-review-heading"><h2>余额核对与人工审核</h2><button data-action="cancel-balance-review">返回收支明细</button></div><section class="fin-panel">${balanceReviewBanner()}<p class="fin-hint">按日期从早到晚审核，先处理第一笔差异，后续可能受前笔影响。账面计算值与银行原表值分别保留；人工调整后重新计算后续余额。</p><div class="fin-table-wrap"><table><thead><tr><th>日期 / 原表位置</th><th>摘要</th><th>账面计算余额</th><th>银行原表余额</th><th>差额（计算 − 原表）</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows.slice(state.reviewPage*20,(state.reviewPage+1)*20).map(row => `<tr class="${String(row.id)===String(state.balanceReview?.firstPendingId)?'fin-first-difference':''}"><td>${esc(row.recordDate || row.date)}<small>${esc(row.sourceFileName || '手工录入')} ${esc(row.sourceSheetName || '')} ${row.sourceRowNumber ? `第 ${row.sourceRowNumber} 行` : ''}</small></td><td class="fin-summary-cell">${esc(row.summary)}</td><td>${Number.isSafeInteger(row.calculatedBalanceCents) ? money(row.calculatedBalanceCents) : '—'}</td><td>${Number.isSafeInteger(row.sourceBalanceCents) ? money(row.sourceBalanceCents) : '—'}</td><td>${Number.isSafeInteger(row.balanceDifferenceCents) ? money(row.balanceDifferenceCents) : '—'}</td><td>${esc(balanceLabels[row.balanceStatus])}<small>${esc(row.balanceReason || '')}</small></td><td><button data-locate-id="${esc(row.id)}">定位数据</button>${state.canRefine ? `<button data-review-edit="${esc(row.id)}">修改数据</button>${row.dayCount > 1 ? `<button data-order-date="${esc(row.recordDate || row.date)}">调整同日顺序</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="fin-empty">暂无需要人工审核的余额差异。没有原表余额的记录仅展示计算余额。</td></tr>'}</tbody></table></div><div class="fin-pages"><button data-action="previous-review-page" ${!state.reviewPage ? 'disabled' : ''}>上一页</button><span>${state.reviewPage+1} / ${pages} 页 · ${rows.length} 笔</span><button data-action="next-review-page" ${state.reviewPage>=pages-1 ? 'disabled' : ''}>下一页</button></div></section>`;
  }
  function orderView() {
    return `<div class="fin-subhead"><button data-action="cancel-order">← 返回余额审核</button><h1>调整 ${esc(state.orderDate)} 的交易顺序</h1></div><section class="fin-panel"><p class="fin-hint">从上到下为当天实际发生顺序。先发生的交易放在前面，保存后逐笔重新计算。</p><div class="fin-table-wrap"><table><thead><tr><th>顺序</th><th>摘要</th><th>金额</th><th>来源</th><th>调整</th></tr></thead><tbody>${state.orderRows.map((row,i) => `<tr><td>${i+1}</td><td>${esc(row.summary)}</td><td>${(row.recordType || row.type)==='income'?'收入':'支出'} ${money(row.amountCents)}</td><td>${esc(row.sourceSheetName || '手工')} ${row.sourceRowNumber ? `第 ${row.sourceRowNumber} 行` : ''}</td><td><button data-order-move="${i}" data-direction="-1" ${i===0?'disabled':''}>上移</button><button data-order-move="${i}" data-direction="1" ${i===state.orderRows.length-1?'disabled':''}>下移</button></td></tr>`).join('')}</tbody></table></div>${state.orderError ? `<p role="alert" class="fin-error">${esc(state.orderError)}</p>` : ''}</section><div class="fin-sticky"><button data-action="cancel-order" ${state.busy?'disabled':''}>取消</button><button class="primary" data-action="save-order" ${state.busy?'disabled':''}>确认交易顺序</button></div>`;
  }
  function refreshLedger() {
    const results = state.host.querySelector?.('[data-ledger-results]');
    if (!results) return render();
    const scrollLeft = results.querySelector?.('.fin-ledger-scroll')?.scrollLeft || 0;
    results.innerHTML = ledgerResults();
    const scroll = results.querySelector?.('.fin-ledger-scroll'); if (scroll) scroll.scrollLeft = scrollLeft;
    const chips = state.host.querySelector('[data-chart-filters]'); if (chips) chips.innerHTML = filterChips();
    const typeInput = state.host.querySelector('[data-field="type"]'); if (typeInput) typeInput.value = state.type;
    const clear = state.host.querySelector('[data-action="clear-search"]'); if (clear) clear.hidden = !state.search;
    const count = state.host.querySelector('[data-ledger-count]');
    if (count) count.textContent = `${visible().length} 笔`;
    const button = state.host.querySelector('[data-action="batch-delete"]');
    if (button) { button.hidden=!state.selectedIds.size;button.disabled = !state.selectedIds.size; button.textContent = `删除所选 (${state.selectedIds.size})`; }
  }
  function filterChips() {
    const extra=[state.categoryFilter&&('科目：'+state.categoryFilter),state.counterpartyFilter&&('户名：'+state.counterpartyFilter),(state.amountMin||state.amountMax)&&('金额：'+(state.amountMin||'0')+' 至 '+(state.amountMax||'不限')+' 元'),state.balanceFilter&&('核对状态：'+({pending:'待审核',matched:'核对一致','no-source':'无原表余额',unavailable:'暂无法核对'}[state.balanceFilter]||state.balanceFilter)),state.batchFilter&&'所选导入批次'].filter(Boolean);
    if(!state.chartMonth&&!state.chartCategory)return extra.length?`<span>当前筛选：</span>${extra.map(v=>`<strong>${esc(v)}</strong>`).join('')}`:'';
    return `<span>图表筛选：</span>${state.chartMonth ? `<strong>${esc(state.chartMonth)}</strong>` : ''}${state.chartCategory ? `<strong>${esc(state.chartCategory)}</strong>` : ''}<strong>${state.type === 'income' ? '收入' : '支出'}</strong>${extra.map(v=>`<strong>${esc(v)}</strong>`).join('')}<button data-action="clear-chart-filters">清除图表筛选</button>`;
  }
  function drillDown({ month, category, selection, type }) {
    if (state.type !== type && state.categoryType !== type) { state.chartCategory = ''; state.chartSelection = null; }
    state.type = type;
    if (month) state.chartMonth = month;
    if (category) { state.chartCategory = category; state.chartSelection = selection || { categories: [category] }; state.categoryType = type; }
    state.ledgerPage = 0; state.selectedIds.clear();state.tab='ledger';render(); refreshLedger();
    state.host.querySelector?.('[data-ledger-panel]')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }
  function shareView(result) {
    if (!result.before || !result.after) return '';
    return `<div class="fin-refinement-grid">${['income','expense'].map(type => { const before=result.before[type], after=result.after[type]; return `<article><h2>${type==='income'?'其他收入':'其他支出'}</h2><strong>${Number(before.percent).toFixed(1)}% → ${Number(after.percent).toFixed(1)}%</strong><p>按金额占比 · ${before.otherCount} 笔 → ${after.otherCount} 笔</p><small>¥ ${money(before.otherCents)} → ¥ ${money(after.otherCents)}</small></article>`; }).join('')}</div>`;
  }
  function refinementView() {
    const result = state.refinement;
    return `<div class="fin-subhead"><button data-action="cancel-refinement" ${state.refinementBusy ? 'disabled' : ''}>← 返回台账</button><h1>智能整理收支科目</h1></div><section class="fin-panel"><p class="fin-hint">按当前日期范围的全部收入和支出整理，先识别摘要中的明确用途，再由 AI 分析剩余内容。包括已有科目和手工录入记录；金额、日期、摘要及收支方向保持原值。</p>${state.refinementBusy ? '<p role="status">正在识别摘要与整理科目，请稍候…</p>' : ''}${state.refinementError ? `<p class="fin-error" role="alert">${esc(state.refinementError)}</p>` : ''}${result ? `<p>${esc(result.startDate)} 至 ${esc(result.endDate)} · 共 ${result.total} 笔收支 · 调整 ${result.rows.length} 笔 · 无需调整 ${result.unchanged ?? result.total-result.rows.length} 笔</p>${result.warnings?.length ? `<p class="fin-error">${esc(result.warnings.join('；'))}。已保留规则识别结果，可以确认已有建议或重试。</p>` : ''}${shareView(result)}${['income','expense'].map(type=> { const groups=result.groups.filter(group=>(group.type || 'expense')===type); return groups.length ? `<h2>${type==='income'?'收入科目':'支出科目'}</h2><div class="fin-refinement-grid">${groups.map(group=>`<article><h2>${esc(group.category)}</h2><strong>${group.count} 笔 · ¥ ${money(group.amountCents)}</strong><ul>${group.examples.map(text=>`<li>${esc(text)}</li>`).join('')}</ul></article>`).join('')}</div>` : ''; }).join('')}${result.unresolved.length ? `<details><summary>${result.unresolved.length} 笔未能明确用途，保留原科目</summary><ul>${result.unresolved.map(row=>`<li>${esc(row.summary)}：${esc(row.reason)}</li>`).join('')}</ul></details>` : ''}${!result.rows.length ? '<p class="fin-hint">没有可保存的科目调整。</p>' : ''}` : ''}</section><div class="fin-sticky fin-import-footer"><button data-action="cancel-refinement" ${state.refinementBusy ? 'disabled' : ''}>取消</button><div class="fin-inline"><button data-action="refine-categories" ${state.refinementBusy ? 'disabled' : ''}>重新分析</button><button class="primary" data-action="apply-refinement" ${state.refinementBusy || !result?.rows.length ? 'disabled' : ''}>确认保存 ${result?.rows.length || 0} 笔</button></div></div>`;
  }
  async function refineCategories() {
    if (!state.canRefine || state.refinementBusy || !state.report) return;
    state.mode = 'refine'; state.refinementBusy = true; state.refinementError = ''; render();
    try { state.refinement = await api.previewFinanceCategories({ startDate: state.report.startDate || state.startDate, endDate: state.report.endDate || state.endDate }); }
    catch (error) { state.refinementError = error.message; }
    finally { state.refinementBusy = false; render(); }
  }
  async function applyRefinement() {
    if (!state.canRefine || state.refinementBusy || !state.refinement?.rows.length) return;
    state.refinementBusy = true; state.refinementError = ''; render();
    try {
      const { startDate, endDate, rows } = state.refinement;
      const result = await request('PATCH', '/finance-reclassifications', { startDate, endDate, rows });
      state.refinement = null; state.mode = 'ledger'; await load(); notify(`已为 ${result.count} 笔收支保存具体科目`);
    } catch (error) { state.refinementError = error.message; }
    finally { state.refinementBusy = false; render(); }
  }
  function reportRevision() {
    return JSON.stringify({ start: state.report?.startDate, end: state.report?.endDate, records: state.report?.records, totals: state.report?.totals, balance: state.accountBalance });
  }
  function narrativePanel() { return `<section class="fin-panel fin-analysis" data-narrative-panel><div class="fin-panel-title"><div><h2>AI 财务简报</h2><span>依据当前日期范围的完整台账</span></div><div class="fin-analysis-actions"><button data-action="narrative" ${state.narrativeBusy || state.busy || state.datesDirty || !state.report?.recordCount ? 'disabled' : ''}>${state.narrativeBusyMode === 'brief' ? '生成简报中…' : state.narrative ? '重新生成简报' : '生成简报'}</button><button class="primary" data-action="deep-narrative" ${state.narrativeBusy || state.busy || state.datesDirty || !state.report?.recordCount ? 'disabled' : ''}>${state.narrativeBusyMode === 'deep' ? '深度分析中…' : state.deepNarrative ? '重新深度分析' : '深度分析'}</button></div></div>${state.narrativeError ? `<p class="fin-error" role="alert">${esc(state.narrativeError)}${state.canRefine && state.narrativeError.includes("系统设置 → 智能助理") ? ' <button type="button" data-action="open-narrative-ai-settings">打开 AI 设置</button>' : ''}</p>` : ''}<div class="fin-narrative">${narrativeView()}</div>${state.deepNarrative ? `<div class="fin-deep-report"><h3>深度财务报告</h3>${narrativeView('deep')}</div>` : ''}</section>`; }
  function refreshNarrativePanel() { const panel = state.host?.querySelector?.('[data-narrative-panel]'); if (panel) panel.outerHTML = narrativePanel(); }
  function narrativeView(depth = 'brief') {
    const deep = depth === 'deep';
    const text = String((deep ? state.deepNarrative : state.narrative) || '').trim();
    if (!text) return deep ? '' : '<p class="fin-hint">生成简报快速查看要点；按需点击深度分析，进一步了解收支结构、大额记录和需关注的事项。</p>';
    const stale = (deep ? state.deepRevision : state.narrativeRevision) !== reportRevision() ? '<p class="fin-report-stale" role="status">日期范围或台账已变化，以下为此前报告，请重新生成。</p>' : ''; 
    let parsed;
    try { parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch {}
    if (parsed && typeof parsed.summary === 'string') {
      if (deep) return `${stale}<p class="fin-analysis-summary">${esc(parsed.summary)}</p><div class="fin-deep-sections">${(Array.isArray(parsed.sections) ? parsed.sections : []).filter(item => item && typeof item === 'object').slice(0, 8).map((item, index) => `<details ${index === 0 ? 'open' : ''}><summary>${esc(item.title || '深度分析')}</summary><p>${esc(item.text || '')}</p></details>`).join('')}</div>${Array.isArray(parsed.suggestions) && parsed.suggestions.length ? `<h3>建议</h3><ul class="fin-suggestions">${parsed.suggestions.slice(0, 5).map(item => `<li>${esc(item)}</li>`).join('')}</ul>` : ''}`;
      return `${stale}<p class="fin-analysis-summary">${esc(parsed.summary)}</p><div class="fin-insight-grid">${(Array.isArray(parsed.findings) ? parsed.findings : []).filter(item => item && typeof item === 'object').slice(0, 3).map(item => `<article><h3>${esc(item.title || '分析要点')}</h3><p>${esc(item.text || '')}</p></article>`).join('')}</div>${Array.isArray(parsed.suggestions) && parsed.suggestions.length ? `<ul class="fin-suggestions">${parsed.suggestions.slice(0, 2).map(item => `<li>${esc(item)}</li>`).join('')}</ul>` : ''}`;
    }
    const paragraphs = text.replace(/\*\*([^*]+)\*\*/g, '$1').split(/\n+/).filter(Boolean);
    return `${stale}<div class="fin-analysis-summary">${paragraphs.slice(0, 3).map(line => `<p>${esc(line.replace(/^#+\s*/, ''))}</p>`).join('')}</div>${paragraphs.length > 3 ? `<details class="fin-analysis-details"><summary>展开完整分析</summary>${paragraphs.slice(3).map(line => `<p>${esc(line.replace(/^#+\s*/, ''))}</p>`).join('')}</details>` : ''}`;
  }
  function analysisView(totals) { return `<div class="fin-stats"><article><span>总收入</span><strong>¥ ${money(totals.incomeCents)}</strong><small>${totals.incomeCount || 0} 笔收入</small></article><article><span>总支出</span><strong>¥ ${money(totals.expenseCents)}</strong><small>${totals.expenseCount || 0} 笔支出</small></article><article class="${totals.balanceCents < 0 ? 'fin-negative' : ''}"><span>期间收支结余</span><strong>¥ ${money(totals.balanceCents)}</strong><small>${totals.balanceCents < 0 ? '支出高于收入' : '收入减去支出'}</small></article><article><span>收支记录</span><strong>${state.report?.recordCount || 0} 笔</strong><small>${esc(state.report?.startDate || state.startDate)} 至 ${esc(state.report?.endDate || state.endDate)}</small></article></div>
      ${balanceCard()}<div class="fin-chart-grid"><section class="fin-panel"><div class="fin-panel-title"><h2>月度收支趋势</h2><span>单位：元</span></div><div class="fin-chart" data-fin-chart="monthly" role="img" aria-label="月度收入和支出柱状图"></div></section>
      <section class="fin-panel"><div class="fin-panel-title"><h2>科目占比</h2>${state.canRefine ? `<button data-action="refine-categories" ${state.busy || !state.report?.recordCount ? 'disabled' : ''}>智能整理收支科目</button>` : ''}<div class="fin-chart-switch"><button data-chart-type="expense" class="${state.chartType === 'expense' ? 'active' : ''}">支出</button><button data-chart-type="income" class="${state.chartType === 'income' ? 'active' : ''}">收入</button></div></div><div class="fin-chart-grouping"><label>展示方式 <select data-field="chartMode" aria-label="科目展示方式">${[['auto','自动'],['summary','汇总大类'],['detail','具体科目']].map(([value,label])=>`<option value="${value}" ${state.chartMode===value?'selected':''}>${label}</option>`).join('')}</select></label><small>${chartGroups.chartCategories(state.report || {}, {type:state.chartType,mode:state.chartMode}).mode==='summary'?'已按用途汇总，点击大类查看包含的台账':'展示具体科目，点击科目筛选台账'}</small></div><div class="fin-chart" data-fin-chart="category" role="img" aria-label="科目金额占比环形图"></div></section></div>
      ${narrativePanel()}`; }
  function ledgerView() {
    const totals=state.report?.totals||{};
    const datebar=`<section class="fin-datebar"><strong>日期范围</strong><button data-action="all-data" ${state.busy?'disabled':''} class="${state.periodMode==='all'?'active':''}">全部</button><button data-preset="month" ${state.busy?'disabled':''}>本月</button><button data-preset="last" ${state.busy?'disabled':''}>上月</button><button data-preset="year" ${state.busy?'disabled':''}>今年</button><label>从 <input type="date" data-field="startDate" value="${state.startDate}"></label><label>至 <input type="date" data-field="endDate" value="${state.endDate}"></label><button class="primary" data-action="apply-dates" ${state.busy?'disabled':''}>${state.busy?'加载中…':'查询'}</button></section><p class="fin-recent-hint">${state.periodMode==='all'?`当前显示全部收支，跨年度查询 · ${esc(state.startDate)} 至 ${esc(state.endDate)}`:`当前日期范围：${esc(state.startDate)} 至 ${esc(state.endDate)}`} · 合计覆盖全部筛选页。</p>`;
    const chrome=toolbar()+navigation()+exportPanel();
    if(state.busy)return `${chrome}<section class="fin-panel" role="status">正在读取收支台账，请稍候…</section>`;
    if(state.loadError)return `${chrome}${datebar}<section class="fin-panel fin-error" role="alert"><p>读取财务数据失败：${esc(state.loadError)}</p><div class="fin-inline"><button data-action="reload">重试</button><button data-action="all-data">恢复全部收支</button><button data-action="return-overview">← 返回工作台</button></div></section>`;
    if(state.tab==='batches')return chrome+batchesView();
    if(state.tab==='balance')return chrome+balanceReviewView();
    if(!state.report?.recordCount)return `${chrome}${datebar}${balanceCard()}<section class="fin-panel fin-no-records"><h2>${state.periodMode==='all'?'暂无收支数据':'所选日期范围暂无收支记录'}</h2><p class="fin-hint">${state.periodMode==='all'?'可新增收支或导入 Excel 表格；无有效交易日期的记录不计入日期统计。':'可以调整日期，或查看全部收支。'}</p><div class="fin-inline"><button data-action="all-data">查看全部收支</button><button data-action="add">新增收支</button><button class="primary" data-action="import">导入 Excel</button></div></section>`;
    if(state.tab==='analysis')return chrome+datebar+analysisView(totals);
    const categoryOptions=[...new Set((state.report?.records||[]).map(r=>r.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
    return `${chrome}${datebar}<div class="fin-ledger-balance">${balanceCard()}</div><section class="fin-panel" data-ledger-panel><div class="fin-ledger-controls"><div class="fin-list-toolbar"><div class="fin-panel-title"><h2>收支台账</h2><span data-ledger-count>${visible().length} 笔</span></div><div class="fin-list-tools"><div class="fin-search-box"><input data-field="search" aria-label="搜索收支台账" placeholder="摘要 / 户名 / 账号 / 流水号 / 金额" value="${esc(state.search)}"><button data-action="clear-search" aria-label="清空搜索" ${state.search?'':'hidden'}>×</button></div><select data-field="type" aria-label="收支类型"><option value="">全部类型</option><option value="income" ${state.type==='income'?'selected':''}>收入</option><option value="expense" ${state.type==='expense'?'selected':''}>支出</option></select><select data-extra-filter="categoryFilter" aria-label="科目筛选"><option value="">全部科目</option>${categoryOptions.map(c=>`<option value="${esc(c)}" ${state.categoryFilter===c?'selected':''}>${esc(c)}</option>`).join('')}</select><button data-action="toggle-more-filters" aria-expanded="${!!state.moreFilters}">更多筛选 ${state.moreFilters?'⌃':'⌄'}</button><button data-action="open-columns">列设置</button><button data-action="clear-ledger-filters">清除筛选</button>${state.canRefine?`<button data-action="batch-delete" ${state.selectedIds.size?'':'hidden disabled'}>删除所选 (${state.selectedIds.size})</button>`:''}</div></div><div class="fin-more-filters" ${state.moreFilters?'':'hidden'}><label>对方户名<input data-extra-filter="counterpartyFilter" aria-label="对方户名筛选" placeholder="对方户名" value="${esc(state.counterpartyFilter)}"></label><label>最低金额<input type="text" inputmode="decimal" data-extra-filter="amountMin" value="${esc(state.amountMin)}" placeholder="元"></label><label>最高金额<input type="text" inputmode="decimal" data-extra-filter="amountMax" value="${esc(state.amountMax)}" placeholder="元"></label><label>余额状态<select data-extra-filter="balanceFilter" aria-label="余额核对筛选">${[['','全部状态'],['matched','核对一致'],['pending','待审核'],['no-source','无原表余额'],['unavailable','暂无法核对']].map(([v,label])=>`<option value="${v}" ${state.balanceFilter===v?'selected':''}>${label}</option>`).join('')}</select></label></div>${state.batchFilter?'<p class="fin-batch-scope">当前仅查看所选导入批次；点击“清除筛选”恢复当前日期全部记录。</p>':''}${columnSettings()}<div class="fin-chart-filters" data-chart-filters>${filterChips()}</div></div><div data-ledger-results>${ledgerResults()}</div></section>`;
  }
  function balanceCard() {
    const balance = state.accountBalance;
    const text = state.balanceError ? '暂无法读取' : balance?.status === 'ready' ? `¥ ${money(balance.amountCents)}` : balance?.status === 'before-opening' ? '无法计算' : '待设置';
    const hint = state.balanceError || (balance?.status === 'before-opening' ? '早于期初日期，无法计算' : balance?.status === 'ready' ? `截至 ${balance.asOfDate} · 期初余额加累计收支 · 银行原表余额见明细` : '设置期初日期与余额后，自动计算账户余额');
    const visibleHint=state.tab==='ledger'&&balance?.status==='ready'?`截至 ${balance.asOfDate} · 期初加累计收支`:hint;
    const review=state.balanceReview||{}, pending=review.pendingCount||0;
    return `<section class="fin-account-balance"><div><span>账面计算余额</span><strong class="${balance?.amountCents < 0 ? 'negative' : ''}">${esc(text)}</strong><small title="${esc(hint)}">${esc(visibleHint)}</small></div><div class="fin-balance-actions">${state.tab==='ledger'&&(pending||review.unavailableCount||review.openingCandidate)?`<button class="fin-review-shortcut" data-action="balance-review">${pending?`${pending} 笔待审核`:'查看余额核对'} ›</button>`:''}${state.canSetBalance ? '<button data-action="set-opening-balance">设置期初余额</button>' : ''}</div></section>`;
  }
  function openingView() {
    const form = state.openingForm || {};
    return `<div class="fin-subhead"><button data-action="cancel-opening">← 返回台账</button><h1>设置期初余额</h1></div><section class="fin-panel fin-opening-form"><p class="fin-hint">${state.openingCandidateHint ? esc(state.openingCandidateHint) + '<br>' : ''}填写起始日期当天开始时的账户余额；该日期起的全部收支将计入累计余额。</p><div class="fin-form-grid"><label>期初日期<input type="date" max="${today()}" data-opening="startDate" value="${esc(form.startDate)}"></label><label>期初余额（元）<input type="text" inputmode="decimal" data-opening="amount" value="${esc(form.amount)}" placeholder="可填写零或负数"></label></div><p class="fin-hint">修改后，财务页与工作台将按新的期初余额重新计算。</p>${state.openingError ? `<p class="fin-error" role="alert">${esc(state.openingError)}</p>` : ''}</section><div class="fin-sticky fin-import-footer"><button data-action="cancel-opening" ${state.busy ? 'disabled' : ''}>取消</button><button class="primary" data-action="save-opening" ${state.busy ? 'disabled' : ''}>${state.busy ? '保存中…' : '保存期初余额'}</button></div>`;
  }
  async function saveOpening() {
    if (state.busy || !state.canSetBalance) return;
    const form = state.openingForm;
    const value = String(form.amount).trim();
    if (!/^-?\d+(?:\.\d{1,2})?$/.test(value) || !Number.isSafeInteger(Math.round(Number(value) * 100))) { state.openingError = '请输入有效的余额，最多两位小数'; return render(); }
    state.busy = true; state.openingError = ''; render();
    try {
      await request('PATCH', '/finance-opening-balance', { startDate: form.startDate, amountCents: Math.round(Number(value) * 100), baseVersion: form.baseVersion });
      state.openingForm = null; state.mode = 'ledger'; await load(); notify('期初余额已保存，账户余额已更新');
    } catch (error) { state.openingError = error.message; }
    finally { state.busy = false; render(); }
  }
  function disposeCharts() { charts.forEach(chart => chart.dispose()); charts = []; resizeObserver?.disconnect(); }
  function mountCharts() {
    if (state.mode !== 'ledger' || state.tab !== 'analysis') return;
    const months = state.report?.months || [];
    const parts = chartGroups.chartCategories(state.report || {}, { type: state.chartType, mode: state.chartMode }).parts;
    const nodes = state.host.querySelectorAll?.('[data-fin-chart]') || [];
    for (const node of nodes) {
      const monthly = node.dataset.finChart === 'monthly';
      const data = monthly ? months : parts;
      if (!data.length) { node.innerHTML = '<p class="fin-empty">当前范围暂无' + (monthly ? '月度记录' : state.chartType === 'income' ? '收入' : '支出') + '</p>'; continue; }
      if (!window.echarts) { node.innerHTML = `<div class="fin-chart-fallback">${data.map(item => `<p>${esc(monthly ? item.month : item.category)}：${monthly ? `收入 ${money(item.incomeCents)} / 支出 ${money(item.expenseCents)}` : money(item.amountCents)} 元</p>`).join('')}</div>`; continue; }
      const chart = window.echarts.init(node); charts.push(chart);
      const formatYuan = value => Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 元';
      chart.setOption(monthly ? {
        color: ['#0c9f7a', '#efb260'], aria: { enabled: true },
        tooltip: { trigger: 'axis', appendTo: 'body', confine: true, valueFormatter: formatYuan }, legend: { bottom: 0, icon: 'roundRect' },
        grid: { left: 12, right: 14, top: 24, bottom: 44, containLabel: true },
        xAxis: { type: 'category', data: months.map(item => item.month), axisTick: { show: false }, axisLine: { lineStyle: { color: '#dde7e5' } }, axisLabel: { color: '#647a78' } },
        yAxis: { type: 'value', axisLabel: { color: '#647a78', formatter: value => Math.abs(value) >= 10000 ? `${value / 10000}万` : value }, splitLine: { lineStyle: { color: '#edf3f2', type: 'dashed' } } },
        series: ['income', 'expense'].map(type => ({ name: type === 'income' ? '收入' : '支出', type: 'bar', barMaxWidth: 26, itemStyle: { borderRadius: [4, 4, 0, 0] }, data: months.map(item => item[`${type}Cents`] / 100) }))
      } : {
        color: ['#0c9f7a', '#4ba9c1', '#efb260', '#8d92ce', '#66bbad', '#df8498', '#a7b5be'], aria: { enabled: true },
        tooltip: { trigger: 'item', appendTo: 'body', confine: true, enterable: true, extraCssText: 'max-width:min(320px,80vw);max-height:60vh;overflow-y:auto;white-space:normal;overflow-wrap:anywhere;', formatter: item => { const part = parts[item.dataIndex]; return part ? `<strong>${esc(part.category)}</strong><br>金额：${money(part.amountCents)} 元<br>占比：${Number(item.percent).toFixed(2)}%<br>记录：${part.count} 笔${part.categories.length > 1 || part.categories[0] !== part.category ? `<br>具体科目：${part.categories.map(esc).join('、')}` : ''}<br><small>点击筛选台账</small>` : ''; } }, legend: { type: 'scroll', orient: 'vertical', right: 0, top: 'middle', width: 120, tooltip: { show: true }, textStyle: { color: '#536b69', width: 110, overflow: 'break' } },
        series: [{ type: 'pie', radius: ['48%', '72%'], center: ['33%', '48%'], avoidLabelOverlap: true, label: { show: false }, emphasis: { label: { show: false }, scaleSize: 6 }, itemStyle: { borderColor: '#fff', borderWidth: 3 }, data: parts.map(item => ({ name: item.category, value: item.amountCents / 100 })) }],
        graphic: [{ type: 'text', left: '18%', top: '85%', style: { text: `${state.chartType === 'income' ? '收入' : '支出'}合计 ${money(parts.reduce((sum, item) => sum + item.amountCents, 0))} 元`, fill: '#536b69', fontSize: 12 } }]
      });
      const partType = state.chartType;
      chart.on('click', event => {
        if (event.componentType !== 'series' || !Number.isInteger(event.dataIndex)) return;
        if (monthly && months[event.dataIndex] && [0, 1].includes(event.seriesIndex)) drillDown({ month: months[event.dataIndex].month, type: event.seriesIndex === 0 ? 'income' : 'expense' });
        else if (!monthly && parts[event.dataIndex]) drillDown({ category: parts[event.dataIndex].category, selection: parts[event.dataIndex], type: partType });
      });
    }
    if (window.ResizeObserver) { resizeObserver = new window.ResizeObserver(() => charts.forEach(chart => chart.resize())); nodes.forEach(node => resizeObserver.observe(node)); }
  }
  function formView() {
    const form = state.form || {}; const original = state.records.find(row => row.id === form.id);
    return `<div class="fin-subhead"><button data-action="cancel-form">← 返回台账</button><h1>${form.id ? '编辑收支' : '新增收支'}</h1></div><section class="fin-panel fin-form">${original ? `<div class="fin-balance-review-banner"><span>计算余额：${Number.isSafeInteger(original.calculatedBalanceCents) ? money(original.calculatedBalanceCents) : '暂无法计算'} 元 · 原表余额：${Number.isSafeInteger(original.sourceBalanceCents) ? money(original.sourceBalanceCents) : '无'} · ${esc(balanceLabels[original.balanceStatus] || '')}</span>${state.canRefine && original.dayCount > 1 ? `<button data-order-date="${esc(original.recordDate || original.date)}">调整同日顺序</button>` : ''}</div>` : ''}<div class="fin-form-grid"><label>日期<input type="date" data-form="recordDate" value="${esc(form.recordDate)}"></label><label>类型<select data-form="recordType"><option value="income" ${form.recordType === 'income' ? 'selected' : ''}>收入</option><option value="expense" ${form.recordType === 'expense' ? 'selected' : ''}>支出</option></select></label><label>科目<select data-form="category">${options(form.recordType || 'income', form.category)}</select></label><label>金额（元）<input type="number" step="0.01" min="0.01" data-form="amount" value="${esc(form.amount)}"></label><label class="span2">摘要<input data-form="summary" value="${esc(form.summary)}" placeholder="写明这笔收支的用途或来源"></label><label>经办人<input data-form="handler" value="${esc(form.handler)}"></label><label>对方户名<input data-form="counterparty" value="${esc(form.counterparty)}" placeholder="单位或个人账户名称"></label><label>对方账号<input type="text" data-form="counterpartyAccount" value="${esc(form.counterpartyAccount)}" autocomplete="off"></label><label>交易时间<input type="text" data-form="transactionTime" value="${esc(form.transactionTime)}" placeholder="如 16:18"></label><label>交易流水号<input type="text" data-form="bankTransactionNo" value="${esc(form.bankTransactionNo)}"></label><label class="span2">交易信息<textarea data-form="transactionInfo" rows="2">${esc(form.transactionInfo)}</textarea></label><label>凭证号<input data-form="voucherNo" value="${esc(form.voucherNo)}"></label><label>备注<input data-form="remarks" value="${esc(form.remarks)}"></label></div>${state.formError ? `<p class="fin-error">${esc(state.formError)}</p>` : ''}</section><div class="fin-sticky"><button data-action="cancel-form">取消</button><button class="primary" data-action="save-form" ${state.busy ? 'disabled' : ''}>${form.id ? '保存修改' : '保存收支'}</button></div>`;
  }
  function importMappingView(sheet) {
    const names = { date: '日期', month: '月', day: '日', summary: '摘要', amount: '单笔金额', income: '收入金额', expense: '支出金额', balance: '原表余额', type: '类型', category: '科目', remarks: '备注', counterparty:'对方户名', counterpartyAccount:'对方账号', transactionInfo:'交易信息', transactionTime:'交易时间', bankTransactionNo:'交易流水号' };
    return `<details class="fin-panel fin-mapping"><summary>高级：调整“${esc(sheet.sheetName)}”的识别方式</summary>
      <div class="fin-map-heading"><label>表头行号 <input type="number" min="1" data-header-row="${esc(sheet.sheetName)}" value="${sheet.headerRowNumber || 1}"></label>
      <label>数据年份 <input type="number" min="1900" max="2199" data-map-year="${esc(sheet.sheetName)}" value="${sheet.context?.year || ''}" placeholder="原表未注明时填写"></label></div>
      <div class="fin-map-grid">${Object.entries(names).map(([field, label]) => `<label>${label}<select data-map-field="${field}" data-map-sheet="${esc(sheet.sheetName)}"><option value="">未指定</option>${sheet.headers.map((head, index) => `<option value="${index}" ${sheet.mapping?.[field] === index ? 'selected' : ''}>${esc(head)}</option>`).join('')}</select></label>`).join('')}</div>
      <button data-remap-sheet="${esc(sheet.sheetName)}" ${state.importBusy ? 'disabled' : ''}>应用调整并自动校验</button></details>`;
  }
  function importDateContextView(sheet) {
    return (sheet.regions || []).filter(region=>region.context?.needsConfirmation && sheet.rows.some(row=>row.regionStart===region.regionStart && !row.recordDate && /^\d{1,2}日?$/u.test(String(row.sourceDate || '').normalize('NFKC')))).map(region=>{
      const context=region.context,key=`${encodeURIComponent(sheet.sheetName)}:${region.headerRowNumber}`;
      const evidence=(context.evidence || []).filter(item=>item.year || item.month || item.monthRange).map(item=>`${item.label}：${item.text}`).join('；');
      return `<div class="fin-panel fin-mapping" data-date-context="${esc(key)}"><h3>确认“${esc(sheet.sheetName)}”的年月${sheet.regions.length>1?`（第 ${region.headerRowNumber} 行表头）`:''}</h3><p class="fin-warn">${esc(context.conflicts?.join('、') || '缺少明确年月')}。确认一次即可补全本区域的日号日期。</p><p class="fin-hint">${esc(evidence || '原表没有可用的年月依据，请核对原文件。')}</p><div class="fin-map-heading"><label>年份<input type="number" min="1900" max="2199" data-period-year="${esc(key)}" value="${context.year || ''}"></label><label>月份<select data-period-month="${esc(key)}"><option value="">请选择月份</option>${Array.from({length:12},(_,index)=>`<option value="${index+1}" ${context.month===index+1?'selected':''}>${index+1} 月</option>`).join('')}</select></label><button data-confirm-period="${esc(sheet.sheetName)}" data-period-header="${region.headerRowNumber}" ${state.importBusy?'disabled':''}>确认年月并自动校验</button></div></div>`;
    }).join('');
  }
  function importRowView(row) {
    const included = state.selectedRows.has(row.key);
    const sourceCheck=row.sourceBalanceCheck;
    const problem = row.reviewStatus==='existing' ? '已入账，不重复导入' : row.reviewStatus==='non-business' ? `人工排除：${row.excludeReason}` : row.issues?.join('、') || (row.reviewStatus==='pending' && row.duplicateKind==='suspect' ? '其他来源相似，待确认' : row.balanceConfirmation ? '已人工确认，保留待审核' : '自动校验通过');
    return `<tr data-import-row="${esc(row.key)}" class="${included ? '' : 'suspect'}"><td>${esc(row.sheetName)} / ${row.sourceRowNumber}</td><td>${esc(row.recordDate || row.sourceDate || '未识别')}</td>
      <td>${row.recordType === 'income' ? '收入' : row.recordType === 'expense' ? '支出' : '未识别'}</td><td>${esc(row.category || '未识别')} <span class="fin-category-source" data-tone="${esc(presentation.classification(row).tone)}" title="${esc(presentation.classification(row).description)}">${esc(presentation.classification(row).label)}</span></td>
      <td>${esc(row.summary || '未提供摘要 · 待核实')}<small>${esc(row.transactionInfo || '')}</small><small>${esc(row.counterparty || '')}${row.counterpartyAccount ? ' · '+esc(row.counterpartyAccount) : ''}</small></td><td>${Number.isSafeInteger(row.amountCents) ? `¥ ${money(row.amountCents)}` : '金额待识别'}${Number.isSafeInteger(row.sourceBalanceCents) ? `<small>原表余额 ${money(row.sourceBalanceCents)}</small><small>${esc(balanceLabels[row.balanceStatus] || '待核对')}${Number.isSafeInteger(row.calculatedBalanceCents) ? ` · 计算 ${money(row.calculatedBalanceCents)}` : ''}${Number.isSafeInteger(row.balanceDifferenceCents) && row.balanceDifferenceCents !== 0 ? ` · 差额 ${money(row.balanceDifferenceCents)}` : ''}</small>` : ''}${sourceCheck ? `<small>前笔余额 ${Number.isSafeInteger(sourceCheck.previousCents)?money(sourceCheck.previousCents):'无可靠起点'} · 预计余额 ${Number.isSafeInteger(sourceCheck.expectedCents)?money(sourceCheck.expectedCents):'无法计算'}</small><small>${esc(sourceCheck.reason)}${Number.isSafeInteger(sourceCheck.differenceCents)?` · 差额 ${money(sourceCheck.differenceCents)} 元`:''}${row.balanceConfirmation?' · 已人工确认，保留审核记录':''}</small>${sourceCheck.firstProblemRow&&sourceCheck.status!=='matched'?`<small>本区域最早问题在原表第 ${sourceCheck.firstProblemRow} 行，后续可能受前笔影响</small>`:''}` : ''}</td><td><span class="${included ? 'fin-ready' : 'fin-warn'}">${esc(problem)}</span></td>
      <td><button data-edit-import="${esc(row.key)}">${state.editingKey === row.key ? '收起' : '调整'}</button></td></tr>
      ${state.editingKey === row.key ? `<tr class="fin-import-edit"><td colspan="8"><div class="fin-edit-grid">
      <label>日期<input type="date" data-row-key="${esc(row.key)}" data-row-field="recordDate" value="${esc(row.recordDate)}"></label>
      <label>收支<select data-row-key="${esc(row.key)}" data-row-field="recordType"><option value="">请选择</option><option value="income" ${row.recordType === 'income' ? 'selected' : ''}>收入</option><option value="expense" ${row.recordType === 'expense' ? 'selected' : ''}>支出</option></select></label>
      <label>科目<select data-row-key="${esc(row.key)}" data-row-field="category"><option value="">请选择</option>${options(row.recordType, row.category)}</select></label>
      <label>金额（元）<input type="number" min="0.01" step="0.01" data-row-key="${esc(row.key)}" data-row-field="amount" value="${Number.isSafeInteger(row.amountCents) ? row.amountCents / 100 : ''}"></label>
      <label>原表余额识别值（元）<input type="text" inputmode="decimal" data-row-key="${esc(row.key)}" data-row-field="sourceBalanceCents" value="${Number.isSafeInteger(row.sourceBalanceCents)?row.sourceBalanceCents/100:''}" placeholder="允许零和负余额"></label><label>本区域交易顺序<input type="number" step="1" data-row-key="${esc(row.key)}" data-row-field="sourceOrder" value="${row.manualFields?.includes('sourceOrder')?row.sourceOrder:row.sourceRowNumber}"></label>
      ${sourceCheck&&sourceCheck.status!=='matched'?`<label class="span2">人工确认依据<input data-balance-reason="${esc(row.key)}" value="${esc(row.balanceConfirmation?.reason||row.balanceReviewReason||'')}" placeholder="先核对原单元格，再填写确认真实交易的依据"></label><button data-confirm-balance="${esc(row.key)}">确认真实交易，保留待审核</button>`:''}
      <label class="span2">摘要<input data-row-key="${esc(row.key)}" data-row-field="summary" value="${esc(row.summary)}"></label>
      ${[['counterparty','对方户名'],['counterpartyAccount','对方账号'],['transactionInfo','交易信息'],['transactionTime','交易时间'],['bankTransactionNo','交易流水号']].map(([field,label])=>`<label>${label}<input type="text" data-row-key="${esc(row.key)}" data-row-field="${field}" value="${esc(row[field])}"></label>`).join('')}
      <label><input type="checkbox" data-import-key="${esc(row.key)}" ${row.excludedByUser ? '' : 'checked'}> 包含此记录</label><label>非业务行排除原因<input data-exclude-reason="${esc(row.key)}" value="${esc(row.excludeReason)}" placeholder="排除此行时必须填写"></label><details class="span2"><summary>原始单元格内容</summary><p>${esc((row.raw || []).map((value,index)=>`${index+1}列：${value}`).join('；'))}</p></details>
      ${row.duplicateKind === 'suspect' ? `<label>相似记录确认<select data-duplicate-decision="${esc(row.key)}"><option value="">待确认</option><option value="independent" ${row.duplicateDecision==='independent'?'selected':''}>独立交易，正常导入</option><option value="existing" ${row.duplicateDecision==='existing'?'selected':''}>已入账，不重复导入</option></select></label>` : ''}</div></td></tr>` : ''}`;
  }
  function importView() {
    const workbook = state.workbook;
    const totals = reconcileReview();
    const selectedSheets = state.sheets.filter(sheet => state.selectedSheets.has(sheet.sheetName));
    const skipped = selectedSheets.reduce((sum, sheet) => sum + sheet.skipped.length, 0);
    const unresolvedSheets = selectedSheets.filter(sheet => sheet.error);
    const shown = state.rows.filter(row => state.selectedSheets.has(row.sheetName));
    const pages = Math.max(1, Math.ceil(shown.length / 100));
    state.importPage = Math.min(state.importPage, pages - 1);
    const omitted = totals.unresolved + totals.duplicates + totals.excluded;
    return `<div class="fin-subhead"><button data-action="cancel-import" ${state.importBusy ? 'disabled' : ''}>← 返回台账</button><div><h1>导入财务收支 Excel</h1><p class="fin-hint">上传表格后自动识别和校验，确认即可导入。</p></div></div>
      <div class="fin-import-steps"><span class="active">1 上传表格</span><span class="${workbook ? 'active' : ''}">2 自动识别</span><span>3 确认导入</span></div>
      <section class="fin-panel"><div class="fin-panel-title"><h2>财务表格</h2><button data-action="pick-file" ${state.importBusy ? 'disabled' : ''}>${workbook ? '重新选择表格' : '上传 Excel 表格'}</button></div>
      ${workbook ? `<p><strong>${esc(workbook.fileName)}</strong> · ${state.sheets.length} 个工作表</p><div class="fin-sheet-list"><label><input type="checkbox" data-action="all-sheets" ${state.importBusy ? 'disabled' : ''} ${state.selectedSheets.size === state.sheets.length ? 'checked' : ''}> 全选月份</label>${state.sheets.map(sheet => `<label><input type="checkbox" data-sheet="${esc(sheet.sheetName)}" ${state.importBusy ? 'disabled' : ''} ${state.selectedSheets.has(sheet.sheetName) ? 'checked' : ''}> ${esc(sheet.sheetName)} <small>${sheet.rows.length} 条${sheet.error ? ' · 待识别' : ''}</small></label>`).join('')}</div>` : '<p class="fin-hint">支持多个工作表。上传后默认识别全部月份，也可以只选需要的月份。</p>'}</section>
      ${workbook ? `<section class="fin-panel fin-auto-review" aria-busy="${state.importBusy}"><div class="fin-panel-title"><h2>${state.importBusy ? '正在识别与校验…' : '自动识别结果'}</h2><button data-action="ai-classify" ${state.importBusy || !state.selectedSheets.size ? 'disabled' : ''}>${state.importBusy ? '处理中…' : '识别不准？AI 重新识别'}</button></div>
      <p class="fin-hint">${esc(state.importStatus || '每个原表行均已登记处理结果；无法确定的收支行会暂停整批导入。')}</p>
      <div class="fin-stats" data-import-stats><article><span>原表收支候选</span><strong>${totals.candidates} 笔</strong><small>待导入 ${totals.ready} · 已入账 ${totals.existing} · 待处理 ${totals.pending}</small></article><article><span>待导入收入</span><strong>¥ ${money(totals.incomeCents)}</strong><small>原表已识别 ${money(totals.sourceIncomeCents)} 元</small></article><article><span>待导入支出</span><strong>¥ ${money(totals.expenseCents)}</strong><small>原表已识别 ${money(totals.sourceExpenseCents)} 元</small></article><article><span>非业务行</span><strong>${skipped + totals.excluded} 行</strong><small>包含表头、说明及合计，保留原行与原因</small></article></div>
      ${selectedSheets.map(importDateContextView).join('')}
      <div data-import-blockers ${totals.pending || state.importIntegrity.blocked ? '' : 'hidden'}><p class="fin-error">原表还有未解决的行或合计，暂停整批导入，避免漏账。</p><button data-action="locate-import-problem">定位首个待处理行</button></div>
      ${totals.duplicates ? `<div class="fin-inline"><span>${totals.duplicates} 笔与其他来源相似，请确认：</span><button data-action="duplicates-independent">全部为独立交易</button><button data-action="duplicates-existing">全部已入账</button></div>` : ''}
      ${state.importIntegrity.checks.map(check=>`<div class="${check.matches ? 'fin-hint' : 'fin-error'}"><strong>${esc(check.sheetName)} 第 ${check.sourceRowNumber} 行原表合计：${check.matches ? '核对一致' : '存在差异'}</strong><p>原表收入 ${Number.isSafeInteger(check.expectedIncomeCents)?money(check.expectedIncomeCents):'原值无法解析'} / 识别 ${money(check.incomeCents)}；原表支出 ${Number.isSafeInteger(check.expectedExpenseCents)?money(check.expectedExpenseCents):'原值无法解析'} / 识别 ${money(check.expenseCents)}</p>${check.matches ? '' : `<label>若确认原表合计错误，请注明依据<input data-total-reason="${esc(check.key)}" value="${esc(check.reason)}" placeholder="请先核对原表，不自动忽略差异"></label>`}</div>`).join('')}
      ${(state.importPending || state.importError) ? `<p class="fin-hint">${state.importPending ? `${state.importPending} 笔 AI 分类待重试。` : '科目识别未完成。'}<button data-action="retry-classification" ${state.importBusy ? 'disabled' : ''}>重试科目识别</button></p>` : ''}${totals.defaults ? `<p class="fin-hint">${totals.defaults} 条已按收支方向归入“其他收入 / 其他支出”，用途依据不足或 AI 未完成的记录保留原科目，不强行分类。</p>` : ''}
      ${totals.unresolved || unresolvedSheets.length ? `<p class="fin-error">${totals.unresolved} 笔字段待核对；${unresolvedSheets.length} 个工作表表头待识别。可用 AI 重试或在明细中修改。</p>` : ''}
      ${state.importBalanceWarning ? `<p class="fin-error">${esc(state.importBalanceWarning)}</p>` : ''}<p class="fin-hint">原表余额已独立保存；原表连续余额异常须先人工确认。另按系统账户期初余额核对：${state.rows.filter(row=>state.selectedRows.has(row.key) && ['mismatch','order-review','invalid-source'].includes(row.balanceStatus)).length} 笔余额待审核。确认后可以导入，稍后在台账点击“查看余额核对”处理。</p><details class="fin-import-details" data-import-details ${state.importBusy ? 'inert' : ''} ${state.detailsOpen ? 'open' : ''}><summary>查看识别明细与可选调整 <small>${shown.length} 条记录</small></summary>
      <div class="fin-table-wrap fin-import-table"><table><thead><tr><th>月份 / 原行号</th><th>日期</th><th>收支</th><th>科目</th><th>摘要</th><th>金额</th><th>校验结果</th><th>操作</th></tr></thead><tbody>${shown.slice(state.importPage * 100, (state.importPage + 1) * 100).map(importRowView).join('') || '<tr><td colspan="8" class="fin-empty">暂无可读取的收支记录，可使用 AI 重新识别</td></tr>'}</tbody></table></div>
      <div class="fin-pages"><button data-action="previous-import-page" ${state.importPage === 0 ? 'disabled' : ''}>上一页</button><span>${state.importPage + 1} / ${pages} 页</span><button data-action="next-import-page" ${state.importPage >= pages - 1 ? 'disabled' : ''}>下一页</button></div>
      <details><summary>非业务行及排除原因（${skipped} 行）</summary>${selectedSheets.map(sheet=>sheet.skipped.map(row=>`<p>${esc(sheet.sheetName)} / ${row.sourceRowNumber} · ${esc(row.reason)} · ${esc((row.raw || []).join(' | '))}</p>`).join('')).join('')}</details><div class="fin-import-batch-tools"><label>批量确认缺失余额的依据<input data-batch-balance-reason placeholder="仅确认交易字段完整且原表余额为空的记录"></label><button data-action="confirm-missing-balances">确认同类缺失余额，保留待审核</button></div><div class="fin-import-batch-tools"><label>批量排除字段待处理行的原因<input data-batch-exclude-reason placeholder="仅用于明确不是交易的行"></label><button data-action="batch-exclude-import">认定为非业务行</button></div><div class="fin-import-batch-tools"><label>批量补全缺失日期<input type="date" data-batch-import-date></label><button data-action="batch-import-date">应用到缺失日期行</button></div>${selectedSheets.map(importMappingView).join('')}</details></section>` : ''}
      ${state.importError ? `<p class="fin-error" role="alert">${esc(state.importError)}</p>` : ''}
      <div class="fin-sticky fin-import-footer"><div><strong>${totals.ready ? `确认后导入 ${totals.ready} 条记录` : totals.existing && !totals.pending ? '所选记录均已入账，无需重复导入' : '上传并完整核对表格后即可确认'}</strong>${omitted ? `<small>${totals.existing} 笔已入账 · ${totals.pending} 笔待处理（字段 ${totals.unresolved}、余额 ${totals.balancePending}、重复 ${totals.duplicates}） · 合计差异 ${state.importIntegrity.checks.filter(c=>!c.accepted).length} 项 · ${totals.excluded} 行人工排除</small>` : ''}</div><div class="fin-inline"><button data-action="cancel-import" ${state.importBusy ? 'disabled' : ''}>取消</button><button class="primary" data-action="commit-import" ${!totals.ready || totals.pending || state.importIntegrity?.blocked || state.importBusy ? 'disabled' : ''}>${state.importBusy ? '处理中…' : `确认导入 ${totals.ready ? totals.ready + ' 条' : ''}`}</button></div></div>`;
  }
  function render() {
    if (!state.host) return;
    if (composing) { pendingRender = true; return; }
    const ledgerScroll = state.host.querySelector?.('.fin-ledger-scroll');
    const position = ledgerScroll && {left:ledgerScroll.scrollLeft,top:ledgerScroll.scrollTop};
    disposeCharts();
    state.host.innerHTML = `<main class="fin-workspace${state.mode==='ledger'&&state.tab==='ledger'&&state.report?.recordCount&&!state.busy&&!state.loadError?' fin-ledger-layout':''}">${state.message ? `<div class="fin-notice ${state.messageType === 'error' ? 'is-error' : ''}" role="status"><span>${esc(state.message)}</span><button data-action="dismiss-message" aria-label="关闭提醒">×</button></div>` : ''}${state.mode === 'balance-review' ? balanceReviewView() : state.mode === 'order' ? orderView() : state.mode === 'refine' ? refinementView() : state.mode === 'import' ? importView() : state.mode === 'form' ? formView() : state.mode === 'opening' ? openingView() : ledgerView()}${state.detailId ? readonlyDetail() : ''}</main>`;
    const restored = state.host.querySelector?.('.fin-ledger-scroll');
    if (restored && position) {restored.scrollLeft=position.left;restored.scrollTop=position.top;}
    mountCharts();
  }
  function rowValid(row) { return row.reviewStatus === 'import'; }
  function reconcileReview() {
    const result = reviewModel.review(state.rows, state.records, state.selectedSheets, categories, state.sheets);
    state.selectedRows = result.selected;
    state.importIntegrity = reviewModel.integrityOf(state.sheets.filter(sheet => state.selectedSheets.has(sheet.sheetName)), state.rows, state.totalAcknowledgements);
    if (result.totals.pending || state.importIntegrity.blocked) state.detailsOpen = true;
    return result.totals;
  }
  function rebuildRows(resetSheets = new Set()) {
    const previous = new Map(state.rows.map(row => [row.key, row]));
    state.rows = state.sheets.flatMap(sheet => sheet.rows.map(item => {
      const key = `${encodeURIComponent(sheet.sheetName)}:${item.sourceRowNumber}`;
      const saved=previous.get(key);
      if (!resetSheets.has(sheet.sheetName) && saved) return saved;
      const row={ ...item, key, sourceFileHash: state.workbook?.fileHash, manualFields: [], duplicate: '', allowDuplicate: false, excludedByUser: false };
      if (saved) {
        for (const field of saved.manualFields || []) row[field]=saved[field];
        row.manualFields=[...(saved.manualFields || [])];
        for (const field of ['excludedByUser','excludeReason','duplicateDecision','allowDuplicate','balanceConfirmation','balanceReviewReason']) row[field]=saved[field];
        if (saved.categorySource==='manual') {row.category=saved.category;row.categorySource='manual';}
        else if (saved.summary===row.summary && saved.recordType===row.recordType && saved.categoryClassificationStatus) for (const field of ['category','categorySource','categoryClassificationKey','categoryClassificationStatus','categoryClassificationReason']) row[field]=saved[field];
      }
      return row;
    }));
    reconcileReview();
  }
  let importBalanceSequence = 0;
  let importRecognitionSequence = 0;
  async function updateImportBalances() {
    const sequence = ++importBalanceSequence; reconcileReview(); const rows = state.rows.filter(row=>state.selectedRows.has(row.key));
    if (!rows.length) return;
    try {
      const result = await request('POST', '/finance-balance-preview', { rows });
      if (sequence !== importBalanceSequence || !state.workbook) return;
      for (const item of result.items || []) { const row = state.rows.find(row=>row.sheetName === item.sheetName && row.sourceRowNumber === item.sourceRowNumber); if (row) for (const field of ['calculatedBalanceCents','balanceStatus','balanceDifferenceCents','balanceReason']) row[field] = item[field]; }
      state.importBalanceWarning = ''; if(editingImport())refreshImportReviewUi();else render();
    } catch (error) { if (sequence === importBalanceSequence) { state.importBalanceWarning = `余额预核对未完成：${error.message}。导入后可重试核对。`; render(); } }
  }
  function refreshImportReviewUi(){
    const totals=reconcileReview(),button=state.host?.querySelector('[data-action="commit-import"]'),footer=button?.closest('.fin-import-footer');
    if(button){button.disabled=!totals.ready||!!totals.pending||state.importIntegrity.blocked||state.importBusy;button.textContent=`确认导入 ${totals.ready} 条`;}
    if(footer){footer.querySelector('strong').textContent=`确认后导入 ${totals.ready} 条记录`;let small=footer.querySelector('small');if(!small){small=document.createElement('small');footer.firstElementChild.append(small);}small.textContent=`字段 ${totals.unresolved} · 余额 ${totals.balancePending} · 重复 ${totals.duplicates} · 合计差异 ${state.importIntegrity.checks.filter(c=>!c.accepted).length} · 人工排除 ${totals.excluded}`;}
    const stats=state.host.querySelector('[data-import-stats]');
    if(stats){const skipped=state.sheets.filter(s=>state.selectedSheets.has(s.sheetName)).reduce((n,s)=>n+s.skipped.length,0);stats.innerHTML=`<article><span>原表收支候选</span><strong>${totals.candidates} 笔</strong><small>待导入 ${totals.ready} · 已入账 ${totals.existing} · 待处理 ${totals.pending}</small></article><article><span>待导入收入</span><strong>¥ ${money(totals.incomeCents)}</strong><small>原表已识别 ${money(totals.sourceIncomeCents)} 元</small></article><article><span>待导入支出</span><strong>¥ ${money(totals.expenseCents)}</strong><small>原表已识别 ${money(totals.sourceExpenseCents)} 元</small></article><article><span>非业务行</span><strong>${skipped+totals.excluded} 行</strong><small>包含表头、说明及合计，保留原行与原因</small></article>`;}
    const blockers=state.host.querySelector('[data-import-blockers]');if(blockers)blockers.hidden=!totals.pending&&!state.importIntegrity.blocked;
    const visible=new Map([...state.host.querySelectorAll('[data-import-row]')].map(el=>[el.dataset.importRow,el]));
    for(const row of state.rows){const tr=visible.get(row.key),span=tr?.querySelector('td:nth-last-child(2) span');const c=row.sourceBalanceCheck;const cell=tr?.querySelector('td:nth-child(6)');if(cell&&c)cell.innerHTML=`${Number.isSafeInteger(row.amountCents)?`¥ ${money(row.amountCents)}`:'金额待识别'}<small>原表余额 ${Number.isSafeInteger(c.actualCents)?money(c.actualCents):'空白或未识别'}</small><small>前笔 ${Number.isSafeInteger(c.previousCents)?money(c.previousCents):'无可靠起点'} · 预计 ${Number.isSafeInteger(c.expectedCents)?money(c.expectedCents):'无法计算'}${Number.isSafeInteger(c.differenceCents)?` · 差额 ${money(c.differenceCents)}`:''}</small><small>${esc(c.reason)}${row.balanceConfirmation?' · 已人工确认':''}</small>`;if(span){span.textContent=row.reviewStatus==='non-business'?`人工排除：${row.excludeReason}`:row.reviewStatus==='existing'?'已入账':row.issues.join('、')||(row.balanceConfirmation?'已人工确认，保留待审核':'自动校验通过');span.className=row.reviewStatus==='import'?'fin-ready':'fin-warn';}}
  }
  const editingImport=()=>state.mode==='import'&&state.editingKey&&state.host?.querySelector('.fin-import-edit');
  async function flagDuplicates() { ++importBalanceSequence;reconcileReview();if(editingImport())refreshImportReviewUi();else render();await updateImportBalances(); }

  async function selectWorkbook() {
    if (state.importBusy) return;
    state.importBusy = true; state.importError = ''; state.importStatus = '正在读取工作表并自动识别…'; state.message = ''; render();
    try {
      const result = await api.selectFinanceWorkbook();
      if (!result) return;
      if (result.categories) { categories.income = result.categories.income; categories.expense = result.categories.expense; }
      state.workbook = result; state.sheets = result.sheets; state.selectedSheets = new Set(result.sheets.map(sheet => sheet.sheetName));
      state.totalAcknowledgements = {}; state.rows = []; state.importBalanceWarning = ''; state.importPending = 0; state.importUncertain = 0; state.importPage = 0; state.detailsOpen = false; state.editingKey = ''; state.importBatchId = '';
      rebuildRows();
      if (state.sheets.some(sheet=>sheet.error || sheet.rows.some(row=>row.issues?.some(issue=>issue!=='请填写完整交易日期')))) await classify(true);
      await autoClassifySelected(); await updateImportBalances();
    } catch (error) { state.importError = error.message; }
    finally { state.importBusy = false; render(); }
  }
  function acceptImportClassification(result) {
    if (result.categories) { categories.income=result.categories.income;categories.expense=result.categories.expense; }
    const sheets=new Map(result.sheets.map(sheet=>[sheet.sheetName,sheet]));
    state.sheets=state.sheets.map(sheet=>sheets.get(sheet.sheetName)||sheet);
    const rows=new Map(result.sheets.flatMap(sheet=>sheet.rows.map(row=>[`${encodeURIComponent(sheet.sheetName)}:${row.sourceRowNumber}`,row])));
    for (const row of state.rows) {
      const recognized=rows.get(row.key);
      if (!recognized || row.summary!==recognized.summary || row.transactionInfo!==recognized.transactionInfo || row.counterparty!==recognized.counterparty || row.recordType!==recognized.recordType || row.categorySource==='manual') continue;
      for (const key of ['category','categorySource','categoryClassificationKey','categoryClassificationStatus','categoryClassificationReason']) row[key]=recognized[key];
    }
    rebuildRows();
    const selected=state.rows.filter(row=>state.selectedSheets.has(row.sheetName));
    state.importPending=selected.filter(row=>row.categoryClassificationStatus==='failed').length;
    state.importUncertain=selected.filter(row=>row.categoryClassificationStatus==='uncertain').length;
    state.importStatus=`科目识别已完成。${reconcileReview().pending || state.importIntegrity.blocked ? '请先处理下方年月、交易字段或核对问题。' : '自动校验通过，可以确认导入。'}${state.importUncertain ? ` ${state.importUncertain} 笔用途依据不足，保留原科目。` : ''}`;
    if (result.warnings?.length) state.importError=`${result.warnings.join('；')}。${state.importPending} 笔 AI 分类未完成；已保留本机识别结果，可重试或确认有效记录。`;
  }
  async function autoClassifySelected(force=false) {
    if (!state.workbook || !state.selectedSheets.size) {state.importPending=0;state.importUncertain=0;return;}
    state.importStatus='正在根据摘要和交易信息识别科目，用途不明的记录保留待核实…';state.importError='';render();
    const sequence=++importRecognitionSequence,previewId=state.workbook.previewId;
    try { const result=await api.classifyFinanceWorkbook({previewId,sheetNames:[...state.selectedSheets],force});if(sequence!==importRecognitionSequence || state.workbook?.previewId!==previewId)return;acceptImportClassification(result); }
    catch (error) { if(sequence===importRecognitionSequence && state.workbook?.previewId===previewId)state.importError=`科目自动识别未完成：${error.message}。已保留原始识别结果，可重试或确认有效记录。`; }
  }
  async function classifySelectedSheets() {
    state.importBusy=true;render();
    try {await autoClassifySelected(); await updateImportBalances();} finally {state.importBusy=false;render();}
  }
  function formFromRecord(row) { return { id: row?.id, version: row?.version, recordDate: row?.recordDate || row?.date || today(),
    recordType: row?.recordType || row?.type || 'expense', category: row?.category || expense[0], summary: row?.summary || '',
    amount: row ? (row.amountCents ?? Math.round(Number(row.amount || 0) * 100)) / 100 : '', handler: row?.handler || '',
    counterparty: row?.counterparty || '', counterpartyAccount: row?.counterpartyAccount || '', transactionInfo: row?.transactionInfo || '', transactionTime: row?.transactionTime || '', bankTransactionNo: row?.bankTransactionNo || '', voucherNo: row?.voucherNo || row?.voucherNumber || '', remarks: row?.remarks || '' }; }
  function confirmLeave() { return window.confirm('放弃尚未保存的修改吗？'); }
  async function saveForm() {
    try {
      const form = state.form;
      const amountCents = Math.round(Number(form.amount) * 100);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(form.recordDate) || !Number.isSafeInteger(amountCents) || amountCents <= 0 || !String(form.summary).trim() || !categories[form.recordType].includes(form.category)) throw new Error('请填写完整日期、摘要、金额和科目');
      state.busy = true; render();
      const changes = { recordDate: form.recordDate, recordType: form.recordType, category: form.category,
        amountCents, summary: form.summary, handler: form.handler, counterparty: form.counterparty, counterpartyAccount: form.counterpartyAccount, transactionInfo: form.transactionInfo, transactionTime: form.transactionTime, bankTransactionNo: form.bankTransactionNo,
        voucherNo: form.voucherNo, remarks: form.remarks };
      const original=state.records.find(r=>String(r.id)===String(form.id));
      if(!form.id || original?.category!==form.category || (original?.recordType||original?.type)!==form.recordType)changes.categorySource='manual';
      await request(form.id ? 'PATCH' : 'POST', `/finance-records${form.id ? `/${encodeURIComponent(form.id)}` : ''}`,
        form.id ? { baseVersion: form.version, changes } : changes);
      state.detailId='';state.form = null; state.mode = 'ledger';state.tab=state.reviewReturn?'balance':state.tab; state.formError = ''; await load(); notify('收支记录已保存');
    } catch (error) { state.formError = error.message; state.busy = false; render(); }
  }
  async function commitImport() {
    if (state.importBusy || !state.workbook) return;
    const totals = reconcileReview();
    if (totals.pending || state.importIntegrity.blocked) { state.importError = '请先处理所有疑似收支行及合计差异，整批数据尚未完整核对'; render(); return; }
    await updateImportBalances();
    const rows = state.rows.filter(row => state.selectedRows.has(row.key));
    if (!rows.length || rows.some(row => !rowValid(row))) { state.importError = '请先修正所选记录中的必填项'; render(); return; }
    const batchId = state.importBatchId ||= crypto.randomUUID();
    const payload = { batchId, previewId: state.workbook.previewId, reviewRows: structuredClone(state.rows.filter(row => state.selectedSheets.has(row.sheetName))), totalAcknowledgements: structuredClone(state.totalAcknowledgements), fileHash: state.workbook.fileHash, fileName: state.workbook.fileName, sheets: [...state.selectedSheets],
      rows: structuredClone(rows.map(({ key, raw, issues, duplicate, amount, excludedByUser, ...row }) => row)) };
    state.importBusy = true; state.importError = ''; state.importStatus = '正在保存识别通过的记录…'; render();
    try {
      const snapshot = await api.createV3ImportSnapshot({ id: batchId, domain: 'finance' });
      if (snapshot?.success === false) throw new Error(snapshot.warning || '创建导入前备份失败');
      const result = await request('POST', '/finance-imports', payload);
      state.mode = 'ledger';state.tab='ledger';state.batchLoaded=false; state.workbook = null; state.rows = []; await load(); notify(`成功导入 ${result.count} 条收支记录${state.balanceReview?.pendingCount ? `，${state.balanceReview.pendingCount} 笔余额待审核，可点击“查看余额核对”定位处理` : ''}`);
    } catch (error) { state.importError = error.message; render(); }
    finally { state.importBusy = false; render(); }
  }
  async function classify(automatic = false) {
    if (state.importBusy && !automatic || !state.workbook || !state.selectedSheets.size) return;
    const previousBusy = state.importBusy;
    const sequence=++importRecognitionSequence,previewId=state.workbook.previewId;
    state.importBusy = true; state.importError = ''; state.importStatus = 'AI 正在识别所选工作表的表头、收支方向与科目…'; state.message = ''; render();
    try {
      const result = await api.recognizeFinanceWorkbook({ previewId, sheetNames: [...state.selectedSheets] });
      if(sequence!==importRecognitionSequence || state.workbook?.previewId!==previewId)return;
      state.importPending=result.pendingCount || 0;state.importUncertain=result.uncertainCount || 0;
      if (result.categories) { categories.income = result.categories.income; categories.expense = result.categories.expense; }
      const recognized = new Map(result.sheets.map(sheet => [sheet.sheetName, sheet]));
      state.sheets = state.sheets.map(sheet => recognized.get(sheet.sheetName) || sheet);
      rebuildRows(new Set(recognized.keys()));
      reconcileReview(); await updateImportBalances();
      state.importStatus = 'AI 识别与自动校验已完成，可以确认导入。';
      if (result.warnings?.length) state.importError = `部分 AI 识别未完成：${result.warnings.join('；')}。已保留完整原行清单，待处理行解决后方可确认。`;
    } catch (error) { if(sequence===importRecognitionSequence && state.workbook?.previewId===previewId){state.importError = `AI 识别未完成：${error.message}。本机已保留完整原行清单，待处理行解决后方可确认。`; state.importStatus = '已保留本机识别结果。';} }
    finally { if(sequence===importRecognitionSequence){state.importBusy = previousBusy; render();} }
  }
  async function onAction(action, target) {
    if(action==='close-detail')return clearDetail();
    if(action==='toggle-more-filters'){state.moreFilters=!state.moreFilters;return render();}
    if(action==='clear-ledger-filters'){resetExtraFilters();resetDateFilters();state.search='';state.type='';return render();}
    if(action==='open-columns'){state.columnSettings=!state.columnSettings;state.columnDraft=structuredClone(state.preferences);return render();}
    if(action==='close-columns'){state.columnSettings=false;return render();}
    if(action==='reset-columns'){state.columnDraft=presentation.preferences({pageSize:state.pageSize});return render();}
    if(action==='apply-columns'){state.preferences=presentation.preferences({...state.columnDraft,pageSize:state.pageSize});rememberPreferences();state.columnSettings=false;return render();}
    if(action==='reload-batches')return loadBatches();
    if(action==='previous-batch-page'){state.batchPage=Math.max(0,state.batchPage-1);return render();}
    if(action==='next-batch-page'){state.batchPage++;return render();}
    if(action==='close-batch-audit'){state.batchId='';return render();}
    if(action==='previous-audit-page'){state.auditPage=Math.max(0,state.auditPage-1);return render();}
    if(action==='next-audit-page'){state.auditPage++;return render();}
    if(action==='confirm-missing-balances'){
      const reason=state.host.querySelector('[data-batch-balance-reason]')?.value.trim();if(!reason||reason.length<2)return notify('请填写确认依据','error');
      reconcileReview();for(const row of state.rows)if(state.selectedSheets.has(row.sheetName)&&row.sourceBalanceCheck?.status==='missing'&&!reviewModel.issuesOf(row,categories).length)row.balanceConfirmation={reason,fingerprint:row.sourceBalanceCheck.fingerprint};
      return flagDuplicates();
    }

    if (action === 'locate-import-problem') {
      const shown=state.rows.filter(row=>state.selectedSheets.has(row.sheetName)), index=shown.findIndex(row=>row.reviewStatus==='pending');
      if(index>=0) {state.importPage=Math.floor(index/100);state.editingKey=shown[index].key;state.detailsOpen=true;render();const node=state.host.querySelector?.(`[data-import-row="${CSS.escape(shown[index].key)}"]`);node?.classList.add('fin-row-highlight');node?.scrollIntoView({block:'center'});} return;
    }
    if (action === 'duplicates-independent' || action === 'duplicates-existing') { for(const row of state.rows) if(state.selectedSheets.has(row.sheetName) && row.duplicateKind==='suspect') {row.duplicateDecision=action==='duplicates-independent'?'independent':'existing';row.allowDuplicate=false;} return flagDuplicates(); }
    if (action === 'batch-exclude-import') {const reason=String(state.host.querySelector?.('[data-batch-exclude-reason]')?.value || '').trim(), rows=state.rows.filter(row=>state.selectedSheets.has(row.sheetName) && row.reviewStatus==='pending' && row.issues.length);if(reason.length<2 || !rows.length || !window.confirm(`将 ${rows.length} 行认定为非业务行并排除？原因：${reason}`))return;for(const row of rows){row.excludedByUser=true;row.excludeReason=reason;}return flagDuplicates();}
    if (action === 'batch-import-date') {const value=state.host.querySelector?.('[data-batch-import-date]')?.value;if(!reviewModel.validDate(value)) return;for(const row of state.rows) if(state.selectedSheets.has(row.sheetName) && !reviewModel.validDate(row.recordDate)) {row.recordDate=value;row.manualFields=[...new Set([...(row.manualFields || []),'recordDate'])];} return flagDuplicates();}
    if (action === 'balance-review') { state.reviewPage = 0; selectTab('balance'); return; }
    if (action === 'cancel-balance-review') return selectTab('ledger');
    if (action === 'previous-review-page') { state.reviewPage = Math.max(0, state.reviewPage-1); return render(); }
    if (action === 'next-review-page') { state.reviewPage++; return render(); }
    if (action === 'cancel-order') { if (state.busy) return; if (JSON.stringify(state.orderRows.map(row=>row.id)) !== state.orderInitial && !confirmLeave()) return; state.mode = 'ledger';state.tab='balance'; return render(); }
    if (action === 'save-order') {
      if (state.busy || !state.canRefine) return;
      state.busy = true; state.orderError = ''; render();
      try { await request('PATCH', '/finance-transaction-order', { recordDate: state.orderDate, rows: state.orderRows.map(row => ({ id: row.id, baseVersion: row.version })) }); state.mode = 'ledger';state.tab='balance'; await load(); notify('交易顺序已保存，后续余额已重新计算'); }
      catch(error) { state.orderError = error.message; state.busy = false; render(); } return;
    }
    if (action === 'candidate-opening') {
      const candidate = state.balanceReview?.openingCandidate;
      if (!candidate || !state.canSetBalance) return;
      state.openingForm = { startDate: candidate.startDate, amount: (candidate.amountCents/100).toFixed(2), baseVersion: state.balanceReview.openingVersion || 0 };
      state.openingCandidateHint = `由 ${candidate.sourceFileName || '原表'} ${candidate.sourceSheetName || ''} 第 ${candidate.sourceRowNumber || '首'} 行余额倒推，仅供参考，请核对银行或原始账目后确认。首笔原表余额是推算依据，不能作为独立核对证明。`;
      state.openingInitial = JSON.stringify(state.openingForm); state.openingError = ''; state.mode = 'opening'; return render();
    }

    if (action === 'refine-categories') return refineCategories();
    if (action === 'apply-refinement') return applyRefinement();
    if (action === 'cancel-refinement') { if (state.refinementBusy) return; state.refinement = null; state.refinementError = ''; state.mode = 'ledger'; return render(); }
    if (action === 'clear-chart-filters') { state.chartMonth = ''; state.chartCategory = ''; state.chartSelection = null; state.categoryType = ''; state.type = ''; state.ledgerPage = 0; state.selectedIds.clear(); return refreshLedger(); }
    if (action === 'first-ledger-page') { state.ledgerPage = 0; return refreshLedger(); }
    if (action === 'last-ledger-page') { state.ledgerPage = pageRows().pages - 1; return refreshLedger(); }
    if (action === 'clear-search') {
      state.search = ''; state.ledgerPage = 0; state.selectedIds.clear();
      const input = state.host.querySelector?.('[data-field="search"]'); if (input) { input.value = ''; input.focus(); }
      return refreshLedger();
    }
    if (action === 'jump-ledger-page') {
      const input = state.host.querySelector?.('[data-page-jump]'), value = Number(input?.value), pages = pageRows().pages;
      if (!Number.isInteger(value) || value < 1 || value > pages) { const error = state.host.querySelector?.('[data-page-error]'); if (error) error.textContent = `请输入 1 至 ${pages} 的整数页码`; return; }
      state.ledgerPage = value - 1; return refreshLedger();
    }
    if (action === 'set-opening-balance') { state.openingCandidateHint = '';
      if (!state.canSetBalance || state.busy) return;
      try { const { openingBalance: opening } = await request('GET', '/finance-opening-balance');
        state.openingForm = { startDate: opening?.startDate || today(), amount: opening ? (opening.amountCents / 100).toFixed(2) : '', baseVersion: opening?.version || 0 };
        state.openingInitial = JSON.stringify(state.openingForm); state.openingError = ''; state.mode = 'opening'; render();
      } catch (error) { notify(error.message, 'error'); } return;
    }
    if (action === 'cancel-opening') { if (state.busy) return; if (JSON.stringify(state.openingForm) === state.openingInitial || confirmLeave()) { state.openingForm = null; state.mode = 'ledger'; render(); } return; }
    if (action === 'save-opening') return saveOpening();
    if (action === 'previous-ledger-page') { state.ledgerPage--; return refreshLedger(); }
    if (action === 'next-ledger-page') { state.ledgerPage++; return refreshLedger(); }
    if (action === 'dismiss-message') { state.message = ''; return render(); }
    if (action === 'previous-import-page') { state.importPage = Math.max(0, state.importPage - 1); return render(); }
    if (action === 'next-import-page') { state.importPage++; return render(); }
    if (action === 'open-narrative-ai-settings' && state.canRefine) { window.location.hash = '/settings?tab=ai-assistant'; return; }
    if (action === 'return-overview') { ++loadSequence; clearNarratives(); state.busy = false; window.location.hash = '/overview'; return; }
    if (action === 'reload') return load();
    if (action === 'all-data') { if (state.busy) return; clearNarratives(); state.periodMode = 'all'; resetDateFilters();resetExtraFilters(); state.search = ''; state.type = ''; return load(); }
    if (action === 'apply-dates') { if (state.busy) return; clearNarratives(); state.periodMode = 'manual'; state.balanceCutoff = state.endDate; resetDateFilters(); return load(); }
    if (action === 'add') { state.reviewReturn = false; state.form = formFromRecord(); state.formError = ''; state.mode = 'form'; return render(); }
    if (action === 'import') { state.mode = 'import'; return render(); }
    if (action === 'cancel-form') { if (confirmLeave()) { state.mode = 'ledger';state.tab=state.reviewReturn?'balance':state.tab; state.form = null; render(); } return; }
    if (action === 'cancel-import') { if (state.importBusy) return; if (!state.workbook || confirmLeave()) { state.mode = 'ledger'; state.workbook = null; state.rows = []; render(); } return; }
    if (action === 'save-form') return saveForm();
    if (action === 'pick-file') return selectWorkbook();
    if (action === 'retry-classification') { if (state.importBusy) return; return classifySelectedSheets(); }
    if (action === 'ai-classify') return classify();
    if (action === 'select-valid') { state.selectedRows = new Set(state.rows.filter(row => rowValid(row)).map(row => row.key)); return render(); }
    if (action === 'clear-rows') { state.selectedRows.clear(); return render(); }
    if (action === 'commit-import') return commitImport();
    if (action === 'narrative' || action === 'deep-narrative') {
      if (state.narrativeBusy || state.busy || state.datesDirty || !state.report?.recordCount) return;
      const depth = action === 'deep-narrative' ? 'deep' : 'brief';
      state.tab='analysis';state.narrativeBusy = true; state.narrativeBusyMode = depth; state.narrativeError = ''; render();
      const period = { startDate: state.report.startDate || state.startDate, endDate: state.report.endDate || state.endDate, analysisDepth: depth };
      const generation = ++narrativeGeneration, activeReport = state.report, revision = reportRevision(), activeHost = state.host;
      try {
        let result = await api.generateFinanceNarrative(period);
        if (generation !== narrativeGeneration || state.report !== activeReport || state.host !== activeHost) return;
        if (result.requiresConfirmation) {
          const estimate = result.estimate || {};
          const message = `本次${depth === 'deep' ? '深度分析' : '简报'}预计使用 ${estimate.billingUnit === 'credits' ? `${estimate.estimatedCredits} 积分` : `${estimate.estimatedTokens || '较多'} Token`}${estimate.billingUnit === 'credits' ? `，剩余 ${estimate.remainingCredits ?? '—'} 积分` : Number.isFinite(estimate.remainingTokens) ? `，剩余 ${estimate.remainingTokens} Token` : ''}，是否继续？`;
          const confirmed = window.communityConfirm ? await window.communityConfirm(message, 'AI 用量提示') : window.confirm(message);
          if (!confirmed || generation !== narrativeGeneration || state.report !== activeReport || state.host !== activeHost) return;
          result = await api.generateFinanceNarrative({ ...period, usageConfirmed: true });
        }
        if (generation === narrativeGeneration && state.report === activeReport && state.host === activeHost) {
          if (!String(result.content || '').trim()) throw new Error('AI 没有返回分析内容，请重试');
          if (depth === 'deep') { state.deepNarrative = result.content; state.deepRevision = revision; }
          else { state.narrative = result.content; state.narrativeRevision = revision; }
        }
      } catch (error) {
        if (generation === narrativeGeneration && state.report === activeReport && state.host === activeHost) {
          const message = String(error.message || '请稍后重试').replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u, '');
          state.narrativeError = `AI 分析未完成：${message}。已有报告和本机统计已保留。`;
        }
      }
      finally { if (generation === narrativeGeneration) { state.narrativeBusy = false; state.narrativeBusyMode = ''; render(); } }
      return;
    }
    if (action === 'export') {
      if (!state.canExport || state.exportDraft) return;
      state.exportDraft = { scope: 'filtered', format: 'xlsx', startDate: state.startDate, endDate: state.endDate,
        fields: new Set(presentation.exportColumns.map(column => column.key)), error: '', busy: false };
      render();
      state.host.querySelector('[data-export-option="scope"]')?.focus?.();
      return;
    }
    if (action === 'close-export' && !state.exportDraft?.busy) { state.exportDraft = null; return render(); }
    if (action === 'select-export-fields' || action === 'clear-export-fields') {
      const draft = state.exportDraft;
      if (!draft || draft.busy) return;
      draft.fields = new Set(action === 'select-export-fields' ? presentation.exportColumns.map(column => column.key) : []);
      return render();
    }
    if (action === 'save-export' || action === 'print-export') return submitExport(action === 'print-export');
    if (action === 'batch-delete') { const ids = [...state.selectedIds]; if (!ids.length || !window.confirm(`确定删除选中的 ${ids.length} 条收支记录吗？`)) return;
      try { for (const id of ids) { const row = state.records.find(item => String(item.id) === id); await request('DELETE', `/finance-records/${encodeURIComponent(id)}`, { baseVersion: row.version }); } await load(); notify('所选记录已删除'); }
      catch (error) { await load(); notify(error.message, 'error'); } return; }
  }
  async function click(event) {
    const el = event.target.closest('[data-ff-batch], [data-fin-tab], [data-detail-id], [data-detail-edit], [data-batch-records], [data-batch-audit], [data-locate-id], [data-review-edit], [data-order-date], [data-order-move], [data-action], [data-ledger-page], [data-chart-type], [data-preset], [data-edit-id], [data-delete-id], [data-remap-sheet], [data-confirm-period], [data-edit-import], [data-confirm-balance]');
    if (!el) {const row=event.target.closest('[data-ledger-row]');if(row&&!event.target.closest('button,input,select,a'))openDetail(row.dataset.ledgerRow);return;}
    if(el.dataset.ffBatch) {
      if(!state.canRefine || !window.FundsFinanceUI)return;
      try { const changed=await window.FundsFinanceUI.open({collection:el.dataset.ffCollection,batchId:el.dataset.ffBatch});if(changed)await load(); }
      catch(error){notify(error.message,'error');}return;
    }
    if(el.dataset.finTab)return selectTab(el.dataset.finTab);
    if(el.dataset.detailId)return openDetail(el.dataset.detailId);
    if(el.dataset.detailEdit){if(!state.canRefine)return;state.detailId='';state.reviewReturn=false;state.form=formFromRecord(state.records.find(r=>String(r.id)===el.dataset.detailEdit));state.mode='form';return render();}
    if(el.dataset.batchAudit){state.batchId=el.dataset.batchAudit;state.auditPage=0;return render();}
    if(el.dataset.batchRecords){clearNarratives();resetDateFilters();resetExtraFilters();state.search='';state.type='';state.batchFilter=el.dataset.batchRecords;state.periodMode='all';state.tab='ledger';state.mode='ledger';return load();}
    if (el.dataset.ledgerPage) { state.ledgerPage = Number(el.dataset.ledgerPage) - 1; return refreshLedger(); }
    if (el.dataset.chartType) { state.chartType = el.dataset.chartType; return render(); }
    if(el.dataset.confirmBalance){const row=state.rows.find(r=>r.key===el.dataset.confirmBalance);reconcileReview();const reason=(row?.balanceReviewReason||row?.balanceConfirmation?.reason||'').trim();if(reason.length<2)return notify('请填写人工确认依据','error');if(reviewModel.issuesOf(row,categories).length)return notify('请先修正日期、摘要、发生额和收支方向','error');row.balanceConfirmation={reason,fingerprint:row.sourceBalanceCheck.fingerprint};return flagDuplicates();}
    if (el.dataset.editImport) { state.editingKey = state.editingKey === el.dataset.editImport ? '' : el.dataset.editImport; return render(); }
    if (el.dataset.reviewEdit) { if (!state.canRefine) return; state.reviewReturn = true; state.form = formFromRecord(state.records.find(row => String(row.id) === el.dataset.reviewEdit)); state.mode = 'form'; return render(); }
    if (el.dataset.locateId) {
      const row = state.records.find(row => String(row.id) === el.dataset.locateId); if (!row) return;
      clearNarratives(); resetDateFilters(); resetExtraFilters(); state.search = ''; state.type = ''; state.periodMode = 'manual'; state.startDate = state.endDate = row.recordDate || row.date; state.balanceCutoff = state.endDate; state.mode = 'ledger'; state.tab='ledger'; await load();
      const index = visible().findIndex(item => String(item.id) === String(row.id)); state.ledgerPage = Math.max(0, Math.floor(index/state.pageSize)); refreshLedger();
      const node = state.host.querySelector?.(`[data-ledger-row="${CSS.escape(String(row.id))}"]`); node?.classList.add('fin-row-highlight'); node?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return;
    }
    if (el.dataset.orderDate) { if (!state.canRefine) return; if (state.mode === 'form' && !confirmLeave()) return;
      state.orderDate = el.dataset.orderDate; state.orderRows = state.records.filter(row => (row.recordDate || row.date) === state.orderDate && defaultPeriod.latestMonth([row], today())).sort((a,b) => (a.dayPosition || 0) - (b.dayPosition || 0));
      state.orderInitial = JSON.stringify(state.orderRows.map(row=>row.id)); state.orderError = ''; state.mode = 'order'; return render(); }
    if (el.dataset.orderMove !== undefined) { if (state.busy) return; const index = Number(el.dataset.orderMove), next = index + Number(el.dataset.direction); if (state.orderRows[next]) { [state.orderRows[index],state.orderRows[next]] = [state.orderRows[next],state.orderRows[index]]; render(); } return; }
    if (el.dataset.preset) { if (state.busy) return; clearNarratives(); state.periodMode = 'manual'; setPreset(el.dataset.preset); state.balanceCutoff = state.endDate; resetDateFilters(); return load(); }
    if (el.dataset.editId) { state.reviewReturn = false; state.form = formFromRecord(state.records.find(row => String(row.id) === el.dataset.editId)); state.mode = 'form'; return render(); }
    if (el.dataset.deleteId) { const row = state.records.find(item => String(item.id) === el.dataset.deleteId); if (!window.confirm('确定删除这条收支记录吗？')) return;
      try { await request('DELETE', `/finance-records/${encodeURIComponent(row.id)}`, { baseVersion: row.version }); await load(); notify('记录已删除'); } catch (error) { notify(error.message, 'error'); } return; }
    if (el.dataset.remapSheet || el.dataset.confirmPeriod) {
      if (state.importBusy || !state.workbook) return;
      const sheetName = el.dataset.remapSheet || el.dataset.confirmPeriod;
      const previous=state.sheets.find(sheet=>sheet.sheetName===sheetName);
      const periodKey=`${encodeURIComponent(sheetName)}:${el.dataset.periodHeader}`;
      const dateConfirmation=el.dataset.confirmPeriod ? {headerRowNumber:Number(el.dataset.periodHeader),year:Number(state.host.querySelector(`[data-period-year="${CSS.escape(periodKey)}"]`)?.value),month:Number(state.host.querySelector(`[data-period-month="${CSS.escape(periodKey)}"]`)?.value)} : undefined;
      if(dateConfirmation && (!Number.isInteger(dateConfirmation.year)||dateConfirmation.year<1900||dateConfirmation.year>2199||!Number.isInteger(dateConfirmation.month)||dateConfirmation.month<1||dateConfirmation.month>12)){state.importError='请选择有效的工作表年份和月份';return render();}
      const headerRowNumber = dateConfirmation ? previous.headerRowNumber : Number(state.host.querySelector(`[data-header-row="${CSS.escape(sheetName)}"]`)?.value);
      const mapping = dateConfirmation ? previous.mapping : Object.fromEntries([...state.host.querySelectorAll('[data-map-sheet]')].filter(node => node.dataset.mapSheet === sheetName).map(node => [node.dataset.mapField, node.value === '' ? null : Number(node.value)]));
      const year=dateConfirmation?undefined:state.host.querySelector(`[data-map-year="${CSS.escape(sheetName)}"]`)?.value;
      const previewId=state.workbook.previewId,sequence=++importRecognitionSequence;
      ++importBalanceSequence;state.importBusy=true;state.importError='';render();
      try { const sheet = await api.remapFinanceSheet({ previewId, sheetName, headerRowNumber, mapping, year, dateConfirmation });
        if(sequence!==importRecognitionSequence || state.workbook?.previewId!==previewId)return;
        state.sheets = state.sheets.map(item => item.sheetName === sheetName ? sheet : item); rebuildRows(new Set([sheetName]));
        state.importStatus=dateConfirmation?'年月已确认，日号日期已补全并重新校验。':'识别方式已更新，人工调整已保留。';
        await updateImportBalances();
      } catch (error) { if(sequence===importRecognitionSequence)state.importError = error.message; }
      finally { if(sequence===importRecognitionSequence){state.importBusy=false;render();} }
      return;
    }
    if (el.dataset.action) return onAction(el.dataset.action, el);
  }
  function change(event) {
    const el = event.target;
    if (el.dataset.exportOption || el.dataset.exportField) {
      const draft = state.exportDraft;
      if (!draft || draft.busy) return;
      if (el.dataset.exportField) {
        if (el.checked) draft.fields.add(el.dataset.exportField);
        else draft.fields.delete(el.dataset.exportField);
        return;
      }
      const option = el.dataset.exportOption;
      draft[option] = el.value;
      if (option === 'scope' || option === 'format') {
        draft.error = '';
        render();
        state.host.querySelector(`[data-export-option="${option}"]`)?.focus?.();
      }
      return;
    }
    if(el.dataset.columnVisible){const c=presentation.columns.find(c=>c.key===el.dataset.columnVisible);if(c&&!c.required){const values=new Set(state.columnDraft.visible);el.checked?values.add(c.key):values.delete(c.key);state.columnDraft.visible=[...values];}return;}
    if(el.dataset.columnWidth){if(state.columnDraft)state.columnDraft.widths[el.dataset.columnWidth]=Number(el.value);return;}
    if(el.dataset.extraFilter){if(!['categoryFilter','counterpartyFilter','amountMin','amountMax','balanceFilter'].includes(el.dataset.extraFilter))return;state[el.dataset.extraFilter]=el.value;state.ledgerPage=0;state.selectedIds.clear();return refreshLedger();}
    if (state.importBusy && (el.dataset.sheet || el.dataset.action==='all-sheets')) return render();
    if (el.dataset.action === 'all-sheets') { state.selectedSheets = new Set(el.checked ? state.sheets.map(s => s.sheetName) : []); rebuildRows(); return classifySelectedSheets(); }
    if (el.dataset.action === 'select-all-records') { for (const row of pageRows().items) el.checked ? state.selectedIds.add(String(row.id)) : state.selectedIds.delete(String(row.id)); return refreshLedger(); }
    if (el.dataset.sheet) { el.checked ? state.selectedSheets.add(el.dataset.sheet) : state.selectedSheets.delete(el.dataset.sheet); rebuildRows(); return classifySelectedSheets(); }
    if (el.dataset.recordId) { el.checked ? state.selectedIds.add(el.dataset.recordId) : state.selectedIds.delete(el.dataset.recordId); return refreshLedger(); }
    if (el.dataset.duplicateDecision) {const row=state.rows.find(item=>item.key===el.dataset.duplicateDecision);if(row) row.duplicateDecision=el.value;return flagDuplicates();}
    if (el.dataset.totalReason) { state.totalAcknowledgements[el.dataset.totalReason] = el.value; return render(); }
    if (el.dataset.balanceReason) {const row=state.rows.find(r=>r.key===el.dataset.balanceReason);if(row)row.balanceReviewReason=el.value;return;}
    if (el.dataset.excludeReason) { const row=state.rows.find(item=>item.key===el.dataset.excludeReason); if(row) row.excludeReason=el.value; return flagDuplicates(); }
    if (el.dataset.importKey) { const row = state.rows.find(item => item.key === el.dataset.importKey); if (row) row.excludedByUser = !el.checked; return flagDuplicates(); }
    if (el.dataset.allowDuplicate) { const row = state.rows.find(item => item.key === el.dataset.allowDuplicate); row.allowDuplicate = el.checked; if (!el.checked) state.selectedRows.delete(row.key); return render(); }
    if (el.dataset.rowKey) { const row = state.rows.find(item => item.key === el.dataset.rowKey); if (!row) return;
      row.manualFields = [...new Set([...(row.manualFields || []), el.dataset.rowField === 'amount' ? 'amountCents' : el.dataset.rowField])];
      if(el.dataset.rowField==='sourceBalanceCents')row.sourceBalanceCents=reviewModel.parseMoney(el.value);
      else if(el.dataset.rowField==='sourceOrder')row.sourceOrder=Number.isSafeInteger(Number(el.value))?Number(el.value):null;
      else if (el.dataset.rowField === 'amount') row.amountCents = reviewModel.parseMoney(el.value);
      else row[el.dataset.rowField] = el.value;
      if (el.dataset.rowField === 'category') row.categorySource = 'manual';
      if (el.dataset.rowField === 'recordType') { row.category = categories[row.recordType]?.includes(row.category) ? row.category : (row.recordType === 'income' ? '其他收入' : '其他支出'); row.categorySource = 'manual'; }
      flagDuplicates(); return; }
    if (el.dataset.form) { state.form[el.dataset.form] = el.value; if (el.dataset.form === 'recordType') { state.form.category = categories[el.value][0]; render(); } return; }
    if (el.dataset.field === 'chartMode') { state.chartMode = ['auto','summary','detail'].includes(el.value) ? el.value : 'auto'; return render(); }
    if (el.dataset.field === 'pageSize') { state.pageSize = [10, 20, 50, 100].includes(Number(el.value)) ? Number(el.value) : 20; state.ledgerPage = 0;rememberPreferences(); return refreshLedger(); }
    if (el.dataset.field) { if (['startDate','endDate'].includes(el.dataset.field)) { state.datesDirty = true; clearNarrativeDisplay(); refreshNarrativePanel(); } state[el.dataset.field] = el.value; if (el.dataset.field === 'type') { if (state.categoryType !== el.value) { state.chartCategory = ''; state.chartSelection = null; } state.ledgerPage = 0; state.selectedIds.clear(); refreshLedger(); } }
  }
  window.CommunityFinanceWorkspace = { async mount(host) { state.host = host; state.exportDraft = null; state.canExport = false; state.datesDirty = false; clearNarratives(); state.reviewReturn = false; state.mode = 'ledger'; state.periodMode = 'all'; state.pageSize = 20; state.report = null; state.loadError = ''; state.narrative = ''; state.deepNarrative = ''; state.narrativeRevision = ''; state.deepRevision = ''; state.narrativeError = ''; state.chartSelection = null; state.chartCategory = ''; state.chartMonth = ''; state.type = ''; state.search = ''; state.balanceCutoff = today(); state.startDate = ''; state.endDate = '';state.records=[];state.balanceReview=null;state.accountBalance=null;state.balanceError='';state.preferences=presentation.preferences();state.preferenceKey='';state.selectedIds.clear();state.tab='ledger';state.detailId='';state.moreFilters=false;state.columnSettings=false;state.batchLoaded=false;state.batchBusy=false;state.batches=[];state.batchError='';state.batchId='';state.batchPage=0;state.auditPage=0;++batchSequence;resetExtraFilters();
    try { const status = await api.getLocalAuthStatus?.(); const main = status?.authenticated === true && ['main_account', 'unit_admin'].includes(status.account?.role) && String(status.account.mainAccountId || status.account.id) === String(status.account.id); state.canRefine = main; state.canSetBalance = main; state.canExport = main || (status?.authenticated === true && status.account?.role === 'member' && ['view', 'export'].every(action => status.account.permissions?.finance?.includes(action)));state.preferenceKey='community.finance.ui.v1:'+String(status.account?.mainAccountId||status.account?.id||'local')+':'+String(status.account?.id||'local');let saved;try{saved=JSON.parse(window.localStorage?.getItem(state.preferenceKey)||'null');}catch{}state.preferences=presentation.preferences(saved);state.pageSize=state.preferences.pageSize; } catch { state.canSetBalance = false; state.canRefine = false; } host.addEventListener('click', click); host.addEventListener('change', change);
    host.addEventListener('toggle', event => { if (event.target.hasAttribute('data-import-details')) state.detailsOpen = event.target.open; }, true);
    host.addEventListener('compositionstart', event => { if (event.target.dataset.field === 'search') composing = true; });
    host.addEventListener('compositionend', event => {
      if (event.target.dataset.field !== 'search') return;
      composing = false; state.search = event.target.value; state.ledgerPage = 0; state.selectedIds.clear();
      // Keep the search input in place even when a background update completed.
      if (pendingRender) {
        pendingRender = false;
        const input = event.target, position = input.selectionStart;
        render();
        const replacement = host.querySelector?.('[data-field="search"]'); replacement?.focus(); replacement?.setSelectionRange(position, position);
      } else refreshLedger();
    });
    host.addEventListener('input', event => { if (event.target.dataset.field === 'search') {
      if (composing || event.isComposing) return;
      state.search = event.target.value; state.ledgerPage = 0; state.selectedIds.clear(); refreshLedger(); }
      else if(event.target.dataset.extraFilter){if(!event.isComposing)change(event);}
      else if (['startDate','endDate'].includes(event.target.dataset.field)) { state[event.target.dataset.field] = event.target.value; state.datesDirty = true; clearNarrativeDisplay(); refreshNarrativePanel(); }
      else if (event.target.dataset.opening) state.openingForm[event.target.dataset.opening] = event.target.value;
      else if (event.target.dataset.form) state.form[event.target.dataset.form] = event.target.value;
      else if(!event.isComposing&&(event.target.dataset.rowKey||event.target.dataset.excludeReason||event.target.dataset.balanceReason))change(event); });
    host.addEventListener('keydown', event => { if(state.detailId){if(event.key==='Escape'){event.preventDefault();clearDetail();return;}if(event.key==='Tab'){const panel=state.host.querySelector?.('.fin-detail-panel');const nodes=[...(panel?.querySelectorAll('button:not([disabled]),summary,[tabindex="0"]')||[])].filter(n=>n.getClientRects().length);const first=nodes[0],last=nodes.at(-1);if(first&&last&&((event.shiftKey&&event.target===first)||(!event.shiftKey&&event.target===last))){event.preventDefault();(event.shiftKey?last:first).focus();}}} if (event.key === 'Enter' && event.target.hasAttribute?.('data-page-jump')) { event.preventDefault(); onAction('jump-ledger-page'); } });
    await load(); }, async resume(){if(state.mode!=='ledger')return;state.exportDraft=null;clearNarratives();resetDateFilters();resetExtraFilters();state.search='';state.type='';state.tab='ledger';state.periodMode='all';state.detailId='';state.columnSettings=false;state.moreFilters=false;state.batchBusy=false;state.batchLoaded=false;++batchSequence;await load();} };
}());
