'use strict';
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ContractWorkspacePolicy=api;})(typeof window==='undefined'?globalThis:window,function(){
  const copy=v=>structuredClone(v),list=v=>Array.isArray(v)?v:[],text=v=>String(v??'').trim();
  const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().filter(k=>!['updatedAt','createdAt'].includes(k)).map(k=>[k,canonical(v[k])])):v;
  const stable=v=>JSON.stringify(canonical(v));
  const activeBatches=db=>list(db.contractFeeDistributionBatches).filter(b=>!b.voidedAt);
  const batchGroups=b=>list(b.groups).map(g=>g.sourceGroupId||g.id);
  function locked(db,planId,groupId){return activeBatches(db).some(b=>b.planId===planId&&(!batchGroups(b).length||batchGroups(b).includes(groupId)));}
  function paymentRows(db,batch){return list(db.disbursementBatches).filter(p=>p.contractFeeDistributionBatchId===batch.id).flatMap(p=>list(p.items).map(i=>({...i,_completed:p.status==='completed'})));}
  const paid=i=>i.paymentStatus==='paid'||i._completed&&!i.paymentStatus;
  const hadPayment=row=>paid(row)||list(row.paymentAttempts).some(a=>a.status==='paid');
  function removalImpact(db,planId,groupId){
    const plan=list(db.contractFeeDistributionPlans).find(p=>p.id===planId&&!p.recycleInfo);
    if(!plan)throw Error('项目已变化，请返回总览重新打开');
    const groups=groupId?list(plan.groups).filter(g=>g.id===groupId):list(plan.groups);
    if(!groups.length)throw Error('组别已变化，请重新打开');
    const ids=new Set(groups.map(g=>g.id));
    const users=list(db.contractFeeDistributionPlans).filter(p=>(!p.recycleInfo||activeBatches(db).some(b=>b.planId===p.id))&&list(p.allocationMeta?.components).some(c=>c.planId===planId&&ids.has(c.groupId)));
    if(users.length)throw Error('本组已纳入合并项目“'+users.map(p=>p.projectName||p.parcelName).join('、')+'”，请先进入该合并项目撤销未发清册，并删除合并方案');
    const batches=activeBatches(db).filter(b=>b.planId===planId&&(!batchGroups(b).length||batchGroups(b).some(id=>ids.has(id))));
    if(batches.some(b=>['completed','partial'].includes(b.status)||list(b.groups).some(g=>list(g.items).some(hadPayment))||paymentRows(db,b).some(hadPayment)))throw Error('已有实际发放记录，不能删除；请进入本组办理更正并保留发放历史');
    const printBatches=list(db.disbursementBatches).filter(p=>batches.some(b=>b.id===p.contractFeeDistributionBatchId));
    const otherGroups=[...new Set(batches.flatMap(b=>batchGroups(b).length?batchGroups(b):list(plan.groups).map(g=>g.id)).filter(id=>!ids.has(id)))].map(id=>list(plan.groups).find(g=>g.id===id)?.groupName).filter(Boolean);
    return {plan,groups,batches,printBatches,otherGroups,wholePlan:!groupId||groups.length===plan.groups.length};
  }
  function removalSignature(db,planId,groupId){const {plan,batches,printBatches}=removalImpact(db,planId,groupId);return JSON.stringify({plan,batches,printBatches});}
  function removeRecords(db,{planId,groupId,reason,operator='',at=new Date().toISOString()}){
    if(!text(reason))throw Error('请填写操作原因');
    const impact=removalImpact(db,planId,groupId),next=copy(db),plan=next.contractFeeDistributionPlans.find(p=>p.id===planId);
    for(const batch of next.contractFeeDistributionBatches||[])if(impact.batches.some(b=>b.id===batch.id)){batch.voidedAt=at;batch.voidReason=reason;batch.voidOperator=operator;}
    for(const printed of next.disbursementBatches||[])if(impact.printBatches.some(b=>b.id===printed.id))printed.recycleInfo={deletedAt:at,reason:'删除未发记录：'+reason,operator};
    if(impact.wholePlan)plan.recycleInfo={deletedAt:at,reason,operator};
    else{
      plan.allocationMeta||={};(plan.allocationMeta.groupTrash||=[]).push({id:'group-trash-'+groupId+'-'+at,group:copy(impact.groups[0]),reason,at,operator});
      plan.groups=plan.groups.filter(g=>g.id!==groupId);
      plan.distributableAmountCents=plan.groups.reduce((n,g)=>n+g.allocatedAmountCents,0)+Number(plan.retainedAmountCents||0);
    }
    (plan.recycleHistory||=[]).push({action:impact.wholePlan?'recycle':'remove-group',reason,at,operator,voidedBatchIds:impact.batches.map(b=>b.id)});
    assertBatchChanges(db,next);return next;
  }
  function groupPaid(db,planId,groupId){const seen=new Set();let total=0;
    for(const batch of activeBatches(db)){const printed=paymentRows(db,batch);
      for(const group of list(batch.groups)){const direct=batch.planId===planId&&(group.sourceGroupId||group.id)===groupId;
        for(const item of list(group.items)){
          const contribution=list(item.sourceData?.allocationSources).filter(c=>c.planId===planId&&c.groupId===groupId).reduce((n,c)=>n+Number(c.amountCents||0),0);
          if(!direct&&!contribution)continue;
          const row=printed.find(r=>r.contractFeeSourceItemId===item.id)||printed.find(r=>!r.contractFeeSourceItemId&&r.groupName===group.groupName&&r.householdId===item.householdId);
          const isPaid=row?paid(row):!printed.length&&(batch.status==='completed'||item.paymentStatus==='paid');
          const key=batch.id+':'+item.id;if(!isPaid||seen.has(key))continue;seen.add(key);total+=direct?Number(row?.amountCents??item.finalAmountCents??0):contribution;
        }
      }
    }return total;
  }
  function assertBatchChanges(before,after){
    for(const printed of list(after.disbursementBatches).filter(p=>p.contractFeeDistributionBatchId&&!list(before.disbursementBatches).some(old=>old.id===p.id))){
      const source=activeBatches(after).find(b=>b.id===printed.contractFeeDistributionBatchId);if(!source)throw Error('原清册不存在或已撤销，请回到项目重新核对');
      if([...list(before.disbursementBatches),...list(after.disbursementBatches)].some(p=>p.id!==printed.id&&p.contractFeeDistributionBatchId===source.id))throw Error('该来源已有发放表，请打开原清册办理，不能复制后重复安排');
    }

    for(const previous of list(before.contractFeeDistributionBatches)){
      const next=list(after.contractFeeDistributionBatches).find(b=>b.id===previous.id);
      if(!next)throw Error('发放清册请使用撤销功能，原记录需要保留');
      if(previous.voidedAt&&!next.voidedAt)throw Error('已撤销清册不能直接恢复，请重新核对生成');
      if(!previous.voidedAt&&next.voidedAt){if(['completed','partial'].includes(previous.status)||list(previous.groups).some(g=>list(g.items).some(hadPayment))||paymentRows(before,previous).some(hadPayment)||paymentRows(after,previous).some(hadPayment))throw Error('已有实际发放结果，不能撤销清册');if(!text(next.voidReason))throw Error('请填写撤销清册原因');}
    }
    for(const batch of activeBatches(after))for(const group of list(batch.groups))for(const item of list(group.items)){const sources=list(item.sourceData?.allocationSources);if(!sources.length)continue;const row=paymentRows(after,batch).find(r=>r.contractFeeSourceItemId===item.id);if(row&&Number(row.amountCents)!==sources.reduce((n,c)=>n+Number(c.amountCents||0),0))throw Error('合并清册的金额请回到原来源调整，不能改写来源明细');}
    const oldPlans=list(before.contractFeeDistributionPlans);
    for(const previous of oldPlans){const next=list(after.contractFeeDistributionPlans).find(p=>p.id===previous.id);const frozen=activeBatches(before).filter(b=>b.planId===previous.id);if(next&&Boolean(previous.isTest)!==Boolean(next.isTest))throw Error('项目资料性质创建后不能更改，请另行建立正式项目');
      if(!frozen.length)continue;if(!next)throw Error('已有清册的项目不能直接删除');
      for(const key of ['year','projectId','contractId'])if(previous[key]!==next[key])throw Error('已有清册的项目不能改写年度或来源关联');
      const stillActive=activeBatches(after).filter(b=>b.planId===previous.id);
      const ids=new Set(stillActive.flatMap(b=>batchGroups(b).length?batchGroups(b):list(previous.groups).map(g=>g.id)));
      for(const id of ids){const a=list(previous.groups).find(g=>g.id===id),b=list(next.groups).find(g=>g.id===id);if(!a||!b||stable(a)!==stable(b))throw Error('本组已有发放清册，不能重写核定依据；请先撤销未发清册或办理更正');}
      if(next.recycleInfo&&frozen.some(b=>paymentRows(before,b).some(paid)))throw Error('项目已有实际发放结果，请保留原项目记录');
    }
    for(const batch of activeBatches(after).filter(b=>!list(before.contractFeeDistributionBatches).some(old=>old.id===b.id))){
      const plan=list(after.contractFeeDistributionPlans).find(p=>p.id===batch.planId);if(!plan||plan.recycleInfo)throw Error('原项目不存在或已删除');if(plan.isTest)throw Error('测试项目不能生成正式发放清册');
      const ids=batchGroups(batch);if(!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!list(plan.groups).some(g=>g.id===id)))throw Error('清册来源组别不正确');
      if(activeBatches(after).some(b=>b.id!==batch.id&&b.planId===batch.planId&&batchGroups(b).some(id=>ids.includes(id))))throw Error('本组已经生成清册，不能重复安排');
    }
    return true;
  }
  function importSnapshot(group){const next=copy(group);next.allocationMeta={...next.allocationMeta};delete next.allocationMeta.importHistory;for(const key of ['tailDifferenceCents','actualBasisTotal','basisDifference','unallocatedCents','referenceUnitPriceCents','baseAmountTotalCents','basisTotal','calculationError'])delete next[key];for(const item of list(next.items))for(const key of ['finalAmountCents','baseAmountCents','tailAmountCents','basisValue','automaticAmountCents'])delete item[key];return next;}
  function recordImport(before,after,{id,mode='replace',fileName='',operator='',at=new Date().toISOString()}={}){
    const next=copy(after);next.allocationMeta||={};const snapshot=importSnapshot(next);
    next.allocationMeta.importHistory=[...list(before.allocationMeta?.importHistory),{id:id||'import-'+Date.now(),mode,fileName,operator,at,before:importSnapshot(before),afterSignature:stable(snapshot),count:next.items.length}];return next;
  }
  function undoImport(group,id,{operator=''}={}){const history=list(group.allocationMeta?.importHistory),entry=history.find(i=>i.id===id);if(!entry||entry.undoneAt)throw Error('导入记录不存在或已撤销');if(history.filter(i=>!i.undoneAt).at(-1)?.id!==id)throw Error('请先撤销后续导入');if(stable(importSnapshot(group))!==entry.afterSignature)throw Error('导入后的资料已修改，请先核对，不能覆盖现有内容');const next=copy(entry.before);next.allocationMeta||={};next.allocationMeta.importHistory=history.map(i=>i.id===id?{...i,undoneAt:new Date().toISOString(),undoneBy:operator}:copy(i));return next;}
  function appendConflicts(previous,incoming){return list(incoming).filter(row=>list(previous).some(old=>old.householdId&&old.householdId===row.householdId||text(old.householderName||old.name)&&text(old.householderName||old.name)===text(row.householderName||row.name)||text(old.idCard)&&text(old.idCard)===text(row.idCard))).map(row=>text(row.householderName||row.name)||'未命名家庭');}
  function appendItems(previous,incoming){const overlaps=appendConflicts(previous,incoming);if(overlaps.length)throw Error('发现可能重复的家庭：'+overlaps.slice(0,5).join('、')+'，请核对后再补充，或选择替换本组名单');return [...copy(previous),...copy(incoming)];}

  function localDate(now=new Date()){return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;}
  function schedule(value){const month=Number(value.month),day=Number(value.day),startYear=Number(value.startYear);if(!text(value.projectId)||!Number.isInteger(month)||month<1||month>12||!Number.isInteger(day)||day<1||day>new Date(2024,month,0).getDate()||!Number.isInteger(startYear)||startYear<2000||startYear>2100)throw Error('请核对项目、起始年度和发放月日');const leadDays=Math.max(0,Math.min(365,Math.round(Number(value.leadDays??30)))),urgentDays=Math.max(0,Math.min(leadDays,Math.round(Number(value.urgentDays??7))));if(!Number.isFinite(leadDays)||!Number.isFinite(urgentDays))throw Error('提前提醒天数不正确');return {...copy(value),month,day,startYear,leadDays,urgentDays,enabled:value.enabled!==false};}
  function reminders(db,today=localDate()){
    const date=new Date(today+'T00:00:00');if(Number.isNaN(+date))return [];const currentYear=date.getFullYear(),result=[];
    for(const raw of list(db.settings?.contractFeeSchedules)){let rule;try{rule=schedule(raw);}catch{continue;}if(!rule.enabled)continue;
      const related=list(db.contractFeeDistributionPlans).filter(p=>p.projectId===rule.projectId&&!p.isTest&&!p.recycleInfo);if(!related.length)continue;
      for(let year=rule.startYear;year<=currentYear+1;year++){
        const day=Math.min(rule.day,new Date(year,rule.month,0).getDate()),due=new Date(year,rule.month-1,day),remaining=Math.round((due-date)/86400000);if(remaining>rule.leadDays)continue;
        const annual=related.filter(p=>String(p.year)===String(year)),groups=annual.flatMap(p=>list(p.groups).map(g=>({plan:p,group:g}))),unfinished=groups.filter(({plan,group:g})=>!g.items?.length||!g.allocatedAmountCents||groupPaid(db,plan.id,g.id)<g.allocatedAmountCents);
        if(groups.length&&!unfinished.length)continue;
        result.push({id:`contract-fee:${rule.projectId}:${year}`,projectId:rule.projectId,planId:annual[0]?.id||'',name:related[0].projectName||related[0].parcelName,year:String(year),dueDate:localDate(due),remaining,status:remaining<0?'overdue':remaining===0?'today':remaining<=rule.urgentDays?'urgent':'upcoming',groups:unfinished.map(({group:g})=>g.groupName),groupId:unfinished[0]?.group.id||'',needsAnnualPlan:!annual.length});
      }
    }
    return result.sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  }
  return {stable,activeBatches,batchGroups,locked,groupPaid,assertBatchChanges,removalImpact,removalSignature,removeRecords,recordImport,undoImport,appendConflicts,appendItems,localDate,schedule,reminders};
});
