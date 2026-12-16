'use strict';
const M=require('../shared/funds-workbook-model');
const Reuse=require('../shared/funds-workbook-reuse');
const Types=require('./funds-workbook-template-types');
const Identity=require('../shared/chinese-identity-card');
const Location=require('../shared/resident-location');
const {revision,fail,personRecordId}=require('./foundation-data-model');
const list=M.list,clone=M.copy,t=M.text;
function residentDifferences(person,entry,project){const fee=require('../shared/contract-fee-model'),account=fee.bankAccounts(person).find(a=>fee.normalizeBankCard(a.cardNumber)===fee.defaultBankCard(person,project)),differences=[];for(const [key,label,existing,incoming]of [['phone','联系电话',Location.residentPhone(person),Location.phone(entry.values.phone)],['registeredGroup','户籍所属组',person.registeredGroup||person.registered_group,entry.values.registeredGroup],['residentialCommunity','居住小区',person.residentialCommunity||person.residential_community,entry.values.residentialCommunity],['bankCard','收款账号',fee.defaultBankCard(person,project),entry.values.bankCard],['bankName','开户行',account?.bankName||person.bank_name||person.bankName,entry.values.bankName]]){if(!M.blank(existing)&&!M.blank(incoming)&&t(existing).replace(/[\s-]/g,'')!==t(incoming).replace(/[\s-]/g,''))differences.push({key,label,existing:t(existing),incoming:t(incoming)});}return differences;}
function linkedPlan(project,entry,person,personId){
 const Accounts=require('../shared/funds-payment-accounts');
 const preferred=Accounts.select(person,project);
 const card=t(entry.values.bankCard).replace(/[\s-]/g,'');
 const differences=residentDifferences(person,entry,project);
 const known=list(person.bankAccounts).find(a=>t(a.cardNumber).replace(/[\s-]/g,'')===card);
 const retired=known&&['disabled','historical'].includes(known.status);
 const nowCard=preferred.cardNumber||'';
 const bank=t(preferred.account?.bankName);
 const issue=!card?'未填写收款账号':retired?'原收款账户已停用或已转为历史账户':
   !nowCard?preferred.message:nowCard!==card?'收款账号与档案不一致':
   bank&&bank!==t(entry.values.bankName)?'开户行与档案不一致':'';
 const signature=JSON.stringify([personId,differences,card,nowCard,bank,issue,t(entry.values.bankName)]);
 const reviewed=project.residentReviews?.[entry.id]?.signature===signature;
 return {entryId:entry.id,status:'merge',personId,name:entry.values.name,differences,signature,reviewed,
   accountIssue:issue,bankBlock:issue&&(!reviewed||retired||!card)?issue:'',
   suggestedCard:nowCard,suggestedBank:bank};
}
function peoplePlan(project,db){
 const people=list(db.personnel),ids=new Map(people.map((p,i)=>[p,personRecordId(p,i)]));
 const resolver=require('../shared/funds-resident-identity').resolver(people,p=>ids.get(p));
 return project.entries.map(e=>{const matched=resolver.match({...e.values,personId:e.personId});if(matched.status==='matched')return linkedPlan(project,e,matched.person,matched.personId);return {entryId:e.id,status:matched.status==='create'?'create':'manual',name:e.values.name,reason:matched.reason,...(matched.status==='create'?{values:clone(e.values)}:{})};});
}
function participation(project,e){return {id:`${project.id}:${e.id}`,projectId:project.id,entryId:e.id,year:project.year,projectName:project.name,category:project.template.name,unit:({person:'按人',household:'按户',parcel:'按地块',work:'按用工明细'})[project.unit],businessGroupName:e.values.businessGroupName,householdPopulation:e.values.householdPopulation,quantity:e.values.quantity,unitPrice:e.values.unitPrice,amountCents:e.amountCents,paidCents:M.paid(e),status:({pending:'待发放',paid:'已发放',partial:'部分发放',failed:'发放失败',returned:'银行退回，待补发'})[M.paymentStatus(e)],sources:e.sources.map(s=>({fileName:s.fileName,sheetName:s.sheet,rowNumber:s.row,importedAt:s.at})),updatedAt:M.now()};}
function publishPeople(project,db,{createIds=[],sync=false}={}){
 const plan=peoplePlan(project,db),chosen=new Set(createIds);db.personnel||=[];const entries=new Map(project.entries.map(e=>[e.id,e])),byId=new Map(),byCardName=new Map(),recordIds=new WeakMap();db.personnel.forEach((p,i)=>{const key=personRecordId(p,i);byId.set(key,p);recordIds.set(p,key);byCardName.set(Identity.normalize(p.id_card||p.idCard)+'|'+t(p.name),p);});
 for(const item of plan){if(item.status==='manual'||item.status==='create'&&!chosen.has(item.entryId))continue;const e=entries.get(item.entryId);let person=byId.get(item.personId);
  if(!person)person=byCardName.get(Identity.normalize(e.values.idCard)+'|'+t(e.values.name));
  if(!person){const validation=Identity.validate(e.values.idCard);person={id:M.id(),name:t(e.values.name),id_card:validation.normalized,birth_date:validation.birthDate,gender:validation.gender,created_at:M.now()};db.personnel.push(person);byId.set(person.id,person);recordIds.set(person,person.id);byCardName.set(Identity.normalize(e.values.idCard)+'|'+t(e.values.name),person);}
  e.personId=recordIds.get(person);
  if(sync){for(const key of ['registeredGroup','residentialCommunity']){const snake=key==='registeredGroup'?'registered_group':'residential_community';if(M.blank(person[key])&&M.blank(person[snake])&&!M.blank(e.values[key]))person[key]=t(e.values[key]);}
   const incoming=Location.phone(e.values.phone);if(incoming&&!Location.residentPhone(person))person.phone=incoming;
   // Household population and acreage are business facts, never synthetic relatives or ownership.
   const account=t(e.values.bankCard).replace(/[\s-]/g,'');const fee=require('../shared/contract-fee-model');if(account&&!fee.defaultBankCard(person))fee.setDefaultBankCard(person,account,{source:'funds-workbook'});const known=fee.bankAccounts(person).find(a=>fee.normalizeBankCard(a.cardNumber)===account);if(known&&M.blank(known.bankName)&&!M.blank(e.values.bankName))known.bankName=t(e.values.bankName);if(known&&M.blank(person.bank_name)&&M.blank(person.bankName)&&fee.defaultBankCard(person)===account&&!M.blank(e.values.bankName))person.bank_name=t(e.values.bankName);
   person.importSources||=[];for(const source of e.sources){const sourceId=`${project.id}:${e.id}:${source.fingerprint}:${source.sheetId}:${source.row}`;if(!person.importSources.some(s=>s.id===sourceId))person.importSources.push({id:sourceId,sourceType:'funds_workbook',projectId:project.id,recordId:e.id,recordSummary:project.name,fileName:source.fileName,sheetName:source.sheet,rowNumber:source.row,year:project.year,importedAt:source.at,description:`${source.fileName} · ${source.sheet} · 第${source.row}行`,businessFacts:clone(e.values)});}
  }
  const records=person.fundsParticipation||=[];const p=participation(project,e),index=records.findIndex(r=>r.projectId===project.id&&(r.entryId||r.recordId)===e.id&&(!r.batchId||r.batchId===project.id));if(index>=0)records[index]={...records[index],...p,id:records[index].id};else records.push(p);
  if(e.attempts.some(a=>a.status==='paid')){const history={sourceType:'funds_workbook',projectId:project.id,recordId:e.id,batchId:project.id,categoryName:project.template.name,workItem:project.name,batchDate:e.attempts.filter(a=>a.status==='paid').at(-1)?.date||'',year:project.year,amountCents:M.paid(e),bankCard:e.attempts.filter(a=>a.status==='paid').at(-1)?.bankCard||'',paymentStatus:M.paymentStatus(e)==='paid'?'paid':M.paid(e)>0?'partial':'returned',quantity:e.values.quantity,householdPopulation:e.values.householdPopulation,paymentAttempts:clone(e.attempts)};person.disbursementHistory||=[];const i=person.disbursementHistory.findIndex(r=>r.projectId===project.id&&r.recordId===e.id);if(i>=0)person.disbursementHistory[i]=history;else person.disbursementHistory.push(history);}
 }
 return plan;
}
// Home only needs row totals. Do not build the detailed sheet previews for every project.
function projectSummary(p){
 const summary={id:p.id,name:p.name,period:p.period,year:p.year,category:p.category,templateId:p.templateId,
   externalPayment:list(p.snapshots).at(-1)?.externalPayment===true,confirmed:!!list(p.snapshots).length,status:p.status,mode:p.mode,revision:p.revision,deletedAt:p.deletedAt,updatedAt:p.updatedAt,
   count:0,totalCents:0,paidCents:0,exceptions:0,unlinked:0,missingCards:0};
 for(const e of list(p.entries)){
   summary.count++;
   summary.totalCents+=e.amountCents;
   const paid=M.paid(e);
   summary.paidCents+=paid;
   if(paid<e.amountCents&&['failed','returned'].includes(list(e.attempts).at(-1)?.status))summary.exceptions++;
   if(!e.personId)summary.unlinked++;
   if(!t(e.values?.bankCard)&&!list(p.snapshots).length)summary.missingCards++;
 }
 return summary;
}
function salaryMonths(period){
 const value=t(period);
 if(/^Q[1-4]$/.test(value))return [1,2,3].map(n=>n+3*(Number(value[1])-1));
 if(/^(?:[1-9]|1[0-2])$/.test(value))return [Number(value)];
 return Array.from({length:12},(_,i)=>i+1);
}
function projectReview(project,db){
 const identity=e=>e.personId||Identity.normalize(e.values.idCard);
 const key=(p,e)=>JSON.stringify([identity(e),['work','parcel'].includes(p.unit)?t(e.values.unitKey):'',
   p.category==='labor'?t(e.values.workDate):'']);
 const matches=[],changes=[];
 const rows=new Map(project.entries.filter(identity).map(e=>[key(project,e),e]));
 const people=new Map(list(db.personnel).map((p,i)=>[personRecordId(p,i),p]));
 function identifiers(p,e){
   const person=people.get(e.personId);
   const idCard=Identity.normalize(e.values.idCard||person?.id_card||person?.idCard);
   const household=p.unit==='household'&&t(e.values.householdId||person?.household_id||person?.householdId);
   const suffix=[['work','parcel'].includes(p.unit)?t(e.values.unitKey):'',p.category==='labor'?t(e.values.workDate):''];
   return [e.personId&&['档案',e.personId],idCard&&['证件',idCard],household&&['家庭',household]]
     .filter(Boolean).map(pair=>JSON.stringify([...pair,...suffix]));
 }
 const byIdentity=new Map();
 for(const e of project.entries)for(const identifier of identifiers(project,e)){
   if(!byIdentity.has(identifier))byIdentity.set(identifier,[]);
   byIdentity.get(identifier).push(e);
 }
 const months=salaryMonths(project.salaryPeriod);
 const previous=[];
 for(const other of list(db.fundsWorkbookProjects)){
   if(other.id===project.id||other.category!==project.category||other.deletedAt||other.isTest||other.recycleInfo)continue;
   if(Number(other.year)===Number(project.year)-1&&list(other.snapshots).length)previous.push(other);
   if(String(other.year)!==String(project.year)||!list(other.snapshots).length)continue;
   if(project.category==='salary'&&!salaryMonths(other.salaryPeriod).some(m=>months.includes(m)))continue;
   for(const e of list(other.entries)){
     const shared=new Set(identifiers(other,e).flatMap(k=>byIdentity.get(k)||[]));
     for(const same of shared)matches.push({project:other.name,projectId:other.id,revision:other.revision,
       sourceEntryId:e.id,entryId:same.id,name:same.values.name,amountCents:e.amountCents});
   }
 }
 const base=previous.find(p=>p.id===project.copiedFrom?.projectId)|| (previous.length===1?previous[0]:null);
 if(base&&['farmland','rice','straw','contract'].includes(project.category)){
   const old=new Map(base.entries.filter(identity).map(e=>[key(base,e),e]));
   for(const [id,e] of rows){
     const prior=old.get(id);
     if(!prior)changes.push({name:e.values.name,detail:'本年新增'});
     else{
       const changed=[];
       for(const [field,label] of [['quantity','计发数量'],['unitPrice','标准'],['businessGroupName','组别']]){
         if(t(e.values[field])!==t(prior.values[field]))changed.push(label+' '+(t(prior.values[field])||'空')+' → '+(t(e.values[field])||'空'));
       }
       if(t(e.values.bankCard)!==t(prior.values.bankCard))changed.push('收款卡变更');
       if(changed.length)changes.push({name:e.values.name,detail:changed.join('，')});
     }
     old.delete(id);
   }
   for(const e of old.values())changes.push({name:e.values.name,detail:'本年未列入'});
 }
 return {matches,signature:revision(matches),changes,comparison:base?.name||'',multiple:!base&&previous.length>1};
}
function proposedReuse(db,current,year,standard){
 if(!current||current.deletedAt||current.isTest||!current.snapshots.length||!current.entries.length||Number(year)<=Number(current.year))throw Error('请从有效的已确认项目建立新年度草稿');
 if(db.fundsWorkbookProjects.some(p=>!p.deletedAt&&p.copiedFrom?.projectId===current.id&&p.year===String(year)))throw Error('该年度已沿用过本项目，请打开已有项目核对');
 let next=M.reuse(current,year,db.personnel);
 next.template=Reuse.cleanTemplate(next.template,{sourceYear:current.year,year});
 for(const e of next.entries){
   for(const values of [e.values,...Object.values(e.localValues||{})]){
     delete values.signature;
     if(next.category==='salary')delete values.payMonth;
     if(next.category==='labor'){delete values.workDate;delete values.unitKey;}
   }
 }
 if(standard){
   if(!['farmland','rice','straw'].includes(current.category)||current.template.formula.mode!=='product'||!/^\d+(?:\.\d{1,2})?$/.test(standard)||!M.cents(standard))throw Error('请在项目中手动核对计发标准');
   next=Reuse.applyStandard(next,{standard}).project;
 }
 const plan=peoplePlan(next,db);
 const rows=next.entries.map((entry,i)=>({name:entry.values.name,group:entry.values.businessGroupName,
   quantity:entry.values[next.template.formula.quantity],before:current.entries[i].amountCents,after:entry.amountCents,
   note:[next.changeReview[i].message,plan[i].status==='merge'?plan[i].accountIssue:'人员待核对'].filter(Boolean).join(' · ')}));
 return {next,rows,signature:revision([current.id,current.revision,year+'',standard,rows,revision(db.personnel||[])])};
}
function readFunds(db,path,params){if(!path.startsWith('/funds-workbooks'))return null;const templateId=params.get('templateId');if(templateId){const template=Types.find(db,templateId);return {template:clone(template),templateRevision:revision(template)};}const id=params.get('id'),project=list(db.fundsWorkbookProjects).find(p=>p.id===id);if(path.endsWith('/residents-preview')&&params.has('draftYear')){
   const {rows,signature}=proposedReuse(db,project,params.get('draftYear'),t(params.get('standard')));
   return {rows,signature,revision:project.revision};
 }
 if(path.endsWith('/residents-preview'))return {plan:peoplePlan(project||{entries:[]},db),review:project&&projectReview(project,db),peopleRevision:revision(db.personnel||[])};
 if(params.get('overviewQueue')==='1'){
  const candidates=list(db.fundsWorkbookProjects).filter(p=>!p.deletedAt&&!p.isTest&&!p.recycleInfo&&p.mode!=='historical'&&list(p.entries).length)
   .sort((a,b)=>t(b.updatedAt).localeCompare(t(a.updatedAt)));
  const summarize=states=>{const entries=candidates.filter(p=>states.includes(p.status));return {count:entries.length,id:entries[0]?.id||''};};
  return {review:summarize(['draft']),payment:summarize(['confirmed','partial'])};
 }
 if(params.get('residentLinks')==='preview'){const L=require('./funds-resident-linker'),draft=clone(db),report=L.reconcile(draft,{historyOnly:true});report.issues=L.pendingIssues(draft);report.stats.pending=report.issues.length;return {fingerprint:L.fingerprint(db),...report};}
 if(params.get('residentLinks')==='review')return require('./funds-resident-linker').reviewPendingSource(db,params.get('sourceKey'));
 if(id){if(!project)fail('NOT_FOUND','年度项目不存在');return {project:clone(project)};}
 return {navigation:clone(db.settings?.fundsNavigation||{parents:[],businesses:[]}),navigationRevision:revision(db.settings?.fundsNavigation||null),templates:Types.templates(db).filter(t=>t.active!==false).map(Types.summary),inactiveTemplates:Types.templates(db).filter(t=>t.active===false).map(Types.summary),projects:list(db.fundsWorkbookProjects).filter(p=>!p.isTest&&!p.recycleInfo).map(projectSummary)};
}
function recordWorkbookPrint(db, { id, baseRevision, sheetId }, at, uuid) {
 const project = list(db.fundsWorkbookProjects).find(candidate => candidate.id === id);
 if (!project || project.deletedAt || project.revision !== baseRevision) fail('VERSION_CONFLICT', '项目已修改');
 const sheet = project.template.sheets.find(candidate => candidate.id === sheetId && !candidate.deletedAt);
 if (!sheet) fail('NOT_FOUND', '工作表已变化');
 project.lastPrint = { sheetId, sheetName: sheet.name, at };
 project.revision += 1;
 project.updatedAt = at;
 (project.audit ||= []).push({ id:uuid, action:'打印工作表', at, reason:sheet.name });
 return { revision:project.revision, lastPrint:project.lastPrint };
}
async function mutateFunds(db,method,path,body,{authorize,uuid,now,sourceDirectory,createBackup}){
 if(!path.startsWith('/funds-workbooks'))return null;db.fundsWorkbookProjects||=[];db.fundsWorkbookTemplates||=[];const action=t(body.action);if(method!==(['create','reuse','copy','template','type-create'].includes(action)?'POST':'PATCH'))fail('METHOD_NOT_ALLOWED','该项目操作的请求方式不正确');const index=db.fundsWorkbookProjects.findIndex(p=>p.id===body.id),current=db.fundsWorkbookProjects[index];
 if(['type-create','type-save','type-rename','type-status'].includes(action))return Types.mutate(db,body,{uuid,now});
 if(action==='record-print')return {printRecord:recordWorkbookPrint(db,body,now().toISOString(),uuid())};
 if(action==='reconcile-residents'){const L=require('./funds-resident-linker');if(body.fingerprint!==L.fingerprint(db))fail('VERSION_CONFLICT','资料已变化，请重新检查居民关联');const before=clone(db),report=L.reconcile(db,{historyOnly:true,uuid,now:now()});report.issues=L.pendingIssues(db);report.stats.pending=report.issues.length;await L.authorizeChanges(before,db,authorize,body.workspaceContext);if(report.stats.changed)(db.operationLogs||=[]).push({id:uuid(),action:'历史发放自动关联居民',summary:report.stats,createdAt:now().toISOString()});return report;}
 if(action==='resolve-resident-link'){
  const linker=require('./funds-resident-linker'),before=clone(db),at=now();
  const report=linker.resolvePendingSource(db,body,{uuid,now:at});
  await linker.authorizeChanges(before,db,authorize,body.workspaceContext);
  (db.operationLogs||=[]).push({id:uuid(),action:'人工核对发放人员关联',recordId:body.sourceKey,reason:t(body.reason),createdAt:at.toISOString()});
  report.issues=linker.pendingIssues(db);report.stats.pending=report.issues.length;
  return report;
 }
 if(action==='navigation'){
  if(body.navigationRevision!==revision(db.settings?.fundsNavigation||null))fail('VERSION_CONFLICT','入口设置已变化，请关闭后重新打开设置');
  const parentKeys=new Set(['subsidy','salary','contract','labor','custom']),businessKeys=new Set([...M.categories.filter(c=>c[2]==='subsidy').map(c=>c[0]),...[...M.defaults(),...db.fundsWorkbookTemplates].map(t=>'template:'+t.id)]);
  const clean=(rows,keys)=>{if(!Array.isArray(rows)||rows.length>keys.size)throw Error('入口设置不正确');const seen=new Set();return rows.map((r,index)=>{const key=t(r.key),name=t(r.name);if(!keys.has(key)||seen.has(key)||!name||name.length>40)throw Error('请核对入口名称，名称不能留空或超过40字');seen.add(key);return {key,name,order:index};});};
  const navigation={parents:clean(body.navigation?.parents,parentKeys),businesses:clean(body.navigation?.businesses,businessKeys)};db.settings||={};db.settings.fundsNavigation=navigation;(db.operationLogs||=[]).push({id:uuid(),action:'资金业务入口：修改名称与排序',createdAt:now().toISOString()});return {navigation,navigationRevision:revision(navigation)};
 }
 if(current&&action==='results'&&body.operationId&&current.audit.some(a=>a.operationId===body.operationId))return {project:M.results(current,body.items,body.operationId),replayed:true};
 if(current&&Number(body.baseRevision)!==current.revision)fail('VERSION_CONFLICT','该年度项目已被其他操作修改，请刷新后再操作');
 const creationTemplate=action==='create'?Types.templates(db).find(t=>t.id===body.templateId&&t.active!==false):null;
 const needsPeople=(action==='create'&&body.includeRoster!==false&&list(creationTemplate?.rosterSeed).length>0)||['reuse','copy','standard','import','sync-residents','results','correct','link','save','confirm','source-review','resident-review','difference'].includes(action);
 if(needsPeople){await authorize({method:'GET',path:'/people',workspaceContext:body.workspaceContext});await authorize({method:'PATCH',path:'/people',workspaceContext:body.workspaceContext});}
 let next;
 if(action==='create'){if(!creationTemplate)throw Error('请选择一个可用模板');const template=clone(creationTemplate);template.sourceImports||=[];for(const s of template.sheets){if(!s.sourceFileRef||template.sourceImports.some(i=>i.fileRef?.id===s.sourceFileRef))continue;const original=list(db.fundsWorkbookProjects).flatMap(p=>list(p.imports)).find(i=>i.fileRef?.id===s.sourceFileRef);if(!original)throw Error('模板原件来源缺失，请从原项目重新保存模板');template.sourceImports.push(clone(original));}next=Reuse.instantiate(body,template);if(next.entries.length){const rows=new Map(peoplePlan(next,db).map(r=>[r.entryId,r]));for(const e of next.entries)e.personId=rows.get(e.id)?.status==='merge'?rows.get(e.id).personId:'';publishPeople(next,db);}}
 else if(action==='copy'){if(!current)throw Error('原项目不存在');next=Reuse.copyProject(current,body);const rows=new Map(peoplePlan(next,db).map(r=>[r.entryId,r]));for(const e of next.entries)e.personId=rows.get(e.id)?.status==='merge'?rows.get(e.id).personId:'';publishPeople(next,db);}
 else if(action==='reuse'){
   if(!current||current.deletedAt)throw Error('原项目不存在或已移入回收站');
   if(body.draftSignature){
     const preview=proposedReuse(db,current,body.year,t(body.standard));
     if(body.draftSignature!==preview.signature)throw Error('名单或档案已变化，请重新预览');
     next=preview.next;
   }else next=M.reuse(current,body.year,db.personnel);
   next.copiedFrom={projectId:current.id,year:current.year};
 }
 else if(action==='template'){if(!current||current.deletedAt)throw Error('请先打开有效年度项目');const template=Reuse.makeTemplate(current,{name:body.name,category:body.category||current.category,includeRoster:body.includeRoster!==false});db.fundsWorkbookTemplates.push(template);(db.operationLogs||=[]).push({id:uuid(),action:'资金年度项目：保存新模板',recordId:current.id,templateId:template.id,createdAt:now().toISOString()});return {template:{id:template.id,name:template.name,category:template.category,rosterCount:template.rosterSeed.length}};}
 else if(!current)throw Error('年度项目不存在');
 else if(current.deletedAt&&!['restore-project'].includes(action))throw Error('项目已移入回收站，请先恢复');
 else if(action==='standard'){next=Reuse.applyStandard(current,body).project;publishPeople(next,db);}
 else if(action==='save'){next=M.normalizeDraft(current,body.project);publishPeople(next,db);}
 else if(action==='import') {
  const fileRef=body.workbook?.fileRef;if(!sourceDirectory||!fileRef||!/^([a-f0-9]{64})\.(xlsx|xls)$/.test(fileRef.id))throw Error('原表来源不正确，请重新选择文件');
  const originalPath=require('node:path').join(sourceDirectory,fileRef.id);const bytes=await require('node:fs/promises').readFile(originalPath);if(require('node:crypto').createHash('sha256').update(bytes).digest('hex')!==body.workbook.fingerprint)throw Error('原表摘要不符，请重新选择文件');
  body.workbook.fileRef={id:fileRef.id,fileName:body.workbook.fileName,filePath:originalPath};
  const parsed=require('./funds-workbook-files').parseWorkbook(bytes,body.workbook.fileName);
  for(const source of body.workbook.sheets){const actual=parsed.sheets.find(s=>s.id===source.id);if(!actual)throw Error('工作表来源不正确');const seen=new Set(),contexts=new Map(actual.rows.map(row=>[row.row,row.groupContext]));source.rows=source.rows.map(row=>{if(!Number.isInteger(row.row)||row.row<1||row.row>actual.grid.length||seen.has(row.row))throw Error('原表行号不正确或重复');seen.add(row.row);return {...row,cells:actual.grid[row.row-1],groupContext:contexts.get(row.row)||''};});source.definition.sourceSheetName=actual.name;source.definition.sourceFileRef=fileRef.id;source.name=actual.name;}

  next=M.importRows(current,body.workbook,body.options).project;if(body.options?.useSourceLayout){next.template.sheets=body.workbook.sheets.map(s=>{const definition=M.sheet(s.definition),covered=next.entries.filter(e=>e.sources.some(source=>source.sheetId===s.id)).length;if(s.name===body.options.primarySheet||covered===next.entries.length)definition.filter.sourceSheetId='';return definition;});}publishPeople(next,db,{sync:true});}
 else if(action==='confirm'){
   const checked=clone(current),byId=new Map(checked.entries.map(e=>[e.id,e]));
   const comparison=projectReview(checked,db);
   if(comparison.matches.length&&(comparison.signature!==body.matchSignature||!t(body.matchReason))){
     throw Error('存在同年度重复项目，请重新核对并填写分批发放依据');
   }
   const nonBank=body.paymentChannel==='offline';
   if(nonBank&&!t(body.reason))throw Error('非银行登记需填写实际发放方式或历史来源');
   for(const row of peoplePlan(checked,db)){
     if(row.status!=='merge')byId.get(row.entryId).personId='';
     else if(!nonBank&&row.bankBlock)throw Error(row.name+'：'+row.bankBlock+'，请重新核对收款账户');
   }
   next=M.confirm(checked);
   Object.assign(next.snapshots.at(-1),{externalPayment:body.externalPayment===true,paymentChannel:nonBank?'offline':'bank',paymentNote:t(body.reason),salaryPeriod:checked.salaryPeriod,relatedProjects:comparison.matches.map(r=>r.projectId).filter((id,i,all)=>all.indexOf(id)===i),matchReason:t(body.matchReason)});
   publishPeople(next,db);
 }
 else if(action==='sync-residents') {if(revision(db.personnel||[])!==body.peopleRevision)fail('VERSION_CONFLICT','居民库已变化，请重新预览名单');if(list(body.createIds).length)await authorize({method:'POST',path:'/people',workspaceContext:body.workspaceContext});next=clone(current);const available=new Set(peoplePlan(next,db).filter(p=>p.status==='create').map(p=>p.entryId));if(list(body.createIds).some(id=>!available.has(id)))throw Error('待新增人员已变化，请重新预览');publishPeople(next,db,{createIds:body.createIds,sync:true});}
 else if(action==='link'){if(!t(body.reason))throw Error('人工关联需填写核对说明');next=clone(current);const e=next.entries.find(e=>e.id===body.entryId),person=list(db.personnel).find((p,i)=>personRecordId(p,i)===body.personId);if(!e||!person)throw Error('未找到居民或名单行');if(t(person.name)!==t(e.values.name)||t(e.values.idCard)&&Identity.normalize(person.id_card||person.idCard)!==Identity.normalize(e.values.idCard))throw Error('姓名或身份证不一致，请先核实原始资料');e.personId=body.personId;publishPeople(next,db,{sync:true});}
 else if(action==='results'){
   if(list(body.items).some(item=>item.bankTransactionId)){
     const known=new Set();
     for(const p of list(db.fundsWorkbookProjects))for(const e of list(p.entries))for(const a of list(e.attempts)){
       if(a.bankTransactionId)known.add(t(a.bankTransactionId));
     }
     for(const item of body.items){
       const tx=t(item.bankTransactionId);
       if(!tx||known.has(tx))throw Error('银行流水号缺失或已登记，请核对本次回单');
       known.add(tx);
     }
   }
   next=M.results(current,body.items,body.operationId);
   if(body.receiptName)next.audit.at(-1).receiptName=t(body.receiptName).slice(0,200);
   publishPeople(next,db);
 }
 else if(action==='correct'){const entry=current.entries.find(e=>e.id===body.entryId),person=list(db.personnel).find((p,i)=>personRecordId(p,i)===entry?.personId);if(entry&&['name','idCard'].some(key=>Object.hasOwn(body.changes||{},key)&&!M.blank(body.changes[key])&&(key==='name'?t(body.changes[key])!==t(entry.values[key]):Identity.normalize(body.changes[key])!==Identity.normalize(entry.values[key])))){if(!person||t(body.changes.name??entry.values.name)!==t(person.name)||Identity.normalize(body.changes.idCard??entry.values.idCard)!==Identity.normalize(person.id_card||person.idCard))throw Error('姓名或身份证更正需先核实同一居民档案，不能把已有发放记录转给其他人');}next=M.correct(current,body.entryId,body.changes,body.reason);publishPeople(next,db);}
 else if(action==='layout'){next=clone(current);const before=clone(next.template);if(!Array.isArray(body.sheets)||body.sheets.length!==current.template.sheets.length||new Set(body.sheets.map(s=>s.id)).size!==body.sheets.length)throw Error('版式保存不能新增或删除工作表');next.template.sheets=current.template.sheets.map(s=>{const incoming=body.sheets.find(x=>x.id===s.id);if(!incoming)throw Error('工作表已变化，请重新打开');return M.printSheet(s,incoming);});next.corrections.push({id:uuid(),type:'layout',reason:t(body.reason)||'调整打印版式',before,after:clone(next.template),at:now().toISOString()});}
 else if(action==='resident-review'&&body.adoptAccount===true){
   if(current.snapshots.length)throw Error('已报送名单请使用更正入口');
   const row=peoplePlan(current,db).find(r=>r.entryId===body.entryId);
   if(!row?.suggestedCard||row.signature!==body.signature)throw Error('收款账户已变化，请重新核对');
   next=clone(current);
   const entry=next.entries.find(e=>e.id===body.entryId);
   next.audit.push({action:'采用档案收款账户',entryId:entry.id,at:now().toISOString(),
     previousTail:t(entry.values.bankCard).slice(-4),newTail:row.suggestedCard.slice(-4)});
   Object.assign(entry.values,{bankCard:row.suggestedCard,bankName:row.suggestedBank});
   for(const local of Object.values(entry.localValues||{}))for(const key of ['bankCard','bankName'])if(Object.hasOwn(local,key))local[key]=entry.values[key];
   if(next.residentReviews)delete next.residentReviews[entry.id];
 }
 else if(action==='resident-review'){if(!t(body.reason))throw Error('请填写核对说明');next=clone(current);const row=peoplePlan(next,db).find(r=>r.entryId===body.entryId);if(!row||row.status!=='merge'||row.signature!==body.signature)throw Error('居民关联已变化，请重新核实');(next.residentReviews||={})[row.entryId]={signature:row.signature,differences:row.differences,reason:t(body.reason),at:now().toISOString()};}
 else if(action==='control-review')next=M.reviewControl(current,body.sheetId,Number(body.index),body.reason);
 else if(action==='source-review'){next=M.resolveSource(current,body.sourceId,body);publishPeople(next,db,{sync:true});}
 else if(action==='difference'){next=M.resolveDifference(current,body.differenceId,body.adopt===true);publishPeople(next,db);}
 else if(['recycle','restore'].includes(action)){await authorize({method:'DELETE',path:'/funds-workbooks',workspaceContext:body.workspaceContext});next=M.recycle(current,body.kind,body.targetId,body.reason,action==='restore',body.sheetId);}
 else if(action==='restore-project'){next=clone(current);delete next.deletedAt;next.audit.push({action:'恢复项目',reason:t(body.reason)||'恢复年度资料',at:now().toISOString()});}
 else throw Error('未知年度项目操作');
 if(next?.category==='salary'&&['create','copy','reuse'].includes(action)){
   const period=t(body.salaryPeriod)||(action==='reuse'&&current.salaryPeriod)||'year';
   if(!/^(year|Q[1-4]|[1-9]|1[0-2])$/.test(period))throw Error('工资期间无效');
   next.salaryPeriod=period;
   next.period=next.year+'年'+(period==='year'?'全年':period.startsWith('Q')?'第'+period[1]+'季度':period+'月');
 }
 if(!next)throw Error('年度项目未保存');next.revision=(next.id===current?.id?current.revision:0)+1;next.updatedAt=now().toISOString();next.audit.push({id:uuid(),action,at:next.updatedAt,reason:t(body.reason)});
 if(index>=0&&next.id===current.id)db.fundsWorkbookProjects[index]=next;else db.fundsWorkbookProjects.push(next);
 if(action==='reuse'&&body.draftSignature){
   (db.operationLogs||=[]).push({id:uuid(),action:'资金年度项目：确认 AI 沿用草稿',recordId:next.id,sourceId:current.id,createdAt:next.updatedAt});
   return {project:clone(next)};
 }
 const L=require('./funds-resident-linker'),beforeLink=clone(db),residentLinks=L.reconcile(db,{projectId:next.id,uuid,now:now()});if(residentLinks.stats.changed)await L.authorizeChanges(beforeLink,db,authorize,body.workspaceContext);if(residentLinks.stats.createdPeople||residentLinks.stats.createdHouseholds){if(typeof createBackup!=='function'||(await createBackup())?.ok!==true)fail('BACKUP_UNAVAILABLE','自动建档前备份失败，本次资料未写入');}
 (db.operationLogs||=[]).push({id:uuid(),action:'资金年度项目：'+action,recordId:next.id,createdAt:next.updatedAt});return {project:clone(next),residentLinks};
}
module.exports={readFunds,mutateFunds,peoplePlan,publishPeople,recordWorkbookPrint};
