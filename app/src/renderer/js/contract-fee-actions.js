'use strict';
(function(root){
 const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const b=(action,label,attrs='')=>`<button type="button" data-cfl-action="${action}" ${attrs}>${label}</button>`;
 function dialog(s,title,html,action,label='确认'){s.host.querySelector('.cfl-action-dialog')?.remove();const node=document.createElement('div');node.className='cfl-action-dialog';node.innerHTML=`<section role="dialog" aria-modal="true" aria-label="${E(title)}"><h3>${E(title)}</h3><form>${html}</form><p class="cfl-dialog-error" role="alert"></p><footer>${b('dialog-close','关闭')}${action?b(action,label,`data-dialog-tone="${['confirm-delete','confirm-void'].includes(action)?'danger':'primary'}"`):''}</footer></section>`;s.host.appendChild(node);node.querySelector('input,select,button')?.focus();}
 const reason='<label>操作原因<input name="reason" required placeholder="请填写原因，记录将保留"></label>';
 async function handle(name,element,c){const {state:s,model:M,policy:P}=c,db=()=>s.context.database;
 const operator=async()=>s.context.getOperator?await s.context.getOperator():'';
 const close=()=>s.host.querySelector('.cfl-action-dialog')?.remove(),values=()=>Object.fromEntries(new FormData(s.host.querySelector('.cfl-action-dialog form')).entries());
 const raw=id=>db().contractFeeDistributionPlans.find(p=>p.id===id),guard=(p,g)=>{if(P.locked(db(),p.id,g.id)||c.sourceUsed(p,g))throw Error('本组已有清册或已纳入合并，请先核对关联记录');};
 const commit=async(p,old)=>{const next=await s.context.savePlan(p,JSON.stringify(old));s.dirty=false;return next;};
 if(name==='dialog-close'){close();return true;}
 if(name==='group-detail'){s.focusGroup=element.dataset.groupName;s.mode='overview';s.query='';s.overviewQuery='';s.mergeSelection=new Set();c.render();return true;}
 if(name==='group-project'){const choices=c.plans().filter(p=>String(p.year)===String(s.year)&&!p.allocationMeta?.components?.length&&Boolean(p.isTest)===Boolean(s.showTest));dialog(s,'添加本组承包项目',`<p>${E(s.focusGroup)} · ${E(s.year)}年</p><label>选择地块／项目<select name="planId"><option value="">建立新地块／项目</option>${choices.map(p=>`<option value="${E(p.id)}">${E(p.projectName)}</option>`).join('')}</select></label><p>已有项目可直接补入本组，项目资料与其他组保持关联。</p>`,'group-project-save','进入办理');return true;}
 if(name==='group-project-save'){const id=values().planId;if(!id){close();c.openWizard();s.host.querySelector('#cfl-wizard-group').value=s.focusGroup;s.host.querySelector('#cfl-wizard-scope').value=s.showTest?'test':'formal';return true;}const p=raw(id);if(!p||p.recycleInfo)throw Error('项目已变化');const existing=p.groups.find(g=>g.groupName===s.focusGroup);if(existing){c.openProject(p.id,existing.id);return true;}const next=structuredClone(p),g=M.normalizeContractFeeGroup({groupName:s.focusGroup,allocatedAmount:0,items:[]});next.groups.push(g);await commit(next,p);c.openProject(p.id,g.id);return true;}
 if(name==='detail-add-group'){c.openProject(element.dataset.planId);name='add-group';}
 if(name==='add-group'){dialog(s,'添加本项目涉及组别',`<p>${E(s.draft.projectName)} · ${E(s.draft.year)}年</p><label>组别名称（多个可用顿号分隔）<input name="groups" list="cfl-known-groups" placeholder="例如：东四组、东五组、东八组" required></label><datalist id="cfl-known-groups">${(s.configuredGroups||[]).map(n=>`<option value="${E(n)}">`).join('')}</datalist><label>每个新增组金额（不同时留0，进入各组分别核定）<input name="amount" inputmode="decimal" value="0"></label><label>计算方式<select name="type"><option value="population">按人口</option><option value="acreage">按亩数</option><option value="fixed">逐户固定金额</option></select></label>`,'group-add-save','添加并保存');return true;}
 if(name==='group-add-save'){
  const v=values(),names=[...new Set(v.groups.split(/[、，,\n]/).map(n=>n.trim()).filter(Boolean))];
  if(!names.length)throw Error('请填写组别');
  if(names.some(n=>s.draft.groups.some(g=>g.groupName===n)))throw Error('本项目已有该组，请直接进入对应组导入');
  const previous=s.draft,wasDirty=s.dirty,next=structuredClone(previous);
  const added=names.map(groupName=>M.normalizeContractFeeGroup({groupName,allocatedAmount:v.amount||'0',allocationType:v.type,items:[]}));
  next.groups.push(...added);s.draft=next;s.dirty=true;c.updatePlanTotal();
  try{
   const saved=await c.saveProject({quiet:true,initializePrintDefaults:false});
   if(!saved.groups.some(g=>g.id===added[0].id))throw Error('新增组别未保存，请重试');
   c.openProject(saved.id,added[0].id);
   s.context.notify(`已添加${names.join('、')}，可导入名单或沿用名册`);
  }catch(error){
   // Failed persistence must not leave phantom groups that block a corrected retry.
   const current=raw(previous.id);
   if(!current?.groups.some(g=>g.id===added[0].id)){s.draft=previous;s.dirty=wasDirty;}
   throw error;
  }
  return true;
 }
 if(name==='import-roster'){const g=c.currentGroup();guard(s.draft,g);if(g.items.length){dialog(s,'导入到本组名单',`<p>${E(s.draft.year)}年 · ${E(s.draft.projectName)} · ${E(g.groupName)}</p><label>导入方式<select name="mode"><option value="append">补充新户，疑似重复家庭先核对</option><option value="replace">替换本组名单，保留导入前版本</option></select></label>`,'import-mode-next','选择 Excel');}else{s.importMode='replace';await c.importExcel();}return true;}
 if(name==='import-mode-next'){s.importMode=values().mode;close();await c.importExcel();return true;}
 if(name==='delete-plan'||name==='delete-group'){
  const planId=element.dataset.planId,groupId=name==='delete-group'?element.dataset.groupId:undefined;
  const impact=P.removalImpact(db(),planId,groupId),p=impact.plan;
  s.operation={planId,groupId,expected:P.removalSignature(db(),planId,groupId)};
  dialog(s,impact.wholePlan?'删除项目':'删除本组记录',`<p>${E(p.projectName)} · ${E(p.year)}年${groupId?' · '+E(impact.groups[0].groupName):''}</p><p>${impact.wholePlan?'项目移入回收站，原记录可恢复。':'本组移入回收站，其他组资料保留。'}</p>${impact.batches.length?`<p>同时撤销 ${impact.batches.length} 份未发清册，并将 ${impact.printBatches.length} 份关联发放表移入回收站，保留原版本。</p>`:''}${impact.otherGroups.length?`<p>清册还包含${E(impact.otherGroups.join('、'))}，这些组的名单保留；原共用清册撤销后，需要重新生成清册。</p>`:''}${reason}`,'confirm-delete','确认删除');return true;
 }
 if(name==='confirm-delete'){
  const why=values().reason.trim();if(!why)throw Error('请填写操作原因');
  if(!s.context.deleteRecords)throw Error('删除功能需要刷新页面后使用');
  await s.context.deleteRecords({...s.operation,reason:why});s.dirty=false;s.mode='overview';s.draft=null;c.render();s.context.notify('未发记录已移入回收站，关联清册已撤销');return true;
 }
 if(name==='recycle-bin'){const all=db().contractFeeDistributionPlans||[],rows=all.flatMap(p=>[...(p.recycleInfo?[`<p>${E(p.projectName)} · ${E(p.year)}年 · ${E(p.recycleInfo.reason)} ${b('restore-plan','恢复项目',`data-plan-id="${E(p.id)}"`)}</p>`]:[]),...(p.allocationMeta?.groupTrash||[]).filter(t=>!t.restoredAt).map(t=>`<p>${E(p.projectName)} · ${E(t.group.groupName)} · ${E(t.reason)} ${b('restore-group','恢复组别',`data-plan-id="${E(p.id)}" data-trash-id="${E(t.id)}"`)}</p>`)]);dialog(s,'项目与组别回收站',rows.join('')||'<p>暂无删除记录</p>');return true;}
 if(name==='restore-plan'||name==='restore-group'){const p=raw(element.dataset.planId),next=structuredClone(p);if(name==='restore-plan'){if(!p.recycleInfo)throw Error('项目已恢复');delete next.recycleInfo;}else{const t=next.allocationMeta.groupTrash.find(t=>t.id===element.dataset.trashId&&!t.restoredAt);if(!t)throw Error('记录已变化');if(next.groups.some(g=>g.id===t.group.id||g.groupName===t.group.groupName))throw Error('已有同名组别，请先核对后恢复');next.groups.push(t.group);t.restoredAt=new Date().toISOString();next.distributableAmountCents=next.groups.reduce((n,g)=>n+g.allocatedAmountCents,0)+Number(next.retainedAmountCents||0);}(next.recycleHistory||=[]).push({action:name,at:new Date().toISOString(),operator:await operator(),reason:'从回收站恢复'});await commit(next,p);c.render();s.context.notify('已恢复原记录');return true;}
 if(name==='undo-import'){const p=raw(element.dataset.planId),g=p.groups.find(g=>g.id===element.dataset.groupId);guard(p,g);if(!root.confirm(`撤销${p.projectName}／${g.groupName}这次导入，恢复导入前的本组资料？`))return true;const next=structuredClone(p),index=next.groups.findIndex(g=>g.id===element.dataset.groupId);next.groups[index]=P.undoImport(g,element.dataset.importId,{operator:await operator()});next.distributableAmountCents=next.groups.reduce((n,g)=>n+g.allocatedAmountCents,0)+Number(next.retainedAmountCents||0);await commit(next,p);c.render();s.context.notify('已撤销本次导入，其他组保留');return true;}
 if(name==='void-batch'){const batch=(db().contractFeeDistributionBatches||[]).find(b=>b.id===element.dataset.id);if(!batch||batch.voidedAt)throw Error('清册不存在或已撤销');s.operation={id:batch.id,expected:JSON.stringify(batch)};dialog(s,'撤销未发清册',`<p>${E(batch.title)} · ${E(batch.batchDate)}</p><p>已实际发放的清册不能撤销。原清册将保留为作废版本。</p>${reason}`,'confirm-void');return true;}
 if(name==='confirm-void'){const why=values().reason.trim();if(!why)throw Error('请填写原因');await s.context.voidBatch(s.operation.id,why,s.operation.expected);close();c.render();s.context.notify('清册已撤销，可重新核对该组');return true;}
 if(name==='schedule'){const p=raw(element.dataset.planId),old=(db().settings?.contractFeeSchedules||[]).find(r=>r.projectId===p.projectId),today=new Date();s.operation={projectId:p.projectId,expected:JSON.stringify(old||null)};const rule=old||{enabled:true,month:1,day:1,startYear:today.getFullYear()+1,leadDays:30,urgentDays:7};dialog(s,'年度发放提醒',`<p>${E(p.projectName)} · 每年重复，按实际发放结果完成待办</p><label>提醒状态<select name="enabled"><option value="yes"${rule.enabled?' selected':''}>开启</option><option value="no"${!rule.enabled?' selected':''}>停用</option></select></label><label>起始年度<input name="startYear" type="number" min="2000" max="2100" value="${rule.startYear}"></label><label>每年几月<input name="month" type="number" min="1" max="12" value="${rule.month}"></label><label>每月几日<input name="day" type="number" min="1" max="31" value="${rule.day}"></label><label>提前多少天进入待办<input name="leadDays" type="number" min="0" max="365" value="${rule.leadDays}"></label><label>提前多少天重点提醒<input name="urgentDays" type="number" min="0" max="365" value="${rule.urgentDays}"></label>`,'schedule-save','保存提醒');return true;}
 if(name==='schedule-save'){const v=values(),rule=P.schedule({...v,projectId:s.operation.projectId,enabled:v.enabled==='yes'});await s.context.saveSchedule(rule,s.operation.expected);close();c.render();s.context.notify('年度提醒已保存，工作台待办同步更新');return true;}
 return false;
 }
 root.ContractFeeActions={handle};
})(window);
