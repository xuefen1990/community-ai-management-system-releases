'use strict';

(function contractFeeWorkspace(root) {
  const model = root.ContractFeeModel;
  const api = root.communityFoundationApi || root.api;
  const featureKeys = ['resourceContracts', 'contractFeeLedgers', 'contractFeeBatches', 'contractFeeReceipts', 'contractFeeAdvances', 'contractFeeDistributionPlans', 'contractFeeDistributionBatches', 'disbursementCategories', 'disbursementBatches', 'disbursementRecycleBin', 'disbursementProfiles', 'farmlandSubsidyLedgers'];
  const fundsCollections=[...featureKeys,'settings','personnel','households','village_groups','landParcel','lands','residentOperationLog','disbursementTemplates','fundsResidentLinks','fundsWorkbookProjects'];
  const readFundsDatabase=()=>api.readDb({collections:fundsCollections});
  const state = { database: null, view: 'workbooks', batchListStatus: 'unfinished', managementCategoryId: '', settingsCategoryId: '', modal: null, importDraft: null, subsidySelections: {}, evidenceContractId: '', disbursementQuery: '', disbursementPage: 1, disbursementPageSize: 20, historyYear: String(new Date().getFullYear()), historyProject: '', historyGroup: '', historyBatchSource: '', historyAccounts: new Set(), historyStatus: '', historyPeoplePageSize: 20, historyDetailOpen: false, summaryExpanded: false, historyCategory: '', historyBatchId: '', historyPeoplePage: 1, historyCategoriesExpanded: false, historyCategoryQuery: '', fundsYear: String(new Date().getFullYear()), contractFeeQuery: '' };
  let workbenchAssets;
  let eventsInstalled = false;
  let fundsLayoutObserver;
  let registrationBusy = false;
  let historicalPreflightBusy = false;
  let historicalQueue = null;
  let subsidyRecycleBusy = false;
  let planRecycleBusy=false;
  const subsidyAutoTasks = new Map();
  let subsidyResidentBusy = false;
  let subsidyIssueRequest = 0;
  let subsidyDataReviewBusy = false;

  async function ensureDisbursementWorkbenchAssets() {
    if (!workbenchAssets) {
      workbenchAssets = (async () => {
        const loadScript = (src) => new Promise((resolve, reject) => { const node = document.createElement('script'); node.src = src; node.onload = resolve; node.onerror = () => { node.remove(); reject(new Error('资金发放编辑器加载失败，请重试')); }; document.head.appendChild(node); });
        await new Promise((resolve, reject) => { const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'css/disbursement-workbench.css'; css.onload = resolve; css.onerror = () => { css.remove(); reject(new Error('编辑器样式加载失败，请重试')); }; document.head.appendChild(css); });
        if (!root.DisbursementWorkbenchModel) await loadScript('../shared/disbursement-workbench-model.js');
        if (!root.DisbursementWorkbench) await loadScript('js/disbursement-workbench.js');
      })().catch((error) => { workbenchAssets = null; throw error; });
    }
    await workbenchAssets;
  }
  async function openDisbursementWorkbench(template, batch, initialItems, category, preview = false, initialPeriod, unifiedPreview = false) {
    if(batch?.contractFeeDistributionBatchId && !unifiedPreview)return openContractFeeDistributionBatch(batch.contractFeeDistributionBatchId);
    await ensureDisbursementWorkbenchAssets();
    if (document.getElementById('disbursement-workbench')) return;
    // A historical association check can finish while editor assets are loading.
    await root.FundsResidentLinking?.settled?.();
    const opened = ensureCollections(await readFundsDatabase());
    if (document.getElementById('disbursement-workbench')) return;
    if (batch) {
      batch = opened.disbursementBatches.find((item) => item.id === batch.id);
      if (!batch || batch.recycleInfo || opened.contractFeeDistributionBatches.some((item) => item.id === batch.contractFeeDistributionBatchId && item.voidedAt)) throw new Error('本批次已撤销或删除，请返回项目查看最新记录');
    }
    state.database = opened;
    // Compare only the target being edited; do not overwrite new resident/history data with a stale renderer database.
    let expected = batch ? JSON.stringify(batch) : null;
    const saveTarget = async (next) => {
      const latest = ensureCollections(await readFundsDatabase());
      const index = latest.disbursementBatches.findIndex((item) => item.id === next.id);
      const current = index >= 0 ? latest.disbursementBatches[index] : null;
      if ((current ? JSON.stringify(current) : null) !== expected) throw new Error('本批次已被其他操作修改，请关闭后重新打开，避免覆盖新数据');
      if (index >= 0) latest.disbursementBatches[index] = next; else latest.disbursementBatches.push(next);
      if (next.contractFeeDistributionBatchId) {
        const sourceIndex = latest.contractFeeDistributionBatches.findIndex((item) => item.id === next.contractFeeDistributionBatchId);
        if (sourceIndex >= 0) latest.contractFeeDistributionBatches[sourceIndex] = syncContractFeeDistributionBatchFromPrintBatch(latest.contractFeeDistributionBatches[sourceIndex], next);
      }
      const result = await api.writeDb(latest); if (!result?.ok) throw new Error(result?.error || '保存失败');
      const saved = latest.disbursementBatches.find((item) => item.id === next.id);
      expected = JSON.stringify(saved); state.database = latest; state.pendingDisbursementImport = null;
      try { if (typeof dbState !== 'undefined') dbState = latest; } catch (_error) { /* isolated renderer */ }
      return structuredClone(saved);
    };
    return root.DisbursementWorkbench.open({
      unifiedContract: Boolean(batch?.contractFeeDistributionBatchId),
      legacyContractTestFlag: legacyContractTestFlag(batch),
      model, template: batch?.templateSnapshot || template, batch, initialItems, initialPeriod, category: category || {}, preview,
      contractFeeAllocationSource: batch?.contractFeeAllocationSnapshot || state.database.contractFeeDistributionBatches.find(item => item.id === batch?.contractFeeDistributionBatchId),
      people: state.database.personnel, history: state.database.disbursementBatches, villageName: state.database.settings?.villageName || '', saveBatch: saveTarget,
      closed: async () => { state.modal = null; if(batch?.contractFeeDistributionBatchId && state.view === 'contract-fee')await root.ContractFeeLedgerUI.resume(); else renderShell(); },
      notify,
      export: (id) => exportTemplateBatch(id),
      complete: (id, allPaid = false) => completeDisbursementPayments(id, allPaid),
      listPrinters: () => api.listDisbursementPrinters(),
      selectAndReadExcel: () => api.selectAndReadDisbursementExcel(),
      printPages: (value) => api.printDisbursementPages(value),
      prepare: (value) => { assertContractFeePrintBatchReady(value); return saveTarget(model.prepareTemplateDisbursementBatch(value)); },
      markPrinted: (value) => { assertContractFeePrintBatchReady(value); return saveTarget(model.markTemplateDisbursementPrinted(value)); },
      beforePrint: (value) => assertContractFeePrintBatchReady(value),
      saveTemplate: async (value, asCopy) => {
        const latest = ensureCollections(await readFundsDatabase());
        const next = model.normalizeDisbursementTemplate({ ...value, id: asCopy ? `template-${root.crypto.randomUUID()}` : value.id, key: asCopy ? `custom_${root.crypto.randomUUID()}` : value.key, builtIn: asCopy ? false : value.builtIn });
        const index = latest.disbursementTemplates.findIndex((item) => item.id === next.id);
        if (asCopy) latest.disbursementTemplates.push(next);
        else { if (index < 0) throw new Error('原模板不存在，请另存为新模板'); latest.disbursementTemplates[index] = next; }
        const result = await api.writeDb(latest); if (!result?.ok) throw new Error(result?.error || '模板保存失败');
        state.database = latest; notify(asCopy ? '已另存为新模板' : '已更新模板；已有批次保持原版式');
      },
    });
  }

  const text = (value) => String(value ?? '').trim();
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
  const money = (cents) => `¥${model.centsToYuan(cents)}`;
  const yuanValue = (cents) => model.centsToYuan(cents || 0);
  const today = () => new Date().toISOString().slice(0, 10);
  const selected = (left, right) => (String(left ?? '') === String(right ?? '') ? ' selected' : '');
  const checked = (value) => (value ? ' checked' : '');
  const findById = (collection, id) => (state.database?.[collection] || []).find((item) => item.id === id);
  const contractFor = (id) => findById('resourceContracts', id);
  const ledgerForContract = (contractId) => (state.database?.contractFeeLedgers || []).find((item) => item.contractId === contractId);
  const contractFeeDistributionPlanFor = (id) => findById('contractFeeDistributionPlans', id);
  const contractFeeDistributionBatchFor = (id) => findById('contractFeeDistributionBatches', id);
  const landItems = () => (state.database?.landParcel?.length ? state.database.landParcel : state.database?.lands) || [];
  const landName = (land) => text(land?.land_name || land?.name || land?.parcel_name || land?.code || land?.id);
  const statusLabels = { draft: '草稿', prepared: '待打印', printed: '已打印', reviewed: '已核对', exported: '已导出', partial: '部分发放', completed: '已完成' };
  const paymentLabels = { pending: '待发放', unpaid: '未发放', failed: '发放失败', paid: '已发放' };
  const { managementCategoryFor, templatesForCategory, categoryBatches, categoryFlow, categoryEntryMode, settingsCategoryFor, rosterForCategory, categoryDisplayName, renderSpecialEntries, renderManagementCategory, renderFundsSettings, renderFundsSettingsCategory, renderOverview, filteredHistory, batchMatchesQuery, historyCategoryKey, renderFundsHistory, batchSyncBadge, renderFundsTable, renderDisbursementList, renderTemplateLibrary, renderDisbursementRecycleBin, templateLabel, templateFor, residentLabel, renderProfiles, renderSubsidyLedgers, renderContractFeeDistributionPlans, renderLedgers, renderBatches, renderIssues } = root.createContractFeeViews({ contractFor, escapeHtml, findById, ledgerForContract, model, money, paymentLabels, state, statusBadge, text });

  function notify(message, type = 'success') {
    if (typeof root.showToast === 'function') root.showToast(message, type);
    else root.alert(message);
  }

  function ensureCollections(database) {
    for (const key of featureKeys) if (!Array.isArray(database[key])) database[key] = [];
    if (!Array.isArray(database.personnel)) database.personnel = [];
    if (!Array.isArray(database.residentOperationLog)) database.residentOperationLog = [];
    model.normalizeDisbursementCollections(database);
    return database;
  }

  const homeCollections = ['settings', 'disbursementCategories', 'disbursementBatches', 'contractFeeDistributionPlans', 'fundsWorkbookProjects', 'farmlandSubsidyLedgers'];
  let databaseLoad, homeOnly = false;
  function loadHome() { return loadDatabase(state.view === 'workbooks'); }
  async function loadDatabase(home = false) {
    if (!api?.readDb) throw new Error('当前环境无法读取业务数据');
    if (databaseLoad) {
      await databaseLoad;
      if (home || !homeOnly) return state.database;
      return loadDatabase();
    }
    databaseLoad=(async()=>{
      const [data,status]=await Promise.all([home ? api.readDb({collections:homeCollections}) : readFundsDatabase(),Promise.resolve(api.getLocalAuthStatus?.()).catch(()=>null)]);
      state.database=ensureCollections(data);homeOnly=home;state.canFinance=false;state.identityFingerprint='';const account=status?.account;
      if(status?.authenticated&&account)state.identityFingerprint=JSON.stringify([account.id||account.phone,account.mainAccountId||account.id,account.workspaceId]);
      state.canFinance=status?.authenticated===true&&['main_account','unit_admin'].includes(account?.role)&&String(account.mainAccountId||account.id)===String(account.id);
      return state.database;
    })().finally(()=>{databaseLoad=null;});return databaseLoad;
  }

  function syncContractFeeDistributionBatchFromPrintBatch(source, printBatch) {
    if (!source || !printBatch) return source;
    let next = structuredClone(source);
    next.groups = (next.groups || []).map((group) => {
      const rows = new Map((printBatch.items || []).filter((item) => text(item.contractFeeSourceItemId)).map((item) => [text(item.contractFeeSourceItemId), item]));
      const items = (group.items || []).map((item) => {
        const row = rows.get(text(item.id));
        if (!row) return item;
        const customData = structuredClone(item.customData || {});
        (group.fieldDefinitions || []).filter((field) => !field.builtIn).forEach((field) => {
          if (row.customData?.[field.id] !== undefined) customData[field.id] = row.customData[field.id];
          else if (row.customData?.[field.label] !== undefined) customData[field.id] = row.customData[field.label];
        });
        return { ...item, personId: text(row.personId), recipientPersonId: text(row.personId), name: text(row.name), recipientName: text(row.name), idCard: text(row.idCard), phone: text(row.phone), bankCard: text(row.bankCard), bankName: text(row.bankName), notes: text(row.remark), customData };
      });
      return { ...group, items };
    });
    for (const row of printBatch.items || []) {
      const group = next.groups.find((entry) => entry.items?.some((item) => text(item.id) === text(row.contractFeeSourceItemId)));
      const item = group?.items.find((entry) => text(entry.id) === text(row.contractFeeSourceItemId));
      if (!group || !item || Number(item.finalAmountCents || 0) === Number(row.amountCents || 0)) continue;
      next = model.adjustContractFeeBatchItem(next, { groupId: group.id, itemId: item.id, amount: model.centsToYuan(row.amountCents), reason: text(row.adjustmentReason) || '打印预览手工调整' });
    }
    next.title = text(printBatch.title) || next.title; next.batchDate = text(printBatch.batchDate) || next.batchDate; next.status = text(printBatch.status) || next.status; next.updatedAt = new Date().toISOString();
    return next;
  }

  function assertContractFeePrintBatchReady(batch) {
    if (!batch?.contractFeeDistributionBatchId) return;
    const source = contractFeeDistributionBatchFor(batch.contractFeeDistributionBatchId);
    if (!source) throw new Error('承包费原始批次不存在，无法核对打印金额');
    const validation = model.validateContractFeeDistributionBatch(source);
    if (!validation.ok) throw new Error(`承包费发放表尚不能打印：${validation.errors.join('；')}`);
  }

  async function openEvidenceSource(source = {}) {
    await loadDatabase();
    const batchId = text(source.batchId);
    if (!batchId) throw new Error('这条查询依据缺少发放批次编号，暂时无法定位原始台账');
    if (source.source === '通用发放批次') {
      const batch = findById('disbursementBatches', batchId);
      if (!batch) throw new Error('对应的通用发放批次已不存在，无法打开原始台账');
      state.view = 'general-batches'; state.batchListStatus = 'all';
      state.disbursementQuery = ''; state.disbursementPage = 1;
      renderShell();
      disbursementBatchModal(batch);
      return;
    }
    if (source.source === '合同发放批次') {
      const batch = findById('contractFeeBatches', batchId);
      if (!batch) throw new Error('对应的合同发放批次已不存在，无法打开原始台账');
      state.view = 'batches';
      renderShell();
      batchModal(batch, true);
      return;
    }
    throw new Error('暂不支持打开这类原始台账');
  }

  async function openRecordSource(source = {}) {
    if (source.kind !== 'contract') throw new Error('暂不支持打开这类原始台账');
    await loadDatabase();
    const contract = findById('resourceContracts', text(source.id));
    if (!contract) throw new Error('对应合同已不存在，无法定位原始台账');
    state.evidenceContractId = contract.id;
    state.view = 'ledger';
    renderShell();
  }

  async function saveDatabase(message) {
    const result = await api.writeDb(state.database);
    if (!result?.ok) throw new Error(result?.error || '保存失败');
    try { if (typeof dbState !== 'undefined') dbState = state.database; } catch (_error) { /* legacy renderer may be unavailable in isolated tests */ }
    if (message) notify(message);
  }

  async function registerPaymentAttempts(requests, apply) {
    if (registrationBusy) return false;
    const review = root.FundsDuplicateReview;
    if (!review) throw new Error('重复办理核对组件未加载，请重新打开资金发放中心');
    const expected = requests.map((request) => ({ ...request, snapshot: JSON.stringify(request.batch) }));
    registrationBusy = true;
    let accepted = null;
    try {
      for (;;) {
        const latest = ensureCollections(await readFundsDatabase());
        const resolved = expected.map((request) => {
          const current = latest[request.collection]?.find((batch) => batch.id === request.batch.id);
          if (request.isNew ? Boolean(current) : !current || JSON.stringify(current) !== request.snapshot) throw new Error('本批次已被其他操作修改，请重新打开后核对，未登记本次结果');
          return { ...request, batch: request.isNew ? request.batch : current };
        });
        const reviewRequests = resolved.map(request => request.formalizeLegacyTest ? { ...request, batch: { ...request.batch, isTest: false } } : request);
        const report = review.find(latest, reviewRequests), signature = review.signature(report);
        if (report.matches.length && accepted?.signature !== signature) {
          const reviewDatabase = { ...latest };
          for (const collection of ['disbursementBatches', 'contractFeeBatches']) reviewDatabase[collection] = [...latest[collection], ...resolved.filter((entry) => entry.isNew && entry.collection === collection).map((entry) => entry.batch)];
          const decision = await review.confirm(report, { database: reviewDatabase, reason: accepted?.reason || '', changed: Boolean(accepted) });
          if (!decision) return false;
          accepted = { signature, reason: text(decision.reason) };
          if (!accepted.reason) throw new Error('请填写本次继续登记的核对说明');
          // Read again after the user reviews: a newly-paid batch must prompt again.
          continue;
        }
        await apply(latest, resolved);
        for (const request of resolved) {
          const record = report.matches.length && review.approval(report, request, accepted.reason);
          if (record) {
            const target = latest[request.collection].find((batch) => batch.id === request.batch.id);
            target.duplicatePaymentReviews = [...(target.duplicatePaymentReviews || []), record];
          }
        }
        const result = await api.writeDb(latest);
        if (!result?.ok) throw new Error(result?.error || '保存失败');
        state.lastPaymentResidentLinks = result.residentLinks;
        state.database = latest;
        try { if (typeof dbState !== 'undefined') dbState = latest; } catch (_error) { /* isolated renderer */ }
        return true;
      }
    } finally { registrationBusy = false; }
  }

  function icon() {
    return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h4M15 13h2M7 17h4M15 17h2"/></svg>';
  }

  function injectWorkspace(container) {
    if (document.getElementById('tab-contract-fees')) return;
    const menu = document.querySelector('.sidebar-menu');
    const financeButton = menu?.querySelector('[data-target="tab-finance"]');
    if (menu && !container) {
      const button = document.createElement('button');
      button.className = 'menu-item';
      button.dataset.target = 'tab-contract-fees';
      button.innerHTML = `${icon()}<span>资金发放中心</span>`;
      financeButton?.insertAdjacentElement('afterend', button) || menu.appendChild(button);
    }
    const section = document.createElement('section');
    section.className = container ? 'tab-content foundation-extension-content' : 'tab-content hidden';
    section.id = 'tab-contract-fees';
    section.innerHTML = '<div class="cf-shell"><div class="cf-empty">资金发放中心正在加载…</div></div>';
    (container || document.querySelector('.app-main'))?.appendChild(section);
  }

  function statusBadge(status) {
    const css = status === 'completed' || status === 'paid' || status === 'reimbursed' ? 'ok' : status === 'failed' ? 'danger' : status === 'draft' || status === 'pending' || status === 'unpaid' || status === 'pending_reimbursement' ? 'warn' : '';
    return `<span class="cf-badge ${css}">${escapeHtml(statusLabels[status] || paymentLabels[status] || ({ pending_reimbursement: '待归还垫付款', reimbursed: '已归还' })[status] || status)}</span>`;
  }

  function stats() {
    const formal = state.database.disbursementBatches.filter((batch) => !batch.isTest && !batch.recycleInfo);
    const annual = formal.filter((batch) => text(batch.batchDate || batch.period || batch.completedAt).slice(0, 4) === state.fundsYear);
    const completed = annual.filter((batch) => batch.status === 'completed');
    const pending = formal.filter((batch) => batch.status !== 'completed');
    const paidItems = annual.flatMap((batch) => (Array.isArray(batch.items) ? batch.items : []).filter((item) => item.paymentStatus === 'paid' || (batch.status === 'completed' && !item.paymentStatus)));
    const projects=(state.database.fundsWorkbookProjects||[]).filter(p=>!p.deletedAt&&!p.isTest&&!p.recycleInfo), annualProjects=projects.filter(p=>String(p.year)===String(state.fundsYear));
    const projectPaid=annualProjects.flatMap(p=>p.entries||[]).filter(e=>(e.attempts||[]).some(a=>a.status==='paid'));
    const paidValue=e=>(e.attempts||[]).reduce((sum,a)=>sum+(a.status==='paid'?Number(a.amountCents||0):a.status==='returned'?-Number(a.amountCents||0):0),0);
    return {
      totalCents: projectPaid.reduce((sum,e)=>sum+paidValue(e),0)+paidItems.reduce((sum, item) => sum + Number(item.amountCents || 0), 0),
      completed: completed.length+annualProjects.filter(p=>p.status==='completed').length,
      pendingReview: pending.length+projects.filter(p=>p.status!=='completed').length,
      pendingCents: projects.filter(p=>p.status!=='completed').flatMap(p=>p.entries||[]).reduce((sum,e)=>sum+Math.max(0,Number(e.amountCents||0)-paidValue(e)),0)+pending.flatMap((batch) => batch.items || []).filter((item) => item.paymentStatus !== 'paid').reduce((sum, item) => sum + Number(item.amountCents || 0), 0),
      recipientCount: paidItems.length+projectPaid.filter(e=>paidValue(e)>0).length,
      missingBankCardCount: paidItems.filter((item) => !text(item.bankCard)).length,
    };
  }

  function renderShell() {
    const section = document.querySelector('#tab-contract-fees .cf-shell');
    if (!section || !state.database) return;
    section.classList?.toggle('cf-history-shell', ['all', 'history', 'unfinished', 'general-batches', 'archive-all', 'management-category'].includes(state.view));
    const showSummary = state.view === 'overview' || state.summaryExpanded;
    const summary = showSummary ? stats() : null;
    const years = [...new Set([String(new Date().getFullYear()), state.fundsYear, ...(state.database.fundsWorkbookProjects||[]).filter(p=>!p.deletedAt&&!p.isTest).map(p=>text(p.year)), ...state.database.disbursementBatches.map((batch) => text(batch.batchDate || batch.period || batch.completedAt).slice(0, 4)).filter((year) => /^\d{4}$/u.test(year))])].sort().reverse();
    const active = ['all', 'unfinished', 'history', 'general-batches', 'archive-all', 'recycle-bin'].includes(state.view) ? 'all' : ['settings-category', 'templates'].includes(state.view) ? 'settings' : ['overview','special','management-category', 'contract-fee', 'subsidies', 'ledger', 'batches', 'issues'].includes(state.view) ? 'workbooks' : state.view;
    section.innerHTML = `<div class="cf-header cf-funds-header"><div><span class="cf-funds-eyebrow">资金办理工作台</span><h2>资金发放中心</h2><p>办理发放、核对金额，保留每批记录。</p></div><div class="cf-actions"><button type="button" class="btn btn-outline" data-cf-action="choose-disbursement-import-type">导入整套 Excel</button>${root.api?.historicalDisbursementImport ? '<button type="button" class="btn btn-outline" data-cf-action="historical-import-queue">导入历史发放表</button>' : ''}<button type="button" class="btn btn-primary" data-cf-action="choose-disbursement-type">＋ 新建年度项目</button></div></div>
      <div class="cf-nav cf-funds-nav"><div role="group" aria-label="资金发放分区">${[['workbooks', '年度项目'], ['all', '发放历史'], ['settings', '模板与设置']].map(([key, label]) => `<button type="button" class="${active === key ? 'active' : ''}" data-cf-view="${key}" aria-current="${active === key ? 'page' : 'false'}">${label}</button>`).join('')}</div><div class="cf-funds-summary-tools"><button type="button" data-cf-action="toggle-funds-summary" aria-expanded="${state.summaryExpanded}" aria-label="${state.summaryExpanded ? '收起年度总览' : '展开年度总览'}">${state.summaryExpanded ? '收起总览' : '年度总览'}</button>${showSummary ? `<label class="cf-funds-year">总览年度<select id="cf-funds-year" aria-label="总览统计年度">${years.map((year) => `<option value="${escapeHtml(year)}"${selected(year, state.fundsYear)}>${escapeHtml(year)} 年</option>`).join('')}</select></label>` : ''}</div></div>
      ${showSummary ? `<div class="cf-stats cf-funds-stats${state.summaryExpanded ? '' : ' compact'}" aria-label="年度总览，待办包含全部年度"><div class="cf-stat green"><span>${escapeHtml(state.fundsYear)} 年正式已发放</span><strong>${money(summary.totalCents)}</strong><small>${summary.completed} 笔已完成</small></div><div class="cf-stat warn"><span>全部年度待继续办理</span><strong>${summary.pendingReview} 笔</strong><small>草稿和待登记记录</small></div><div class="cf-stat"><span>全部年度待办理金额</span><strong>${money(summary.pendingCents)}</strong><small>不计入正式已发放</small></div><div class="cf-stat"><span>${escapeHtml(state.fundsYear)} 年涉及人次</span><strong>${summary.recipientCount} 人次</strong><small>银行卡缺失 ${summary.missingBankCardCount} 人次</small></div></div>` : ''}<div data-funds-resident-link-target></div><div id="cf-view"></div>`;
    section.querySelector('#cf-funds-year')?.addEventListener('change', (event) => { state.fundsYear = event.target.value; renderShell(); });
    if(root.FundsResidentLinking)root.FundsResidentLinking.mount(section.querySelector('[data-funds-resident-link-target]'),root.api||api,{refresh:()=>root.ContractFeeWorkspace.resume()});
    renderView();
  }

  function existingFundsRows() {
    const rows=[];
    for(const ledger of state.database.farmlandSubsidyLedgers||[]){if(model.isFarmlandSubsidyRecycled(ledger))continue;const summary=model.summarizeFarmlandSubsidyLedger(ledger);rows.push({id:ledger.id,legacyType:'farmland',category:'farmland',sourceLabel:'地力补贴台账',name:ledger.name||`${ledger.year}年地力保护补贴`,year:String(ledger.year),count:summary.totalRecords,totalCents:summary.totalAmountCents,paidCents:null,status:model.validateFarmlandSubsidyLedger(ledger).pendingRecordCount?'draft':'reviewed'});}
    for(const plan of state.database.contractFeeDistributionPlans||[]){if(plan.isTest||plan.deletedAt||plan.recycleInfo)continue;rows.push({id:plan.id,legacyType:'contract',category:'contract',sourceLabel:'承包费方案',name:plan.parcelName||'承包费发放',year:String(plan.year),count:(plan.groups||[]).reduce((n,g)=>n+(g.items||[]).length,0),totalCents:(plan.groups||[]).reduce((n,g)=>n+Number(g.allocatedAmountCents||0),0),paidCents:null,status:plan.status||'draft'});}
    for(const batch of state.database.disbursementBatches||[]){if(batch.isTest||batch.recycleInfo)continue;rows.push({id:batch.id,legacyType:'batch',category:(()=>{const code=state.database.disbursementCategories.find(c=>c.id===batch.categoryId)?.code;return ['salary','public_service_salary'].includes(code)||['position_salary','public_service'].includes(batch.templateKey)?'salary':code==='casual_labor'?'labor':code==='subsidy'?'farmland':code==='contract_fee'?'contract':'custom';})(),templateId:batch.templateId||batch.templateKey,sourceLabel:'已有发放批次',name:batch.workItem||batch.name||batch.categoryName||batch.templateSnapshot?.name||'发放批次',year:text(batch.batchDate||batch.period||batch.completedAt).slice(0,4),count:(batch.items||[]).length,totalCents:(batch.items||[]).reduce((n,e)=>n+Number(e.amountCents||0),0),paidCents:(batch.items||[]).filter(e=>e.paymentStatus==='paid'||batch.status==='completed'&&!e.paymentStatus).reduce((n,e)=>n+Number(e.amountCents||0),0),status:batch.status});}
    return rows.sort((a,b)=>b.year.localeCompare(a.year));
  }

  async function openExistingFunds(kind,id) {
    await loadDatabase();
    state.workbookProjectId='';
    if(kind==='delete-farmland')return subsidyRecycleConfirmModal(id);
    if(kind==='delete-batch')return recycleDisbursementBatch(id);
    if(kind==='delete-contract'){const p=contractFeeDistributionPlanFor(id);if(p?.groups.some(g=>model.contractFeeSourceUsers(state.database.contractFeeDistributionPlans,id,g.id,'',state.database.contractFeeDistributionBatches).length))throw Error('原方案已纳入合并发放，请先核对关联方案');return planRecycleDialog(id);}
    if(kind==='farmland')return subsidyRecordListModal(findById('farmlandSubsidyLedgers',id));
    if(kind==='farmland-attachments')return handleAction('view-subsidy',{dataset:{id}});
    if(kind==='farmland-export')return handleAction('export-subsidy',{dataset:{id}});
    if(kind==='farmland-audit')return handleAction('subsidy-audit',{dataset:{id}});
    if(kind==='contract'){if(!contractFeeDistributionPlanFor(id))throw Error('原方案不存在');state.view='contract-fee';state.workbookProjectId='';return renderShell();}
    if(kind==='batch')return handleAction('view-disbursement',{dataset:{id}});
    if(kind==='recycle'){state.modal={type:'legacy-recycle-picker'};return openModal('原台账回收站','<div class="cf-row-actions"><button data-cf-action="subsidy-recycle-bin">地力补贴台账与明细</button><button data-cf-view="recycle-bin">原发放批次</button><button data-cf-action="plan-recycle-bin">原承包费方案</button></div>',{footer:'<button data-cf-action="close-modal">关闭</button>'});}
  }

  function planRecycleDialog(id,restore=false){const plan=contractFeeDistributionPlanFor(id);if(!plan||Boolean(plan.recycleInfo)!==restore)throw Error('原方案已变化，请重新打开');state.modal={type:'plan-recycle',id,restore,expected:JSON.stringify(plan),identityFingerprint:state.identityFingerprint};openModal(restore?'恢复承包费方案':'删除承包费方案',`<p><strong>${escapeHtml(plan.year)} 年 · ${escapeHtml(plan.parcelName)}</strong></p><p>方案${restore?'恢复后回到原列表':'删除后移入回收站，可恢复'}${(globalThis.CommunityWorkModeUi?.text("。已产生的发放批次、居民历史、合同和财务流水保留。")??"。已产生的发放批次、居民历史、合同和财务流水保留。")}</p><form id="cf-plan-recycle-form">${field('操作原因','<textarea name="reason" required>清理不需要的方案</textarea>')}</form><p id="cf-plan-recycle-error" class="cf-error"></p>`,{footer:'<button data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-plan-recycle">确认'+(restore?'恢复':'删除')+'</button>'});}
  async function savePlanRecycle(){if(planRecycleBusy||state.modal?.type!=='plan-recycle')return;const modal=state.modal;planRecycleBusy=true;try{const reason=text(new FormData(document.getElementById('cf-plan-recycle-form')).get('reason'));if(!reason)throw Error('请填写操作原因');const latest=ensureCollections(await readFundsDatabase()),plan=latest.contractFeeDistributionPlans.find(p=>p.id===modal.id);if(!plan||JSON.stringify(plan)!==modal.expected)throw Error('方案已被修改，请重新打开');await subsidyWriteIdentity(modal.identityFingerprint);await backupSubsidyResidentChanges();const status=await api.getLocalAuthStatus(),at=new Date().toISOString(),next=structuredClone(plan),operator=text(status.account?.name||status.account?.id);if(modal.restore)delete next.recycleInfo;else next.recycleInfo={deletedAt:at,reason,operator};next.recycleHistory||=[];next.recycleHistory.push({action:modal.restore?'restore':'recycle',at,reason,operator});next.updatedAt=at;latest.contractFeeDistributionPlans.splice(latest.contractFeeDistributionPlans.indexOf(plan),1,next);const result=await api.writeDb(latest);if(!result?.ok)throw Error(result?.error||'保存失败');state.database=latest;closeModal();renderShell();notify(modal.restore?'原方案已恢复':'原方案已移入回收站');if(modal.restore)planRecycleBinModal();}catch(error){const label=document.getElementById('cf-plan-recycle-error');if(label)label.textContent=error.message;else notify(error.message,'error');}finally{planRecycleBusy=false;}}
  function planRecycleBinModal(){state.modal={type:'plan-recycle-bin'};const rows=(state.database.contractFeeDistributionPlans||[]).filter(p=>p.recycleInfo);openModal('原承包费方案回收站',rows.map(p=>`<p>${escapeHtml(p.year)} 年 · ${escapeHtml(p.parcelName)} · ${escapeHtml(p.recycleInfo.reason)} <button data-cf-action="restore-plan" data-id="${escapeHtml(p.id)}">恢复</button></p>`).join('')||'<p>暂无已删除方案</p>',{footer:'<button data-cf-action="close-modal">关闭</button>'});}

  function renderView() {
    const target = document.getElementById('cf-view');
    if (!target) return;
    if (state.view === 'workbooks') {
      target.innerHTML='<div class="cf-empty">年度项目正在加载…</div>';
      if(root.FundsWorkbookUI)state.workbookMount=root.FundsWorkbookUI.mount(target,{api:root.api,notify,canFinance:state.canFinance,projectId:state.workbookProjectId,legacyRows:existingFundsRows(),openLegacy:openExistingFunds}).catch(error=>notify(error.message,'error'));
      else target.innerHTML='<div class="cf-empty">请刷新后查看年度项目；原办理入口仍可使用。</div>';
      return;
    }
    if (['general-batches', 'unfinished', 'archive-all'].includes(state.view)) target.innerHTML = renderDisbursementList(state.batchListStatus);
    else if (state.view === 'all' || state.view === 'history') target.innerHTML=renderFundsHistory();
    else if (state.view === 'settings') target.innerHTML = renderFundsSettings();
    else if (state.view === 'settings-category') target.innerHTML = renderFundsSettingsCategory();
    else if (state.view === 'special') target.innerHTML = renderSpecialEntries();
    else if (state.view === 'management-category') target.innerHTML = renderManagementCategory();
    else if (state.view === 'templates') target.innerHTML = renderTemplateLibrary();
    else if (state.view === 'contract-fee' && root.ContractFeeLedgerUI) renderContractFeeLedger(target);
    else if (state.view === 'contract-fee') target.innerHTML = renderContractFeeDistributionPlans();
    else if (state.view === 'recycle-bin') target.innerHTML = renderDisbursementRecycleBin();
    else if (state.view === 'subsidies') target.innerHTML = renderSubsidyLedgers();
    else if (state.view === 'ledger') target.innerHTML = renderLedgers();
    else if (state.view === 'batches') target.innerHTML = renderBatches();
    else if (state.view === 'issues') target.innerHTML = renderIssues();
    else target.innerHTML = renderOverview();
    fundsLayoutObserver?.disconnect();
    if (root.ResizeObserver && ['all', 'history', 'unfinished', 'general-batches', 'archive-all', 'management-category'].includes(state.view)) {
      fundsLayoutObserver = new root.ResizeObserver(fitFundsHistory);
      for (const node of document.querySelectorAll('#tab-contract-fees .cf-history-controls, #tab-contract-fees .cf-batch-list-controls, #tab-contract-fees .cf-management-detail, #tab-contract-fees .cf-category-controls, #tab-contract-fees .cf-funds-header, #tab-contract-fees .cf-funds-stats, #tab-contract-fees .cf-funds-nav')) fundsLayoutObserver.observe(node);
    }
    fitFundsHistory();
  }

  function fitFundsHistory() {
    const list = document.querySelector('#tab-contract-fees .cf-history-list');
    if (!list?.getBoundingClientRect || !Number.isFinite(root.innerHeight)) return;
    if (list.classList.contains('is-empty')) { list.style.height = 'auto'; return; }
    let available = Math.max(180, Math.floor(root.innerHeight - list.getBoundingClientRect().top - 20));
    if (list.classList.contains('cf-category-list')) {
      const table = list.querySelector('.cf-table'), pager = list.querySelector('.cf-funds-pagination'), scroll = list.querySelector('.cf-table-wrap');
      if (table && pager && scroll) available = Math.min(available, Math.ceil(table.getBoundingClientRect().height + pager.getBoundingClientRect().height + scroll.offsetHeight - scroll.clientHeight + 2));
    }
    const height = `${available}px`;
    if (list.style.height !== height) list.style.height = height;
  }

  function searchHistoryPeople(query, scope = state.historyPeopleScope) {
    if(state.historyEntryId){
      state.historyEntryId='';
      document.getElementById('cf-selected-entry')?.remove();
    }
    state.historyPeopleQuery = text(query);
    state.historyPeopleScope = scope;
    state.historyPeoplePage = 1;
    const results = document.querySelector('#cf-view .cf-history-people-results');
    if (!results) return renderView();
    results.innerHTML = renderFundsHistory({ peopleOnly: true });
  }

  function searchHistoryBatches(query) {
    state.disbursementQuery = text(query);
    state.disbursementPage = 1;
    state.historyDetailOpen = false;
    const results = document.querySelector('#cf-view .cf-history-batch-results');
    if (!results) return renderView();
    results.innerHTML = renderFundsHistory({ batchesOnly: true });
    const exportButton = document.querySelector('#cf-view [data-cf-action="export-history"]');
    if (exportButton) exportButton.disabled = !state.historyFiltered.length;
    fitFundsHistory();
  }

  function recalledContractRecipient(database,item,groupName){
    const name=text(item.recipientName||item.name),records=(database.settings.contractFeeRecipientMatches||[]).filter(r=>r.groupName===groupName&&r.name===name);
    const family=item.householdId&&records.filter(r=>r.householdId===item.householdId),card=model.normalizeBankCard(item.bankCard);
    const matches=family?.length?family:card?records.filter(r=>r.bankCard===card):[];
    const ids=[...new Set(matches.map(r=>r.personId))],person=ids.length===1&&database.personnel.find(p=>model.personId(p)===ids[0]&&model.personName(p)===name);
    const explicit=database.personnel.find(p=>model.personId(p)===text(item.recipientPersonId||item.personId));
    if(!person||explicit&&model.personId(explicit)!==model.personId(person))return structuredClone(item);
    const identity=root.CommunityIdentityCard?.validate?.(person.id_card||person.idCard);
    return {...structuredClone(item),personId:model.personId(person),recipientPersonId:model.personId(person),...(item.householderName===name?{householdPersonId:model.personId(person)}:{}),idCard:identity?.valid?identity.normalized:''};
  }
  async function resolveContractRecipients(context,{planId,groupId,batchId,expected,choices}){
    const latest=ensureCollections(await readFundsDatabase()),plan=latest.contractFeeDistributionPlans.find(p=>p.id===planId&&!p.recycleInfo),group=plan?.groups.find(g=>g.id===groupId);
    if(!group||!choices?.length||new Set(choices.map(c=>c.itemId)).size!==choices.length)throw Error('匹配清单已变化，请重新保存并核对');
    const batch=batchId&&latest.disbursementBatches.find(b=>b.id===batchId&&!b.recycleInfo),source=batch&&latest.contractFeeDistributionBatches.find(b=>b.id===batch.contractFeeDistributionBatchId&&!b.voidedAt);
    if(batchId&&(!batch||!source||JSON.stringify({batch,source})!==expected))throw Error('清册已变化，当前选择仍保留，请重新核对后保存');
    if(!batch&&JSON.stringify(plan)!==expected)throw Error('方案已变化，当前选择仍保留，请重新核对后保存');
    if(!batch&&model.workspacePolicy.locked(latest,planId,groupId))throw Error('请在本组实际发放清册中核对居民');
    const operator=await context.getOperator(),stamp=new Date().toISOString(),remember=latest.settings.contractFeeRecipientMatches||=[];let created=0,groupChanges=0;
    for(const choice of choices){
      const item=group.items.find(i=>i.id===choice.itemId&&i.active!==false);if(!item)throw Error('名单已变化，请重新保存核对');
      const sourceGroup=source?.groups.find(g=>(g.sourceGroupId||g.id)===groupId),sourceItem=sourceGroup?.items.find(i=>i.sourceItemId===item.id||i.id===item.id);
      const row=batch?.items.find(r=>r.contractFeeSourceItemId===(sourceItem?.id||item.id)&&(!r.groupName||r.groupName===group.groupName));
      if(batch&&(!row||row.paymentStatus==='paid'||batch.status==='completed'))throw Error('已发放记录的关联不能直接修改');
      const name=text(row?.name||item.recipientName||item.name);let person;
      if(choice.personId==='__new__'){
        if(!name)throw Error('请先填写收款人姓名');
        person={id:root.crypto.randomUUID(),name,identityStatus:'待补充',registry_type:'待核实',registry_status:'待完善',include_in_pop:false,created_at:stamp};latest.personnel.push(person);created++;
      }else{person=latest.personnel.find(p=>model.personId(p)===choice.personId);if(!person||model.personName(person)!==name)throw Error(`${name}的所选居民已变化，请重新核对`);}
      const id=model.personId(person),target=row||item,identity=root.CommunityIdentityCard?.validate?.(choice.personId==='__new__'?target.idCard:(person.id_card||person.idCard));
      if(text(target.idCard)&&target.idCard!==(identity?.valid?identity.normalized:'')){target.sourceData||={};target.sourceData.originalIdentityBeforeMatch ||= target.idCard;}
      target.idCard=identity?.valid?identity.normalized:'';
      const before={village_group:person.village_group||'',...Object.fromEntries(['villageGroup','villageGroupName','group','group_name'].filter(k=>Object.hasOwn(person,k)).map(k=>[k,person[k]]))};
      if(Object.values(before).some(v=>text(v)!==group.groupName)){
        person.village_group=group.groupName;for(const key of ['villageGroup','villageGroupName','group','group_name'])if(Object.hasOwn(person,key))person[key]=group.groupName;
        person.updated_at=stamp;groupChanges++;
        const operation=model.appendResidentOperation(person,{action:'承包费匹配确认并更新居民组',description:`${plan.projectName}${(globalThis.CommunityWorkModeUi?.text("：居民组改为")??"：居民组改为")}${group.groupName}`,sourceType:'contract-fee-recipient-confirmation',batchId:batchId||planId,recordId:item.id,operator,changedFields:['居民组'],before,after:{village_group:group.groupName}},{now:stamp});
        operation.before=before;operation.after={village_group:group.groupName};
        latest.residentOperationLog.unshift({...operation,personId:id,residentName:name});
      }
      person.fundsSourceGroups=[...new Set([...(person.fundsSourceGroups||[]),group.groupName])];
      if(batch){
        row.personId=id;row.recipientKind='resident';(batch.residentSyncDecisions||={})[row.id]={personId:id,bankCardDecision:'add'};
        const draftRow=batch.workbenchDraft?.rows?.find(r=>r.id===row.id);if(draftRow){draftRow.personId=id;draftRow.idCard=row.idCard;}
      }else{item.personId=id;item.recipientPersonId=id;if(item.householderName===name)item.householdPersonId=id;}
      const record={planId,groupId,itemId:item.id,householdId:item.householdId||'',name,groupName:group.groupName,bankCard:model.normalizeBankCard(row?.bankCard||item.bankCard),personId:id,confirmedAt:stamp};
      const at=remember.findIndex(r=>r.planId===planId&&r.groupId===groupId&&r.itemId===item.id);if(at<0)remember.push(record);else remember[at]=record;
    }
    if(batch)latest.contractFeeDistributionBatches.splice(latest.contractFeeDistributionBatches.indexOf(source),1,syncContractFeeDistributionBatchFromPrintBatch(source,batch));
    const result=await api.writeDb(latest);if(!result?.ok)throw Error(result?.error||'匹配清单保存失败，当前选择仍保留');await loadDatabase();context.database=state.database;
    return {matched:choices.length,created,groupChanges};
  }
  function renderContractFeeLedger(target) {
    if(!root.DisbursementWorkbenchModel){ensureDisbursementWorkbenchAssets().then(()=>{if(target.isConnected && state.view === 'contract-fee')renderContractFeeLedger(target);}).catch(error=>notify(error.message,'error'));return;}

    const context = {
      database: state.database, model, year: state.fundsYear, notify, canFinance: state.canFinance,
      printTemplate: () => templateFor('contract_fee'),
      printColumns: group => { const imported=contractFeeImportedPrintLayout([group]); return imported ? [...(imported.autoSequence ? [{key:'_sequence',label:'序号'}] : []),...imported.columns.map(({key,label,numeric})=>({key,label,numeric}))] : root.DisbursementWorkbenchModel.printColumns(templateFor('contract_fee'),'contract_fee',{}); },
      savePrintTemplate:async(config,templateId)=>{
        const latest=ensureCollections(await readFundsDatabase()),index=latest.disbursementTemplates.findIndex(t=>t.id===(templateId||templateFor('contract_fee').id));
        if(index<0)throw Error('未找到原模板');const template=latest.disbursementTemplates[index],visualLayout=structuredClone(config.visualLayout);visualLayout.heights={};visualLayout.cells=Object.fromEntries(Object.entries(visualLayout.cells||{}).filter(([key])=>key.startsWith('_')));
        latest.disbursementTemplates[index]=model.normalizeDisbursementTemplate({...template,visualLayout,workbenchPrintSettings:structuredClone(config.printSettings)});
        const result=await api.writeDb(latest);if(!result?.ok)throw Error(result?.error||'模板保存失败');state.database=latest;context.database=latest;
      },
      saveGroupOrder:async(planId,groupIds)=>{
        const latest=ensureCollections(await readFundsDatabase()),plan=latest.contractFeeDistributionPlans.find(p=>p.id===planId&&!p.recycleInfo);
        if(!plan||groupIds.length!==plan.groups.length||new Set(groupIds).size!==groupIds.length||groupIds.some(id=>!plan.groups.some(g=>g.id===id)))throw Error('组别已变化，请重新打开后调整顺序');
        (latest.settings.contractFeeGroupOrder||={})[planId]=[...groupIds];
        const result=await api.writeDb(latest);if(!result?.ok)throw Error(result?.error||'组别顺序保存失败');state.database=latest;context.database=latest;
      },
      savePrintMetadataDefaults:async(config)=>{
        const latest=ensureCollections(await readFundsDatabase());
        const fields=structuredClone(config.visualLayout.metadataFields||[]).map(field=>({...field,...(field.generator==='manual'?{generator:'contractFeeAllocation'}:{})}));
        const defaults={formatVersion:2,metadataFields:fields,headingMode:config.visualLayout.headingMode||'first',headers:(config.visualLayout.headers||[]).map(header=>({...header,value:''}))};
        latest.settings.contractFeePrintMetadataDefaults=defaults;
        const index=latest.disbursementTemplates.findIndex(t=>t.id===templateFor('contract_fee').id);
        if(index>=0){const template=latest.disbursementTemplates[index];latest.disbursementTemplates[index]=model.normalizeDisbursementTemplate({...template,visualLayout:{...template.visualLayout,...defaults,showPeriod:fields.some(f=>f.key==='period'),allocationSchemeEnabled:fields.some(f=>f.generator==='contractFeeAllocation')}});}
        const result=await api.writeDb(latest);if(!result?.ok)throw Error(result?.error||'默认填写格式保存失败');state.database=latest;context.database=latest;
      },
      savePrintBatch: async (batchId, config, rows, expected) => {
        const latest=ensureCollections(await readFundsDatabase()),current=latest.disbursementBatches.find(b=>b.id===batchId),source=latest.contractFeeDistributionBatches.find(b=>b.id===current?.contractFeeDistributionBatchId);
        if(!current || !source || source.voidedAt || current.recycleInfo)throw Error('发放清册已撤销或删除，请重新打开');
        if(JSON.stringify({batch:current,source}) !== expected)throw Error('发放清册已被其他操作修改，请保留当前输入并重新打开核对');
        if(!['draft','prepared'].includes(current.status) || current.items.some(i=>i.paymentStatus==='paid'))throw Error('已登记或已锁定的发放记录不能直接修改');
        const W=root.DisbursementWorkbenchModel;
        const draft={...(current.workbenchDraft || current),...structuredClone(config),rows:structuredClone(rows),approver:config.approver||'',maker:config.maker||'',handler:config.handler||'',contractFeeAllocationSnapshot:W.allocationSnapshot(source)};
        W.ensureAllocationScheme(draft,source);
        const next=W.build(draft,current,current.templateSnapshot || templateFor('contract_fee'),latest.personnel,model);
        latest.disbursementBatches.splice(latest.disbursementBatches.indexOf(current),1,next);
        latest.contractFeeDistributionBatches.splice(latest.contractFeeDistributionBatches.indexOf(source),1,syncContractFeeDistributionBatchFromPrintBatch(source,next));
        const result=await api.writeDb(latest);if(!result?.ok)throw Error(result?.error||'保存失败');
        state.database=latest;context.database=latest;try{if(typeof dbState!=='undefined')dbState=latest;}catch(_error){}
        return latest.disbursementBatches.find(b=>b.id===batchId);
      },
      recallRecipient:(item,groupName)=>recalledContractRecipient(context.database,item,groupName),
      resolveRecipients:request=>resolveContractRecipients(context,request),
      previewBatch: id => previewContractFeeDistributionBatch(id),
      completeBatch: (id, allPaid) => completeDisbursementPayments(id, allPaid),

      getOperator:async()=>{const status=await api.getLocalAuthStatus();return text(status.account?.name||status.account?.displayName||status.account?.id);},
      selectExcel: () => api.selectAndReadContractFeeExcel(),
      savePlan: async (next, expected, printGuards = []) => {
        const latest = ensureCollections(await readFundsDatabase());
        const index = latest.contractFeeDistributionPlans.findIndex((item) => item.id === next.id);
        const current = index >= 0 ? latest.contractFeeDistributionPlans[index] : null;
        if ((current ? JSON.stringify(current) : null) !== expected) throw new Error('这个承包项目已被其他操作修改，请返回总览后重新打开，当前输入仍保留在页面中');
        for(const guard of printGuards){const batch=latest.disbursementBatches.find(b=>b.id===guard.id),source=latest.contractFeeDistributionBatches.find(b=>b.id===batch?.contractFeeDistributionBatchId);if(JSON.stringify({batch,source})!==guard.expected)throw Error('发放清册已被其他操作修改，请保留当前输入并重新打开核对');}
        model.validateContractFeeSources(next,latest.contractFeeDistributionPlans,latest.contractFeeDistributionBatches);
        if(!current&&latest.contractFeeDistributionPlans.some(p=>p.projectId===next.projectId&&p.year===next.year&&!p.recycleInfo))throw Error('本项目本年度已有方案，请直接打开');
        model.assertContractFeeTransition(latest,{...latest,contractFeeDistributionPlans:latest.contractFeeDistributionPlans.map(p=>p.id===next.id?next:p).concat(current?[]:[next])});
        if (index >= 0) latest.contractFeeDistributionPlans[index] = next; else latest.contractFeeDistributionPlans.push(next);
        const result = await api.writeDb(latest); if (!result?.ok) throw new Error(result?.error || '保存失败');
        state.database = latest; context.database = latest;root.dispatchEvent(new CustomEvent('contract-fee-reminders-changed'));
        try { if (typeof dbState !== 'undefined') dbState = latest; } catch (_error) { /* isolated renderer */ }
        return structuredClone(latest.contractFeeDistributionPlans.find((item) => item.id === next.id));
      },
      backFunds:()=>{state.view='workbooks';state.workbookProjectId='';renderShell();},
      openBatch:id=>openContractFeeDistributionBatch(id),
      openHistory:detail=>openHistory({...detail,returnPlanId:detail.planId}),
      deleteRecords: async (request) => {
        const latest = ensureCollections(await readFundsDatabase());
        if (model.workspacePolicy.removalSignature(latest, request.planId, request.groupId) !== request.expected) throw new Error('项目或关联清册已变化，请关闭确认窗口后重新操作');
        const next = model.workspacePolicy.removeRecords(latest, { ...request, operator: await context.getOperator() });
        model.assertContractFeeTransition(latest, next);
        Object.assign(latest, next);
        const result = await api.writeDb(latest); if (!result?.ok) throw new Error(result?.error || '删除失败');
        state.database = latest; context.database = latest;
        root.dispatchEvent(new CustomEvent('contract-fee-reminders-changed'));
      },
      createBatch: (planId,groupIds) => createContractFeeDistributionBatch(planId,groupIds),
      saveSchedule:async(rule,expected)=>{const latest=ensureCollections(await readFundsDatabase());latest.settings||={};const list=latest.settings.contractFeeSchedules||=[];const old=list.find(r=>r.projectId===rule.projectId);if(JSON.stringify(old||null)!==expected)throw Error('提醒规则已变化，请重新打开');const next={...rule,updatedAt:new Date().toISOString()};if(old)list.splice(list.indexOf(old),1,next);else list.push(next);const result=await api.writeDb(latest);if(!result?.ok)throw Error(result?.error||'提醒保存失败');state.database=latest;context.database=latest;root.dispatchEvent(new CustomEvent('contract-fee-reminders-changed'));},
      voidBatch:async(id,reason,expected)=>{const latest=ensureCollections(await readFundsDatabase()),before=structuredClone(latest),batch=latest.contractFeeDistributionBatches.find(b=>b.id===id);if(!batch||JSON.stringify(batch)!==expected)throw Error('清册已变化，请重新核对');batch.voidedAt=new Date().toISOString();batch.voidReason=reason;batch.voidOperator=await context.getOperator();model.workspacePolicy.assertBatchChanges(before,latest);const printed=latest.disbursementBatches.find(b=>b.contractFeeDistributionBatchId===id);if(printed)printed.recycleInfo={deletedAt:batch.voidedAt,reason:'撤销未发清册：'+reason};const result=await api.writeDb(latest);if(!result?.ok)throw Error(result?.error||'撤销失败');state.database=latest;context.database=latest;root.dispatchEvent(new CustomEvent('contract-fee-reminders-changed'));},
      exportPrintBatch:id=>exportTemplateBatch(id),
      exportProject: (planId) => exportContractFeeProjectPlan(planId),
      refreshDatabase: async () => { await loadDatabase(); context.database = state.database; },
    };
    root.ContractFeeLedgerUI.mount(target, context);
  }

  function openModal(title, body, { small = false, footer = '', variant = '' } = {}) {
    document.getElementById('cf-modal-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'cf-modal-overlay';
    if (variant) overlay.classList.add(`cf-${variant}-overlay`);
    overlay.id = 'cf-modal-overlay';
    overlay.innerHTML = `<div class="cf-modal${small ? ' small' : ''}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><div class="cf-modal-head"><h3>${escapeHtml(title)}</h3><button type="button" class="cf-close" data-cf-action="close-modal" aria-label="关闭窗口">×</button></div><div class="cf-modal-body">${body}</div>${footer ? `<div class="cf-modal-foot">${footer}</div>` : ''}</div>`;
    // Modal buttons also bind locally. This keeps actions such as “编辑主表” available
    // when a surrounding page listener is delayed or replaced during a large-table render.
    overlay.addEventListener('click', async (event) => {
      const previewPage = event.target.closest('[data-cf-preview-page]');
      if (previewPage && overlay.contains(previewPage)) {
        event.preventDefault();
        const page = Number(previewPage.dataset.cfPreviewPage || 1);
        const sheet = overlay.querySelector(`[data-cf-print-page="${page}"]`);
        if (sheet) sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const workbookButton=event.target.closest('[data-cf-action="open-workbook"]');if(workbookButton){state.view='workbooks';state.workbookProjectId=workbookButton.dataset.id;renderShell();return;}
    const actionElement = event.target.closest('[data-cf-action]');
      if (!actionElement || !overlay.contains(actionElement)) return;
      event.preventDefault();
      event.stopPropagation();
      try { await handleAction(actionElement.dataset.cfAction, actionElement); }
      catch (error) { notify(error.message || '操作失败', 'error'); }
    });
    overlay.addEventListener('change', async (event) => {
      const contractRecipient = event.target.closest('[data-cf-contract-recipient-person]');
      if (contractRecipient && overlay.contains(contractRecipient)) {
        const person = state.database.personnel.find((item) => model.personId(item) === contractRecipient.value);
        if (person) fillContractFeeRecipientRow(contractRecipient.closest('.cf-contract-fee-recipient'), person);
        return;
      }
      const previewSetting = event.target.closest('[data-cf-preview-setting], [data-cf-preview-margin], [data-cf-preview-margin-preset]');
      if (previewSetting && overlay.contains(previewSetting)) {
        try {
          if (previewSetting.hasAttribute('data-cf-preview-margin-preset')) {
            const amount = ({ narrow: 8, standard: 12, wide: 18 })[previewSetting.value];
            if (amount) overlay.querySelectorAll('[data-cf-preview-margin]').forEach((input) => { input.value = amount; });
          }
          await updateTemplatePreviewSettings();
        } catch (error) { notify(error.message || '保存打印设置失败', 'error'); }
        return;
      }
      const pageSizeControl = event.target.closest('[data-cf-page-size-action]');
      if (pageSizeControl && overlay.contains(pageSizeControl)) {
        try { await handleAction(pageSizeControl.dataset.cfPageSizeAction, pageSizeControl); }
        catch (error) { notify(error.message || '操作失败', 'error'); }
        return;
      }
      const personControl = event.target.closest('[data-cf-template-person]');
      if (personControl && overlay.contains(personControl)) {
        const person = state.database.personnel.find((item) => model.personId(item) === personControl.value);
        if (person) fillTemplateResidentRow(personControl.closest('.cf-template-item'), person);
        return;
      }
      const nameControl = event.target.closest('[data-cf-template-name]');
      if (!nameControl || !overlay.contains(nameControl)) return;
      const row = nameControl.closest('.cf-template-item');
      const matches = state.database.personnel.filter((item) => model.personName(item) === text(nameControl.value));
      const status = row?.querySelector('[data-cf-template-resident-status]');
      if (matches.length === 1) {
        const person = matches[0]; const select = row?.querySelector('[data-cf-template-person]');
        if (select) select.value = model.personId(person);
        fillTemplateResidentRow(row, person);
      } else if (status) status.textContent = matches.length > 1 ? `发现 ${matches.length}${(globalThis.CommunityWorkModeUi?.text(" 名同名居民，请从左侧下拉框确认组别和尾号")??" 名同名居民，请从左侧下拉框确认组别和尾号")}` : (globalThis.CommunityWorkModeUi?.text("未找到居民档案，可继续手工填写")??"未找到居民档案，可继续手工填写");
    });
    document.body.appendChild(overlay);
  }

  function closeModal() { subsidyIssueRequest += 1; document.getElementById('cf-modal-overlay')?.remove(); state.modal = null; }
  const field = (label, input, full = false) => `<div class="cf-field${full ? ' full' : ''}"><label>${label}</label>${input}</div>`;

  function contractFeePlanGroupRow(group = {}) {
    return `<div class="cf-form-grid cf-contract-plan-group"><input name="groupId" type="hidden" value="${escapeHtml(group.id || '')}"><input name="groupName" value="${escapeHtml(group.groupName || '')}" placeholder="组别，例如东一组"><input name="allocatedAmount" type="number" min="0" step="0.01" value="${group.allocatedAmountCents === undefined ? '' : yuanValue(group.allocatedAmountCents)}" placeholder="本组应发金额（元）"><select name="allocationType"><option value="population"${selected(group.allocationType, 'population')}>按台账人口</option><option value="acreage"${selected(group.allocationType, 'acreage')}>按台账亩数</option><option value="fixed"${selected(group.allocationType, 'fixed')}>按台账固定金额</option></select><button type="button" class="btn btn-outline" data-cf-action="remove-contract-fee-plan-group">移除</button></div>`;
  }

  function contractFeePlanModal(plan = null) {
    const current = plan || { year: String(new Date().getFullYear()), distributableAmountCents: 0, retainedAmountCents: 0, groups: [{}] };
    state.modal = { type: 'contract-fee-plan', planId: current.id || '' };
    openModal(plan ? `编辑承包费年度方案 · ${plan.parcelName}` : '建立承包费年度方案', `<form id="cf-contract-fee-plan-form" class="cf-form-grid" data-id="${escapeHtml(current.id || '')}">
      ${field('年度 *', `<input name="year" value="${escapeHtml(current.year || '')}" placeholder="例如：2026">`)}
      ${field('承包地块名称 *', `<input name="parcelName" value="${escapeHtml(current.parcelName || '')}" placeholder="例如：水产水源">`)}
      ${field('关联合同（可不关联）', `<select name="contractId"><option value="">不关联合同</option>${state.database.resourceContracts.map((contract) => `<option value="${escapeHtml(contract.id)}"${selected(contract.id, current.contractId)}>${escapeHtml(contract.name)}</option>`).join('')}</select>`)}
      ${field('本年度可分配金额（元） *', `<input name="distributableAmount" type="number" min="0" step="0.01" value="${yuanValue(current.distributableAmountCents)}">`)}
      ${field('不发给居民 / 集体留存（元）', `<input name="retainedAmount" type="number" min="0" step="0.01" value="${yuanValue(current.retainedAmountCents)}">`)}
      ${field('留存说明', `<input name="retainedReason" value="${escapeHtml(current.retainedReason || '')}" placeholder="留存金额大于零时必填">`)}
      ${field('备注', `<textarea name="notes">${escapeHtml(current.notes || '')}</textarea>`, true)}
      <div class="cf-field full"><div class="cf-item-list-head"><label>涉及组别与固定应发金额 *</label><button type="button" class="btn btn-outline" data-cf-action="add-contract-fee-plan-group">＋ 添加组别</button></div><div class="cf-hint">每组金额由您事先确定；人员、人口和亩数将在保存后进入该组收款人台账维护。</div><div id="cf-contract-fee-plan-groups">${(current.groups || [{}]).map(contractFeePlanGroupRow).join('')}</div><p id="cf-contract-fee-plan-error" class="cf-error" role="alert" style="display:none"></p></div>
    </form>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-contract-fee-plan">保存并维护收款人</button>' });
  }

  function appendContractFeePlanGroup() { document.getElementById('cf-contract-fee-plan-groups')?.insertAdjacentHTML('beforeend', contractFeePlanGroupRow()); }

  async function saveContractFeePlan() {
    const form = document.getElementById('cf-contract-fee-plan-form'); const error = document.getElementById('cf-contract-fee-plan-error');
    if (error) error.style.display = 'none';
    try {
      const values = Object.fromEntries(new FormData(form).entries());
      const groupRows = [...form.querySelectorAll('.cf-contract-plan-group')];
      const groups = groupRows.map((row) => ({ id: row.querySelector('[name="groupId"]')?.value, groupName: row.querySelector('[name="groupName"]')?.value, allocatedAmount: row.querySelector('[name="allocatedAmount"]')?.value, allocationType: row.querySelector('[name="allocationType"]')?.value, items: contractFeeDistributionPlanFor(form.dataset.id)?.groups.find((group) => group.id === row.querySelector('[name="groupId"]')?.value)?.items || [] })).filter((group) => text(group.groupName) || text(group.allocatedAmount));
      const existing = contractFeeDistributionPlanFor(form.dataset.id);
      const next = model.createContractFeeDistributionPlan({ ...existing, ...values, groups }, { id: existing?.id });
      if (existing) state.database.contractFeeDistributionPlans.splice(state.database.contractFeeDistributionPlans.indexOf(existing), 1, next); else state.database.contractFeeDistributionPlans.push(next);
      await saveDatabase(existing ? '承包费年度方案已保存' : '承包费年度方案已建立');
      contractFeeRosterModal(next.id, next.groups[0]?.id);
    } catch (reason) { if (error) { error.textContent = reason.message || '保存方案失败'; error.style.display = 'block'; } else throw reason; }
  }

  function contractFeeRecipientRow(group, item = {}) {
    const personOptions = state.database.personnel.map((person) => `<option value="${escapeHtml(model.personId(person))}"${selected(model.personId(person), item.personId)}>${escapeHtml(residentLabel(person))}</option>`).join('');
    const metric = group.allocationType === 'population' ? `<input name="population" type="number" min="0" step="0.01" value="${escapeHtml(item.population || '')}" placeholder="人口">` : group.allocationType === 'acreage' ? `<input name="acreage" type="number" min="0" step="0.01" value="${escapeHtml(item.acreage || '')}" placeholder="亩数">` : `<input name="fixedAmount" type="number" min="0" step="0.01" value="${item.fixedAmountCents === undefined ? '' : yuanValue(item.fixedAmountCents)}" placeholder="固定金额（元）">`;
    return `<div class="cf-form-grid cf-contract-fee-recipient" data-item-id="${escapeHtml(item.id || '')}"><select name="personId" data-cf-contract-recipient-person><option value="">${(globalThis.CommunityWorkModeUi?.text("从居民档案选择（可不选）")??"从居民档案选择（可不选）")}</option>${personOptions}</select><input name="name" value="${escapeHtml(item.name || '')}" placeholder="收款人姓名"><input name="idCard" value="${escapeHtml(item.idCard || '')}" placeholder="身份证号（可选）">${metric}<input name="bankCard" value="${escapeHtml(item.bankCard || '')}" placeholder="银行卡号（可为空）"><input name="notes" value="${escapeHtml(item.notes || '')}" placeholder="备注"><button type="button" class="btn btn-outline" data-cf-action="remove-contract-fee-recipient">移除</button></div>`;
  }

  function contractFeeRosterModal(planId, groupId) {
    const plan = contractFeeDistributionPlanFor(planId); const group = plan?.groups.find((entry) => entry.id === groupId) || plan?.groups[0];
    if (!plan || !group) throw new Error('未找到承包费组别台账');
    state.modal = { type: 'contract-fee-roster', planId: plan.id, groupId: group.id };
    const groupTabs = plan.groups.map((entry) => `<button class="${entry.id === group.id ? 'active' : ''}" data-cf-action="open-contract-fee-roster" data-plan-id="${escapeHtml(plan.id)}" data-group-id="${escapeHtml(entry.id)}">${escapeHtml(entry.groupName)} · ${money(entry.allocatedAmountCents)}</button>`).join('');
    openModal(`${plan.year} 年 · ${plan.parcelName} · 收款人台账`, `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("这里只维护实际收款人，不会把本组全部居民自动加入。收款人可不是户主；选择居民后自动带入默认银行卡，未登记银行卡可留空。")??"这里只维护实际收款人，不会把本组全部居民自动加入。收款人可不是户主；选择居民后自动带入默认银行卡，未登记银行卡可留空。")}</div><div class="cf-nav">${groupTabs}</div><form id="cf-contract-fee-roster-form" data-plan-id="${escapeHtml(plan.id)}" data-group-id="${escapeHtml(group.id)}"><div class="cf-item-list-head"><label>${escapeHtml(group.groupName)} · ${group.allocationType === 'population' ? '按人口' : group.allocationType === 'acreage' ? '按亩数' : '按固定金额'} · 组应发 ${money(group.allocatedAmountCents)}</label><div class="cf-row-actions"><button type="button" class="btn btn-outline" data-cf-action="import-contract-fee-distribution">上传 Excel</button><button type="button" class="btn btn-outline" data-cf-action="add-contract-fee-recipient">＋ 添加收款人</button></div></div><div id="cf-contract-fee-recipients">${(group.items || []).map((item) => contractFeeRecipientRow(group, item)).join('') || contractFeeRecipientRow(group)}</div><p class="cf-hint">同一地块、同一年度内，人员同时出现在不同组时会提醒人工确认；不同地块之间同名或同人不提示。</p><p id="cf-contract-fee-roster-error" class="cf-error" role="alert" style="display:none"></p></form>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">关闭</button><button class="btn btn-primary" data-cf-action="save-contract-fee-roster">保存本组台账</button>' });
  }

  function appendContractFeeRecipient() {
    const form = document.getElementById('cf-contract-fee-roster-form'); const plan = contractFeeDistributionPlanFor(form?.dataset.planId); const group = plan?.groups.find((entry) => entry.id === form?.dataset.groupId);
    if (group) document.getElementById('cf-contract-fee-recipients')?.insertAdjacentHTML('beforeend', contractFeeRecipientRow(group));
  }

  function fillContractFeeRecipientRow(row, person) {
    if (!row || !person) return;
    const write = (name, value) => { const input = row.querySelector(`[name="${name}"]`); if (input) input.value = value || ''; };
    write('name', model.personName(person)); write('idCard', text(person.id_card || person.idCard)); write('bankCard', model.defaultBankCard(person));
  }

  async function saveContractFeeRoster() {
    const form = document.getElementById('cf-contract-fee-roster-form'); const error = document.getElementById('cf-contract-fee-roster-error'); if (error) error.style.display = 'none';
    try {
      const plan = contractFeeDistributionPlanFor(form.dataset.planId); const group = plan?.groups.find((entry) => entry.id === form.dataset.groupId); if (!plan || !group) throw new Error('未找到承包费台账');
      const items = [...form.querySelectorAll('.cf-contract-fee-recipient')].map((row) => {
        const personId = row.querySelector('[name="personId"]')?.value; const person = state.database.personnel.find((entry) => model.personId(entry) === personId);
        return model.contractFeeDistributionItem({ id: row.dataset.itemId, personId, name: row.querySelector('[name="name"]')?.value, idCard: row.querySelector('[name="idCard"]')?.value, population: row.querySelector('[name="population"]')?.value, acreage: row.querySelector('[name="acreage"]')?.value, fixedAmount: row.querySelector('[name="fixedAmount"]')?.value, bankCard: row.querySelector('[name="bankCard"]')?.value || (person ? model.defaultBankCard(person) : ''), notes: row.querySelector('[name="notes"]')?.value }, { id: row.dataset.itemId || undefined });
      }).filter((item) => text(item.name));
      const next = structuredClone(plan); const nextGroup = next.groups.find((entry) => entry.id === group.id); nextGroup.items = items; nextGroup.updatedAt = new Date().toISOString(); next.updatedAt = new Date().toISOString();
      const duplicates = model.contractFeePlanDuplicateRecipients(next);
      if (duplicates.length && !root.confirm(`发现 ${duplicates.length} 位收款人在同一地块的不同组别中重复出现。请确认是否分别保留；取消后可返回修改。`)) return;
      state.database.contractFeeDistributionPlans.splice(state.database.contractFeeDistributionPlans.indexOf(plan), 1, next); await saveDatabase(`已保存 ${group.groupName} 收款人台账，共 ${items.length} 人`); contractFeeRosterModal(next.id, group.id);
    } catch (reason) { if (error) { error.textContent = reason.message || '保存收款人失败'; error.style.display = 'block'; } else throw reason; }
  }

  function contractFeeImportPlanPicker() {
    const options = state.database.contractFeeDistributionPlans.filter(plan=>!plan.recycleInfo).map((plan) => `<option value="${escapeHtml(plan.id)}">${escapeHtml(plan.year)} 年 · ${escapeHtml(plan.parcelName)}</option>`).join('');
    if (!options) return notify('请先建立承包费年度方案，再上传 Excel。', 'warning');
    state.modal = { type: 'contract-fee-import-picker' };
    openModal('导入承包费收款人 Excel', `<div class="cf-form-grid">${field('导入到年度方案 *', `<select id="cf-contract-fee-import-plan">${options}</select>`, true)}<div class="cf-hint cf-field full">单组表没有“组别”列时，上传后指定进入哪个组；混合表含“组别”列时，系统会按东一组、东二组等名称分别导入已有组别。</div></div>`, { small: true, footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="choose-contract-fee-distribution-excel">选择并识别 Excel</button>' });
  }

  async function importContractFeeDistributionExcel(planId = '', fallbackGroupId = '') {
    const plan = contractFeeDistributionPlanFor(planId); if (!plan) throw new Error('请选择承包费年度方案');
    const result = await api.selectAndReadContractFeeExcel(); if (!result?.ok) return;
    const next = structuredClone(plan); const groupsByName = new Map(next.groups.map((group) => [text(group.groupName), group]));
    const sourceGroups = [...new Set((result.data?.rows || []).map((row) => text(row.groupName)).filter(Boolean))];
    let targetGroup = fallbackGroupId ? next.groups.find((group) => group.id === fallbackGroupId) : null;
    if (!sourceGroups.length && !targetGroup) {
      if (next.groups.length !== 1) throw new Error('此表没有“组别”列，请先打开需要导入的具体组别台账');
      [targetGroup] = next.groups;
    }
    for (const row of result.data?.rows || []) {
      const rowGroupName = text(row.groupName); const group = rowGroupName ? groupsByName.get(rowGroupName) : targetGroup;
      if (!group) throw new Error(`表格中的“${rowGroupName}”尚未建立为本年度方案组别，请先添加该组后重试`);
      const matches = state.database.personnel.filter((person) => model.personName(person) === text(row.name) && (!rowGroupName || model.personGroup(person) === rowGroupName));
      const person = matches.length === 1 ? matches[0] : null;
      group.items.push(model.contractFeeDistributionItem({ personId: person ? model.personId(person) : '', name: row.name, population: row.population, acreage: row.acreage, fixedAmount: row.amount, bankCard: row.bankCard || (person ? model.defaultBankCard(person) : ''), notes: `导入自 ${result.data.fileName}` }));
    }
    next.updatedAt = new Date().toISOString();
    const duplicates = model.contractFeePlanDuplicateRecipients(next);
    if (duplicates.length && !root.confirm(`发现 ${duplicates.length} 位收款人在同一地块的不同组别中重复出现。请确认是否分别保留；取消后不会导入。`)) return;
    state.database.contractFeeDistributionPlans.splice(state.database.contractFeeDistributionPlans.indexOf(plan), 1, next); await saveDatabase(`已识别并导入 ${result.data.rows.length} 条承包费收款人明细`);
    const rosterGroup = targetGroup || next.groups.find((group) => group.id === fallbackGroupId) || next.groups[0]; contractFeeRosterModal(next.id, rosterGroup.id);
  }

  async function chooseContractFeeDistributionExcel() {
    const planId = document.getElementById('cf-contract-fee-import-plan')?.value; return importContractFeeDistributionExcel(planId);
  }

  function contractFeeDuplicateResolutionMap(source) {
    return Object.fromEntries(model.contractFeePlanDuplicateRecipients(source).map((rows) => [rows.map((row) => row.itemId).sort().join('|'), { decision: 'separate', confirmedAt: new Date().toISOString() }]));
  }

  function contractFeeImportedPrintLayout(groups = []) {
    const layouts = groups.map((group) => model.contractFeeOutputColumns(group, { signatureDetail: true }));
    if (!layouts.length || groups.some((group, index) => !groupHasImportedOutput(layouts[index], group))) return null;
    const signature = (columns) => columns.map((column) => [column.header, column.fieldKey, column.sourceKey, column.customFieldId].map(text).join('|')).join('\n');
    if (new Set(layouts.map(signature)).size !== 1) return null;
    const sourceColumns = layouts[0]; const sequenceIndex = sourceColumns.findIndex((column) => text(column.fieldKey) === 'sequence');
    if (sequenceIndex > 0) return null;
    const hasNamedRecipient = sourceColumns.some((column) => ['householderName', 'recipientName'].includes(text(column.fieldKey)));
    const usedKeys = new Set();
    const columns = sourceColumns.filter((column) => text(column.fieldKey) !== 'sequence').map((source, index) => {
      const fieldKey = text(source.fieldKey);
      let key = ({
        groupName: 'groupName', recipientName: 'name', population: 'quantity', acreage: 'quantity', basis: 'quantity',
        unitPrice: 'unitPrice', amount: 'finalAmount', bankCard: 'bankCard', bankName: 'bankName', notes: 'remark',
      })[fieldKey] || (fieldKey === 'name' && !hasNamedRecipient ? 'name' : '');
      if (!key || usedKeys.has(key)) key = `custom:原表字段${index + 1}`;
      usedKeys.add(key);
      return {
        key, dataKey: key.startsWith('custom:') ? key.slice(7) : '', source,
        label: text(source.header) || `未命名列${index + 1}`,
        numeric: ['population', 'acreage', 'basis', 'unitPrice', 'baseAmount', 'tailAmount', 'amount'].includes(fieldKey),
        width: Number(source.width || 0),
      };
    });
    return { columns, autoSequence: sequenceIndex === 0 };
  }

  function groupHasImportedOutput(columns, group) {
    return Array.isArray(group?.outputTemplateSnapshot?.columns) && group.outputTemplateSnapshot.columns.length > 0 && Array.isArray(columns) && columns.length > 0;
  }

  async function createContractFeeDistributionBatch(planId, groupIds) {
    await loadDatabase();
    const reservedPlan=contractFeeDistributionPlanFor(planId);
    if(reservedPlan?.groups.filter(g=>!groupIds||groupIds.includes(g.id)).some(g=>model.contractFeeSourceUsers(state.database.contractFeeDistributionPlans,planId,g.id,'',state.database.contractFeeDistributionBatches).length))throw Error('本项目部分组别已纳入合并方案，请在合并方案中办理，避免重复发放');
    const plan = contractFeeDistributionPlanFor(planId); if (!plan) throw new Error('未找到承包费年度方案');
    const existing = state.database.contractFeeDistributionBatches.find((batch) => !batch.voidedAt&&batch.planId === plan.id&&(!groupIds||batch.groups.some(g=>groupIds.includes(g.sourceGroupId||g.id))));
    if (existing) { notify(existing.status === 'completed' ? '本项目本年度已有完成记录，已为你打开查看' : '本项目本年度已有办理记录，已继续打开原草稿'); return previewContractFeeDistributionBatch(existing.id); }
    const chosenGroups=plan.groups.filter(g=>!groupIds||groupIds.includes(g.id));
    if (chosenGroups.some((group) => !(group.items || []).filter((item) => item.active !== false).length)) throw new Error('请先维护每个涉及组别的实际收款人台账');
    const duplicates = model.contractFeePlanDuplicateRecipients({...plan,groups:chosenGroups});
    if (duplicates.length && !root.confirm(`发现 ${duplicates.length} 位收款人在同一地块、同一年度的不同组别中重复出现。确认后将分别保留；如不应重复，请取消后回到台账修改。`)) return;
    const recalledPlan={...plan,groups:plan.groups.map(group=>({...group,items:group.items.map(item=>recalledContractRecipient(state.database,item,group.groupName))}))};
    const distributionBatch = model.createContractFeeDistributionBatch({ plan:recalledPlan, groupIds, batchDate: today() }); distributionBatch.duplicateResolutions = contractFeeDuplicateResolutionMap(distributionBatch);
    const validation = model.validateContractFeeDistributionBatch(distributionBatch);
    if (!validation.ok) throw new Error(validation.errors.join('；'));
    const template = templateFor('contract_fee'); const category = state.database.disbursementCategories.find((item) => item.code === 'contract_fee') || {};
    const importedPrintLayout = contractFeeImportedPrintLayout(distributionBatch.groups);
    const visibleCustomLabels = [];
    const items = distributionBatch.groups.flatMap((group) => group.items.filter((item) => item.active !== false).map((item) => {
      let calculated = {}; try { calculated = model.evaluateContractFeeItemFields(group, item); } catch (_error) { calculated = {}; }
      const customData = { ...(item.customData || {}), 户主姓名: item.householderName, 基础金额: yuanValue(item.baseAmountCents), 尾差补入: yuanValue(item.tailAmountCents) };
      if (importedPrintLayout) importedPrintLayout.columns.filter((column) => column.dataKey).forEach((column) => {
        customData[column.dataKey] = model.contractFeeOutputValue(group, item, column.source, 0);
      });
      (group.fieldDefinitions || []).filter((field) => field.visibleInSignature !== false && !field.builtIn && field.id !== group.basisFieldId).forEach((field) => {
        const value = field.type === 'calculated' ? calculated[field.id] : field.sourceKey ? item[field.sourceKey] : item.customData?.[field.id];
        customData[field.label] = value ?? '';
        if (!visibleCustomLabels.includes(field.label)) visibleCustomLabels.push(field.label);
      });
      return {
        contractFeeSourceItemId: item.id, householdId: item.householdId, householderName: item.householderName,
        personId: item.recipientPersonId || item.personId, name: item.recipientName || item.name, groupName: group.groupName,
        groupUsage: 'business', registeredGroup: item.registeredGroup, residentialCommunity: item.residentialCommunity, businessGroupName: group.groupName,
        idCard: item.idCard, phone: item.phone, bankName: item.bankName, bankCard: item.bankCard,
        quantity: item.basisValue || (group.allocationType === 'population' ? item.population : group.allocationType === 'acreage' ? item.acreage : 0),
        unitPrice: yuanValue(group.referenceUnitPriceCents), amount: yuanValue(item.finalAmountCents), finalAmount: yuanValue(item.finalAmountCents),
        contractFeeBaseAmountCents: item.baseAmountCents, contractFeeTailAmountCents: item.tailAmountCents,
        customData, adjustmentReason: item.adjustmentReason, remark: item.notes,
      };
    }));
    const printBatch = model.createTemplateDisbursementBatch({ categoryId: category.id, categoryName: category.name || '承包费', templateId: template.id, templateKey: template.key, templateSnapshot: template, title: distributionBatch.title, period: `${distributionBatch.year} 年`, batchDate: distributionBatch.batchDate, villageName: state.database.settings?.villageName || '', printSettings: { paper: 'A4', orientation: template.orientation || 'portrait', rowsPerPage: template.rowsPerPage || 20 }, items }, { personnel: state.database.personnel });
    const standardEditorColumns = [
        { key: 'custom:户主姓名', label: '户主姓名' }, { key: 'name', label: '收款人姓名' }, { key: 'groupName', label: '组别' },
        { key: 'quantity', label: '人口/亩数/计发依据', numeric: true },
        ...visibleCustomLabels.map((label) => ({ key: `custom:${label}`, label })),
        { key: 'unitPrice', label: '参考单价（元）', numeric: true }, { key: 'custom:基础金额', label: '基础金额（元）', numeric: true },
        { key: 'custom:尾差补入', label: '尾差补入（元）', numeric: true }, { key: 'bankCard', label: '完整银行卡号' },
        { key: 'finalAmount', label: '最终金额（元）', numeric: true }, { key: 'remark', label: '备注' },
      ];
    printBatch.visualLayout = {
      editorColumns: importedPrintLayout ? importedPrintLayout.columns.map(({ key, label, numeric }) => ({ key, label, numeric })) : standardEditorColumns,
      autoSequence: importedPrintLayout ? importedPrintLayout.autoSequence : true,
      headers: [{ id: 'project-name', label: '承包项目', value: distributionBatch.projectName }, { id: 'year', label: '年度', value: distributionBatch.year }],
      rowHeight: 8, widths: { 'custom:户主姓名': 90, name: 90, groupName: 70, quantity: 105, bankCard: 160, finalAmount: 95, remark: 120 },
    };
    if (importedPrintLayout) importedPrintLayout.columns.forEach((column) => {
      if (column.width > 0) printBatch.visualLayout.widths[column.key] = Math.max(12, Math.min(60, column.width * 2.5));
    });
    printBatch.printSettings = { ...(printBatch.printSettings || {}), paper: 'A4', orientation: template.workbenchPrintSettings?.orientation || template.orientation || 'portrait', paginationMode: template.workbenchPrintSettings?.paginationMode || 'auto', rowsPerPage: template.workbenchPrintSettings?.rowsPerPage || template.rowsPerPage || 20 };
    const config=groupIds?.length===1 ? plan.outputSettings?.disbursementByGroup?.[groupIds[0]] : null;
    if(config){
      const W=root.DisbursementWorkbenchModel,copy=structuredClone(config);
      for(const key of ['title','period','batchDate','villageName','notes','metadataValues','printSettings'])if(copy[key]!==undefined)printBatch[key]=copy[key];
      printBatch.signers={approver:copy.approver||'',maker:copy.maker||'',handler:copy.handler||''};
      const originalColumns=printBatch.visualLayout.editorColumns,extraColumns=(copy.visualLayout.editorColumns||[]).filter(c=>c.key.startsWith('custom:')&&!originalColumns.some(v=>v.key===c.key||v.label===c.label));
      printBatch.visualLayout={...printBatch.visualLayout,...copy.visualLayout,editorColumns:[...originalColumns,...extraColumns]};
      const draft={...printBatch,...copy,rows:printBatch.items.map(item=>W.rawItem(item,model))};W.ensureAllocationScheme(draft,distributionBatch);
      printBatch.metadataValues=draft.metadataValues;printBatch.visualLayout=draft.visualLayout;printBatch.contractFeeAllocationSnapshot=draft.contractFeeAllocationSnapshot;
    }
    printBatch.contractFeeDistributionBatchId = distributionBatch.id; printBatch.contractFeePlanId = plan.id; distributionBatch.printBatchId = printBatch.id;
    state.database.contractFeeDistributionBatches.push(distributionBatch); state.database.disbursementBatches.push(printBatch); await saveDatabase('承包费发放批次已生成，正在打开 A4 打印预览');
    await root.ContractFeeLedgerUI.resume();
    return previewContractFeeDistributionBatch(distributionBatch.id);
  }

  async function exportContractFeeProjectPlan(planId) {
    const plan = contractFeeDistributionPlanFor(planId); if (!plan) throw new Error('未找到要导出的承包费项目');
    let batch = [...state.database.contractFeeDistributionBatches]
      .filter((item) => item.planId === plan.id)
      .sort((left, right) => text(right.createdAt).localeCompare(text(left.createdAt)))[0];
    // 尚未生成发放批次时，用已保存台账创建一次性冻结快照用于导出。
    // 临时快照不写入数据库，也不会改变项目办理状态。
    if (!batch) batch = model.createContractFeeDistributionBatch({ plan, batchDate: today() });
    batch = structuredClone(batch);
    batch.duplicateResolutions = { ...(batch.duplicateResolutions || {}), ...contractFeeDuplicateResolutionMap(batch) };
    const validation = model.validateContractFeeDistributionBatch(batch);
    if (!validation.ok) throw new Error(validation.errors.join('；'));
    const result = await api.exportContractFeeProjectWorkbook({ batch });
    if (!result?.ok) { if (!result?.canceled) throw new Error(result?.error || '导出承包费成果表失败'); return; }
    notify(`已导出：${result.file.fileName}`);
  }

  async function openContractFeeDistributionBatch(id) {
    await ensureDisbursementWorkbenchAssets();
    const batch=contractFeeDistributionBatchFor(id);if(!batch)throw Error('未找到承包费发放批次');
    if(state.view !== 'contract-fee'){state.view='contract-fee';state.workbookProjectId='';renderShell();}
    return root.ContractFeeLedgerUI.openBatch(id);
  }
  async function previewContractFeeDistributionBatch(id) {
    const batch = contractFeeDistributionBatchFor(id); if (!batch) throw new Error('未找到承包费发放批次');
    const printBatch = findById('disbursementBatches', batch.printBatchId); if (!printBatch) throw new Error('本批次打印表尚未生成，请重新生成发放批次');
    if(printBatch.workbenchDraft?.ready===false)throw Error(`发放表尚未填写完整：${printBatch.workbenchDraft.error||'请核对明细'}。请在当前页面补全后重试`);
    const template = printBatch.templateSnapshot || templateFor('contract_fee'); const category = state.database.disbursementCategories.find((item) => item.code === 'contract_fee') || {};
    return openDisbursementWorkbench(template, printBatch, null, category, true, undefined, true);
  }

  async function applyContractFeeBatchToPlan(id) {
    const batch = contractFeeDistributionBatchFor(id); const plan = contractFeeDistributionPlanFor(batch?.planId);
    if (!batch || !plan) throw new Error('未找到承包费批次或基础台账');
    if (!root.confirm(`将“${batch.parcelName} ${batch.year} 年”本次发放名单回写为下一次复用的基础台账吗？本次和历史打印记录不会改变。`)) return;
    const next = structuredClone(plan);
    next.groups.forEach((group) => {
      const source = batch.groups.find((entry) => text(entry.sourceGroupId) === text(group.id) || text(entry.groupName) === text(group.groupName));
      if (!source) return;
      group.items = source.items.filter((item) => item.active !== false).map((item, index) => model.contractFeeDistributionItem({ ...item, id: `${group.id}-item-${index + 1}`, fixedAmount: model.centsToYuan(item.fixedAmountCents || item.finalAmountCents) }, { id: `${group.id}-item-${index + 1}` }));
      group.updatedAt = new Date().toISOString();
    });
    next.updatedAt = new Date().toISOString(); state.database.contractFeeDistributionPlans.splice(state.database.contractFeeDistributionPlans.indexOf(plan), 1, next); await saveDatabase('本次名单已回写到承包费基础台账，后续年度可直接复用'); state.view = 'contract-fee'; renderShell();
  }

  function contractModal(contract = {}, sourceContract = null) {
    state.modal = { type: 'contract', attachments: [...(contract.attachments || [])], sourceContract };
    const selectedLandIds = new Set(contract.landParcelIds || []);
    const lands = landItems().map((land) => `<label class="cf-check"><input type="checkbox" name="cf-land" value="${escapeHtml(land.id)}"${checked(selectedLandIds.has(land.id))}>${escapeHtml(landName(land))}</label>`).join('');
    const attachments = attachmentListHtml(state.modal.attachments);
    openModal(contract.id ? '编辑合同' : sourceContract ? '续签为新合同' : '新建资源合同', `<form id="cf-contract-form" class="cf-form-grid" data-id="${escapeHtml(contract.id || '')}">
      ${field('合同名称 *', `<input name="name" value="${escapeHtml(contract.name || (sourceContract ? `${sourceContract.name}（续签）` : ''))}" required>`)}
      ${field('合同编号', `<input name="contractNumber" value="${escapeHtml(contract.contractNumber || '')}">`)}
      ${field('承包人 / 缴费方', `<input name="contractorName" value="${escapeHtml(contract.contractorName || sourceContract?.contractorName || '')}">`)}
      ${field('资源类型', `<input name="resourceType" value="${escapeHtml(contract.resourceType || sourceContract?.resourceType || '土地')}">`)}
      ${field('合同金额（元） *', `<input name="amount" type="number" step="0.01" min="0" value="${escapeHtml(contract.id ? yuanValue(contract.amountCents) : sourceContract ? yuanValue(sourceContract.amountCents) : '')}" required>`)}
      ${field('合同开始日期 *', `<input name="startDate" type="date" value="${escapeHtml(contract.startDate || '')}" required>`)}
      ${field('合同结束日期 *', `<input name="endDate" type="date" value="${escapeHtml(contract.endDate || '')}" required>`)}
      ${field('关联土地档案（可不关联）', `<div class="cf-check-grid">${lands || '<span class="text-secondary">暂无土地档案，可先不关联。</span>'}</div>`, true)}
      ${field('备注', `<textarea name="notes">${escapeHtml(contract.notes || '')}</textarea>`, true)}
      ${field('合同附件', `<div><button type="button" class="btn btn-outline" data-cf-action="add-attachments">选择附件</button><div id="cf-attachment-list" class="cf-row-actions" style="margin-top:8px">${attachments}</div></div>`, true)}
      ${sourceContract ? '<div class="cf-hint cf-field full">保存后将创建一份新合同；原合同和原发放记录保持不变。若原合同已有台账，可同时复制作为新合同的长期台账。</div>' : ''}
      ${sourceContract && ledgerForContract(sourceContract.id) ? field('台账处理', '<label class="cf-check"><input type="checkbox" name="copyLedger" checked>复制原合同发放台账</label>', true) : ''}
    </form>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-contract">保存合同</button>' });
  }

  function attachmentListHtml(attachments) {
    return attachments.length ? attachments.map((item) => `<button type="button" data-cf-action="open-attachment" data-path="${escapeHtml(item.path)}">📎 ${escapeHtml(item.name)}</button>`).join('') : '<span class="text-secondary">暂无附件</span>';
  }

  async function addAttachments() {
    const result = await api.importContractFeeAttachments();
    if (!result?.ok) return;
    state.modal.attachments.push(...(result.data || []));
    document.getElementById('cf-attachment-list').innerHTML = attachmentListHtml(state.modal.attachments);
  }

  async function saveContract() {
    const form = document.getElementById('cf-contract-form');
    const existing = findById('resourceContracts', form.dataset.id);
    const data = new FormData(form);
    const value = Object.fromEntries(data.entries());
    value.landParcelIds = [...form.querySelectorAll('[name="cf-land"]:checked')].map((input) => input.value);
    value.attachments = state.modal.attachments;
    const contract = model.createContract(value, existing ? { id: existing.id } : {});
    if (existing) {
      contract.createdAt = existing.createdAt;
      state.database.resourceContracts.splice(state.database.resourceContracts.indexOf(existing), 1, contract);
    } else {
      state.database.resourceContracts.push(contract);
      const source = state.modal.sourceContract;
      if (source && data.get('copyLedger') === 'on') {
        const oldLedger = ledgerForContract(source.id);
        if (oldLedger) state.database.contractFeeLedgers.push(model.copyLedger(oldLedger, contract.id));
      }
    }
    await saveDatabase(existing ? '合同已更新' : '合同已创建');
    closeModal(); renderShell();
  }

  function importStart(preselectedContractId = '') {
    const available = state.database.resourceContracts.filter((contract) => !ledgerForContract(contract.id));
    if (!available.length) return notify('现有合同都已建立长期台账，无需再次上传 Excel。', 'warning');
    const groups = [...new Set(state.database.personnel.map(model.personGroup).filter(Boolean))].sort();
    state.modal = { type: 'import-start' };
    openModal('首次导入承包费发放台账', `<div class="cf-form-grid">
      ${field('对应合同 *', `<select id="cf-import-contract">${available.map((contract) => `<option value="${contract.id}"${selected(contract.id, preselectedContractId)}>${escapeHtml(contract.name)}（${escapeHtml(contract.startDate)} 至 ${escapeHtml(contract.endDate)}）</option>`).join('')}</select>`, true)}
      ${field('表格涉及的组别 *', `<div class="cf-check-grid">${groups.map((group) => `<label class="cf-check"><input type="checkbox" name="cf-import-group" value="${escapeHtml(group)}">${escapeHtml(group)}</label>`).join('') || '<span class="cf-error">居民档案中没有可用组别，请先完善居民档案。</span>'}</div>`, true)}
      ${field('本次分配规则 *', '<div class="cf-check-grid"><label class="cf-check"><input type="radio" name="cf-import-calculation" value="acreage" checked>按地亩数分配</label><label class="cf-check"><input type="radio" name="cf-import-calculation" value="population">按全组人口平均分配</label></div><small class="cf-hint">选择后只使用对应的亩数或人口字段；缺少该字段的表格行不能建立台账。</small>', true)}
      <div class="cf-hint cf-field full">${(globalThis.CommunityWorkModeUi?.text("Excel 仅用于第一次建立台账。系统会在所选组别内按姓名匹配居民；之后每年直接从台账生成发放批次。")??"Excel 仅用于第一次建立台账。系统会在所选组别内按姓名匹配居民；之后每年直接从台账生成发放批次。")}</div>
    </div>`, { small: true, footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="choose-import-excel">选择并识别 Excel</button>' });
  }

  async function chooseImportExcel() {
    const contractId = document.getElementById('cf-import-contract').value;
    const groups = [...document.querySelectorAll('[name="cf-import-group"]:checked')].map((input) => input.value);
    const calculationType = document.querySelector('[name="cf-import-calculation"]:checked')?.value;
    if (!groups.length) throw new Error('请至少选择一个组别');
    if (!calculationType) throw new Error('请选择本次承包费分配规则');
    const result = await api.selectAndReadContractFeeExcel();
    if (!result?.ok) return;
    const matches = model.matchImportedRows({ rows: result.data.rows, personnel: state.database.personnel, selectedGroups: groups });
    state.importDraft = { contractId, groups, calculationType, source: result.data, matches };
    renderImportPreview();
  }

  function renderImportPreview() {
    const draft = state.importDraft;
    const eligible = state.database.personnel.filter((person) => draft.groups.includes(model.personGroup(person)));
    const rows = draft.matches.map((match) => {
      const options = eligible.map((person) => `<option value="${escapeHtml(model.personId(person))}"${selected(model.personId(person), model.personId(match.person))}>${escapeHtml(model.personName(person))} · ${escapeHtml(model.personGroup(person))}</option>`).join('');
      const status = match.matchStatus === 'matched' ? statusBadge('completed') : `<span class="cf-badge ${match.matchStatus === 'missing' ? 'danger' : 'warn'}">${match.matchStatus === 'missing' ? '未匹配' : '姓名重复'}</span>`;
      const cardConfirmation = match.bankCard ? `<label class="cf-check"><input type="checkbox" data-cf-bank-confirm="${match.id}"${checked(!match.bankCardConflict)}>确认使用表格卡号</label>${match.bankCardConflict ? `<br><small class="cf-error">现有：${escapeHtml(match.existingBankCard)}</small>` : ''}` : '—';
      const quantity = draft.calculationType === 'population' ? match.population : match.acreage;
      return `<tr class="${match.matchStatus === 'missing' ? 'cf-danger-row' : match.matchStatus === 'ambiguous' || match.bankCardConflict ? 'cf-warning-row' : ''}"><td>${match.sourceRowNumber || ''}</td><td>${escapeHtml(match.name)}</td><td>${status}</td><td><select class="cf-inline-select" data-cf-resolution="${match.id}"><option value="">${(globalThis.CommunityWorkModeUi?.text("请选择居民")??"请选择居民")}</option>${options}</select></td><td>${escapeHtml(quantity || '—')}</td><td>${escapeHtml(match.unitPrice || '—')}</td><td>${escapeHtml(match.amount || '—')}</td><td>${escapeHtml(match.bankCard || '—')}</td><td>${cardConfirmation}</td></tr>`;
    }).join('');
    state.modal = { type: 'import-preview' };
    const calculationLabel = draft.calculationType === 'population' ? '按全组人口平均分配' : '按地亩数分配';
    const quantityLabel = draft.calculationType === 'population' ? '人口' : '面积（亩）';
    openModal('核对 Excel 识别与居民匹配', `<div class="cf-hint">文件：${escapeHtml(draft.source.fileName)}；工作表：${escapeHtml(draft.source.sheetName)}；分配规则：<strong>${calculationLabel}</strong>${(globalThis.CommunityWorkModeUi?.text("。未匹配或重名必须手动指定居民；卡号冲突必须明确确认。")??"。未匹配或重名必须手动指定居民；卡号冲突必须明确确认。")}</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>行</th><th>表内姓名</th><th>匹配</th><th>${(globalThis.CommunityWorkModeUi?.text("居民档案")??"居民档案")}</th><th>${quantityLabel}</th><th>单价</th><th>金额</th><th>卡号</th><th>冲突处理</th></tr></thead><tbody>${rows}</tbody></table></div>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-import-ledger">确认建立长期台账</button>' });
  }

  async function saveImportedLedger() {
    const resolutions = {};
    document.querySelectorAll('[data-cf-resolution]').forEach((selectElement) => { if (selectElement.value) resolutions[selectElement.dataset.cfResolution] = selectElement.value; });
    const matches = model.matchImportedRows({ rows: state.importDraft.source.rows, personnel: state.database.personnel, selectedGroups: state.importDraft.groups, resolutions });
    if (matches.some((match) => !match.person)) throw new Error('仍有未指定居民的表格行，请逐行处理');
    const personIds = matches.map((match) => model.personId(match.person));
    if (new Set(personIds).size !== personIds.length) throw new Error('同一居民被匹配到多行，请检查表格或重新指定居民');
    for (const match of matches) {
      const confirmation = document.querySelector(`[data-cf-bank-confirm="${CSS.escape(match.id)}"]`);
      if (match.bankCardConflict && !confirmation?.checked) throw new Error(`${match.name}的银行卡号与居民档案不一致，请确认后再保存`);
      if (match.bankCard) model.setDefaultBankCard(match.person, match.bankCard);
    }
    const ledger = model.createLedger({ contractId: state.importDraft.contractId, matches, calculationType: state.importDraft.calculationType, source: state.importDraft.source });
    state.database.contractFeeLedgers.push(ledger);
    await saveDatabase(`已建立长期台账，共 ${ledger.items.length} 人`);
    state.importDraft = null; closeModal(); state.view = 'ledger'; renderShell();
  }

  function ledgerModal(ledger) {
    const contract = contractFor(ledger.contractId);
    const rows = ledger.items.map((item) => {
      const person = state.database.personnel.find((candidate) => model.personId(candidate) === item.personId);
      const changedStatus = person && model.personStatus(person) && !['正常', '在册', ''].includes(model.personStatus(person));
      return `<tr class="${changedStatus ? 'cf-warning-row' : ''}"><td>${escapeHtml(item.groupName)}</td><td><strong>${escapeHtml(item.name)}</strong>${changedStatus ? `<br><span class="cf-badge warn">${(globalThis.CommunityWorkModeUi?.text("居民状态：")??"居民状态：")}${escapeHtml(model.personStatus(person))}</span>` : ''}</td><td>${item.calculationType === 'population' ? '按人口' : item.calculationType === 'acreage' ? '按亩数' : '直接金额'}</td><td>${escapeHtml(item.quantity)}</td><td>${money(item.unitPriceCents)}</td><td>${money(item.plannedAmountCents)}</td><td>${escapeHtml(item.bankCard || '—')}</td><td><button data-cf-action="replace-person" data-ledger-id="${ledger.id}" data-item-id="${item.id}">更换未来领取人</button></td></tr>`;
    }).join('');
    openModal(`${contract?.name || ''} · 长期发放台账`, `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("居民状态变化只提醒，不自动删除。更换领取人只影响以后新建的批次，历史记录保持原样。")??"居民状态变化只提醒，不自动删除。更换领取人只影响以后新建的批次，历史记录保持原样。")}</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>组别</th><th>姓名</th><th>计算方式</th><th>人口/亩数</th><th>单价</th><th>计划金额</th><th>银行卡号</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`, { footer: `<button class="btn btn-outline" data-cf-action="close-modal">关闭</button><button class="btn btn-primary" data-cf-action="new-batch" data-id="${ledger.id}">从台账新建发放批次</button>` });
  }

  function replacePersonModal(ledgerId, itemId) {
    const ledger = findById('contractFeeLedgers', ledgerId);
    const item = ledger.items.find((entry) => entry.id === itemId);
    const candidates = state.database.personnel.filter((person) => model.personGroup(person) === item.groupName);
    state.modal = { type: 'replace-person', ledgerId, itemId };
    openModal('更换未来批次领取人', `<div class="cf-form-grid">${field('原领取人', `<input value="${escapeHtml(item.name)} · ${escapeHtml(item.groupName)}" disabled>`, true)}${field('新领取人 *', `<select id="cf-replacement-person"><option value="">请选择</option>${candidates.map((person) => `<option value="${escapeHtml(model.personId(person))}">${escapeHtml(model.personName(person))} · ${escapeHtml(model.defaultBankCard(person) || '无卡号')}</option>`).join('')}</select>`, true)}${field('更换原因 *', '<textarea id="cf-replacement-reason" placeholder="例如：家庭协商变更领取人"></textarea>', true)}<div class="cf-hint cf-field full">系统不另外保留“实际领取人身份”字段；新领取人将直接成为今后台账领取人。</div></div>`, { small: true, footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-replacement">确认更换</button>' });
  }

  async function saveReplacement() {
    const ledger = findById('contractFeeLedgers', state.modal.ledgerId);
    const personId = document.getElementById('cf-replacement-person').value;
    const person = state.database.personnel.find((candidate) => model.personId(candidate) === personId);
    if (!person) throw new Error('请选择新领取人');
    const replacement = model.replaceLedgerPerson(ledger, state.modal.itemId, person, document.getElementById('cf-replacement-reason').value);
    state.database.contractFeeLedgers.splice(state.database.contractFeeLedgers.indexOf(ledger), 1, replacement);
    await saveDatabase('未来批次领取人已更换'); closeModal(); renderShell();
  }

  function batchModal(batch, readOnly = false) {
    state.modal = { type: 'batch', batch: structuredClone(batch), readOnly };
    renderBatchModal();
  }

  function renderBatchModal() {
    const batch = state.modal.batch;
    const summary = model.summarizeBatch(batch);
    const rows = batch.items.map((item) => `<tr><td>${escapeHtml(item.groupName)}</td><td>${escapeHtml(item.name)}</td><td>${item.calculationType === 'population' ? '按人口' : item.calculationType === 'acreage' ? '按亩数' : '直接金额'}</td><td>${escapeHtml(item.quantity)}</td><td>${money(item.unitPriceCents)}</td><td>${money(item.calculatedAmountCents)}</td><td><input class="cf-amount-input" type="number" step="0.01" min="0" data-cf-batch-amount="${item.id}" value="${yuanValue(item.finalAmountCents)}"${state.modal.readOnly ? ' disabled' : ''}></td><td><input data-cf-batch-reason="${item.id}" value="${escapeHtml(item.adjustmentReason || '')}" placeholder="金额有改动时必填"${state.modal.readOnly ? ' disabled' : ''}></td><td>${escapeHtml(item.bankCard || '—')}</td></tr>`).join('');
    openModal(`${batch.contractName} · 发放批次`, `<div class="cf-form-grid">${field('实际发放日期 *', `<input id="cf-batch-date" type="date" value="${escapeHtml(batch.batchDate || '')}"${state.modal.readOnly ? ' disabled' : ''}>`)}${field('合同完整期限', `<input value="${escapeHtml(batch.contractStartDate)} 至 ${escapeHtml(batch.contractEndDate)}" disabled>`)}${field('合同金额', `<input value="${money(batch.contractAmountCents)}" disabled>`)}${field('当前发放总额', `<input value="${money(summary.totalCents)}" disabled>`)}${field('差额用途说明', `<textarea id="cf-difference-explanation" placeholder="${(globalThis.CommunityWorkModeUi?.text("合同金额与居民总额不一致时必填")??"合同金额与居民总额不一致时必填")}"${state.modal.readOnly ? ' disabled' : ''}>${escapeHtml(batch.differenceExplanation || '')}</textarea>`, true)}</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>组别</th><th>姓名</th><th>方式</th><th>人口/亩数</th><th>单价</th><th>自动计算</th><th>实际金额</th><th>修改原因</th><th>银行卡号</th></tr></thead><tbody>${rows}</tbody></table></div>`, { footer: state.modal.readOnly ? '<button class="btn btn-primary" data-cf-action="close-modal">关闭</button>' : '<button class="btn btn-outline" data-cf-action="save-batch-draft">保存草稿</button><button class="btn btn-primary" data-cf-action="review-batch">核对完成</button>' });
  }

  function collectBatch() {
    const batch = state.modal.batch;
    batch.batchDate = document.getElementById('cf-batch-date').value;
    batch.differenceExplanation = document.getElementById('cf-difference-explanation').value;
    document.querySelectorAll('[data-cf-batch-amount]').forEach((input) => { batch.items.find((item) => item.id === input.dataset.cfBatchAmount).finalAmountCents = model.amountToCents(input.value); });
    document.querySelectorAll('[data-cf-batch-reason]').forEach((input) => { batch.items.find((item) => item.id === input.dataset.cfBatchReason).adjustmentReason = text(input.value); });
    return batch;
  }

  async function persistBatch(review) {
    let batch = collectBatch();
    if (review) batch = model.reviewBatch(batch);
    const existing = findById('contractFeeBatches', batch.id);
    if (existing) state.database.contractFeeBatches.splice(state.database.contractFeeBatches.indexOf(existing), 1, batch);
    else state.database.contractFeeBatches.push(batch);
    await saveDatabase(review ? '批次已核对，可按组导出' : '批次草稿已保存'); closeModal(); state.view = 'batches'; renderShell();
  }

  async function exportBatch(batchId) {
    let batch = findById('contractFeeBatches', batchId);
    if (batch.status === 'draft') throw new Error('请先打开批次并完成核对');
    const contract = contractFor(batch.contractId);
    const groupMap = new Map();
    batch.items.forEach((item) => { if (!groupMap.has(item.groupName)) groupMap.set(item.groupName, []); groupMap.get(item.groupName).push(item); });
    const result = await api.exportContractFeeGroupFiles({ contract, batch, groups: [...groupMap].map(([groupName, rows]) => ({ groupName, rows })) });
    if (!result?.ok) return;
    batch = model.markBatchExported(batch, { exportedFiles: result.files || [] });
    state.database.contractFeeBatches.splice(state.database.contractFeeBatches.findIndex((item) => item.id === batchId), 1, batch);
    await saveDatabase(`已按 ${result.files.length} 个组分别导出 Excel`); renderShell();
  }

  function paymentResultsModal(batch) {
    if (!batch) throw new Error('未找到承包费批次，请重新打开');
    if (!batch.exportedAt) throw new Error('请先按组导出银行发放表，再登记银行处理结果');
    state.modal = { type: 'contract-fee-payment-results', batchId: batch.id };
    const rows = batch.items.map((item) => `<tr><td>${escapeHtml(item.groupName)}</td><td>${escapeHtml(item.name)}</td><td>${money(item.finalAmountCents)}</td><td><select class="cf-inline-select" data-cf-payment-status="${item.id}"><option value="pending"${selected(item.paymentStatus, 'pending')}>待发放</option><option value="paid"${selected(item.paymentStatus, 'paid')}>已发放</option><option value="failed"${selected(item.paymentStatus, 'failed')}>发放失败</option><option value="unpaid"${selected(item.paymentStatus, 'unpaid')}>本次未发放</option></select></td><td><input data-cf-payment-note="${item.id}" value="${escapeHtml(item.paymentNote || '')}" placeholder="失败原因或说明"></td></tr>`).join('');
    openModal('登记银行发放结果', `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("个别失败或未发放不会影响其他居民；这些记录会继续出现在待处理事项中，不自动并入下一批。")??"个别失败或未发放不会影响其他居民；这些记录会继续出现在待处理事项中，不自动并入下一批。")}</div>${root.FundsDuplicateReview?.scopeHint(batch, 'contractFeeBatches') || ''}${root.FundsDuplicateReview?.historyHtml(batch) || ''}<div class="cf-table-wrap"><table class="cf-table cf-payment-results-table"><thead><tr><th>组别</th><th>姓名</th><th>金额</th><th>结果</th><th>说明</th></tr></thead><tbody>${rows}</tbody></table></div>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-contract-fee-payment-results">保存结果</button>' });
  }

  async function saveContractFeePaymentResults() {
    if (state.modal?.type !== 'contract-fee-payment-results') throw new Error('承包费结果页面已变化，请重新打开');
    const batch = findById('contractFeeBatches', state.modal.batchId);
    const overlay = document.getElementById('cf-modal-overlay');
    if (!batch || !overlay) throw new Error('未找到承包费批次或结果页面，请重新打开');
    const results = [...overlay.querySelectorAll('[data-cf-payment-status]')].map((selectElement) => ({ itemId: selectElement.dataset.cfPaymentStatus, status: selectElement.value, note: overlay.querySelector(`[data-cf-payment-note="${CSS.escape(selectElement.dataset.cfPaymentStatus)}"]`)?.value || '' }));
    const ids = new Set(results.map((result) => result.itemId));
    if (!results.length || results.length !== batch.items.length || ids.size !== results.length || batch.items.some((item) => !ids.has(item.id)) || results.some((result) => !['pending', 'paid', 'failed', 'unpaid'].includes(result.status))) throw new Error('承包费结果页面不完整，请重新打开后核对');
    for (const result of results) if (result.status === 'failed' && !text(result.note)) throw new Error('发放失败必须填写原因');
    const saved = await registerPaymentAttempts([{ collection: 'contractFeeBatches', batch, results }], (latest, [request]) => {
      const updated = model.updatePaymentResults(request.batch, results);
      latest.contractFeeBatches.splice(latest.contractFeeBatches.indexOf(request.batch), 1, updated);
    });
    if (saved) { notify('发放结果已保存'); closeModal(); renderShell(); }
  }

  function receiptModal(contract) {
    const existing = state.database.contractFeeReceipts.find((item) => item.contractId === contract.id);
    if (existing) return openModal('承包人缴费记录', `<div class="cf-form-grid">${field('合同', `<input value="${escapeHtml(contract.name)}" disabled>`, true)}${field('到账金额', `<input value="${money(existing.amountCents)}" disabled>`)}${field('实际到账日期', `<input value="${escapeHtml(existing.receivedDate)}" disabled>`)}</div>`, { small: true, footer: '<button class="btn btn-primary" data-cf-action="close-modal">关闭</button>' });
    state.modal = { type: 'receipt', contractId: contract.id };
    openModal('登记承包人缴费到账', `<div class="cf-form-grid">${field('合同', `<input value="${escapeHtml(contract.name)}" disabled>`, true)}${field('应缴金额（不允许多缴少缴）', `<input value="${money(contract.amountCents)}" disabled>`)}${field('实际到账日期 *', `<input id="cf-receipt-date" type="date" value="${today()}">`)}</div><div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("即使居民已由居委会先行垫付，也可在此后补登记承包人到账日期。")??"即使居民已由居委会先行垫付，也可在此后补登记承包人到账日期。")}</div>`, { small: true, footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-receipt">确认到账</button>' });
  }

  async function saveReceipt() {
    const contract = contractFor(state.modal.contractId);
    const receipt = model.createReceipt({ contractId: contract.id, amount: yuanValue(contract.amountCents), receivedDate: document.getElementById('cf-receipt-date').value });
    if (!receipt.receivedDate) throw new Error('请填写实际到账日期');
    state.database.contractFeeReceipts.push(receipt); await saveDatabase('承包人缴费已登记'); closeModal(); renderShell();
  }

  function advanceModal(batch) {
    const existing = state.database.contractFeeAdvances.find((item) => item.batchId === batch.id);
    if (existing) return openModal('居委会垫付记录', `<div class="cf-form-grid">${field('垫付金额', `<input value="${money(existing.amountCents)}" disabled>`)}${field('垫付日期', `<input value="${escapeHtml(existing.advancedDate)}" disabled>`)}${field('状态', `<div>${statusBadge(existing.status)}</div>`, true)}</div>`, { small: true, footer: '<button class="btn btn-primary" data-cf-action="close-modal">关闭</button>' });
    const summary = model.summarizeBatch(batch);
    state.modal = { type: 'advance', batchId: batch.id };
    openModal('登记居委会先行垫付', `<div class="cf-form-grid">${field('本批发放金额', `<input value="${money(summary.totalCents)}" disabled>`)}${field('垫付日期 *', `<input id="cf-advance-date" type="date" value="${today()}">`)}</div><div class="cf-hint">垫付记录较少，但会持续显示到“待处理事项”，直到承包款到账后登记归还。</div>`, { small: true, footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-advance">登记垫付</button>' });
  }

  async function saveAdvance() {
    const batch = findById('contractFeeBatches', state.modal.batchId);
    const amount = model.summarizeBatch(batch).totalCents;
    const advance = model.createAdvance({ contractId: batch.contractId, batchId: batch.id, amount: yuanValue(amount), advancedDate: document.getElementById('cf-advance-date').value });
    if (!advance.advancedDate) throw new Error('请填写垫付日期');
    state.database.contractFeeAdvances.push(advance); await saveDatabase('垫付记录已保存'); closeModal(); renderShell();
  }

  function reimburseModal(advance) {
    state.modal = { type: 'reimburse', advanceId: advance.id };
    openModal('登记垫付款归还', `<div class="cf-form-grid">${field('垫付金额', `<input value="${money(advance.amountCents)}" disabled>`)}${field('实际归还日期 *', `<input id="cf-reimburse-date" type="date" value="${today()}">`)}</div>`, { small: true, footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-reimburse">确认已归还</button>' });
  }

  function categoryModal() {
    const rows = state.database.disbursementCategories.filter((category) => !category.deletedAt).map((category) => {
      const templates = templatesForCategory(category);
      const defaultTemplate = templates.find((item) => item.id === category.defaultTemplateId);
      return `<tr><td><strong>${escapeHtml(category.name)}</strong><br><span class="text-secondary">${category.builtIn ? '系统预置' : '自定义'}</span></td><td>${category.groupExport ? '按组导出' : '整体导出'}</td><td>${escapeHtml(defaultTemplate?.name || (templates.length ? `${templates.length} 个模板，未指定默认` : categoryFlow(category) === 'template' ? '待配置模板' : '专用业务流程'))}</td><td>${category.active === false ? '已停用' : '启用中'}</td><td><div class="cf-row-actions"><button data-cf-action="edit-category" data-id="${escapeHtml(category.id)}">编辑</button><button data-cf-action="toggle-category" data-id="${escapeHtml(category.id)}">${category.active === false ? '启用' : '停用'}</button>${category.active === false ? `<button data-cf-action="delete-category" data-id="${escapeHtml(category.id)}">删除</button>` : ''}</div></td></tr>`;
    }).join('');
    state.modal = { type: 'category' };
    openModal('资金类别管理', `<div class="cf-hint">在这里新增和维护类别；已发放记录保留当时人员和版式。停用后可删除，未完成批次须先完成或撤销。</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>类别</th><th>导出规则</th><th>默认模板</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div><form id="cf-category-form" class="cf-form-grid" style="margin-top:16px">${field('新增类别名称 *', '<input name="name" placeholder="例如：环境整治劳务费">')}${field('导出方式', '<select name="groupExport"><option value="">整体导出</option><option value="yes">按组导出</option></select>')}${field('录入方式', '<select name="entryMode"><option value="manual">按期填写或导入金额</option><option value="recurring">周期发放，保存个人默认标准</option></select>', true)}</form>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">关闭</button><button class="btn btn-primary" data-cf-action="save-category">新增类别</button>' });
  }

  function categoryEditorModal(category) {
    if (!category || category.deletedAt) throw new Error('类别不存在');
    const templates = templatesForCategory(category);
    state.modal = { type: 'category-editor', categoryId: category.id };
    const mode = categoryEntryMode(category);
    openModal(`编辑类别 · ${category.name}`, `<form id="cf-category-editor-form" class="cf-form-grid">${field('类别名称 *', `<input name="name" value="${escapeHtml(category.name)}">`)}${field('导出方式', `<select name="groupExport"><option value=""${selected(category.groupExport, false)}>整体导出</option><option value="yes"${category.groupExport ? ' selected' : ''}>按组导出</option></select>`)}${categoryFlow(category) === 'template' && !['salary', 'public_service_salary'].includes(category.code) ? field('录入方式', `<select name="entryMode"><option value="manual"${selected(mode, 'manual')}>按期填写或导入金额</option><option value="recurring"${selected(mode, 'recurring')}>周期发放，保存个人默认标准</option></select><p class="cf-hint">数量 × 单价等计算规则可在本类别的模板编辑器中配置。</p>`, true) : ''}${templates.length > 1 ? field('默认模板', `<select name="defaultTemplateId"><option value="">不指定</option>${templates.map((template) => `<option value="${escapeHtml(template.id)}"${selected(template.id, category.defaultTemplateId)}>${escapeHtml(template.name)}</option>`).join('')}</select>`, true) : ''}</form>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-category-edit">保存</button>' });
  }

  async function saveCategoryEdit() {
    const current = findById('disbursementCategories', state.modal?.categoryId);
    const form = document.getElementById('cf-category-editor-form');
    if (!current || !form) throw new Error('类别编辑表单已失效');
    const values = Object.fromEntries(new FormData(form).entries());
    const name = text(values.name);
    if (!name) throw new Error('请填写类别名称');
    if (state.database.disbursementCategories.some((item) => item.id !== current.id && !item.deletedAt && text(item.name) === name)) throw new Error('该资金类别已经存在');
    if (values.defaultTemplateId && !templatesForCategory(current).some((item) => item.id === values.defaultTemplateId)) throw new Error('默认模板未关联到当前类别');
    Object.assign(current, { name, previousNames: name === current.name ? current.previousNames || [] : [...new Set([...(current.previousNames || []), current.name])], groupExport: values.groupExport === 'yes', defaultTemplateId: values.defaultTemplateId === undefined ? current.defaultTemplateId || '' : values.defaultTemplateId, entryMode: values.entryMode === undefined ? current.entryMode : values.entryMode, updatedAt: new Date().toISOString() });
    await saveDatabase('资金类别已更新'); closeModal(); renderShell();
  }

  async function setCategoryActive(id) {
    const category = findById('disbursementCategories', id);
    if (!category || category.deletedAt) throw new Error('类别不存在');
    category.active = category.active === false;
    category.updatedAt = new Date().toISOString();
    await saveDatabase(category.active ? '类别已启用' : '类别已停用'); categoryModal(); renderShell();
  }

  async function deleteCategory(id) {
    const category = findById('disbursementCategories', id);
    if (!category || category.deletedAt) throw new Error('类别不存在');
    if (category.active !== false) throw new Error('请先停用类别，再删除');
    if (categoryBatches(category, 'pending').length) throw new Error('该类别还有未完成批次，请先完成或撤销后再删除');
    if (category.code === 'contract_fee' && state.database.contractFeeDistributionBatches.some((batch) => batch.status !== 'completed')) throw new Error('承包费还有未完成的项目批次，请先完成或撤销后再删除');
    if (!root.confirm(`确定删除“${category.name}”吗？已发放的人员、金额和打印版式仍保留在发放记录中。`)) return;
    category.deletedAt = new Date().toISOString();
    category.updatedAt = category.deletedAt;
    await saveDatabase('类别已删除；历史发放记录保持不变'); categoryModal(); renderShell();
  }

  async function saveCategory() {
    const data = Object.fromEntries(new FormData(document.getElementById('cf-category-form')).entries());
    const category = model.createDisbursementCategory({ name: data.name, groupExport: data.groupExport === 'yes', entryMode: data.entryMode });
    if (state.database.disbursementCategories.some((item) => !item.deletedAt && text(item.name) === category.name)) throw new Error('该资金类别已经存在');
    state.database.disbursementCategories.push(category); await saveDatabase('资金类别已新增'); closeModal(); renderShell();
  }

  const itemValue = (row, name) => row.querySelector(`[name="${name}"]`)?.value || '';
  const profileFor = (id) => findById('disbursementProfiles', id);

  function profileModal(profile = {}) {
    const category = settingsCategoryFor(profile.categoryId || state.settingsCategoryId);
    if (!category || categoryFlow(category) !== 'template') throw new Error('请先选择需要维护名单的发放类别');
    const recurring = categoryEntryMode(category) === 'recurring';
    state.modal = { type: 'profile', profileId: profile.id || '', categoryId: category.id };
    const people = state.database.personnel.map((person) => `<option value="${escapeHtml(model.personId(person))}"${selected(model.personId(person), profile.personId)}>${escapeHtml(model.personName(person))} · ${escapeHtml(model.personGroup(person) || '未分组')}</option>`).join('');
    openModal(profile.id ? `编辑${category.name}名单` : `添加${category.name}人员`, `<form id="cf-profile-form" class="cf-form-grid">
      ${field('关联居民档案', `<select name="personId"><option value="">不关联，手工填写</option>${people}</select>`)}
      ${field('姓名 *', `<input name="name" value="${escapeHtml(profile.name || '')}">`)}
      ${field('所属组别', `<input name="groupName" value="${escapeHtml(profile.groupName || '')}">`)}
      ${field('岗位', `<input name="role" value="${escapeHtml(profile.role || '')}" placeholder="例如：党小组长、监督委员">`)}
      ${field('负责区域', `<input name="responsibilityArea" value="${escapeHtml(profile.responsibilityArea || '')}" placeholder="公共服务人员填写">`)}
      ${recurring ? field('个人默认标准（元）', `<input name="standard" type="number" min="0" step="0.01" value="${profile.standardCents === undefined ? '' : yuanValue(profile.standardCents)}"><p class="cf-hint">仅新建批次时带入；本期金额可另外修改。</p>`) : ''}
      ${field('银行卡号', `<input name="bankCard" value="${escapeHtml(profile.bankCard || '')}">`)}
      ${field('状态', `<select name="active"><option value="yes"${profile.active === false ? '' : ' selected'}>使用中</option><option value="no"${profile.active === false ? ' selected' : ''}>停用</option></select>`)}
      ${field('备注', `<textarea name="notes">${escapeHtml(profile.notes || '')}</textarea>`, true)}
    </form>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-profile">保存人员</button>' });
  }

  async function saveProfile() {
    const form = document.getElementById('cf-profile-form'); const values = Object.fromEntries(new FormData(form).entries()); const existing = profileFor(state.modal.profileId);
    const category = settingsCategoryFor(state.modal.categoryId);
    if (!category) throw new Error('发放类别已不存在');
    const templateKey = existing?.templateKey || templatesForCategory(category)[0]?.key || (category.code === 'salary' ? 'position_salary' : category.code === 'public_service_salary' ? 'public_service' : category.code);
    const profile = model.normalizeProfile({ ...values, categoryId: category.id, templateKey, active: values.active !== 'no', standard: categoryEntryMode(category) === 'recurring' ? values.standard : 0 }, state.database.personnel, existing ? { id: existing.id } : {}); if (existing) profile.createdAt = existing.createdAt;
    if (existing) state.database.disbursementProfiles.splice(state.database.disbursementProfiles.indexOf(existing), 1, profile); else state.database.disbursementProfiles.push(profile);
    await saveDatabase(existing ? '类别名单已更新' : '人员已加入类别名单'); closeModal(); state.view = 'settings-category'; renderShell();
  }

  async function importProfiles() {
    const category = settingsCategoryFor(state.settingsCategoryId);
    if (!category || categoryFlow(category) !== 'template') throw new Error('请先选择需要导入人员的发放类别');
    const filePath = await api.selectExcelFile(); if (!filePath) return; const imported = await api.readExcelColumns(filePath); if (imported?.error) throw new Error(imported.error);
    const pick = (row, aliases) => { const key = Object.keys(row || {}).find((column) => aliases.includes(text(column).replace(/[\s（）()]/gu, ''))); return key ? row[key] : ''; };
    let count = 0;
    for (const row of imported?.rows || []) {
      const name = pick(row, ['姓名', '户主姓名', '人员姓名', '收款人', '领款人']); if (!text(name)) continue;
      const templateKey = templatesForCategory(category)[0]?.key || (category.code === 'salary' ? 'position_salary' : category.code === 'public_service_salary' ? 'public_service' : category.code);
      const profile = model.normalizeProfile({ categoryId: category.id, templateKey, name, groupName: pick(row, ['组别', '所属组别', "居民小组"]), role: pick(row, ['岗位', '职务']), responsibilityArea: pick(row, ['负责区域']), bankCard: pick(row, ['银行卡号', '银行账号', '银行账户', '收款账号', '账号', '账户', '卡号', '一卡通号']), standard: categoryEntryMode(category) === 'recurring' ? pick(row, ['月工资', '元/月', '实发金额', '发放金额', '应发金额', '补贴金额', '金额', '标准', '单价']) : 0 }, state.database.personnel);
      const possible = rosterForCategory(category).filter((item) => item.name === profile.name && (profile.bankCard ? item.bankCard === profile.bankCard : item.groupName === profile.groupName));
      const existing = possible.length === 1 ? possible[0] : null;
      if (existing) state.database.disbursementProfiles.splice(state.database.disbursementProfiles.indexOf(existing), 1, { ...profile, id: existing.id, createdAt: existing.createdAt }); else state.database.disbursementProfiles.push(profile);
      count += 1;
    }
    if (!count) throw new Error('未识别到姓名列，请确认 Excel 包含姓名'); await saveDatabase(`已导入 ${count} 名${category.name}人员${categoryEntryMode(category) === 'manual' ? '；本期金额仍需单独填写' : ''}`); state.view = 'settings-category'; renderShell();
  }

  function disbursementTypeChooserModal(mode = 'new') {
    const importing = mode === 'import';
    const title = importing ? '选择 Excel 所属业务' : '选择新建业务';
    const intro = importing
      ? '先选择表格属于哪一类业务，系统会使用对应的识别和计算流程。'
      : '不同款项使用各自的办理流程，已有历史数据不会改变。';
    openModal(title, `<div class="cf-hint">${intro}</div><div class="cf-template-choices cf-business-choices">
      <button data-cf-action="${importing ? 'import-contract-fee-project' : 'new-contract-fee-project'}"><strong>田 · 承包费</strong><span>使用新的承包费项目台账：按项目、组别和固定总额办理，支持人口、亩数及自定义字段计算。</span><em>${importing ? '专用 Excel 识别' : '新的承包费流程'}</em></button>
      <button data-cf-action="${importing ? 'import-general-disbursement' : 'new-general-disbursement'}"><strong>¥ · 工资及其他款项</strong><span>固定工资、公共服务、杂工以及自定义发放模板。</span><em>${importing ? '普通发放明细' : '选择发放模板'}</em></button>
      <button data-cf-action="${importing ? 'import-subsidy-from-entry' : 'new-subsidy-from-entry'}"><strong>亩 · 年度地力补贴</strong><span>${(globalThis.CommunityWorkModeUi?.text("使用年度主表和附件，关联居民并核对发放数据。")??"使用年度主表和附件，关联居民并核对发放数据。")}</span><em>${importing ? '地力补贴整套表' : '年度补贴台账'}</em></button>
    </div>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button>' });
  }

  function openContractFeeEntry(importExcel = false) {
    closeModal();
    state.pendingDisbursementImport = null;
    state.pendingDisbursementMapping = null;
    state.view = 'contract-fee';
    renderShell();
    if (!root.ContractFeeLedgerUI?.openWizard) throw new Error('新的承包费项目编辑器尚未加载，请重新打开资金发放中心');
    root.ContractFeeLedgerUI.openWizard(importExcel);
  }

  function templateChooserModal() {
    const category = state.view === 'management-category' ? managementCategoryFor(state.managementCategoryId) : null;
    const templates = category ? templatesForCategory(category) : (state.database.disbursementTemplates || []).filter((item) => item.active !== false && item.key !== 'contract_fee');
    openModal('选择发放模板', `<div class="cf-hint">${category ? `当前类别：${escapeHtml(category.name)}。选择已关联模板；默认模板已优先显示。` : '先选择模板，再选择居民档案。银行卡、组别等资料会随所选居民自动带入。'}</div><div class="cf-template-choices">${[...templates].sort((a, b) => Number(b.id === category?.defaultTemplateId) - Number(a.id === category?.defaultTemplateId)).map((template) => `<button data-cf-action="new-template-batch" data-template="${escapeHtml(template.key)}" data-template-id="${escapeHtml(template.id)}"><strong>${escapeHtml(template.name)}${template.id === category?.defaultTemplateId ? ' · 默认' : ''}</strong><span>${escapeHtml(template.description || '可按实际业务填写发放明细')}</span><em>${escapeHtml(template.paper || 'A5')} · 每页 ${escapeHtml(template.rowsPerPage || 10)} 人</em></button>`).join('')}${category ? '' : `<button data-cf-action="import-disbursement-excel"><strong>导入现成 Excel 明细</strong><span>导入已有人员、金额和银行卡，再选择模板编辑与打印</span><em>Excel 导入</em></button>`}</div>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button>' });
  }

  async function importDisbursementExcel() {
    const result = await window.api.selectAndReadDisbursementExcel();
    if (!result?.ok) { if (!result?.canceled) notify(result?.error || 'Excel 导入失败', 'error'); return; }
    state.pendingDisbursementImport = result.data;
    paidImportReviewModal();
  }

  async function historicalRequest(action, value = {}) {
    const result = await root.api.historicalDisbursementImport({ action, ...value });
    if (!result?.ok) throw Error(result?.error || '历史发放操作失败');
    return result;
  }

  function historicalQueueModal() {
    if (historicalQueue?.identity !== state.identityFingerprint) historicalQueue = null;
    const files = historicalQueue?.files || [];
    const rows = files.map(file => {
      const sheets = file.sheets || [];
      const duplicateSheets = sheets.filter(sheet => sheet.duplicateWith.length).length;
      const mappingSheets = sheets.filter(sheet => sheet.requiresMapping).length;
      const sum = key => sheets.reduce((total, sheet) => total + sheet[key], 0);
      const notes = file.error || (file.duplicateFile ? `同一原件已在「${file.duplicateFile}」列出` : [
        duplicateSheets ? `${duplicateSheets} 张表可能重复` : '', mappingSheets ? `${mappingSheets} 张表待对应字段` : '',
        sum('invalidAmounts') ? `${sum('invalidAmounts')} 行金额异常` : '', sum('totalsToReview') ? `${sum('totalsToReview')} 段原表合计待核对` : '',
        sum('datesToConfirm') ? `${sum('datesToConfirm')} 段付款日期待确认` : '',
      ].filter(Boolean).join(' · ') || '可打开核对');
      const category = state.database.disbursementCategories.find(item => item.code === file.categoryCode && item.active !== false && !item.deletedAt);
      const archived = historicalQueue.saved.has(file.id);
      return `<tr><td>${escapeHtml(file.label)}</td><td>${escapeHtml(category?.name || '待选择')}</td><td>${sheets.length} 张 / ${file.rowCount || 0} 行</td><td>${escapeHtml(notes)}</td><td>${archived ? '已登记部分或全部名单' : ''}${sheets.length ? `<button type="button" class="btn btn-outline" data-cf-action="review-historical-file" data-id="${escapeHtml(file.id)}">${archived ? '核对剩余名单' : '核对'}</button>` : '—'}</td></tr>`;
    }).join('');
    openModal('导入历史发放表', `<div class="cf-hint">选择多个表格或一个文件夹。预检只读取原表；核实过的批次可登记为已发放并保存原件。识别行数可能包含重复表或未确认记录。</div><div class="cf-actions">${historicalPreflightBusy ? '<span role="status">正在读取表格，请稍候…</span>' : '<button type="button" class="btn btn-primary" data-cf-action="scan-historical-files">选择多个表格</button><button type="button" class="btn btn-outline" data-cf-action="scan-historical-folder">选择文件夹</button>'}</div>${rows ? `<div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>文件</th><th>建议类别</th><th>识别结果</th><th>待核对</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">关闭</button>' });
    state.modal = { type: 'historical-queue' };
  }

  async function scanHistoricalFiles(mode) {
    if (historicalPreflightBusy) return;
    historicalPreflightBusy = true;
    const identity = state.identityFingerprint;
    historicalQueueModal();
    try {
      const result = await historicalRequest(mode);
      if (!result.canceled && identity === state.identityFingerprint) {
        historicalQueue = { identity, files: result.files, saved: new Set(), mappings: new Map(), drafts: new Map() };
        if (!result.files.length) notify('未找到可读取的表格文件', 'warning');
      }
    } finally {
      historicalPreflightBusy = false;
      if (state.modal?.type === 'historical-queue') historicalQueueModal();
    }
  }

  function mappedDisbursementSheet(sheet, mapping) {
    const parsed = root.DisbursementExcelParser.parseDisbursementExcelGrid(sheet.rawGrid, mapping);
    return { ...sheet, ...parsed, error: '', sections: parsed.sections.map(section => ({ ...section, sheetName: sheet.sheetName,
      rows: section.rows.map(row => ({ ...row, sheetName: sheet.sheetName })) })) };
  }

  const headerSignature = row => JSON.stringify((row || []).map(value => text(value).replace(/\s+/gu, '')));

  function reuseHistoricalMappings(data) {
    data.sheets = data.sheets.map((sheet, index) => {
      const saved = data.paidReview?.mappings.get(index);
      if (saved) return mappedDisbursementSheet(sheet, saved);
      if (!sheet.requiresMapping && sheet.rows?.length && sheet.sections.every(section => section.fields.amount !== undefined)) return sheet;
      for (const [index, row] of (sheet.rawGrid || []).slice(0, 30).entries()) {
        const fields = historicalQueue.mappings.get(headerSignature(row));
        if (!fields) continue;
        try { return mappedDisbursementSheet(sheet, { fields, headerRowNumber: index + 1 }); } catch { return sheet; }
      }
      return sheet;
    });
    data.sections = data.sheets.flatMap(sheet => sheet.sections || []);
    data.rows = data.sections.flatMap(section => section.rows);
    data.total = data.rows.length;
    data.requiresMapping = !data.total;
  }

  async function reviewHistoricalFile(id) {
    if (historicalPreflightBusy || historicalQueue?.identity !== state.identityFingerprint || !historicalQueue?.files.some(file => file.id === id)) return;
    historicalPreflightBusy = true;
    try {
      const { data } = await historicalRequest('review', { id });
      if (state.modal?.type !== 'historical-queue' || historicalQueue?.identity !== state.identityFingerprint) return;
      data.paidReview = historicalQueue.drafts.get(id);
      if (historicalQueue.mappings.size || data.paidReview?.mappings.size) reuseHistoricalMappings(data);
      state.pendingDisbursementImport = data;
      paidImportReviewModal();
    } finally { historicalPreflightBusy = false; }
  }

  function importSections(data = state.pendingDisbursementImport) {
    return (data?.sheets || []).flatMap((sheet, sheetIndex) => (sheet.sections || [])
      .filter((section) => section.rows?.length)
      .map((section) => ({ ...section, sheetName: sheet.sheetName, sheetIndex, key: `${sheetIndex}:${section.sectionIndex}` })));
  }
  function sourceColumnKeys(columns = []) {
    const counts = new Map();
    return columns.map((label, index) => {
      const name = text(label) || `未命名列${index + 1}`;
      const count = (counts.get(name) || 0) + 1;
      counts.set(name, count);
      return count === 1 ? name : `${name}（${count}）`;
    });
  }

  function paidSourcePreview(rows, label, headerRows = new Set()) {
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    if (!width) return '<p class="cf-hint">这张工作表没有可预览的单元格。</p>';
    return `<div class="cf-table-wrap cf-paid-raw-grid" tabindex="0" aria-label="${escapeHtml(label)}"><table class="cf-table"><thead><tr><th scope="col">行号</th>${Array.from({ length: width }, (_, index) => `<th scope="col">第 ${index + 1} 列</th>`).join('')}</tr></thead><tbody>${rows.map((row, rowIndex) => {
      const rowNumber = rowIndex + 1;
      const isHeader = headerRows.has(rowNumber);
      return `<tr${isHeader ? ' class="cf-paid-detected-header"' : ''}><th scope="row">${rowNumber}${isHeader ? '<small>表头</small>' : ''}</th>${Array.from({ length: width }, (_, column) => `<td>${escapeHtml(row[column] ?? '')}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function paidCategory(rootNode) {
    return state.database.disbursementCategories.find(item => item.id === rootNode.querySelector('#cf-paid-category')?.value);
  }

  function rememberPaidReview() {
    const overlay = document.getElementById('cf-modal-overlay');
    const data = state.pendingDisbursementImport;
    if (!overlay?.querySelector('[data-paid-selection]') || !data) return;
    const parts = [...overlay.querySelectorAll('[data-paid-section]')].map(input => [input.dataset.paidSection, {
      ...paidSectionFields(input.dataset.paidSection, overlay), checked: input.checked,
    }]);
    data.paidReview = {
      sheetIndex: Number(overlay.querySelector('[data-cf-action="preview-paid-sheet"][aria-pressed="true"]')?.dataset.sheetIndex || 0),
      categoryId: overlay.querySelector('#cf-paid-category').value,
      parts: new Map(parts),
      mappings: data.paidReview?.mappings || new Map(),
    };
    if (data.preflight && historicalQueue?.identity === state.identityFingerprint) {
      historicalQueue.drafts.set(data.preflight.id, data.paidReview);
    }
  }

  function paidDateValid(value, latestDate) {
    const date = new Date(`${value}T00:00:00Z`);
    return /^\d{4}-\d{2}-\d{2}$/u.test(value) && !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value && (!latestDate || value <= latestDate);
  }

  function updatePaidImportConfirmation(overlay) {
    const checked = [...overlay.querySelectorAll('[data-paid-section]:checked')];
    const { count, cents } = checked.reduce((total, input) => ({
      count: total.count + Number(input.dataset.rowCount),
      cents: total.cents + Number(input.dataset.totalCents),
    }), { count: 0, cents: 0 });
    overlay.querySelector('[data-paid-total]').textContent = `${count} 笔明细 · ${money(cents)}`;
    let blocker = '';
    for (const input of overlay.querySelectorAll('[data-paid-section]')) {
      const key = input.dataset.paidSection;
      const section = input.closest('.cf-paid-section');
      const date = section.querySelector('[data-paid-date]');
      const period = section.querySelector('[data-paid-period]');
      const missingPeriod = input.checked && !text(period.value);
      const invalidDate = input.checked && !paidDateValid(date.value, date.max);
      period.setAttribute('aria-invalid', String(missingPeriod));
      date.setAttribute('aria-invalid', String(invalidDate));
      section.querySelector(`[data-paid-period-error="${key}"]`).textContent = missingPeriod ? '请填写发放期间' : '';
      section.querySelector(`[data-paid-date-error="${key}"]`).textContent = invalidDate ? '请填写有效的实际发放日期' : '';
      if (input.checked && !blocker) {
        const sheet = state.pendingDisbursementImport.sheets[Number(key.split(':')[0])].sheetName;
        if (missingPeriod) blocker = `请填写「${sheet}」的发放期间`;
        else if (invalidDate) blocker = `请核对「${sheet}」的实际发放日期`;
        else if (input.dataset.invalidAmount === 'true') blocker = `请核对「${sheet}」的明细金额和原表合计`;
      }
    }
    const confirmed = overlay.querySelector('#cf-paid-actual-confirm').checked;
    const message = !paidCategory(overlay) ? '请选择资金类别' : !checked.length ? '请选择要登记的名单' :
      blocker || (!confirmed ? '请确认所选名单已实际发放' : '');
    overlay.querySelector('[data-paid-blocker]').textContent = message;
    overlay.querySelector('[data-cf-action="confirm-paid-excel-import"]').disabled = Boolean(message);
  }

  function updatePaidImportSelection(overlay, changedSheet) {
    const code = paidCategory(overlay)?.code;
    const single = code === 'casual_labor';
    const tabs = [...overlay.querySelectorAll('[data-cf-action="preview-paid-sheet"]')];
    const panels = [...overlay.querySelectorAll('[data-paid-sheet-panel]')];
    const checkedPanels = panels.filter(panel => panel.querySelector('[data-paid-section]:checked'));
    if (single && checkedPanels.length > 1) {
      for (const panel of checkedPanels) {
        if (panel.dataset.paidSheetPanel === changedSheet) continue;
        panel.querySelectorAll('[data-paid-section]:checked').forEach(input => { input.checked = false; });
      }
    }
    const selectedNames = [];
    for (const [index, panel] of panels.entries()) {
      const parts = [...panel.querySelectorAll('[data-paid-section]:not(:disabled)')];
      const count = parts.filter(input => input.checked).length;
      const whole = panel.querySelector('[data-paid-select-sheet]');
      if (whole) {
        whole.checked = parts.length > 0 && count === parts.length;
        whole.indeterminate = count > 0 && count < parts.length;
        panel.querySelector('[data-paid-select-label]').textContent = whole.checked ? '已选用这张表' : '使用这张表';
      }
      tabs[index].querySelector('[data-paid-selected]').hidden = !count;
      if (count) selectedNames.push(state.pendingDisbursementImport.sheets[index].sheetName);
      panel.querySelectorAll('[data-paid-contract-field]').forEach(field => { field.hidden = code !== 'contract_fee'; });
    }
    overlay.querySelector('[data-paid-rule]').textContent = single
      ? '杂工每次选用一张工作表。选用另一张表会替换当前选择。'
      : code === 'contract_fee' ? '可选用多张年度表，分别填写实际发放日期。' : '只导入已选用的工作表和名单。';
    overlay.querySelector('[data-paid-selection]').textContent = selectedNames.length
      ? `已选 ${selectedNames.length} 张 · ${selectedNames.join('、')}` : panels.some(panel => panel.querySelector('[data-paid-section]:not(:disabled)')) ? '尚未选用工作表' : '当前文件没有可选的待登记名单';
    updatePaidImportConfirmation(overlay);
  }

  function showPaidImportSheet(index, overlay = document.getElementById('cf-modal-overlay')) {
    const sheet = state.pendingDisbursementImport?.sheets?.[index];
    if (!sheet) return;
    for (const button of overlay.querySelectorAll('[data-cf-action="preview-paid-sheet"]')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.sheetIndex) === index));
    }
    for (const panel of overlay.querySelectorAll('[data-paid-sheet-panel]')) {
      panel.hidden = Number(panel.dataset.paidSheetPanel) !== index;
      const preview = panel.querySelector('[data-paid-raw-preview]');
      if (panel.hidden) { preview.replaceChildren(); continue; }
      const rows = (sheet.sections || []).flatMap(section => section.rows || []).slice(0, 8);
      preview.innerHTML = `${rows.length ? `<div class="cf-table-wrap cf-paid-preview"><table class="cf-table"><thead><tr><th>姓名</th><th>发放事项</th><th>金额（元）</th><th>原表行号</th></tr></thead><tbody>${rows.map(row =>
        `<tr><td>${escapeHtml(row.name)}</td><td>${escapeHtml(row.workItem || row.originalData?.['用工事项'] || '—')}</td><td>${escapeHtml(text(row.amount) || '待核对')}</td><td>${escapeHtml(row.sourceRowNumber)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <details class="cf-paid-original"${rows.length ? '' : ' open'}><summary>查看原表</summary></details>`;
      const original = preview.querySelector('details');
      const renderOriginal = () => {
        if (original.open && !original.querySelector('table, p')) {
          original.insertAdjacentHTML('beforeend', paidSourcePreview(sheet.rawGrid || [], `${sheet.sheetName}原表预览`, new Set((sheet.sections || []).map(section => section.headerRowNumber))));
        }
      };
      original.addEventListener('toggle', renderOriginal);
      renderOriginal();
    }
  }

  function paidImportReviewModal() {
    const data = state.pendingDisbursementImport;
    if (!data) throw new Error('请重新选择 Excel 文件');
    const sections = importSections(data);
    const categories = state.database.disbursementCategories.filter(item => item.active !== false && !item.deletedAt);
    const preflight = data.preflight;
    const guessedCasualLabor = /杂工|务工补贴|临时用工/u.test(data.fileName || '');
    const suggested = categories.find(item => item.code === (preflight?.categoryCode || (guessedCasualLabor ? 'casual_labor' : '')));
    const legacyCategory = preflight ? null : categories.find(item => item.id === state.managementCategoryId) || categories.find(item => item.code === 'salary') || categories[0];
    const selectedCategoryId = data.paidReview?.categoryId ?? suggested?.id ?? legacyCategory?.id;
    const summaryName = name => /汇总|总表|报表/u.test(name);
    const sheets = data.sheets || [];
    const summaryIndex = sheets.findIndex(sheet => summaryName(sheet.sheetName));
    const initialSheet = data.paidReview?.sheetIndex ?? Math.max(0, summaryIndex);
    const tabs = sheets.map((sheet, index) => `<button type="button" data-cf-action="preview-paid-sheet" data-sheet-index="${index}" aria-pressed="false" aria-controls="cf-paid-panel-${index}"><span>${escapeHtml(sheet.sheetName)}</span>${summaryName(sheet.sheetName) ? '<small>汇总候选</small>' : ''}<small data-paid-selected hidden>已选</small></button>`).join('');
    const registeredSections = new Map(sections.map(section => [section.key,
      registeredHistoricalSection(data, sourceFingerprint(section), state.database.disbursementBatches)]));
    const panels = sheets.map((sheet, index) => {
      const parts = sections.filter(section => section.sheetIndex === index);
      const issue = sheet.error || (sheet.requiresMapping ? '尚未识别表头' : !parts.length ? '没有可导入的人员' : parts.some(part => part.fields.amount === undefined) ? '尚未识别金额列' : '');
      const duplicates = preflight?.sheets[index]?.duplicateWith || [];
      const duplicateNotice = duplicates.length ? `<p class="cf-error">请核对重复名单。${duplicates.map(match => `与「${escapeHtml(match.sheetName)}」有 ${match.matched} 行相同`).join('，')}。</p>` : '';
      const unmatched = (sheet.excludedRows || []).filter(row => row.reason === '缺少姓名，待核对' && row.values?.filter(value => text(value)).length >= 2);
      const unmatchedReview = unmatched.length ? `<details class="cf-paid-unmatched"><summary>另有 ${unmatched.length} 行未对应到人员，请核对</summary><ul>${unmatched.map(row => `<li>第 ${row.sourceRowNumber} 行：${escapeHtml(row.values.map(text).filter(Boolean).join(' | '))}</li>`).join('')}</ul></details>` : '';
      return `<section class="cf-paid-sheet" data-paid-sheet-panel="${index}" id="cf-paid-panel-${index}" aria-label="${escapeHtml(sheet.sheetName)}导入设置" hidden>
        <div class="cf-paid-sheet-head"><strong>${escapeHtml(sheet.sheetName)}</strong><span>${parts.length} 段 · ${parts.reduce((sum, part) => sum + part.rows.length, 0)} 条明细</span>
          ${sheet.rawGrid?.length ? `<button type="button" data-cf-action="map-disbursement-sheet" data-sheet-index="${index}">手动对应字段</button>` : ''}
          ${parts.some(section => !registeredSections.get(section.key)) ? '<label class="cf-paid-select-whole"><input type="checkbox" data-paid-select-sheet><span data-paid-select-label>使用这张表</span></label>' : ''}
        </div>
        <div data-paid-raw-preview></div>
        ${issue ? `<p class="cf-error">${escapeHtml(issue)}</p>` : ''}${duplicateNotice}${unmatchedReview}
        ${parts.map(section => {
          const total = section.rows.reduce((sum, row) => validHistoricalAmount(row.amount) ? sum + model.amountToCents(row.amount) : sum, 0);
          const missing = section.rows.filter(row => !validHistoricalAmount(row.amount)).length;
          let mismatch = false;
          if (text(section.controlTotal)) {
            try { mismatch = model.amountToCents(section.controlTotal) !== total; } catch { mismatch = true; }
          }
          const key = escapeHtml(section.key);
          const draft = data.paidReview?.parts.get(section.key);
          const registered = registeredSections.get(section.key);
          if (registered) return `<div class="cf-paid-section" data-paid-registered><strong>表头第 ${section.headerRowNumber} 行 · ${section.rows.length} 条 · ${registered.recycleInfo ? '已移入回收站' : '已登记'} · ${escapeHtml(registered.batchDate)}</strong>${registered.recycleInfo ? '' : ` <button type="button" class="btn btn-outline" data-cf-action="open-historical-import-batch" data-id="${escapeHtml(registered.id)}">查看已登记批次</button>`}</div>`;
          return `<div class="cf-paid-section">
            <label class="cf-paid-section-select"><input type="checkbox" data-paid-section="${key}" data-row-count="${section.rows.length}" data-total-cents="${total}" data-invalid-amount="${Boolean(missing || mismatch)}"${draft?.checked ? ' checked' : ''}><span><strong>${escapeHtml(section.title || `第 ${section.sectionIndex + 1} 段名单`)}</strong><span>${section.rows.length} 笔 · ${money(total)}</span><small>表头第 ${section.headerRowNumber} 行${text(section.controlTotal) ? ` · 原表合计 ${escapeHtml(section.controlTotal)}` : ''}</small></span></label>
            <div class="cf-paid-section-fields">
              <label>发放期间<input data-paid-period="${key}" aria-describedby="cf-paid-period-${key}" value="${escapeHtml(draft?.period ?? sheet.sheetName)}"><small id="cf-paid-period-${key}" class="cf-error" data-paid-period-error="${key}"></small></label>
              <label>实际发放日期<input type="date" data-paid-date="${key}" aria-describedby="cf-paid-date-${key}" value="${escapeHtml(draft?.paidDate ?? (preflight ? '' : section.date || ''))}"${preflight ? ` max="${today()}"` : ''}><small id="cf-paid-date-${key}" class="cf-error" data-paid-date-error="${key}"></small></label>
              <label data-paid-contract-field hidden>承包项目（选填）<input data-paid-project="${key}" value="${escapeHtml(draft?.project ?? '')}"></label>
              <label data-paid-contract-field hidden>${(globalThis.CommunityWorkModeUi?.text("村民小组（选填）")??"村民小组（选填）")}<input data-paid-group="${key}" value="${escapeHtml(draft?.groupName ?? '')}"></label>
            </div>
            ${section.date ? `<small>表头日期线索：${escapeHtml(section.datePrecision === 'day' ? section.date : section.date.slice(0, 7))}，请核对实际付款凭据。</small>` : ''}
            ${missing || mismatch ? `<p class="cf-error">${missing ? `${missing} 行金额无效。` : ''}${mismatch ? '明细与原表合计不一致。' : ''}请核对后再导入。</p>` : ''}
          </div>`;
        }).join('')}
      </section>`;
    }).join('');
    openModal('核对 Excel 历史发放', `<div class="cf-hint">${escapeHtml(preflight?.label || data.fileName || '')} · 共 ${sheets.length} 张工作表</div>
      <div class="cf-field cf-paid-category"><label for="cf-paid-category">资金类别</label><select id="cf-paid-category"><option value="">请选择资金类别</option>${categories.map(item => `<option value="${escapeHtml(item.id)}"${selected(item.id, selectedCategoryId)}>${escapeHtml(item.name)}</option>`).join('')}</select></div>
      <div class="cf-paid-tabs" role="group" aria-label="切换工作表">${tabs}</div>
      <p class="cf-paid-selection" data-paid-rule></p>
      <div class="cf-paid-sheets">${panels}</div>`, {
      variant: 'paid-import',
      footer: `<div class="cf-paid-footer-summary"><div role="status"><strong data-paid-selection></strong> <span data-paid-total></span></div>
        <label class="cf-paid-confirm"><input type="checkbox" id="cf-paid-actual-confirm"> 我已核对名单和金额，确认已实际发放</label>
        <small data-paid-blocker role="status"></small></div>
        <div class="cf-actions">${preflight ? '<button class="btn btn-outline" data-cf-action="historical-import-queue">返回文件列表</button>' : '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-outline" data-cf-action="continue-import-as-draft">作为待办发放表编辑</button>'}
        <button class="btn btn-primary" data-cf-action="confirm-paid-excel-import">确认登记</button></div>`,
    });
    const overlay = document.getElementById('cf-modal-overlay');
    showPaidImportSheet(initialSheet, overlay);
    updatePaidImportSelection(overlay);
    overlay.addEventListener('change', event => {
      const input = event.target;
      const panel = input.closest('[data-paid-sheet-panel]');
      if (input.matches('[data-paid-select-sheet]')) {
        panel.querySelectorAll('[data-paid-section]').forEach(part => { part.checked = input.checked; });
      }
      if (input.matches('#cf-paid-category, [data-paid-select-sheet], [data-paid-section], [data-paid-date], [data-paid-period], [data-paid-project], [data-paid-group]')) {
        overlay.querySelector('#cf-paid-actual-confirm').checked = false;
      }
      if (input.matches('#cf-paid-category, [data-paid-select-sheet], [data-paid-section]')) {
        updatePaidImportSelection(overlay, panel?.dataset.paidSheetPanel ?? overlay.querySelector('[data-paid-sheet-panel]:not([hidden])')?.dataset.paidSheetPanel);
      } else updatePaidImportConfirmation(overlay);
    });
    overlay.addEventListener('input', event => {
      if (!event.target.matches('[data-paid-date], [data-paid-period], [data-paid-project], [data-paid-group]')) return;
      overlay.querySelector('#cf-paid-actual-confirm').checked = false;
      updatePaidImportConfirmation(overlay);
    });
  }

  function paidSectionFields(key, overlay) {
    const value = field => text(overlay.querySelector(`[data-paid-${field}="${key}"]`)?.value);
    return { period: value('period'), paidDate: value('date'), project: value('project'), groupName: value('group') };
  }


  function selectedPaidSections() {
    const overlay = document.getElementById('cf-modal-overlay');
    const byKey = new Map(importSections().map((section) => [section.key, section]));
    const checkedSections = [...overlay.querySelectorAll('[data-paid-section]:checked')].map(input => byKey.get(input.dataset.paidSection)).filter(Boolean);
    if (!checkedSections.length) throw new Error('请先选用要导入的工作表');
    return checkedSections.map(section => ({ ...section, ...paidSectionFields(section.key, overlay) }));
  }
  function validHistoricalAmount(value) {
    return /^(?:\d+|\d{1,3}(?:[,，]\d{3})+)(?:\.\d{1,2})?$/u.test(text(value));
  }
  function sourceFingerprint(section) {
    return JSON.stringify([text(section.sheetName), section.headerRowNumber,
      section.rows.map((row) => [row.sourceRowNumber, text(row.name), text(row.amount), text(row.bankCard)])]);
  }
  function registeredHistoricalSection(source, fingerprint, batches) {
    const originalId = source.preflight?.originalId;
    if (!originalId) return undefined;
    return batches.find(batch => batch.importSource?.kind === 'historical-excel'
      && batch.importSource.fingerprint === fingerprint
      && batch.importSource.originalId === originalId);
  }
  function paidContentFingerprint(period, rows) {
    const normalizedPeriod = text(period).replace(/\s|[（(]底表[）)]/gu, '');
    return JSON.stringify([normalizedPeriod, rows.map((row) => [text(row.name), text(row.bankCard), model.amountToCents(row.amount)]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
  }
  async function confirmPaidExcelImport() {
    if (!document.getElementById('cf-paid-actual-confirm')?.checked) throw new Error('请先确认所选名单已经实际发放');
    const source = state.pendingDisbursementImport;
    const preflight = source?.preflight;
    if (preflight && historicalQueue?.identity !== state.identityFingerprint) throw new Error('请重新选择原表');
    const categoryId = text(document.getElementById('cf-paid-category')?.value);
    const selectedSections = selectedPaidSections();
    const latest = ensureCollections(await readFundsDatabase());
    const category = latest.disbursementCategories.find((item) => item.id === categoryId && item.active !== false && !item.deletedAt);
    if (!category) throw new Error('请选择有效的资金类别');
    if (category.code === 'casual_labor' && new Set(selectedSections.map(section => section.sheetIndex)).size > 1) throw new Error('杂工每次只可导入一张工作表，请选择本次实际发放所用的表');
    const annualYear = value => text(value).match(/^((?:19|20)\d{2})(?=\s*(?:年|$))/u)?.[1];
    const differentContractYears = (left, right) => {
      const first = annualYear(left), second = annualYear(right);
      return category.code === 'contract_fee' && first && second && first !== second;
    };
    const importYear = date => preflight ? text(date).slice(0, 4) : '';
    const sameSource = batch => preflight?.originalId && batch.importSource.originalId
      ? batch.importSource.originalId === preflight.originalId : batch.importSource.fileName === source?.fileName;
    function previouslyImported(batches, proposed) {
      return batches.some(batch => {
        if (batch.importSource?.kind !== 'historical-excel') return false;
        if (preflight?.originalId && batch.importSource.originalId === preflight.originalId && batch.importSource.fingerprint === proposed.importSource.fingerprint) return true;
        if (importYear(batch.batchDate) !== importYear(proposed.batchDate)) return false;
        return (sameSource(batch) && batch.importSource.fingerprint === proposed.importSource.fingerprint)
          || (batch.categoryId === category.id && batch.importSource.contentFingerprint === proposed.importSource.contentFingerprint);
      });
    }
    const newBatches = [];
    for (const section of selectedSections) {
      if (!section.period) throw new Error(`${section.sheetName}第 ${section.headerRowNumber} 行：请填写发放期间`);
      if (!paidDateValid(section.paidDate, preflight ? today() : '')) throw new Error(`${section.sheetName}：请核对实际发放日期`);
      const repeatedSheet = preflight?.sheets[section.sheetIndex]?.duplicateWith.find(match => match.identical && selectedSections.some(other => other.sheetName === match.sheetName && other.paidDate === section.paidDate && !differentContractYears(section.period, other.period)));
      if (repeatedSheet) throw new Error(`「${section.sheetName}」和「${repeatedSheet.sheetName}」名单相同且实际付款日期相同，请只勾选其中一张表`);
      const invalid = section.rows.find(row => !validHistoricalAmount(row.amount));
      if (invalid) throw new Error(`${section.sheetName}第 ${invalid.sourceRowNumber} 行金额缺失或无效，请先核对`);
      const sum = section.rows.reduce((total, row) => total + model.amountToCents(row.amount), 0);
      if (text(section.controlTotal) && sum !== model.amountToCents(section.controlTotal)) throw new Error(`${section.sheetName}第 ${section.headerRowNumber} 行：明细与原表合计不一致，请先核对`);
      const fingerprint = sourceFingerprint(section);
      const contentFingerprint = paidContentFingerprint(section.period, section.rows);
      const proposed = { batchDate: section.paidDate, importSource: { fingerprint, contentFingerprint } };
      if (previouslyImported(latest.disbursementBatches, proposed)) throw new Error(`「${section.sheetName}」表头第 ${section.headerRowNumber} 行起的名单已有相同登记，请查看发放历史`);
      if (previouslyImported(newBatches, proposed)) throw new Error(`「${section.sheetName}」表头第 ${section.headerRowNumber} 行起的名单与本次另一份所选名单相同，请核对选项`);
      const historicalDate = `${section.paidDate}T12:00:00+08:00`;
      const batch = model.createDisbursementBatch({ categoryId: category.id, categoryName: category.name, period: section.period,
        batchDate: section.paidDate, directPaid: true, directPaymentReason: '经人工核对后导入历史已发放 Excel',
        notes: `历史 Excel：${source.fileName} / ${section.sheetName} / 表头第 ${section.headerRowNumber} 行`,
        items: section.rows.map((row) => ({ name: row.name, idCard: row.idCard, groupName: row.groupName || (category.code === 'contract_fee' ? section.groupName : ''), bankCard: row.bankCard,
          amount: row.amount, phone: row.phone })) }, { personnel: [] });
      batch.title = (category.code === 'contract_fee' ? section.project : '') || section.title || category.name;
      batch.completedAt = historicalDate;
      batch.importSource = { kind: 'historical-excel', fileName: source.fileName, sheetName: section.sheetName,
        headerRowNumber: section.headerRowNumber, columns: section.columns, fingerprint, contentFingerprint,
        importedAt: new Date().toISOString(), originalTotal: section.controlTotal || '' };
      batch.items.forEach((item, index) => {
        const row = section.rows[index];
        item.paidAt = historicalDate;
        item.workDate = row.workDate;
        item.workItem = row.workItem;
        item.remark = row.remark;
        item.role = row.role;
        item.responsibilityArea = row.responsibilityArea;
        item.quantity = text(row.quantity) || undefined;
        item.unitPrice = text(row.unitPrice) || undefined;
        item.sourceRowNumber = row.sourceRowNumber;
        item.sourceSheetName = section.sheetName;
        item.originalData = row.rawData;
      });
      newBatches.push(batch);
    }
    const saved = await registerPaymentAttempts(newBatches.map((batch) => ({ collection: 'disbursementBatches', batch, isNew: true, results: batch.items.map((item) => ({ itemId: item.id, status: 'paid' })) })), async (database) => {
      const categoryNow = database.disbursementCategories.find((item) => item.id === category.id && item.active !== false && !item.deletedAt);
      if (!categoryNow) throw new Error('资金类别已变化，请重新核对后导入');
      if (newBatches.some(batch => previouslyImported(database.disbursementBatches, batch))) throw new Error('这段历史名单已被其他操作导入，请重新核对，未重复登记');
      if (preflight) {
        for (const section of selectedSections) {
          const aliases = preflight.sheets[section.sheetIndex].duplicateWith.filter(match => match.identical).map(match => match.sheetName);
          if (database.disbursementBatches.some(batch => batch.importSource?.originalId === preflight.originalId && batch.batchDate === section.paidDate && aliases.includes(batch.importSource.sheetName) && !differentContractYears(section.period, batch.period))) {
            throw new Error(`「${section.sheetName}」同一付款日已有相同名单，请查看已发放记录`);
          }
        }
        const { originalId } = await historicalRequest('archive', { id: preflight.id });
        for (const batch of newBatches) batch.importSource.originalId = originalId;
      }
      database.disbursementBatches.push(...newBatches);
    });
    if (!saved) return;
    state.pendingDisbursementImport = null; state.pendingDisbursementMapping = null;
    closeModal(); state.view = 'all'; state.fundsYear = selectedSections[0].paidDate.slice(0, 4); state.historyCategory = category.id;
    if (preflight) Object.assign(state, { historyYear: '', historyProject: '', historyGroup: '', historyStatus: '', historyBatchSource: '', historyReturnPlan: '', historyDetailOpen: true, historyEntryId:'', historyPeopleQuery: '', historyPeopleScope: 'batch', historyPeoplePage: 1, disbursementPage: 1 });
    state.historyBatchId = newBatches[0]?.id || ''; state.disbursementQuery = ''; renderShell();
    if (preflight && historicalQueue?.identity === state.identityFingerprint) {
      historicalQueue.saved.add(preflight.id);
      historicalQueueModal();
    }
    const pendingResidents = state.lastPaymentResidentLinks?.stats.pending || 0;
    notify(`已导入 ${newBatches.length} 段、${newBatches.reduce((sum, batch) => sum + batch.items.length, 0)} 条发放明细${preflight ? '，原表已归档' : ''}${pendingResidents ? `。有 ${pendingResidents} 条待选择居民，请返回资金发放中心核对` : ''}`, pendingResidents ? 'warning' : undefined);
  }
  function continueImportAsDraft() {
    const sections = selectedPaidSections();
    if (sections.length !== 1) throw new Error('作为待办发放表编辑时，请只勾选一段名单');
    state.pendingDisbursementImport = { ...state.pendingDisbursementImport, rows: sections[0].rows, period: sections[0].period, sheetName: sections[0].sheetName };
    templateChooserModal();
  }
  function mapDisbursementSheet(sheetIndex) {
    const data = state.pendingDisbursementImport;
    const sheet = data?.sheets?.[sheetIndex];
    if (!sheet) throw new Error('该工作表不存在，请重新选择文件');
    rememberPaidReview();
    state.pendingDisbursementMapping = { ...sheet, sheetIndex };
    disbursementMappingModal();
  }

  function disbursementMappingModal() {
    const data = state.pendingDisbursementMapping;
    const width = Math.max(0, ...(data?.rawGrid || []).slice(0, 30).map((row) => row.length));
    const saved = state.pendingDisbursementImport.paidReview.mappings.get(data.sheetIndex);
    const mappingFields = [['name','姓名 *'], ['amount','本期合计金额 *'], ['bankCard','银行卡'],
      ['groupName','组别'], ['quantity','人口 / 亩数 / 数量'], ['idCard','身份证号']];
    const fields = mappingFields.map(([key, label]) => {
      const options = Array.from({ length: width }, (_, index) => `<option value="${index}"${selected(index, saved?.fields[key])}>${escapeHtml(data.columns?.[index] || `第 ${index + 1} 列`)}</option>`).join('');
      const empty = key === 'name' || key === 'amount' ? '' : '<option value="">不对应</option>';
      return `<label class="cf-field">${label}<select name="map-${key}">${empty}${options}</select></label>`;
    }).join('');
    const preview = width ? `<details open><summary>原表前 8 行</summary>${paidSourcePreview(data.rawGrid.slice(0, 8), '原表字段预览')}</details>` : '';
    openModal('确认 Excel 字段对应关系', `<div class="cf-hint">${escapeHtml(data.sheetName)} · 请指定姓名和本期合计金额所在列。</div>
      ${preview}<div class="cf-form-grid"><label class="cf-field">表头所在行（无表头填 0）
        <input name="map-header" type="number" min="0" value="${Number(saved?.headerRowNumber ?? (data.headerRowNumber || 1))}">
      </label>${fields}</div>`, {
      footer: '<button class="btn btn-outline" data-cf-action="return-paid-import-review">返回核对</button><button class="btn btn-primary" data-cf-action="confirm-disbursement-mapping">确认字段对应</button>',
    });
  }
  async function confirmDisbursementMapping() {
    const data = state.pendingDisbursementMapping;
    if (!root.DisbursementExcelParser) await new Promise((resolve,reject) => { const script=document.createElement('script'); script.src='../shared/disbursement-excel-parser.js'; script.onload=resolve; script.onerror=() => reject(new Error('导入工具加载失败，请重试')); document.head.appendChild(script); });
    const fields = {};
    for (const key of ['name','amount','bankCard','groupName','quantity','idCard']) { const v=document.querySelector(`[name="map-${key}"]`).value; if(v !== '') fields[key]=Number(v); }
    if (new Set(Object.values(fields)).size !== Object.keys(fields).length) throw new Error('同一列不能同时对应多个字段');
    const workbook = state.pendingDisbursementImport;
    const headerRowNumber = Number(document.querySelector('[name="map-header"]').value);
    const sheet = mappedDisbursementSheet(data, { fields, headerRowNumber });
    workbook.sheets[data.sheetIndex] = sheet;
    workbook.paidReview.mappings.set(data.sheetIndex, { fields, headerRowNumber });
    for (const key of workbook.paidReview.parts.keys()) {
      if (key.startsWith(`${data.sheetIndex}:`)) workbook.paidReview.parts.delete(key);
    }
    workbook.sections = workbook.sheets.flatMap((entry) => entry.sections || []);
    workbook.rows = workbook.sections.flatMap((section) => section.rows);
    workbook.total = workbook.rows.length;
    workbook.requiresMapping = !workbook.total;
    if (workbook.preflight && sheet.rows.length && headerRowNumber > 0 && historicalQueue?.identity === state.identityFingerprint) {
      historicalQueue.mappings.set(headerSignature(data.rawGrid[headerRowNumber - 1]), fields);
      reuseHistoricalMappings(workbook);
    }
    state.pendingDisbursementMapping = null;
    paidImportReviewModal();
  }

  function printColumnRow(column) {
    return `<div class="cf-print-column-row" data-print-column-row data-key="${escapeHtml(column.key)}" data-numeric="${column.numeric === true}"><input data-print-label aria-label="打印列名称" value="${escapeHtml(column.label)}"><span class="text-secondary">${escapeHtml(column.key === '_sequence' ? '自动序号' : column.key.startsWith('custom:') ? '自定义' : '已有数据')}</span><button type="button" data-cf-action="print-column-up" aria-label="上移">↑</button><button type="button" data-cf-action="print-column-down" aria-label="下移">↓</button><button type="button" data-cf-action="print-column-remove">删除</button></div>`;
  }
  function editorColumnRow(column) {
    const required = ['name', 'finalAmount'].includes(column.key);
    return `<div class="cf-print-column-row" data-editor-column-row data-key="${escapeHtml(column.key)}"><input data-editor-label aria-label="录入字段名称" value="${escapeHtml(column.label)}"><select data-editor-type aria-label="${escapeHtml(column.label)}字段类型"${required ? ' disabled' : ''}><option value="text"${column.numeric ? '' : ' selected'}>文字</option><option value="number"${column.numeric ? ' selected' : ''}>数字</option></select><button type="button" data-cf-action="editor-column-up" aria-label="上移">↑</button><button type="button" data-cf-action="editor-column-down" aria-label="下移">↓</button><button type="button" data-cf-action="editor-column-remove"${required ? ' disabled title="办理必填字段"' : ''}>删除</button></div>`;
  }
  function metadataFieldRow(field) {
    return `<div class="cf-print-column-row" data-metadata-field-row data-key="${escapeHtml(field.key)}"><input data-metadata-label aria-label="顶部填写项名称" value="${escapeHtml(field.label)}"><span class="text-secondary">${field.key.startsWith('custom:') ? '自定义' : '已有字段'}</span><button type="button" data-cf-action="metadata-field-up" aria-label="上移">↑</button><button type="button" data-cf-action="metadata-field-down" aria-label="下移">↓</button><button type="button" data-cf-action="metadata-field-remove">删除</button></div>`;
  }
  function metadataFieldsFromForm(form) {
    const fields = [...form.querySelectorAll('[data-metadata-field-row]')].map((row) => ({ key: row.dataset.key, label: text(row.querySelector('[data-metadata-label]')?.value) }));
    if (fields.some((field) => !field.label)) throw new Error('顶部填写项名称不能为空');
    if (new Set(fields.map((field) => field.key)).size !== fields.length || new Set(fields.map((field) => field.label)).size !== fields.length) throw new Error('顶部填写项不能重复');
    return fields;
  }
  function editorColumnsFromForm(form, base) {
    const originals = new Map(root.DisbursementWorkbenchModel.columns(base || {}, base?.key || '', base?.visualLayout || {}).map((column) => [column.key, column]));
    const columns = [...form.querySelectorAll('[data-editor-column-row]')].map((row) => {
      const key = row.dataset.key, label = text(row.querySelector('[data-editor-label]')?.value);
      return { ...(originals.get(key) || {}), key, label, numeric: row.querySelector('[data-editor-type]')?.value === 'number' };
    });
    if (!columns.length || !['name', 'finalAmount'].every((key) => columns.some((column) => column.key === key))) throw new Error('请保留姓名和实发金额两个必填字段');
    if (columns.some((column) => !column.label)) throw new Error('录入字段名称不能为空');
    if (new Set(columns.map((column) => column.key)).size !== columns.length || new Set(columns.map((column) => column.label)).size !== columns.length) throw new Error('录入字段不能重复');
    return columns;
  }
  function addTemplateColumn(form, input, numeric = false) {
    const label = text(input?.value);
    if (!label) throw new Error('请先填写新字段名称');
    if ([...form.querySelectorAll('[data-editor-label]')].some((entry) => text(entry.value) === label)) throw new Error('已有同名录入字段');
    const column = { key: `custom:${root.crypto.randomUUID()}`, label, numeric };
    form.querySelector('[data-editor-column-list]').insertAdjacentHTML('beforeend', editorColumnRow(column));
    form.querySelector('[data-print-column-list]').insertAdjacentHTML('beforeend', printColumnRow(column));
    input.value = '';
  }
  function printColumnsFromForm(form) {
    const columns = [...form.querySelectorAll('[data-print-column-row]')].map((row) => ({ key: row.dataset.key, label: text(row.querySelector('[data-print-label]')?.value), numeric: row.dataset.numeric === 'true' || row.dataset.key === 'finalAmount' || row.dataset.key === 'unitPrice' || row.dataset.key === 'quantity' }));
    if (!columns.length) throw new Error('打印表至少保留一列');
    if (columns.some((column) => !column.label)) throw new Error('打印列名称不能为空');
    if (new Set(columns.map((column) => column.key)).size !== columns.length) throw new Error('打印列不能重复');
    return columns;
  }

  function templateManagementModal() {
    const rows = (state.database.disbursementTemplates || []).map((template) => `<tr><td><strong>${escapeHtml(template.name)}</strong><br><span class="text-secondary">${template.builtIn ? '默认模板（可修改）' : '自定义模板'}</span></td><td>${escapeHtml(template.paper)} · ${template.orientation === 'landscape' ? '横向' : '纵向'} · 每页 ${escapeHtml(template.rowsPerPage)} 人</td><td>${escapeHtml((template.fields || []).join('、'))}</td><td>${template.active === false ? '<span class="cf-badge warn">已删除</span>' : '<span class="cf-badge ok">使用中</span>'}</td><td>${template.active === false ? `<button data-cf-action="restore-template" data-id="${escapeHtml(template.id)}">恢复</button>` : `<button data-cf-action="copy-template" data-id="${escapeHtml(template.id)}">复制</button><button data-cf-action="edit-template" data-id="${escapeHtml(template.id)}">修改</button><button data-cf-action="delete-template" data-id="${escapeHtml(template.id)}">删除</button>`}${template.builtIn ? `<button data-cf-action="reset-template" data-id="${escapeHtml(template.id)}">恢复原始</button>` : ''}</td></tr>`).join('');
    openModal('管理发放模板', `<div class="cf-hint">所有默认模板都可直接修改、复制或删除。删除只会从今后新建时隐藏该模板，不会影响已保存或历史发放的版式快照；可在此恢复。</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>模板</th><th>打印</th><th>业务字段</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">关闭</button><button class="btn btn-primary" data-cf-action="new-template">＋ 新建自定义模板</button>' });
  }

  async function setTemplateActive(id, active) {
    const current = findById('disbursementTemplates', id);
    if (!current) throw new Error('未找到发放模板');
    if (!active && !root.confirm(`确定删除“${current.name}”吗？已保存和历史批次不受影响，可在模板管理中恢复。`)) return;
    const next = model.normalizeDisbursementTemplate({ ...current, active }, { id: current.id });
    state.database.disbursementTemplates.splice(state.database.disbursementTemplates.indexOf(current), 1, next);
    await saveDatabase(active ? '发放模板已恢复' : '发放模板已删除');
    if (['templates', 'settings-category'].includes(state.view)) { closeModal(); renderShell(); } else templateManagementModal();
  }

  async function resetTemplate(id) {
    const current = findById('disbursementTemplates', id); const original = model.defaultDisbursementTemplates().find((template) => template.key === current?.key);
    if (!current || !original) throw new Error('该模板不支持恢复原始样式');
    if (!root.confirm(`确定恢复“${current.name}”的系统原始样式吗？这只影响今后新建的批次。`)) return;
    const next = model.normalizeDisbursementTemplate({ ...original, id: current.id, key: current.key, builtIn: true, createdAt: current.createdAt }, { id: current.id });
    state.database.disbursementTemplates.splice(state.database.disbursementTemplates.indexOf(current), 1, next); await saveDatabase('默认模板已恢复系统原始样式'); templateManagementModal();
  }

  async function templateEditorModal(template = null) {
    if (!root.DisbursementWorkbenchModel) await new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = '../shared/disbursement-workbench-model.js'; script.onload = resolve; script.onerror = () => reject(new Error('发放模板编辑器加载失败，请重试')); document.head.appendChild(script); });
    const current = template || { name: '', categoryCode: state.view === 'settings-category' ? settingsCategoryFor(state.settingsCategoryId)?.code || '' : '', paper: 'A5', orientation: 'portrait', rowsPerPage: 10, title: '', description: '', fields: ['事项', '数量', '单价', '金额', '备注'], showBankCard: true, showSigners: true };
    state.modal = { type: 'template-editor', templateId: current.id || '', templateDraft: current };
    const categories = state.database.disbursementCategories.filter((item) => item.active !== false);
    const printColumns = root.DisbursementWorkbenchModel.printColumns(current, current.key, current.visualLayout || {});
    const editorColumns = root.DisbursementWorkbenchModel.columns(current, current.key, current.visualLayout || {});
    const metadataFields = root.DisbursementWorkbenchModel.metadataFields(current.visualLayout || {});
    const tabs = [['basic', '基本信息'], ['fields', '录入字段'], ['print', '打印版式']];
    openModal(template ? `编辑模板 · ${template.name}` : '新建自定义发放模板', `<form id="cf-template-editor-form" class="cf-template-editor-form">
      <div class="cf-template-tabs" role="tablist" aria-label="模板设置分区">${tabs.map(([key, label], index) => `<button type="button" role="tab" id="cf-template-tab-${key}" aria-controls="cf-template-panel-${key}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-cf-action="template-editor-tab" data-tab="${key}">${label}</button>`).join('')}</div>
      <p class="cf-template-scope">仅影响今后新建的批次；已保存记录保留原字段和版式。</p>
      <section id="cf-template-panel-basic" class="cf-form-grid cf-template-panel" role="tabpanel" aria-labelledby="cf-template-tab-basic" data-template-panel="basic">
        ${field('模板名称 *', `<input name="name" value="${escapeHtml(current.name)}" placeholder="例如：临时补贴发放表">`)}
        ${field('资金类别', `<select name="categoryCode"><option value="">不限定类别</option>${categories.map((item) => `<option value="${escapeHtml(item.code)}"${selected(item.code, current.categoryCode)}>${escapeHtml(categoryDisplayName(item))}</option>`).join('')}</select>`)}
        ${field('使用说明', `<textarea name="description" placeholder="说明该模板适用的发放事项">${escapeHtml(current.description)}</textarea>`, true)}
      </section>
      <section id="cf-template-panel-fields" class="cf-form-grid cf-template-panel" role="tabpanel" aria-labelledby="cf-template-tab-fields" data-template-panel="fields" hidden>

        ${field('录入字段', `<div class="cf-print-column-list" data-editor-column-list>${editorColumns.map(editorColumnRow).join('')}</div><div class="cf-print-column-add"><input data-new-editor-column placeholder="新字段名称，例如：负责区域"><select data-new-editor-type aria-label="新字段类型"><option value="text">文字</option><option value="number">数字</option></select><button type="button" data-cf-action="editor-column-add">＋ 添加录入字段</button></div><p class="cf-hint" aria-label="录入说明">姓名和实发金额为必填字段。新增字段会同时加入打印表，原计算规则保持不变。</p>`, true)}
        <details class="cf-template-more"><summary>顶部填写项 · ${metadataFields.length} 项</summary><div class="cf-template-more-body">${`<div class="cf-print-column-list" data-metadata-field-list>${metadataFields.map(metadataFieldRow).join('')}</div><div class="cf-print-column-add"><input data-new-metadata-label placeholder="新填写项名称，例如：发放依据"><button type="button" data-cf-action="metadata-field-add">＋ 添加填写项</button></div><p class="cf-hint">可修改名称、顺序或删除；发放期间可留空。</p>`}</div></details>
      </section>
      <section id="cf-template-panel-print" class="cf-form-grid cf-template-panel" role="tabpanel" aria-labelledby="cf-template-tab-print" data-template-panel="print" hidden>
        ${field('表格打印标题 *', `<input name="title" value="${escapeHtml(current.title)}" placeholder="打印时显示的标题">`, true)}
        ${field('打印纸张', `<select name="paper"><option value="A5"${selected(current.paper, 'A5')}>A5</option><option value="A4"${selected(current.paper, 'A4')}>A4</option></select>`)}
        ${field('打印方向', `<select name="orientation"><option value="portrait"${selected(current.orientation, 'portrait')}>纵向</option><option value="landscape"${selected(current.orientation, 'landscape')}>横向</option></select>`)}
        ${field('每页人数', `<input name="rowsPerPage" type="number" min="1" max="50" value="${escapeHtml(current.rowsPerPage)}">`)}
        ${field('显示选项', `${metadataFields.some((item) => item.key === 'period') ? `<label class="cf-check"><input name="showPeriod" type="checkbox"${checked(current.visualLayout?.showPeriod !== false)}>显示期间</label>` : ''}<label class="cf-check"><input name="showSigners" type="checkbox"${checked(current.showSigners !== false)}>显示签字栏</label>`)}
        ${field('打印字段', `<div class="cf-print-column-list" data-print-column-list>${printColumns.map(printColumnRow).join('')}</div><div class="cf-print-column-add"><input data-new-print-column placeholder="新字段名称，例如：负责区域"><button type="button" data-cf-action="print-column-add">＋ 添加打印列</button></div><p class="cf-hint">打印列可改名、排序或隐藏；原业务数据继续保留。</p>`, true)}
      </section>
      <p id="cf-template-editor-error" class="cf-error" role="alert" style="display:none"></p></form>`, { variant: 'template-editor', footer: `<button class="btn btn-outline" data-cf-action="${state.view === 'settings-category' ? 'close-modal' : 'manage-templates'}">取消</button><button class="btn btn-primary" data-cf-action="save-template">保存模板</button>` });
    document.querySelector('.cf-template-tabs')?.addEventListener('keydown', (event) => {
      const buttons = [...document.querySelectorAll('.cf-template-tabs [role="tab"]')];
      const index = buttons.indexOf(event.target);
      if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      switchTemplateEditorTab(buttons[next].dataset.tab);
      buttons[next].focus();
    });
  }

  function switchTemplateEditorTab(key) {
    const form = document.getElementById('cf-template-editor-form');
    if (!form || !['basic', 'fields', 'print'].includes(key)) return;
    for (const panel of form.querySelectorAll('[data-template-panel]')) panel.hidden = panel.dataset.templatePanel !== key;
    for (const tab of form.querySelectorAll('[role="tab"]')) {
      const active = tab.dataset.tab === key;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    const body = form.closest('.cf-modal-body');
    if (body) body.scrollTop = 0;
  }

  async function saveTemplate() {
    const form = document.getElementById('cf-template-editor-form');
    const error = document.getElementById('cf-template-editor-error');
    if (error) error.style.display = 'none';
    try {
      const values = Object.fromEntries(new FormData(form).entries());
      const current = findById('disbursementTemplates', state.modal?.templateId);
      const base = current || state.modal?.templateDraft;
      const editorColumns = editorColumnsFromForm(form, base);
      const metadataFields = metadataFieldsFromForm(form);
      const columns = [...(base?.columns?.length ? base.columns : model.normalizeTemplateColumns(base || { fields: ['事项', '金额'] }))];
      for (const column of editorColumns.filter((entry) => entry.key.startsWith('custom:'))) {
        if (!columns.some((entry) => entry.label === column.label)) columns.push({ key: column.key.slice(7), label: column.label, source: 'manual', visible: true });
      }
      const printColumns = printColumnsFromForm(form).map((column) => ({ ...column, numeric: editorColumns.find((entry) => entry.key === column.key)?.numeric ?? column.numeric }));
      if (printColumns.some((column) => column.key !== '_sequence' && !editorColumns.some((entry) => entry.key === column.key))) throw new Error('打印列必须来自录入字段');
      const visualLayout = {
        ...(base?.visualLayout || {}), printColumns, metadataFields,
        labels: { ...(base?.visualLayout?.labels || {}), ...Object.fromEntries(printColumns.map((column) => [column.key, column.label])) },
        showPeriod: form.querySelector('[name="showPeriod"]')?.checked,
      };
      visualLayout.editorColumns = editorColumns;
      const normalized = {
        ...base, ...values, key: current?.key, fields: editorColumns.map((column) => column.label), columns, visualLayout,
        showBankCard: base?.showBankCard !== false, showSigners: form.querySelector('[name="showSigners"]')?.checked,
      };
      if (current) {
        const next = model.normalizeDisbursementTemplate(normalized, { id: current.id });
        state.database.disbursementTemplates.splice(state.database.disbursementTemplates.indexOf(current), 1, next);
      } else state.database.disbursementTemplates.push(model.createDisbursementTemplate(normalized));
      await saveDatabase('发放模板已保存');
      if (state.view === 'settings-category') { closeModal(); renderShell(); } else templateManagementModal();
    } catch (reason) {
      if (error) { error.textContent = reason.message || '保存模板失败'; error.style.display = 'block'; }
      else throw reason;
    }
  }

  function residentTemplateValue(person, field) { const key = text(field); if (['name', '姓名'].includes(key)) return model.personName(person); if (['group', 'groupName', "居民组", '村民组', '组别'].includes(key)) return model.personGroup(person); if (['idCard', 'id_card', '身份证', '身份证号'].includes(key)) return text(person?.id_card || person?.idCard); if (['bankCard', 'cardNumber', '银行卡', '银行卡号'].includes(key)) return model.defaultBankCard(person); if (['phone', 'mobile', '手机号', '联系电话'].includes(key)) return text(person?.phone || person?.mobile || person?.contact_phone); return text(person?.[key]); }

  function batchIssueCards(batch) {
    const issues = model.disbursementBatchIssues(batch, state.database.personnel); const groups = [
      ['duplicate', '重复人员'], ['missing-bank-card', '缺少银行卡'], ['updated-bank-card', '银行卡有变化'], ['adjusted-amount', '手工调整金额'], ['ambiguous-person', '重名待确认'],
    ].map(([type, label]) => ({ label, count: issues.filter((item) => item.type === type).length })).filter((item) => item.count);
    return `<div class="cf-validation-cards">${groups.length ? groups.map((item) => `<button type="button" class="cf-validation-card" data-cf-action="preview-template-sync" data-id="${escapeHtml(batch.id)}"><strong>${item.count}</strong><span>${escapeHtml(item.label)}</span></button>`).join('') : '<span class="cf-badge ok">核对通过：未发现重复人员、缺卡或重名待确认</span>'}</div>`;
  }

  function fillTemplateResidentRow(row, person) {
    if (!row || !person) return;
    const fill = (name, value) => { const input = row.querySelector(`[name="${name}"]`); if (input) input.value = value || ''; };
    fill('name', model.personName(person)); fill('bankCard', model.defaultBankCard(person));
    row.querySelectorAll('[data-template-resident-field]').forEach((input) => { input.value = residentTemplateValue(person, input.dataset.templateResidentField); });
    const status = row.querySelector('[data-cf-template-resident-status]');
    if (status) status.textContent = model.defaultBankCard(person) ? (globalThis.CommunityWorkModeUi?.text("已从居民档案带入姓名、银行卡和关联字段")??"已从居民档案带入姓名、银行卡和关联字段") : (globalThis.CommunityWorkModeUi?.text("已关联居民档案；该居民暂未登记银行卡，可手工填写")??"已关联居民档案；该居民暂未登记银行卡，可手工填写");
  }

  function templatePrintSettings(batch, template = {}) {
    const source = batch?.printSettings || {};
    const paper = text(source.paper || template.paper || (batch?.templateKey === 'contract_fee' ? 'A4' : 'A5')).toUpperCase();
    const clampMargin = (value) => { const parsed = Number(value); return Math.max(0, Math.min(40, Number.isFinite(parsed) ? parsed : 12)); };
    return {
      paper: ['A4', 'A5'].includes(paper) ? paper : 'A5', orientation: source.orientation === 'landscape' ? 'landscape' : (template.orientation === 'landscape' ? 'landscape' : 'portrait'),
      rowsPerPage: Math.max(1, Number(source.rowsPerPage || template.rowsPerPage || (paper === 'A4' ? 20 : 10))),
      margins: { top: clampMargin(source.margins?.top), bottom: clampMargin(source.margins?.bottom), left: clampMargin(source.margins?.left), right: clampMargin(source.margins?.right) },
    };
  }

  function templateItemHtml(templateKey, item = {}, template = null) {
    const people = state.database.personnel.map((person) => `<option value="${escapeHtml(model.personId(person))}"${selected(model.personId(person), item.personId)}>${escapeHtml(residentLabel(person))}</option>`).join('');
    const fixed = templateKey !== 'casual_labor'; const isCustom = !Object.values(model.DISBURSEMENT_TEMPLATE_KEYS).includes(templateKey);
    const selectedPerson = state.database.personnel.find((person) => model.personId(person) === item.personId);
    const fields = templateKey === 'position_salary'
      ? `<input name="role" value="${escapeHtml(item.role || '')}" placeholder="职务"><input name="quantity" type="number" min="0" step="1" value="${escapeHtml(item.quantity || '')}" placeholder="月份"><input name="unitPrice" type="number" min="0" step="0.01" value="${item.unitPriceCents === undefined ? '' : yuanValue(item.unitPriceCents)}" placeholder="月标准"><input name="deductions" type="number" min="0" step="0.01" value="${item.deductionsCents === undefined ? '' : yuanValue(item.deductionsCents)}" placeholder="扣除款">`
      : templateKey === 'public_service'
        ? `<input name="responsibilityArea" value="${escapeHtml(item.responsibilityArea || '')}" placeholder="负责区域"><input name="unitPrice" type="number" min="0" step="0.01" value="${item.unitPriceCents === undefined ? '' : yuanValue(item.unitPriceCents)}" placeholder="实发金额">`
        : isCustom
          ? (template?.columns?.filter((column) => column.visible !== false) || (template?.fields || []).map((label) => ({ label, source: 'manual' }))).map((column) => { const residentField = column.source === 'resident' ? (column.residentField || column.key) : ''; const value = item.customData?.[column.label] || (residentField && selectedPerson ? residentTemplateValue(selectedPerson, residentField) : ''); return `<input data-template-custom-field="${escapeHtml(column.label)}"${residentField ? ` data-template-resident-field="${escapeHtml(residentField)}"` : ''} value="${escapeHtml(value)}" placeholder="${escapeHtml(column.label)}">`; }).join('')
          : `<input name="workDate" value="${escapeHtml(item.workDate || '')}" placeholder="用工日期"><input name="workItem" value="${escapeHtml(item.workItem || '')}" placeholder="用工事项"><input name="quantity" type="number" min="0" step="0.1" value="${escapeHtml(item.quantity || '')}" placeholder="工日"><input name="unitPrice" type="number" min="0" step="0.01" value="${item.unitPriceCents === undefined ? '' : yuanValue(item.unitPriceCents)}" placeholder="单价">`;
    return `<div class="cf-template-item" data-import-id-card="${escapeHtml(item.idCard || '')}" data-import-group-name="${escapeHtml(item.groupName || '')}" data-import-phone="${escapeHtml(item.phone || '')}" data-import-bank-name="${escapeHtml(item.bankName || '')}"><select name="personId" data-cf-template-person><option value="">${fixed ? '选择居民档案或手工填写' : '临时人员（可手工填写）'}</option>${people}</select><input name="name" data-cf-template-name value="${escapeHtml(item.name || '')}" placeholder="${(globalThis.CommunityWorkModeUi?.text("输入姓名后自动关联居民")??"输入姓名后自动关联居民")}">${fields}<input name="bankCard" value="${escapeHtml(item.bankCard || '')}" placeholder="银行账号"><input name="finalAmount" type="number" min="0" step="0.01" value="${item.amountCents === undefined ? '' : yuanValue(item.amountCents)}" placeholder="实发金额（可改）"><input name="adjustmentReason" value="${escapeHtml(item.adjustmentReason || '')}" placeholder="手工调整原因"><input name="remark" value="${escapeHtml(item.remark || '')}" placeholder="备注"><span class="cf-template-resident-status" data-cf-template-resident-status></span></div>`;
  }

  async function templateBatchModal(templateKey, batch = null, templateId = '', editing = false) {
    const template = templateFor(templateId || templateKey, batch); const key = template?.key || templateKey || batch?.templateKey; const categoryCode = template?.categoryCode || (key === 'casual_labor' ? 'casual_labor' : key === 'public_service' ? 'public_service_salary' : key === 'contract_fee' ? 'contract_fee' : 'salary'); const category = (batch?.categoryId && findById('disbursementCategories', batch.categoryId)) || (state.view === 'management-category' && managementCategoryFor(state.managementCategoryId)) || state.database.disbursementCategories.find((item) => item.code === categoryCode) || {};
    const profiles = rosterForCategory(category).filter((item) => item.active !== false);
    const importedRows = !batch && state.pendingDisbursementImport?.rows;
    const initialItems = batch?.items || (importedRows ? importedRows.map((row) => ({ name: row.name, idCard: row.idCard, groupName: row.groupName, phone: row.phone, bankName: row.bankName, role: row.role, responsibilityArea: row.responsibilityArea, workDate: row.workDate, workItem: row.workItem, quantity: row.quantity || row.months, unitPrice: '', finalAmount: '', originalAmount: row.amount ?? '', bankCard: row.bankCard, remark: row.remark, customData: row.rawData || {} })) : (profiles.length ? profiles.map((profile) => ({ personId: profile.personId, name: profile.name, groupName: profile.groupName, role: profile.role, responsibilityArea: profile.responsibilityArea, bankCard: profile.bankCard, ...(categoryEntryMode(category) === 'recurring' ? { unitPriceCents: profile.standardCents, amountCents: profile.standardCents, quantity: key === 'position_salary' ? 1 : 0 } : {}) })) : [{}]));
    return openDisbursementWorkbench(template, batch, initialItems, category, Boolean(batch && !editing));
    /* Legacy form retained for old preview-row dialogs and source compatibility. */
    state.modal = { type: 'template-batch', templateKey: key, templateId: template?.id || '', batchId: batch?.id || '' };
    const editableBatch = Boolean(batch && editing && ['draft', 'prepared'].includes(batch.status));
    const title = batch?.title || template?.title || ({ position_salary: '工资结算单', public_service: '农村公共服务运行维护人员报酬发放表', casual_labor: '村级务工补贴发放表' })[key];
    openModal(batch ? (editableBatch ? `编辑 ${templateLabel(key)}` : `查看 ${templateLabel(key)}`) : `新建 ${templateLabel(key)}`, `<form id="cf-template-batch-form" class="cf-form-grid"><input type="hidden" name="categoryId" value="${escapeHtml(batch?.categoryId || category.id || '')}"><input type="hidden" name="categoryName" value="${escapeHtml(batch?.categoryName || category.name || '')}">
      ${field('表格标题 *', `<input name="title" value="${escapeHtml(title)}">`, true)}${field('发放期间 *', `<input name="period" value="${escapeHtml(batch?.period || `${new Date().getFullYear()} 年 ${new Date().getMonth() + 1} 月`)}">`)}${field('发放日期', `<input name="batchDate" type="date" value="${escapeHtml(batch?.batchDate || today())}">`)}${field('编制单位 / 村居', `<input name="villageName" value="${escapeHtml(batch?.villageName || state.database.settings?.villageName || '')}">`)}${field('每页人数', `<input name="rowsPerPage" type="number" min="1" max="50" value="${escapeHtml(batch?.printSettings?.rowsPerPage || template?.rowsPerPage || 10)}">`)}${field('审批人', `<input name="approver" value="${escapeHtml(batch?.signers?.approver || '')}">`)}${field('制表人', `<input name="maker" value="${escapeHtml(batch?.signers?.maker || '')}">`)}${field('经办人', `<input name="handler" value="${escapeHtml(batch?.signers?.handler || '')}">`)}${field('备注', `<input name="notes" value="${escapeHtml(batch?.notes || '')}">`, true)}${field('测试批次', `<label class="cf-check"><input name="isTest" type="checkbox"${checked(batch?.isTest)}>仅用于测试，后续可在回收站整批清理</label>`, true)}
      <div class="cf-field full">${batch ? batchIssueCards(batch) : '<div class="cf-hint">第 1 步选择模板与期间；第 2 步录入或导入人员；第 3 步核对资料并打印或登记发放。</div>'}<div class="cf-item-list-head"><label>发放明细</label>${!batch || editableBatch ? '<button type="button" class="btn btn-outline cf-add-template-item" data-cf-action="add-template-item">＋ 添加人员</button>' : ''}</div><div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("输入姓名后会自动关联唯一匹配的居民，并带入银行卡和已配置的号码字段；同名居民必须从带有组别和尾号的选项中手工选择。纸张、横竖方向和边距请在打印预览左侧调整。")??"输入姓名后会自动关联唯一匹配的居民，并带入银行卡和已配置的号码字段；同名居民必须从带有组别和尾号的选项中手工选择。纸张、横竖方向和边距请在打印预览左侧调整。")}</div><div id="cf-template-items">${initialItems.map((item) => templateItemHtml(key, item, template)).join('')}</div><p id="cf-template-error" class="cf-error" role="alert" style="display:none"></p></div></form>`, { footer: editableBatch ? `<button class="btn btn-outline" data-cf-action="view-template-batch" data-id="${batch.id}">取消修改</button><button class="btn btn-primary" data-cf-action="save-template-batch">保存并预览</button>` : batch ? `<button class="btn btn-outline" data-cf-action="close-modal">关闭</button>${['draft', 'prepared'].includes(batch.status) ? `<button class="btn btn-outline" data-cf-action="edit-template-batch" data-id="${batch.id}">编辑表格</button>` : ''}<button class="btn btn-outline" data-cf-action="export-template-batch" data-id="${batch.id}">导出 Excel</button><button class="btn btn-primary" data-cf-action="preview-template" data-id="${batch.id}">打印预览</button>` : '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-template-batch">保存并预览</button>' });
  }

  function addTemplateItem() { const target = document.getElementById('cf-template-items'); if (target) target.insertAdjacentHTML('beforeend', templateItemHtml(state.modal.templateKey, {}, templateFor(state.modal.templateId || state.modal.templateKey))); }

  async function saveTemplateBatch() {
    const form = document.getElementById('cf-template-batch-form'); const error = document.getElementById('cf-template-error'); if (error) error.style.display = 'none';
    try { const values = Object.fromEntries(new FormData(form).entries()); const template = templateFor(state.modal.templateId || state.modal.templateKey); const items = [...form.querySelectorAll('.cf-template-item')].map((row) => { const customData = Object.fromEntries([...row.querySelectorAll('[data-template-custom-field]')].map((input) => [input.dataset.templateCustomField, input.value])); return { personId: itemValue(row, 'personId'), name: itemValue(row, 'name'), idCard: row.dataset.importIdCard, groupName: row.dataset.importGroupName, phone: row.dataset.importPhone, bankName: row.dataset.importBankName, role: itemValue(row, 'role'), responsibilityArea: itemValue(row, 'responsibilityArea'), workDate: itemValue(row, 'workDate'), workItem: itemValue(row, 'workItem'), quantity: itemValue(row, 'quantity'), unitPrice: itemValue(row, 'unitPrice'), deductions: itemValue(row, 'deductions'), bankCard: itemValue(row, 'bankCard'), finalAmount: itemValue(row, 'finalAmount'), adjustmentReason: itemValue(row, 'adjustmentReason'), remark: itemValue(row, 'remark'), customData }; }).filter((item) => item.personId || item.name);
      const existing = findById('disbursementBatches', state.modal?.batchId); const settings = templatePrintSettings(existing, template); const created = model.createTemplateDisbursementBatch({ ...values, templateId: template?.id, templateSnapshot: template, templateKey: state.modal.templateKey, items, printSettings: { ...settings, rowsPerPage: values.rowsPerPage } }, { personnel: state.database.personnel, id: existing?.id }); const batch = existing ? { ...existing, ...created, id: existing.id, createdAt: existing.createdAt, status: 'draft', preparedAt: null, printedAt: null, reviewedAt: null, completedAt: null } : created;
      if (existing) state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(existing), 1, batch); else state.database.disbursementBatches.push(batch); state.pendingDisbursementImport = null; await saveDatabase(existing ? '发放表已修改，请重新核对打印预览' : '发放批次已保存，请核对打印预览'); templateBatchModal(batch.templateKey, batch, batch.templateId); }
    catch (reason) { if (error) { error.textContent = reason.message || '保存失败'; error.style.display = 'block'; } else throw reason; }
  }

  function subsidyRecordHtml(record = {}) {
    const people = state.database.personnel.map((person) => `<option value="${escapeHtml(model.personId(person))}"${selected(model.personId(person), record.personId)}>${escapeHtml(model.personName(person))} · ${escapeHtml(model.personGroup(person) || '未分组')}</option>`).join('');
    return `<tr class="cf-subsidy-record" data-id="${escapeHtml(record.id || '')}"><td><select name="personId"><option value="">手工匹配</option>${people}</select></td><td><input name="name" value="${escapeHtml(record.name || '')}"></td><td><input name="groupName" value="${escapeHtml(record.groupName || '')}"></td><td><select name="category"><option value="household"${selected(record.category, 'household')}>普通农户</option><option value="village_cadre"${selected(record.category, 'village_cadre')}>${(globalThis.CommunityWorkModeUi?.text("村干部")??"村干部")}</option></select></td><td><input name="eligibleArea" type="number" min="0" step="0.01" value="${escapeHtml(record.eligibleArea || '')}"></td><td><input name="standard" type="number" min="0" step="0.01" value="${record.standardCents === undefined ? '' : yuanValue(record.standardCents)}"></td><td><input name="idCard" value="${escapeHtml(record.idCard || '')}"></td><td><input name="phone" value="${escapeHtml(record.phone || '')}"></td><td><input name="bankName" value="${escapeHtml(record.bankName || '')}"></td><td><input name="bankCard" value="${escapeHtml(record.bankCard || '')}"></td></tr>`;
  }

  function subsidySheetData(ledger, sheet = 'payment') {
    model.assertActiveFarmlandSubsidyLedger(ledger);
    const records = model.activeFarmlandSubsidyRecords(ledger);
    const households = records.filter((record) => record.category !== 'village_cadre');
    const cadres = records.filter((record) => record.category === 'village_cadre');
    const amount = (record) => yuanValue(record.amountCents);
    const standard = (record) => yuanValue(record.standardCents);
    const detailRows = (rows) => rows.map((record, index) => [index + 1, record.name, record.groupName || '—', record.ownershipArea, record.excludedArea, record.eligibleArea, standard(record), amount(record), record.phone || '—', '']);
    const groupSummary = Object.entries(model.summarizeFarmlandSubsidyLedger(ledger).groupTotals).filter(([, summary]) => summary.householdCount > 0).map(([groupName, summary], index) => [index + 1, ledger.villageName || '—', groupName, summary.householdCount, summary.ownershipArea, summary.excludedArea, summary.eligibleArea, yuanValue(summary.amountCents), '']);
    if (sheet === 'attachment-1-1') return { label: '附件 1-1 · 分户登记清册', headers: ['序号', '户主姓名', "居民组", '确权面积（亩）', '排除面积（亩）', '应补面积（亩）', '标准（元/亩）', '补贴金额（元）', '联系电话', '签字'], rows: detailRows(households) };
    if (sheet === 'attachment-1-4') return { label: '附件 1-4 · 村干部登记清册', headers: ['序号', '户主姓名', "居民组", '补贴依据面积（亩）', '排除面积（亩）', '应补面积（亩）', '标准（元/亩）', '补贴金额（元）', '联系电话', '签字'], rows: detailRows(cadres) };
    if (sheet === 'attachment-2-1') return { label: '附件 2-1 · 分村汇总表', headers: ['序号', '村（居）', "居民组", '补贴户数', '确权面积（亩）', '排除面积（亩）', '应补面积（亩）', '补贴金额（元）', '备注'], rows: groupSummary };
    if (sheet === 'attachment-2-4') {
      const summary = model.summarizeFarmlandSubsidyLedger(ledger); const area = (key) => cadres.reduce((total, record) => total + Number(record[key] || 0), 0);
      return { label: '附件 2-4 · 村干部分村汇总表', headers: ['序号', '村（居）', '补贴户数', '补贴依据面积（亩）', '排除面积（亩）', '应补面积（亩）', '补贴金额（元）', '备注'], rows: [[1, ledger.villageName || '—', cadres.length, area('ownershipArea'), area('excludedArea'), area('eligibleArea'), yuanValue(summary.villageCadreRecords.reduce((total, record) => total + Number(record.amountCents || 0), 0)), '']] };
    }
    return { label: '地力补贴兑付清册（主表）', headers: ['序号', '户主姓名', '身份证号', '开户行', '一卡通号', '村（居）', "居民组", '应补面积（亩）', '标准（元/亩）', '补贴金额（元）', '备注'], rows: records.map((record, index) => [index + 1, record.name, record.idCard || '—', record.bankName || '—', record.bankCard || '—', ledger.villageName || '—', record.groupName || '—', record.eligibleArea, standard(record), amount(record), record.remark || '']) };
  }

  function subsidyQueryRows(rows, query) { const needle = text(query).toLowerCase(); return needle ? rows.filter((row) => row.some((cell) => text(cell).toLowerCase().includes(needle))) : rows; }

  function subsidyUnresolvedRecords(ledger) { return typeof model.subsidyRecordsNeedingResidentSync === 'function' ? model.subsidyRecordsNeedingResidentSync(ledger) : (ledger?.records || []).filter((record) => record.matchStatus !== 'matched' || text(record.residentSyncStatus) !== 'synced'); }

  function subsidySelectionFor(ledgerId) {
    const selectedIds = state.subsidySelections[ledgerId];
    return new Set(Array.isArray(selectedIds) ? selectedIds : []);
  }

  function saveSubsidySelection(ledgerId, selectedIds) { state.subsidySelections[ledgerId] = [...new Set(selectedIds)].filter(Boolean); }

  function subsidyImportStatusLabel(item) {
    if (item.status === 'create' || item.status === 'created') return '新建居民档案';
    if (item.status === 'merge' || item.status === 'merged') return '补充并关联居民';
    return '待人工处理';
  }

  async function subsidyWriteIdentity(expected = state.identityFingerprint) {
    const status = await api.getLocalAuthStatus(); const account = status?.account;
    if (!status?.authenticated || !account || !expected || expected !== JSON.stringify([account.id || account.phone, account.mainAccountId || account.id, account.workspaceId])) throw new Error('账号或工作区已切换，请重新打开补贴台账');
  }

  async function backupSubsidyResidentChanges() {
    const foundation = typeof api.createV3DbBackup === 'function';
    const create = foundation ? api.createV3DbBackup : api.createDbBackup;
    if (!create) throw new Error('无法创建居民资料变更前备份，未写入数据');
    const result = await create();
    if (foundation ? result?.success !== true : result?.ok !== true) throw new Error(typeof result?.error === 'string' ? result.error : result?.error?.message || '备份失败，未修改居民资料');
    if (result.warning) notify(`备份已完成：${result.warning}`, 'warning');
  }

  async function autoAssociateSubsidyLedger(ledger) {
    model.assertActiveFarmlandSubsidyLedger(ledger);
    if (subsidyAutoTasks.has(ledger.id)) return subsidyAutoTasks.get(ledger.id);
    const plan = model.subsidyAutoAssociationPlan(ledger, state.database.personnel);
    if (!plan.some((item) => item.status === 'merge')) return ledger;
    const expected = JSON.stringify(ledger), identity = state.identityFingerprint;
    const pending = (async () => {
      const latest = ensureCollections(await readFundsDatabase()), current = latest.farmlandSubsidyLedgers.find((item) => item.id === ledger.id);
      if (!current || JSON.stringify(current) !== expected) throw new Error('补贴台账已变化，请重新打开核对窗口');
      await subsidyWriteIdentity(identity);
      const result = model.autoAssociateFarmlandSubsidyResidents(current, latest.personnel);
      if (result.summary.merged) {
        await backupSubsidyResidentChanges();
        latest.personnel = result.personnel; latest.farmlandSubsidyLedgers.splice(latest.farmlandSubsidyLedgers.indexOf(current), 1, result.ledger);
        const saved = await api.writeDb(latest); if (!saved?.ok) throw new Error(saved?.error || '自动关联未保存，请重试');
      }
      state.database = latest;
      try { if (typeof dbState !== 'undefined') dbState = latest; } catch (_error) { /* isolated renderer */ }
      if (result.summary.merged) { renderShell(); notify(`已自动核对并关联 ${result.summary.merged} 人，只补充空白资料`); }
      return findById('farmlandSubsidyLedgers', ledger.id);
    })();
    subsidyAutoTasks.set(ledger.id, pending);
    try { return await pending; } finally { subsidyAutoTasks.delete(ledger.id); }
  }

  async function subsidyIssueListModal(ledger, page = 1, query = '', pageSize = 10, filter) {
    if (!ledger) throw new Error('未找到年度地力补贴台账');
    const request = ++subsidyIssueRequest;
    ledger = await autoAssociateSubsidyLedger(ledger);
    if (request !== subsidyIssueRequest || state.view !== 'subsidies') return;
    const all = subsidyUnresolvedRecords(ledger), plans = model.subsidyResidentImportPlan(ledger, all.map((record) => record.id), state.database.personnel, { strict: true }), byId = new Map(plans.map((item) => [item.recordId, item]));
    for (const record of all) {
      if (record.residentDataReview?.status === 'pending' && record.residentSyncStatus === 'synced') byId.set(record.id, { status: 'manual', personId: record.personId, reason: `已关联 · ${record.residentDataReview.conflicts.map((item) => item.field).join('、')}差异待核对` });
    }
    const newRecords = all.filter((record) => byId.get(record.id)?.status === 'create'), manualRecords = all.filter((record) => byId.get(record.id)?.status !== 'create');
    const currentFilter = filter || (state.modal?.ledgerId === ledger.id ? state.modal?.issueFilter : '') || (newRecords.length ? 'new' : 'manual');
    const visible = currentFilter === 'new' ? newRecords : manualRecords;
    const needle = text(query).toLowerCase(); const matched = needle ? visible.filter((record) => [record.name, record.groupName, record.idCard, record.bankCard].some((value) => text(value).toLowerCase().includes(needle))) : visible;
    const currentPageSize = pageSizeValue(pageSize); const totalPages = Math.max(1, Math.ceil(matched.length / currentPageSize)); const currentPage = Math.min(Math.max(Number(page) || 1, 1), totalPages); const rows = matched.slice((currentPage - 1) * currentPageSize, currentPage * currentPageSize);
    state.modal = { type: 'subsidy-issues', ledgerId: ledger.id, page: currentPage, query: text(query), pageSize: currentPageSize, issueFilter: currentFilter };
    const eligibleIds = new Set(newRecords.map((record) => record.id));
    saveSubsidySelection(ledger.id, [...subsidySelectionFor(ledger.id)].filter((id) => eligibleIds.has(id)));
    const selection = subsidySelectionFor(ledger.id); const pageSelected = rows.length && rows.every((record) => selection.has(record.id));
    const tableRows = rows.map((record, index) => { const plan = byId.get(record.id); const canCreate = plan?.status === 'create'; const candidates = model.farmlandSubsidyPersonCandidates(record, state.database.personnel); const linked = record.residentDataReview?.status === 'pending' && record.residentSyncStatus === 'synced'; const candidateText = linked ? '已自动关联居民档案' : candidates.length ? `${candidates.length} 名候选 · ${model.personName(candidates[0].person)}` : '居民库未找到对应人员'; return `<tr><td>${canCreate ? `<input type="checkbox" aria-label="选择 ${escapeHtml(record.name)}" data-cf-action="toggle-subsidy-issue-selection" data-id="${escapeHtml(record.id)}"${checked(selection.has(record.id))}>` : '—'}</td><td>${(currentPage - 1) * currentPageSize + index + 1}</td><td><strong>${escapeHtml(record.name)}</strong><br><span class="text-secondary">${escapeHtml(record.groupName || '未分组')}</span></td><td>${escapeHtml(record.idCard || '未填写')}</td><td>${escapeHtml(record.eligibleArea)} 亩<br>${money(record.amountCents)}</td><td>${escapeHtml(candidateText)}</td><td>${canCreate ? '<span class="cf-badge warn">待新增居民</span>' : escapeHtml(plan?.reason || '需核实资料')}</td><td>${canCreate ? '<span class="text-secondary">勾选后批量新增</span>' : `<button class="btn btn-outline" data-cf-action="resolve-subsidy-record" data-id="${escapeHtml(record.id)}">处理差异</button>`}</td></tr>`; }).join('');
    const selectionActions = currentFilter === 'new' ? `<div class="cf-row-actions cf-subsidy-batch-actions"><label><input type="checkbox" data-cf-action="select-subsidy-issue-page"${checked(pageSelected)}> 全选本页</label><button class="btn btn-outline" data-cf-action="select-all-subsidy-issues">全选待新增人员（${newRecords.length}）</button><button class="btn btn-outline" data-cf-action="clear-subsidy-issue-selection">取消选择</button><span>已选择 <strong>${selection.size}</strong> 人</span><button class="btn btn-primary" data-cf-action="preview-subsidy-resident-import"${selection.size ? '' : ' disabled'}>${(globalThis.CommunityWorkModeUi?.text("批量新增至居民库")??"批量新增至居民库")}</button></div>` : '';
    const associated = model.activeFarmlandSubsidyRecords(ledger).filter((record) => record.residentSyncStatus === 'synced').length;
    openModal(`${ledger.year} 年地力补贴 · 待处理项`, `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("身份证唯一且姓名一致就先自动关联、只补空白，无需逐条确认。电话、组别、银行卡不同也保持原值，差异另行核对。待新增人员可全选后预览，一次新增到居民库并带入组别、身份证、电话和收款账户。资料有冲突的单独处理，不覆盖已有信息。")??"身份证唯一且姓名一致就先自动关联、只补空白，无需逐条确认。电话、组别、银行卡不同也保持原值，差异另行核对。待新增人员可全选后预览，一次新增到居民库并带入组别、身份证、电话和收款账户。资料有冲突的单独处理，不覆盖已有信息。")}</div><div class="cf-subsidy-check-summary"><span>已关联 ${associated} 人</span><span>待新增 ${newRecords.length} 人</span><span>已关联待核对 ${manualRecords.filter((record) => record.residentSyncStatus === 'synced' && record.residentDataReview?.status === 'pending').length} 人</span><span>身份待核实 ${manualRecords.filter((record) => record.residentSyncStatus !== 'synced' || record.residentDataReview?.status !== 'pending').length} 人</span></div><div class="cf-sheet-tabs"><button class="${currentFilter === 'new' ? 'active' : ''}" data-cf-action="subsidy-issue-filter" data-filter="new">待新增人员（${newRecords.length}）</button><button class="${currentFilter === 'manual' ? 'active' : ''}" data-cf-action="subsidy-issue-filter" data-filter="manual">资料差异（${manualRecords.length}）</button></div><div class="cf-subsidy-search"><input id="cf-subsidy-issue-query" value="${escapeHtml(query)}" placeholder="输入姓名、身份证号、银行卡号或组别"><button class="btn btn-primary" data-cf-action="search-subsidy-issues">查询定位</button>${query ? '<button class="btn btn-outline" data-cf-action="clear-subsidy-issues-search">清除</button>' : ''}</div>${selectionActions}<div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>选择</th><th>序号</th><th>补贴对象</th><th>身份证号</th><th>补贴数据</th><th>${(globalThis.CommunityWorkModeUi?.text("居民候选")??"居民候选")}</th><th>状态</th><th>操作</th></tr></thead><tbody>${tableRows || '<tr><td colspan="8"><div class="cf-empty">当前分类已处理完成。</div></td></tr>'}</tbody></table></div>${paginationHtml({ totalItems: matched.length, currentPage, totalPages, pageSize: currentPageSize, pageAction: 'subsidy-issues-page', jumpAction: 'jump-subsidy-issues-page', pageSizeAction: 'subsidy-issues-page-size' })}`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">关闭</button>' });
  }

  function subsidyResidentImportPreviewModal(ledger, previewPage = 1, previewSize = 10) {
    const selectedIds = subsidySelectionFor(ledger.id); if (!selectedIds.size) throw new Error('请先选择待新增人员');
    const plan = model.subsidyResidentImportPlan(ledger, [...selectedIds], state.database.personnel, { strict: true });
    if (plan.length !== selectedIds.size || plan.some((item) => item.status !== 'create')) throw new Error('待新增名单已变化，请返回后重新选择');
    const size = pageSizeValue(previewSize), totalPages = Math.max(1, Math.ceil(plan.length / size)), currentPage = Math.min(Math.max(Number(previewPage) || 1, 1), totalPages), first = (currentPage - 1) * size;
    state.modal = { type: 'subsidy-resident-import-preview', ledgerId: ledger.id, page: state.modal?.page || 1, query: state.modal?.query || '', pageSize: state.modal?.pageSize || 10, previewPage: currentPage, previewSize: size, issueFilter: 'new', expected: JSON.stringify(ledger), planExpected: JSON.stringify(plan), identityFingerprint: state.identityFingerprint };
    const rows = plan.slice(first, first + size).map((item, index) => `<tr><td>${first + index + 1}</td><td><strong>${escapeHtml(item.record.name)}</strong><br><span class="text-secondary">${escapeHtml(item.record.groupName || '未分组')}</span></td><td>${escapeHtml(item.record.idCard)}</td><td>${escapeHtml(item.record.phone || '未提供')}</td><td>${escapeHtml(item.record.bankCard || '未提供')}<br><span class="text-secondary">${escapeHtml(item.record.bankName || '')}</span></td><td><span class="cf-badge ok">${(globalThis.CommunityWorkModeUi?.text("新建居民档案")??"新建居民档案")}</span></td></tr>`).join('');
    openModal(`${ledger.year} 年地力补贴 · 批量导入预览`, `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("确认后按表中组别新增居民，带入已知资料；保存前会再次核对居民库，防止重复建档。")??"确认后按表中组别新增居民，带入已知资料；保存前会再次核对居民库，防止重复建档。")}</div><div class="cf-subsidy-check-summary"><span>本次选中 ${plan.length} 人</span><span>确认后新增全部选中人员</span></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>序号</th><th>补贴对象 / 组别</th><th>身份证号</th><th>电话</th><th>收款账户</th><th>处理结果</th></tr></thead><tbody>${rows}</tbody></table></div>${paginationHtml({ totalItems: plan.length, currentPage, totalPages, pageSize: size, pageAction: 'subsidy-import-preview-page', jumpAction: 'jump-subsidy-import-preview-page', pageSizeAction: 'subsidy-import-preview-page-size' })}`, { footer: '<button class="btn btn-outline" data-cf-action="back-subsidy-issues">返回清单</button><button class="btn btn-primary" data-cf-action="confirm-subsidy-resident-import">确认导入并关联</button>' });
  }

  async function importSelectedSubsidyResidents() {
    if (subsidyResidentBusy || state.modal?.type !== 'subsidy-resident-import-preview') return;
    const modal = state.modal, selectedIds = [...subsidySelectionFor(modal.ledgerId)];
    if (!selectedIds.length) throw new Error('请先选择待新增人员');
    subsidyResidentBusy = true;
    try {
      const latest = ensureCollections(await readFundsDatabase()), ledger = latest.farmlandSubsidyLedgers.find((item) => item.id === modal.ledgerId);
      await subsidyWriteIdentity(modal.identityFingerprint);
      if (!ledger || JSON.stringify(ledger) !== modal.expected) throw new Error('补贴台账已变化，请返回清单重新预览');
      const plan = model.subsidyResidentImportPlan(ledger, selectedIds, latest.personnel, { strict: true });
      if (JSON.stringify(plan) !== modal.planExpected || plan.some((item) => item.status !== 'create')) throw new Error('居民库或待新增名单已变化，请返回清单重新核对，未重复建档');
      const result = model.importFarmlandSubsidyResidents({ ledger, selectedRecordIds: selectedIds, personnel: latest.personnel }, { strict: true });
      await backupSubsidyResidentChanges();
      latest.personnel = result.personnel; latest.farmlandSubsidyLedgers.splice(latest.farmlandSubsidyLedgers.indexOf(ledger), 1, result.ledger);
      const saved = await api.writeDb(latest); if (!saved?.ok) throw new Error(saved?.error || '新增居民未保存，请重试');
      state.database = latest; saveSubsidySelection(ledger.id, []);
      try { if (typeof dbState !== 'undefined') dbState = latest; } catch (_error) { /* isolated renderer */ }
      notify(`已新增 ${result.summary.created}${(globalThis.CommunityWorkModeUi?.text(" 位居民并带入对应组别和已知资料")??" 位居民并带入对应组别和已知资料")}`); renderShell();
      await subsidyIssueListModal(findById('farmlandSubsidyLedgers', ledger.id), 1, '', modal.pageSize, 'new');
    } finally { subsidyResidentBusy = false; }
  }

  function subsidyDataReviewModal(ledger, record) {
    const person = state.database.personnel.find((item) => model.personId(item) === record.personId);
    if (!person) throw new Error('关联居民已不存在，请重新核实身份');
    const returnTo = state.modal ? { ...state.modal } : null;
    state.modal = { type: 'subsidy-data-review', ledgerId: ledger.id, recordId: record.id, personId: record.personId, expectedLedger: JSON.stringify(ledger), expectedPerson: JSON.stringify(person), identityFingerprint: state.identityFingerprint, returnTo };
    const rows = (record.residentDataReview.conflicts || []).map((item) => `<tr><td>${escapeHtml(item.field)}</td><td class="cf-subsidy-reason">${escapeHtml(item.residentValue ?? '未填写')}</td><td class="cf-subsidy-reason">${escapeHtml(item.subsidyValue ?? '未填写')}</td></tr>`).join('');
    openModal(`已关联 · 资料差异核对 · ${record.name}`, `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("身份证和姓名已核对并自动关联。以下是发现时的资料差异，居民库和原补贴表的值均保留；无需重新选择居民，也不会自动采用补贴表的不同值。")??"身份证和姓名已核对并自动关联。以下是发现时的资料差异，居民库和原补贴表的值均保留；无需重新选择居民，也不会自动采用补贴表的不同值。")}</div><div class="cf-subsidy-check-summary"><span>已关联：${escapeHtml(model.personName(person))}</span><span>${(globalThis.CommunityWorkModeUi?.text("保留居民原资料")??"保留居民原资料")}</span></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>字段</th><th>${(globalThis.CommunityWorkModeUi?.text("发现时的居民资料")??"发现时的居民资料")}</th><th>补贴表资料</th></tr></thead><tbody>${rows}</tbody></table></div><form id="cf-subsidy-data-review-form" class="cf-form-grid">${field('核对说明 *', '<textarea name="reason" maxlength="500" rows="3" required placeholder="例如：保留居民库现有电话，原表电话仅留作历史参考"></textarea>', true)}<p id="cf-subsidy-data-review-error" class="cf-error" role="alert" style="display:none"></p></form>`, { footer: '<button class="btn btn-outline" data-cf-action="cancel-subsidy-data-review">返回清单</button><button class="btn btn-primary" data-cf-action="complete-subsidy-data-review">保留原资料，完成核对</button>' });
  }

  async function saveSubsidyDataReview() {
    if (subsidyDataReviewBusy || state.modal?.type !== 'subsidy-data-review') return;
    const modal = state.modal, error = document.getElementById('cf-subsidy-data-review-error'), button = document.querySelector('[data-cf-action="complete-subsidy-data-review"]');
    const reason = text(new FormData(document.getElementById('cf-subsidy-data-review-form')).get('reason'));
    subsidyDataReviewBusy = true; if (button) button.disabled = true;
    try {
      const latest = ensureCollections(await readFundsDatabase());
      await subsidyWriteIdentity(modal.identityFingerprint);
      const ledger = latest.farmlandSubsidyLedgers.find((item) => item.id === modal.ledgerId), person = latest.personnel.find((item) => model.personId(item) === modal.personId);
      if (!ledger || JSON.stringify(ledger) !== modal.expectedLedger || !person || JSON.stringify(person) !== modal.expectedPerson) throw new Error('居民或补贴资料已变化，请返回后重新核对，原资料未覆盖');
      const status = await api.getLocalAuthStatus();
      const operator = text(status?.account?.name || status?.account?.displayName || status?.account?.phone || status?.account?.id);
      const next = model.completeFarmlandSubsidyDataReview(ledger, modal.recordId, { reason, operator });
      await backupSubsidyResidentChanges();
      latest.farmlandSubsidyLedgers.splice(latest.farmlandSubsidyLedgers.indexOf(ledger), 1, next);
      const result = await api.writeDb(latest); if (!result?.ok) throw new Error(result?.error || '核对记录未保存，请重试');
      state.database = latest;
      try { if (typeof dbState !== 'undefined') dbState = latest; } catch (_error) { /* isolated renderer */ }
      notify((globalThis.CommunityWorkModeUi?.text("已保留居民原资料并完成核对，差异与说明已留档")??"已保留居民原资料并完成核对，差异与说明已留档"));
      if (state.modal !== modal) return;
      closeModal(); renderShell();
      return subsidyIssueListModal(findById('farmlandSubsidyLedgers', ledger.id), modal.returnTo?.page || 1, modal.returnTo?.query || '', modal.returnTo?.pageSize || 10, 'manual');
    } catch (failure) { if (error) { error.textContent = failure.message || '保存失败'; error.style.display = 'block'; } else throw failure; }
    finally { subsidyDataReviewBusy = false; if (button?.isConnected) button.disabled = false; }
  }

  function subsidyDataReviewHistoryModal(ledger, recordId, page = 1) {
    const record = (ledger?.records || []).find((item) => item.id === recordId);
    if (!record) throw new Error('未找到补贴明细');
    const history = [...(record.residentDataReviewHistory || [])].reverse(), totalPages = Math.max(1, Math.ceil(history.length / 10)), currentPage = Math.min(Math.max(Number(page) || 1, 1), totalPages);
    state.modal = { type: 'subsidy-data-review-history', ledgerId: ledger.id, recordId, page: currentPage };
    const entries = history.slice((currentPage - 1) * 10, currentPage * 10).map((review) => `<section class="cf-panel"><div class="cf-panel-head"><div><h3>${review.status === 'auto_rechecked' ? '系统重新核对 · 原始差异留档' : '保留居民原资料 · 已完成核对'}</h3><p>${escapeHtml(review.operator || '')} · ${escapeHtml(text(review.resolvedAt).replace('T', ' ').slice(0, 19))}</p></div></div><div class="cf-hint">${escapeHtml(review.reason)}</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>字段</th><th>${(globalThis.CommunityWorkModeUi?.text("居民原资料")??"居民原资料")}</th><th>补贴表资料</th></tr></thead><tbody>${(review.conflicts || []).map((item) => `<tr><td>${escapeHtml(item.field)}</td><td class="cf-subsidy-reason">${escapeHtml(item.residentValue ?? '')}</td><td class="cf-subsidy-reason">${escapeHtml(item.subsidyValue ?? '')}</td></tr>`).join('')}</tbody></table></div></section>`).join('');
    openModal(`${record.name} · 差异核对记录`, `${entries || '<div class="cf-empty">暂无已完成的差异核对记录。</div>'}${history.length ? `<div class="cf-pager"><span>共 ${history.length} 次 · 第 ${currentPage} / ${totalPages} 页</span><div class="cf-pager-controls"><button data-cf-action="subsidy-data-review-history-page" data-page="${currentPage - 1}"${currentPage === 1 ? ' disabled' : ''}>上一页</button><button data-cf-action="subsidy-data-review-history-page" data-page="${currentPage + 1}"${currentPage === totalPages ? ' disabled' : ''}>下一页</button></div></div>` : ''}`, { footer: `<button class="btn btn-outline" data-cf-action="edit-subsidy" data-id="${escapeHtml(ledger.id)}">返回明细</button><button class="btn btn-outline" data-cf-action="close-modal">关闭</button>` });
  }

  function subsidyResolutionModal(ledger, recordId, search = '') {
    const linked = model.activeFarmlandSubsidyRecords(ledger).find((item) => item.id === recordId);
    if (linked?.residentSyncStatus === 'synced' && linked.residentDataReview?.status === 'pending') return subsidyDataReviewModal(ledger, linked);
    const record = model.activeFarmlandSubsidyRecords(ledger).find((item) => item.id === recordId); if (!record) throw new Error('未找到待处理记录');
    const suggested = model.farmlandSubsidyPersonCandidates(record, state.database.personnel); const needle = text(search).toLowerCase(); const candidates = needle ? state.database.personnel.filter((person) => [model.personName(person), model.personGroup(person), person.id_card || person.idCard].some((value) => text(value).toLowerCase().includes(needle))).map((person) => ({ person, personId: model.personId(person), reason: '手动搜索结果' })) : suggested;
    const planned = model.subsidyResidentImportPlan(ledger, [record.id], state.database.personnel)[0]; const conflicts = planned?.conflicts || [];
    const currentPersonId = text(record.personId || planned?.personId); const currentPerson = state.database.personnel.find((person) => model.personId(person) === currentPersonId); const orderedCandidates = currentPerson && !candidates.some((candidate) => candidate.personId === currentPersonId) ? [{ person: currentPerson, personId: currentPersonId, reason: '当前关联居民' }, ...candidates] : candidates;
    state.modal = { type: 'subsidy-resolution', ledgerId: ledger.id, recordId, search };
    const candidateOptions = orderedCandidates.map((candidate) => `<option value="${escapeHtml(candidate.personId)}"${selected(candidate.personId, currentPersonId)}>${escapeHtml(model.personName(candidate.person))} · ${escapeHtml(model.personGroup(candidate.person) || '未分组')} · ${escapeHtml(candidate.reason)}</option>`).join('');
    const conflictRows = conflicts.length ? `<div class="cf-field full"><label>资料核对</label><table class="cf-table"><thead><tr><th>项目</th><th>${(globalThis.CommunityWorkModeUi?.text("居民档案")??"居民档案")}</th><th>补贴表</th></tr></thead><tbody>${conflicts.map((item) => `<tr><td>${escapeHtml(item.field)}</td><td>${escapeHtml(item.residentValue || '未填写')}</td><td>${escapeHtml(item.subsidyValue || '未填写')}</td></tr>`).join('')}</tbody></table><small>请确认后选择保留原档案，或采用补贴表资料；系统不会自动覆盖。</small></div>` : '';
    openModal(`处理补贴关联 · ${record.name}`, `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("补贴数据保持不变。请只在确认是同一位居民时选择关联对象；同名不代表同一人。")??"补贴数据保持不变。请只在确认是同一位居民时选择关联对象；同名不代表同一人。")}</div><div class="cf-form-grid"><div class="cf-field full"><label>补贴记录</label><div class="cf-record-summary"><strong>${escapeHtml(record.name)}</strong> · ${escapeHtml(record.groupName || '未分组')} · 身份证号 ${escapeHtml(record.idCard || '未填写')} · ${escapeHtml(record.eligibleArea)} 亩 · ${money(record.amountCents)}</div></div><div class="cf-field full"><label>${(globalThis.CommunityWorkModeUi?.text("搜索居民档案")??"搜索居民档案")}</label><div class="cf-subsidy-search"><input id="cf-subsidy-association-query" value="${escapeHtml(search)}" placeholder="${(globalThis.CommunityWorkModeUi?.text("输入居民姓名、身份证号或组别")??"输入居民姓名、身份证号或组别")}"><button type="button" class="btn btn-outline" data-cf-action="search-subsidy-association">${(globalThis.CommunityWorkModeUi?.text("搜索居民")??"搜索居民")}</button></div></div><div class="cf-field full"><label>${(globalThis.CommunityWorkModeUi?.text("确认关联居民 *")??"确认关联居民 *")}</label><select id="cf-subsidy-person-choice"><option value="">${(globalThis.CommunityWorkModeUi?.text("请选择居民档案")??"请选择居民档案")}</option>${candidateOptions}</select><small>${search ? `搜索到 ${orderedCandidates.length} 名居民` : (orderedCandidates.length ? '已按身份证号、同组同名和同名顺序推荐' : '没有推荐候选，请搜索全体居民')}</small></div>${conflictRows}<div class="cf-field full"><label>资料处理方式</label><select id="cf-subsidy-conflict-resolution"><option value="keep">${(globalThis.CommunityWorkModeUi?.text("保留居民档案资料（仅补空白）")??"保留居民档案资料（仅补空白）")}</option><option value="adopt">采用补贴表资料</option></select></div><div class="cf-field full"><label>处理说明 *</label><input id="cf-subsidy-association-reason" value="${escapeHtml(record.associationNote || '')}" placeholder="例如：已核对身份证号后确认关联；或确认采用补贴表资料"></div><p id="cf-subsidy-association-error" class="cf-error" role="alert" style="display:none"></p></div>`, { footer: '<button class="btn btn-outline" data-cf-action="back-subsidy-issues">返回清单</button><button class="btn btn-outline" data-cf-action="defer-subsidy-association">暂不关联</button><button class="btn btn-primary" data-cf-action="confirm-subsidy-association">确认并同步</button>' });
  }

  async function saveSubsidyAssociation(deferred = false) {
    const error = document.getElementById('cf-subsidy-association-error'); if (error) error.style.display = 'none';
    try {
      const ledger = findById('farmlandSubsidyLedgers', state.modal?.ledgerId); const record = ledger?.records?.find((item) => item.id === state.modal?.recordId); const reason = text(document.getElementById('cf-subsidy-association-reason')?.value); const personId = text(document.getElementById('cf-subsidy-person-choice')?.value); const resolution = text(document.getElementById('cf-subsidy-conflict-resolution')?.value) || 'keep';
      if (!reason) throw new Error('请填写处理说明'); if (!deferred && !personId) throw new Error('请选择确认关联的居民档案');
      if (deferred) {
        const next = model.correctFarmlandSubsidyRecord(ledger, record.id, { ...record, personId: '', associationStatus: 'deferred', associationNote: reason, correctionReason: reason }, { personnel: state.database.personnel });
        state.database.farmlandSubsidyLedgers.splice(state.database.farmlandSubsidyLedgers.indexOf(ledger), 1, next); await saveDatabase('已标记为暂不关联，仍会保留在待处理清单中'); return subsidyIssueListModal(next);
      }
      const result = model.resolveFarmlandSubsidyResidentConflict({ ledger, recordId: record.id, personId, personnel: state.database.personnel, resolution });
      const nextRecord = result.ledger.records.find((item) => item.id === record.id); nextRecord.associationNote = reason;
      state.database.personnel = result.personnel; state.database.farmlandSubsidyLedgers.splice(state.database.farmlandSubsidyLedgers.indexOf(ledger), 1, result.ledger); await saveDatabase(resolution === 'adopt' ? '已确认采用补贴表资料并同步居民档案' : '已确认关联并保留居民档案资料'); subsidyIssueListModal(result.ledger);
    } catch (reason) { if (error) { error.textContent = reason.message || '保存失败'; error.style.display = 'block'; } else throw reason; }
  }

  function pageSizeValue(value) { const size = Number(value); return [10, 20, 50].includes(size) ? size : 10; }

  function paginationPages(currentPage, totalPages) {
    const pages = new Set([1, totalPages]);
    for (let page = currentPage - 3; page <= currentPage + 3; page += 1) if (page >= 1 && page <= totalPages) pages.add(page);
    const ordered = [...pages].sort((left, right) => left - right); const result = [];
    ordered.forEach((page, index) => { if (index && page - ordered[index - 1] > 1) result.push(null); result.push(page); });
    return result;
  }

  function paginationHtml({ totalItems, currentPage, totalPages, pageSize, pageAction, jumpAction, pageSizeAction }) {
    if (!totalItems) return '<div class="cf-pager cf-pager-empty"><span>没有符合查询条件的数据。</span></div>';
    const first = (currentPage - 1) * pageSize + 1; const last = Math.min(currentPage * pageSize, totalItems);
    const navigation = paginationPages(currentPage, totalPages).map((page) => page === null ? '<span class="cf-page-ellipsis">…</span>' : `<button class="${page === currentPage ? 'active' : ''}" data-cf-action="${pageAction}" data-page="${page}"${page === currentPage ? ' aria-current="page"' : ''}>${page}</button>`).join('');
    return `<div class="cf-pager"><span>显示第 ${first}–${last} 条，共 ${totalItems} 条</span><div class="cf-pager-controls"><div class="cf-pager-pages"><button data-cf-action="${pageAction}" data-page="1"${currentPage === 1 ? ' disabled' : ''}>首页</button><button data-cf-action="${pageAction}" data-page="${currentPage - 1}"${currentPage === 1 ? ' disabled' : ''}>上一页</button>${navigation}<button data-cf-action="${pageAction}" data-page="${currentPage + 1}"${currentPage === totalPages ? ' disabled' : ''}>下一页</button><button data-cf-action="${pageAction}" data-page="${totalPages}"${currentPage === totalPages ? ' disabled' : ''}>末页</button></div><div class="cf-pager-tools"><label>跳至 <input id="${jumpAction}-input" type="number" min="1" max="${totalPages}" value="${currentPage}"> 页</label><button data-cf-action="${jumpAction}">确定</button><label>每页 <select data-cf-page-size-action="${pageSizeAction}"><option value="10"${selected(pageSize, 10)}>10 条</option><option value="20"${selected(pageSize, 20)}>20 条</option><option value="50"${selected(pageSize, 50)}>50 条</option></select></label></div></div></div>`;
  }

  function subsidyDetailsModal(ledger, sheet = 'payment', page = 1, query = '', pageSize = 10) {
    if (!ledger) throw new Error('未找到年度地力补贴台账');
    const data = subsidySheetData(ledger, sheet); const matchedRows = subsidyQueryRows(data.rows, query); const currentPageSize = pageSizeValue(pageSize); const totalPages = Math.max(1, Math.ceil(matchedRows.length / currentPageSize)); const currentPage = Math.min(Math.max(Number(page) || 1, 1), totalPages); const first = (currentPage - 1) * currentPageSize; const rows = matchedRows.slice(first, first + currentPageSize);
    const tabs = [['payment', '主表'], ['attachment-1-1', '附件 1-1'], ['attachment-1-4', '附件 1-4'], ['attachment-2-1', '附件 2-1'], ['attachment-2-4', '附件 2-4']];
    state.modal = { type: 'subsidy-detail', ledgerId: ledger.id, sheet, page: currentPage, query: text(query), pageSize: currentPageSize };
    openModal(`${ledger.year} 年地力补贴 · 主表与附件`, `<div class="cf-hint">${escapeHtml(data.label)}。查看不会改动已导入的数据；导出 Excel 时使用同一套关联数据。</div><div class="cf-subsidy-search"><input id="cf-subsidy-query" value="${escapeHtml(query)}" placeholder="输入姓名、身份证号、银行卡号或组别"><button class="btn btn-primary" data-cf-action="search-subsidy-sheet">查询定位</button>${query ? '<button class="btn btn-outline" data-cf-action="clear-subsidy-sheet-search">清除</button>' : ''}</div><div class="cf-sheet-tabs">${tabs.map(([key, label]) => `<button class="${key === sheet ? 'active' : ''}" data-cf-action="view-subsidy-sheet" data-sheet="${key}">${label}</button>`).join('')}</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr>${data.headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell ?? '')}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${data.headers.length}"><div class="cf-empty">没有符合查询条件的数据。</div></td></tr>`}</tbody></table></div>${paginationHtml({ totalItems: matchedRows.length, currentPage, totalPages, pageSize: currentPageSize, pageAction: 'view-subsidy-page', jumpAction: 'jump-subsidy-sheet-page', pageSizeAction: 'subsidy-sheet-page-size' })}`, { footer: `<button class="btn btn-outline" data-cf-action="close-modal">关闭</button><button class="btn btn-primary" data-cf-action="edit-subsidy" data-id="${ledger.id}">编辑主表</button>` });
  }

  function subsidyRecordListModal(ledger, page = 1, query = '', pageSize = 10) {
    model.assertActiveFarmlandSubsidyLedger(ledger);
    const needle = text(query).toLowerCase(); const all = model.activeFarmlandSubsidyRecords(ledger); const matched = needle ? all.filter((record) => [record.name, record.idCard, record.bankCard, record.groupName].some((value) => text(value).toLowerCase().includes(needle))) : all; const currentPageSize = pageSizeValue(pageSize); const totalPages = Math.max(1, Math.ceil(matched.length / currentPageSize)); const currentPage = Math.min(Math.max(Number(page) || 1, 1), totalPages); const rows = matched.slice((currentPage - 1) * currentPageSize, currentPage * currentPageSize);
    state.modal = { type: 'subsidy-editor-list', ledgerId: ledger.id, page: currentPage, query: text(query), pageSize: currentPageSize };
    openModal(`${ledger.year} 年地力补贴 · 编辑主表`, `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("查询后可更正或移入回收站；移入与恢复均保留原因，居民已有发放历史保留。")??"查询后可更正或移入回收站；移入与恢复均保留原因，居民已有发放历史保留。")}</div><div class="cf-subsidy-search"><input id="cf-subsidy-editor-query" value="${escapeHtml(query)}" placeholder="输入姓名、身份证号、银行卡号或组别"><button class="btn btn-primary" data-cf-action="search-subsidy-editor">查询定位</button>${query ? '<button class="btn btn-outline" data-cf-action="clear-subsidy-editor-search">清除</button>' : ''}</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>序号</th><th>姓名</th><th>身份证号</th><th>${(globalThis.CommunityWorkModeUi?.text("居民组")??"居民组")}</th><th>一卡通号</th><th>应补面积</th><th>补贴金额</th><th>操作</th></tr></thead><tbody>${rows.length ? rows.map((record, index) => `<tr><td>${(currentPage - 1) * currentPageSize + index + 1}</td><td><strong>${escapeHtml(record.name)}</strong></td><td>${escapeHtml(record.idCard || '—')}</td><td>${escapeHtml(record.groupName || '—')}</td><td>${escapeHtml(record.bankCard || '—')}</td><td>${escapeHtml(record.eligibleArea)}</td><td>${money(record.amountCents)}</td><td><button data-cf-action="edit-subsidy-record" data-id="${escapeHtml(record.id)}">编辑</button>${record.residentDataReviewHistory?.length ? ` <button class="btn btn-outline" data-cf-action="view-subsidy-data-review" data-id="${escapeHtml(record.id)}">核对记录</button>` : ''} <button class="cf-subsidy-danger" data-cf-action="recycle-subsidy-record" data-id="${escapeHtml(record.id)}">移入回收站</button></td></tr>`).join('') : '<tr><td colspan="8"><div class="cf-empty">没有符合查询条件的数据。</div></td></tr>'}</tbody></table></div>${paginationHtml({ totalItems: matched.length, currentPage, totalPages, pageSize: currentPageSize, pageAction: 'subsidy-editor-page', jumpAction: 'jump-subsidy-editor-page', pageSizeAction: 'subsidy-editor-page-size' })}`, { footer: '<button class="btn btn-outline" data-cf-action="subsidy-recycle-bin">回收站与操作记录</button><button class="btn btn-outline" data-cf-action="close-modal">关闭</button>' });
  }

  function subsidyRecycleBinModal(tab = 'ledgers', page = 1, query = '', pageSize = 10, ledgerId = '') {
    const tabs = [['ledgers', '整份台账'], ['records', '单条明细'], ['history', '操作记录']];
    if (!tabs.some(([key]) => key === tab)) tab = 'ledgers';
    const ledgers = state.database.farmlandSubsidyLedgers.filter((ledger) => !ledgerId || ledger.id === ledgerId);
    let entries = [];
    for (const ledger of ledgers) {
      if (tab === 'history') entries.push(...(ledger.recycleHistory || []).map((entry) => ({ ledger, entry, time: entry.operatedAt, reason: entry.reason, name: entry.recordName || '整份台账', operator: entry.operator })));
      else if (tab === 'ledgers' && model.isFarmlandSubsidyRecycled(ledger)) entries.push({ ledger, time: ledger.recycleInfo.deletedAt, reason: ledger.recycleInfo.reason, operator: ledger.recycleInfo.operator, name: '整份台账' });
      else if (tab === 'records') entries.push(...(ledger.records || []).filter(model.isFarmlandSubsidyRecycled).map((record) => ({ ledger, record, name: record.name, time: record.recycleInfo.deletedAt, reason: record.recycleInfo.reason, operator: record.recycleInfo.operator })));
    }
    const needle = text(query).toLowerCase();
    const matches = entries.filter((item) => !needle || [item.ledger.year, item.ledger.villageName, item.name, item.reason, item.operator].some((value) => text(value).toLowerCase().includes(needle))).sort((a, b) => text(b.time).localeCompare(text(a.time)));
    const size = pageSizeValue(pageSize), totalPages = Math.max(1, Math.ceil(matches.length / size)), currentPage = Math.min(Math.max(Number(page) || 1, 1), totalPages);
    const rows = matches.slice((currentPage - 1) * size, currentPage * size).map((item) => {
      const parentRecycled = model.isFarmlandSubsidyRecycled(item.ledger);
      const operation = tab === 'history' ? `<span class="cf-badge ${item.entry.action === 'restore' ? 'ok' : 'warn'}">${item.entry.action === 'restore' ? '已恢复' : '移入回收站'}</span>` : item.record && parentRecycled ? '<span class="text-secondary">请先恢复整份台账</span>' : `<button class="btn btn-outline" data-cf-action="${item.record ? 'restore-subsidy-record' : 'restore-subsidy-ledger'}" data-id="${escapeHtml(item.ledger.id)}" data-record-id="${escapeHtml(item.record?.id || '')}">恢复</button>`;
      const detail = tab === 'history' ? (item.entry.scope === 'ledger' ? '整份台账' : '单条明细') : item.record ? `${money(item.record.amountCents)} · ${item.record.groupName || '未分组'}` : `${(item.ledger.records || []).length} 条原始明细`;
      return `<tr><td><strong>${escapeHtml(item.ledger.year)} 年 · ${escapeHtml(item.ledger.villageName || '未填写单位')}</strong><br><span class="text-secondary">${escapeHtml(item.name)} · ${escapeHtml(detail)}</span></td><td class="cf-subsidy-reason">${escapeHtml(item.reason)}</td><td>${escapeHtml(item.operator || '—')}</td><td>${escapeHtml(text(item.time).replace('T', ' ').slice(0, 19))}</td><td>${operation}</td></tr>`;
    }).join('');
    state.modal = { type: 'subsidy-recycle-bin', tab, page: currentPage, query: text(query), pageSize: size, ledgerId };
    openModal('补贴回收站与操作记录', `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("移入回收站后不计入当前列表、汇总和导出；居民档案与已有发放历史保留。恢复后继续使用原记录编号，不会重复写入历史。")??"移入回收站后不计入当前列表、汇总和导出；居民档案与已有发放历史保留。恢复后继续使用原记录编号，不会重复写入历史。")}</div><div class="cf-sheet-tabs">${tabs.map(([key, label]) => `<button class="${key === tab ? 'active' : ''}" data-cf-action="subsidy-recycle-tab" data-tab="${key}">${label}</button>`).join('')}${ledgerId ? '<button data-cf-action="subsidy-recycle-all">查看全部台账</button>' : ''}</div><div class="cf-subsidy-search"><input id="cf-subsidy-recycle-query" aria-label="搜索回收站与操作记录" value="${escapeHtml(query)}" placeholder="年度、单位、姓名、原因或操作账号"><button class="btn btn-primary" data-cf-action="search-subsidy-recycle">查询</button><button class="btn btn-outline" data-cf-action="clear-subsidy-recycle">清除</button></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>年度 / 对象</th><th>操作原因</th><th>操作账号</th><th>时间</th><th>${tab === 'history' ? '操作' : '恢复'}</th></tr></thead><tbody>${rows || '<tr><td colspan="5"><div class="cf-empty">暂无符合条件的记录。</div></td></tr>'}</tbody></table></div>${paginationHtml({ totalItems: matches.length, currentPage, totalPages, pageSize: size, pageAction: 'subsidy-recycle-page', jumpAction: 'jump-subsidy-recycle-page', pageSizeAction: 'subsidy-recycle-page-size' })}`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">关闭</button>' });
  }

  function subsidyRecycleConfirmModal(ledgerId, recordId = '', restore = false) {
    const ledger = findById('farmlandSubsidyLedgers', ledgerId);
    if (!ledger) throw new Error('未找到年度补贴台账');
    const record = recordId ? (ledger.records || []).find((item) => item.id === recordId) : null;
    if (recordId && !record) throw new Error('未找到补贴明细');
    if (recordId) model.assertActiveFarmlandSubsidyLedger(ledger);
    if (restore !== model.isFarmlandSubsidyRecycled(record || ledger)) throw new Error('该项目状态已变化，请重新打开台账');
    const returnTo = state.modal ? { ...state.modal } : null;
    const amount = record ? record.amountCents : model.summarizeFarmlandSubsidyLedger({ ...ledger, recycleInfo: null }).totalAmountCents;
    const label = restore ? '恢复' : '移入回收站';
    state.modal = { type: 'subsidy-recycle-confirm', ledgerId, recordId, restore, expected: JSON.stringify(ledger), identityFingerprint: state.identityFingerprint, returnTo };
    openModal(`${label} · ${record ? '单条补贴明细' : '整份年度台账'}`, `<div class="cf-subsidy-confirm-summary"><strong>${escapeHtml(ledger.year)} 年 · ${escapeHtml(ledger.villageName || '未填写单位')}</strong><span>${record ? escapeHtml(record.name) : `${model.activeFarmlandSubsidyRecords({ ...ledger, recycleInfo: null }).length} 条有效明细`} · ${money(amount)}</span></div><div class="cf-hint">${restore ? '恢复后重新计入当前台账；原先单独移入回收站的其他明细仍保持原状。' : '确认后从当前台账、汇总和导出中隐藏，可在回收站恢复。'}${(globalThis.CommunityWorkModeUi?.text("居民档案、银行卡、已有发放历史和财务流水均保留。")??"居民档案、银行卡、已有发放历史和财务流水均保留。")}</div><form id="cf-subsidy-recycle-form" class="cf-form-grid">${field(`${restore ? '恢复' : '移入'}原因 *`, '<textarea name="reason" rows="3" maxlength="500" required placeholder="请填写本次操作原因，便于以后核查"></textarea>', true)}<p id="cf-subsidy-recycle-error" class="cf-error" role="alert" style="display:none"></p></form>`, { footer: `<button class="btn btn-outline" data-cf-action="cancel-subsidy-recycle">取消</button><button class="btn ${restore ? 'btn-primary' : 'cf-subsidy-danger'}" data-cf-action="confirm-subsidy-recycle">确认${label}</button>` });
  }

  function returnFromSubsidyRecycle(previous) {
    closeModal(); renderShell();
    if (previous?.type === 'subsidy-recycle-bin') return subsidyRecycleBinModal(previous.tab, previous.page, previous.query, previous.pageSize, previous.ledgerId);
    if (previous?.type === 'subsidy-editor-list') return subsidyRecordListModal(findById('farmlandSubsidyLedgers', previous.ledgerId), previous.page, previous.query, previous.pageSize);
  }

  async function saveSubsidyRecycleAction() {
    if (subsidyRecycleBusy || state.modal?.type !== 'subsidy-recycle-confirm') return;
    const modal = state.modal, error = document.getElementById('cf-subsidy-recycle-error'), button = document.querySelector('[data-cf-action="confirm-subsidy-recycle"]');
    const reason = text(new FormData(document.getElementById('cf-subsidy-recycle-form')).get('reason'));
    subsidyRecycleBusy = true; if (button) button.disabled = true;
    try {
      const latest = ensureCollections(await readFundsDatabase());
      const ledger = latest.farmlandSubsidyLedgers.find((item) => item.id === modal.ledgerId);
      if (!ledger || JSON.stringify(ledger) !== modal.expected) throw new Error('本台账已被其他操作修改，请取消后重新打开，避免覆盖新资料');
      const status = await api.getLocalAuthStatus();
      if (!status?.authenticated || !status.account) throw new Error('登录状态已变化，请重新打开台账');
      const account = status.account;
      if (!modal.identityFingerprint || modal.identityFingerprint !== JSON.stringify([account.id || account.phone, account.mainAccountId || account.id, account.workspaceId])) throw new Error('账号或工作区已切换，请重新打开台账');
      const operator = text(status.account.name || status.account.displayName || status.account.phone || status.account.id);
      const next = model.changeFarmlandSubsidyRecycle(ledger, { recordId: modal.recordId, restore: modal.restore, reason, operator }, { ledgers: latest.farmlandSubsidyLedgers });
      latest.farmlandSubsidyLedgers.splice(latest.farmlandSubsidyLedgers.indexOf(ledger), 1, next);
      const result = await api.writeDb(latest);
      if (!result?.ok) throw new Error(result?.error || '保存失败，未完成回收操作');
      state.database = latest;
      try { if (typeof dbState !== 'undefined') dbState = latest; } catch (_error) { /* isolated renderer */ }
      if (!modal.restore) saveSubsidySelection(modal.ledgerId, modal.recordId ? [...subsidySelectionFor(modal.ledgerId)].filter((id) => id !== modal.recordId) : []);
      notify(modal.restore ? '已恢复并保留操作记录' : '已移入回收站，可随时恢复');
      returnFromSubsidyRecycle(modal.returnTo);
    } catch (failure) {
      if (error) { error.textContent = failure.message || '保存失败'; error.style.display = 'block'; } else throw failure;
    } finally { subsidyRecycleBusy = false; if (button?.isConnected) button.disabled = false; }
  }

  function subsidyRecordEditModal(ledger, recordId, query = '', page = 1, pageSize = 10) {
    model.assertActiveFarmlandSubsidyLedger(ledger);
    const record = model.activeFarmlandSubsidyRecords(ledger).find((item) => item.id === recordId); if (!record) throw new Error('未找到需要编辑的补贴记录'); const people = state.database.personnel.map((person) => `<option value="${escapeHtml(model.personId(person))}"${selected(model.personId(person), record.personId)}>${escapeHtml(model.personName(person))} · ${escapeHtml(model.personGroup(person) || '未分组')}</option>`).join('');
    state.modal = { type: 'subsidy-record-editor', ledgerId: ledger.id, recordId, query, page, pageSize };
    openModal(`更正补贴记录 · ${record.name}`, `<form id="cf-subsidy-record-form" class="cf-form-grid">${field('关联居民', `<select name="personId"><option value="">保持手工资料</option>${people}</select>`)}${field('姓名 *', `<input name="name" value="${escapeHtml(record.name)}">`)}${field("居民组", `<input name="groupName" value="${escapeHtml(record.groupName)}">`)}${field('类别', `<select name="category"><option value="household"${selected(record.category, 'household')}>普通农户</option><option value="village_cadre"${selected(record.category, 'village_cadre')}>${(globalThis.CommunityWorkModeUi?.text("村干部")??"村干部")}</option></select>`)}${field('确权面积（亩）', `<input name="ownershipArea" type="number" min="0" step="0.01" value="${escapeHtml(record.ownershipArea)}">`)}${field('排除面积（亩）', `<input name="excludedArea" type="number" min="0" step="0.01" value="${escapeHtml(record.excludedArea)}">`)}${field('应补面积（亩）', `<input name="eligibleArea" type="number" min="0" step="0.01" value="${escapeHtml(record.eligibleArea)}">`)}${field('补贴标准（元/亩）', `<input name="standard" type="number" min="0" step="0.01" value="${escapeHtml(yuanValue(record.standardCents))}">`)}${field('身份证号', `<input name="idCard" value="${escapeHtml(record.idCard)}">`)}${field('手机号', `<input name="phone" value="${escapeHtml(record.phone || '')}">`)}${field('开户行', `<input name="bankName" value="${escapeHtml(record.bankName)}">`)}${field('一卡通号', `<input name="bankCard" value="${escapeHtml(record.bankCard)}">`)}${field('更正原因 *', '<input name="correctionReason" placeholder="例如：核实身份证号、面积、手机号或银行卡">', true)}<p id="cf-subsidy-record-error" class="cf-error" role="alert" style="display:none"></p></form>`, { footer: '<button class="btn btn-outline" data-cf-action="back-subsidy-editor">返回列表</button><button class="btn btn-primary" data-cf-action="save-subsidy-record">保存更正</button>' });
  }

  async function saveSubsidyRecordEdit() {
    const form = document.getElementById('cf-subsidy-record-form'); const error = document.getElementById('cf-subsidy-record-error'); if (error) error.style.display = 'none';
    try { const ledger = findById('farmlandSubsidyLedgers', state.modal.ledgerId); const values = Object.fromEntries(new FormData(form).entries()); const next = model.correctFarmlandSubsidyRecord(ledger, state.modal.recordId, values, { personnel: state.database.personnel }); state.database.farmlandSubsidyLedgers.splice(state.database.farmlandSubsidyLedgers.indexOf(ledger), 1, next); await saveDatabase('补贴记录已更正并保留原因'); subsidyRecordListModal(next, state.modal.page, state.modal.query, state.modal.pageSize); }
    catch (reason) { if (error) { error.textContent = reason.message || '保存失败'; error.style.display = 'block'; } else throw reason; }
  }

  function subsidyLedgerModal(ledger = null, importedDraft = null) {
    if (ledger) model.assertActiveFarmlandSubsidyLedger(ledger);
    const current = ledger || importedDraft || { year: new Date().getFullYear(), villageName: state.database.settings?.villageName || '', streetName: '', records: [{}] }; const validation = ledger || importedDraft ? model.validateFarmlandSubsidyLedger(current) : null;
    state.modal = { type: 'subsidy-ledger', ledgerId: ledger?.id || '' };
    openModal(ledger ? `${ledger.year} 年地力补贴主表` : '新建年度地力补贴主表', `<form id="cf-subsidy-form" class="cf-form-grid">${field('补贴年度 *', `<input name="year" value="${escapeHtml(current.year)}">`)}${field('村（居） *', `<input name="villageName" value="${escapeHtml(current.villageName || '')}">`)}${field('街道名称', `<input name="streetName" value="${escapeHtml(current.streetName || '')}">`)}${ledger ? field('本次更正原因', '<input name="correctionReason" placeholder="修改已有数据时必填">') : ''}<div class="cf-field full">${validation && !validation.ok ? `<div class="cf-hint">待处理：${escapeHtml(validation.errors.slice(0, 5).join('；'))}${validation.errors.length > 5 ? '…' : ''}</div>` : ''}<label>年度补贴主表（附件由此表自动生成）</label><div class="cf-table-wrap"><table class="cf-table cf-edit-table"><thead><tr><th>${(globalThis.CommunityWorkModeUi?.text("关联居民")??"关联居民")}</th><th>姓名</th><th>组别</th><th>类别</th><th>应补面积</th><th>标准</th><th>身份证号</th><th>手机号</th><th>开户行</th><th>一卡通号</th></tr></thead><tbody id="cf-subsidy-records">${model.activeFarmlandSubsidyRecords(current).map(subsidyRecordHtml).join('')}</tbody></table></div><button type="button" class="btn btn-outline" data-cf-action="add-subsidy-record">＋ 添加人员</button><p id="cf-subsidy-error" class="cf-error" role="alert" style="display:none"></p></div></form>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-subsidy-ledger">保存主表</button>' });
  }

  function addSubsidyRecord() { document.getElementById('cf-subsidy-records')?.insertAdjacentHTML('beforeend', subsidyRecordHtml({})); }

  function subsidyRowsFromForm(form) {
    return [...form.querySelectorAll('.cf-subsidy-record')].map((row) => ({ id: row.dataset.id, personId: itemValue(row, 'personId'), name: itemValue(row, 'name'), groupName: itemValue(row, 'groupName'), category: itemValue(row, 'category'), eligibleArea: itemValue(row, 'eligibleArea'), ownershipArea: itemValue(row, 'eligibleArea'), standard: itemValue(row, 'standard'), idCard: itemValue(row, 'idCard'), phone: itemValue(row, 'phone'), bankName: itemValue(row, 'bankName'), bankCard: itemValue(row, 'bankCard') })).filter((row) => row.personId || row.name);
  }

  async function saveSubsidyLedger() {
    const form = document.getElementById('cf-subsidy-form'); const error = document.getElementById('cf-subsidy-error'); if (error) error.style.display = 'none';
    try {
      const values = Object.fromEntries(new FormData(form).entries()); const existing = findById('farmlandSubsidyLedgers', state.modal.ledgerId); const rows = subsidyRowsFromForm(form);
      model.assertFarmlandSubsidyYearAvailable(state.database.farmlandSubsidyLedgers, values.year, existing?.id);
      if (existing) model.assertActiveFarmlandSubsidyLedger(existing);
      if (!existing) {
        await subsidyWriteIdentity(); const latest = ensureCollections(await readFundsDatabase());
        model.assertFarmlandSubsidyYearAvailable(latest.farmlandSubsidyLedgers, values.year);
        const ledger = model.createFarmlandSubsidyLedger({ ...values, records: rows }, { personnel: latest.personnel });
        const associated = model.autoAssociateFarmlandSubsidyResidents(ledger, latest.personnel);
        await backupSubsidyResidentChanges(); latest.personnel = associated.personnel; latest.farmlandSubsidyLedgers.push(associated.ledger);
        const saved = await api.writeDb(latest); if (!saved?.ok) throw new Error(saved?.error || '主表未保存');
        state.database = latest; notify(`主表已保存，自动关联 ${associated.summary.merged} 人`); closeModal(); state.view = 'subsidies'; renderShell(); return;
      }
      let next = structuredClone(existing); next.year = text(values.year); next.villageName = text(values.villageName); next.streetName = text(values.streetName); const oldById = new Map(existing.records.map((record) => [record.id, record])); const nextRecords = [];
      for (const row of rows) {
        const old = oldById.get(row.id); if (!old) { nextRecords.push(model.normalizedSubsidyRecord(row, state.database.personnel)); continue; }
        const candidate = model.normalizedSubsidyRecord({ ...old, ...row }, state.database.personnel, { id: old.id }); candidate.createdAt = old.createdAt;
        const changed = ['personId', 'name', 'groupName', 'category', 'eligibleArea', 'standardCents', 'idCard', 'phone', 'bankName', 'bankCard'].some((key) => String(candidate[key] ?? '') !== String(old[key] ?? ''));
        if (!changed) nextRecords.push(old); else { next.records = existing.records; next = model.correctFarmlandSubsidyRecord(next, old.id, { ...row, correctionReason: values.correctionReason }, { personnel: state.database.personnel }); nextRecords.push(next.records.find((record) => record.id === old.id)); }
      }
      next.records = [...nextRecords, ...existing.records.filter(model.isFarmlandSubsidyRecycled)]; next.updatedAt = new Date().toISOString(); state.database.farmlandSubsidyLedgers.splice(state.database.farmlandSubsidyLedgers.indexOf(existing), 1, next); await saveDatabase('补贴主表已保存并保留更正记录'); closeModal(); state.view = 'subsidies'; renderShell();
    } catch (reason) { if (error) { error.textContent = reason.message || '保存失败'; error.style.display = 'block'; } else throw reason; }
  }

  async function importSubsidyLedger(importedData = null, groupUsage = '') {
    const identity = importedData ? state.pendingSubsidyIdentity : state.identityFingerprint;
    const result = importedData ? { ok: true, data: importedData } : await api.selectAndReadFarmlandSubsidyExcel(); if (!result?.ok) return;
    if (result.data.groupMappingRequired && !groupUsage) {
      state.pendingSubsidyImport = result.data; state.pendingSubsidyIdentity = identity;
      openModal('确认表中分组用途', `<div class="cf-hint">表中的“${escapeHtml(result.data.groupColumnLabel || '组别')}”可能指户籍组、小区或本次办理归属。请统一选择一次，只影响这一列；已明确命名的户籍组、小区列分别保留，不需要逐人确认。</div><div class="cf-form-grid">${field('这列数据表示', `<select id="cf-subsidy-group-usage">${root.ResidentLocation.policy.groupUsages.map((def) => `<option value="${def.key}"${def.key === 'business' ? ' selected' : ''}>${def.label}</option>`).join('')}</select>`, true)}</div>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="confirm-subsidy-group-usage">按此用途继续导入</button>' });
      return;
    }
    await subsidyWriteIdentity(identity);
    const latest = ensureCollections(await readFundsDatabase()), imported = result.data, year = (text(imported.fileName).match(/20\d{2}/u) || [new Date().getFullYear()])[0];
    const ledger = model.createFarmlandSubsidyLedger({ year, groupUsage: groupUsage || 'business', villageName: imported.records[0]?.villageName || latest.settings?.villageName || '', records: imported.records }, { personnel: latest.personnel });
    model.assertFarmlandSubsidyYearAvailable(latest.farmlandSubsidyLedgers, ledger.year);
    const associated = model.autoAssociateFarmlandSubsidyResidents(ledger, latest.personnel);
    await backupSubsidyResidentChanges();
    latest.personnel = associated.personnel; latest.farmlandSubsidyLedgers.push(associated.ledger);
    const saved = await api.writeDb(latest); if (!saved?.ok) throw new Error(saved?.error || '补贴导入未保存，请重试');
    state.database = latest;
    try { if (typeof dbState !== 'undefined') dbState = latest; } catch (_error) { /* isolated renderer */ }
    notify(`已导入 ${ledger.records.length} 条补贴记录，自动关联 ${associated.summary.merged} 人；未建档人员可在待新增清单全选添加`);
    state.pendingSubsidyImport = null; closeModal(); state.view = 'subsidies'; renderShell();
  }

  async function exportSubsidyLedger(id) {
    const ledger = findById('farmlandSubsidyLedgers', id); model.assertActiveFarmlandSubsidyLedger(ledger); const validation = model.validateFarmlandSubsidyLedger(ledger); if (!validation.ok) { notify(`请先处理 ${validation.errors.length} 项关联或资料异常后再导出`, 'error'); return subsidyIssueListModal(ledger); }
    const result = await api.exportFarmlandSubsidyWorkbook({ ledger }); if (!result?.ok) { if (!result?.canceled) throw new Error(result?.error || '导出失败'); return; }
    await saveDatabase('已导出地力补贴五张关联表'); notify(`已导出：${result.file.fileName}`);
  }

  function templatePreviewHtml(batch, { interactive = false } = {}) {
    const template = templateFor(batch.templateId || batch.templateKey, batch) || {}; const custom = !template.builtIn; const settings = templatePrintSettings(batch, template); const canEdit = interactive && ['draft', 'prepared'].includes(batch.status);
    const baseHeaders = custom ? ['序号', '姓名', '组别', ...(template.fields || []), '银行卡号', '实发金额', '备注'] : batch.templateKey === 'casual_labor' ? ['序号', '用工日期', '姓名', '用工事项', '工日', '单价', '金额', '银行账号', '备注'] : batch.templateKey === 'public_service' ? ['序号', '姓名', '负责区域', '账号', '金额', '备注'] : ['序号', '姓名', '职务', '元/月', '合计月份', '扣除款', '实发金额', '账号', '备注'];
    const layout = batch.previewLayout || template.previewLayout || {}; const configuredOrder = Array.isArray(layout.order) ? layout.order : []; const hidden = new Set(Array.isArray(layout.hidden) ? layout.hidden : []);
    const orderedBaseHeaders = [...configuredOrder.filter((header) => baseHeaders.includes(header)), ...baseHeaders.filter((header) => !configuredOrder.includes(header))].filter((header) => !hidden.has(header));
    const headers = canEdit ? [...orderedBaseHeaders, '操作'] : orderedBaseHeaders;
    const rowCells = (item, index) => custom ? [index + 1, item.name, item.groupName, ...(template.fields || []).map((fieldName) => item.customData?.[fieldName] || ''), item.bankCard, yuanValue(item.amountCents), item.remark] : batch.templateKey === 'casual_labor' ? [index + 1, item.workDate, item.name, item.workItem, item.quantity, yuanValue(item.unitPriceCents), yuanValue(item.amountCents), item.bankCard, item.remark] : batch.templateKey === 'public_service' ? [index + 1, item.name, item.responsibilityArea, item.bankCard, yuanValue(item.amountCents), item.remark] : [index + 1, item.name, item.role, yuanValue(item.unitPriceCents), item.quantity, yuanValue(item.deductionsCents), yuanValue(item.amountCents), item.bankCard, item.remark];
    const total = model.summarizeDisbursementBatch(batch).totalCents; const paper = settings.paper.toLowerCase(); const perPage = settings.rowsPerPage; const pages = [];
    for (let index = 0; index < batch.items.length; index += perPage) pages.push(batch.items.slice(index, index + perPage));
    if (!pages.length) pages.push([]);
    const padding = `${settings.margins.top}mm ${settings.margins.right}mm ${settings.margins.bottom}mm ${settings.margins.left}mm`;
    return pages.map((items, pageIndex) => { const rows = items.map((item, index) => { const values = rowCells(item, pageIndex * perPage + index); const valueByHeader = new Map(baseHeaders.map((header, cellIndex) => [header, values[cellIndex]])); return `<tr>${orderedBaseHeaders.map((header) => `<td${layout.widths?.[header] ? ` style="width:${Math.max(60, Math.min(360, Number(layout.widths[header]) || 120))}px"` : ''}>${escapeHtml(valueByHeader.get(header) || '')}</td>`).join('')}${canEdit ? `<td class="cf-print-actions"><button data-cf-action="edit-template-preview-item" data-id="${escapeHtml(batch.id)}" data-item-id="${escapeHtml(item.id)}">修改</button><button data-cf-action="delete-template-preview-item" data-id="${escapeHtml(batch.id)}" data-item-id="${escapeHtml(item.id)}">删除</button></td>` : ''}</tr>`; }).join(''); const isLast = pageIndex === pages.length - 1; return `<article class="cf-print-sheet ${paper} ${settings.orientation}" style="padding:${padding}" data-cf-print-page="${pageIndex + 1}"><h1>${escapeHtml(batch.title || template.title || templateLabel(batch.templateKey))}</h1><div class="cf-print-meta"><span>编制单位：${escapeHtml(batch.villageName || '')}</span><span>期间：${escapeHtml(batch.period || '')}</span><span>日期：${escapeHtml(batch.batchDate || '')}</span><span>单位：元</span></div><table><thead><tr>${headers.map((header) => `<th${layout.widths?.[header] ? ` style="width:${Math.max(60, Math.min(360, Number(layout.widths[header]) || 120))}px"` : ''}>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows}${isLast ? `<tr><td colspan="${Math.max(1, headers.length - 3)}">合计</td><td colspan="3">${money(total)}　共 ${batch.items.length} 人</td></tr>` : ''}</tbody></table><div class="cf-print-signers"><span>审批人：${escapeHtml(batch.signers?.approver || '')}</span><span>制表人：${escapeHtml(batch.signers?.maker || '')}</span>${batch.templateKey === 'casual_labor' ? `<span>经办人：${escapeHtml(batch.signers?.handler || '')}</span>` : ''}<span>第 ${pageIndex + 1}/${pages.length} 页</span></div></article>`; }).join('');
  }

  function previewBaseHeaders(batch) {
    const template = templateFor(batch.templateId || batch.templateKey, batch) || {}; const custom = !template.builtIn;
    return custom ? ['序号', '姓名', '组别', ...(template.fields || []), '银行卡号', '实发金额', '备注'] : batch.templateKey === 'casual_labor' ? ['序号', '用工日期', '姓名', '用工事项', '工日', '单价', '金额', '银行账号', '备注'] : batch.templateKey === 'public_service' ? ['序号', '姓名', '负责区域', '账号', '金额', '备注'] : ['序号', '姓名', '职务', '元/月', '合计月份', '扣除款', '实发金额', '账号', '备注'];
  }

  function previewLayoutEditor(batch) {
    if (!['draft', 'prepared'].includes(batch?.status)) throw new Error('该批次已锁定，不能修改版式');
    const layout = batch.previewLayout || {}; const all = previewBaseHeaders(batch); const order = [...(layout.order || []).filter((header) => all.includes(header)), ...all.filter((header) => !(layout.order || []).includes(header))];
    state.modal = { type: 'preview-layout', batchId: batch.id };
    openModal('编辑打印列布局', `<div class="cf-hint">按住每一行左侧的拖动符号可调整列顺序；可修改列宽或暂时隐藏列。不会移动单元格，也不会合并单元格。</div><div id="cf-preview-layout-list">${order.map((header) => `<div class="cf-layout-field" draggable="true" data-cf-layout-field="${escapeHtml(header)}"><span class="cf-layout-drag" title="拖动调整顺序">⋮⋮</span><strong>${escapeHtml(header)}</strong><label>列宽 <input type="number" min="60" max="360" value="${escapeHtml(layout.widths?.[header] || 120)}"></label><label class="cf-check"><input type="checkbox"${checked(!(layout.hidden || []).includes(header))}>显示</label></div>`).join('')}</div>`, { footer: '<button class="btn btn-outline" data-cf-action="return-template-preview">取消</button><button class="btn btn-outline" data-cf-action="reset-preview-layout">恢复当前模板版式</button><button class="btn btn-outline" data-cf-action="save-preview-layout-template">保存到当前模板</button><button class="btn btn-primary" data-cf-action="save-preview-layout-copy">另存为新模板</button>' });
    const list = document.getElementById('cf-preview-layout-list'); let dragging = null;
    list?.querySelectorAll('[data-cf-layout-field]').forEach((row) => { row.addEventListener('dragstart', () => { dragging = row; row.classList.add('dragging'); }); row.addEventListener('dragend', () => { dragging?.classList.remove('dragging'); dragging = null; }); row.addEventListener('dragover', (event) => { event.preventDefault(); }); row.addEventListener('drop', (event) => { event.preventDefault(); if (dragging && dragging !== row) list.insertBefore(dragging, row); }); });
  }

  async function savePreviewLayout(reset = false) {
    const batch = findById('disbursementBatches', state.modal?.batchId); if (!batch) throw new Error('未找到发放批次');
    const layout = reset ? {} : { order: [...document.querySelectorAll('[data-cf-layout-field]')].map((row) => row.dataset.cfLayoutField), hidden: [...document.querySelectorAll('[data-cf-layout-field]')].filter((row) => !row.querySelector('[type="checkbox"]')?.checked).map((row) => row.dataset.cfLayoutField), widths: Object.fromEntries([...document.querySelectorAll('[data-cf-layout-field]')].map((row) => [row.dataset.cfLayoutField, Math.max(60, Math.min(360, Number(row.querySelector('[type="number"]')?.value) || 120))])) };
    const next = { ...structuredClone(batch), previewLayout: layout, updatedAt: new Date().toISOString() }; state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(batch), 1, next); await saveDatabase(reset ? '已恢复当前模板的默认列布局' : '列布局已保存到当前批次'); templatePreviewModal(next);
  }

  function readPreviewLayoutForm() { return { order: [...document.querySelectorAll('[data-cf-layout-field]')].map((row) => row.dataset.cfLayoutField), hidden: [...document.querySelectorAll('[data-cf-layout-field]')].filter((row) => !row.querySelector('[type="checkbox"]')?.checked).map((row) => row.dataset.cfLayoutField), widths: Object.fromEntries([...document.querySelectorAll('[data-cf-layout-field]')].map((row) => [row.dataset.cfLayoutField, Math.max(60, Math.min(360, Number(row.querySelector('[type="number"]')?.value) || 120))])) }; }
  async function savePreviewLayoutTemplate(copy = false) {
    const batch = findById('disbursementBatches', state.modal?.batchId); const current = templateFor(batch?.templateId || batch?.templateKey, batch); if (!batch || !current) throw new Error('未找到对应模板'); const layout = readPreviewLayoutForm();
    if (copy) { const next = model.createDisbursementTemplate({ ...structuredClone(current), id: '', key: '', builtIn: false, name: `${current.name}（版式副本）`, title: `${current.title || current.name}（版式副本）`, previewLayout: layout, createdAt: null, updatedAt: null }); state.database.disbursementTemplates.push(next); await saveDatabase('已另存为新的发放模板'); }
    else { const next = model.normalizeDisbursementTemplate({ ...current, previewLayout: layout }, { id: current.id }); state.database.disbursementTemplates.splice(state.database.disbursementTemplates.indexOf(current), 1, next); await saveDatabase('已保存到当前默认模板'); }
    const nextBatch = { ...structuredClone(batch), previewLayout: layout, updatedAt: new Date().toISOString() }; state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(batch), 1, nextBatch); await saveDatabase(); templatePreviewModal(nextBatch);
  }

  async function templatePreviewModal(batch) {
    return openDisbursementWorkbench(batch.templateSnapshot || templateFor(batch.templateId || batch.templateKey, batch), batch, batch.items, {}, true);
    /* Legacy printer remains available to older record types. */
    const template = templateFor(batch.templateId || batch.templateKey, batch) || {}; const settings = templatePrintSettings(batch, template); const perPage = settings.rowsPerPage; const pages = Math.max(1, Math.ceil((batch.items || []).length / perPage)); const editable = ['draft', 'prepared'].includes(batch.status); const margins = settings.margins;
    state.modal = { type: 'template-preview', batchId: batch.id };
    openModal('打印预览', `<div class="cf-preview-workspace"><aside class="cf-preview-settings"><h4>打印设置</h4><label>纸张<select data-cf-preview-setting="paper"${editable ? '' : ' disabled'}><option value="A5"${selected(settings.paper, 'A5')}>A5</option><option value="A4"${selected(settings.paper, 'A4')}>A4</option></select></label><label>方向<select data-cf-preview-setting="orientation"${editable ? '' : ' disabled'}><option value="portrait"${selected(settings.orientation, 'portrait')}>纵向</option><option value="landscape"${selected(settings.orientation, 'landscape')}>横向</option></select></label><label>每页人数<input type="number" min="1" max="50" value="${escapeHtml(settings.rowsPerPage)}" data-cf-preview-setting="rowsPerPage"${editable ? '' : ' disabled'}></label><label>页面边距<select data-cf-preview-margin-preset${editable ? '' : ' disabled'}><option value="narrow">窄（8 毫米）</option><option value="standard" selected>标准（12 毫米）</option><option value="wide">宽（18 毫米）</option><option value="custom">自定义</option></select></label><div class="cf-margin-grid"><label>上<input type="number" min="0" max="40" value="${escapeHtml(margins.top)}" data-cf-preview-margin="top"${editable ? '' : ' disabled'}></label><label>下<input type="number" min="0" max="40" value="${escapeHtml(margins.bottom)}" data-cf-preview-margin="bottom"${editable ? '' : ' disabled'}></label><label>左<input type="number" min="0" max="40" value="${escapeHtml(margins.left)}" data-cf-preview-margin="left"${editable ? '' : ' disabled'}></label><label>右<input type="number" min="0" max="40" value="${escapeHtml(margins.right)}" data-cf-preview-margin="right"${editable ? '' : ' disabled'}></label></div><dl><div><dt>合计页数</dt><dd>${pages} 页</dd></div></dl><p>${editable ? '调整后会立即保存到当前批次，并自动分页，同步更新预览、导出和打印。' : '该批次已锁定，只可查看打印设置。'}</p>${editable ? '<button class="btn btn-outline" data-cf-action="edit-preview-layout" data-id="' + escapeHtml(batch.id) + '">编辑列布局</button><button class="btn btn-outline" data-cf-action="edit-template-batch" data-id="' + escapeHtml(batch.id) + '">返回编辑表</button>' : ''}</aside><section class="cf-preview-canvas"><div class="cf-hint">这是打印成品预览，使用本批次保存的模板快照与明细数据。${editable ? '可直接修改或删除明细。' : ''}</div><div id="cf-template-preview">${templatePreviewHtml(batch, { interactive: true })}</div></section><aside class="cf-preview-pages"><h4>页面缩略</h4>${Array.from({ length: pages }, (_value, index) => `<button class="cf-preview-page-button" data-cf-preview-page="${index + 1}"><strong>第 ${index + 1} 页</strong><span>${index === pages - 1 ? `含合计 · ${batch.items.length} 人` : `第 ${(index * perPage) + 1}–${Math.min((index + 1) * perPage, batch.items.length)} 人`}</span></button>`).join('')}</aside></div>`, { footer: `<button class="btn btn-outline" data-cf-action="close-modal">关闭</button>${batch.status === 'draft' ? `<button class="btn btn-outline" data-cf-action="prepare-template" data-id="${batch.id}">准备打印</button>` : ''}<button class="btn btn-outline" data-cf-action="preview-template-sync" data-id="${batch.id}">${(globalThis.CommunityWorkModeUi?.text("同步居民资料")??"同步居民资料")}</button><button class="btn btn-outline" data-cf-action="export-template-batch" data-id="${batch.id}">导出 Excel</button><button class="btn btn-outline" data-cf-action="complete-template" data-id="${batch.id}">发放完成</button><button class="btn btn-primary" data-cf-action="print-template">打印</button>` });
  }

  async function printTemplate() { const current = findById('disbursementBatches', state.modal?.batchId); if (!current) return; const template = templateFor(current.templateId || current.templateKey, current) || {}; const settings = templatePrintSettings(current, template); const source = templatePreviewHtml(current); const pageSize = `${settings.paper} ${settings.orientation}`; const popup = root.open('', '_blank'); if (!popup) throw new Error('未能打开打印窗口，请允许本软件打开打印预览'); popup.document.write(`<html><head><title>发放表打印</title><style>body{margin:0;font-family:"Songti SC",serif;color:#000}.cf-print-sheet{box-sizing:border-box;margin:0 auto;page-break-after:always}.cf-print-sheet:last-child{page-break-after:auto}.cf-print-sheet.a5{width:148mm;min-height:210mm}.cf-print-sheet.a4{width:210mm;min-height:297mm}.cf-print-sheet.a5.landscape{width:210mm;min-height:148mm}.cf-print-sheet.a4.landscape{width:297mm;min-height:210mm}.cf-print-sheet h1{text-align:center;font-size:18pt;margin:0 0 8mm}.cf-print-meta,.cf-print-signers{display:flex;justify-content:space-between;gap:8px;margin:4mm 0;font-size:10pt}.cf-print-sheet table{border-collapse:collapse;width:100%;font-size:9pt}.cf-print-sheet th,.cf-print-sheet td{border:1px solid #000;padding:2.2mm 1.5mm;text-align:center;word-break:break-all}@page{size:${pageSize};margin:0}@media print{.cf-print-sheet{margin:0}}</style></head><body>${source}<script>window.onload=()=>window.print()<\/script></body></html>`); popup.document.close(); if (typeof model.markTemplateDisbursementPrinted === 'function') { const next = model.markTemplateDisbursementPrinted(current); state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(current), 1, next); await saveDatabase('已登记打印时间'); } }
  async function updateTemplatePreviewSettings() {
    const batch = findById('disbursementBatches', state.modal?.batchId); if (!batch || !['draft', 'prepared'].includes(batch.status)) throw new Error('该批次已锁定，不能修改打印设置');
    const overlay = document.getElementById('cf-modal-overlay'); const template = templateFor(batch.templateId || batch.templateKey, batch) || {}; const current = templatePrintSettings(batch, template);
    const read = (selector, fallback) => overlay?.querySelector(selector)?.value || fallback;
    const number = (selector, fallback) => { const parsed = Number(read(selector, fallback)); return Math.max(0, Math.min(40, Number.isFinite(parsed) ? parsed : fallback)); };
    const printSettings = {
      paper: read('[data-cf-preview-setting="paper"]', current.paper), orientation: read('[data-cf-preview-setting="orientation"]', current.orientation),
      rowsPerPage: Math.max(1, Math.min(50, Number(read('[data-cf-preview-setting="rowsPerPage"]', current.rowsPerPage)) || current.rowsPerPage)),
      margins: { top: number('[data-cf-preview-margin="top"]', current.margins.top), bottom: number('[data-cf-preview-margin="bottom"]', current.margins.bottom), left: number('[data-cf-preview-margin="left"]', current.margins.left), right: number('[data-cf-preview-margin="right"]', current.margins.right) },
    };
    const next = { ...structuredClone(batch), printSettings, updatedAt: new Date().toISOString() };
    state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(batch), 1, next); await saveDatabase(); templatePreviewModal(next);
  }

  function templateItemValues(row) {
    const customData = Object.fromEntries([...row.querySelectorAll('[data-template-custom-field]')].map((input) => [input.dataset.templateCustomField, input.value]));
    return { personId: itemValue(row, 'personId'), name: itemValue(row, 'name'), idCard: row.dataset.importIdCard, groupName: row.dataset.importGroupName, phone: row.dataset.importPhone, bankName: row.dataset.importBankName, role: itemValue(row, 'role'), responsibilityArea: itemValue(row, 'responsibilityArea'), workDate: itemValue(row, 'workDate'), workItem: itemValue(row, 'workItem'), quantity: itemValue(row, 'quantity'), unitPrice: itemValue(row, 'unitPrice'), deductions: itemValue(row, 'deductions'), bankCard: itemValue(row, 'bankCard'), finalAmount: itemValue(row, 'finalAmount'), adjustmentReason: itemValue(row, 'adjustmentReason'), remark: itemValue(row, 'remark'), customData };
  }

  function editTemplatePreviewItem(batchId, itemId) {
    const batch = findById('disbursementBatches', batchId); const item = batch?.items?.find((entry) => entry.id === itemId); if (!batch || !item || !['draft', 'prepared'].includes(batch.status)) throw new Error('该明细已锁定，不能修改');
    const template = templateFor(batch.templateId || batch.templateKey, batch); state.modal = { type: 'template-preview-item', batchId, itemId };
    openModal(`修改明细 · ${item.name}`, `<form id="cf-preview-item-form"><div id="cf-template-items">${templateItemHtml(batch.templateKey, item, template)}</div><p class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("输入姓名后会自动关联唯一匹配的居民；同名人员请在第一个下拉框中确认。")??"输入姓名后会自动关联唯一匹配的居民；同名人员请在第一个下拉框中确认。")}</p><p id="cf-template-error" class="cf-error" role="alert" style="display:none"></p></form>`, { footer: '<button class="btn btn-outline" data-cf-action="return-template-preview">取消</button><button class="btn btn-primary" data-cf-action="save-template-preview-item">保存修改</button>' });
  }

  async function saveTemplatePreviewItem() {
    const batch = findById('disbursementBatches', state.modal?.batchId); const oldItem = batch?.items?.find((item) => item.id === state.modal?.itemId); const row = document.querySelector('#cf-preview-item-form .cf-template-item'); if (!batch || !oldItem || !row) throw new Error('待修改的明细不存在');
    const nextItem = model.templateItem({ ...oldItem, ...templateItemValues(row) }, state.database.personnel, batch.templateKey, { id: oldItem.id });
    const next = { ...structuredClone(batch), items: batch.items.map((item) => item.id === oldItem.id ? { ...nextItem, createdAt: oldItem.createdAt } : item), status: 'draft', preparedAt: null, printedAt: null, updatedAt: new Date().toISOString() };
    state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(batch), 1, next); await saveDatabase('明细已修改，已重新生成打印预览'); templatePreviewModal(next);
  }

  async function deleteTemplatePreviewItem(batchId, itemId) {
    const batch = findById('disbursementBatches', batchId); if (!batch || !['draft', 'prepared'].includes(batch.status)) throw new Error('该批次已锁定，不能删除'); if (batch.items.length <= 1) throw new Error('发放表至少需要保留一名人员，不能删除最后一条明细');
    const item = batch.items.find((entry) => entry.id === itemId); if (!item || !root.confirm(`确定删除“${item.name}”这条发放明细吗？`)) return;
    const next = { ...structuredClone(batch), items: batch.items.filter((entry) => entry.id !== itemId), status: 'draft', preparedAt: null, printedAt: null, updatedAt: new Date().toISOString() };
    state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(batch), 1, next); await saveDatabase('明细已删除，已重新生成打印预览'); templatePreviewModal(next);
  }
  async function exportTemplateBatch(id) { const batch = findById('disbursementBatches', id); if (batch?.workbenchDraft?.ready === false) throw new Error('草稿尚未填写完整，请先进入编辑表核对后导出'); const result = await api.exportTemplateDisbursementWorkbook({ batch }); if (!result?.ok) { if (!result?.canceled) throw new Error(result?.error || '导出 Excel 失败'); return; } notify(`已导出 Excel：${result.file.fileName}`); }
  function paymentResultModal(batch) {
    if (!batch || !['draft', 'prepared', 'printed', 'partial'].includes(batch.status)) throw new Error('该批次当前不能登记发放结果');
    state.modal = { type: 'template-payment-results', batchId: batch.id, formalizeLegacyTest: legacyContractTestFlag(batch) };
    const rows = (batch.items || []).map((item) => `<tr data-cf-payment-result="${escapeHtml(item.id)}"><td><strong>${escapeHtml(item.name)}</strong><br><span class="text-secondary">${escapeHtml(item.groupName || '未分组')}</span></td><td>${money(item.amountCents || 0)}</td><td>${item.paymentStatus === 'paid' ? '<span class="cf-badge ok">已发放</span>' : `<select name="status"><option value="pending"${selected(item.paymentStatus || 'pending', 'pending')}>待发放</option><option value="paid"${selected(item.paymentStatus, 'paid')}>已发放</option><option value="unpaid"${selected(item.paymentStatus, 'unpaid')}>未发放</option><option value="failed"${selected(item.paymentStatus, 'failed')}>发放失败</option></select>`}</td><td>${item.paymentStatus === 'paid' ? escapeHtml(item.paymentNote || '—') : `<input name="note" value="${escapeHtml(item.paymentNote || '')}" placeholder="失败或未发放原因">`}</td></tr>`).join('');
    openModal('逐人登记发放结果', `${state.modal.formalizeLegacyTest?'<div class="cf-hint">本项目为正式承包费项目，清册保留了旧版测试标记。保存结果时将转为正式记录，并保留变更记录。</div>':''}<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("仅“已发放”人员会写入居民资金记录；未发放、失败或待发放的人员仍留在本批次，后续可继续登记。")??"仅“已发放”人员会写入居民资金记录；未发放、失败或待发放的人员仍留在本批次，后续可继续登记。")}</div>${root.FundsDuplicateReview?.scopeHint(batch, 'disbursementBatches') || ''}${root.FundsDuplicateReview?.historyHtml(batch) || ''}<div class="cf-table-wrap"><table class="cf-table cf-payment-results-table"><thead><tr><th>人员</th><th>本期金额</th><th>结果</th><th>备注</th></tr></thead><tbody>${rows}</tbody></table></div>`, { footer: '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-template-payment-results">保存发放结果</button>' });
  }
  function contractRecipientIssues(batch,plan){
    const unresolved=plan.filter(entry=>['manual','missing'].includes(entry.status));
    if(!batch.contractFeeDistributionBatchId||!unresolved.length)return false;
    closeModal();
    if(state.view!=='contract-fee'){state.view='contract-fee';state.workbookProjectId='';renderShell();}else renderShell();
    root.ContractFeeLedgerUI.openRecipientIssues(batch.contractFeeDistributionBatchId,unresolved[0].itemId);
    notify(`还有 ${unresolved.length}${(globalThis.CommunityWorkModeUi?.text(" 人需要核对居民档案，已定位到编辑表；处理后再确认发放")??" 人需要核对居民档案，已定位到编辑表；处理后再确认发放")}`,'error');return true;
  }
  function assertFormalContractPaymentSource(batch, database = state.database) {
    if (!batch?.contractFeeDistributionBatchId) return null;
    const source = database?.contractFeeDistributionBatches?.find(row => row.id === batch.contractFeeDistributionBatchId && !row.voidedAt);
    const plan = database?.contractFeeDistributionPlans?.find(row => row.id === source?.planId && !row.recycleInfo);
    if (!source || !plan || source.printBatchId && source.printBatchId !== batch.id || batch.contractFeePlanId && batch.contractFeePlanId !== plan.id) throw new Error('项目与发放清册来源已变化，请返回总览重新核对');
    if (source.isTest || plan.isTest) throw new Error('此清册属于测试项目，不能登记为正式发放');
    return { source, plan };
  }
  function legacyContractTestFlag(batch, database = state.database) {
    if (!batch?.isTest || !batch.contractFeeDistributionBatchId) return false;
    try { return Boolean(assertFormalContractPaymentSource(batch, database)); } catch { return false; }
  }
  async function completeDisbursementPayments(id, allPaid) {
    await loadDatabase();
    const batch = findById('disbursementBatches', id);
    if (!batch || batch.recycleInfo) throw new Error('发放清册已不存在或已移入回收站，请重新打开项目');
    assertFormalContractPaymentSource(batch);
    if (batch.contractFeeDistributionBatchId && batch.isTest && !legacyContractTestFlag(batch)) throw new Error('此清册属于测试项目，不能登记为正式发放');
    if (batch.workbenchDraft?.ready === false) throw new Error('发放表尚未填写完整，请先核对明细');
    assertContractFeePrintBatchReady(batch);
    return allPaid ? confirmAllTemplatePayments(batch) : paymentResultModal(batch);
  }
  async function confirmAllTemplatePayments(batch) {
    const allowed = batch?.contractFeeDistributionBatchId ? ['draft', 'prepared', 'printed', 'partial'] : ['printed', 'partial'];
    if (!batch || !allowed.includes(batch.status)) throw new Error('该批次当前不能登记发放结果');
    const remaining = (batch.items || []).filter((item) => item.paymentStatus !== 'paid');
    if (!remaining.length) throw new Error('本批次人员均已登记为已发放');
    const identityPlan=model.disbursementResidentSyncPlan({...batch,items:remaining},state.database.personnel,batch.residentSyncDecisions||{});
    if(contractRecipientIssues(batch,identityPlan))return;
    const totalCents = remaining.reduce((sum, item) => sum + Number(item.amountCents || 0), 0);
    const formalizeLegacyTest = legacyContractTestFlag(batch);
    if (!root.confirm(`${formalizeLegacyTest?'本项目为正式承包费项目，清册保留了旧版测试标记。确认后将转为正式记录，并保留变更记录。\n\n':''}请确认这 ${remaining.length} 人已实际发放，金额合计 ${money(totalCents)}。确认后将全部登记为已发放并写入居民资金记录。`)) return;
    return completeTemplateBatch(batch.id, remaining.map((item) => ({ itemId: item.id, status: 'paid', note: item.paymentNote || '' })), { formalizeLegacyTest });
  }
  async function saveTemplatePaymentResults() {
    if (state.modal?.type !== 'template-payment-results') throw new Error('发放结果页面已变化，请重新打开');
    const batchId = state.modal?.batchId;
    const batch = findById('disbursementBatches', batchId);
    const overlay = document.getElementById('cf-modal-overlay');
    if (!batch || !overlay) throw new Error('未找到发放批次或结果页面，请重新打开');
    const paymentResults = [...overlay.querySelectorAll('[data-cf-payment-result]')].map((row) => {
      const itemId = row.dataset.cfPaymentResult;
      const current = batch.items.find((item) => item.id === itemId);
      return { itemId, status: current?.paymentStatus === 'paid' ? 'paid' : row.querySelector('[name="status"]')?.value, note: current?.paymentStatus === 'paid' ? current.paymentNote || '' : row.querySelector('[name="note"]')?.value || '' };
    });
    const ids = new Set(paymentResults.map((result) => result.itemId));
    if (!paymentResults.length || paymentResults.length !== batch.items.length || ids.size !== paymentResults.length || batch.items.some((item) => !ids.has(item.id)) || paymentResults.some((result) => !['pending', 'paid', 'failed', 'unpaid'].includes(result.status))) throw new Error('发放结果页面不完整，请重新打开后核对');
    if (!paymentResults.some((item) => item.status !== 'pending')) throw new Error('请先选择至少一名人员的发放结果');
    return completeTemplateBatch(batchId, paymentResults, { formalizeLegacyTest: Boolean(state.modal.formalizeLegacyTest) });
  }
  function templateResidentSyncModal(batch, completeAfter = false, paymentResults = null) {
    if (!batch) throw new Error('未找到发放批次');
    const syncBatch = completeAfter && paymentResults ? { ...batch, items: batch.items.filter((item) => item.paymentStatus !== 'paid' && paymentResults.some((entry) => entry.itemId === item.id && entry.status === 'paid')) } : batch;
    const plan = model.disbursementResidentSyncPlan(syncBatch, state.database.personnel, batch.residentSyncDecisions || {});
    state.modal = { type: 'template-resident-sync', batchId: batch.id, completeAfter, paymentResults };
    const rows = plan.map((entry) => { const person = entry.person; const choices = (entry.candidates || []).map((candidate) => `<option value="${escapeHtml(candidate.personId)}"${selected(candidate.personId, entry.personId)}>${escapeHtml(model.personName(candidate.person))} · ${escapeHtml(model.personGroup(candidate.person) || '未分组')}</option>`).join(''); const differentCard = person && entry.item.bankCard && model.defaultBankCard(person) && model.defaultBankCard(person) !== model.normalizeBankCard(entry.item.bankCard); const personChoice = person ? `已关联：${escapeHtml(model.personName(person) || '')}` : (entry.status === 'create' ? '<strong>将新增居民档案</strong><br><span class="text-secondary">身份证号待补充，不影响本次发放</span>' : `<select name="personId"><option value="">${(globalThis.CommunityWorkModeUi?.text("请选择居民")??"请选择居民")}</option>${choices}${entry.item.name ? '<option value="__new__">新增居民档案（身份证可后续补充）</option>' : ''}</select>`); const cardChoice = differentCard ? `<select name="bankCardDecision"><option value="">请选择银行卡处理方式</option><option value="once"${selected(entry.bankCardDecision, 'once')}>仅本次使用，不写入档案</option><option value="add"${selected(entry.bankCardDecision, 'add')}>新增为备用卡（推荐）</option><option value="default"${selected(entry.bankCardDecision, 'default')}>设为默认收款卡</option></select>` : (entry.item.bankCard ? '无冲突，发放完成后写入档案' : '本次无银行卡'); return `<tr data-template-resident-sync="${escapeHtml(entry.itemId)}"><td><strong>${escapeHtml(entry.item.name)}</strong><br><span class="text-secondary">${escapeHtml(entry.item.groupName || '未分组')}</span></td><td>${escapeHtml(entry.item.idCard || '未填写')}<br>${escapeHtml(entry.item.phone || '—')}</td><td>${escapeHtml(entry.item.bankCard || '—')}<br>${escapeHtml(entry.item.bankName || '—')}</td><td>${escapeHtml(entry.reason || (differentCard ? '银行卡与默认卡不同' : '资料已核对'))}</td><td>${personChoice}<br>${cardChoice}</td></tr>`; }).join('');
    openModal('发放完成前的居民资料核对', `<div class="cf-hint">${(globalThis.CommunityWorkModeUi?.text("此处只核对和保存确认选择，尚不会改动居民档案。只有本批次点击“发放完成”后，银行卡、资料来源和个人资金记录才会正式写入。")??"此处只核对和保存确认选择，尚不会改动居民档案。只有本批次点击“发放完成”后，银行卡、资料来源和个人资金记录才会正式写入。")}</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>本次收款人</th><th>证件 / 手机号</th><th>银行卡 / 开户行</th><th>处理说明</th><th>确认方式</th></tr></thead><tbody>${rows}</tbody></table></div>`, { footer: `<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="confirm-template-resident-sync">${completeAfter ? '确认并发放完成' : '保存核对结果'}</button>` });
  }
  async function completeTemplateBatch(id, paymentResults = null, { formalizeLegacyTest = false } = {}) {
    const current = findById('disbursementBatches', id);
    if (!current) throw new Error('未找到发放批次');
    assertFormalContractPaymentSource(current);
    if (!paymentResults) return paymentResultModal(current);
    const resolutions = current.residentSyncDecisions || {};
    const newlyPaid = current.items.filter((item) => item.paymentStatus !== 'paid' && paymentResults.some((entry) => entry.itemId === item.id && entry.status === 'paid'));
    const plan = model.disbursementResidentSyncPlan({ ...current, items: newlyPaid }, state.database.personnel, resolutions);
    if (plan.some((entry) => ['manual', 'missing'].includes(entry.status))) {if(contractRecipientIssues(current,plan))return;return templateResidentSyncModal(current, true, paymentResults);}
    if (current.contractFeeDistributionBatchId && current.isTest && (!formalizeLegacyTest || !legacyContractTestFlag(current))) throw new Error('请从本组完成发放入口确认清册性质后重试');
    const correctionAuth = formalizeLegacyTest ? await api.getLocalAuthStatus() : null;
    const operator = text(correctionAuth?.account?.name || correctionAuth?.account?.id);
    const saved = await registerPaymentAttempts([{ collection: 'disbursementBatches', batch: current, results: paymentResults, formalizeLegacyTest }], (latest, [request]) => {
      assertFormalContractPaymentSource(request.batch, latest);
      let paymentBatch = request.batch;
      if (formalizeLegacyTest) {
        if (!legacyContractTestFlag(paymentBatch, latest)) throw new Error('项目或清册性质已变化，请重新核对后确认');
        const source = latest.contractFeeDistributionBatches.find(row => row.id === paymentBatch.contractFeeDistributionBatchId);
        paymentBatch = { ...structuredClone(paymentBatch), isTest: false, testFlagCorrections: [...(paymentBatch.testFlagCorrections || []), { previousIsTest: true, isTest: false, planId: source.planId, sourceBatchId: source.id, operator, confirmedAt: new Date().toISOString(), reason: '正式承包费项目完成发放时，确认清除旧版清册测试标记' }] };
        if (paymentBatch.workbenchDraft) paymentBatch.workbenchDraft.isTest = false;
      }
      const result = model.completeTemplateDisbursementBatch(paymentBatch, { personnel: latest.personnel, resolutions: paymentBatch.residentSyncDecisions || {}, paymentResults });
      latest.personnel = result.personnel;
      latest.residentOperationLog.unshift(...result.operationEntries);
      latest.disbursementBatches.splice(latest.disbursementBatches.indexOf(request.batch), 1, result.batch);
      if (result.batch.contractFeeDistributionBatchId) {
        const source = latest.contractFeeDistributionBatches.find((batch) => batch.id === result.batch.contractFeeDistributionBatchId);
        if (source) latest.contractFeeDistributionBatches.splice(latest.contractFeeDistributionBatches.indexOf(source), 1, syncContractFeeDistributionBatchFromPrintBatch(source, result.batch));
      }
    });
    if (saved) {
      notify(findById('disbursementBatches', id).status === 'completed' ? (globalThis.CommunityWorkModeUi?.text("本批次已全部发放，并写入居民资金记录")??"本批次已全部发放，并写入居民资金记录") : '逐人结果已保存，未发放人员留待继续办理');
      closeModal(); renderShell();
      if(current.contractFeeDistributionBatchId&&state.view==='contract-fee')root.ContractFeeLedgerUI.openPaymentResult(current.contractFeeDistributionBatchId);
    }
  }

  async function confirmTemplateResidentSync() {
    const current = findById('disbursementBatches', state.modal?.batchId); const completeAfter = Boolean(state.modal?.completeAfter); const paymentResults = state.modal?.paymentResults; const resolutions = {};
    document.querySelectorAll('[data-template-resident-sync]').forEach((row) => { const personId = row.querySelector('[name="personId"]')?.value; const bankCardDecision = row.querySelector('[name="bankCardDecision"]')?.value; if (personId || bankCardDecision) resolutions[row.dataset.templateResidentSync] = { personId, bankCardDecision }; });
    const next = { ...current, residentSyncDecisions: { ...(current.residentSyncDecisions || {}), ...resolutions }, updatedAt: new Date().toISOString() }; state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(current), 1, next); await saveDatabase('已保存居民资料核对结果，发放完成后才会正式同步');
    if (completeAfter) return completeTemplateBatch(next.id, paymentResults);
    closeModal(); renderShell();
  }

  function disbursementBatchModal(batch = null, draft = null) {
    const categories = state.database.disbursementCategories.filter((item) => item.active !== false);
    const people = state.database.personnel.map((person) => `<option value="${escapeHtml(model.personId(person))}">${escapeHtml(model.personName(person))} · ${escapeHtml(model.personGroup(person) || '未分组')}</option>`).join('');
    const initial = batch || draft;
    state.modal = { type: 'disbursement-batch', attachments: [...(initial?.attachments || [])] };
    const itemRow = (item = {}) => `<div class="cf-form-grid cf-disbursement-item" data-import-id-card="${escapeHtml(item.idCard || '')}" data-import-group-name="${escapeHtml(item.groupName || '')}" data-import-phone="${escapeHtml(item.phone || '')}" data-import-bank-name="${escapeHtml(item.bankName || '')}"><select name="personId"><option value="">临时收款人（请填写姓名）</option>${state.database.personnel.map((person) => `<option value="${escapeHtml(model.personId(person))}"${selected(model.personId(person), item.personId)}>${escapeHtml(model.personName(person))} · ${escapeHtml(model.personGroup(person) || '未分组')}</option>`).join('')}</select><input name="name" value="${escapeHtml(item.name || '')}" placeholder="临时收款人姓名"><input name="bankCard" value="${escapeHtml(item.bankCard || '')}" placeholder="银行卡号"><input name="amount" type="number" min="0" step="0.01" value="${item.amountCents !== undefined ? yuanValue(item.amountCents) : ''}" placeholder="金额（元）"></div>`;
    const sourceKeys = sourceColumnKeys(batch?.importSource?.columns || []);
    const historicalRows = batch?.importSource?.kind === 'historical-excel' ? `<div class="cf-field full"><label>原表明细 · ${escapeHtml(batch.importSource.fileName)} / ${escapeHtml(batch.importSource.sheetName)}</label>${batch.importSource.originalId ? `<div><button type="button" class="btn btn-outline" data-cf-action="open-historical-original" data-id="${escapeHtml(batch.id)}">打开已归档原表</button></div>` : ''}<div class="cf-table-wrap cf-paid-history-table"><table class="cf-table"><thead><tr><th>原表行</th>${sourceKeys.map((key) => `<th>${escapeHtml(key)}</th>`).join('')}</tr></thead><tbody>${batch.items.map((item) => `<tr><td>${item.sourceRowNumber || '—'}</td>${sourceKeys.map((key) => `<td>${escapeHtml(item.originalData?.[key] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>` : '';
    openModal(batch ? '查看发放批次' : '新建发放批次', `<form id="cf-disbursement-form" class="cf-form-grid" data-id="${escapeHtml(batch?.id || '')}">
      ${field('资金类别 *', `<select name="categoryId">${categories.map((item) => `<option value="${item.id}"${selected(item.id, initial?.categoryId)}>${escapeHtml(item.name)}</option>`).join('')}</select>`)}
      ${field('发放期间 *', `<input name="period" value="${escapeHtml(initial ? initial.period : `${new Date().getFullYear()} 年 ${new Date().getMonth() + 1} 月`)}" placeholder="例如：2026 年 9 月">`)}
      ${field('实际发放日期', `<input name="batchDate" type="date" value="${escapeHtml(initial?.batchDate || today())}">`)}
      ${field('关联合同（仅承包费可选）', `<select name="contractId"><option value="">不关联合同</option>${state.database.resourceContracts.map((item) => `<option value="${item.id}"${selected(item.id, initial?.contractId)}>${escapeHtml(item.name)}</option>`).join('')}</select>`)}
      ${field('备注', `<textarea name="notes">${escapeHtml(batch?.notes || '')}</textarea>`, true)}
      ${batch ? '' : field('测试批次', '<label class="cf-check"><input type="checkbox" name="isTest">仅用于测试，后续可在回收站整批清理</label>', true)}
      ${field('可选附件', '<div><button type="button" class="btn btn-outline" data-cf-action="add-attachments">选择附件</button><div id="cf-attachment-list" class="cf-row-actions" style="margin-top:8px">' + attachmentListHtml(state.modal.attachments) + '</div></div>', true)}
      ${batch ? '' : field('直接登记为已发放', '<label class="cf-check"><input type="checkbox" name="directPaid">临时、小额事项直接完成</label>', true)}
      ${batch ? '' : field('直接发放经办说明', '<input name="directPaymentReason" placeholder="直接登记已发放时必填">', true)}
      <div class="cf-field full"><label>收款明细 *</label><div class="cf-row-actions" style="margin-bottom:8px">${batch ? '' : '<button type="button" class="btn btn-outline" data-cf-action="add-disbursement-item">＋ 添加收款人</button><button type="button" class="btn btn-outline" data-cf-action="import-disbursement-excel">从 Excel 导入</button>'}</div><div id="cf-disbursement-items">${(initial?.items || [{}]).map(itemRow).join('')}</div>${batch ? '' : '<p class="cf-hint">优先选择居民档案；未选择居民时可填写临时收款人。Excel 导入后可继续手工修改。选择居民会自动使用其默认银行卡。</p>'}<p id="cf-disbursement-error" class="cf-error" role="alert" style="display:none;margin:8px 0 0"></p></div>${historicalRows}
    </form>`, { footer: batch ? '<button class="btn btn-outline" data-cf-action="close-modal">关闭</button>' : '<button class="btn btn-outline" data-cf-action="close-modal">取消</button><button class="btn btn-primary" data-cf-action="save-disbursement">保存批次</button>' });
  }

  function appendDisbursementItem(item = {}) {
    const target = document.getElementById('cf-disbursement-items'); if (!target) return;
    const options = state.database.personnel.map((person) => `<option value="${escapeHtml(model.personId(person))}">${escapeHtml(model.personName(person))} · ${escapeHtml(model.personGroup(person) || '未分组')}</option>`).join('');
    target.insertAdjacentHTML('beforeend', `<div class="cf-form-grid cf-disbursement-item" data-import-id-card="${escapeHtml(item.idCard || '')}" data-import-group-name="${escapeHtml(item.groupName || '')}" data-import-phone="${escapeHtml(item.phone || '')}" data-import-bank-name="${escapeHtml(item.bankName || '')}"><select name="personId"><option value="">临时收款人（请填写姓名）</option>${options}</select><input name="name" value="${escapeHtml(item.name || '')}" placeholder="临时收款人姓名"><input name="bankCard" value="${escapeHtml(item.bankCard || '')}" placeholder="银行卡号"><input name="amount" type="number" min="0" step="0.01" value="${escapeHtml(item.amount || '')}" placeholder="金额（元）"></div>`);
  }

  async function saveDisbursementBatch() {
    const form = document.getElementById('cf-disbursement-form');
    const errorTarget = document.getElementById('cf-disbursement-error');
    const button = document.querySelector('[data-cf-action="save-disbursement"]');
    if (errorTarget) { errorTarget.textContent = ''; errorTarget.style.display = 'none'; }
    try {
      if (!form) throw new Error('发放批次表单未加载完成，请关闭后重新新建批次');
      const values = Object.fromEntries(new FormData(form).entries());
      const category = state.database.disbursementCategories.find((item) => item.id === values.categoryId);
      const items = [...form.querySelectorAll('.cf-disbursement-item')].map((row) => ({ personId: row.querySelector('[name="personId"]').value, name: row.querySelector('[name="name"]').value, groupName: row.dataset.importGroupName, idCard: row.dataset.importIdCard, phone: row.dataset.importPhone, bankName: row.dataset.importBankName, bankCard: row.querySelector('[name="bankCard"]').value, amount: row.querySelector('[name="amount"]').value })).filter((item) => item.personId || item.name || item.amount);
      if (!items.length) throw new Error('请至少填写一名收款人和金额');
      button?.setAttribute('disabled', 'disabled'); if (button) button.textContent = '正在保存…';
      const batch = model.createDisbursementBatch({ ...values, categoryName: category?.name, items, attachments: state.modal?.attachments || [], directPaid: values.directPaid === 'on' }, { personnel: state.database.personnel });
      if (batch.status === 'completed') {
        const saved = await registerPaymentAttempts([{ collection: 'disbursementBatches', batch, isNew: true, results: batch.items.map((item) => ({ itemId: item.id, status: 'paid' })) }], (latest) => {
          if (!latest.disbursementCategories.some((item) => item.id === batch.categoryId && item.active !== false && !item.deletedAt)) throw new Error('资金类别已变化，请重新核对');
          latest.disbursementBatches.push(batch);
        });
        if (!saved) { button?.removeAttribute('disabled'); if (button) button.textContent = '保存批次'; return; }
        notify('发放批次已保存');
      } else { state.database.disbursementBatches.push(batch); await saveDatabase('发放批次已保存'); }
      closeModal(); state.view = 'general-batches'; state.batchListStatus = 'unfinished'; renderShell();
    } catch (error) {
      if (errorTarget) { errorTarget.textContent = error?.message || '保存批次失败'; errorTarget.style.display = 'block'; }
      else notify(error?.message || '保存批次失败', 'error');
      button?.removeAttribute('disabled'); if (button) button.textContent = '保存批次';
    }
  }

  async function reviewDisbursement(id) { const current = findById('disbursementBatches', id); const next = model.reviewDisbursementBatch(current); state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(current), 1, next); await saveDatabase('批次已审核'); renderShell(); }
  async function payDisbursement(id) { return completeTemplateBatch(id); }
  async function copyDisbursementBatch(id) {
    const current = findById('disbursementBatches', id);
    if (!current) throw new Error('未找到可复用的发放批次');
    const sourceCategory = (current.categoryId && findById('disbursementCategories', current.categoryId)) || state.database.disbursementCategories.find((category) => category.name === current.categoryName);
    if (sourceCategory && (sourceCategory.active === false || sourceCategory.deletedAt)) throw new Error('该发放类别已停用或删除，不能再建立新批次');
    let next = model.copyDisbursementBatch(current, state.database.personnel);
    if (!next.templateKey) {
      const templates = sourceCategory ? templatesForCategory(sourceCategory) : [];
      const template = templates.find((item) => item.id === sourceCategory.defaultTemplateId) || templates[0];
      if (!template) throw new Error('该类别尚未配置可用模板，请先在“模板与设置”中添加模板');
      if (!root.DisbursementWorkbenchModel) await new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = '../shared/disbursement-workbench-model.js'; script.onload = resolve; script.onerror = () => reject(new Error('发放编辑器加载失败，请重试')); document.head.appendChild(script); });
      const W = root.DisbursementWorkbenchModel;
      const recurring = categoryEntryMode(sourceCategory) === 'recurring';
      const rows = W.reuse(current, template, state.database.personnel, model, { preserveAmounts: recurring, history: state.database.disbursementBatches }).map((row, index) => {
        if (!recurring) return row;
        const amount = model.centsToYuan(current.items[index].amountCents || 0);
        const templateKind = template.workbenchKind || template.key;
        if (templateKind === 'position_salary' && (!row.quantity || !row.unitPrice)) return { ...row, quantity: 1, unitPrice: amount, deductions: 0, finalAmount: amount };
        if (templateKind === 'public_service' && !row.unitPrice) return { ...row, unitPrice: amount, finalAmount: amount };
        return row;
      });
      return openDisbursementWorkbench(template, null, rows, sourceCategory, false, '');
    }
    if (next.templateKey) {
      if (!root.DisbursementWorkbenchModel) await new Promise((resolve,reject) => { const script=document.createElement('script'); script.src='../shared/disbursement-workbench-model.js'; script.onload=resolve; script.onerror=() => reject(new Error('编辑器加载失败')); document.head.appendChild(script); });
      const W=root.DisbursementWorkbenchModel, template=templateFor(next.templateId || next.templateKey, next);
      const draft={...next,period:'',approver:next.signers?.approver || '',maker:next.signers?.maker || '',handler:next.signers?.handler || '',visualLayout:W.layout(next.visualLayout || template.visualLayout),rows:W.reuse(current,template,state.database.personnel,model,{history:state.database.disbursementBatches}).map((r) => ({...r,id:root.crypto.randomUUID()}))};
      next=W.build(draft,next,template,state.database.personnel,model);
    }
    state.database.disbursementBatches.push(next);
    try { await saveDatabase('已创建本期草稿，请填写期间和本期标准'); } catch(error) { state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(next),1); throw error; }
    renderShell(); return next.templateKey ? templateBatchModal(next.templateKey,next,next.templateId,true) : disbursementBatchModal(next);
  }
  function setResidentBatchHistoryVisible(batch, visible) {
    const recordIds = new Set((batch.items || []).map((item) => text(item.id)));
    for (const person of state.database.personnel || []) {
      for (const collection of ['disbursementHistory', 'importSources']) {
        for (const entry of person[collection] || []) {
          if (text(entry.batchId) !== text(batch.id) || !recordIds.has(text(entry.recordId))) continue;
          if (!visible && entry.paymentStatus !== 'cancelled') {
            entry.statusBeforeRecycle = entry.paymentStatus || 'paid';
            entry.paymentStatus = 'cancelled';
          } else if (visible && entry.paymentStatus === 'cancelled' && entry.statusBeforeRecycle) {
            entry.paymentStatus = entry.statusBeforeRecycle;
            delete entry.statusBeforeRecycle;
          }
        }
      }
    }
  }
  async function recycleDisbursementBatch(id) {
    const current = findById('disbursementBatches', id);
    if (!current) throw new Error('未找到发放批次');
    const summary = model.summarizeDisbursementBatch(current);
    if (!root.confirm(`确定将“${current.categoryName || templateLabel(current.templateKey)}（${current.period}）”移入回收站吗？\n共 ${summary.recipientCount} 人，${money(summary.totalCents)}。关联的居民资金记录也将暂停显示；恢复批次后会恢复。`)) return;
    const recycled = model.recycleDisbursementBatch(current);
    setResidentBatchHistoryVisible(current, false);
    state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(current), 1);
    state.database.disbursementRecycleBin.push(recycled);
    await saveDatabase('发放批次已移入回收站，可随时恢复');
    if (state.historyBatchId === id) state.historyBatchId = '';
    renderShell();
  }
  async function restoreDisbursementBatch(id) {
    const current = findById('disbursementRecycleBin', id);
    if (!current) throw new Error('未找到回收站批次');
    const category = current.categoryId && findById('disbursementCategories', current.categoryId);
    if (current.status !== 'completed' && category && (category.active === false || category.deletedAt)) throw new Error('该类别已停用或删除，不能恢复未完成批次');
    const restored = model.restoreDisbursementBatch(current);
    setResidentBatchHistoryVisible(restored, true);
    state.database.disbursementRecycleBin.splice(state.database.disbursementRecycleBin.indexOf(current), 1);
    state.database.disbursementBatches.push(restored);
    await saveDatabase('发放批次已恢复');
    renderShell();
  }
  async function purgeDisbursementBatch(id) { const current = findById('disbursementRecycleBin', id); if (!current) throw new Error('未找到回收站批次'); const summary = model.summarizeDisbursementBatch(current); if (!root.confirm(`彻底清除“${current.categoryName || templateLabel(current.templateKey)}（${current.period}）”吗？\n共 ${summary.recipientCount} 人，${money(summary.totalCents)}。此操作不能恢复。`)) return; state.database.disbursementRecycleBin.splice(state.database.disbursementRecycleBin.indexOf(current), 1); await saveDatabase('已彻底清除该发放批次'); renderShell(); }

  async function saveReimburse() {
    const advance = findById('contractFeeAdvances', state.modal.advanceId);
    const updated = model.reimburseAdvance(advance, document.getElementById('cf-reimburse-date').value);
    state.database.contractFeeAdvances.splice(state.database.contractFeeAdvances.indexOf(advance), 1, updated);
    await saveDatabase('垫付款已登记归还'); closeModal(); renderShell();
  }

  async function handleAction(action, element) {
    if (homeOnly && action !== 'toggle-funds-summary') await loadDatabase();
    if(action==='save-plan-recycle')return savePlanRecycle();
    if(action==='plan-recycle-bin'){await loadDatabase();return planRecycleBinModal();}
    if(action==='restore-plan')return planRecycleDialog(element.dataset.id,true);
    if (action === 'template-editor-tab') return switchTemplateEditorTab(element.dataset.tab);
    if (action === 'close-modal') { rememberPaidReview(); return closeModal(); }
    if (action === 'open-management-category') { state.managementCategoryId = element.dataset.id; state.view = 'management-category'; state.disbursementQuery = ''; state.disbursementPage = 1; return renderShell(); }
    if (action === 'open-settings-category') { state.settingsCategoryId = element.dataset.id; state.view = 'settings-category'; return renderShell(); }
    if (action === 'category-history') { state.historyCategory = state.managementCategoryId; state.historyYear = ''; state.historyStatus = ''; state.historyBatchId = ''; state.disbursementQuery = ''; state.disbursementPage = 1; state.view = 'all'; return renderShell(); }
    if (action === 'configure-category-template') { state.settingsCategoryId = state.managementCategoryId; state.view = 'settings-category'; return renderShell(); }
    if (action === 'new-category-batch') return templateChooserModal();
    if (action === 'import-category-excel') return importDisbursementExcel();
    if (action === 'historical-import-queue') { rememberPaidReview(); await root.FundsWorkbookUI?.flush(); return historicalQueueModal(); }
    if (action === 'scan-historical-files') return scanHistoricalFiles('files');
    if (action === 'scan-historical-folder') return scanHistoricalFiles('folder');
    if (action === 'review-historical-file') return reviewHistoricalFile(element.dataset.id);
    if (action === 'open-historical-original') return historicalRequest('open-original', { batchId: element.dataset.id });
    if (action === 'reuse-category-batch') { const category = managementCategoryFor(state.managementCategoryId); const source = category && categoryBatches(category, 'completed').sort((a, b) => text(b.completedAt || b.batchDate).localeCompare(text(a.completedAt || a.batchDate)))[0]; if (!source) throw new Error('当前类别尚无可复用的已完成批次'); return copyDisbursementBatch(source.id); }
    if (['choose-disbursement-type','choose-disbursement-import-type'].includes(action)) {
      await root.FundsWorkbookUI?.flush();
      if(state.view!=='workbooks'){await loadDatabase();state.view='workbooks';state.workbookProjectId='';renderShell();}
      await state.workbookMount;
      return root.FundsWorkbookUI?.start(action==='choose-disbursement-import-type');
    }
    if (action === 'new-contract-fee-project') return openContractFeeEntry(false);
    if (action === 'import-contract-fee-project') return openContractFeeEntry(true);
    if (action === 'new-general-disbursement') return templateChooserModal();
    if (action === 'import-general-disbursement') return importDisbursementExcel();
    if (action === 'new-subsidy-from-entry') { closeModal(); state.view = 'subsidies'; renderShell(); return subsidyLedgerModal(); }
    if (action === 'import-subsidy-from-entry') { closeModal(); state.view = 'subsidies'; renderShell(); return importSubsidyLedger(); }
    if (action === 'open-contract-fee-distribution') { state.view = 'contract-fee'; return renderShell(); }
    if (action === 'query-contract-fee') { state.contractFeeQuery = document.getElementById('cf-contract-fee-query')?.value || ''; return renderShell(); }
    if (action === 'clear-contract-fee-query') { state.contractFeeQuery = ''; return renderShell(); }
    if (action === 'new-contract-fee-plan') return contractFeePlanModal();
    if (action === 'edit-contract-fee-plan') return contractFeePlanModal(contractFeeDistributionPlanFor(element.dataset.id));
    if (action === 'copy-contract-fee-plan') { const source = contractFeeDistributionPlanFor(element.dataset.id); if (!source) throw new Error('未找到承包费年度方案'); const year = root.prompt('复制到的年度', String(Number(source.year) + 1)); if (!text(year)) return; const copied = model.copyContractFeeDistributionPlan(source, { year }); state.database.contractFeeDistributionPlans.push(copied); await saveDatabase(`已复制 ${year} 年承包费年度方案，请核对人员和数据`); state.view = 'contract-fee'; return renderShell(); }
    if (action === 'add-contract-fee-plan-group') return appendContractFeePlanGroup();
    if (action === 'remove-contract-fee-plan-group') return element.closest('.cf-contract-plan-group')?.remove();
    if (action === 'save-contract-fee-plan') return saveContractFeePlan();
    if (action === 'open-contract-fee-roster') return contractFeeRosterModal(element.dataset.planId, element.dataset.groupId);
    if (action === 'add-contract-fee-recipient') return appendContractFeeRecipient();
    if (action === 'remove-contract-fee-recipient') return element.closest('.cf-contract-fee-recipient')?.remove();
    if (action === 'save-contract-fee-roster') return saveContractFeeRoster();
    if (action === 'import-contract-fee-distribution') { const current = state.modal?.type === 'contract-fee-roster' ? state.modal : null; return current ? importContractFeeDistributionExcel(current.planId, current.groupId) : contractFeeImportPlanPicker(); }
    if (action === 'choose-contract-fee-distribution-excel') return chooseContractFeeDistributionExcel();
    if (action === 'new-contract-fee-distribution-batch') return createContractFeeDistributionBatch(element.dataset.id);
    if (action === 'open-contract-fee-distribution-batch') return openContractFeeDistributionBatch(element.dataset.id);
    if (action === 'apply-contract-fee-batch-to-plan') return applyContractFeeBatchToPlan(element.dataset.id);
    if (action === 'manage-categories') return categoryModal();
    if (action === 'manage-templates') return templateManagementModal();
    if (action === 'new-template') return templateEditorModal();
    if (action === 'copy-template') { const source = findById('disbursementTemplates', element.dataset.id); return templateEditorModal({ ...structuredClone(source), id: '', key: '', builtIn: false, name: `${source.name}（副本）`, title: `${source.title || source.name}（副本）`, createdAt: null, updatedAt: null }); }
    if (action === 'edit-template') return templateEditorModal(findById('disbursementTemplates', element.dataset.id));
    if (action === 'delete-template') return setTemplateActive(element.dataset.id, false);
    if (action === 'restore-template') return setTemplateActive(element.dataset.id, true);
    if (action === 'reset-template') return resetTemplate(element.dataset.id);
    if (action === 'editor-column-add' || action === 'print-column-add') { const form = document.getElementById('cf-template-editor-form'); const input = form?.querySelector(action === 'editor-column-add' ? '[data-new-editor-column]' : '[data-new-print-column]'); return addTemplateColumn(form, input, action === 'editor-column-add' && form.querySelector('[data-new-editor-type]')?.value === 'number'); }
    if (action === 'metadata-field-add') { const form = document.getElementById('cf-template-editor-form'); const input = form?.querySelector('[data-new-metadata-label]'); const label = text(input?.value); if (!label) throw new Error('请填写新填写项名称'); if ([...form.querySelectorAll('[data-metadata-label]')].some((entry) => text(entry.value) === label)) throw new Error('已有同名填写项'); form.querySelector('[data-metadata-field-list]').insertAdjacentHTML('beforeend', metadataFieldRow({ key: `custom:${root.crypto.randomUUID()}`, label })); input.value = ''; return; }
    if (action === 'metadata-field-remove') { element.closest('[data-metadata-field-row]')?.remove(); return; }
    if (action === 'metadata-field-up' || action === 'metadata-field-down') { const row = element.closest('[data-metadata-field-row]'); const sibling = action === 'metadata-field-up' ? row?.previousElementSibling : row?.nextElementSibling; if (row && sibling) action === 'metadata-field-up' ? sibling.before(row) : sibling.after(row); return; }
    if (action === 'editor-column-remove') { const row = element.closest('[data-editor-column-row]'); if (['name', 'finalAmount'].includes(row?.dataset.key)) throw new Error('姓名和实发金额为办理必填字段'); const form = document.getElementById('cf-template-editor-form'); [...form.querySelectorAll('[data-print-column-row]')].filter((entry) => entry.dataset.key === row?.dataset.key).forEach((entry) => entry.remove()); row?.remove(); return; }
    if (action === 'editor-column-up' || action === 'editor-column-down') { const row = element.closest('[data-editor-column-row]'); const sibling = action === 'editor-column-up' ? row?.previousElementSibling : row?.nextElementSibling; if (row && sibling) action === 'editor-column-up' ? sibling.before(row) : sibling.after(row); return; }
    if (action === 'print-column-remove') { element.closest('[data-print-column-row]')?.remove(); return; }
    if (action === 'print-column-up' || action === 'print-column-down') { const row = element.closest('[data-print-column-row]'); const sibling = action === 'print-column-up' ? row?.previousElementSibling : row?.nextElementSibling; if (row && sibling) action === 'print-column-up' ? sibling.before(row) : sibling.after(row); return; }
    if (action === 'save-template') return saveTemplate();
    if (action === 'save-category') return saveCategory();
    if (action === 'edit-category') return categoryEditorModal(findById('disbursementCategories', element.dataset.id));
    if (action === 'save-category-edit') return saveCategoryEdit();
    if (action === 'toggle-category') return setCategoryActive(element.dataset.id);
    if (action === 'delete-category') return deleteCategory(element.dataset.id);
    if (action === 'manage-subsidies') { state.view = 'subsidies'; return renderShell(); }
    if (action === 'new-profile') return profileModal();
    if (action === 'edit-profile') return profileModal(profileFor(element.dataset.id));
    if (action === 'save-profile') return saveProfile();
    if (action === 'import-profiles') return importProfiles();
    if (action === 'new-disbursement-batch') return disbursementTypeChooserModal('new');
    if (action === 'import-disbursement-excel') return importDisbursementExcel();
    if (action === 'confirm-disbursement-mapping') return confirmDisbursementMapping();
    if (action === 'preview-paid-sheet') return showPaidImportSheet(Number(element.dataset.sheetIndex));
    if (action === 'open-historical-import-batch') {
      closeModal();
      return openHistory({ batchId: element.dataset.id, collection: 'disbursementBatches', year: '' });
    }
    if (action === 'map-disbursement-sheet') return mapDisbursementSheet(Number(element.dataset.sheetIndex));
    if (action === 'return-paid-import-review') return paidImportReviewModal();
    if (action === 'confirm-paid-excel-import') {
      if (element.disabled) return;
      const overlay = element.closest('#cf-modal-overlay');
      if (overlay.inert) return;
      rememberPaidReview();
      overlay.inert = true;
      try { return await confirmPaidExcelImport(); }
      finally { overlay.inert = false; }
    }
    if (action === 'continue-import-as-draft') return continueImportAsDraft();
    if (action === 'new-template-batch') return element.dataset.template === 'contract_fee' && state.view !== 'management-category' ? openContractFeeEntry(false) : templateBatchModal(element.dataset.template, null, element.dataset.templateId);
    if (action === 'add-template-item') return addTemplateItem();
    if (action === 'save-template-batch') return saveTemplateBatch();
    if (action === 'view-template-batch') { const current = findById('disbursementBatches', element.dataset.id); return templateBatchModal(current.templateKey, current, current.templateId); }
    if (action === 'edit-template-batch') { const current = findById('disbursementBatches', element.dataset.id); return templateBatchModal(current.templateKey, current, current.templateId, true); }
    if (action === 'export-template-batch') return exportTemplateBatch(element.dataset.id);
    if (action === 'preview-template') return templatePreviewModal(findById('disbursementBatches', element.dataset.id));
    if (action === 'edit-preview-layout') return previewLayoutEditor(findById('disbursementBatches', element.dataset.id));
    if (action === 'save-preview-layout') return savePreviewLayout(false);
    if (action === 'reset-preview-layout') return savePreviewLayout(true);
    if (action === 'save-preview-layout-template') return savePreviewLayoutTemplate(false);
    if (action === 'save-preview-layout-copy') return savePreviewLayoutTemplate(true);
    if (action === 'edit-template-preview-item') return editTemplatePreviewItem(element.dataset.id, element.dataset.itemId);
    if (action === 'delete-template-preview-item') return deleteTemplatePreviewItem(element.dataset.id, element.dataset.itemId);
    if (action === 'save-template-preview-item') return saveTemplatePreviewItem();
    if (action === 'return-template-preview') return templatePreviewModal(findById('disbursementBatches', state.modal?.batchId));
    if (action === 'prepare-template') { const current = findById('disbursementBatches', element.dataset.id); const next = model.prepareTemplateDisbursementBatch(current); state.database.disbursementBatches.splice(state.database.disbursementBatches.indexOf(current), 1, next); await saveDatabase('批次已准备打印'); return templatePreviewModal(next); }
    if (action === 'print-template') return printTemplate();
    if (action === 'complete-template') return completeTemplateBatch(element.dataset.id);
    if (action === 'save-template-payment-results') return saveTemplatePaymentResults();
    if (action === 'preview-template-sync' || action === 'sync-template-batch') return templateResidentSyncModal(findById('disbursementBatches', element.dataset.id));
    if (action === 'confirm-template-resident-sync') return confirmTemplateResidentSync();
    if (action === 'copy-disbursement-batch') return copyDisbursementBatch(element.dataset.id);
    if (action === 'finance-link') {
      if (!state.canFinance || !root.FundsFinanceUI) throw new Error('财务流水核对仅限主账号使用，请重新打开页面');
      const changed = await root.FundsFinanceUI.open({ collection: element.dataset.collection || 'disbursementBatches', batchId: element.dataset.id });
      if (changed) { await loadDatabase(); renderShell(); }
      return;
    }
    if (action === 'recycle-disbursement-batch') return recycleDisbursementBatch(element.dataset.id);
    if (action === 'restore-disbursement-batch') return restoreDisbursementBatch(element.dataset.id);
    if (action === 'purge-disbursement-batch') return purgeDisbursementBatch(element.dataset.id);
    if (action === 'history-category') { state.historyCategory = element.dataset.category;state.historyProject='';state.historyGroup='';state.historyBatchSource=''; state.historyBatchId = ''; state.historyDetailOpen = false; state.historyPeoplePage = 1; state.disbursementPage = 1; return renderView(); }
    if(action==='history-back-project'){state.view='contract-fee';renderShell();return root.ContractFeeLedgerUI.openHistoryLocation(state.historyReturnPlan);}
    if (['history-original','history-account','history-copy-account','export-history'].includes(action)) return historyAction(action,element);
    if (action === 'search-history-person' || action === 'clear-history-person') {
      const input = document.getElementById('cf-history-person-query');
      if (action === 'clear-history-person' && input) {
        input.value = '';
        input.focus?.({preventScroll:true});
      }
      return searchHistoryPeople(input?.value, document.getElementById('cf-history-person-scope')?.value || 'batch');
    }
    if (action === 'history-batch') {
      Object.assign(state, {
        historyBatchId: element.dataset.id, historyDetailOpen: true, historyAccounts: new Set(),
        historyEntryId:'', historyPeopleQuery: '', historyPeopleScope: 'batch', historyPeoplePage: 1,
      });
      renderView();
      document.getElementById('cf-history-detail-title')?.scrollIntoView?.({block:'nearest'});
      document.getElementById('cf-history-person-query')?.focus?.({preventScroll:true});
      return;
    }
    if (action === 'open-history-resident') {
      if (!root.communityFoundation) {
        if (!root.openResidentProfileForPerson?.(element.dataset.id)) throw Error('未找到对应居民档案');
        return;
      }
      const [{ loadResidentProfileAssets }, { captureReferenceGuard }] = await Promise.all([
        import('../foundation/resident-editor.mjs'), import('../foundation/reference300-api.mjs'),
      ]);
      const checkIdentity = await captureReferenceGuard();
      const [result] = await Promise.all([
        api.businessRequest({ path: '/api/v3/people/editor?id=' + encodeURIComponent(element.dataset.id) }),
        loadResidentProfileAssets(),
      ]);
      await checkIdentity();
      if (!result.ok) throw Error(result.error?.message || '无法查看居民档案');
      if (element.isConnected) root.openFundsResidentProfile(result.data);
      return;
    }
    if (action === 'review-history-resident') {
      if (element.disabled) return;
      element.disabled = true;
      try {
        await root.FundsResidentLinking.review(root.api || api, element.dataset.key, async () => {
          await loadDatabase();
          if (element.isConnected) renderView();
        });
      } finally { element.disabled = false; }
      return;
    }
    if (action === 'close-history-detail') {
      state.historyAccounts = new Set();
      state.historyDetailOpen = false;
      renderView();
      const row = document.querySelector('#cf-view .cf-history-selected');
      row?.scrollIntoView?.({block:'nearest'});
      row?.focus?.({preventScroll:true});
      return;
    }
    if (action === 'toggle-funds-summary') { state.summaryExpanded = !state.summaryExpanded; return renderShell(); }
    if (action === 'batch-list-status') {
      if (!['general-batches', 'unfinished', 'archive-all'].includes(state.view) || !['all', 'unfinished', 'completed'].includes(element.dataset.status)) return;
      state.batchListStatus = element.dataset.status;
      state.disbursementQuery = document.getElementById('cf-disbursement-query')?.value ?? state.disbursementQuery;
      state.disbursementPage = 1; state.historyDetailOpen = false;
      return renderView();
    }
    if (action === 'funds-list-page') { state[element.dataset.scope === 'people' ? 'historyPeoplePage' : 'disbursementPage'] = Number(element.dataset.page) || 1; return renderView(); }
    if (action === 'funds-list-jump') {
      const scope = element.dataset.scope === 'people' ? 'people' : 'batches';
      const value = document.querySelector(`[data-cf-funds-jump="${scope}"]`)?.value;
      if (!text(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) throw new Error('请输入有效的正整数页码');
      state[scope === 'people' ? 'historyPeoplePage' : 'disbursementPage'] = Number(value); return renderView();
    }
    if (action === 'history-people-page') { state.historyPeoplePage = Number(element.dataset.page) || 1; return renderView(); }
    if (action === 'history-expand-categories') { state.historyCategoriesExpanded = !state.historyCategoriesExpanded; state.historyCategoryQuery = ''; return renderView(); }
    if (action === 'funds-page') { state.disbursementPage = Number(element.dataset.page) || 1; return renderView(); }
    if (action === 'query-disbursement-batches') {
      return searchHistoryBatches(document.getElementById('cf-disbursement-query')?.value);
    }
    if (action === 'clear-disbursement-query') { state.disbursementPage = 1; state.disbursementQuery = ''; state.historyDetailOpen = false; if (['all', 'history'].includes(state.view)) { state.historyYear = ''; state.historyStatus = ''; state.historyCategory = ''; state.historyProject='';state.historyGroup='';state.historyBatchSource='';state.historyAccounts=new Set(); } return renderView(); }
    if (action === 'new-subsidy') return subsidyLedgerModal();
    if (action === 'subsidy-recycle-bin') return subsidyRecycleBinModal();
    if (action === 'subsidy-audit') return subsidyRecycleBinModal('history', 1, '', 10, element.dataset.id);
    if (action === 'subsidy-recycle-tab') return subsidyRecycleBinModal(element.dataset.tab, 1, state.modal?.query, state.modal?.pageSize, state.modal?.ledgerId);
    if (action === 'subsidy-recycle-all') return subsidyRecycleBinModal(state.modal?.tab, 1, state.modal?.query, state.modal?.pageSize);
    if (action === 'search-subsidy-recycle' || action === 'clear-subsidy-recycle') return subsidyRecycleBinModal(state.modal?.tab, 1, action === 'clear-subsidy-recycle' ? '' : document.getElementById('cf-subsidy-recycle-query')?.value, state.modal?.pageSize, state.modal?.ledgerId);
    if (action === 'subsidy-recycle-page' || action === 'jump-subsidy-recycle-page') return subsidyRecycleBinModal(state.modal?.tab, action === 'subsidy-recycle-page' ? element.dataset.page : document.getElementById('jump-subsidy-recycle-page-input')?.value, state.modal?.query, state.modal?.pageSize, state.modal?.ledgerId);
    if (action === 'subsidy-recycle-page-size') return subsidyRecycleBinModal(state.modal?.tab, 1, state.modal?.query, element.value, state.modal?.ledgerId);
    if (action === 'recycle-subsidy-ledger') return subsidyRecycleConfirmModal(element.dataset.id);
    if (action === 'recycle-subsidy-record') return subsidyRecycleConfirmModal(state.modal?.ledgerId, element.dataset.id);
    if (action === 'restore-subsidy-ledger' || action === 'restore-subsidy-record') return subsidyRecycleConfirmModal(element.dataset.id, element.dataset.recordId, true);
    if (action === 'cancel-subsidy-recycle') { if (!subsidyRecycleBusy) return returnFromSubsidyRecycle(state.modal?.returnTo); return; }
    if (action === 'confirm-subsidy-recycle') return saveSubsidyRecycleAction();
    if (action === 'import-subsidy') return importSubsidyLedger();
    if (action === 'confirm-subsidy-group-usage') { const imported = state.pendingSubsidyImport; if (!imported) throw new Error('导入资料已失效，请重新选文件'); return importSubsidyLedger(imported, document.getElementById('cf-subsidy-group-usage')?.value || 'business'); }
    if (action === 'view-subsidy') return subsidyDetailsModal(findById('farmlandSubsidyLedgers', element.dataset.id));
    if (action === 'resolve-subsidy-issues') return subsidyIssueListModal(findById('farmlandSubsidyLedgers', element.dataset.id));
    if (action === 'subsidy-issue-filter') return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), 1, '', state.modal?.pageSize, element.dataset.filter);
    if (action === 'search-subsidy-issues') return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), 1, document.getElementById('cf-subsidy-issue-query')?.value, state.modal?.pageSize);
    if (action === 'clear-subsidy-issues-search') return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), 1, '', state.modal?.pageSize);
    if (action === 'toggle-subsidy-issue-selection') { const selectedIds = subsidySelectionFor(state.modal?.ledgerId); if (element.checked) selectedIds.add(element.dataset.id); else selectedIds.delete(element.dataset.id); saveSubsidySelection(state.modal?.ledgerId, selectedIds); return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.page, state.modal?.query, state.modal?.pageSize); }
    if (action === 'select-subsidy-issue-page') { const selectedIds = subsidySelectionFor(state.modal?.ledgerId); const ledger = findById('farmlandSubsidyLedgers', state.modal?.ledgerId); const all = subsidyUnresolvedRecords(ledger).filter((record) => model.subsidyResidentImportPlan(ledger, [record.id], state.database.personnel, { strict: true })[0]?.status === 'create'); const needle = text(state.modal?.query).toLowerCase(); const matched = needle ? all.filter((record) => [record.name, record.groupName, record.idCard, record.bankCard].some((value) => text(value).toLowerCase().includes(needle))) : all; const first = (Number(state.modal?.page || 1) - 1) * Number(state.modal?.pageSize || 10); const pageRows = matched.slice(first, first + Number(state.modal?.pageSize || 10)); pageRows.forEach((record) => { if (element.checked) selectedIds.add(record.id); else selectedIds.delete(record.id); }); saveSubsidySelection(ledger.id, selectedIds); return subsidyIssueListModal(ledger, state.modal?.page, state.modal?.query, state.modal?.pageSize); }
    if (action === 'select-all-subsidy-issues') { const ledger = findById('farmlandSubsidyLedgers', state.modal?.ledgerId); const plan = model.subsidyResidentImportPlan(ledger, subsidyUnresolvedRecords(ledger).map((record) => record.id), state.database.personnel, { strict: true }); saveSubsidySelection(ledger.id, plan.filter((item) => item.status === 'create').map((item) => item.recordId)); return subsidyIssueListModal(ledger, state.modal?.page, state.modal?.query, state.modal?.pageSize); }
    if (action === 'clear-subsidy-issue-selection') { saveSubsidySelection(state.modal?.ledgerId, []); return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.page, state.modal?.query, state.modal?.pageSize); }
    if (action === 'preview-subsidy-resident-import') return subsidyResidentImportPreviewModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId));
    if (action === 'subsidy-import-preview-page' || action === 'jump-subsidy-import-preview-page') return subsidyResidentImportPreviewModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), action === 'subsidy-import-preview-page' ? element.dataset.page : document.getElementById('jump-subsidy-import-preview-page-input')?.value, state.modal?.previewSize);
    if (action === 'subsidy-import-preview-page-size') return subsidyResidentImportPreviewModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), 1, element.value);
    if (action === 'confirm-subsidy-resident-import') return importSelectedSubsidyResidents();
    if (action === 'subsidy-issues-page') return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), element.dataset.page, state.modal?.query, state.modal?.pageSize);
    if (action === 'jump-subsidy-issues-page') return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), document.getElementById('jump-subsidy-issues-page-input')?.value, state.modal?.query, state.modal?.pageSize);
    if (action === 'subsidy-issues-page-size') return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), 1, state.modal?.query, element.value);
    if (action === 'resolve-subsidy-record') return subsidyResolutionModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), element.dataset.id);
    if (action === 'complete-subsidy-data-review') return saveSubsidyDataReview();
    if (action === 'view-subsidy-data-review') return subsidyDataReviewHistoryModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), element.dataset.id);
    if (action === 'subsidy-data-review-history-page') return subsidyDataReviewHistoryModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.recordId, element.dataset.page);
    if (action === 'cancel-subsidy-data-review') { if (subsidyDataReviewBusy) return; const modal = state.modal; return subsidyIssueListModal(findById('farmlandSubsidyLedgers', modal?.ledgerId), modal?.returnTo?.page || 1, modal?.returnTo?.query || '', modal?.returnTo?.pageSize || 10, 'manual'); }
    if (action === 'search-subsidy-association') return subsidyResolutionModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.recordId, document.getElementById('cf-subsidy-association-query')?.value);
    if (action === 'back-subsidy-issues') return subsidyIssueListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId));
    if (action === 'confirm-subsidy-association') return saveSubsidyAssociation(false);
    if (action === 'defer-subsidy-association') return saveSubsidyAssociation(true);
    if (action === 'view-subsidy-sheet') return subsidyDetailsModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), element.dataset.sheet, 1, state.modal?.query, state.modal?.pageSize);
    if (action === 'view-subsidy-page') return subsidyDetailsModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.sheet, element.dataset.page, state.modal?.query, state.modal?.pageSize);
    if (action === 'jump-subsidy-sheet-page') return subsidyDetailsModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.sheet, document.getElementById('jump-subsidy-sheet-page-input')?.value, state.modal?.query, state.modal?.pageSize);
    if (action === 'subsidy-sheet-page-size') return subsidyDetailsModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.sheet, 1, state.modal?.query, element.value);
    if (action === 'search-subsidy-sheet') return subsidyDetailsModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.sheet, 1, document.getElementById('cf-subsidy-query')?.value, state.modal?.pageSize);
    if (action === 'clear-subsidy-sheet-search') return subsidyDetailsModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.sheet, 1, '', state.modal?.pageSize);
    if (action === 'edit-subsidy') return subsidyRecordListModal(findById('farmlandSubsidyLedgers', element.dataset.id));
    if (action === 'search-subsidy-editor') return subsidyRecordListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), 1, document.getElementById('cf-subsidy-editor-query')?.value, state.modal?.pageSize);
    if (action === 'clear-subsidy-editor-search') return subsidyRecordListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), 1, '', state.modal?.pageSize);
    if (action === 'subsidy-editor-page') return subsidyRecordListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), element.dataset.page, state.modal?.query, state.modal?.pageSize);
    if (action === 'jump-subsidy-editor-page') return subsidyRecordListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), document.getElementById('jump-subsidy-editor-page-input')?.value, state.modal?.query, state.modal?.pageSize);
    if (action === 'subsidy-editor-page-size') return subsidyRecordListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), 1, state.modal?.query, element.value);
    if (action === 'edit-subsidy-record') return subsidyRecordEditModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), element.dataset.id, state.modal?.query, state.modal?.page, state.modal?.pageSize);
    if (action === 'back-subsidy-editor') return subsidyRecordListModal(findById('farmlandSubsidyLedgers', state.modal?.ledgerId), state.modal?.page, state.modal?.query, state.modal?.pageSize);
    if (action === 'save-subsidy-record') return saveSubsidyRecordEdit();
    if (action === 'add-subsidy-record') return addSubsidyRecord();
    if (action === 'save-subsidy-ledger') return saveSubsidyLedger();
    if (action === 'export-subsidy') return exportSubsidyLedger(element.dataset.id);
    if (action === 'add-disbursement-item') return appendDisbursementItem();
    if (action === 'import-disbursement-excel') return importDisbursementExcel();
    if (action === 'save-disbursement') return saveDisbursementBatch();
    if (action === 'view-disbursement') { const batch = findById('disbursementBatches', element.dataset.id); return batch?.templateKey ? templateBatchModal(batch.templateKey, batch, batch.templateId) : disbursementBatchModal(batch); }
    if (action === 'review-disbursement') return reviewDisbursement(element.dataset.id);
    if (action === 'pay-disbursement') return payDisbursement(element.dataset.id);
    if (action === 'new-contract') return contractModal();
    if (action === 'edit-contract') return contractModal(contractFor(element.dataset.id));
    if (action === 'renew') return contractModal({}, contractFor(element.dataset.id));
    if (action === 'add-attachments') return addAttachments();
    if (action === 'open-attachment') return api.openPath(element.dataset.path);
    if (action === 'save-contract') return saveContract();
    if (action === 'import-ledger') return importStart(element.dataset.id);
    if (action === 'choose-import-excel') return chooseImportExcel();
    if (action === 'save-import-ledger') return saveImportedLedger();
    if (action === 'view-ledger') return ledgerModal(findById('contractFeeLedgers', element.dataset.id));
    if (action === 'replace-person') return replacePersonModal(element.dataset.ledgerId, element.dataset.itemId);
    if (action === 'save-replacement') return saveReplacement();
    if (action === 'new-batch') {
      const ledger = findById('contractFeeLedgers', element.dataset.id);
      return batchModal(model.createBatch({ ledger, contract: contractFor(ledger.contractId), batchDate: today() }));
    }
    if (action === 'edit-batch') {
      const batch = findById('contractFeeBatches', element.dataset.id);
      return batchModal(batch, batch.status !== 'draft');
    }
    if (action === 'save-batch-draft') return persistBatch(false);
    if (action === 'review-batch') return persistBatch(true);
    if (action === 'export-batch') return exportBatch(element.dataset.id);
    if (action === 'payment-results') return paymentResultsModal(findById('contractFeeBatches', element.dataset.id));
    if (action === 'save-contract-fee-payment-results') return saveContractFeePaymentResults();
    if (action === 'receipt') return receiptModal(contractFor(element.dataset.id));
    if (action === 'save-receipt') return saveReceipt();
    if (action === 'advance') return advanceModal(findById('contractFeeBatches', element.dataset.id));
    if (action === 'save-advance') return saveAdvance();
    if (action === 'reimburse') return reimburseModal(findById('contractFeeAdvances', element.dataset.id));
    if (action === 'save-reimburse') return saveReimburse();
    return undefined;
  }

  async function onClick(event) {
    closeFundsMenus(event.target.closest('.cf-batch-more'));
    const viewButton = event.target.closest('[data-cf-view]');
    if (viewButton) {
      try{if(root.FundsWorkbookUI)await root.FundsWorkbookUI.flush();await loadDatabase();}catch(error){notify(error.message||'版式保存失败，请重试后再切换','error');return;}
      if (state.historyDetailOpen) {
        state.historyDetailOpen = false;
        state.historyAccounts = new Set();
      }
      if(state.modal?.type==='legacy-recycle-picker')closeModal();state.workbookProjectId=''; state.evidenceContractId = ''; state.view = viewButton.dataset.cfView; if (['unfinished', 'general-batches', 'archive-all'].includes(state.view)) { state.batchListStatus = state.view === 'archive-all' ? 'all' : 'unfinished'; state.disbursementQuery = ''; } if (state.view !== 'management-category') state.managementCategoryId = ''; state.disbursementPage = 1; renderShell(); return; }
    const workspaceButton = event.target.closest('[data-target="tab-contract-fees"]');
    if (workspaceButton && !root.communityFoundation) {
      try { await loadDatabase(); renderShell(); } catch (error) { notify(error.message, 'error'); }
      return;
    }
    if (event.target.closest('.cf-batch-more > summary')) return;
    const workbookButton=event.target.closest('[data-cf-action="open-workbook"]');if(workbookButton){state.view='workbooks';state.workbookProjectId=workbookButton.dataset.id;renderShell();return;}
    const actionElement = event.target.closest('[data-cf-action]');
    if (!actionElement) return;
    closeFundsMenus();
    event.preventDefault();
    try { await handleAction(actionElement.dataset.cfAction, actionElement); } catch (error) { notify(error.message || '操作失败', 'error'); }
  }

  function onFundsChange(event) {
    const element = event.target;
    const filter = element?.dataset?.cfHistoryFilter;
    if (element?.id === 'cf-history-person-scope') return handleAction('search-history-person', element);
    const scope = element?.dataset?.cfFundsPageSize;
    if (['year','status','category','project','group'].includes(filter)) {
      state[{year:'historyYear',status:'historyStatus',category:'historyCategory',project:'historyProject',group:'historyGroup'}[filter]] = element.value;
      if(filter==='year'||filter==='category'){state.historyProject='';state.historyGroup='';}state.historyBatchSource='';state.historyAccounts=new Set();
      state.disbursementPage = 1; state.historyDetailOpen = false; return renderView();
    }
    if (scope === 'people' || scope === 'batches') {
      const size = Number(element.value); if (![10, 20, 50, 100].includes(size)) return;
      state[scope === 'people' ? 'historyPeoplePageSize' : 'disbursementPageSize'] = size;
      state[scope === 'people' ? 'historyPeoplePage' : 'disbursementPage'] = 1; renderView();
    }
  }

  function onFundsMenuToggle(event) {
    const details = event.target;
    if (!details?.matches?.('#tab-contract-fees .cf-history-list .cf-batch-more') || !details.open) return;
    closeFundsMenus(details);
    const menu = details.querySelector('div'), anchor = details.querySelector('summary').getBoundingClientRect();
    const width = menu.offsetWidth, height = menu.offsetHeight;
    menu.style.left = `${Math.max(8, Math.min(anchor.right - width, root.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, anchor.bottom + height + 8 <= root.innerHeight ? anchor.bottom + 4 : anchor.top - height - 4)}px`;
  }

  function closeFundsMenus(except) {
    for (const menu of document.querySelectorAll?.('#tab-contract-fees .cf-history-list .cf-batch-more[open]') || []) if (menu !== except) menu.open = false;
  }

  function onFundsScroll(event) {
    if (event.target?.closest?.('#tab-contract-fees') && !event.target.closest('.cf-batch-more > div')) closeFundsMenus();
  }

  async function onHistoryKeydown(event) {
    if (event.key === 'Enter' && ['cf-subsidy-recycle-query', 'cf-subsidy-editor-query', 'cf-subsidy-issue-query'].includes(event.target?.id)) {
      event.preventDefault();
      try { await handleAction(event.target.id === 'cf-subsidy-recycle-query' ? 'search-subsidy-recycle' : event.target.id === 'cf-subsidy-issue-query' ? 'search-subsidy-issues' : 'search-subsidy-editor', event.target); } catch (error) { notify(error.message, 'error'); }
      return;
    }
    if (event.key === 'Escape') {
      const menu = document.querySelector?.('#tab-contract-fees .cf-history-list .cf-batch-more[open]');
      if (menu) { event.preventDefault(); closeFundsMenus(); menu.querySelector('summary')?.focus(); return; }
    }
    if (event.key === 'Escape' && !event.isComposing && state.historyDetailOpen && !state.modal &&
        !document.querySelector('#resident-subsidy-profile-overlay, #funds-resident-link-dialog')) {
      event.preventDefault();
      return handleAction('close-history-detail', event.target);
    }
    if (event.key === 'Enter' && event.target?.dataset?.cfFundsJump) {
      event.preventDefault();
      try { await handleAction('funds-list-jump', { dataset: { scope: event.target.dataset.cfFundsJump } }); } catch (error) { notify(error.message, 'error'); }
      return;
    }
    if (event.key === 'Enter' && !event.isComposing && event.target?.id === 'cf-history-person-query') { event.preventDefault(); return handleAction('search-history-person', event.target); }
    if (event.key === 'Enter' && !event.isComposing && event.target?.id === 'cf-disbursement-query') { event.preventDefault(); return handleAction('query-disbursement-batches', event.target); }
    if (event.target?.dataset?.cfAction !== 'history-batch' || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    try { await handleAction('history-batch', event.target); } catch (error) { notify(error.message || '操作失败', 'error'); }
  }

  function onHistoryInput(event) {
    if (event.target?.id === 'cf-disbursement-query') {
      if (['all', 'history'].includes(state.view) && !event.isComposing &&
          text(event.target.value) !== state.disbursementQuery) searchHistoryBatches(event.target.value);
      return;
    }
    if (event.target?.id === 'cf-history-person-query') {
      if (!event.isComposing && text(event.target.value) !== state.historyPeopleQuery) searchHistoryPeople(event.target.value);
      return;
    }
    if (event.target?.id !== 'cf-history-category-query') return;
    state.historyCategoryQuery = event.target.value;
    const cursor = event.target.selectionStart;
    renderView();
    const input = document.getElementById('cf-history-category-query');
    input?.focus();
    input?.setSelectionRange(cursor, cursor);
  }

  async function openHistory(detail = {}) {
    await root.FundsWorkbookUI?.flush();
    await loadDatabase();
    state.workbookProjectId='';state.view='all';state.disbursementPage=1;state.historyPeoplePage=1;
    state.historyYear=detail.year===undefined?String(new Date().getFullYear()):text(detail.year);
    state.historyCategory='';state.historyStatus='';state.historyProject=text(detail.projectKey);state.historyGroup=text(detail.groupName);
    state.historyEntryId=text(detail.entryId);state.historyPeopleQuery='';state.historyPeopleScope='batch';state.historyBatchSource=text(detail.batchId);state.disbursementQuery='';state.historyDetailOpen=Boolean(detail.batchId);
    state.historyReturnPlan=detail.returnPlanId||'';state.historyAccounts=new Set();state.historyBatchId='';
    if(detail.batchId){const rows=root.FundsHistory.entries(state.database).filter(b=>b.sourceId===detail.batchId&&(!detail.collection||b.collection===detail.collection));if(rows.length===1)state.historyBatchId=rows[0].historyKey;else if(rows.length>1)notify('存在同编号的不同来源，请在列表选择对应记录');}
    renderShell();
  }
  async function historyAction(action, element) {
    const entries=root.FundsHistory.entries(state.database),record=entries.find(b=>b.historyKey===element.dataset.id);
    if(action==='export-history'){
      const rows=filteredHistory();if(!rows.length)throw Error('当前筛选没有可导出的记录');
      const fields=['项目','类型','年度','期间','实际发放日期','应发金额','待发金额','发放状态','来源'];
      const names={pending:'待发放',partial:'部分发放',completed:'已发放',cancelled:'已撤销'};
      const result=await api.exportTemplateDisbursementWorkbook({batch:{title:'发放历史查询结果',period:state.historyYear||'全部年度',templateSnapshot:{builtIn:false,columns:fields.map(label=>({label})),showBankCard:false},items:rows.flatMap(b=>b.items.map(i=>({name:i.name,groupName:i.groupName,amountCents:b.historyStatus==='cancelled'?0:i.paidAmountCents,customData:{项目:b.projectName,类型:b.categoryName,年度:b.year,期间:b.period||'',实际发放日期:b.actualDate||'',应发金额:yuanValue(i.amountCents),待发金额:yuanValue(b.historyStatus==='cancelled'?0:Math.max(0,i.amountCents-i.paidAmountCents)),发放状态:names[b.historyStatus],来源:b.collection+':'+b.sourceId}})))}});
      if(!result?.ok&&!result?.canceled)throw Error(result?.error||'导出失败');if(result?.ok)notify('发放历史筛选结果已导出');return;
    }
    if(!record)throw Error('未找到历史记录，请重新查询');
    if(action==='history-original'){
      if(record.collection==='fundsWorkbookProjects'){state.view='workbooks';state.workbookProjectId=record.sourceId;return renderShell();}
      if(record.collection==='contractFeeBatches')return batchModal(findById('contractFeeBatches',record.sourceId),true);
      if(record.collection==='contractFeeDistributionBatches')return previewContractFeeDistributionBatch(record.sourceId);
      const batch=findById('disbursementBatches',record.sourceId);
      if(batch?.templateSnapshot)return openDisbursementWorkbench(batch.templateSnapshot,batch,batch.items,null,true,undefined,true);
      return disbursementBatchModal(batch);
    }
    const item=record.items.find(i=>i.id===element.dataset.item);if(!item?.bankCard)throw Error('当次记录未填写银行卡');
    if(action==='history-copy-account'){await root.navigator.clipboard.writeText(item.bankCard);return notify('当次银行卡号已复制');}
    state.historyAccounts||=new Set();const key=record.historyKey+'|'+item.id;state.historyAccounts.has(key)?state.historyAccounts.delete(key):state.historyAccounts.add(key);renderView();
  }

  async function openAiBusinessFile(payload = {}) {
    if (!payload?.data) throw new Error('没有收到可继续办理的 Excel 数据');
    await loadDatabase();
    const moduleId = text(payload.targetModule);
    if (moduleId === 'contract-fee') {
      state.view = 'contract-fee';
      renderShell();
      if (!root.ContractFeeLedgerUI?.openWizard) throw new Error('承包费项目编辑器尚未加载，请重新打开资金发放中心');
      root.ContractFeeLedgerUI.openWizard(true, payload.data);
      notify(payload.message || 'Excel 已带入，请填写项目、组别和固定总额');
      return;
    }
    if (moduleId === 'disbursement') {
      state.view = 'overview';
      renderShell();
      state.pendingDisbursementImport = payload.data;
      paidImportReviewModal();
      return;
    }
    if (moduleId === 'farmland-subsidy') {
      const year = (text(payload.data.fileName).match(/20\d{2}/u) || [new Date().getFullYear()])[0];
      const draft = model.createFarmlandSubsidyLedger({ year, villageName: payload.data.records?.[0]?.villageName || state.database.settings?.villageName || '', records: payload.data.records || [] }, { personnel: state.database.personnel });
      state.view = 'subsidies';
      renderShell();
      subsidyLedgerModal(null, draft);
      notify(payload.message || 'Excel 已带入地力补贴主表，请核对后保存');
      return;
    }
    throw new Error('该文件暂不能在资金发放中心继续办理');
  }

  function loadResidentExtensionScript(src, marker) {
    const selector = `script[${marker}]`;
    const existing = document.querySelector(selector);
    if (existing?.__residentLoad) return existing.__residentLoad;
    if (existing) return Promise.resolve();
    const script = document.createElement('script');
    script.src = src;
    script.setAttribute(marker, 'true');
    script.__residentLoad = new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('居民资料展示组件加载失败')); };
    });
    document.head.appendChild(script);
    return script.__residentLoad;
  }

  async function loadResidentExtensionScripts() {
    await loadResidentExtensionScript('../shared/resident-record-presentation.js', 'data-resident-record-presentation');
    await loadResidentExtensionScript('js/resident-subsidy-profile.js', 'data-resident-subsidy-profile');
  }

  async function init(container) {
    if (!model) return;
    injectWorkspace(container instanceof Element ? container : null);
    if (!root.ContractFeeExcelParser) await loadResidentExtensionScript('../shared/contract-fee-excel-parser.js', 'data-contract-fee-excel-parser');
    if (!root.ContractFeeLedgerUI) {
    if (!root.ContractWorkspacePolicy) await loadResidentExtensionScript('../shared/contract-workspace-policy.js','data-contract-workspace-policy');
    if (!root.ContractFeeNavigation) await loadResidentExtensionScript('js/contract-fee-navigation.js','data-contract-fee-navigation');
    if (!root.ContractFeeActions) await loadResidentExtensionScript('js/contract-fee-actions.js','data-contract-fee-actions');
    if (!root.ContractFeeLedgerUI) await loadResidentExtensionScript('js/contract-fee-ledger-ui.js', 'data-contract-fee-ledger-ui');
    }
    if (!root.communityFoundation) await loadResidentExtensionScripts();
    if (!eventsInstalled) {
      root.addEventListener?.('funds-workbook-open',event=>{state.view='workbooks';state.workbookProjectId=event.detail.projectId;renderShell();}); document.addEventListener('click', onClick); document.addEventListener('keydown', onHistoryKeydown); document.addEventListener('input', onHistoryInput); document.addEventListener('compositionend', onHistoryInput); document.addEventListener('change', onFundsChange); document.addEventListener('toggle', onFundsMenuToggle, true); document.addEventListener('scroll', onFundsScroll, true); root.addEventListener?.('resize', () => { closeFundsMenus(); fitFundsHistory(); }); eventsInstalled = true; }
  }

  root.ContractFeeWorkspace = Object.freeze({ init, loadHome, resume:async()=>{if(state.view==='contract-fee'&&root.ContractFeeLedgerUI?.resume)return root.ContractFeeLedgerUI.resume();await root.FundsWorkbookUI?.flush();await loadHome();if(state.view==='workbooks'&&root.FundsWorkbookUI?.resume)return root.FundsWorkbookUI.resume({legacyRows:existingFundsRows()});renderShell();}, openReminder:async detail=>{await Promise.all([loadDatabase(),ensureDisbursementWorkbenchAssets()]);state.fundsYear=detail.year;state.view='contract-fee';state.workbookProjectId='';renderShell();return root.ContractFeeLedgerUI.openReminder(detail);}, openContract:async(importExcel=false)=>{await Promise.all([loadDatabase(),ensureDisbursementWorkbenchAssets()]);state.workbookProjectId='';if(importExcel)return openContractFeeEntry(true);state.view='contract-fee';renderShell();}, openWorkbook:async id=>{await root.FundsWorkbookUI?.flush();await loadDatabase();state.view='workbooks';state.workbookProjectId=id;renderShell();await state.workbookMount;}, openHistory, loadDatabase, render: renderShell, openEvidenceSource, openRecordSource, openAiBusinessFile });
  if (!root.communityFoundation) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }
})(window);
