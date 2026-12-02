'use strict';
(function(root){
 const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const button=(action,label,attrs='',kind='')=>`<button type="button" class="${kind}" data-cfl-action="${action}" ${attrs}>${label}</button>`;
 function groupProgress(db, policy, plan, group, items, paid, canFinance) {
   const sources = policy.activeBatches(db).filter(batch =>
     batch.planId === plan.id && policy.batchGroups(batch).includes(group.id));
   const sourceIds = new Set(sources.map(batch => batch.id));
   const forms = (db.disbursementBatches || []).filter(batch =>
     sourceIds.has(batch.contractFeeDistributionBatchId) && !batch.recycleInfo && !batch.deletedAt);
   const printed = forms.some(batch => batch.printedAt || batch.status === 'printed');
   const isPaid = items.length > 0 && group.allocatedAmountCents > 0 && paid >= group.allocatedAmountCents;
   const settled = new Set();
   for (const batch of forms) for (const row of batch.items || []) {
     if (row.paymentStatus === 'paid' || (!row.paymentStatus && batch.status === 'completed')) {
       if (row.contractFeeSourceItemId) settled.add(String(row.contractFeeSourceItemId));
       else if (row.groupName === group.groupName) {
         const entry = items.find(item => item.householdId && item.householdId === row.householdId);
         if (entry) settled.add(String(entry.id));
       }
     }
   }
   const pending = isPaid ? 0 : items.filter(item => !settled.has(String(item.id))).length;
   const printedLabel = printed ? '已打印' : '未登记打印';
   const paymentLabel = isPaid ? '已发放' : paid ? '部分发放' : '待发放';
   const canRecord = forms.length > 0 && !plan.isTest && (printed || paid > 0);
   const action = isPaid ? '查看发放记录' : canRecord ? '登记发放结果' : forms.length ? '打开本组清册' : items.length ? '核对名单' : '录入名单';
   const next = isPaid ? 'history' : canRecord ? 'results' : '';
   let accountingLabel = '';
   const links = root.FundsFinanceLinks;
   if (canFinance && links && paid > 0 && forms.length) {
     const booked = forms.filter(batch => links.paidCents(batch) > 0);
     const statuses = booked.map(batch => links.summary(db, { collection: 'disbursementBatches', batchId: batch.id }).status);
     if (statuses.length) accountingLabel = statuses.every(status => status === 'matched') ? '批次已对账'
       : statuses.some(status => status !== 'unlinked') ? '批次对账待核对' : '批次待关联财务';
   }
   return { action, next, pending, printedLabel, paymentLabel, accountingLabel, printed, isPaid };
 }
 function cards(entries,c) {
   const {state,model,db} = c;
   const policy = model.workspacePolicy || root.ContractWorkspacePolicy;
   const money = cents => '¥' + model.centsToYuan(cents || 0);
   const reminders = policy.reminders(db);
   const body = entries.map(({plan,group}) => {
     const used = c.sourceUsed(plan,group), locked = used || policy.locked(db,plan.id,group.id) || plan.allocationMeta?.components?.length;
     const paid = policy.groupPaid(db,plan.id,group.id), items = group.items.filter(item => item.active !== false);
     const progress = groupProgress(db,policy,plan,group,items,paid,c.canFinance);
     const status = !items.length ? '待导入' : !group.allocatedAmountCents ? '金额待核定' : progress.isPaid ? '已发放'
       : paid ? '部分发放' : used ? '已纳入合并' : progress.printed ? '已打印' : locked ? '已生成清册' : '待核对';
     const reminder = reminders.find(row => row.projectId === plan.projectId && row.year === String(plan.year) && row.groups.includes(group.groupName));
     const reminderLabel = reminder?.status === 'overdue' ? '已逾期' : reminder?.status === 'today' ? '今日发放' : '即将发放';
     const entry = `data-plan-id="${E(plan.id)}" data-group-id="${E(group.id)}"`;
     const progressText = [progress.printedLabel, progress.paymentLabel,
       !used && progress.pending ? `待登记 ${progress.pending} 户` : '', progress.accountingLabel].filter(Boolean).join(' · ');
     const key = plan.id + '|' + group.id;
     const allocation = ({population:'按人口',acreage:'按亩数',fixed:'逐户固定金额',custom:'自定义依据'})[group.allocationType];
     return `<article class="cfl-project-card"${state.mode==='detail'?` draggable="true" data-cfl-drag-group="${E(group.id)}" data-plan-id="${E(plan.id)}" title="拖动调整组别顺序，或按 Alt 加左右方向键"`:''}>
       <button class="cfl-card-main" data-cfl-action="${used || progress.next!=='history' ? 'open-project' : 'payment-history'}"
         ${entry} data-group-name="${E(group.groupName)}" data-next="${used ? '' : progress.next}">
         <span class="cfl-card-title"><strong>${E(state.mode==='detail'?group.groupName:plan.projectName)}</strong><span class="cfl-badge">${status}</span>${reminder?`<span class="cfl-badge">${reminderLabel}</span>`:''}</span>
         <small>${E(group.groupName)} · ${items.length?items.length+'户':'名单待导入'} · ${E(allocation)}</small>
         <span class="cfl-card-values"><span>本组应发<b>${group.allocatedAmountCents?money(group.allocatedAmountCents):'待核定'}</b></span><span>本组已发<b>${money(paid)}</b></span></span>
         <small class="cfl-card-progress">${E(progressText)}</small>
         <span class="cfl-card-enter">${used ? '查看本组方案' : progress.action} →</span>
       </button>
       <footer>${!used&&progress.next?button('open-project','查看本组方案',entry,'cfl-link'):''}
         ${used||progress.next!=='history'?button('payment-history','发放历史',`data-plan-id="${E(plan.id)}" data-group-name="${E(group.groupName)}"`,'cfl-link'):''}
         ${state.mode==='detail'?'':`<label><input type="checkbox" aria-label="选择${E(plan.projectName+group.groupName)}" data-cfl-merge="${E(key)}"${state.mergeSelection?.has(key)?' checked':''}${locked?' disabled':''}>合并办理</label>`}
         ${button('delete-group','删除本组记录',entry,'cfl-link cfl-danger')}
       </footer></article>`;
   }).join('');
   return `<div class="cfl-project-cards">${body||'<div class="cfl-list-empty">本组尚无承包项目，可新建项目或切换年度。</div>'}</div>`;
 }
 function overview(c){const {state,plans,year,db,model}=c,P=model.workspacePolicy||root.ContractWorkspacePolicy,current=plans.filter(p=>String(p.year)===year&&Boolean(p.isTest)===Boolean(state.showTest)),q=state.overviewQuery.trim(),years=[...new Set([String(new Date().getFullYear()),year,...plans.map(p=>String(p.year))])].sort().reverse();
 const entries=current.flatMap(plan=>plan.groups.map(group=>({plan,group}))),names=[...new Set([...(state.configuredGroups||[]),...plans.filter(p=>Boolean(p.isTest)===Boolean(state.showTest)).flatMap(p=>p.groups.map(g=>g.groupName))])];let body;
 if(state.browse==='group'&&!state.focusGroup)body=`<div class="cfl-group-cards">${names.filter(n=>!q||n.includes(q)).map(name=>button('group-detail',`<strong>${E(name)}</strong><small>${entries.filter(e=>e.group.groupName===name).length}个承包项目</small><span>进入本组 →</span>`,`data-group-name="${E(name)}"`,'cfl-group-card')).join('')||'<p>暂无组别，可先建立项目或维护业务组别。</p>'}</div>`;
 else if(state.browse==='group')body=cards(entries.filter(e=>e.group.groupName===state.focusGroup&&(!q||e.plan.projectName.includes(q))),c);
 else {const byProject=new Map();for(const plan of current){if(q&&![plan.projectName,...plan.groups.map(g=>g.groupName)].join(' ').includes(q))continue;const key=plan.projectId||plan.id;if(!byProject.has(key))byProject.set(key,[]);byProject.get(key).push(plan);}const reminders=P.reminders(db);
 body=`<div class="cfl-project-cards">${[...byProject].map(([id,rows])=>{const first=rows[0],groups=rows.flatMap(p=>p.groups),paid=rows.reduce((n,p)=>n+p.groups.reduce((v,g)=>v+P.groupPaid(db,p.id,g.id),0),0),reminder=reminders.find(r=>r.projectId===id&&r.year===year);return `<article class="cfl-project-card"><button class="cfl-card-main" data-cfl-action="parcel-detail" data-project="${E(id)}"><span class="cfl-card-title"><strong>${E(first.projectName)}</strong>${reminder?`<span class="cfl-badge">${reminder.remaining<0?'已逾期':'即将发放'}</span>`:''}</span><small>${E([...new Set(groups.map(g=>g.groupName))].join('、'))}</small><span class="cfl-card-values"><span>已核定应发<b>¥${model.centsToYuan(groups.reduce((n,g)=>n+g.allocatedAmountCents,0))}</b></span><span>已发<b>¥${model.centsToYuan(paid)}</b></span></span><span>${groups.filter(g=>g.items.some(i=>i.active!==false)).length}/${groups.length}组已录入　查看详情 →</span></button><footer>${button('payment-history','发放历史',`data-plan-id="${E(first.id)}"`,'cfl-link')}${button('schedule','发放提醒',`data-plan-id="${E(first.id)}"`,'cfl-link')}${button('delete-plan','删除项目',`data-plan-id="${E(first.id)}"`,'cfl-link cfl-danger')}</footer></article>`;}).join('')||'<div class="cfl-list-empty">本年度尚无项目，可新建或切换年度。</div>'}</div>`;}
 return `<div class="cfl-overview"><header class="cfl-compact-head"><div><h2>${state.focusGroup?E(state.focusGroup):(state.showTest?'承包费测试资料':'承包费项目台账')}</h2><p>${state.focusGroup?'本组承包项目 · '+E(year)+'年':'地块、组别与分配方案 · 专用计发名册'}</p></div><div class="cfl-actions">${button('back-funds','返回资金发放中心')}${button('toggle-test',state.showTest?'返回正式项目':'测试记录')}${button('recycle-bin','回收站')}${button(state.focusGroup?'group-project':'open-wizard',state.focusGroup?'＋ 添加本组项目':'＋ 新建承包项目','','primary')}</div></header><div class="cfl-overview-tools"><div class="cfl-segments">${button('browse-parcel','按地块查看',`aria-pressed="${state.browse==='parcel'}"`)}${button('browse-group','按组查看',`aria-pressed="${state.browse==='group'}"`)}</div>${state.focusGroup?button('browse-group','← 全部组别'):''}<label>年度<select data-cfl-change="year">${years.map(y=>`<option${y===year?' selected':''}>${E(y)}</option>`).join('')}</select></label><input data-cfl-overview-search value="${E(q)}" placeholder="搜索地块或组别">${button('overview-search','查询')}${state.focusGroup?button('merge-selected',`合并办理（${state.mergeSelection?.size||0}）`,state.mergeSelection?.size?'':'disabled'):''}</div>${body}</div>`;
 }
 root.ContractFeeNavigation={overview,cards};
})(window);
