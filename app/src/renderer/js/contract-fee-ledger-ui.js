'use strict';

(function contractFeeLedgerUi(root) {
  const text = (value) => String(value ?? '').trim();
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
  const state = { host: null, context: null, mode: 'overview', year: '', draft: null, expected: null, groupId: '', query: '', page: 1, pageSize: 20, selected: new Set(), showRemoved: false, wizardSource: 'excel', importPreview: null, preparedImport: null, browse:'parcel', overviewQuery:'', detailTab:'groups', detailYear:'', tool:'', dirty:false };
  const allocationLabels = { population: '按人口', acreage: '按亩数', custom: '按自定义依据', fixed: '逐户固定金额' };
  const operatorLabels = { add: '加', subtract: '减', multiply: '乘', divide: '除' };
  const normalizedPlans=new WeakMap();
  let renderedRosters=new Map();
  const policy=()=>model().workspacePolicy||root.ContractWorkspacePolicy;
  const frozen=(planId,groupId)=>policy().locked(state.context.database,planId,groupId);
  const navigationContext=()=>({state,plans:plans(),year:selectedYear(),db:state.context.database,model:model(),sourceUsed,orderedGroups,canFinance:state.context.canFinance});
  const model = () => state.context.model;
  const money = (cents) => `¥${model().centsToYuan(Number(cents || 0))}`;
  const decimalText=(value,digits=2)=>value===null||value===undefined||value===''?'':Number.isFinite(Number(value))?Number(value).toFixed(digits):text(value);
  const identifier = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  function plans() {return (state.context.database.contractFeeDistributionPlans||[]).filter(p=>!p.recycleInfo).map(raw=>{if(!normalizedPlans.has(raw)){try{normalizedPlans.set(raw,model().normalizeContractFeeDistributionPlan(raw,{id:raw.id}));}catch{normalizedPlans.set(raw,raw);}}return normalizedPlans.get(raw);});}
  function orderedGroups(plan){
    const order=state.context.database.settings?.contractFeeGroupOrder?.[plan.id]||[];
    return [...plan.groups].sort((a,b)=>{const x=order.indexOf(a.id),y=order.indexOf(b.id);return (x<0?order.length:x)-(y<0?order.length:y);});
  }
  async function moveGroup(planId,groupId,targetId){
    if(state.actionBusy||groupId===targetId)return;
    const plan=state.mode==='editor'&&state.draft?.id===planId?state.draft:plans().find(p=>p.id===planId);if(!plan)return;
    const ids=orderedGroups(plan).map(g=>g.id),from=ids.indexOf(groupId),to=ids.indexOf(targetId);if(from<0||to<0)return;
    ids.splice(from,1);ids.splice(to,0,groupId);state.actionBusy=true;
    try{await state.context.saveGroupOrder(planId,ids);render();state.context.notify('组别顺序已保存，卡片与明细页同步');}
    catch(error){state.context.notify(error.message||'顺序保存失败','error');}
    finally{state.actionBusy=false;}
  }
  function onGroupDrag(event){
    const target=event.target.closest('[data-cfl-drag-group]');
    if(event.type==='dragend'){state.dragGroup=null;state.host.querySelectorAll('.cfl-dragging,.cfl-drop-target').forEach(n=>n.classList.remove('cfl-dragging','cfl-drop-target'));return;}
    if(!target||!state.host.contains(target))return;
    if(event.type==='dragstart'){if(state.actionBusy){event.preventDefault();return;}state.dragGroup={planId:target.dataset.planId,groupId:target.dataset.cflDragGroup};event.dataTransfer?.setData('text/plain',JSON.stringify(state.dragGroup));if(event.dataTransfer)event.dataTransfer.effectAllowed='move';target.classList.add('cfl-dragging');}
    else if(state.dragGroup?.planId===target.dataset.planId){
      if(event.type==='dragover'){event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect='move';state.host.querySelectorAll('.cfl-drop-target').forEach(n=>n.classList.remove('cfl-drop-target'));target.classList.add('cfl-drop-target');}
      if(event.type==='drop'){event.preventDefault();const drag=state.dragGroup;state.dragGroup=null;state.host.querySelectorAll('.cfl-dragging,.cfl-drop-target').forEach(n=>n.classList.remove('cfl-dragging','cfl-drop-target'));void moveGroup(drag.planId,drag.groupId,target.dataset.cflDragGroup);}
    }
  }
  function onGroupKey(event){
    if(!event.altKey||!['ArrowLeft','ArrowRight'].includes(event.key))return;
    const target=event.target.closest('[data-cfl-drag-group]');if(!target)return;const plan=state.mode==='editor'?state.draft:plans().find(p=>p.id===target.dataset.planId);if(!plan)return;
    const groups=orderedGroups(plan),index=groups.findIndex(g=>g.id===target.dataset.cflDragGroup),next=index+(event.key==='ArrowLeft'?-1:1);if(!groups[next])return;event.preventDefault();void moveGroup(plan.id,groups[index].id,groups[next].id);
  }
  function batches() { return (state.context.database.contractFeeDistributionBatches || []).filter(b=>!b.voidedAt); }
  function selectedYear() {
    if (state.year) return state.year;
    const available = plans().map((plan) => text(plan.year)).filter(Boolean).sort().reverse();
    return available[0] || String(new Date().getFullYear());
  }
  function calculateGroup(group) {
    try { return model().recalculateContractFeeBatchGroup({ ...structuredClone(group), tailRecipientItemId: text(group.tailRecipientItemId) }); }
    catch (error) { return { ...structuredClone(group), calculationError: error.message, referenceUnitPriceCents: 0, basisTotal: 0, baseAmountTotalCents: 0, tailDifferenceCents: Number(group.allocatedAmountCents || 0), unallocatedCents: Number(group.allocatedAmountCents || 0) }; }
  }
  function calculationUnit(group) {
    if (group.allocationType === 'acreage') return '元/亩';
    if (group.allocationType === 'population') return '元/人';
    const field = (group.fieldDefinitions || []).find((item) => item.id === group.basisFieldId);
    return field ? `元/${field.label}` : '元/单位';
  }
  function projectStatus(plan) {
    const related = batches().filter((batch) => batch.planId === plan.id);
    if (related.length && related.every((batch) => batch.status === 'completed') && schemePaid(plan)>=Number(plan.distributableAmountCents||0)-Number(plan.retainedAmountCents||0)) return { label: '已完成', css: 'done' };
    if (related.length) return { label: '办理中', css: 'working' };
    return { label: '待核对', css: 'pending' };
  }

  function schemePaid(plan) {
    return plan.groups.reduce((n,g)=>n+policy().groupPaid(state.context.database,plan.id,g.id),0);
  }
  function groupState(group) {
    const count=(group.items||[]).filter(i=>i.active!==false).length;
    if(!count)return {label:'待录入名单',note:'导入名单或沿用本组名册后开始分配',ready:false};
    if(!Number(group.allocatedAmountCents))return {label:'待填写金额',note:'请填写本组本期分配金额',ready:false};
    if(group.calculationError)return {label:'待核对计算',note:group.calculationError,ready:false};
    if(group.allocationType!=='fixed'&&(!Number(group.actualBasisTotal??group.basisTotal)||Number(group.basisDifference)))return {label:'待核定依据',note:'请核对本组人口或亩数',ready:false};
    if(Number(group.unallocatedCents))return {label:group.allocationType==='fixed'?'待核对金额':'待处理尾差',note:group.allocationType==='fixed'?'逐户金额与本组总额尚未一致':`尾差 ${money(group.unallocatedCents)} 待补入`,ready:true};
    return {label:'已平账',note:'名单与金额已核对',ready:true};
  }
  function statusHtml(plan,group){const progress=projectStatus(plan),g=group&&groupState(group);return `<span class="cfl-badge ${progress.css}">${escapeHtml(progress.css==='pending'&&g?g.label:progress.label)}</span>`;}
  function sourceUsed(plan,group){return model().contractFeeSourceUsers(plans(),plan.id,group.id,'',batches()).length>0;}
  function groupTable(entries,{select=false,showProject=true}={}) {
    return `<div class="cfl-list-scroll"><table class="cfl-list"><thead><tr>${select?'<th class="cfl-select-col">选择</th>':''}<th>${showProject?'地块／项目':'组别'}</th><th>分配方式</th><th>本组金额（元）</th><th>户数</th><th>计发依据</th><th>状态</th><th>操作</th></tr></thead><tbody>${entries.map(({plan,group:raw})=>{const group=calculateGroup(raw),status=groupState(group),used=sourceUsed(plan,group),locked=used||plan.allocationMeta?.components?.length||batches().some(b=>b.planId===plan.id);return `<tr>${select?`<td><input type="checkbox" aria-label="选择${escapeHtml(plan.projectName)}${escapeHtml(group.groupName)}" data-cfl-merge="${escapeHtml(plan.id+'|'+group.id)}"${state.mergeSelection?.has(plan.id+'|'+group.id)?' checked':''}${locked?' disabled title="来源已占用或已有发放清册，请查看原记录"':''}></td>`:''}<td><strong>${escapeHtml(showProject?plan.projectName:group.groupName)}</strong>${showProject?`<small>${escapeHtml(group.groupName)}</small>`:''}</td><td>${allocationLabels[group.allocationType]||'自定义'}</td><td class="cfl-number">${model().centsToYuan(group.allocatedAmountCents)}</td><td>${group.items.filter(i=>i.active!==false).length}</td><td>${status.ready?Number(group.basisTotal||0).toFixed(group.allocationType==='population'?0:2):'待核定'}</td><td>${used?'<span class="cfl-badge working">已纳入合并</span>':statusHtml(plan,group)}</td><td class="cfl-row-actions"><button class="cfl-link" data-cfl-action="open-project" data-plan-id="${escapeHtml(plan.id)}" data-group-id="${escapeHtml(group.id)}">${locked?'查看分配':'进入办理'}</button>${showProject?`<button class="cfl-link secondary" data-cfl-action="parcel-detail" data-project="${escapeHtml(plan.projectId||plan.id)}">地块详情</button>`:''}</td></tr>`;}).join('')||'<tr><td colspan="8" class="cfl-list-empty">暂无符合条件的分配方案</td></tr>'}</tbody></table></div>`;
  }
  function overviewHtml() {
    if(root.ContractFeeNavigation)return root.ContractFeeNavigation.overview(navigationContext());
    const current=plans().filter(p=>text(p.year)===selectedYear()),q=state.overviewQuery.toLowerCase(),byProject=new Map(),byGroup=new Map();
    for(const p of current){const matches=!q||[p.projectName,p.parcelName,...p.groups.map(g=>g.groupName)].some(v=>text(v).toLowerCase().includes(q));if(!matches)continue;const key=p.projectId||p.id;if(!byProject.has(key))byProject.set(key,[]);byProject.get(key).push(p);for(const g of p.groups||[]){if(!byGroup.has(g.groupName))byGroup.set(g.groupName,[]);byGroup.get(g.groupName).push({plan:p,group:g});}}
    const years=[...new Set([selectedYear(),...plans().map(p=>text(p.year))])].sort().reverse(),count=state.mergeSelection?.size||0;
    const body=state.browse==='group'?[...byGroup].map(([name,entries])=>`<section class="cfl-list-section"><header><h3>${escapeHtml(name)}</h3><span>${entries.length}项分配方案</span></header>${groupTable(entries,{select:true})}</section>`).join(''):`<div class="cfl-list-scroll"><table class="cfl-list"><thead><tr><th>地块／项目</th><th>涉及组别</th><th>本期金额（元）</th><th>已发金额（元）</th><th>户数</th><th>办理状态</th><th>操作</th></tr></thead><tbody>${[...byProject].map(([key,entries])=>{const count=entries.reduce((n,p)=>n+p.groups.reduce((m,g)=>m+g.items.filter(i=>i.active!==false).length,0),0),first=entries[0];return `<tr><td><strong>${escapeHtml(first.projectName||first.parcelName)}</strong><small>${entries.some(p=>p.allocationMeta?.components?.length)?'合并方案':'独立项目'}</small></td><td>${escapeHtml([...new Set(entries.flatMap(p=>p.groups.map(g=>g.groupName)))].join('、'))}</td><td class="cfl-number">${model().centsToYuan(entries.reduce((n,p)=>n+p.distributableAmountCents,0))}</td><td class="cfl-number">${model().centsToYuan(entries.reduce((n,p)=>n+schemePaid(p),0))}</td><td>${count}</td><td>${statusHtml(first,calculateGroup(first.groups[0]))}</td><td><button class="cfl-link" data-cfl-action="parcel-detail" data-project="${escapeHtml(key)}">查看详情</button></td></tr>`;}).join('')||'<tr><td colspan="7" class="cfl-list-empty">暂无符合条件的项目，可新建项目或切换年度。</td></tr>'}</tbody></table></div>`;
    return `<div class="cfl-overview"><header class="cfl-compact-head"><div><h2>承包费项目台账</h2><p>地块、组别与分配方案 · 计发人口以承包费核定名册为准</p></div><div class="cfl-actions"><button data-cfl-action="back-funds">返回资金发放中心</button><button class="primary" data-cfl-action="open-wizard">＋ 新建承包项目</button></div></header><div class="cfl-overview-tools"><div class="cfl-segments" aria-label="查看方式"><button class="${state.browse==='parcel'?'active':''}" aria-pressed="${state.browse==='parcel'}" data-cfl-action="browse-parcel">按地块查看</button><button class="${state.browse==='group'?'active':''}" aria-pressed="${state.browse==='group'}" data-cfl-action="browse-group">按组看项目</button></div><label>年度<select aria-label="业务年度" data-cfl-change="year">${years.map(y=>`<option ${y===selectedYear()?'selected':''}>${escapeHtml(y)}</option>`).join('')}</select></label><input data-cfl-overview-search value="${escapeHtml(state.overviewQuery)}" placeholder="搜索地块、项目或组别"><button data-cfl-action="overview-search">查询</button>${state.browse==='group'?`<button data-cfl-action="merge-selected"${!count?' disabled title="请先勾选组别"':''}>${count>1?'合并发放':'办理所选组'}${count?'（'+count+'）':''}</button>`:''}</div>${body||'<div class="cfl-list-empty">本年度尚无符合条件的组别，可新建项目或切换年度。</div>'}<p class="cfl-subtle-note">合并方案保留各笔来源；已纳入合并的来源不能重复发放。</p></div>`;
  }
  function detailHtml(){
    const entries=plans().filter(p=>(p.projectId||p.id)===state.parcelId).sort((a,b)=>text(b.year).localeCompare(text(a.year))),years=[...new Set(entries.map(p=>text(p.year)))];
    const year=years.includes(state.detailYear)?state.detailYear:years.includes(selectedYear())?selectedYear():years[0],current=entries.filter(p=>text(p.year)===year),first=current[0]||entries[0];
    const amount=current.reduce((n,p)=>n+p.distributableAmountCents,0),paid=current.reduce((n,p)=>n+schemePaid(p),0);
    const rows=current.flatMap(plan=>orderedGroups(plan).map(group=>({plan,group})));
    let body=root.ContractFeeNavigation?root.ContractFeeNavigation.cards(rows,navigationContext()):groupTable(rows,{showProject:false});
    if(state.detailTab==='sources')body=`<div class="cfl-list-scroll"><table class="cfl-list"><thead><tr><th>承包人／费用来源</th><th>地块／说明</th><th>金额（元）</th><th>到账日期</th></tr></thead><tbody>${current.flatMap(p=>[...(p.allocationMeta?.fundingSources||[]).map(s=>`<tr><td>${escapeHtml(s.name)}</td><td>${escapeHtml(s.parcelName||'—')}</td><td class="cfl-number">${model().centsToYuan(s.amountCents)}</td><td>${escapeHtml(s.date||'未登记')}</td></tr>`),...(p.allocationMeta?.components||[]).map(c=>`<tr><td>${escapeHtml(c.name)}<small>合并来源 · ${escapeHtml(c.groupName)}</small></td><td>${escapeHtml(c.parcelName||'—')}</td><td class="cfl-number">${model().centsToYuan(c.amountCents)}</td><td>—</td></tr>`)]).join('')||'<tr><td colspan="4" class="cfl-list-empty">尚未登记费用来源，可在组内办理页的“费用来源”中补充。</td></tr>'}</tbody></table></div>`;
    if(state.detailTab==='history')body=`<div class="cfl-list-scroll"><table class="cfl-list"><thead><tr><th>年度／记录</th><th>涉及组别</th><th>方案金额（元）</th><th>已发金额（元）</th><th>操作</th></tr></thead><tbody>${entries.map(p=>`<tr><td><strong>${escapeHtml(p.year)}年</strong><small>${escapeHtml(p.projectName)}</small></td><td>${escapeHtml(p.groups.map(g=>g.groupName).join('、'))}</td><td class="cfl-number">${model().centsToYuan(p.distributableAmountCents)}</td><td class="cfl-number">${model().centsToYuan(schemePaid(p))}</td><td><button class="cfl-link" data-cfl-action="open-project" data-plan-id="${escapeHtml(p.id)}">查看方案</button>${batches().filter(b=>b.planId===p.id).map(b=>`<button class="cfl-link" data-cfl-action="view-batch" data-id="${escapeHtml(b.id)}">发放记录 ${escapeHtml(b.batchDate||'')}</button>`).join('')}</td></tr>`).join('')}</tbody></table></div><details class="cfl-history-notes"><summary>核定变更记录</summary>${entries.flatMap(p=>(p.allocationMeta?.changes||[]).map(c=>`<p>${escapeHtml(p.year)}年 · ${escapeHtml(c.name)} · ${c.field==='population'?'计发人口':'计发亩数'} ${c.before} → ${c.after} · ${escapeHtml(c.reason)} · ${escapeHtml(c.date||'日期未填')}</p>`)).join('')||'<p>暂无核定变更记录</p>'}</details>`;
    if(state.detailTab==='imports')body=current.map(p=>`<section><h3>${escapeHtml(p.year)}年</h3>${p.groups.map(g=>`<p><strong>${escapeHtml(g.groupName)}</strong> ${(g.allocationMeta?.importHistory||[]).map(i=>`${escapeHtml(i.fileName||'Excel')} · ${i.count}户 ${i.undoneAt?'已撤销':`<button data-cfl-action="undo-import" data-plan-id="${escapeHtml(p.id)}" data-group-id="${escapeHtml(g.id)}" data-import-id="${escapeHtml(i.id)}">撤销本次导入</button>`}`).join('；')||'暂无导入记录'}</p>`).join('')}${(state.context.database.contractFeeDistributionBatches||[]).filter(b=>b.planId===p.id).map(b=>`<p>${escapeHtml(b.title)} · ${escapeHtml(b.batchDate)} ${b.voidedAt?'已撤销':`<button data-cfl-action="void-batch" data-id="${escapeHtml(b.id)}">撤销未发清册</button>`}</p>`).join('')}</section>`).join('');
    const linked=current.flatMap(p=>p.groups.flatMap(g=>model().contractFeeSourceUsers(plans(),p.id,g.id,'',batches()))).filter((v,i,a)=>a.findIndex(x=>x.id===v.id)===i);
    return `<div class="cfl-overview"><header class="cfl-compact-head"><div><button class="cfl-link" data-cfl-action="back-overview">← 返回总览</button><h2>${escapeHtml(first?.projectName||'承包项目')}</h2></div><div class="cfl-actions"><label>年度<select data-cfl-change="detail-year">${years.map(y=>`<option ${y===year?'selected':''}>${escapeHtml(y)}</option>`).join('')}</select></label>${first?`<button data-cfl-action="detail-add-group" data-plan-id="${escapeHtml(first.id)}">＋ 添加组别</button><button data-cfl-action="schedule" data-plan-id="${escapeHtml(first.id)}">发放提醒</button><button data-cfl-action="reuse-scheme" data-id="${escapeHtml(first.id)}">沿用到新年度</button>`:''}</div></header><div class="cfl-inline-summary"><span>本期 <strong>${money(amount)}</strong></span><span>已发 <strong>${money(paid)}</strong></span><span>待发 <strong>${money(current.reduce((n,p)=>n+Math.max(0,p.distributableAmountCents-p.retainedAmountCents-schemePaid(p)),0))}</strong></span><span>历年方案 ${entries.length} 份</span></div><nav class="cfl-detail-tabs">${[['groups','组别分配'],['sources','费用来源'],['imports','导入与清册记录'],['history','历年记录']].map(([key,label])=>`<button data-cfl-action="detail-tab" data-tab="${key}" class="${state.detailTab===key?'active':''}" aria-pressed="${state.detailTab===key}">${label}</button>`).join('')}</nav>${body}${linked.map(m=>`<p class="cfl-subtle-note">已纳入 <button class="cfl-link" data-cfl-action="parcel-detail" data-project="${escapeHtml(m.projectId||m.id)}">${escapeHtml(m.projectName)}</button></p>`).join('')}</div>`;
  }
  function planningPanel(group){
    if(state.draft.allocationMeta?.components?.length)return `<details class="cfl-planning-panel" open><summary>费用来源与逐户计算依据（只读）</summary><p>各来源分别核定后合并，总金额 ${money(state.draft.distributableAmountCents)}。调整时回到原始项目核定。</p>${state.draft.allocationMeta.components.map(c=>`<p>${escapeHtml(c.name)} · ${escapeHtml(c.groupName)} · ${money(c.amountCents)}</p>`).join('')}${group.items.map(i=>`<p>${escapeHtml(i.householderName)}户：${(i.sourceData?.allocationSources||[]).map(r=>`${escapeHtml(r.name)}（计发人口${r.population}，亩数${r.acreage}）${money(r.amountCents)}`).join('；')}</p>`).join('')}</details>`;
    const common=renderedRosters.get(group.groupName),sources=state.draft.allocationMeta?.fundingSources||[];
    return `<details class="cfl-planning-panel" open><summary>常用名册、核定记录与承包费来源</summary><div data-cfl-tool-part="common"${state.tool==='common'?'':' hidden'}><div class="cfl-form-grid"><label>本次核定日期<input type="date" id="cfl-basis-date" value="${escapeHtml(state.basisDate||'')}"></label><label>本次变化说明<input id="cfl-basis-reason" value="${escapeHtml(state.basisReason||'')}" placeholder="人口或亩数变化时填写"></label><label><input type="checkbox" id="cfl-publish-common" ${state.publishCommon?'checked':''}> 保存时同时更新${escapeHtml(group.groupName)}常用名册</label><div>${common?`<p>常用名册 ${common.items.length}户 · ${escapeHtml(common.date||common.at.slice(0,10))}</p><button data-cfl-action="use-common">选用本组常用名册</button>`:'<p>尚无常用名册，勾选后保存可建立。</p>'}<button data-cfl-action="reuse-current">沿用到新年度</button></div></div><p>${(globalThis.CommunityWorkModeUi?.text("默认只修改本次方案；常用名册更新不会改写其他项目。人口依据独立于居民档案。相同家庭跨来源归集时请核对“家庭关联”。")??"默认只修改本次方案；常用名册更新不会改写其他项目。人口依据独立于居民档案。相同家庭跨来源归集时请核对“家庭关联”。")}</p></div><div data-cfl-tool-part="sources"${state.tool==='sources'?'':' hidden'}><p>来源合计 ${money(sources.reduce((n,s)=>n+s.amountCents,0))} · 本次已安排 ${money(state.draft.distributableAmountCents)} · 待安排 ${money(Math.max(0,sources.reduce((n,s)=>n+s.amountCents,0)-state.draft.distributableAmountCents))}</p><div>${sources.map((s,i)=>`<p>${escapeHtml(s.name)} · ${escapeHtml(s.parcelName||'')} · ${money(s.amountCents)} · ${escapeHtml(s.date||'未填日期')} <button data-cfl-action="remove-funding" data-index="${i}">移除来源</button></p>`).join('')}</div><div class="cfl-form-grid"><label>承包人／费用来源<input id="cfl-funding-name"></label><label>地块／合同说明<input id="cfl-funding-parcel"></label><label>本次来源金额（元）<input id="cfl-funding-amount" inputmode="decimal"></label><label>到账日期（可空）<input type="date" id="cfl-funding-date"></label><button data-cfl-action="add-funding">＋ 加入本次费用来源</button></div>${state.draft.allocationMeta?.components?.length?'<p>本方案由来源分别计算后汇总。名单及金额如需变化，请先取消未发的合并方案，回到原始来源核定。</p>':''}<div>${group.items.filter(i=>i.sourceData?.allocationSources).map(i=>`<p>${escapeHtml(i.householderName)}：${i.sourceData.allocationSources.map(s=>`${escapeHtml(s.name)}（人口${s.population}、亩数${s.acreage}）${money(s.amountCents)}`).join('；')}</p>`).join('')}</div></div></details>`;
  }
  function wizardHtml() {
    const currentYear = selectedYear();
    const useExcel = state.wizardSource !== 'blank';
    const prepared = state.preparedImport;
    const sourceChooser = prepared
      ? `<div class="cfl-callout"><strong>AI 已带入：${escapeHtml(prepared.fileName || '承包费 Excel')}</strong><span>无需再次上传。填写项目信息后，下一步直接核对原表字段和明细。</span></div>`
      : `<div class="cfl-wizard-step"><span>1</span><div><h3>选择建立方式</h3><p>已有基础台账时，建议直接上传 Excel，原表字段和顺序会保留下来。</p></div></div><div class="cfl-source-choice" role="radiogroup" aria-label="项目建立方式"><button class="${useExcel ? 'active' : ''}" data-cfl-action="select-wizard-source" data-source="excel" role="radio" aria-checked="${useExcel ? 'true' : 'false'}"><span class="cfl-source-icon">表</span><span><strong>上传 Excel 建立 <em>推荐</em></strong><small>保留户主、收款人、银行卡、人口、亩数和原表字段</small></span><b>${useExcel ? '已选择' : '选择'}</b></button><button class="${useExcel ? '' : 'active'}" data-cfl-action="select-wizard-source" data-source="blank" role="radio" aria-checked="${useExcel ? 'false' : 'true'}"><span class="cfl-source-icon">＋</span><span><strong>空白建立</strong><small>先建立项目，再手工添加家庭和需要的字段</small></span><b>${useExcel ? '选择' : '已选择'}</b></button></div>`;
    return `<div class="cfl-fullscreen cfl-wizard-page"><header class="cfl-editor-head"><button class="cfl-back" data-cfl-action="back-overview">← 返回承包费台账</button><div><p class="cfl-eyebrow">建立年度项目</p><h2>新建承包项目</h2><p>一个入口完成建账；可以上传 Excel，也可以从空白表开始。</p></div></header><main class="cfl-wizard"><section>${sourceChooser}<div class="cfl-wizard-divider"></div><div class="cfl-wizard-step"><span>${prepared ? '1' : '2'}</span><div><h3>填写项目基本信息</h3><p>大枣园、鱼塘等分别建账；同一项目可以包含多个组。</p></div></div><div class="cfl-form-grid"><label>年度<input id="cfl-wizard-year" value="${escapeHtml(currentYear)}" inputmode="numeric"></label><label>资料性质<select id="cfl-wizard-scope"><option value="formal"${state.showTest?'':' selected'}>正式项目</option><option value="test"${state.showTest?' selected':''}>测试项目（不参与发放或提醒）</option></select></label><label>项目名称<input id="cfl-wizard-name" placeholder="例如：大枣园承包费"></label><label>涉及组别（多个用顿号分隔）<input id="cfl-wizard-group" placeholder="例如：东三组、东四组、东五组、东八组"></label><label>首个组分配金额${useExcel ? '（可由 Excel 带入）' : '（可稍后核定）'}<input id="cfl-wizard-total" placeholder="例如：20000.00" inputmode="decimal"></label><label>计算方式<select id="cfl-wizard-type"><option value="population">按人口</option><option value="acreage">按实际亩数</option><option value="custom">按自定义计算字段</option><option value="fixed">逐户固定金额</option></select></label></div><p class="cfl-subtle-note">先填写首个组的金额与计算方式；其他组先标记待录入，进入对应组后分别核定。</p><details class="cfl-callout"><summary>名单和来源保存说明</summary><strong>每个项目单独上传、单独建立</strong><span>相同收款人或银行卡号仍保留为两户、两条发放记录；上传后可继续增加、删除、改名和批量填写字段。</span></details><div class="cfl-wizard-actions"><button class="btn btn-outline" data-cfl-action="back-overview">取消</button><button class="btn btn-primary" data-cfl-action="create-project" data-import="${useExcel ? 'true' : 'false'}">${prepared ? '下一步：核对 Excel' : useExcel ? '下一步：选择 Excel' : '建立并进入编辑'}</button></div></section></main></div>`;
  }

  function currentGroup() { return state.draft?.groups?.find((group) => group.id === state.groupId) || state.draft?.groups?.[0]; }
  function groupRows(group) {
    const needle = text(state.query).toLowerCase();
    return (group.items || []).filter((item) => state.showRemoved || item.active !== false).filter((item) => !needle || [item.householderName, item.recipientName, item.bankCard, item.notes, ...Object.values(item.customData || {})].some((value) => text(value).toLowerCase().includes(needle)));
  }
  function mappingColumns(row = []) {
    const used = new Map();
    return row.map((value, index) => {
      const base = text(value) || `未命名列${index + 1}`; const count = (used.get(base) || 0) + 1; used.set(base, count);
      return count === 1 ? base : `${base}（${count}）`;
    });
  }
  function mappingDialogHtml() {
    const preview = state.importPreview; const parser = root.ContractFeeExcelParser;
    if (!preview || !parser) return '';
    if (preview.requiresSheetSelection) {
      const available = (preview.sheets || []).filter((sheet) => !sheet.error);
      const selectedName = text(preview.selectedSheetName) || available.at(-1)?.sheetName || '';
      return `<div class="cfl-mapping-layer"><section class="cfl-mapping-dialog cfl-sheet-dialog"><header><div><p class="cfl-eyebrow">多年度 Excel</p><h3>选择需要导入的工作表</h3><p>这份文件包含多个工作表，系统不会再自动读取第一张。</p></div><button data-cfl-action="cancel-mapping" aria-label="关闭">×</button></header><div class="cfl-mapping-content"><label class="cfl-header-row">本次导入<select id="cfl-import-sheet">${available.map((sheet) => `<option value="${escapeHtml(sheet.sheetName)}"${sheet.sheetName === selectedName ? ' selected' : ''}>${escapeHtml(sheet.sheetName)} · ${Number(sheet.total || 0)} 户</option>`).join('')}</select></label>${(preview.sheets || []).filter((sheet) => sheet.error).map((sheet) => `<p class="cfl-error">${escapeHtml(sheet.sheetName)}：${escapeHtml(sheet.error)}</p>`).join('')}<div class="cfl-mapping-note">选择后再核对原表字段、核定总数和本组固定总额。</div></div><footer><button class="btn btn-outline" data-cfl-action="cancel-mapping">取消</button><button class="btn btn-primary" data-cfl-action="confirm-sheet-selection">读取这个工作表</button></footer></section></div>`;
    }
    if (preview.confirmationReady) {
      const group = currentGroup(); const isAcreage = group.allocationType === 'acreage';
      const basisKey = isAcreage ? 'acreage' : group.allocationType === 'population' ? 'population' : '';
      const rowBasisTotal = basisKey ? (preview.rows || []).reduce((sum, row) => sum + model().decimalToScaledInteger(row[basisKey] || 0), 0) / 10000 : 0;
      const expectedBasis = state.importMode==='append' ? Number(group.expectedBasisTotal??calculateGroup(group).actualBasisTotal??0)+rowBasisTotal : preview.controlTotals?.[basisKey] ?? rowBasisTotal;
      const sourceAmount = preview.controlTotals?.amount;
      const totalAmount = state.importMode==='append' ? Number(group.allocatedAmountCents||0)/100 : sourceAmount ?? (Number(group.allocatedAmountCents || 0) / 100);
      const sourceHeaders = (preview.outputColumns || []).map((column) => column.header).join('、');
      const basisLabel = isAcreage ? '核定总亩数' : group.allocationType === 'population' ? '核定总人口' : '核定计发依据总数';
      return `<div class="cfl-mapping-layer"><section class="cfl-mapping-dialog cfl-import-confirm-dialog"><header><div><p class="cfl-eyebrow">导入前核对</p><h3>确认控制数和来源字段</h3><p>${escapeHtml(state.draft.projectName)} · ${escapeHtml(state.draft.year)}年 · ${escapeHtml(group.groupName)} · ${state.importMode==='append'?'补充新户':'替换本组名单'}</p><p>${escapeHtml(preview.sheetName || '')} · 识别 ${Number(preview.total || 0)} 户</p></div><button data-cfl-action="cancel-mapping" aria-label="关闭">×</button></header><div class="cfl-mapping-content"><div class="cfl-import-summary"><label>${basisLabel}<input id="cfl-import-expected-basis" value="${escapeHtml(decimalText(expectedBasis,isAcreage?2:0))}" data-source-value="${escapeHtml(expectedBasis)}" data-initial-display="${escapeHtml(decimalText(expectedBasis,isAcreage?2:0))}" inputmode="decimal"></label><label>明细合计<input value="${escapeHtml(decimalText(rowBasisTotal,isAcreage?2:0))}" readonly></label><label>本组固定总额<input id="cfl-import-total" value="${escapeHtml(decimalText(totalAmount))}" inputmode="decimal"></label><label>来源单价<input value="${escapeHtml(decimalText(preview.controlTotals?.unitPrice))}" readonly></label></div><div class="cfl-source-fields">${state.importMode==='append'?`<p>原名单 ${group.items.length} 户 · 本表 ${Number(preview.total||preview.rows?.length||0)} 户</p>${policy().appendConflicts(group.items,preview.rows).length?`<p class="cfl-dialog-error">疑似重复：${escapeHtml(policy().appendConflicts(group.items,preview.rows).slice(0,10).join('、'))}。请先核对，或取消后选择替换本组。</p>`:'<p>未发现与原名单相同的姓名或身份证，核对后将补充为新户。</p>'}`:''}${preview.groupMappingRequired ? `<label>原表“组别”列的用途<select id="cfl-import-group-usage">${root.ResidentLocation.policy.groupUsages.map((def) => `<option value="${def.key}"${def.key === 'business' ? ' selected' : ''}>${def.label}</option>`).join('')}</select></label><small>${(globalThis.CommunityWorkModeUi?.text("只选择一次；办理分组保留在本项目，不覆盖居民原分组。")??"只选择一次；办理分组保留在本项目，不覆盖居民原分组。")}</small>` : ''}<strong>来源字段</strong><p>${escapeHtml(sourceHeaders || '未识别')}</p><small>编辑页可以显示更多核对字段；打印预览和导出将按这些原表字段及顺序生成。</small></div></div><footer><button class="btn btn-outline" data-cfl-action="cancel-mapping">取消</button><button class="btn btn-primary" data-cfl-action="confirm-import">确认并导入</button></footer></section></div>`;
    }
    const headerRowNumber = Math.max(1, Math.min((preview.rawGrid || []).length, Number(preview.mappingHeaderRow || preview.headerRowNumber || 1)));
    const columns = mappingColumns(preview.rawGrid?.[headerRowNumber - 1] || []);
    const options = (fieldKey) => `<option value="">不对应</option>${columns.map((label, index) => `<option value="${index}"${parser.inferredField(label) === fieldKey ? ' selected' : ''}>第 ${index + 1} 列 · ${escapeHtml(label)}</option>`).join('')}`;
    const fields = parser.FIELDS.filter((field) => !['sequence', 'signature'].includes(field.key));
    const sample = (preview.rawGrid || []).slice(headerRowNumber - 1, headerRowNumber + 4);
    return `<div class="cfl-mapping-layer"><section class="cfl-mapping-dialog"><header><div><p class="cfl-eyebrow">Excel 字段对应</p><h3>请告诉系统每一列是什么</h3><p>只需对应这一次，未对应的原表列仍会完整保留，进入编辑页后可改名或参与计算。</p></div><button data-cfl-action="cancel-mapping" aria-label="关闭">×</button></header><div class="cfl-mapping-content"><label class="cfl-header-row">表头在第几行<input type="number" min="1" max="${Math.max(1, (preview.rawGrid || []).length)}" value="${headerRowNumber}" data-cfl-change="mapping-header"></label><div class="cfl-mapping-fields">${fields.map((field) => `<label>${escapeHtml(field.key === 'name' ? '姓名（户主和收款人相同时）' : field.label)}<select data-cfl-map-field="${escapeHtml(field.key)}">${options(field.key)}</select></label>`).join('')}</div><div class="cfl-mapping-note">户主姓名、收款人或“姓名”至少对应一项。人口、亩数、银行卡等没有的列可以保持“不对应”。</div><div class="cfl-mapping-sample"><strong>原表预览</strong><div><table><tbody>${sample.map((row, rowIndex) => `<tr class="${rowIndex === 0 ? 'header' : ''}">${columns.map((_column, columnIndex) => `<td>${escapeHtml(row?.[columnIndex] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div></div><footer><button class="btn btn-outline" data-cfl-action="cancel-mapping">取消</button><button class="btn btn-primary" data-cfl-action="confirm-mapping">确认对应并导入</button></footer></section></div>`;
  }
  const workbench = () => root.DisbursementWorkbenchModel;
  function contractMetadataDefaults(){
    const saved=state.context.database.settings?.contractFeePrintMetadataDefaults;
    const defaults=structuredClone(saved||{metadataFields:[{key:'period',label:'发放期间',placement:'header'}],headingMode:'first',headers:[]});
    // Repair the earlier shared format once; later explicit field removal is still respected.
    if(Number(defaults.formatVersion||0)<2){
      defaults.metadataFields ||= [];
      let scheme=defaults.metadataFields.find(f=>['contractFeeAllocation','manual'].includes(f.generator)||f.label==='分配方案');
      if(!scheme){scheme={key:'custom:contract-fee-allocation-scheme',label:'分配方案',generator:'contractFeeAllocation'};defaults.metadataFields.push(scheme);}
      scheme.placement='lastFooter';scheme.multiline=true;
      if(!scheme.generator)scheme.generator='contractFeeAllocation';
      let handler=defaults.metadataFields.find(f=>f.key==='handler');
      if(!handler){handler={key:'handler',label:'经办人'};defaults.metadataFields.push(handler);}handler.placement='lastFooter';
      const at=defaults.metadataFields.indexOf(scheme),before=defaults.metadataFields.indexOf(handler);if(at>before){defaults.metadataFields.splice(at,1);defaults.metadataFields.splice(before,0,scheme);}
      defaults.formatVersion=2;defaults.needsRepair=true;
    }
    return defaults;
  }
  async function saveMetadataDefaults(){
    const entries=[...(state.printStates?.values()||[])],entry=[...entries].reverse().find(e=>e.metadataDefaultsDirty&&e.editable);
    if(!entry||!state.context.savePrintMetadataDefaults)return;
    await state.context.savePrintMetadataDefaults(entry.config);
    for(const item of entries)item.metadataDefaultsDirty=false;
  }
  function printState() {
    const W=workbench();if(!W || !state.draft)return null;
    state.printStates ||= new Map();const group=currentGroup();if(state.renderedPrintState?.groupId===group.id)return state.renderedPrintState.entry;let entry=state.printStates.get(group.id);
    if(!entry){
      const source=batches().find(b=>b.planId===state.draft.id && b.groups?.some(g=>(g.sourceGroupId||g.id)===group.id));
      const batch=source&&(state.context.database.disbursementBatches||[]).find(b=>b.contractFeeDistributionBatchId===source.id&&!b.recycleInfo);
      const shared=batch&&[...state.printStates.values()].find(e=>e.batch?.id===batch.id);if(shared){state.printStates.set(group.id,shared);state.renderedPrintState={groupId:group.id,entry:shared};return shared;}
      const base=batch?{...batch.workbenchDraft,...batch}:structuredClone(state.draft.outputSettings?.disbursementByGroup?.[group.id]||{});
      if(!batch&&base.businessYear&&base.businessYear!==state.draft.year){for(const key of ['title','period'])if(base[key])base[key]=String(base[key]).replaceAll(base.businessYear,state.draft.year);base.batchDate='';}
      const template=batch?.templateSnapshot || state.context.printTemplate?.() || {key:'contract_fee'};
      const config={businessYear:state.draft.year,title:base.title || `${state.draft.year}年${state.draft.projectName}${/承包费|租金/u.test(state.draft.projectName)?'':'承包费'}发放表`,period:base.period??`${state.draft.year}年`,batchDate:base.batchDate||new Date().toLocaleDateString('en-CA'),villageName:base.villageName||state.context.database.settings?.villageName||'',approver:batch?.signers?.approver??base.approver??'',maker:batch?.signers?.maker??base.maker??'',handler:batch?.signers?.handler??base.handler??'',notes:base.notes||'',visualLayout:W.layout(base.visualLayout||template.visualLayout||{}),metadataValues:structuredClone(base.metadataValues||{}),contractFeeAllocationSnapshot:structuredClone(base.contractFeeAllocationSnapshot||batch?.contractFeeAllocationSnapshot||null),printSettings:structuredClone(base.printSettings||{paper:'A4',orientation:'portrait',paginationMode:'auto',rowsPerPage:20,margins:{top:12,bottom:12,left:12,right:12}})};
      // Configuration contains no second editable copy of the household list.
      for(const key of ['rows','items','workbenchDraft','paymentAttempts','residentSyncResults'])delete config[key];
      config.visualLayout.metadataFields ||= W.metadataFields(config.visualLayout);
      config.visualLayout.printColumns ||= state.context.printColumns?.(group) || W.printColumns(template,'contract_fee',config.visualLayout);
      config.visualLayout.headers ||= [{label:'承包项目',value:state.draft.projectName}];
      if(config.visualLayout.showPeriod===false)for(const field of config.visualLayout.metadataFields)if(field.key==='period')field.placement='hidden';
      entry={config,batch,source,rows:batch?structuredClone(batch.workbenchDraft?.rows||batch.items.map(row=>W.rawItem(row,model()))):[],expected:batch?JSON.stringify({batch,source}):null,dirty:false,editable:!batch||['draft','prepared'].includes(batch.status)&&!batch.items.some(i=>i.paymentStatus==='paid')};
      if(entry.editable){
        const defaults=contractMetadataDefaults(),visual=entry.config.visualLayout;
        visual.metadataFields=structuredClone(defaults.metadataFields).map(field=>({...field,...((visual.metadataFields||[]).some(f=>f.key===field.key&&f.generator==='manual')&&field.generator==='contractFeeAllocation'?{generator:'manual'}:{})}));visual.headingMode=defaults.headingMode||'first';visual.headers=structuredClone(defaults.headers||[]);
        visual.showPeriod=visual.metadataFields.some(f=>f.key==='period'&&f.placement!=='hidden');
        visual.allocationSchemeEnabled=visual.metadataFields.some(f=>f.generator==='contractFeeAllocation');
        entry.metadataDefaultsDirty=Boolean(defaults.needsRepair);
      }
      state.printStates.set(group.id,entry);
    }
    if(!entry.batch){
      const calculated=calculateGroup(group);
      entry.rows=(calculated.items||[]).filter(i=>i.active!==false).map(i=>({id:i.id,name:i.recipientName,groupName:group.groupName,quantity:i.basisValue??(group.allocationType==='acreage'?i.acreage:i.population),finalAmount:model().centsToYuan(i.finalAmountCents),manualAmount:i.manualAmount}));
      entry.source={projectName:state.draft.projectName,groups:[calculated]};
    }
    const before=JSON.stringify([entry.config.visualLayout,entry.config.metadataValues,entry.config.contractFeeAllocationSnapshot]);
    const holder={...entry.config,rows:entry.rows};
    if(entry.editable)W.ensureAllocationScheme(holder,entry.source);else W.refreshAllocationScheme(holder);
    entry.config.visualLayout=holder.visualLayout;entry.config.metadataValues=holder.metadataValues;entry.config.contractFeeAllocationSnapshot=holder.contractFeeAllocationSnapshot;
    if(entry.editable&&before!==JSON.stringify([entry.config.visualLayout,entry.config.metadataValues,entry.config.contractFeeAllocationSnapshot]))entry.initialized=true;
    state.renderedPrintState={groupId:group.id,entry};return entry;
  }
  function printValue(config,key){return key.startsWith('custom:')?config.metadataValues[key.slice(7)]||'':config[key]||'';}
  function printDirty(entry){entry.dirty=true;const discard=state.host.querySelector('[data-cfl-action=discard-project]');if(discard)discard.disabled=false;const label=state.host.querySelector('.cfl-unsaved');if(label)label.textContent='有未保存修改';}
  function printSettingsHtml() {
    const entry=printState();if(!entry)return '';const W=workbench(),c=entry.config,fields=W.metadataFields(c.visualLayout);
    const options=(list,value)=>list.map(([key,label])=>`<option value="${escapeHtml(key)}"${key===value?' selected':''}>${escapeHtml(label)}</option>`).join('');
    const fieldInput=(field,index)=>`<label class="${field.multiline?'wide':''}"><span class="cfl-meta-label">${escapeHtml(field.label)} <small>${W.metadataPlacements.find(([key])=>key===W.metadataPlacement(field))[1]}${field.generator==='contractFeeAllocation'?' · 自动':''}</small><button type="button" data-cfl-action="print-remove-field" data-index="${index}" aria-label="删除${escapeHtml(field.label)}">删除</button></span>${field.multiline?`<textarea rows="2" data-cfl-print-meta="${escapeHtml(field.key)}">${escapeHtml(printValue(c,field.key))}</textarea>`:`<input data-cfl-print-meta="${escapeHtml(field.key)}" type="${field.key==='batchDate'?'date':'text'}" value="${escapeHtml(printValue(c,field.key))}">`}</label>`;
    const headerInputs=fields.map((field,index)=>['header','everyHeader'].includes(W.metadataPlacement(field))?fieldInput(field,index):'').join('');
    const footerInputs=fields.map((field,index)=>['lastFooter','everyFooter'].includes(W.metadataPlacement(field))?fieldInput(field,index):'').join('');
    const hiddenInputs=fields.map((field,index)=>W.metadataPlacement(field)==='hidden'?fieldInput(field,index):'').join('');
    const layout=state.printAdvanced?`<div class="cfl-print-layout"><section><h4>顶部与底部字段</h4>${fields.map((field,index)=>`<div class="cfl-print-field-row"><input aria-label="填写项名称" data-cfl-print-label="${index}" value="${escapeHtml(field.label)}"><select aria-label="打印位置" data-cfl-print-place="${index}">${options(W.metadataPlacements,W.metadataPlacement(field))}</select><label><input type="checkbox" data-cfl-print-multiline="${index}"${field.multiline?' checked':''}>多行</label><button data-cfl-action="print-field-up" data-index="${index}"${index===0?' disabled':''}>↑</button><button data-cfl-action="print-field-down" data-index="${index}"${index===fields.length-1?' disabled':''}>↓</button><button data-cfl-action="print-remove-field" data-index="${index}">删除</button></div>`).join('')}<div class="cfl-print-add"><input data-cfl-new-meta placeholder="新字段，例如群众代表"><select data-cfl-new-placement>${options(W.metadataPlacements,'lastFooter')}</select><button data-cfl-action="print-add-field">添加字段</button><select data-cfl-restore-meta><option value="">常用字段</option>${options(W.metadataFields().filter(f=>!fields.some(v=>v.key===f.key)).map(f=>[f.key,f.label]),'')}</select><button data-cfl-action="print-restore-field">添加常用项</button></div></section><section><h4>打印列与版式</h4>${c.visualLayout.printColumns.map((col,index)=>`<div class="cfl-print-column"><input data-cfl-print-column="${index}" aria-label="打印列名称" value="${escapeHtml(c.visualLayout.labels[col.key]||col.label)}"><button data-cfl-action="print-column-up" data-index="${index}"${index===0?' disabled':''}>↑</button><button data-cfl-action="print-column-down" data-index="${index}"${index===c.visualLayout.printColumns.length-1?' disabled':''}>↓</button><button data-cfl-action="print-remove-column" data-index="${index}"${c.visualLayout.printColumns.length===1?' disabled':''}>删除</button></div>`).join('')}<div class="cfl-print-add"><select data-cfl-add-column><option value="">添加打印列</option>${options((state.context.printColumns?.(currentGroup())||[]).filter(col=>!c.visualLayout.printColumns.some(v=>v.key===col.key)).map(col=>[col.key,col.label]),'')}</select><button data-cfl-action="print-add-column">添加列</button></div>${state.context.savePrintTemplate?'<button data-cfl-action="print-save-template">保存字段到当前模板</button>':''}<div class="cfl-print-format"><label>标题与眉头<select data-cfl-print-layout="headingMode">${options([['first','仅首页'],['every','每页重复']],c.visualLayout.headingMode||'first')}</select></label><label>纸张<select data-cfl-print-setting="paper">${options([['A4','A4'],['A5','A5']],c.printSettings.paper)}</select></label><label>方向<select data-cfl-print-setting="orientation">${options([['portrait','纵向'],['landscape','横向']],c.printSettings.orientation)}</select></label><label>行高 mm<input type="number" min="5" max="50" data-cfl-print-layout="rowHeight" value="${c.visualLayout.rowHeight}"></label><label>字号 pt<input type="number" min="6" max="36" data-cfl-print-font-size value="${c.visualLayout.table.size}"></label></div></section><section><h4>表头补充</h4>${(c.visualLayout.headers||[]).map((h,index)=>`<div class="cfl-print-field-row"><input data-cfl-print-header-label="${index}" value="${escapeHtml(h.label)}"><input data-cfl-print-header-value="${index}" value="${escapeHtml(h.value)}"><button data-cfl-action="print-remove-header" data-index="${index}">删除</button></div>`).join('')}<button data-cfl-action="print-add-header">添加补充信息</button></section></div>`:'';
    return `<section class="cfl-print-pane"><div class="cfl-print-heading"><strong>发放表</strong><span>${entry.batch?(entry.source?.groups.length>1?'当前清册含多个组，填写项共用':'与当前清册共用明细'):'核定名单后直接预览打印'}</span><button data-cfl-action="print-toggle">${state.printOpen?'收起填写项':'展开填写项'}</button><button data-cfl-action="print-layout">字段与眉头</button></div>${state.printOpen||state.printAdvanced?`<fieldset${entry.editable?'':' disabled'}><h4 class="cfl-region-title">首页眉头</h4><div class="cfl-print-values"><label class="wide"><span>表格标题</span><input data-cfl-print-meta="title" value="${escapeHtml(c.title)}"></label>${headerInputs}</div><h4 class="cfl-region-title">末页底部</h4><div class="cfl-print-values">${footerInputs||'<span class="cfl-subtle-note">暂无底部填写项，可在下方添加或恢复分配方案。</span>'}</div>${hiddenInputs?`<h4 class="cfl-region-title">其他填写项（不打印）</h4><div class="cfl-print-values">${hiddenInputs}</div>`:''}<div class="cfl-meta-add"><input data-cfl-quick-meta placeholder="新增字段名称"><select data-cfl-quick-placement>${options(W.metadataPlacements,'lastFooter')}</select><button type="button" data-cfl-action="print-add-field" data-quick="true">＋ 添加字段</button><small>字段修改后点击底部“保存”，后续所有承包费沿用此格式，填写内容各组单独保存。</small></div><button class="cfl-link" data-cfl-action="print-auto-scheme">${fields.some(f=>f.generator||f.label==='分配方案')?'恢复自动分配方案':'＋ 恢复底部分配方案'}</button>${layout}</fieldset>`:''}</section>`;
  }
  function printRow(item) {const entry=printState();if(!entry?.batch||!item)return null;const group=currentGroup(),sourceGroup=entry.source?.groups.find(g=>(g.sourceGroupId||g.id)===group.id),sourceItem=sourceGroup?.items.find(i=>i.sourceItemId===item.id||i.id===item.id);return entry.rows.find(row=>text(row.contractFeeSourceItemId)===text(sourceItem?.id||item.id)&&(!row.groupName||row.groupName===group.groupName));}
  function entryFieldSchema(entry=printState()) {
    if(!entry)return [];
    return entry.config.visualLayout.editorColumns || entry.batch?.visualLayout?.editorColumns || (state.context.printColumns?.(currentGroup())||[]).filter(c=>c.key!=='_sequence');
  }
  function printExtraColumns(includeRemoved=false){
    const entry=printState();if(!entry?.batch)return [];const known=new Set((currentGroup().fieldDefinitions||[]).map(f=>f.label));
    const sourceKeys=new Set(['_householder','_baseAmount','_tailAmount',...(currentGroup().fieldDefinitions||[]).map(f=>f.sourceKey||`custom:${f.id}`)]);
    const mapped=new Set((entry.config.visualLayout.ledgerColumns||[]).filter(c=>c.printKey&&c.key!==c.printKey&&sourceKeys.has(c.key)).map(c=>c.printKey));
    const columns=[...entryFieldSchema(entry),...(includeRemoved?entry.config.visualLayout.archivedEditorColumns||[]:[])];
    return [...new Map(columns.filter(c=>!mapped.has(c.key)&&c.key.startsWith('custom:')&&!['户主姓名','基础金额','尾差补入'].includes(c.key.slice(7))&&!known.has(c.label)&&(includeRemoved||c.visible!==false)).map(c=>[c.key,c])).values()];
  }
  function ledgerColumnOptions(includeRemoved=false){
    const group=currentGroup(),entry=printState();if(!entry)return [];
    const schema=entryFieldSchema(entry),printed=entry.config.visualLayout.printColumns||[];
    const records=entry.config.visualLayout.ledgerColumns||[];
    const resolve=(key,label,viewKey=key)=>{const mapped=records.find(c=>c.key===viewKey)?.printKey;return schema.find(c=>c.key===(mapped||key))||schema.find(c=>c.label===label)||printed.find(c=>c.key===(mapped||key))||{key:mapped||key,label};};
    const fields=(group.fieldDefinitions||[]).filter(f=>f.visibleInEditor!==false&&f.type!=='calculated'&&(state.showAllFields||!['population','acreage'].includes(f.id)||f.id===group.basisFieldId));
    return [
      {key:'_selection',label:'选择',system:true},{key:'_sequence',label:'序号',printKey:'_sequence'},
      {key:'_household',label:'家庭关联'},{key:'_householder',label:'户主',printKey:resolve('custom:户主姓名','户主姓名','_householder').key},
      {key:'name',label:'收款人',printKey:'name',required:true},
      ...fields.map(f=>({key:f.sourceKey||`custom:${f.id}`,label:f.label,basis:f.id===group.basisFieldId,printKey:resolve(f.id===group.basisFieldId?'quantity':`custom:${f.id}`,f.label,f.sourceKey||`custom:${f.id}`).key,text:f.type==='text'})),
      {key:'unitPrice',label:`单价（${calculationUnit(group)}）`,printKey:'unitPrice'},
      {key:'_baseAmount',label:'基础金额',printKey:resolve('custom:基础金额','基础金额（元）','_baseAmount').key},
      {key:'_tailAmount',label:'尾差',printKey:resolve('custom:尾差补入','尾差补入（元）','_tailAmount').key},
      {key:'finalAmount',label:'最终金额',printKey:'finalAmount',required:true},
      {key:'bankCard',label:'完整银行卡号',printKey:'bankCard'},{key:'remark',label:'备注',printKey:'remark'},
      ...printExtraColumns(includeRemoved).map(c=>({key:c.key,label:c.label,printKey:c.key,extra:true,removed:c.visible===false})),
      ...(entry.batch&&entry.editable?[{key:'adjustmentReason',label:'调整原因'}]:[]),{key:'_actions',label:'操作',system:true},
    ];
  }
  function ledgerColumnRecord(entry,key){
    const list=entry.config.visualLayout.ledgerColumns||=[];let record=list.find(c=>c.key===key);
    if(!record){record={key,visible:true};list.push(record);}return record;
  }
  function entryFieldsHtml(){
    const entry=printState(),records=entry.config.visualLayout.ledgerColumns||[];
    const rows=ledgerColumnOptions(true).filter(c=>!c.system).map(col=>{
      const record=records.find(c=>c.key===col.key),removed=record?.visible===false||col.removed,label=record?.label||col.label;
      return `<div class="cfl-entry-field${removed?' removed':''}" data-entry-field="${escapeHtml(col.key)}"><input aria-label="字段名称" data-cfl-ledger-label="${escapeHtml(col.key)}" value="${escapeHtml(label)}"${removed?' readonly':''}><small>${col.required?'发放必填':removed?'已移除':col.basis?'核定依据':'显示／填写列'}</small><button data-cfl-action="entry-field-${removed?'restore':'remove'}" data-key="${escapeHtml(col.key)}"${col.required?' disabled title="姓名和最终金额是发放必填列"':''}>${removed?'恢复':'移除'}</button></div>`;
    }).join('');
    return `<aside class="cfl-sidebar cfl-entry-fields" aria-label="发放表字段设置"><header class="cfl-tool-head"><strong>发放表字段设置</strong><button data-cfl-action="close-tool" aria-label="关闭字段设置">×</button></header><div class="cfl-tool-content"><fieldset${entry.editable?'':' disabled'}><p class="cfl-field-help">新增、改名或移除当前表格列，同时用于打印与 Excel。移除后保留原始资料；核定分配依据不会改变。</p><div class="cfl-entry-field-add"><label>新增填写字段<input id="cfl-new-entry-label" placeholder="例如：签收日期、联系方式"></label><button data-cfl-action="entry-field-add">＋ 添加字段</button></div><div class="cfl-entry-field-list">${rows}</div></fieldset></div></aside>`;
  }
  function applyLedgerColumns(){
    if(state.mode!=='editor'||!printState())return;
    const options=ledgerColumnOptions(),records=printState().config.visualLayout.ledgerColumns||[],table=state.host.querySelector('.cfl-household-table');if(!table)return;
    const headers=[...table.querySelectorAll('thead th')],rows=[...table.querySelectorAll('tbody tr[data-item-id]')];
    options.forEach((col,index)=>{
      const record=records.find(c=>c.key===col.key),hidden=!col.required&&!col.system&&record?.visible===false,header=headers[index];
      if(header){header.hidden=hidden;header.dataset.cflColumnKey=col.key;if(record?.label&&!col.system)header.textContent=record.label;}
      for(const row of rows){const cell=row.children[index];if(cell){cell.hidden=hidden;cell.dataset.cflColumnKey=col.key;}}
    });
  }
  function entryFieldAction(name,element){
    if(!name.startsWith('entry-field-'))return false;
    const entry=printState();if(!entry?.batch||!entry.editable)throw Error('该发放记录已锁定，只能查看');
    const visual=entry.config.visualLayout;
    if(name==='entry-field-add'){
      const label=text(state.host.querySelector('#cfl-new-entry-label')?.value);if(!label)throw Error('请填写字段名称');
      if(ledgerColumnOptions(true).some(c=>(visual.ledgerColumns||[]).find(r=>r.key===c.key)?.label===label||c.label===label))throw Error('已有同名字段，可恢复后使用');
      const column={key:'custom:'+identifier('entry'),label,numeric:false,visible:true};
      visual.editorColumns=[...entryFieldSchema(entry),column];visual.printColumns.push({key:column.key,label});
      ledgerColumnRecord(entry,column.key).label=label;
      state.clearToolFields=['cfl-new-entry-label'];
    }else{
      const key=element.dataset.key,col=ledgerColumnOptions(true).find(c=>c.key===key);if(!col||col.required)throw Error('发放必填字段不能移除');
      const restore=name==='entry-field-restore';if(!restore&&col.printKey&&visual.printColumns.length<=1&&visual.printColumns.some(c=>c.key===col.printKey))throw Error('打印表至少保留一列');const record=ledgerColumnRecord(entry,key);record.visible=restore;record.printKey=col.printKey;
      if(col.extra){
        if(restore){const archived=(visual.archivedEditorColumns||[]).find(c=>c.key===key),current=entryFieldSchema(entry).find(c=>c.key===key);visual.editorColumns=[...entryFieldSchema(entry).filter(c=>c.key!==key),{...current,...archived,key,label:record.label||col.label,visible:true}];visual.archivedEditorColumns=(visual.archivedEditorColumns||[]).filter(c=>c.key!==key);}
        else{const removed=entryFieldSchema(entry).find(c=>c.key===key);visual.archivedEditorColumns=[...(visual.archivedEditorColumns||[]).filter(c=>c.key!==key),{...removed,visible:false}];visual.editorColumns=entryFieldSchema(entry).filter(c=>c.key!==key);}
      }
      if(col.printKey){
        if(restore&&!visual.printColumns.some(c=>c.key===col.printKey))visual.printColumns.push({...entryFieldSchema(entry).find(c=>c.key===col.printKey),key:col.printKey,label:record.label||col.label});
        if(!restore)visual.printColumns=visual.printColumns.filter(c=>c.key!==col.printKey);
      }
    }
    printDirty(entry);render();return true;
  }
  function renameEntryField(control){
    if(!control.hasAttribute('data-cfl-ledger-label'))return false;
    const entry=printState();if(!entry?.editable)return true;
    const key=control.dataset.cflLedgerLabel,label=text(control.value),columns=ledgerColumnOptions(true),col=columns.find(c=>c.key===key);
    if(!label||columns.some(c=>c.key!==key&&((entry.config.visualLayout.ledgerColumns||[]).find(r=>r.key===c.key)?.label||c.label)===label)){state.context.notify('字段名称不能为空或重复','error');return true;}
    const record=ledgerColumnRecord(entry,key);record.label=label;record.printKey=col?.printKey;
    if(col?.printKey){entry.config.visualLayout.labels[col.printKey]=label;const printed=entry.config.visualLayout.printColumns.find(c=>c.key===col.printKey);if(printed)printed.label=label;const field=entryFieldSchema(entry).find(c=>c.key===col.printKey);if(field)field.label=label;}
    printDirty(entry);render();return true;
  }
  async function savePrintEdits(){
    if(!state.printStates)return;
    for(const entry of state.printStates.values())if(entry.dirty&&entry.batch){
      const saved=await state.context.savePrintBatch(entry.batch.id,entry.config,entry.rows,entry.expected);
      const source=(state.context.database.contractFeeDistributionBatches||[]).find(b=>b.id===saved.contractFeeDistributionBatchId);
      entry.batch=saved;entry.source=source;entry.rows=workbench().acceptSavedRows(entry.rows,entry.rows,saved.items||[]);entry.expected=JSON.stringify({batch:saved,source});entry.dirty=false;entry.initialized=false;
    }
  }
  const hasPrintChanges=()=>[...(state.printStates?.values()||[])].some(e=>e.dirty);
  function editorHtml() {
    const group = calculateGroup(currentGroup());
    const groupIndex = state.draft.groups.findIndex((entry) => entry.id === group.id); state.draft.groups[groupIndex] = group;
    const rows = groupRows(group); const pages = Math.max(1, Math.ceil(rows.length / state.pageSize)); state.page = Math.min(Math.max(1, state.page), pages);
    const pageRows = rows.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
    const visibleFields = (group.fieldDefinitions || []).filter((field) => field.visibleInEditor !== false && field.type !== 'calculated' && (state.showAllFields || !['population','acreage'].includes(field.id) || field.id===group.basisFieldId));
    const basisField = (group.fieldDefinitions || []).find((field) => field.id === group.basisFieldId);
    const activeCount = (group.items || []).filter((item) => item.active !== false).length;
    const finalCents = printState()?.batch ? printState().rows.filter(r=>!r.groupName||r.groupName===group.groupName).reduce((sum,r)=>sum+(Number.isFinite(Number(r.finalAmount))&&Number(r.finalAmount)>=0?model().amountToCents(r.finalAmount||0):0),0) : (group.items || []).filter((item) => item.active !== false).reduce((sum, item) => sum + Number(item.finalAmountCents || 0), 0);
    const displayUnallocated=printState()?.batch?Number(group.allocatedAmountCents)-finalCents:group.unallocatedCents;
    const basisDecimals = group.allocationType === 'population' ? 0 : 2;
    const expectedBasis = group.expectedBasisTotal ?? group.actualBasisTotal ?? group.basisTotal ?? 0;
    const basisDifference = Number(group.basisDifference || 0);
    const expectedBasisLabel = group.allocationType === 'acreage' ? '核定总亩数' : group.allocationType === 'population' ? '核定总人口' : '核定依据总数';
    const progress=groupState(group),canGenerate=progress.ready&&!group.calculationError&&!Number(group.unallocatedCents)&&!Number(group.basisDifference);
    return `<div class="cfl-fullscreen cfl-editor" data-plan-id="${escapeHtml(state.draft.id)}"><header class="cfl-editor-head"><button class="cfl-back" data-cfl-action="back-overview">← 返回项目总览</button><div><p class="cfl-eyebrow">${escapeHtml(state.draft.year)} 年承包项目</p><h2>${escapeHtml(state.draft.projectName)}${state.draft.isTest?' · 测试资料':''}</h2><p>${escapeHtml(state.draft.year)}年 · 一户一行 · 户主、收款人和银行卡分别保存</p></div><div class="cfl-editor-head-actions"><span class="cfl-unsaved">${state.dirty?'有未保存修改':'已保存'}</span></div></header>
      <div class="cfl-group-tabs" aria-label="组别，可拖动调整顺序">${orderedGroups(state.draft).map((entry) => `<button draggable="true" data-cfl-drag-group="${escapeHtml(entry.id)}" data-plan-id="${escapeHtml(state.draft.id)}" title="拖动调整组别顺序，或按 Alt 加左右方向键" class="${entry.id === group.id ? 'active' : ''}" data-cfl-action="switch-group" data-group-id="${escapeHtml(entry.id)}">${escapeHtml(entry.groupName)}<small>${money(entry.allocatedAmountCents)}</small></button>`).join('')}<button class="add" data-cfl-action="add-group">＋ 增加组别</button></div>
      <div class="cfl-metrics"><label><span>本组分配金额（元）</span><input data-cfl-group-field="allocatedAmount" value="${model().centsToYuan(group.allocatedAmountCents)}" inputmode="decimal"></label><label><span>计算依据</span><select data-cfl-group-field="basisFieldId">${(group.fieldDefinitions || []).filter((field) => field.type !== 'text').map((field) => `<option value="${escapeHtml(field.id)}"${field.id === group.basisFieldId ? ' selected' : ''}>${escapeHtml(field.label)}</option>`).join('')}</select></label><label><span>${expectedBasisLabel}</span><input data-cfl-group-field="expectedBasisTotal" value="${Number(expectedBasis || 0).toFixed(basisDecimals)}" inputmode="decimal"${group.allocationType==='fixed'?' disabled':''}></label><div class="cfl-calculation-line"><span>明细合计 <b>${Number(group.actualBasisTotal??group.basisTotal??0).toFixed(basisDecimals)}</b></span><span>参考单价 <b>${progress.ready&&group.allocationType!=='fixed'?money(group.referenceUnitPriceCents)+' '+calculationUnit(group):group.allocationType==='fixed'?'逐户填写':'待计算'}</b></span><span class="${Number(displayUnallocated)||basisDifference?'warn':''}">${!progress.ready?escapeHtml(progress.label):basisDifference?'依据差额 '+Math.abs(basisDifference):displayUnallocated?(group.allocationType==='fixed'?'待核对金额 ':'待补尾差 ')+money(displayUnallocated):'本组已平账'}${progress.ready&&displayUnallocated&&group.allocationType!=='fixed'?'<button class="cfl-link" data-cfl-action="tool" data-tool="tail">处理尾差</button>':''}</span></div></div>
      ${printSettingsHtml()}
      ${group.calculationError?`<div class="cfl-error">${escapeHtml(group.calculationError)}</div>`:basisDifference&&activeCount?`<div class="cfl-error">${escapeHtml(expectedBasisLabel)}与家庭明细合计相差 ${Math.abs(basisDifference).toFixed(basisDecimals)}，请先核对。</div>`:''}
      <div class="cfl-editor-body${state.tool?' with-tools':''}"><main class="cfl-table-pane"><div class="cfl-table-tools"><div><input data-cfl-input="query" value="${escapeHtml(state.query)}" placeholder="搜索户主、收款人、卡号或备注"><button data-cfl-action="search">查询</button></div><div><label><input type="checkbox" data-cfl-change="show-removed"${state.showRemoved ? ' checked' : ''}> 显示已移出家庭</label><button data-cfl-action="import-roster">导入名单</button><button data-cfl-action="tool" data-tool="common">沿用名册</button><button data-cfl-action="add-household">＋ 添加家庭</button><button data-cfl-action="recipient-review-open">${(globalThis.CommunityWorkModeUi?.text("集中匹配居民")??"集中匹配居民")}</button><button data-cfl-action="tool" data-tool="bulk">批量填写</button><button data-cfl-action="tool" data-tool="fields">字段设置</button><details class="cfl-more"><summary>更多</summary><div><button data-cfl-action="tool" data-tool="sources">费用来源</button><button data-cfl-action="tool" data-tool="tail">尾差处理</button><button data-cfl-action="tool" data-tool="output">输出设置</button><button data-cfl-action="toggle-fields">${state.showAllFields?'收起其他字段':'显示全部字段'}</button></div></details></div></div><div class="cfl-household-table-wrap"><table class="cfl-household-table"><thead><tr><th class="select"><input type="checkbox" data-cfl-action="select-page"></th><th>序号</th><th>家庭关联</th><th>户主</th><th>收款人</th>${visibleFields.map((field) => `<th>${escapeHtml(field.label)}</th>`).join('')}<th>单价（${escapeHtml(calculationUnit(group))}）</th><th>基础金额</th><th>尾差</th><th>最终金额</th><th>完整银行卡号</th><th>备注</th>${printExtraColumns().map(c=>`<th>${escapeHtml(c.label)}</th>`).join('')}${printState()?.batch&&printState().editable?'<th>调整原因</th>':''}<th>操作</th></tr></thead><tbody>${pageRows.map((item, index) => householdRow(group, item, visibleFields, (state.page - 1) * state.pageSize + index + 1)).join('') || '<tr><td colspan="20"><div class="cfl-table-empty"><strong>待录入本组名单</strong><p>导入 Excel、沿用本组常用名册，或手工添加家庭。</p><div><button data-cfl-action="import-roster">导入 Excel</button><button data-cfl-action="tool" data-tool="common">沿用本组名册</button></div></div></td></tr>'}</tbody></table></div><div class="cfl-pagination"><span>共 ${rows.length} 户，显示第 ${rows.length ? (state.page - 1) * state.pageSize + 1 : 0} 至 ${Math.min(rows.length, state.page * state.pageSize)} 户</span><label>每页<select data-cfl-change="page-size">${[20, 50, 100].map((size) => `<option value="${size}"${size === state.pageSize ? ' selected' : ''}>${size}</option>`).join('')}</select>户</label><button data-cfl-action="page" data-page="${state.page - 1}"${state.page <= 1 ? ' disabled' : ''}>上一页</button><strong>${state.page} / ${pages}</strong><button data-cfl-action="page" data-page="${state.page + 1}"${state.page >= pages ? ' disabled' : ''}>下一页</button></div></main>${sidebarHtml(group, basisField)}</div>
      <footer class="cfl-editor-footer"><div><span>本项目合计</span><strong>${money(state.draft.groups.reduce((sum, entry) => sum + Number(entry.allocatedAmountCents || 0), 0))}</strong><span>${activeCount} 户</span><span>本组已分配 ${money(finalCents)}</span><b class="${displayUnallocated || basisDifference ? 'warn' : 'ok'}">${!progress.ready?escapeHtml(progress.label):basisDifference?`依据差 ${Math.abs(basisDifference).toFixed(basisDecimals)}`:displayUnallocated?`待分配 ${money(displayUnallocated)}`:'本组已平账'}</b></div><div><button class="btn btn-outline" data-cfl-action="export-project">${printState()?.batch?'导出 Excel':group.outputTemplateSnapshot?.columns?.length ? '按原表字段导出' : '导出表格'}</button><button class="btn btn-outline" data-cfl-action="discard-project"${state.dirty||hasPrintChanges()?'':' disabled'}>放弃修改</button><button class="btn btn-outline" data-cfl-action="save-project">保存</button>${printState()?.batch?.status==='completed'?'<span class="cfl-paid-label">已完成发放</span>':printState()?.batch&&!state.draft.isTest?'<button class="btn btn-outline" data-cfl-action="payment-results">逐人登记结果</button><button class="btn btn-primary" data-cfl-action="complete-payments">完成发放</button>':''}<button class="btn btn-outline" data-cfl-action="create-batch"${state.draft.isTest?' disabled title="测试资料不参与正式发放"':!canGenerate&&!printState()?.batch?' disabled title="请先录入名单、核定依据并核对各组金额"':''}>${workbench()?(printState()?.batch?'打印预览':'生成并预览'):'生成发放清册'}</button></div></footer>${mappingDialogHtml()}</div>`;
  }

  let renderedRecipients=null;
  function recipientStates(){
    if(renderedRecipients)return renderedRecipients;
    const entry=printState(),group=currentGroup(),batch=entry?.batch||{templateKey:'contract_fee',items:group.items.filter(i=>i.active!==false).map(i=>{const remembered=state.context.recallRecipient?.(i,group.groupName)||i;return {...remembered,name:i.recipientName||i.name,personId:remembered.recipientPersonId||remembered.personId,groupName:group.groupName};})};
    const matchedBatch={...batch,items:batch.items.map(row=>state.context.recallRecipient?.(row,group.groupName)||row)};
    const plan=model().disbursementResidentSyncPlan(matchedBatch,state.context.database.personnel||[],batch.residentSyncDecisions||{});
    renderedRecipients=new Map(plan.map(result=>[result.itemId,result]));return renderedRecipients;
  }
  function recipientState(item){const row=printRow(item);return recipientStates().get(row?.id||item.id);}
  function recipientHtml(item){
    const result=recipientState(item),entry=printState(),row=printRow(item),paid=row?.paymentStatus==='paid'||entry?.batch?.status==='completed';
    const resolved=result?.person,archive=resolved?`<button class="cfl-link" data-cfl-action="resident-archive" data-person-id="${escapeHtml(model().personId(resolved))}">${escapeHtml(model().personName(resolved))} · ${escapeHtml(model().personGroup(resolved)||currentGroup().groupName)}</button><small>已关联档案</small>`:`<small class="warn" title="${escapeHtml(result?.reason||'')}" >${result?.status==='create'?'居民库未建档':'待匹配居民'}</small>`;
    return `<div class="cfl-recipient-link">${archive}${!paid&&item.active!==false?`${resolved?'':`<button data-cfl-action="recipient-new" data-item-id="${escapeHtml(item.id)}">新增档案</button>`}<button data-cfl-action="recipient-choose" data-item-id="${escapeHtml(item.id)}">${resolved?'更换匹配':'匹配居民'}</button>`:''}</div>`;
  }
  function recipientReviewItems(){
    const entry=printState();return currentGroup().items.filter(item=>item.active!==false&&(!entry?.batch||entry.batch.status!=='completed'&&printRow(item)?.paymentStatus!=='paid'));
  }
  function refreshRecipientEditor(){
    const scroll=state.host.querySelector('.cfl-household-table-wrap')?.scrollTop||0,raw=state.context.database.contractFeeDistributionPlans.find(p=>p.id===state.draft.id);
    state.draft=model().normalizeContractFeeDistributionPlan(raw,{id:raw.id});state.expected=JSON.stringify(raw);state.printStates=new Map();state.renderedPrintState=null;state.dirty=false;state.tool='';render();
    const table=state.host.querySelector('.cfl-household-table-wrap');if(table)table.scrollTop=scroll;
  }
  function updateRecipientReview(){
    const review=state.recipientReview;if(!review)return;
    const picked=review.rows.filter(row=>review.choices[row.itemId]).length;
    review.node.querySelector('[data-review-progress]').textContent=`已选择 ${picked} / ${review.rows.length} 人，完成选择后统一确定`;
    review.node.querySelector('[data-cfl-action="recipient-review-confirm"]').disabled=picked!==review.rows.length;
    for(const row of review.rows){const tr=review.rowNodes.get(row.itemId);if(tr)tr.querySelector('[data-review-state]').textContent=review.choices[row.itemId]?'已选择，待统一保存':'待选择';}
  }
  async function openRecipientReview(forceItemId=''){
    if(!state.context.resolveRecipients)return;
    const entry=printState();if(entry?.batch?.status==='completed'||!entry?.batch&&(frozen(state.draft.id,currentGroup().id)||sourceUsed(state.draft,currentGroup())))return;
    const rows=[],known=[];
    for(const item of recipientReviewItems()){
      const result=recipientState(item),row=printRow(item),name=row?.name||item.recipientName||item.name;
      if(result?.personId&&!['manual','missing','create'].includes(result.status)&&item.id!==forceItemId){known.push({itemId:item.id,personId:result.personId});continue;}
      const candidates=result?.candidates?.length?result.candidates:(state.context.database.personnel||[]).filter(p=>model().personName(p)===name).map(person=>({person,personId:model().personId(person)}));
      rows.push({itemId:item.id,name,reason:result?.reason||'请选择对应居民档案',candidates,initial:result?.personId||''});
    }
    const request={planId:state.draft.id,groupId:state.groupId,batchId:entry?.batch?.id,expected:entry?.batch?entry.expected:state.expected};
    if(!rows.length){if(known.length){await state.context.resolveRecipients({...request,choices:known});refreshRecipientEditor();state.context.notify('本组居民已全部匹配，关联和居民小组已保存');}return;}
    state.host.querySelector('.cfl-recipient-review')?.remove();const node=document.createElement('div');node.className='cfl-recipient-review';
    node.innerHTML=`<section role="dialog" aria-modal="true" aria-label="${(globalThis.CommunityWorkModeUi?.text("集中匹配未关联居民")??"集中匹配未关联居民")}"><header><div><strong>${(globalThis.CommunityWorkModeUi?.text("集中匹配未关联居民")??"集中匹配未关联居民")}</strong><p>${escapeHtml(state.draft.projectName)} · ${escapeHtml(currentGroup().groupName)} · 仅列出待处理 ${rows.length} 人</p></div><button data-cfl-action="recipient-review-close" aria-label="关闭匹配清单">×</button></header><div class="cfl-review-summary">已自动匹配 ${known.length}${(globalThis.CommunityWorkModeUi?.text(" 人。完成本清单后统一保存；居民档案的“居民组”将改为")??" 人。完成本清单后统一保存；居民档案的“居民组”将改为")}${escapeHtml(currentGroup().groupName)}，原小组保留在变更记录中。此次仅保存档案和关联。</div><fieldset><div class="cfl-review-table"><table><thead><tr><th>收款人</th><th>需要处理的原因</th><th>${(globalThis.CommunityWorkModeUi?.text("匹配到居民档案")??"匹配到居民档案")}</th><th>处理状态</th></tr></thead><tbody>${rows.map(row=>`<tr data-review-item="${escapeHtml(row.itemId)}"><td><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(currentGroup().groupName)}</small></td><td>${escapeHtml(row.reason)}</td><td><select data-cfl-review-choice="${escapeHtml(row.itemId)}"><option value="">请选择对应档案</option>${row.candidates.map(c=>`<option value="${escapeHtml(c.personId)}"${row.initial===c.personId?' selected':''}>${escapeHtml(model().personName(c.person))} · 原组${escapeHtml(model().personGroup(c.person)||'未登记')} · 证件尾号${escapeHtml(String(c.person.id_card||c.person.idCard||'未填写').slice(-4))}</option>`).join('')}<option value="__new__">${(globalThis.CommunityWorkModeUi?.text("新增该居民档案")??"新增该居民档案")}</option></select><button data-cfl-action="recipient-review-new" data-item-id="${escapeHtml(row.itemId)}">新增档案</button></td><td data-review-state></td></tr>`).join('')}</tbody></table></div></fieldset><p class="cfl-review-error" role="alert"></p><footer><span data-review-progress></span><button data-cfl-action="recipient-review-close">返回编辑</button><button class="btn btn-primary" data-cfl-action="recipient-review-confirm">确定并保存全部匹配</button></footer></section>`;
    state.recipientReview={node,rows,known,request,rowNodes:new Map([...node.querySelectorAll('[data-review-item]')].map(n=>[n.dataset.reviewItem,n])),choices:Object.fromEntries(rows.filter(r=>r.initial).map(r=>[r.itemId,r.initial]))};state.host.appendChild(node);updateRecipientReview();
    if(forceItemId)[...node.querySelectorAll('[data-review-item]')].find(n=>n.dataset.reviewItem===forceItemId)?.scrollIntoView({block:'center'});
  }
  function onRecipientReviewChange(control){
    if(!control.hasAttribute('data-cfl-review-choice')||!state.recipientReview)return false;
    state.recipientReview.choices[control.dataset.cflReviewChoice]=control.value;updateRecipientReview();return true;
  }
  function householdRow(group, item, fields, sequence) {
    const link=(state.context.database.fundsResidentLinks||[]).find(l=>l.collection==='contractFeeDistributionPlans'&&l.batchId===state.draft.id&&l.rowId===item.id&&(l.groupId?l.groupId===group.id:l.groupName===group.groupName));const archive=link?.status==='linked'?`<button class="cfl-link" data-cfl-action="resident-archive" data-person-id="${escapeHtml(link.headPersonId)}">已关联档案</button>`:link?`<small class="warn" title="${escapeHtml(link.reason)}">待核对关联</small>`:'<small>保存后自动关联</small>';
    const entry=printState(),row=printRow(item),editable=Boolean(row&&entry.editable);
    const value=key=>row?workbench().value(row,key):'';
    const printInput=(key,content)=>`<input data-cfl-print-item="${escapeHtml(key)}" value="${escapeHtml(content)}"${editable?'':' disabled'}>`;
    const renderField=field=>{
      const key=field.sourceKey||`custom:${field.id}`,binding=ledgerColumnOptions().find(c=>c.key===key);
      if(row&&field.type==='text'&&binding?.printKey?.startsWith('custom:'))return `<td>${printInput(binding.printKey,value(binding.printKey))}</td>`;
      return `<td><input data-cfl-item-field="${escapeHtml(key)}" value="${escapeHtml(field.sourceKey==='acreage'||field.id==='acreage'?decimalText(field.sourceKey?item[field.sourceKey]:item.acreage):field.sourceKey?item[field.sourceKey]:item.customData?.[field.id])}"${field.type==='number'?' inputmode="decimal"':''}></td>`;
    };
    return `<tr class="${item.active === false ? 'removed' : ''}" data-item-id="${escapeHtml(item.id)}"><td class="select"><input type="checkbox" data-cfl-select-item="${escapeHtml(item.id)}"${state.selected.has(item.id) ? ' checked' : ''}></td><td>${sequence}</td><td><select data-cfl-item-field="householdId"><option value="${escapeHtml(item.householdId)}">当前家庭</option>${(renderedRosters.get(group.groupName)?.items||[]).filter(r=>r.householdId!==item.householdId).map(r=>`<option value="${escapeHtml(r.householdId)}">关联常用名册：${escapeHtml(r.householderName)}户（${escapeHtml(r.recipientName)}收款）</option>`).join('')}</select>${item.householderName!==(row?.name||item.recipientName)?archive:''}${link?.status==='linked'&&link.paymentAccountNote?`<small class="warn">${escapeHtml(link.paymentAccountNote)}</small>`:''}</td><td><input data-cfl-item-field="householderName" value="${escapeHtml(item.householderName)}"></td><td>${row?printInput('name',row.name):`<input data-cfl-item-field="recipientName" value="${escapeHtml(item.recipientName)}">`}${recipientHtml(item)}</td>${fields.map(renderField).join('')}<td class="money">${escapeHtml(row?decimalText(row.unitPrice):model().centsToYuan(group.referenceUnitPriceCents))}</td><td class="money">${money(item.baseAmountCents)}</td><td class="money tail">${Number(item.tailAmountCents || 0) ? `+${money(item.tailAmountCents)}` : '—'}</td><td class="money final">${row?printInput('finalAmount',row.finalAmount):money(item.finalAmountCents)}</td><td>${row?printInput('bankCard',row.bankCard):`<input class="bank" data-cfl-item-field="bankCard" value="${escapeHtml(item.bankCard)}">`}</td><td>${row?printInput('remark',row.remark):`<input data-cfl-item-field="notes" value="${escapeHtml(item.notes)}">`}</td>${printExtraColumns().map(c=>`<td>${printInput(c.key,value(c.key))}</td>`).join('')}${entry?.batch&&entry.editable?`<td>${printInput('adjustmentReason',row?.adjustmentReason||'')}</td>`:''}<td>${item.active === false ? `<button data-cfl-action="restore-household" data-item-id="${escapeHtml(item.id)}">恢复</button>` : `<button data-cfl-action="remove-household" data-item-id="${escapeHtml(item.id)}">移出</button>`}</td></tr>`;
  }

  function sidebarHtml(group, basisField) {
    if(state.tool==='entry-fields'&&printState()?.batch)return entryFieldsHtml();
    const numericFields = (group.fieldDefinitions || []).filter((field) => field.type !== 'text');
    const activeItems = (group.items || []).filter((item) => item.active !== false);
    const printEntry=printState();const printBulk=printEntry?.batch;
    const title={bulk:'批量填写',fields:'字段与计算规则',tail:'尾差处理',output:'输出表格设置',common:'常用名册与核定记录',sources:'费用来源'}[state.tool]||'办理工具';
    return `<aside class="cfl-sidebar"${state.tool?'':' hidden'} aria-label="${title}"><header class="cfl-tool-head"><strong>${title}</strong><button data-cfl-action="close-tool" aria-label="关闭办理工具">×</button></header><div class="cfl-tool-content">${planningPanel(group)}<details data-tool-section="bulk" open${state.tool==='bulk'?'':' hidden'}><summary>批量填写</summary><div class="cfl-side-content"><label>要填写的字段<select id="cfl-bulk-field">${printBulk?'<option value="remark">发放备注</option><option value="finalAmount">最终金额</option>'+printExtraColumns().map(c=>`<option value="${escapeHtml(c.key)}">${escapeHtml(c.label)}</option>`).join(''):`${(group.fieldDefinitions || []).filter((field) => field.type !== 'calculated').map((field) => `<option value="${escapeHtml(field.sourceKey || `custom:${field.id}`)}">${escapeHtml(field.label)}</option>`).join('')}<option value="bankCard">银行卡号</option><option value="notes">备注</option>`}</select></label><label>统一填写为<input id="cfl-bulk-value" placeholder="输入内容或数字"></label><label>填写范围<select id="cfl-bulk-target"><option value="selected">已勾选家庭</option><option value="filtered">当前搜索结果</option><option value="all">全部启用家庭</option></select></label><button class="btn btn-outline" data-cfl-action="bulk-fill">应用批量填写</button><small>${(globalThis.CommunityWorkModeUi?.text("批量填写只改当前项目，不会修改居民档案。")??"批量填写只改当前项目，不会修改居民档案。")}</small></div></details>
      <details data-tool-section="fields" open${state.tool==='fields'?'':' hidden'}><summary>字段与计算规则</summary><div class="cfl-side-content"><div class="cfl-field-list">${(group.fieldDefinitions || []).map((field) => `<div><span><b>${escapeHtml(field.label)}</b><small>${field.type === 'calculated' ? '计算字段' : field.type === 'number' ? '数字字段' : '文字字段'}${field.id === group.basisFieldId ? ' · 当前依据' : ''}</small></span><button data-cfl-action="rename-field" data-field-id="${escapeHtml(field.id)}">改名</button>${field.builtIn ? '' : `<button data-cfl-action="remove-field" data-field-id="${escapeHtml(field.id)}">删除</button>`}</div>`).join('')}</div><label>新增字段名称<input id="cfl-new-field-label" placeholder="例如：不计发人口"></label><label>字段类型<select id="cfl-new-field-type"><option value="number">数字字段</option><option value="text">文字字段</option></select></label><button class="btn btn-outline" data-cfl-action="add-field">＋ 新增字段</button><hr><strong>新增计算字段</strong><label>名称<input id="cfl-formula-label" placeholder="例如：计发人口"></label><div class="cfl-formula-row"><select id="cfl-formula-left">${numericFields.map((field) => `<option value="${escapeHtml(field.id)}">${escapeHtml(field.label)}</option>`).join('')}</select><select id="cfl-formula-operator">${Object.entries(operatorLabels).map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}</select><select id="cfl-formula-right">${numericFields.map((field) => `<option value="${escapeHtml(field.id)}">${escapeHtml(field.label)}</option>`).join('')}</select></div><button class="btn btn-outline" data-cfl-action="add-formula">建立中文计算字段</button></div></details>
      <details data-tool-section="tail" open${state.tool==='tail'?'':' hidden'}><summary>尾差补入</summary><div class="cfl-side-content cfl-tail-box"><p>${!groupState(group).ready?'请先录入名单并核定人口或亩数，再处理尾差。':group.allocationType==='fixed'?'逐户固定金额请在名单中核对，本组金额差 '+money(group.unallocatedCents):'参考单价向下保留到分后，剩余 <strong>'+money(group.tailDifferenceCents)+'</strong>。'}</p><label>全部补入哪一户<select id="cfl-tail-recipient"><option value="">请选择家庭</option>${activeItems.map((item) => `<option value="${escapeHtml(item.id)}"${item.id === group.tailRecipientItemId ? ' selected' : ''}>${escapeHtml(item.householderName)}户 · ${escapeHtml(item.recipientName)}收款</option>`).join('')}</select></label><button class="btn btn-primary" data-cfl-action="assign-tail"${!groupState(group).ready||group.allocationType==='fixed'||Number(group.tailDifferenceCents||0)===0?' disabled':''}>确认补入全部尾差</button><small>修改总额、依据或家庭数据后，需要重新确认尾差。</small></div></details>
      <details data-tool-section="output" open${state.tool==='output'?'':' hidden'}><summary>输出表格设置</summary><div class="cfl-side-content"><label>表格标题<input data-cfl-output="title" value="${escapeHtml(state.draft.outputSettings?.title || `${state.draft.projectName}发放明细表`)}"></label><label>编制单位<input data-cfl-output="organization" value="${escapeHtml(state.draft.outputSettings?.organization || state.context.database.settings?.villageName || '')}"></label><label>制表人<input data-cfl-output="preparedBy" value="${escapeHtml(state.draft.outputSettings?.preparedBy || '')}"></label><label>经办人<input data-cfl-output="handledBy" value="${escapeHtml(state.draft.outputSettings?.handledBy || '')}"></label><label>审批人<input data-cfl-output="approvedBy" value="${escapeHtml(state.draft.outputSettings?.approvedBy || '')}"></label><p>签字明细表和各组汇总表均显示完整银行卡号。</p></div></details></div></aside>`;
  }

  function render() {
    renderedRecipients=null;
    if (!state.host) return;
    state.renderedPrintState=null;
    if(state.mode==='editor')renderedRosters=model().contractFeeCommonRosters(state.context.database.contractFeeDistributionPlans);
    const wizardValues=new Map([...state.host.querySelectorAll('.cfl-wizard input[id],.cfl-wizard select[id]')].map(n=>[n.id,n.value]));
    const sameProject=state.host.querySelector('.cfl-editor')?.dataset.planId===state.draft?.id;
    const toolValues=new Map([...(sameProject?state.host.querySelectorAll('.cfl-sidebar input[id],.cfl-sidebar select[id]'):[])].filter(n=>!['cfl-basis-date','cfl-basis-reason','cfl-publish-common',...(state.clearToolFields||[])].includes(n.id)).map(n=>[n.id,n.value]));
    state.host.innerHTML = state.mode === 'wizard' ? wizardHtml() : state.mode === 'editor' ? editorHtml() : state.mode === 'detail' ? detailHtml() : overviewHtml();
    applyLedgerColumns();
    if(state.mode==='editor'&&state.draft.allocationMeta?.components?.length)state.host.querySelector('.cfl-metrics').innerHTML=`<div><span>计算方式</span><strong>各来源分别核定后汇总</strong></div><div><span>本组应发金额</span><strong>${money(currentGroup().allocatedAmountCents)}</strong></div>`;
    state.clearToolFields=[];
    if(state.mode==='wizard')for(const [id,value]of wizardValues){const n=state.host.querySelector('#'+id);if(n)n.value=value;}
    for(const [id,value]of toolValues){const n=state.host.querySelector('#'+id);if(n&&(n.tagName==='INPUT'||[...(n.options||[])].some(o=>o.value===value)))n.value=value;}
    const panel=state.host.querySelector('.cfl-planning-panel');if(panel)panel.hidden=!['common','sources'].includes(state.tool);
    if(state.mode==='editor'&&(frozen(state.draft.id,currentGroup().id)||state.draft.allocationMeta?.components?.length||sourceUsed(state.draft,currentGroup()))){for(const n of state.host.querySelectorAll('input,select,textarea,button')){if(n.closest('.cfl-print-pane') || n.hasAttribute('data-cfl-print-item') || n.closest('.cfl-entry-fields') || n.closest('.cfl-recipient-link') || printState()?.batch&&printState().editable&&(n.hasAttribute('data-cfl-select-item')||n.dataset.cflAction==='select-page'||n.closest('[data-tool-section=bulk]')))continue;if(n.matches('button')&&['back-overview','reuse-current','discard-project','save-project','export-project','create-batch','tool','close-tool','toggle-fields','search','page','add-group','switch-group','resident-archive','recipient-review-open','complete-payments','payment-results'].includes(n.dataset.cflAction))continue;n.disabled=true;}state.host.querySelector('.cfl-unsaved').textContent=hasPrintChanges()?'发放表有未保存修改':printState()?.editable?'分配依据已冻结 · 发放表可编辑':printState()?.batch?.status==='completed'?'已发放 · 只读':printState()?.batch?(globalThis.CommunityWorkModeUi?.text("已打印 · 可核对居民关联")??"已打印 · 可核对居民关联"):'依据已冻结／来源汇总只读';}
  }
  function openWizard(importExcel = false, preparedImport = null) {
    if (!state.host || !state.context) throw new Error('承包费项目编辑器尚未加载');
    state.mode = 'wizard';state.tool='';state.dirty=false;state.pendingNew=false;
    state.wizardSource = importExcel ? 'excel' : 'excel';
    state.draft = null;
    state.expected = null;
    state.importPreview = null;
    state.preparedImport = preparedImport;
    render();
  }
  function openProject(planId, groupId) {
    const raw = state.context.database.contractFeeDistributionPlans.find((plan) => plan.id === planId); if (!raw) throw new Error('未找到承包项目');
    state.printStates=new Map();state.renderedPrintState=null;state.printOpen=false;state.printAdvanced=false;
    state.pendingNew=false;state.showTest=Boolean(raw.isTest);state.draft = model().normalizeContractFeeDistributionPlan(raw, { id: raw.id }); state.expected = JSON.stringify(raw); state.groupId = groupId || orderedGroups(state.draft)[0]?.id; state.mode = 'editor'; state.page = 1; state.query = ''; state.importPreview = null; state.selected.clear(); state.basisDate='';state.basisReason='';state.publishCommon=false;state.tool='';state.showAllFields=false;state.dirty=false;render();
  }
  function updatePlanTotal() { state.draft.distributableAmountCents = state.draft.groups.reduce((sum, group) => sum + Number(group.allocatedAmountCents || 0), 0) + Number(state.draft.retainedAmountCents || 0); }
  function clearGroupTail(group) { group.tailRecipientItemId = ''; group.items.forEach((item) => { item.tailAmountCents = 0; }); }
  function itemFor(element) { const id = element.closest('[data-item-id]')?.dataset.itemId || element.dataset.itemId; return currentGroup()?.items.find((item) => item.id === id); }

  async function saveProject(options = {}) {
    for(const entry of state.printStates?.values()||[])if(options.initializePrintDefaults!==false&&entry.initialized&&entry.batch)entry.dirty=true;
    const entries=[...(state.printStates?.values()||[])];
    if(printState()?.batch&&!state.dirty&&!entries.some(e=>!e.batch&&e.dirty)){
      // Layout-only changes must not normalize or rewrite frozen allocation records.
      await savePrintEdits();
      if(options.initializePrintDefaults!==false)await saveMetadataDefaults();
      const canonical=state.context.database.contractFeeDistributionPlans.find(p=>p.id===state.draft.id);
      if(canonical){state.draft=model().normalizeContractFeeDistributionPlan(canonical,{id:canonical.id});state.expected=JSON.stringify(canonical);}
      if(!options.quiet)state.context.notify('发放表已保存');render();return state.draft;
    }
    if(state.printStates)for(const [groupId,entry]of state.printStates)if(!entry.batch){state.draft.outputSettings ||= {};state.draft.outputSettings.disbursementByGroup ||= {};state.draft.outputSettings.disbursementByGroup[groupId]=structuredClone(entry.config);}
    const saved=await saveProjectData({quiet:true});
    for(const entry of state.printStates?.values()||[])if(entry.batch&&entry.dirty){
      const batch=state.context.database.disbursementBatches.find(b=>b.id===entry.batch.id),source=state.context.database.contractFeeDistributionBatches.find(b=>b.id===batch?.contractFeeDistributionBatchId);
      entry.rows=workbench().acceptSavedRows(entry.rows,entry.rows,batch?.items||[]);entry.expected=JSON.stringify({batch,source});
    }
    await savePrintEdits();
    if(options.initializePrintDefaults!==false)await saveMetadataDefaults();
    const canonical=state.context.database.contractFeeDistributionPlans.find(p=>p.id===saved.id);
    if(canonical){state.draft=model().normalizeContractFeeDistributionPlan(canonical,{id:canonical.id});state.expected=JSON.stringify(canonical);}
    if(state.printStates)for(const entry of state.printStates.values())entry.dirty=false;
    if(!options.quiet)state.context.notify('分配方案与发放表已保存');render();return state.draft;
  }
  async function saveProjectData({ quiet = false } = {}) {
    updatePlanTotal(); state.draft.groups = state.draft.groups.map((group) => frozen(state.draft.id,group.id)?JSON.parse(state.expected).groups.find(g=>g.id===group.id):calculateGroup(group));
    let normalized = model().createContractFeeDistributionPlan(state.draft, { id: state.draft.id });
    // Adding a sibling group must preserve frozen groups, including legacy fields and timestamps.
    if(state.expected){const original=JSON.parse(state.expected);normalized.groups=normalized.groups.map(group=>frozen(state.draft.id,group.id)?structuredClone(original.groups.find(g=>g.id===group.id)):group);}
    normalized=model().contractFeeRecordChanges(state.expected?JSON.parse(state.expected):null,normalized,{date:state.basisDate||'',reason:state.basisReason||''});
    if(state.publishCommon){const i=normalized.groups.findIndex(g=>g.id===state.groupId);normalized.groups[i]=model().contractFeePublishRoster(normalized.groups[i],{date:state.basisDate,reason:state.basisReason});}
    model().validateContractFeeSources(normalized,state.context.database.contractFeeDistributionPlans,batches());
    const saved = await state.context.savePlan(normalized, state.expected, [...(state.printStates?.values()||[])].filter(e=>e.batch&&e.dirty).map(e=>({id:e.batch.id,expected:e.expected}))); state.draft = model().normalizeContractFeeDistributionPlan(saved, { id: saved.id }); state.expected = JSON.stringify(saved);
    state.publishCommon=false;state.basisReason='';state.dirty=false;
    if (!quiet) state.context.notify('承包费项目台账已保存'); render(); return saved;
  }
  async function createProject(importAfterCreate) {
    const year = text(document.getElementById('cfl-wizard-year')?.value); const projectName = text(document.getElementById('cfl-wizard-name')?.value); const groupName = text(document.getElementById('cfl-wizard-group')?.value);
    const amount = text(document.getElementById('cfl-wizard-total')?.value); const allocationType = document.getElementById('cfl-wizard-type')?.value || 'population';
    if (!year || !projectName || !groupName) throw new Error('请把年度、项目名称和组别填写完整');
    const names=[...new Set(groupName.split(/[、，,\n]/).map(n=>n.trim()).filter(Boolean))];if(!names.length)throw Error('请填写涉及组别');
    const initialAmount = amount || '0', id = identifier('contract-fee-plan'),isTest=document.getElementById('cfl-wizard-scope')?.value==='test';
    const plan = model().createContractFeeDistributionPlan({ year, projectName,isTest, distributableAmount: initialAmount, groups: names.map((groupName,i)=>({ groupName, allocatedAmount: i===0?initialAmount:'0', allocationType, items: [] })) }, { id });
    if(!importAfterCreate){const saved=await state.context.savePlan(plan,null);return openProject(saved.id,saved.groups[0].id);}
    let prepared=state.preparedImport;
    if(!prepared){const result=await state.context.selectExcel();if(!result?.ok){if(!result?.canceled)throw Error(result?.error||'读取 Excel 失败');return;}prepared=result.data;}
    if(prepared?.error)throw Error(prepared.error);
    state.newWizardValues={year,projectName,groupName,amount,allocationType,isTest};state.pendingNew=true;state.showTest=isTest;
    state.draft=plan;state.expected=null;state.groupId=plan.groups[0].id;state.mode='editor';state.page=1;state.query='';state.selected.clear();state.importMode='replace';state.dirty=false;state.preparedImport=null;
    if(prepared?.requiresSheetSelection){state.importPreview=prepared;render();}else prepareImportedData(prepared);
  }

  function importedFieldDefinitions(data) {
    return (data.customColumns || []).map((label, index) => ({ id: `import-${index + 1}-${label.replace(/\W/gu, '').slice(0, 12) || index + 1}`, label, type: (data.rows || []).every((row) => text(row.customData?.[label]) === '' || Number.isFinite(Number(row.customData?.[label]))) ? 'number' : 'text', order: index + 10 }));
  }
  async function applyImportedData(data, before = structuredClone(currentGroup())) {
    const group = currentGroup(); const fields = importedFieldDefinitions(data).map(f=>state.importMode==='append'?{...f,id:group.fieldDefinitions.find(old=>old.label===f.label)?.id||f.id}:f); const fieldMap = new Map(fields.map((field) => [field.label, field.id]));
    const items = data.rows.map((row) => model().contractFeeDistributionItem({ ...row, groupUsage: data.groupUsage || 'business', householdId: identifier('household'), customData: Object.fromEntries(Object.entries(row.customData || {}).map(([label, value]) => [fieldMap.get(label) || label, value])) }));
    const previousImportedIds = new Set((group.importMetadata?.customFieldIds || []));
    const retainedFields = (group.fieldDefinitions || []).filter((field) => state.importMode==='append'||!previousImportedIds.has(field.id));
    const oldOutput=structuredClone(group.outputTemplateSnapshot);
    group.items = state.importMode==='append'?policy().appendItems(group.items,items):items;
    group.fieldDefinitions = model().normalizeContractFeeFieldDefinitions([...retainedFields, ...fields].filter((f,i,a)=>a.findIndex(x=>x.id===f.id)===i));
    group.outputTemplateSnapshot = {
      fileName: data.fileName, sheetName: data.sheetName, titleRows: structuredClone(data.titleRows || []),
      headerRowNumber: data.headerRowNumber,
      columns: (data.outputColumns || []).map((column) => ({
        ...structuredClone(column),
        customFieldId: column.fieldKey ? '' : (fieldMap.get(column.sourceKey) || ''),
      })),
    };
    group.importMetadata = {
      fileName: data.fileName, sheetName: data.sheetName, headerRowNumber: data.headerRowNumber,
      fields: data.fields, columns: data.columns, controlTotals: structuredClone(data.controlTotals || {}),
      outputColumns: structuredClone(data.outputColumns || []), customFieldIds: fields.map((field) => field.id),
      importedAt: new Date().toISOString(), excludedRows: data.excludedRows,
    };
    if(state.importMode==='append'&&oldOutput?.columns?.length)group.outputTemplateSnapshot=oldOutput;
    clearGroupTail(group);const index=state.draft.groups.indexOf(group);state.draft.groups[index]=policy().recordImport(before,calculateGroup(group),{id:identifier('import'),mode:state.importMode||'replace',fileName:data.fileName,operator:await state.context.getOperator?.()||''});
    state.importPreview = null; state.context.notify(`已导入 ${items.length} 户，原表其他字段也已保留`); render();
  }
  function prepareImportedData(data) {
    if (!data) throw new Error('没有找到所选工作表的数据');
    if (data.error) throw new Error(data.error);
    if (data.requiresMapping) {
      state.importPreview = { ...data, mappingHeaderRow: data.headerRowNumber || 1 };
      state.context.notify('请在窗口中对应 Excel 表头和业务字段', 'warning');
    } else {
      state.importPreview = { ...data, confirmationReady: true };
      state.context.notify('表格识别完成，请核对总数、总额和来源字段');
    }
    render();
  }
  async function importExcel() {
    const result = await state.context.selectExcel(); if (!result?.ok) { if (!result?.canceled) throw new Error(result?.error || '读取 Excel 失败'); return; }
    if (result.data.requiresSheetSelection) {
      state.importPreview = result.data;
      state.context.notify('这份表包含多个工作表，请选择本次要导入的工作表');
      return render();
    }
    prepareImportedData(result.data);
  }

  function printAction(name,element){
    if(!name.startsWith('print-'))return false;
    if(name==='print-toggle'){state.printOpen=!state.printOpen;render();return true;}
    if(name==='print-layout'){state.printOpen=true;state.printAdvanced=!state.printAdvanced;render();return true;}
    const entry=printState();if(!entry?.editable)throw Error('这份发放记录已锁定，只能查看');
    const c=entry.config,W=workbench(),fields=c.visualLayout.metadataFields,index=Number(element.dataset.index);
    if(name==='print-save-template'){if(!root.confirm('将当前字段和版式保存为模板默认设置？已有批次保持原版式。'))return true;state.context.savePrintTemplate(entry.config,entry.batch?.templateId).then(()=>state.context.notify('已保存到当前模板')).catch(error=>state.context.notify(error.message,'error'));return true;}
    if(name==='print-auto-scheme'){for(const f of fields)if(f.generator==='manual'||f.label==='分配方案'){f.generator='contractFeeAllocation';f.placement='lastFooter';f.multiline=true;}c.visualLayout.allocationSchemeEnabled=true;const holder={...c,rows:entry.rows};W.ensureAllocationScheme(holder,entry.source);c.visualLayout=holder.visualLayout;c.metadataValues=holder.metadataValues;c.contractFeeAllocationSnapshot=holder.contractFeeAllocationSnapshot;const at=c.visualLayout.metadataFields.findIndex(f=>f.generator==='contractFeeAllocation'),before=c.visualLayout.metadataFields.findIndex(f=>f.key==='handler');if(before>=0&&at>before){const [scheme]=c.visualLayout.metadataFields.splice(at,1);c.visualLayout.metadataFields.splice(before,0,scheme);}}
    else if(name==='print-add-field'||name==='print-restore-field'){
      const builtin=name==='print-restore-field'&&W.metadataFields().find(f=>f.key===state.host.querySelector('[data-cfl-restore-meta]').value);
      const label=builtin?.label||text(state.host.querySelector(element.dataset.quick?'[data-cfl-quick-meta]':'[data-cfl-new-meta]')?.value);
      if(!label)throw Error('请填写字段名称或选择常用项');if(fields.some(f=>f.label===label))throw Error('已有同名字段');
      fields.push(builtin||{key:'custom:'+identifier('print'),label,placement:state.host.querySelector(element.dataset.quick?'[data-cfl-quick-placement]':'[data-cfl-new-placement]').value,multiline:true});
      if(label==='分配方案')c.visualLayout.allocationSchemeEnabled=true;
    }else if(name==='print-field-up'||name==='print-field-down'){const target=index+(name.endsWith('up')?-1:1);if(target>=0&&target<fields.length)[fields[index],fields[target]]=[fields[target],fields[index]];}
    else if(name==='print-remove-field'){const [field]=fields.splice(index,1);if(field.generator||field.label==='分配方案')c.visualLayout.allocationSchemeEnabled=false;}
    else if(name==='print-remove-column'){if(c.visualLayout.printColumns.length<=1)throw Error('至少保留一列');c.visualLayout.printColumns.splice(index,1);}
    else if(name==='print-column-up'||name==='print-column-down'){const target=index+(name.endsWith('up')?-1:1),cols=c.visualLayout.printColumns;if(target>=0&&target<cols.length)[cols[index],cols[target]]=[cols[target],cols[index]];}
    else if(name==='print-add-column'){const key=state.host.querySelector('[data-cfl-add-column]').value,col=state.context.printColumns(currentGroup()).find(v=>v.key===key);if(!col)throw Error('请选择打印列');c.visualLayout.printColumns.push(structuredClone(col));}
    else if(name==='print-add-header')(c.visualLayout.headers||=[]).push({label:'项目说明',value:''});
    else if(name==='print-remove-header')c.visualLayout.headers.splice(index,1);
    else return false;
    if(['print-auto-scheme','print-add-field','print-restore-field','print-field-up','print-field-down','print-remove-field','print-add-header','print-remove-header'].includes(name))entry.metadataDefaultsDirty=true;
    printDirty(entry);render();return true;
  }
  function onPrintInput(event){
    const control=event.target;if(!state.host?.contains(control)||!control.matches('[data-cfl-print-meta],[data-cfl-print-item]'))return;
    const entry=printState();if(!entry?.editable)return;
    if(control.hasAttribute('data-cfl-print-meta')){
      const key=control.dataset.cflPrintMeta,f=entry.config.visualLayout.metadataFields.find(v=>v.key===key);
      if(f&&(f.generator||f.label==='分配方案'))f.generator='manual';
      if(key.startsWith('custom:'))entry.config.metadataValues[key.slice(7)]=control.value;else entry.config[key]=control.value;
    }else{
      const row=printRow(itemFor(control));if(!row)return;const key=control.dataset.cflPrintItem;
      if(key==='finalAmount'){row.manualAmount=true;row.finalAmount=control.value;}else if(key==='name'){if(row.personId && row.name!==control.value){const groupName=row.groupName;Object.assign(row,workbench().unlink(row,entry.batch.templateSnapshot||{}),{groupName});const card=control.closest('tr').querySelector('[data-cfl-print-item=bankCard]');if(card)card.value='';}row.name=control.value;}else workbench().assign(row,key,control.value);
    }
    printDirty(entry);
  }
  function onPrintChange(control){
    if(control.matches('[data-cfl-print-meta],[data-cfl-print-item]')){onPrintInput({target:control});if(control.dataset.cflPrintItem==='name'){const entry=printState(),row=printRow(itemFor(control)),person=row&&workbench().matchResident(row,state.context.database.personnel||[],model());if(person){Object.assign(row,workbench().link(row,person,entry.batch.templateSnapshot||{},model()));render();}}return true;}
    if(![...control.attributes].some(a=>/^data-cfl-print-/u.test(a.name)))return false;
    const entry=printState();if(!entry?.editable)return true;const c=entry.config,fields=c.visualLayout.metadataFields;
    if(control.dataset.cflPrintLabel!==undefined){const value=text(control.value),index=Number(control.dataset.cflPrintLabel);if(!value||fields.some((f,i)=>i!==index&&f.label===value)){state.context.notify('字段名称不能为空或重复','error');return true;}fields[index].label=value;}
    if(control.dataset.cflPrintPlace!==undefined){const f=fields[Number(control.dataset.cflPrintPlace)];f.placement=control.value;if(f.key==='period')c.visualLayout.showPeriod=control.value!=='hidden';}
    if(control.dataset.cflPrintMultiline!==undefined)fields[Number(control.dataset.cflPrintMultiline)].multiline=control.checked;
    if(control.dataset.cflPrintColumn!==undefined){const col=c.visualLayout.printColumns[Number(control.dataset.cflPrintColumn)];if(!text(control.value)){state.context.notify('列名称不能为空','error');return true;}col.label=text(control.value);c.visualLayout.labels[col.key]=col.label;}
    if(control.dataset.cflPrintHeaderLabel!==undefined)c.visualLayout.headers[Number(control.dataset.cflPrintHeaderLabel)].label=control.value;
    if(control.dataset.cflPrintHeaderValue!==undefined)c.visualLayout.headers[Number(control.dataset.cflPrintHeaderValue)].value=control.value;
    if(control.dataset.cflPrintLayout)c.visualLayout[control.dataset.cflPrintLayout]=control.dataset.cflPrintLayout==='rowHeight'?workbench().clamp(control.value,5,50,8):control.value;
    if(control.dataset.cflPrintSetting)c.printSettings[control.dataset.cflPrintSetting]=control.value;
    if(control.hasAttribute('data-cfl-print-font-size'))c.visualLayout.table.size=workbench().clamp(control.value,6,36,10);
    if(control.matches('[data-cfl-print-label],[data-cfl-print-place],[data-cfl-print-multiline],[data-cfl-print-header-label],[data-cfl-print-header-value]')||control.dataset.cflPrintLayout==='headingMode')entry.metadataDefaultsDirty=true;
    printDirty(entry);render();return true;
  }
  async function action(name, element) {
    if(name==='payment-history'){if(state.dirty)await saveProject({quiet:true});const plan=plans().find(p=>p.id===element.dataset.planId);if(!plan)throw Error('项目已变化');return state.context.openHistory({year:'',planId:plan.id,projectKey:'contract:'+(plan.projectId||plan.id),groupName:element.dataset.groupName||''});}

    if(entryFieldAction(name,element))return;
    if(name==='tool'&&element.dataset.tool==='fields'&&printState()?.batch){state.tool=state.tool==='entry-fields'?'':'entry-fields';return render();}
    if(name==='bulk-fill'&&printState()?.batch){const entry=printState();if(!entry.editable)throw Error('该发放记录已锁定');const key=state.host.querySelector('#cfl-bulk-field').value,value=state.host.querySelector('#cfl-bulk-value').value,target=state.host.querySelector('#cfl-bulk-target').value;if(!['remark','finalAmount',...printExtraColumns().map(c=>c.key)].includes(key))throw Error('这个字段需要逐户核对');if(key==='finalAmount'&&(!text(value)||!Number.isFinite(Number(value))||Number(value)<0))throw Error('请填写非负金额');const items=target==='selected'?currentGroup().items.filter(i=>state.selected.has(i.id)):target==='filtered'?groupRows(currentGroup()):currentGroup().items.filter(i=>i.active!==false);if(!items.length)throw Error('请先勾选家庭或选择填写范围');for(const item of items){const row=printRow(item);if(!row)continue;workbench().assign(row,key,value);if(key==='finalAmount'){row.manualAmount=true;row.adjustmentReason='批量统一填写金额';}}printDirty(entry);return render();}
    if(name==='discard-project'){if(!root.confirm('放弃当前未保存修改，并重新读取本组记录？'))return;const planId=state.draft.id,groupId=state.groupId;await state.context.refreshDatabase();return openProject(planId,groupId);}
    if(printAction(name,element))return;
    if(root.ContractFeeActions&&await root.ContractFeeActions.handle(name,element,{state,model:model(),policy:policy(),plans,sourceUsed,render,openProject,saveProject,updatePlanTotal,currentGroup,importExcel,openWizard}))return;
    if(name==='recipient-review-close'){state.recipientReview?.node.remove();state.recipientReview=null;return;}
    if(name==='recipient-review-new'){
      const review=state.recipientReview;if(!review)return;review.choices[element.dataset.itemId]='__new__';
      [...review.node.querySelectorAll('[data-cfl-review-choice]')].find(n=>n.dataset.cflReviewChoice===element.dataset.itemId).value='__new__';updateRecipientReview();return;
    }
    if(name==='recipient-review-confirm'){
      const review=state.recipientReview;if(!review||review.rows.some(row=>!review.choices[row.itemId]))throw Error('请先选择全部待匹配人员');
      review.node.querySelector('fieldset').disabled=true;
      try{const result=await state.context.resolveRecipients({...review.request,choices:[...review.known,...review.rows.map(row=>({itemId:row.itemId,personId:review.choices[row.itemId]}))]});state.recipientReview=null;refreshRecipientEditor();state.context.notify(`已统一保存 ${result.matched} 人的匹配，新增 ${result.created} 人，居民组已同步`);}
      finally{if(review.node.isConnected)review.node.querySelector('fieldset').disabled=false;}
      return;
    }
    if(['recipient-choose','recipient-new','recipient-review-open'].includes(name)){
      if(state.dirty||hasPrintChanges())await saveProject({quiet:true});
      await openRecipientReview(element.dataset.itemId||'');
      if(name==='recipient-new'&&state.recipientReview){state.recipientReview.choices[element.dataset.itemId]='__new__';const select=[...state.recipientReview.node.querySelectorAll('[data-cfl-review-choice]')].find(n=>n.dataset.cflReviewChoice===element.dataset.itemId);if(select)select.value='__new__';updateRecipientReview();}return;
    }
    if(name==='resident-archive'){root.dispatchEvent(new CustomEvent('funds-workbook-resident',{detail:{personId:element.dataset.personId}}));return;}
    if(name==='tool'&&element.dataset.tool==='output'&&workbench()){state.printOpen=true;state.printAdvanced=true;state.tool='';return render();}
    if(name==='tool'){state.tool=state.tool===element.dataset.tool?'':element.dataset.tool;return render();}
    if(name==='close-tool'){state.tool='';return render();}
    if(name==='toggle-fields'){state.showAllFields=!state.showAllFields;return render();}
    if(name==='overview-search'){state.overviewQuery=state.host.querySelector('[data-cfl-overview-search]')?.value||'';state.mergeSelection=new Set();return render();}
    if(name==='detail-tab'){state.detailTab=element.dataset.tab;return render();}
    if(name==='import-roster'){if(currentGroup().items.length&&!root.confirm('将用导入名单替换本组名单，继续？'))return;return importExcel();}
    if(['add-household','remove-household','restore-household','bulk-fill','add-field','add-formula','rename-field','remove-field','assign-tail','use-common','add-funding','remove-funding','add-group','confirm-import'].includes(name))state.dirty=true;
    if(name==='back-funds')return state.context.backFunds();
    if(name==='toggle-test'){state.showTest=!state.showTest;state.focusGroup='';state.mergeSelection=new Set();return render();}
    if(name==='browse-parcel'||name==='browse-group'){state.browse=name==='browse-group'?'group':'parcel';state.focusGroup='';return render();}
    if(name==='parcel-detail'){state.parcelId=element.dataset.project;state.detailTab='groups';state.detailYear='';state.mode='detail';return render();}
    if(name==='view-batch'){const b=batches().find(b=>b.id===element.dataset.id),printed=state.context.database.disbursementBatches.find(p=>p.contractFeeDistributionBatchId===b?.id);return state.context.openHistory({year:'',batchId:printed?.id||b?.id,collection:printed?'disbursementBatches':'contractFeeDistributionBatches'});}
    if(name==='reuse-current'||name==='reuse-scheme'){
      const source=name==='reuse-current'?await saveProject({quiet:true}):plans().find(p=>p.id===element.dataset.id),year=root.prompt('沿用到年度',String(Number(source.year)+1));if(!year)return;
      const existing=plans().find(p=>p.projectId===source.projectId&&text(p.year)===text(year));if(existing)return openProject(existing.id);
      const copied=model().contractFeeReuse(source,year);const saved=await state.context.savePlan(copied,null);return openProject(saved.id);
    }
    if(name==='use-common'){const roster=model().contractFeeCommonRosters(state.context.database.contractFeeDistributionPlans).get(currentGroup().groupName);if(!roster)return; if(!root.confirm('将用常用名册替换本组当前名单。尚未保存的本组变化会被替换，继续？'))return;const i=state.draft.groups.indexOf(currentGroup());state.draft.groups[i]=model().contractFeeUseRoster(currentGroup(),roster);return render();}
    if(name==='add-funding'){const name=text(document.getElementById('cfl-funding-name').value),amount=text(document.getElementById('cfl-funding-amount').value);if(!name||!amount)throw Error('请填写来源名称和金额');state.draft.allocationMeta||={};state.draft.allocationMeta.fundingSources||=[];state.draft.allocationMeta.fundingSources.push({id:identifier('funding'),name,amountCents:model().amountToCents(amount),parcelName:text(document.getElementById('cfl-funding-parcel').value),date:document.getElementById('cfl-funding-date').value});state.clearToolFields=['cfl-funding-name','cfl-funding-amount','cfl-funding-parcel','cfl-funding-date'];return render();}
    if(name==='remove-funding'){state.draft.allocationMeta.fundingSources.splice(Number(element.dataset.index),1);return render();}
    if(name==='merge-selected'){await state.context.refreshDatabase();const selected=[...(state.mergeSelection||[])].map(k=>{const [planId,groupId]=k.split('|');return {planId,groupId};});if(selected.length===1)return openProject(selected[0].planId,selected[0].groupId);const merged=model().contractFeeMerge(state.context.database.contractFeeDistributionPlans,selected,{year:selectedYear(),batches:batches()});if(!root.confirm('将分别按原方案计算，再合并逐户金额。保存后来源组别将被占用，继续？'))return;const saved=await state.context.savePlan(merged,null);state.mergeSelection=new Set();return openProject(saved.id);}
    if (name === 'open-wizard') return openWizard(element.dataset.import === 'true');
    if (name === 'select-wizard-source') { state.wizardSource = element.dataset.source === 'blank' ? 'blank' : 'excel'; return render(); }
    if (name === 'back-overview') {
      if(state.mode==='editor'&&(state.dirty||hasPrintChanges()))await saveProject({quiet:true});
      state.mode='overview';state.draft=null;state.expected=null;state.importPreview=null;state.preparedImport=null;
      const context=state.context;render();state.host.setAttribute('aria-busy','true');
      try{await context.refreshDatabase?.();if(state.context===context&&state.mode==='overview')render();}
      finally{if(state.context===context)state.host.setAttribute('aria-busy','false');}return;
    }
    if (name === 'create-project') return createProject(element.dataset.import === 'true');
    if (name === 'open-project') {
      openProject(element.dataset.planId, element.dataset.groupId);
      if (element.dataset.next === 'results' && !state.draft.isTest) {
        const batch = printState()?.batch;
        if (batch && batch.status !== 'completed') await state.context.completeBatch(batch.id, false);
      }
      return;
    }
    if (name === 'switch-group') { state.publishCommon=false;state.groupId = element.dataset.groupId; state.page = 1; state.selected.clear(); return render(); }
    if (name === 'add-group') { const groupName = text(root.prompt('请输入组别名称，例如：二组')); if (!groupName) return; const amount = text(root.prompt('请输入本组分配金额，例如：10000.00')); if (!amount) return; const id = identifier('contract-fee-group'); state.draft.groups.push(model().normalizeContractFeeGroup({ groupName, allocatedAmount: amount, allocationType: 'population', items: [] }, { id })); state.groupId = id; updatePlanTotal(); return render(); }
    if (name === 'cancel-mapping') { state.importPreview = null;if(state.pendingNew){const v=state.newWizardValues;openWizard();for(const [id,value]of Object.entries({'year':v.year,'name':v.projectName,'group':v.groupName,'total':v.amount,'type':v.allocationType,'scope':v.isTest?'test':'formal'}))state.host.querySelector('#cfl-wizard-'+id).value=value;return;}return render(); }
    if (name === 'confirm-sheet-selection') {
      const sheetName = text(document.getElementById('cfl-import-sheet')?.value);
      const selectedSheet = state.importPreview?.sheets?.find((sheet) => text(sheet.sheetName) === sheetName);
      if (!selectedSheet) throw new Error('请选择一个可以读取的工作表');
      return prepareImportedData(selectedSheet);
    }
    if (name === 'confirm-mapping') {
      if (!root.ContractFeeExcelParser || !state.importPreview) throw new Error('Excel 导入工具尚未加载，请重新选择表格');
      const fields = {}; document.querySelectorAll('[data-cfl-map-field]').forEach((select) => { if (select.value !== '') fields[select.dataset.cflMapField] = Number(select.value); });
      if (!['householderName', 'recipientName', 'name'].some((key) => fields[key] !== undefined)) throw new Error('请至少对应“户主姓名”“收款人”或“姓名”中的一项');
      const source = state.importPreview; const parsed = root.ContractFeeExcelParser.parseContractFeeExcelGrid(source.rawGrid, { headerRowNumber: source.mappingHeaderRow || 1, fields });
      return prepareImportedData({ ...parsed, fileName: source.fileName, sheetName: source.sheetName });
    }
    if (name === 'confirm-import') { state.importPreview.groupUsage = document.getElementById('cfl-import-group-usage')?.value || 'business';
      const source = state.importPreview; const group = currentGroup();const before=structuredClone(group);
      if (!source?.confirmationReady) throw new Error('请重新选择需要导入的工作表');
      const expectedField=document.getElementById('cfl-import-expected-basis');
      // Formatting an untouched preview must not round the source's business precision.
      const expectedInput=text(expectedField?.value===expectedField?.dataset.initialDisplay?expectedField.dataset.sourceValue:expectedField?.value);
      const totalInput = text(document.getElementById('cfl-import-total')?.value);
      if (group.allocationType !== 'fixed' && (!expectedInput || !Number.isFinite(Number(expectedInput)) || Number(expectedInput) <= 0)) throw new Error('请填写大于零的核定总人口或总亩数');
      if (!totalInput || !Number.isFinite(Number(totalInput)) || Number(totalInput) < 0) throw new Error('请填写正确的本组固定总额');
      const groupIndex=state.draft.groups.indexOf(group);try{
      group.expectedBasisTotal = group.allocationType === 'fixed' ? null : Number(expectedInput);
      group.allocatedAmountCents = model().amountToCents(totalInput);
      updatePlanTotal();
      await applyImportedData(source,before);if(state.pendingNew){await saveProject({quiet:true});state.pendingNew=false;}return;
      }catch(error){state.draft.groups[groupIndex]=before;updatePlanTotal();throw error;}
    }
    if (name === 'save-project') {await saveProject();return openRecipientReview();}
    if (name === 'search') { state.query = document.querySelector('[data-cfl-input="query"]')?.value || ''; state.page = 1; return render(); }
    if (name === 'page') { state.page = Math.max(1, Number(element.dataset.page || 1)); return render(); }
    if (name === 'select-page') { groupRows(currentGroup()).slice((state.page - 1) * state.pageSize, state.page * state.pageSize).forEach((item) => state.selected.add(item.id)); return render(); }
    if (name === 'add-household') { const group = currentGroup(); const id = identifier('contract-fee-item'); group.items.push({ id, householdId: identifier('household'), householderName: '', recipientName: '', name: '', personId: '', recipientPersonId: '', householdPersonId: '', bankCard: '', bankName: '', population: 0, acreage: 0, customData: {}, sourceData: {}, active: true, notes: '' }); clearGroupTail(group); state.page = Math.ceil(groupRows(group).length / state.pageSize); return render(); }
    if (name === 'remove-household' || name === 'restore-household') { const item = itemFor(element); if (!item) return; item.active = name === 'restore-household'; item.removedAt = item.active ? null : new Date().toISOString(); clearGroupTail(currentGroup()); return render(); }
    if (name === 'bulk-fill') {
      const field = document.getElementById('cfl-bulk-field')?.value; const value = document.getElementById('cfl-bulk-value')?.value ?? ''; const target = document.getElementById('cfl-bulk-target')?.value;
      const items = target === 'all' ? currentGroup().items.filter((item) => item.active !== false) : target === 'filtered' ? groupRows(currentGroup()).filter((item) => item.active !== false) : currentGroup().items.filter((item) => state.selected.has(item.id));
      if (!items.length) throw new Error('请先勾选要批量填写的家庭，或更换填写范围');
      items.forEach((item) => { if (field.startsWith('custom:')) item.customData[field.slice(7)] = value; else item[field] = value; }); clearGroupTail(currentGroup()); state.context.notify(`已批量填写 ${items.length} 户`); return render();
    }
    if (name === 'add-field') { const label = text(document.getElementById('cfl-new-field-label')?.value); if (!label) throw new Error('请填写字段名称'); const type = document.getElementById('cfl-new-field-type')?.value || 'text'; const id = identifier('field'); currentGroup().fieldDefinitions.push(model().normalizeContractFeeFieldDefinition({ id, label, type, order: currentGroup().fieldDefinitions.length })); currentGroup().items.forEach((item) => { item.customData[id] = ''; });state.clearToolFields=['cfl-new-field-label'];return render(); }
    if (name === 'add-formula') { const label = text(document.getElementById('cfl-formula-label')?.value); if (!label) throw new Error('请填写计算字段名称'); const id = identifier('formula'); currentGroup().fieldDefinitions.push(model().normalizeContractFeeFieldDefinition({ id, label, type: 'calculated', formula: { leftFieldId: document.getElementById('cfl-formula-left').value, operator: document.getElementById('cfl-formula-operator').value, rightFieldId: document.getElementById('cfl-formula-right').value }, order: currentGroup().fieldDefinitions.length })); currentGroup().basisFieldId = id; currentGroup().allocationType = 'custom'; clearGroupTail(currentGroup());state.clearToolFields=['cfl-formula-label'];return render(); }
    if (name === 'rename-field') { const field = currentGroup().fieldDefinitions.find((entry) => entry.id === element.dataset.fieldId); const label = text(root.prompt('请输入新的中文字段名称', field?.label)); if (field && label) field.label = label; return render(); }
    if (name === 'remove-field') { const next = model().removeContractFeeField(currentGroup(), element.dataset.fieldId); state.draft.groups.splice(state.draft.groups.indexOf(currentGroup()), 1, next); return render(); }
    if (name === 'assign-tail') {if(!groupState(calculateGroup(currentGroup())).ready)throw Error('请先录入名单并核定分配依据'); const itemId = document.getElementById('cfl-tail-recipient')?.value; if (!itemId) throw new Error('请选择一户补入尾差'); currentGroup().tailRecipientItemId = itemId; return render(); }
    if (name === 'complete-payments' || name === 'payment-results') {
      await saveProject({ quiet: true });const batch=printState()?.batch;
      if(!batch)throw Error('请先生成本组发放清册');
      return state.context.completeBatch(batch.id,name==='complete-payments');
    }
    if (name === 'create-batch') { const saved = await saveProject({ quiet: true });const entry=printState();if(entry?.batch&&state.context.previewBatch)return state.context.previewBatch(entry.source.id);return state.context.createBatch(saved.id,[state.groupId]); }
    if (name === 'export-project') { const saved = await saveProject({ quiet: true });const entry=printState();return entry?.batch&&state.context.exportPrintBatch?state.context.exportPrintBatch(entry.batch.id):state.context.exportProject(saved.id); }
    if (name === 'show-year-summary') { state.context.notify('年度汇总已显示在顶部，本次导出还会生成各组汇总表'); return; }
    if (name === 'show-history') { const available = [...new Set(plans().map((plan) => plan.year))].sort().reverse(); state.context.notify(`已有年度：${available.join('、') || '暂无'}`); }
  }

  async function onClick(event) {
    const element = event.target.closest('[data-cfl-action]'); if (!element || !state.host?.contains(element)) return;
    event.preventDefault();
    const name=element.dataset.cflAction,mutating=/^(confirm-|.*-save$|save-project$|create-project$|create-batch$|restore-|undo-import$|recipient-new$|recipient-review-confirm$|complete-payments$|payment-results$)/.test(name);
    if(state.actionBusy)return;if(mutating){state.actionBusy=true;element.disabled=true;state.host.setAttribute('aria-busy','true');}
    try { await action(name, element); } catch (error) { const label=state.host.querySelector('.cfl-dialog-error,.cfl-review-error');if(label)label.textContent=error.message;else state.context.notify(error.message || '操作失败', 'error'); }
    finally{if(mutating){state.actionBusy=false;state.host?.setAttribute('aria-busy','false');if(element.isConnected)element.disabled=false;}}
  }
  function onChange(event) {
    if (!state.host?.contains(event.target)) return;
    if(onRecipientReviewChange(event.target))return;
    const element = event.target;
    if(renameEntryField(element)||onPrintChange(element))return;
    if(element.dataset.cflMerge){state.mergeSelection||=new Set();element.checked?state.mergeSelection.add(element.dataset.cflMerge):state.mergeSelection.delete(element.dataset.cflMerge);return render();}
    if(element.id==='cfl-basis-date'){state.basisDate=element.value;return;}if(element.id==='cfl-basis-reason'){state.basisReason=element.value;return;}if(element.id==='cfl-publish-common'){state.publishCommon=element.checked;return;}
    if (element.dataset.cflChange === 'year') { state.year = element.value;state.mergeSelection=new Set();return render(); }
    if(element.dataset.cflChange==='detail-year'){state.detailYear=element.value;return render();}
    if(element.dataset.cflGroupField||element.dataset.cflItemField||element.dataset.cflOutput||['cfl-basis-date','cfl-basis-reason','cfl-publish-common'].includes(element.id))state.dirty=true;
    if (element.dataset.cflChange === 'page-size') { state.pageSize = Number(element.value) || 20; state.page = 1; return render(); }
    if (element.dataset.cflChange === 'show-removed') { state.showRemoved = element.checked; state.page = 1; return render(); }
    if (element.dataset.cflChange === 'mapping-header') { state.importPreview.mappingHeaderRow = Math.max(1, Number(element.value || 1)); return render(); }
    if (element.dataset.cflSelectItem) { if (element.checked) state.selected.add(element.dataset.cflSelectItem); else state.selected.delete(element.dataset.cflSelectItem); return; }
    if (element.dataset.cflGroupField) {
      const group = currentGroup(); const key = element.dataset.cflGroupField;
      if (key === 'allocatedAmount') group.allocatedAmountCents = model().amountToCents(element.value);
      else if (key === 'expectedBasisTotal') {
        const value = text(element.value);
        if (value && (!Number.isFinite(Number(value)) || Number(value) < 0)) return state.context.notify('核定总数必须是非负数字', 'error');
        group.expectedBasisTotal = value === '' ? null : Number(value);
      } else {
        group.basisFieldId = element.value;
        group.allocationType = element.value === 'population' ? 'population' : element.value === 'acreage' ? 'acreage' : 'custom';
        if (group.expectedBasisTotal === null || group.expectedBasisTotal === undefined) group.expectedBasisTotal = Number(calculateGroup(group).actualBasisTotal || 0);
      }
      clearGroupTail(group); updatePlanTotal(); return render();
    }
    if (element.dataset.cflItemField) { if(['population','acreage'].includes(element.dataset.cflItemField)&&(!text(element.value)||!Number.isFinite(Number(element.value))||Number(element.value)<0)){state.context.notify('计发人口和亩数请填写非负数字','error');return render();}const item = itemFor(element); if (!item) return; const key = element.dataset.cflItemField; if (key.startsWith('custom:')) item.customData[key.slice(7)] = element.value; else { item[key] = element.value; if (key === 'recipientName') item.name = element.value; } clearGroupTail(currentGroup()); return render(); }
    if (element.dataset.cflOutput) { state.draft.outputSettings ||= {}; state.draft.outputSettings[element.dataset.cflOutput] = element.value; }
  }

  function mount(host, context) {
    state.host = host; state.context = context;state.overviewQuery='';state.focusGroup='';state.configuredGroups=(context.database.village_groups||[]).map(g=>typeof g==='string'?g:g.name||g.group_name).filter(Boolean);state.mergeSelection=new Set();state.tool='';state.browse='parcel'; state.year = context.year || state.year; state.mode = 'overview'; state.draft = null; state.importPreview = null; state.preparedImport = null;
    if (!host.__contractFeeLedgerEvents) { host.addEventListener('click', onClick); host.addEventListener('change', onChange);host.addEventListener('input',onPrintInput); for(const type of ['dragstart','dragover','drop','dragend'])host.addEventListener(type,onGroupDrag);host.addEventListener('keydown',onGroupKey);host.__contractFeeLedgerEvents = true; }
    if(context.getGroups)context.getGroups().then(groups=>{if(state.host!==host||state.context!==context)return;state.configuredGroups=groups;if(state.mode==='overview')render();}).catch(()=>{});
    render();
  }

  function openBatch(id){const batch=batches().find(b=>b.id===id);if(!batch)throw Error('发放记录已变化');const group=batch.groups.find(g=>(g.sourceGroupId||g.id)===state.groupId)||batch.groups[0];return openProject(batch.planId,group?.sourceGroupId||group?.id);}
  function openRecipientIssues(batchId,rowId){
    const batch=batches().find(b=>b.id===batchId),printed=(state.context.database.disbursementBatches||[]).find(b=>b.contractFeeDistributionBatchId===batchId),row=printed?.items.find(i=>i.id===rowId),group=batch?.groups.find(g=>g.items.some(i=>i.id===row?.contractFeeSourceItemId)),sourceItem=group?.items.find(i=>i.id===row?.contractFeeSourceItemId);
    if(!batch||!group)return;openProject(batch.planId,group.sourceGroupId||group.id);
    const item=currentGroup().items.find(i=>i.id===(sourceItem?.sourceItemId||sourceItem?.id));if(!item)return;
    state.page=Math.floor(currentGroup().items.filter(i=>i.active!==false).indexOf(item)/state.pageSize)+1;render();void openRecipientReview(item.id);
  }
  function openPaymentResult(batchId){
    const batch=batches().find(b=>b.id===batchId),plan=batch&&plans().find(p=>p.id===batch.planId);if(!plan)return;
    state.parcelId=plan.projectId||plan.id;state.detailYear=String(plan.year);state.detailTab='groups';state.mode='detail';state.draft=null;state.dirty=false;state.printStates=new Map();state.renderedPrintState=null;render();
  }
  async function openReminder(detail){await state.context.refreshDatabase();let p=state.context.database.contractFeeDistributionPlans.find(p=>p.projectId===detail.projectId&&String(p.year)===detail.year&&!p.recycleInfo);if(!p){const source=plans().filter(p=>p.projectId===detail.projectId).sort((a,b)=>String(b.year).localeCompare(String(a.year)))[0];if(!source)throw Error('原项目已变化');p=await state.context.savePlan(model().contractFeeReuse(source,detail.year),null);}state.year=detail.year;openProject(p.id,detail.groupId||p.groups[0].id);}
  root.ContractFeeLedgerUI = Object.freeze({ mount, openWizard, openReminder, openPaymentResult, openRecipientIssues, async resume(){await state.context.refreshDatabase();if(state.recipientReview?.node.isConnected)return;if(state.mode==='editor'&&!state.dirty&&!hasPrintChanges()){state.printStates=new Map();state.renderedPrintState=null;const raw=state.context.database.contractFeeDistributionPlans.find(p=>p.id===state.draft.id);if(!raw||raw.recycleInfo){state.mode='overview';state.draft=null;}else{state.draft=model().normalizeContractFeeDistributionPlan(raw,{id:raw.id});state.expected=JSON.stringify(raw);}}render();}, openBatch, openHistoryLocation(planId){const plan=plans().find(p=>p.id===planId);if(!plan)return;state.mode='detail';state.parcelId=plan.projectId||plan.id;state.detailYear=String(plan.year);state.detailTab='groups';render();} });
})(window);
