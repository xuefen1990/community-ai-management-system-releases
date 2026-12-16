'use strict';

// Read the current workspace state through the original shared object; no persistence or calculations live here.
(function exposeContractFeeViews(root) {
  // A read-only projection: never merge rows by name/card or write back to business collections.
  const Htext = value => String(value ?? '').trim();
  const Hlist = value => Array.isArray(value) ? value : [];
  const Hcents = value => Number.isSafeInteger(Number(value)) ? Number(value) : 0;
  function historyProgress(batch) {
    const items = Hlist(batch.items), cancelled = batch.historyStatus === 'cancelled';
    const totalCents = items.reduce((sum, row) => sum + Hcents(row.amountCents), 0);
    const paidCents = cancelled ? 0 : items.reduce((sum, row) => sum + Hcents(row.paidAmountCents), 0);
    const paidCount = cancelled ? 0 : items.filter(row => row.paymentStatus === 'paid').length;
    return {count:items.length, paidCount, remainingCount:cancelled?0:items.length-paidCount, totalCents, paidCents, remainingCents:cancelled?0:Math.max(0,totalCents-paidCents)};
  }
  function historyEntries(db) {
    const records=[], prints=Hlist(db.disbursementBatches), sources=Hlist(db.contractFeeDistributionBatches);
    const normalize=(collection,batch,rows,extra={})=>{
      const items=rows.filter(row=>row.active!==false).map(row=>{
        const v=row.values||{}, amount=Hcents(row.amountCents??row.finalAmountCents);
        const attempts=Hlist(row.attempts||row.paymentAttempts);
        const status=Htext(row.paymentStatus)||(batch.status==='completed'?'paid':'pending');
        const paid=attempts.length?attempts.reduce((n,a)=>n+(a.status==='paid'?Hcents(a.amountCents):a.status==='returned'?-Hcents(a.amountCents):0),0):status==='paid'?amount:0;
        const lastPaid=[...attempts].reverse().find(a=>a.status==='paid');
        return {...row,name:Htext(v.recipientName||row.recipientName||v.name||row.name||row.householderName),householderName:Htext(v.householderName||row.householderName),groupName:Htext(v.businessGroupName||row.groupName||row.businessGroupName),bankCard:Htext(lastPaid?lastPaid.bankCard:v.bankCard||row.bankCard),bankName:Htext(lastPaid?lastPaid.bankName:v.bankName||row.bankName),quantity:v.quantity??row.quantity??row.acreage??row.population,unitPrice:v.unitPrice??row.unitPrice??(row.unitPriceCents==null?'':(row.unitPriceCents/100).toFixed(2)),amountCents:amount,paidAmountCents:Math.max(0,paid),paymentStatus:paid>=amount&&amount>0?'paid':paid>0?'partial':attempts.length?Htext(attempts.at(-1).status)||'pending':status,attempts,paidAt:paid>0?(lastPaid?.date||row.paidAt||batch.completedAt||''):''};
      });
      const date=items.map(r=>Htext(r.paidAt)).filter(Boolean).sort().at(-1)||Htext(batch.completedAt);
      const cancelled=Boolean(batch.voidedAt||batch.status==='cancelled'||batch.status==='voided');
      const record={...batch,...extra,items,collection,sourceId:batch.id,historyKey:collection+':'+batch.id,actualDate:date.slice(0,10),year:Htext(batch.year||batch.period||batch.batchDate||date).match(/(?:19|20)\d{2}/)?.[0]||'',groups:[...new Set(items.map(i=>i.groupName).filter(Boolean))],printed:extra.printed??Boolean(batch.printedAt||['printed','partial','completed'].includes(batch.status)),historyStatus:cancelled?'cancelled':''};
      const progress=historyProgress(record);
      if(!cancelled)record.historyStatus=progress.count&&progress.paidCount===progress.count?'completed':progress.paidCents>0?'partial':'pending';
      return record;
    };
    for(const b of prints){
      if(b.isTest||b.recycleInfo||b.deletedAt)continue;
      const source=sources.find(s=>s.id===b.contractFeeDistributionBatchId),plan=Hlist(db.contractFeeDistributionPlans).find(p=>p.id===source?.planId);
      const snap=b.contractFeeAllocationSnapshot||source;
      records.push(normalize('disbursementBatches',b,Hlist(b.items),{projectKey:source?'contract:'+(plan?.projectId||source.planId):'batch:'+b.id,projectName:Htext(snap?.projectName||snap?.parcelName||b.workItem||b.title||b.categoryName),categoryName:b.categoryName||(source?'承包费':'其他发放'),voidedAt:source?.voidedAt}));
      if(source?.voidedAt)records.at(-1).historyStatus='cancelled';
    }
    for(const b of Hlist(db.contractFeeBatches)){
      if(b.isTest||b.recycleInfo||b.deletedAt)continue;
      const contract=Hlist(db.resourceContracts).find(c=>c.id===b.contractId);
      records.push(normalize('contractFeeBatches',b,Hlist(b.items),{projectKey:'legacy:'+b.contractId,projectName:Htext(b.contractName||b.title||contract?.name||contract?.resourceName||'承包费'),categoryName:'承包费'}));
    }
    for(const b of sources){
      // The print batch is the payment authority; its source must not count again, even when recycled/test.
      if(b.isTest||b.recycleInfo||b.deletedAt||prints.some(p=>p.contractFeeDistributionBatchId===b.id)||Hlist(db.disbursementRecycleBin).some(p=>p.contractFeeDistributionBatchId===b.id))continue;
      const plan=Hlist(db.contractFeeDistributionPlans).find(p=>p.id===b.planId);
      const rows=Hlist(b.groups).flatMap(g=>Hlist(g.items).map(row=>({...row,historyGroupId:g.id,groupName:g.groupName,unitPriceCents:g.referenceUnitPriceCents,quantity:g.allocationType==='acreage'?row.acreage:row.population})));
      records.push(normalize('contractFeeDistributionBatches',b,rows,{projectKey:'contract:'+(plan?.projectId||b.planId),projectName:Htext(b.projectName||b.parcelName||'承包费'),categoryName:'承包费'}));
    }
    const labels={farmland:'地力保护补贴',straw:'秸秆还田补贴',rice:'水稻补贴',salary:'工资',labor:'杂工',contract:'承包费',custom:'其他款项'};
    for(const p of Hlist(db.fundsWorkbookProjects)){
      if(p.isTest||p.deletedAt||p.recycleInfo)continue;
      const lastSnapshot=Hlist(p.snapshots).at(-1);
      records.push(normalize('fundsWorkbookProjects',p,Hlist(p.entries),{externalPayment:lastSnapshot?.externalPayment===true,projectKey:'workbook:'+p.id,projectName:p.name,categoryName:labels[p.category]||p.template?.name||'其他款项',printed:false,templateSnapshot:lastSnapshot?.template||p.template,corrections:Hlist(p.corrections),snapshots:Hlist(p.snapshots)}));
    }
    for(const r of records)if(!r.categoryId){const category=Hlist(db.disbursementCategories).find(c=>c.name===r.categoryName||r.categoryName==='承包费'&&c.code==='contract_fee'||['地力保护补贴','秸秆还田补贴','水稻补贴'].includes(r.categoryName)&&c.code==='subsidy');if(category)r.categoryId=category.id;}
    return records.filter(r=>r.items.length).sort((a,b)=>(b.actualDate||Htext(b.batchDate||b.createdAt)).localeCompare(a.actualDate||Htext(a.batchDate||a.createdAt))||a.historyKey.localeCompare(b.historyKey));
  }
  root.FundsHistory=Object.freeze({entries:historyEntries,progress:historyProgress});

  root.createContractFeeViews = function createContractFeeViews(context) {
    const { contractFor, escapeHtml, findById, ledgerForContract, model, money, paymentLabels, state, statusBadge, text } = context;

function managementCategoryFor(id) { return state.database.disbursementCategories.find((item) => item.id === id && item.active !== false && !item.deletedAt); }

function templatesForCategory(category) { return state.database.disbursementTemplates.filter((item) => item.active !== false && item.categoryCode === category.code); }

function categoryBatches(category, status) { return state.database.disbursementBatches.filter((batch) => !batch.isTest && !batch.recycleInfo && !batch.deletedAt && (batch.categoryId === category.id || (!batch.categoryId && [category.name, ...(category.previousNames || [])].includes(batch.categoryName))) && (status === 'completed' ? batch.status === 'completed' : batch.status !== 'completed')); }

function categoryFlow(category) { return category.code === 'contract_fee' ? 'contract' : category.code === 'subsidy' ? 'subsidy' : 'template'; }

function categoryEntryMode(category) { return categoryFlow(category) !== 'template' ? categoryFlow(category) : ['salary', 'public_service_salary'].includes(category.code) ? 'recurring' : category.entryMode === 'recurring' ? 'recurring' : 'manual'; }

function settingsCategoryFor(id) { return state.database.disbursementCategories.find((item) => item.id === id && !item.deletedAt); }

function rosterForCategory(category) {
    if (!category?.id) return [];
    return state.database.disbursementProfiles.filter((profile) => profile.categoryId === category.id || (!profile.categoryId && ((category.code === 'salary' && profile.templateKey === 'position_salary') || (category.code === 'public_service_salary' && profile.templateKey === 'public_service'))));
  }

function categoryDisplayName(category) { return category.code === 'subsidy' && category.name === '补贴' ? '地力补贴' : category.name; }

function categoryTone(category) { return ({ contract_fee: 'teal', subsidy: 'amber', salary: 'blue', public_service_salary: 'cyan', casual_labor: 'purple' })[category.code] || 'blue'; }
function categoryIcon(category) {
    const paths = { contract_fee: '<path d="M4 4h16v16H4zM4 10h16M10 4v16"/>', subsidy: '<path d="M12 21V9m0 6C5 15 4 9 4 5c6 0 8 4 8 8m0-2c0-5 4-8 8-8 0 5-2 9-8 9"/>', salary: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M9 6V3h6v3M4 12h16M10 15h4"/>', casual_labor: '<path d="m14 4 6 6-4 4-6-6zM12 12 4 20M4 16l4 4"/>', public_service_salary: '<path d="M12 3 4 7v6c0 4 8 8 8 8s8-4 8-8V7zM8 12l3 3 5-6"/>' };
    return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[category.code] || paths.salary}</svg>`;
  }


function renderSpecialEntries() {
    const categories = state.database.disbursementCategories.filter((item) => item.active !== false && !item.deletedAt);
    const cards = categories.map((category) => {
      const pending = categoryBatches(category, 'pending');
      const templates = templatesForCategory(category);
      const flow = categoryFlow(category);
      const detail = flow === 'contract' ? `${state.database.contractFeeDistributionPlans.length} 个项目 · ${pending.length} 笔待办理` : flow === 'subsidy' ? `${state.database.farmlandSubsidyLedgers.filter((ledger) => !model.isFarmlandSubsidyRecycled(ledger)).length} 份年度台账` : templates.length ? `${pending.length} 笔待办理 · ${templates.length} 个模板` : '待配置模板';
      return `<button type="button" class="cf-manage-card" data-cf-tone="${categoryTone(category)}" data-cf-action="open-management-category" data-id="${escapeHtml(category.id)}"><span class="cf-manage-card-icon" aria-hidden="true">${categoryIcon(category)}</span><strong>${escapeHtml(categoryDisplayName(category))}</strong><span>${detail}</span><b>进入办理 →</b></button>`;
    }).join('');
    return `<div class="cf-panel cf-management"><div class="cf-panel-head"><div><h3>发放管理</h3><p>选择类别，办理本期发放；已完成批次在“发放记录”查询。</p></div></div><div class="cf-management-grid">${cards || '<div class="cf-empty">暂无启用的发放类别，请到“模板与设置 → 类别设置”新增。</div>'}</div></div>`;
  }

function renderManagementCategory() {
    const category = managementCategoryFor(state.managementCategoryId);
    if (!category) return '<div class="cf-panel"><div class="cf-empty">该类别已停用或删除，请返回发放管理。</div><button class="btn btn-outline" data-cf-view="special">返回发放管理</button></div>';
    const flow = categoryFlow(category), templates = templatesForCategory(category);
    const pending = categoryBatches(category, 'pending').sort((a, b) => text(b.updatedAt || b.createdAt).localeCompare(text(a.updatedAt || a.createdAt)));
    const completed = categoryBatches(category, 'completed');
    const query = text(state.disbursementQuery), filtered = pending.filter((batch) => batchMatchesQuery(batch, query));
    const actions = flow === 'contract' ? `<button class="btn btn-primary" data-cf-action="new-contract-fee-project">＋ 建立项目</button><button class="btn btn-outline" data-cf-action="import-contract-fee-project">导入 Excel</button>` : flow === 'subsidy' ? `<button class="btn btn-primary" data-cf-action="new-subsidy-from-entry">＋ 新建年度台账</button><button class="btn btn-outline" data-cf-action="import-subsidy-from-entry">导入 Excel</button>` : templates.length ? `<button class="btn btn-primary" data-cf-action="new-category-batch">＋ 新建批次</button><button class="btn btn-outline" data-cf-action="reuse-category-batch"${completed.length ? '' : ' disabled aria-describedby="cf-category-reuse-hint"'}>复用上期</button>` : `<span class="cf-badge warn">待配置模板</span><button class="btn btn-outline" data-cf-action="configure-category-template">去配置模板</button>`;
    const description = flow === 'template' ? `${templates.length} 个可用模板${category.defaultTemplateId ? ` · 默认：${escapeHtml(templates.find((item) => item.id === category.defaultTemplateId)?.name || '待重新设置')}` : ''}` : flow === 'contract' ? '按项目、组别和年度建立承包费台账' : '年度主表、附件与居民关联核对';
    const heading = `<section class="cf-panel cf-management-detail" data-cf-tone="${categoryTone(category)}"><div class="cf-panel-head"><button type="button" class="cf-panel-link" data-cf-view="special">← 返回发放管理</button><span class="cf-manage-card-icon" aria-hidden="true">${categoryIcon(category)}</span><div class="cf-category-identity"><h3>${escapeHtml(categoryDisplayName(category))}</h3><p>${description}</p></div><div class="cf-management-actions">${actions}<button class="cf-panel-link" data-cf-action="category-history">发放记录 →</button></div></div>${flow === 'template' && templates.length && !completed.length ? '<p id="cf-category-reuse-hint" class="cf-category-reuse-hint">完成首批发放后，可复用上期名单。</p>' : ''}</section>`;
    if (flow !== 'template') return `${heading}<div class="cf-panel"><div class="cf-empty">从上方进入${flow === 'contract' ? '承包费项目' : '地力补贴台账'}，继续办理已有项目。</div><button class="btn btn-outline" data-cf-action="${flow === 'contract' ? 'open-contract-fee-distribution' : 'manage-subsidies'}">查看现有台账</button></div>`;
    const pager = fundsPagination(filtered.length), size = state.disbursementPageSize;
    const empty = `<div class="cf-batch-empty" role="status"><span aria-hidden="true">${query ? '⌕' : '✓'}</span><strong>${query ? '没有匹配的待办批次' : '暂无待办理批次'}</strong><p>${query ? '可更换关键词，或清除搜索后重新查看。' : templates.length ? '点击“新建批次”开始本期发放。' : '先配置模板，即可新建发放批次。'}</p>${query ? '<button class="btn btn-outline" data-cf-action="clear-disbursement-query">清除搜索</button>' : ''}</div>`;
    return `${heading}<section class="cf-panel cf-category-controls"><div class="cf-panel-head"><div class="cf-category-list-label"><h3>待办理批次</h3><span class="text-secondary">${filtered.length} 笔${query ? ' · 搜索结果' : ''}</span></div><div class="cf-row-actions cf-funds-search"><input id="cf-disbursement-query" value="${escapeHtml(query)}" placeholder="搜索期间、批次、姓名、组别或卡号" aria-label="搜索当前类别待办批次"><button class="btn btn-outline" data-cf-action="query-disbursement-batches">查询</button><button class="btn btn-outline" data-cf-action="clear-disbursement-query">清除搜索</button></div></div></section><section class="cf-panel cf-history-list cf-batch-list cf-category-list${filtered.length ? '' : ' is-empty'}">${filtered.length ? renderFundsTable(filtered.slice((state.disbursementPage - 1) * size, state.disbursementPage * size)) : empty}${pager}</section>`;
  }

function renderFundsSettings() {
    const categories = state.database.disbursementCategories.filter((item) => !item.deletedAt);
    const cards = categories.map((category) => {
      const flow = categoryEntryMode(category);
      const count = flow === 'contract' || flow === 'subsidy' ? '专用台账' : `${rosterForCategory(category).filter((item) => item.active !== false).length} 人 · ${templatesForCategory(category).length} 个模板`;
      return `<button type="button" data-cf-tone="${categoryTone(category)}" data-cf-action="open-settings-category" data-id="${escapeHtml(category.id)}"><span class="cf-manage-card-icon">${categoryIcon(category)}</span><strong>${escapeHtml(categoryDisplayName(category))}${category.active === false ? ' · 已停用' : ''}</strong><span>${flow === 'recurring' ? '周期性发放 · 可保存个人默认标准' : flow === 'contract' ? '按项目、组别和分配规则计算' : flow === 'subsidy' ? '按年度台账、面积和标准核对' : '逐人填写、批量录入或 Excel 导入'}<br>${count}</span><b class="cf-settings-entry">${flow === 'contract' || flow === 'subsidy' ? '台账与类别设置 →' : '名单与模板 →'}</b></button>`;
    }).join('');
    return `<div class="cf-panel"><div class="cf-panel-head"><div><h3>按发放类别管理模板与设置</h3><p>每个类别分别维护人员和版式；改动只影响今后新建的批次。</p></div><button class="btn btn-outline" data-cf-action="manage-categories">管理发放类别</button></div><div class="cf-template-choices cf-funds-entries">${cards || '<div class="cf-empty">暂无发放类别，请先新增。</div>'}</div></div>`;
  }

function renderFundsSettingsCategory() {
    const category = settingsCategoryFor(state.settingsCategoryId);
    if (!category) return '<div class="cf-panel"><div class="cf-empty">类别已删除，请返回类别列表。</div><button data-cf-view="settings">返回类别列表</button></div>';
    const flow = categoryEntryMode(category);
    const templates = templatesForCategory(category);
    const templateRows = templates.map((template) => `<div class="cf-settings-template"><div><strong>${escapeHtml(template.name)}</strong><span>${escapeHtml(template.paper)} · ${template.orientation === 'landscape' ? '横向' : '纵向'} · ${escapeHtml(template.fields?.join('、') || '自定义字段')}</span></div><div class="cf-row-actions"><button class="btn btn-outline" data-cf-action="edit-template" data-id="${escapeHtml(template.id)}">编辑字段与版式</button><details class="cf-batch-more"><summary>更多</summary><div><button class="cf-template-remove" data-cf-action="delete-template" data-id="${escapeHtml(template.id)}">删除模板</button></div></details></div></div>`).join('');
    const removedTemplates = state.database.disbursementTemplates.filter((item) => item.active === false && item.categoryCode === category.code);
    const removedRows = removedTemplates.map((template) => `<div class="cf-settings-template"><div><strong>${escapeHtml(template.name)}</strong><span>已删除 · 历史批次仍保留原版式</span></div><button class="btn btn-outline" data-cf-action="restore-template" data-id="${escapeHtml(template.id)}">恢复模板</button></div>`).join('');
    const workflow = flow === 'contract' ? '承包费的人员、数量和金额在项目台账中维护，按项目与组别核对分配；此处不预存个人金额。' : '地力补贴的人员、面积、标准和金额在年度台账中维护，可导入整套 Excel；此处不预存个人金额。';
    return `<div class="cf-settings-category"><div class="cf-panel"><div class="cf-panel-head"><div><button class="cf-panel-link" data-cf-view="settings">← 返回类别列表</button><h3>${escapeHtml(categoryDisplayName(category))}</h3><p>${flow === 'recurring' ? '新建批次自动带入本类别名单与默认标准；当期改动不覆盖默认名单。' : flow === 'manual' ? '可保存本类别常用名单；每期金额单独填写或按模板规则计算。' : workflow}</p></div><button class="btn btn-outline" data-cf-action="edit-category" data-id="${escapeHtml(category.id)}">类别设置</button></div></div>
      ${flow === 'contract' || flow === 'subsidy' ? `<div class="cf-panel"><div class="cf-panel-head"><h3>人员与金额来源</h3></div><p class="cf-settings-note">${workflow}</p><button class="btn btn-outline" data-cf-action="${flow === 'contract' ? 'open-contract-fee-distribution' : 'manage-subsidies'}">查看${flow === 'contract' ? '承包费项目' : '年度补贴台账'} →</button></div>` : renderProfiles(category)}
      <div class="cf-panel"><div class="cf-panel-head"><div><h3>本类别模板</h3><p>字段、计算规则与打印版式在模板中配置；已保存批次保留原版式。</p></div>${flow === 'contract' || flow === 'subsidy' ? '' : '<button class="btn btn-outline" data-cf-action="new-template">＋ 新建模板</button>'}</div>${templateRows || `<div class="cf-empty">${flow === 'contract' || flow === 'subsidy' ? '本类别使用专用台账与打印流程。' : '尚未配置模板；可新建模板后开始办理。'}</div>`}${removedRows ? `<details class="cf-removed-templates"><summary>已删除模板（${removedTemplates.length}）</summary>${removedRows}</details>` : ''}</div></div>`;
  }

function renderOverview() {
    const seen = new Set();
    const recent = [...state.database.disbursementBatches].filter((batch) => batch.status === 'completed' && !batch.isTest && !batch.recycleInfo && batch.templateKey && batch.items?.length).sort((a, b) => text(b.completedAt || b.createdAt).localeCompare(text(a.completedAt || a.createdAt))).filter((batch) => { const key = batch.templateId || batch.templateKey; if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 3);
    const primary = recent[0]; const primarySummary = primary ? model.summarizeDisbursementBatch(primary) : null;
    const reuse = primary ? `<div class="cf-reuse-featured"><div><span class="cf-reuse-badge">最近一次 · 已完成</span><h4>${escapeHtml(primary.categoryName || templateLabel(primary.templateKey))}</h4><p>上次发放期间：<b>${escapeHtml(primary.period || primary.batchDate || '未填期间')}</b></p><dl><div><dt>人员</dt><dd>${primarySummary.recipientCount} 人</dd></div><div><dt>上期实发</dt><dd>${money(primarySummary.totalCents)}</dd></div><div><dt>发放日期</dt><dd>${escapeHtml(primary.batchDate || text(primary.completedAt).slice(0, 10) || '未填写')}</dd></div></dl></div><div class="cf-reuse-start"><button class="btn btn-primary" data-cf-action="copy-disbursement-batch" data-id="${escapeHtml(primary.id)}">沿用名单，发本期款 →</button><small>原历史记录不会改变</small></div></div>
      ${recent.length > 1 ? `<div class="cf-reuse-alternatives"><span>其他最近名单</span>${recent.slice(1).map((batch) => { const itemSummary = model.summarizeDisbursementBatch(batch); return `<button data-cf-action="copy-disbursement-batch" data-id="${escapeHtml(batch.id)}"><b>${escapeHtml(batch.categoryName || templateLabel(batch.templateKey))}</b><small>${escapeHtml(batch.period || batch.batchDate || '未填期间')} · ${itemSummary.recipientCount} 人</small></button>`; }).join('')}</div>` : ''}
      <p class="cf-reuse-tip"><b>自动保留：</b>人员、银行卡、岗位和版式；发放期间重新填写；定期发放保留金额，其他类别核对本期金额。</p>` : `<div class="cf-reuse-empty"><strong>暂无可复用名单</strong><span>完成第一笔正式发放后，这里会显示最近名单。</span></div>`;
    const pending = [...state.database.disbursementBatches].filter((batch) => batch.status !== 'completed' && !batch.isTest && !batch.recycleInfo).sort((a, b) => text(b.updatedAt || b.createdAt).localeCompare(text(a.updatedAt || a.createdAt)));
    return `<div class="cf-funds-home-grid"><section class="cf-panel cf-pending-panel"><div class="cf-panel-head"><div><h3>继续办理 <span class="cf-pending-count">${pending.length}</span></h3><p>按最近修改时间排列，直接进入下一步。</p></div><button class="cf-panel-link" data-cf-view="unfinished">查看全部 →</button></div>${pending.length ? renderFundsTable(pending.slice(0, 5)) : '<div class="cf-pending-empty"><span aria-hidden="true">✓</span><strong>暂无待继续办理的批次</strong><p>可从上方“新建发放”开始，或导入已有 Excel 名单。</p></div>'}<div class="cf-pending-foot">草稿自动保存；测试批次和回收站记录不计入正式统计。</div></section>
      <div class="cf-home-side"><section class="cf-panel cf-reuse-panel"><div class="cf-panel-head"><div><h3>沿用上次名单，发本期款</h3><p>沿用人员资料，核对本期标准。</p></div><button class="cf-panel-link" data-cf-view="history">更换历史名单 →</button></div><div class="cf-reuse-content">${reuse}</div></section>
      <section class="cf-panel cf-quick-panel"><div class="cf-panel-head"><div><h3>其他款项办理</h3><p>按业务类型进入对应流程。</p></div></div><div class="cf-funds-entries"><button data-cf-action="new-general-disbursement" data-cf-tone="blue"><span class="cf-entry-icon">¥</span><span><strong>工资及其他款项</strong><small>岗位工资、公共服务、杂工、自定义模板</small></span><b>›</b></button><button data-cf-action="open-contract-fee-distribution" data-cf-tone="teal"><span class="cf-entry-icon">田</span><span><strong>承包费发放</strong><small>按项目、组别和年度台账办理</small></span><b>›</b></button><button data-cf-action="manage-subsidies" data-cf-tone="amber"><span class="cf-entry-icon">亩</span><span><strong>年度地力补贴</strong><small>${(globalThis.CommunityWorkModeUi?.text("导入主表、关联居民、核对发放")??"导入主表、关联居民、核对发放")}</small></span><b>›</b></button></div></section></div></div>`;

  }

function batchMatchesQuery(batch, query) { const needle = text(query).toLowerCase(); return !needle || [batch.categoryName, batch.title, batch.period, batch.batchDate, batch.notes, batch.templateSnapshot?.name, ...(batch.items || []).flatMap((item) => [item.name, item.groupName, item.idCard, item.bankCard])].some((value) => text(value).toLowerCase().includes(needle)); }

function historyCategoryKey(batch) { return text(batch.categoryId) || `name:${text(batch.categoryName || templateLabel(batch.templateKey))}`; }

function fundsProgress(batch) { return historyProgress(batch); }

function fundsPagination(total, scope = 'batches', unit = '笔') {
    const people = scope === 'people', sizeKey = people ? 'historyPeoplePageSize' : 'disbursementPageSize', pageKey = people ? 'historyPeoplePage' : 'disbursementPage';
    const size = [10, 20, 50, 100].includes(state[sizeKey]) ? state[sizeKey] : 20;
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(pages, Math.max(1, Math.trunc(Number(state[pageKey])) || 1));
    state[sizeKey] = size; state[pageKey] = page;
    if (!total) return `<div class="cf-funds-pagination cf-funds-pagination-empty"><span>共 0 ${unit}</span></div>`;
    if (people && pages === 1 && total <= 10) {
      return `<div class="cf-funds-pagination cf-history-people-count">共 ${total} ${unit}</div>`;
    }
    const button = (value, label, disabled) => `<button type="button" data-cf-action="funds-list-page" data-scope="${scope}" data-page="${value}"${disabled ? ' disabled' : ''}>${label}</button>`;
    return `<div class="cf-funds-pagination"><span>共 ${total} ${unit} · ${total ? (page - 1) * size + 1 : 0}–${Math.min(page * size, total)}</span><label>每页 <select data-cf-funds-page-size="${scope}" aria-label="${people ? '人员' : '批次'}每页条数">${[10, 20, 50, 100].map((value) => `<option value="${value}"${value === size ? ' selected' : ''}>${value} 条</option>`).join('')}</select></label><div class="cf-pagination-pages">${button(1, '首页', page === 1)}${button(page - 1, '上一页', page === 1)}<strong>第 ${page} / ${pages} 页</strong>${button(page + 1, '下一页', page === pages)}${button(pages, '尾页', page === pages)}</div><div class="cf-pagination-jump"><label>跳至 <input type="number" min="1" max="${pages}" value="${page}" data-cf-funds-jump="${scope}" aria-label="${people ? '人员' : '批次'}跳转页码"></label><button type="button" data-cf-action="funds-list-jump" data-scope="${scope}">跳转</button></div></div>`;
  }

function filteredHistory(formal = historyEntries(state.database)) {
    return formal.filter(batch=>(!state.historyYear||batch.year===state.historyYear)&&(!state.historyCategory||historyCategoryKey(batch)===state.historyCategory)&&(!state.historyProject||batch.projectKey===state.historyProject)&&(!state.historyGroup||batch.groups.includes(state.historyGroup))&&(!state.historyBatchSource||batch.sourceId===state.historyBatchSource)).map(batch=>{
      if(!state.historyGroup)return batch;
      const scoped={...batch,items:batch.items.filter(i=>i.groupName===state.historyGroup)},p=fundsProgress(scoped);
      if(scoped.historyStatus!=='cancelled')scoped.historyStatus=p.count&&p.count===p.paidCount?'completed':p.paidCents>0?'partial':'pending';
      return scoped;
    }).filter(batch=>(!state.historyStatus||batch.historyStatus===state.historyStatus)&&batchMatchesQuery(batch,text(state.disbursementQuery)));
  }

function renderHistoryPeople(b, formal, peopleOnly) {
    const laborCategories = new Set(state.database.disbursementCategories.filter(c => c.code === 'casual_labor').map(c => c.id));
    const isLabor = batch => batch.category === 'labor' || batch.templateKey === 'casual_labor' || laborCategories.has(batch.categoryId) || ['杂工工资','杂工','杂工补贴'].includes(batch.categoryName);
    const labor = isLabor(b);
    const allLabor = labor && state.historyPeopleScope === 'labor';
    const needle = text(state.historyPeopleQuery).replace(/\s+/g,'');
    const matches = (allLabor ? formal.filter(isLabor) : [b]).flatMap(batch => batch.items
      .filter(item => !state.historyEntryId || text(item.id)===state.historyEntryId)
      .filter(item => !needle || [item.name,item.householderName].some(name => text(name).replace(/\s+/g,'').includes(needle)))
      .map(item => ({batch,item})));
    const peoplePager = fundsPagination(matches.length,'people','条'), ps = state.historyPeoplePageSize;
    const linkKey = (...parts) => JSON.stringify(parts.map(text));
    const links = new Map((state.database.fundsResidentLinks || []).map(link => [
      linkKey(link.collection, link.batchId, link.groupId || '', link.rowId), link,
    ]));
    const residents = new Set((state.database.personnel || []).map(person => model.personId(person)));
    const personRows = matches.slice((state.historyPeoplePage-1)*ps,state.historyPeoplePage*ps).map(({batch,item}) => {
      const groupId = item.historyGroupId || '';
      const link = links.get(linkKey(batch.collection, batch.sourceId, groupId, item.id));
      const residentStatus = link?.status === 'pending'
        ? (link.sourceKey ? `<button type="button" class="cf-history-resident-link pending" data-cf-action="review-history-resident" data-key="${escapeHtml(link.sourceKey)}">待人工核对</button>` : '待人工核对')
        : link?.status === 'linked' && residents.has(text(link.recipientPersonId))
          ? `<button type="button" class="cf-history-resident-link" data-cf-action="open-history-resident" data-id="${escapeHtml(link.recipientPersonId)}">已关联</button>`
          : '<span class="text-secondary">未确认关联</span>';
      const key=escapeHtml(item.id),card=state.historyAccounts?.has(batch.historyKey+'|'+item.id)?item.bankCard:item.bankCard?'**** '+item.bankCard.slice(-4):'未填';
      const status = paymentLabels[item.paymentStatus] || ({partial:'部分发放',returned:'已退回'})[item.paymentStatus] || '待发放';
      const resultClass = item.paymentStatus === 'paid' ? 'paid' : item.paymentStatus === 'failed' ? 'failed' : 'unpaid';
      return `<tr>
        ${allLabor ? `<td class="cf-history-person-batch">${escapeHtml(batch.actualDate || batch.batchDate || '日期未填')}<small>${escapeHtml(batch.projectName)} · ${escapeHtml(batch.period || '')}</small></td>` : ''}
        <td><strong>${escapeHtml(item.name || '未填写')}</strong>${item.householderName && item.householderName !== item.name ? `<small>户主 ${escapeHtml(item.householderName)}</small>` : ''}<div class="cf-history-person-link">${residentStatus}</div></td>
        ${labor ? `<td class="cf-history-person-work">${escapeHtml(item.workItem || item.values?.workItem || item.originalData?.['用工事项'] || '—')}</td>` : ''}
        <td>${escapeHtml(item.groupName || '未分组')}</td>
        <td class="cf-history-person-numbers">${escapeHtml(text(item.quantity) || '—')}${text(item.unitPrice) ? `<small>单价 ¥${escapeHtml(item.unitPrice)}</small>` : ''}</td>
        <td class="cf-history-person-numbers"><strong>${money(item.paidAmountCents)}</strong>${item.amountCents !== item.paidAmountCents ? `<small>应发 ${money(item.amountCents)}</small>` : ''}</td>
        <td class="cf-history-account"><span>${escapeHtml(card)}</span>${item.bankCard ? `<div><button type="button" data-cf-action="history-account" data-id="${escapeHtml(batch.historyKey)}" data-item="${key}">${card === item.bankCard ? '隐藏' : '查看'}</button><button type="button" data-cf-action="history-copy-account" data-id="${escapeHtml(batch.historyKey)}" data-item="${key}">复制</button></div>` : ''}</td>
        <td><span class="cf-result-state ${resultClass}">${escapeHtml(status)}</span>${item.paymentNote ? `<small>${escapeHtml(item.paymentNote)}</small>` : ''}
          ${item.attempts.length ? `<details><summary>办理记录</summary>${item.attempts.map(a => `<p>${escapeHtml(a.date || '日期未填')} · ${escapeHtml(paymentLabels[a.status] || a.status)} · ${money(a.amountCents)} · ${escapeHtml(a.reason || a.note || '')}</p>`).join('')}</details>` : ''}</td>
      </tr>`;
    }).join('');
    const results = `<div class="cf-table-wrap" tabindex="0" role="region" aria-label="发放人员表格"><table class="cf-table cf-history-people-table"><thead><tr>
      ${allLabor ? '<th scope="col" class="cf-history-person-batch">发放日期 / 批次</th>' : ''}<th scope="col">${(globalThis.CommunityWorkModeUi?.text("收款人 / 居民档案")??"收款人 / 居民档案")}</th>${labor ? '<th scope="col" class="cf-history-person-work">用工事项</th>' : ''}<th scope="col">当次组别</th>
      <th scope="col" class="cf-history-person-numbers">计发数量</th><th scope="col" class="cf-history-person-numbers">实发金额</th><th scope="col" class="cf-history-account">当次账户</th><th scope="col">发放结果</th></tr></thead>
      <tbody>${personRows || `<tr><td colspan="${6 + Number(labor) + Number(allLabor)}" class="cf-empty">没有找到符合条件的人员明细</td></tr>`}</tbody></table></div>
      <div aria-live="polite">${peoplePager}</div>`;
    if (peopleOnly) return results;

    const p = fundsProgress(b);
    const unit = b.planId || b.contractFeeDistributionBatchId ? '户' : '人';
    const draft = b.workbenchDraft || {};
    const info = { 发放期间: b.period || draft.period, 发放日期: b.actualDate,
      经办人: draft.handler || b.handler || b.signers?.handler || b.operator,
      分配方案: b.metadataValues?.['contract-fee-allocation-scheme'] || draft.metadataValues?.['contract-fee-allocation-scheme'] || b.allocationStatement };
    for (const field of b.visualLayout?.metadataFields || []) {
      if (field.placement === 'hidden') continue;
      const value = field.key.startsWith('custom:') ? b.metadataValues?.[field.key.slice(7)] : b[field.key] ?? b.signers?.[field.key];
      if (text(value)) info[field.label] = value;
    }
    const source = b.importSource;
    const title = b.projectName || b.title || b.categoryName;
    return `<aside class="cf-history-detail" role="region" aria-label="批次人员明细">
      <section class="cf-panel cf-history-batch-overview">
        <button type="button" class="cf-history-back" data-cf-action="close-history-detail">← 返回发放历史</button>
        ${b.collection==='fundsWorkbookProjects'?`<button class="btn btn-outline" data-cf-action="history-original" data-id="${escapeHtml(b.historyKey)}">打开原项目</button>`:''}
        ${state.canFinance&&!b.externalPayment&&b.collection==='fundsWorkbookProjects'?`<button class="btn btn-outline" data-cf-action="finance-link" data-collection="fundsWorkbookProjects" data-id="${escapeHtml(b.sourceId)}">核对财务流水</button>`:''}
        <header class="cf-history-detail-heading">
          <div><h3 id="cf-history-detail-title" tabindex="-1">${escapeHtml(title)}</h3>
          ${b.categoryName && b.categoryName !== title ? `<span>${escapeHtml(b.categoryName)}</span>` : ''}</div>
          ${source?.originalId ? `<button type="button" class="btn btn-outline" data-cf-action="open-historical-original" data-id="${escapeHtml(b.id)}">打开归档原表</button>` : ''}
        </header>
        <dl class="cf-history-metadata">${Object.entries(info).filter(([,value]) => text(value)).map(([label,value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}
          ${source?.fileName ? `<div><dt>来源</dt><dd>${escapeHtml([source.fileName, source.sheetName].filter(Boolean).join(' · '))}</dd></div>` : ''}
        </dl>
        <dl class="cf-history-batch-metrics">
          <div><dt>应发金额</dt><dd>${money(p.totalCents)}</dd><span>共 ${p.count} ${unit}</span></div>
          <div><dt>实发金额</dt><dd class="cf-paid-money">${money(p.paidCents)}</dd><span>已足额发放 ${p.paidCount} ${unit}</span></div>
          <div><dt>待发金额</dt><dd class="${p.remainingCents ? 'cf-pending-money' : ''}">${money(p.remainingCents)}</dd><span>待发 ${p.remainingCount} ${unit}</span></div>
        </dl>
        ${root.FundsDuplicateReview?.historyHtml(b) || ''}
        ${b.corrections?.length ? `<details><summary>更正记录（${b.corrections.length}）</summary>${b.corrections.map(c => `<p>${escapeHtml(c.at || '')} · ${escapeHtml(c.reason || '')}</p>`).join('')}</details>` : ''}
      </section>
      <section class="cf-panel cf-history-people">
        <div class="cf-history-people-toolbar"><h4>人员明细</h4>
          ${state.historyEntryId?'<button id="cf-selected-entry" class="btn btn-outline" data-cf-action="clear-history-person">已定位原记录 · 查看全批次</button>':''}
          <div class="cf-history-people-search">
            <input type="search" id="cf-history-person-query" aria-label="人员姓名" placeholder="搜索人员姓名" value="${escapeHtml(state.historyPeopleQuery || '')}">
            ${labor ? `<select id="cf-history-person-scope" aria-label="姓名搜索范围"><option value="batch">当前批次</option><option value="labor"${allLabor ? ' selected' : ''}>历次杂工发放</option></select>` : ''}
            <button type="button" data-cf-action="clear-history-person">清除</button>
          </div>
        </div>
        <div class="cf-history-people-results">${results}</div>
      </section>
    </aside>`;
}

function renderFundsHistory({ peopleOnly = false, batchesOnly = false } = {}) {
    const formal = historyEntries(state.database);
    const batches = filteredHistory(formal);
    state.historyFiltered = batches;
    const selectedBatch = batches.find(b => b.historyKey === state.historyBatchId || b.collection === 'disbursementBatches' && b.id === state.historyBatchId);
    if (selectedBatch && state.historyDetailOpen) return renderHistoryPeople(selectedBatch, formal, peopleOnly);
    if (peopleOnly) return '';
    if (!selectedBatch) { state.historyDetailOpen = false; state.historyPeoplePage = 1; }
    const categories=state.database.disbursementCategories.filter(c=>!c.deletedAt&&c.active!==false).map(c=>({key:c.id,name:c.name}));
    for(const batch of formal)if(!categories.some(c=>c.key===historyCategoryKey(batch)))categories.push({key:historyCategoryKey(batch),name:batch.categoryName});
    const activeCategory=categories.find(c=>c.key===state.historyCategory);
    const pager=fundsPagination(batches.length),size=state.disbursementPageSize;
    const statusNames={pending:'待发放',partial:'部分发放',completed:'已发放',cancelled:'已撤销'};
    const rows=batches.slice((state.disbursementPage-1)*size,state.disbursementPage*size).map(batch=>{
      const p=fundsProgress(batch),id=escapeHtml(batch.historyKey),isRegular=batch.collection==='disbursementBatches';
      const canLink=isRegular||!batch.externalPayment&&batch.collection==='fundsWorkbookProjects';
      const financeStatus=state.canFinance&&root.FundsFinanceLinks&&canLink?root.FundsFinanceLinks.summary(state.database,{collection:batch.collection,batchId:batch.id}).status:'';
      return `<tr data-cf-action="history-batch" data-id="${id}" tabindex="0" class="${selectedBatch?.historyKey===batch.historyKey?'cf-history-selected':''}"><td>${escapeHtml(batch.actualDate||'尚未登记')}<small>期间：${escapeHtml(batch.period||batch.year||'未填')}</small></td><td><strong>${escapeHtml(batch.projectName||batch.title||batch.categoryName)}</strong><small>${escapeHtml(batch.categoryName)}</small></td><td>${escapeHtml(batch.groups.join('、')||'未分组')}</td><td>${p.paidCount} / ${p.count} ${batch.planId||batch.contractFeeDistributionBatchId?'户':'人'}</td><td class="cf-money-cell">${money(p.totalCents)}</td><td class="cf-money-cell cf-paid-money">${money(p.paidCents)}</td><td class="cf-money-cell cf-pending-money">${money(p.remainingCents)}</td><td><span class="cf-badge ${batch.historyStatus==='completed'?'ok':'warn'}">${statusNames[batch.historyStatus]}</span><small>${batch.printed?'已打印':'未记录打印'}</small></td>${state.canFinance?`<td>${batch.externalPayment?'上级直发':canLink?`<button data-cf-action="finance-link" data-collection="${escapeHtml(batch.collection)}" data-id="${escapeHtml(batch.id)}">${escapeHtml(root.FundsFinanceUI?.labels?.[financeStatus]||'未关联')}</button>`:'—'}</td>`:''}<td><div class="cf-row-actions"><button data-cf-action="history-batch" data-id="${id}">查看详情</button><button data-cf-action="history-original" data-id="${id}">原表 / 打印</button>${isRegular?`<button data-cf-action="copy-disbursement-batch" data-id="${escapeHtml(batch.id)}">${['position_salary','public_service'].includes(batch.templateKey)||categoryEntryMode(state.database.disbursementCategories.find(c=>c.id===batch.categoryId)||{})==='recurring'?'复用人员及金额':'复用本期人员'}</button>`:''}${batch.historyStatus==='pending'&&isRegular?`<button data-cf-action="recycle-disbursement-batch" data-id="${escapeHtml(batch.id)}">移入回收站</button>`:''}</div></td></tr>`;
    }).join('');
    const totals=batches.reduce((n,b)=>{const p=fundsProgress(b);return {paid:n.paid+p.paidCents,remaining:n.remaining+p.remainingCents};},{paid:0,remaining:0});
    const list = `<section class="cf-panel cf-history cf-history-list"><div class="cf-panel-head"><div><h3>${escapeHtml(activeCategory?.name||'全部类别')} · 历史批次</h3><span role="status">${state.historyYear?escapeHtml(state.historyYear)+' 年':'全部年度'} · 共 ${batches.length} 笔 · 已发 <b class="cf-paid-money">${money(totals.paid)}</b> · 待发 <b class="cf-pending-money">${money(totals.remaining)}</b></span></div></div><div class="cf-table-wrap"><table class="cf-table cf-history-table"><thead><tr><th>实际发放日期 / 期间</th><th>项目 / 类型</th><th>小组</th><th>已发 / 总数</th><th>应发金额</th><th>实发金额</th><th>待发金额</th><th>状态 / 打印</th>${state.canFinance?'<th>流水核对</th>':''}<th>操作</th></tr></thead><tbody>${rows || `<tr><td colspan="${state.canFinance ? 10 : 9}" class="cf-empty">当前筛选条件下暂无记录。</td></tr>`}</tbody></table></div>${pager}</section>`;
    if (batchesOnly) return list;
    const annual = formal.filter(b => !state.historyYear || b.year === state.historyYear);
    const years=[...new Set([String(new Date().getFullYear()),...formal.map(b=>b.year).filter(Boolean)])].sort().reverse();
    const projects=[...new Map(annual.filter(b=>!state.historyCategory||historyCategoryKey(b)===state.historyCategory).map(b=>[b.projectKey,b.projectName])).entries()];
    const groups=[...new Set(annual.filter(b=>!state.historyProject||b.projectKey===state.historyProject).flatMap(b=>b.groups))].sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
    const options=(rows,value)=>rows.map(([key,label])=>`<option value="${escapeHtml(key)}"${key===value?' selected':''}>${escapeHtml(label)}</option>`).join('');
    const filter=(key,label,rows,value)=>`<label>${label}<select data-cf-history-filter="${key}" aria-label="${label}">${options([['','全部'+label],...rows],value)}</select></label>`;
    const visibleCategories=state.historyCategoriesExpanded?categories.filter(c=>c.name.includes(state.historyCategoryQuery||'')):categories.slice(0,8);
    const categoryButton=(key,name,rows)=>`<button type="button" class="cf-history-category${key===state.historyCategory?' active':''}" data-cf-action="history-category" data-category="${escapeHtml(key)}" aria-pressed="${key===state.historyCategory}"><strong>${escapeHtml(name)}</strong><span>${rows.length} 笔</span><b>已发 ${money(rows.reduce((n,b)=>n+fundsProgress(b).paidCents,0))}</b></button>`;
    return `${state.historyReturnPlan?'<button class="btn btn-outline" data-cf-action="history-back-project">← 返回承包费项目</button>':''}<section class="cf-panel cf-history cf-history-controls"><div class="cf-history-filter">${filter('year','年度',years.map(y=>[y,y+' 年']),state.historyYear)}${filter('category','类别',categories.map(c=>[c.key,c.name]),state.historyCategory)}${filter('project','项目',projects,state.historyProject)}${filter('group','小组',groups.map(g=>[g,g]),state.historyGroup)}${filter('status','发放状态',Object.entries(statusNames),state.historyStatus)}<div class="cf-row-actions cf-funds-search"><input id="cf-disbursement-query" value="${escapeHtml(state.disbursementQuery)}" placeholder="姓名、项目、期间或银行卡" aria-label="搜索发放历史"><button data-cf-action="query-disbursement-batches">查询</button><button data-cf-action="clear-disbursement-query">清除</button><button data-cf-action="export-history"${batches.length?'':' disabled'}>导出筛选结果</button><button data-cf-view="recycle-bin">回收站</button></div></div><details class="cf-history-category-fold"><summary>按类别快速查看</summary><div class="cf-history-category-head">${categories.length>8?`<button data-cf-action="history-expand-categories">查看全部类别（${categories.length}）</button>${state.historyCategoriesExpanded?`<input id="cf-history-category-query" aria-label="搜索类别" placeholder="搜索类别" value="${escapeHtml(state.historyCategoryQuery)}">`:''}`:''}</div><div class="cf-history-categories">${categoryButton('','全部类别',annual)+visibleCategories.map(c=>categoryButton(c.key,c.name,annual.filter(b=>historyCategoryKey(b)===c.key))).join('')}</div></details></section><div class="cf-history-batch-results">${list}</div>`;
  }

function batchSyncBadge(batch) { if (!batch.items?.length) return ''; const status = model.disbursementBatchSyncStatus(batch, state.database.personnel); if (status.code !== 'synced' && status.count === 0) return ''; return `<button class="cf-badge ${status.code === 'synced' ? 'ok' : 'warn'}" data-cf-action="preview-template-sync" data-id="${escapeHtml(batch.id)}">${escapeHtml(status.label)}</button>`; }

function renderFundsTable(batches) {
    const rows = batches.map((batch) => {
      const summary = model.summarizeDisbursementBatch(batch); const id = escapeHtml(batch.id); const complete = batch.status === 'completed';
      const hasPeople = summary.recipientCount > 0, emptyDraft = !hasPeople && !!batch.templateKey && ['draft', 'prepared'].includes(batch.status);
      const action = batch.templateKey ? (complete ? 'preview-template' : ['printed', 'partial'].includes(batch.status) ? 'complete-template' : ['draft', 'prepared'].includes(batch.status) ? 'edit-template-batch' : 'preview-template') : 'view-disbursement';
      const label = emptyDraft ? '添加人员' : complete ? '查看记录 / 重新打印' : ['printed', 'partial'].includes(batch.status) && batch.templateKey ? '登记发放结果' : ['draft', 'prepared'].includes(batch.status) ? '继续填写' : '继续办理';
      return `<tr data-cf-batch-id="${id}"><td><strong>${escapeHtml(batch.title || batch.categoryName || templateLabel(batch.templateKey))}</strong><span class="cf-batch-period">${escapeHtml(batch.period || '未填期间')} · ${escapeHtml(batch.batchDate || '未填日期')}</span>${batch.isTest ? '<span class="cf-badge warn">测试数据</span>' : ''}</td><td>${statusBadge(batch.status)}${emptyDraft ? '<span class="cf-batch-note">待添加人员</span>' : ''}</td><td class="cf-money-cell">${money(summary.totalCents)}</td><td>${summary.recipientCount} 人</td><td><div class="cf-row-actions"><button class="cf-next-action" data-cf-action="${action}" data-id="${id}">${label}</button><details class="cf-batch-more"><summary>更多</summary><div>${!complete && !batch.templateKey ? `<button data-cf-action="review-disbursement" data-id="${id}">审核</button><button data-cf-action="pay-disbursement" data-id="${id}">发放完成</button>` : ''}${batch.templateKey && hasPeople ? `<button data-cf-action="preview-template" data-id="${id}">打印预览</button>${!batch.isTest ? batchSyncBadge(batch) : ''}` : ''}${state.canFinance && !batch.isTest && root.FundsFinanceLinks?.paidCents(batch) > 0 ? `<button data-cf-action="finance-link" data-id="${id}">流水核对</button>` : ''}${hasPeople ? `<button data-cf-action="copy-disbursement-batch" data-id="${id}">复用人员</button>` : ''}<button data-cf-action="recycle-disbursement-batch" data-id="${id}">移入回收站</button>${batch.notes ? `<span>${escapeHtml(batch.notes)}</span>` : ''}</div></details></div></td></tr>`;
    }).join('');
    return `<div class="cf-table-wrap"><table class="cf-table cf-funds-table"><colgroup><col class="cf-col-batch"><col class="cf-col-status"><col class="cf-col-amount"><col class="cf-col-people"><col class="cf-col-actions"></colgroup><thead><tr><th>款项 / 期间</th><th>状态</th><th class="cf-money-cell">合计金额</th><th>人数</th><th>下一步</th></tr></thead><tbody>${rows || '<tr><td colspan="5"><div class="cf-empty">暂无记录。</div></td></tr>'}</tbody></table></div>`;
  }

function renderDisbursementList(kind) {
    const includeTests = state.view === 'archive-all';
    const status = ['all', 'unfinished', 'completed'].includes(kind) ? kind : 'unfinished';
    const query = text(state.disbursementQuery);
    const scope = state.database.disbursementBatches.filter((batch) => !batch.recycleInfo && !batch.deletedAt && (includeTests || !batch.isTest));
    const searched = scope.filter((batch) => batchMatchesQuery(batch, query));
    const matchesStatus = (batch, value) => value === 'all' || (value === 'completed' ? batch.status === 'completed' : batch.status !== 'completed');
    const batches = searched.filter((batch) => matchesStatus(batch, status)).sort((a, b) => text(b.updatedAt || b.completedAt || b.createdAt).localeCompare(text(a.updatedAt || a.completedAt || a.createdAt)));
    const pager = fundsPagination(batches.length), size = state.disbursementPageSize;
    const labels = { all: '全部发放', unfinished: '未完成发放', completed: '已完成发放' };
    const tabs = [['all', '全部'], ['unfinished', '未完成'], ['completed', '已完成']].map(([key, label]) => `<button type="button" class="${status === key ? 'active' : ''}" data-cf-action="batch-list-status" data-status="${key}" aria-pressed="${status === key}">${label}<span>${searched.filter((batch) => matchesStatus(batch, key)).length}</span></button>`).join('');
    const emptyTitle = query ? '没有匹配的发放批次' : status === 'unfinished' ? '暂无待办理批次' : status === 'completed' ? '暂无已完成批次' : '暂无发放批次';
    const emptyHint = query ? '可更换关键词，或清除搜索后重新查看。' : status === 'unfinished' ? '当前没有需要继续办理的记录，可从上方新建发放。' : '新建或导入发放资料后，会在这里显示。';
    const empty = `<div class="cf-batch-empty" role="status"><span aria-hidden="true">${query ? '⌕' : '✓'}</span><strong>${emptyTitle}</strong><p>${emptyHint}</p>${query ? '<button type="button" class="btn btn-outline" data-cf-action="clear-disbursement-query">清除搜索</button>' : ''}</div>`;
    return `<section class="cf-panel cf-batch-list-controls"><div class="cf-panel-head"><div><div class="cf-batch-title"><button type="button" class="cf-panel-link" data-cf-view="${includeTests ? 'all' : 'overview'}">← ${includeTests ? '返回发放记录' : '返回办理首页'}</button><h3>${labels[status]}</h3></div></div>${includeTests ? '<span class="cf-badge warn" title="测试资料不计入正式发放统计">含测试批次</span>' : ''}<button type="button" class="btn btn-outline" data-cf-view="recycle-bin">回收站</button></div><div class="cf-batch-list-toolbar"><div class="cf-list-tabs" role="group" aria-label="批次办理状态">${tabs}</div><div class="cf-row-actions cf-funds-search"><input id="cf-disbursement-query" value="${escapeHtml(query)}" placeholder="搜索款项、期间、姓名、组别或卡号" aria-label="搜索办理批次"><button type="button" class="btn btn-outline" data-cf-action="query-disbursement-batches">查询</button><button type="button" class="btn btn-outline" data-cf-action="clear-disbursement-query">清除搜索</button></div></div></section>
      <section class="cf-panel cf-history cf-history-list cf-batch-list${batches.length ? '' : ' is-empty'}">${batches.length ? '' : `<div class="cf-panel-head"><h3>${labels[status]}</h3><span class="text-secondary">0 笔${query ? ' · 搜索结果' : ''}</span></div>`}${batches.length ? renderFundsTable(batches.slice((state.disbursementPage - 1) * size, state.disbursementPage * size)) : empty}${pager}</section>`;
  }

function renderTemplateLibrary() {
    const templates = state.database.disbursementTemplates || [];
    const rows = templates.filter((template) => template.active !== false).map((template) => `<tr><td><strong>${escapeHtml(template.name)}</strong><br><span class="text-secondary">${template.builtIn ? '默认模板（可修改）' : '自定义模板'}</span></td><td>${escapeHtml(template.paper)} · ${template.orientation === 'landscape' ? '横向' : '纵向'} · 每页 ${escapeHtml(template.rowsPerPage)} 人</td><td>${escapeHtml((template.fields || []).join('、'))}</td><td><div class="cf-row-actions"><button data-cf-action="new-template-batch" data-template="${escapeHtml(template.key)}" data-template-id="${escapeHtml(template.id)}">使用</button><button data-cf-action="edit-template" data-id="${escapeHtml(template.id)}">修改</button><button data-cf-action="copy-template" data-id="${escapeHtml(template.id)}">复制</button><button data-cf-action="delete-template" data-id="${escapeHtml(template.id)}">删除</button></div></td></tr>`).join('');
    return `<div class="cf-panel"><div class="cf-panel-head"><div><h3>发放模板</h3><span class="text-secondary">修改或删除模板只影响今后新建的批次；已保存和历史发放表始终保留自己的版式快照。</span></div><button class="btn btn-primary" data-cf-action="new-template">＋ 新建模板</button></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>模板</th><th>打印设置</th><th>字段</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="4"><div class="cf-empty">暂无可用模板，请新建模板。</div></td></tr>'}</tbody></table></div></div>`;
  }

function renderDisbursementRecycleBin() {
    const rows = [...state.database.disbursementRecycleBin].sort((a, b) => text(b.recycleInfo?.recycledAt).localeCompare(text(a.recycleInfo?.recycledAt))).map((batch) => { const summary = model.summarizeDisbursementBatch(batch); return `<tr><td><strong>${escapeHtml(batch.categoryName || templateLabel(batch.templateKey))}</strong><br><span class="text-secondary">${escapeHtml(batch.period)}</span></td><td>${money(summary.totalCents)} · ${summary.recipientCount} 人</td><td>${escapeHtml(batch.recycleInfo?.recycledAt || '')}</td><td><div class="cf-row-actions"><button data-cf-action="restore-disbursement-batch" data-id="${batch.id}">恢复</button><button class="btn btn-danger" data-cf-action="purge-disbursement-batch" data-id="${batch.id}">彻底清除</button></div></td></tr>`; }).join('');
    return `<div class="cf-panel"><div class="cf-panel-head"><div><h3>资金发放回收站</h3><span class="text-secondary">恢复后将回到原有状态；彻底清除不可恢复。</span></div><button class="cf-panel-link" data-cf-view="all">← 返回发放记录</button></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>批次</th><th>金额 / 人数</th><th>移入时间</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="4"><div class="cf-empty">回收站为空。</div></td></tr>'}</tbody></table></div></div>`;
  }

function templateLabel(templateKey) {
    return ({ position_salary: '岗位工资/补贴（A5）', public_service: '公共服务报酬（A5）', casual_labor: '杂工补贴（A5）', contract_fee: '承包费（A4）' })[templateKey] || '通用发放';
  }

function templateFor(templateRef, batch = null) {
    const templates = state.database.disbursementTemplates || [];
    return batch?.templateSnapshot || templates.find((item) => item.id === templateRef || item.key === templateRef) || null;
  }

function residentLabel(person) {
    const idCard = text(person.id_card || person.idCard); const bankCard = model.defaultBankCard(person);
    const tail = idCard ? `身份证尾号${idCard.slice(-4)}` : (bankCard ? `卡尾号${bankCard.slice(-4)}` : '无证件尾号');
    return `${model.personName(person)} · ${model.personGroup(person) || '未分组'} · ${tail}`;
  }

function renderProfiles(category) {
    const recurring = categoryEntryMode(category) === 'recurring';
    const rows = rosterForCategory(category).sort((a, b) => text(a.name).localeCompare(text(b.name))).map((profile) => `<tr><td><strong>${escapeHtml(profile.name)}</strong><br><span class="text-secondary">${escapeHtml(profile.groupName || '未分组')} · ${profile.personId ? '关联居民档案' : '手工添加'}</span></td><td>${escapeHtml(profile.role || profile.responsibilityArea || '—')}</td>${recurring ? `<td>${money(profile.standardCents)}</td>` : ''}<td>${escapeHtml(profile.bankCard ? `尾号 ${profile.bankCard.slice(-4)}` : '未填写')}</td><td>${profile.active === false ? '已停用' : '使用中'}</td><td><button data-cf-action="edit-profile" data-id="${escapeHtml(profile.id)}">编辑</button></td></tr>`).join('');
    return `<div class="cf-panel"><div class="cf-panel-head"><div><h3>本类别常用人员</h3><p>${recurring ? '可保存个人默认标准，新建批次后仍可按本期修改。' : '只保存人员资料，本期金额通过逐人填写、批量填入或模板规则计算。'}</p></div><div class="cf-row-actions"><button data-cf-action="import-profiles">从 Excel 导入</button><button class="btn btn-primary" data-cf-action="new-profile">＋ 添加人员</button></div></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>人员</th><th>岗位 / 负责区域</th>${recurring ? '<th>默认标准</th>' : ''}<th>银行卡</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows || `<tr><td colspan="${recurring ? 6 : 5}"><div class="cf-empty">本类别暂无常用人员；新建批次时仍可临时添加或导入。</div></td></tr>`}</tbody></table></div></div>`;
  }

function renderSubsidyLedgers() {
    const ledgers = state.database.farmlandSubsidyLedgers;
    const recycledLedgers = ledgers.filter(model.isFarmlandSubsidyRecycled).length;
    const recycledRecords = ledgers.reduce((count, ledger) => count + (ledger.records || []).filter(model.isFarmlandSubsidyRecycled).length, 0);
    const rows = ledgers.filter((ledger) => !model.isFarmlandSubsidyRecycled(ledger)).sort((a, b) => text(b.year).localeCompare(text(a.year))).map((ledger) => {
      const summary = model.summarizeFarmlandSubsidyLedger(ledger), validation = model.validateFarmlandSubsidyLedger(ledger), id = escapeHtml(ledger.id);
      return `<tr><td><strong>${escapeHtml(ledger.year)} 年</strong><br><span class="text-secondary">${escapeHtml(ledger.villageName || '未填写单位')}</span></td><td>${summary.totalRecords} 人<br><span class="text-secondary">${(globalThis.CommunityWorkModeUi?.text("村干部 ")??"村干部 ")}${summary.villageCadreRecords.length} 人</span></td><td>${money(summary.totalAmountCents)}</td><td>${validation.pendingRecordCount === 0 ? '<span class="cf-badge ok">核对通过</span>' : `<button class="cf-badge warn cf-issue-button" data-cf-action="resolve-subsidy-issues" data-id="${id}">${validation.pendingRecordCount} 项待处理 · 去处理</button>`}</td><td>${escapeHtml(ledger.corrections?.length || 0)} 次更正<br><button data-cf-action="subsidy-audit" data-id="${id}">操作记录</button></td><td><div class="cf-row-actions cf-subsidy-actions"><button data-cf-action="edit-subsidy" data-id="${id}">管理明细</button><button data-cf-action="resolve-subsidy-issues" data-id="${id}">处理异常</button><button data-cf-action="view-subsidy" data-id="${id}">主表与附件</button><button data-cf-action="export-subsidy" data-id="${id}">导出五张表</button><button class="cf-subsidy-danger" data-cf-action="recycle-subsidy-ledger" data-id="${id}">移入回收站</button></div></td></tr>`;
    }).join('');
    return `<div class="cf-panel cf-subsidy-ledgers"><div class="cf-panel-head"><h3>年度地力补贴关联台账</h3><div class="cf-row-actions"><button data-cf-action="subsidy-recycle-bin">回收站（${recycledLedgers} 份 / ${recycledRecords} 条）</button><button data-cf-action="import-subsidy">导入整套 Excel</button><button class="btn btn-primary" data-cf-action="new-subsidy">＋ 新建年度台账</button></div></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>年度 / 单位</th><th>对象</th><th>补贴金额</th><th>核对</th><th>更正与操作</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="6"><div class="cf-empty">暂无有效台账。可导入整套 Excel、新建台账，或从回收站恢复。</div></td></tr>'}</tbody></table></div></div>`;
  }

function renderContractFeeDistributionPlans() {
    const matchesQuery = (value) => !text(state.contractFeeQuery) || text(value).toLowerCase().includes(text(state.contractFeeQuery).toLowerCase());
    const plans = [...state.database.contractFeeDistributionPlans].filter(plan=>!plan.recycleInfo).filter((plan) => [plan.year, plan.parcelName, contractFor(plan.contractId)?.name, ...(plan.groups || []).flatMap((group) => [group.groupName, ...(group.items || []).flatMap((item) => [item.name, item.idCard, item.bankCard])])].some(matchesQuery)).sort((left, right) => text(right.year).localeCompare(text(left.year)) || text(right.createdAt).localeCompare(text(left.createdAt)));
    const rows = plans.map((plan) => {
      const summary = model.validateContractFeeDistributionPlan(plan);
      const peopleCount = plan.groups.reduce((sum, group) => sum + group.items.filter((item) => item.active !== false).length, 0);
      const batches = state.database.contractFeeDistributionBatches.filter((batch) => batch.planId === plan.id);
      const groupLabel = plan.groups.map((group) => `${group.groupName} ${money(group.allocatedAmountCents)}`).join('；');
      return `<tr><td><strong>${escapeHtml(plan.parcelName)}</strong><br><span class="text-secondary">${escapeHtml(plan.year)} 年${plan.contractId ? ` · ${escapeHtml(contractFor(plan.contractId)?.name || '已关联合同')}` : ''}</span></td><td>${escapeHtml(groupLabel || '—')}</td><td>${peopleCount} 人<br><span class="text-secondary">${plan.groups.length} 个组</span></td><td>${money(plan.distributableAmountCents)}<br><span class="text-secondary">留存 ${money(plan.retainedAmountCents)}</span></td><td>${summary.ok ? '<span class="cf-badge ok">方案已平账</span>' : `<span class="cf-badge warn">${escapeHtml(summary.errors[0] || '待核对')}</span>`}<br><span class="text-secondary">已生成 ${batches.length} 批</span></td><td><div class="cf-row-actions"><button data-cf-action="edit-contract-fee-plan" data-id="${escapeHtml(plan.id)}">方案与组别</button><button data-cf-action="copy-contract-fee-plan" data-id="${escapeHtml(plan.id)}">复制到新年度</button><button class="btn btn-primary" data-cf-action="new-contract-fee-distribution-batch" data-id="${escapeHtml(plan.id)}">生成发放批次</button></div></td></tr>`;
    }).join('');
    const batchRows = [...state.database.contractFeeDistributionBatches].filter((batch) => [batch.year, batch.parcelName, ...(batch.groups || []).flatMap((group) => [group.groupName, ...(group.items || []).flatMap((item) => [item.name, item.idCard, item.bankCard])])].some(matchesQuery)).sort((left, right) => text(right.createdAt).localeCompare(text(left.createdAt))).slice(0, 8).map((batch) => {
      const printBatch = findById('disbursementBatches', batch.printBatchId); const summary = model.summarizeContractFeeDistributionBatch(batch);
      return `<tr><td><strong>${escapeHtml(batch.parcelName)}</strong><br><span class="text-secondary">${escapeHtml(batch.year)} 年 · ${escapeHtml(batch.batchDate || '未填写日期')}</span></td><td>${summary.groups.map((group) => `${escapeHtml(group.groupName)} ${money(group.finalAmountCents)}`).join('<br>')}</td><td>${money(summary.totalCents)}</td><td>${printBatch ? statusBadge(printBatch.status) : '<span class="cf-badge warn">待生成预览</span>'}</td><td><div class="cf-row-actions"><button data-cf-action="open-contract-fee-distribution-batch" data-id="${escapeHtml(batch.id)}">打开 / 打印预览</button><button data-cf-action="apply-contract-fee-batch-to-plan" data-id="${escapeHtml(batch.id)}">回写本次名单</button></div></td></tr>`;
    }).join('');
    return `<div class="cf-panel"><div class="cf-panel-head"><div><h3>承包费年度发放</h3><span class="text-secondary">${(globalThis.CommunityWorkModeUi?.text("先建立地块年度方案和各组固定金额，再维护实际收款人台账；不会自动加入本组全部居民。")??"先建立地块年度方案和各组固定金额，再维护实际收款人台账；不会自动加入本组全部居民。")}</span></div><div class="cf-row-actions"><input id="cf-contract-fee-query" value="${escapeHtml(state.contractFeeQuery)}" placeholder="地块、年度、组别、姓名、身份证或卡号"><button data-cf-action="query-contract-fee">查询</button><button data-cf-action="clear-contract-fee-query">清除</button><button data-cf-action="import-contract-fee-distribution">上传承包费 Excel</button><button class="btn btn-primary" data-cf-action="new-contract-fee-plan">＋ 建立年度方案</button></div></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>地块 / 年度</th><th>各组固定应发</th><th>收款人台账</th><th>本年度金额</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="6"><div class="cf-empty">先建立一份“地块—年度—组别固定金额”方案，再逐组导入或维护收款人。</div></td></tr>'}</tbody></table></div></div><div class="cf-panel"><div class="cf-panel-head"><h3>承包费发放批次</h3><span class="text-secondary">批次会使用当前台账生成独立 A4 打印预览；打印版式沿用资金发放工作台。</span></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>地块 / 年度</th><th>组别小计</th><th>发放总额</th><th>状态</th><th>操作</th></tr></thead><tbody>${batchRows || '<tr><td colspan="5"><div class="cf-empty">暂无承包费发放批次。</div></td></tr>'}</tbody></table></div></div>`;
  }

function renderLedgers() {
    const contracts = state.evidenceContractId ? state.database.resourceContracts.filter((item) => text(item.id) === text(state.evidenceContractId)) : state.database.resourceContracts;
    const rows = contracts.map((contract) => {
      const ledger = ledgerForContract(contract.id);
      const groupNames = ledger ? [...new Set(ledger.items.map((item) => item.groupName))].filter(Boolean) : [];
      return `<tr><td><strong>${escapeHtml(contract.name)}</strong><br><span class="text-secondary">${escapeHtml(contract.startDate)} 至 ${escapeHtml(contract.endDate)}</span></td><td>${ledger ? '<span class="cf-badge ok">已建立</span>' : '<span class="cf-badge warn">未建立</span>'}</td><td>${ledger?.items.length || 0} 人</td><td>${escapeHtml(groupNames.join('、') || '—')}</td><td><div class="cf-row-actions">${ledger ? `<button data-cf-action="view-ledger" data-id="${ledger.id}">查看台账</button><button data-cf-action="new-batch" data-id="${ledger.id}">新建发放批次</button>` : `<button data-cf-action="import-ledger" data-id="${contract.id}">首次导入</button>`}</div></td></tr>`;
    }).join('');
    const sourceHint = state.evidenceContractId ? '<span class="cf-badge ok">已按 AI 查询来源定位</span>' : '<span class="text-secondary">一份合同保留一份长期台账，后续不必重复上传 Excel</span>';
    return `<div class="cf-panel"><div class="cf-panel-head"><h3>合同发放台账</h3>${sourceHint}</div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>合同</th><th>状态</th><th>${(globalThis.CommunityWorkModeUi?.text("居民数")??"居民数")}</th><th>涉及组别</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="5"><div class="cf-empty">请先新建合同。</div></td></tr>'}</tbody></table></div></div>`;
  }

function renderBatches() {
    const rows = [...state.database.contractFeeBatches].sort((left, right) => text(right.createdAt).localeCompare(text(left.createdAt))).map((batch) => {
      const summary = model.summarizeBatch(batch);
      const paid = batch.items.filter((item) => item.paymentStatus === 'paid').length;
      return `<tr><td><strong>${escapeHtml(batch.contractName)}</strong><br><span class="text-secondary">${escapeHtml(batch.batchDate || '未填写日期')}</span></td><td>${statusBadge(batch.status)}</td><td>${money(summary.totalCents)}</td><td>${paid}/${batch.items.length} 人</td><td>${summary.differenceCents ? `${money(summary.differenceCents)}<br><span class="text-secondary">${escapeHtml(batch.differenceExplanation || '待说明')}</span>` : '无差额'}</td><td><div class="cf-row-actions"><button data-cf-action="edit-batch" data-id="${batch.id}">${batch.status === 'draft' ? '编辑核对' : '查看'}</button><button data-cf-action="export-batch" data-id="${batch.id}">按组导出</button><button data-cf-action="payment-results" data-id="${batch.id}">登记结果</button><button data-cf-action="advance" data-id="${batch.id}">垫付记录</button>${state.canFinance && root.FundsFinanceLinks?.paidCents(batch) > 0 ? `<button data-cf-action="finance-link" data-collection="contractFeeBatches" data-id="${escapeHtml(batch.id)}">流水核对</button>` : ''}</div></td></tr>`;
    }).join('');
    return `<div class="cf-panel"><div class="cf-panel-head"><h3>发放记录</h3><span class="text-secondary">历史欠发单独保留，不自动并入新批次</span></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>合同 / 发放日</th><th>状态</th><th>发放总额</th><th>成功人数</th><th>合同差额</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="6"><div class="cf-empty">暂无发放批次。</div></td></tr>'}</tbody></table></div></div>`;
  }

function renderIssues() {
    const itemRows = state.database.contractFeeBatches.flatMap((batch) => batch.items.filter((item) => ['failed', 'unpaid'].includes(item.paymentStatus)).map((item) => `<tr><td>${escapeHtml(batch.contractName)}</td><td>${escapeHtml(item.groupName)}</td><td>${escapeHtml(item.name)}</td><td>${money(item.finalAmountCents)}</td><td>${statusBadge(item.paymentStatus)}</td><td>${escapeHtml(item.paymentNote || '—')}</td><td><button class="btn btn-outline" data-cf-action="payment-results" data-id="${batch.id}">处理</button></td></tr>`)).join('');
    const advances = state.database.contractFeeAdvances.filter((item) => item.status === 'pending_reimbursement').map((advance) => {
      const contract = contractFor(advance.contractId);
      return `<tr><td>${escapeHtml(contract?.name || '未知合同')}</td><td colspan="2">${(globalThis.CommunityWorkModeUi?.text("居委会垫付")??"居委会垫付")}</td><td>${money(advance.amountCents)}</td><td>${statusBadge(advance.status)}</td><td>${escapeHtml(advance.advancedDate)}</td><td><button class="btn btn-outline" data-cf-action="reimburse" data-id="${advance.id}">登记归还</button></td></tr>`;
    }).join('');
    return `<div class="cf-panel"><div class="cf-panel-head"><h3>待处理事项</h3><span class="text-secondary">失败、未发放和待归还垫付款持续保留</span></div><div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>合同</th><th>组别</th><th>姓名 / 类型</th><th>金额</th><th>状态</th><th>说明 / 日期</th><th>操作</th></tr></thead><tbody>${itemRows}${advances}${!itemRows && !advances ? '<tr><td colspan="7"><div class="cf-empty">目前没有待处理事项。</div></td></tr>' : ''}</tbody></table></div></div>`;
  }

    return { managementCategoryFor, templatesForCategory, categoryBatches, categoryFlow, categoryEntryMode, settingsCategoryFor, rosterForCategory, categoryDisplayName, renderSpecialEntries, renderManagementCategory, renderFundsSettings, renderFundsSettingsCategory, renderOverview, filteredHistory, batchMatchesQuery, historyCategoryKey, renderFundsHistory, batchSyncBadge, renderFundsTable, renderDisbursementList, renderTemplateLibrary, renderDisbursementRecycleBin, templateLabel, templateFor, residentLabel, renderProfiles, renderSubsidyLedgers, renderContractFeeDistributionPlans, renderLedgers, renderBatches, renderIssues };
  };
})(typeof window === 'undefined' ? globalThis : window);
