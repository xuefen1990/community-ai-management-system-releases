'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual:same}=require('node:util');
const Identity=require('../shared/chinese-identity-card'),Match=require('../shared/funds-resident-identity'),Fee=require('../shared/contract-fee-model'),WB=require('../shared/funds-workbook-model');
const Accounts=require('../shared/funds-payment-accounts');
const {personRecordId,derivedId}=require('./foundation-data-model');
const list=v=>Array.isArray(v)?v:[],text=Match.text,clone=structuredClone;
const key=(...v)=>JSON.stringify(v.map(text)),hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex'),present=v=>v!==null&&v!==undefined&&(typeof v!=='string'||v.trim()!=='');
const sourceCollections=['fundsWorkbookProjects','disbursementBatches','contractFeeBatches','contractFeeDistributionPlans','farmlandSubsidyLedgers'];
function fingerprint(db){return hash(['personnel','households','fundsResidentLinks','contractFeeDistributionBatches',...sourceCollections].map(key=>list(db[key])));}
function descriptors(db,{before,historyOnly=false,projectId}={}){
 const rows=[],distribution=new Map(list(db.contractFeeDistributionBatches).map(b=>[b.id,b])),knownLinks=new Set(list(db.fundsResidentLinks).map(l=>l.sourceKey));
 function add(collection,b,row,v){
  if(b.isTest||row.active===false||!text(row.id))return;
  const attempts=list(v.attempts),hasOutcome=attempts.length>0;
  if(historyOnly&&!hasOutcome&&!knownLinks.has(key(collection,b.id,row.id))&&!knownLinks.has(key(collection,b.id,v.groupId,row.id)))return;
  if((b.recycleInfo||b.deletedAt||row.recycleInfo)&&!hasOutcome)return;
  const accountBusiness={category:collection==='farmlandSubsidyLedgers'?'subsidy':b.category||b.templateKey||(collection==='contractFeeDistributionPlans'||collection==='contractFeeBatches'?'contract':''),categoryName:v.categoryName};
  rows.push({...v,accountBusiness,collection,batch:b,raw:row,attempts,sourceKey:v.groupId?key(collection,b.id,v.groupId,row.id):key(collection,b.id,row.id),legacySourceKey:key(collection,b.id,row.id),rowId:row.id});
 }
 function changed(collection,b){if(projectId&&b.id!==projectId)return false;return !before||!same(list(before[collection]).find(p=>p.id===b.id),b);}
 for(const p of list(db.fundsWorkbookProjects).filter(p=>changed('fundsWorkbookProjects',p)))for(const e of list(p.entries)){
  const v=e.values||{};add('fundsWorkbookProjects',p,e,{values:v,headName:text(v.householderName)||text(v.name),recipientName:text(v.recipientName)||text(v.name),household:['household','parcel'].includes(p.unit),explicitHeadId:e.householdPersonId,explicitRecipientId:e.personId,projectId:p.id,projectName:p.name,categoryName:p.template?.name||p.name,year:p.year,unit:p.unit,amountCents:e.amountCents,paidCents:WB.paid(e),paymentStatus:WB.paymentStatus(e),attempts:e.attempts,sources:e.sources,mutable:true});
 }
 for(const collection of ['disbursementBatches','contractFeeBatches'])for(const b of list(db[collection]).filter(b=>changed(collection,b))){
  const source=distribution.get(b.contractFeeDistributionBatchId);if(source?.voidedAt)continue;
  for(const row of list(b.items)){
   const g=list(source?.groups).find(g=>list(g.items).some(i=>i.id===row.contractFeeSourceItemId)),original=list(g?.items).find(i=>i.id===row.contractFeeSourceItemId);
   const explicit=list(row.paymentAttempts||row.attempts),status=text(row.paymentStatus)||(b.status==='completed'?'paid':'pending'),amount=Number(row.amountCents??row.finalAmountCents??0),attempts=explicit.length?explicit:!['pending','unpaid',''].includes(status)?[{id:'legacy-result',status,amountCents:amount,date:row.paidAt||b.completedAt||b.batchDate||'',bankCard:row.bankCard,reason:row.paymentNote||''}]:[];
   const paid=explicit.length?attempts.reduce((n,a)=>n+(a.status==='paid'?Number(a.amountCents||0):['returned','refunded'].includes(a.status)?-Number(a.amountCents||0):0),0):status==='paid'?amount:0;
   const v={...row,businessGroupName:row.businessGroupName||g?.groupName||row.groupName};
   add(collection,b,row,{values:v,headName:text(original?.householderName||row.householderName||row.customData?.户主姓名||row.name),recipientName:text(row.name),household:!!original||!!row.householderName||collection==='contractFeeBatches'||['contract_fee','subsidy'].includes(b.templateKey),explicitHeadId:original?.householdPersonId||row.householdPersonId,explicitRecipientId:row.personId,householdSourceId:original?.householdId||row.householdId,projectId:source?.planId||b.id,projectName:b.title||b.workItem||b.name||b.categoryName,categoryName:b.categoryName||'资金发放',year:text(b.year||b.period||b.batchDate).slice(0,4),amountCents:amount,paidCents:Math.max(0,paid),paymentStatus:status,attempts,sources:[],mutable:true});
  }
 }
 for(const p of list(db.contractFeeDistributionPlans).filter(p=>changed('contractFeeDistributionPlans',p)))for(const g of list(p.groups))for(const row of list(g.items))add('contractFeeDistributionPlans',p,row,{groupId:g.id,values:{...row,businessGroupName:g.groupName,quantity:g.allocationType==='acreage'?row.acreage:row.population},headName:text(row.householderName||row.name),recipientName:text(row.recipientName||row.name),household:true,explicitHeadId:row.householdPersonId,explicitRecipientId:row.recipientPersonId||row.personId,householdSourceId:row.householdId,projectId:p.id,projectName:p.projectName||p.parcelName,categoryName:'承包费',year:p.year,amountCents:Number(row.finalAmountCents||row.fixedAmountCents||0),paidCents:0,paymentStatus:'pending',attempts:[],sources:[],mutable:false});
 for(const p of list(db.farmlandSubsidyLedgers).filter(p=>changed('farmlandSubsidyLedgers',p)))for(const row of list(p.records))add('farmlandSubsidyLedgers',p,row,{values:{...row,businessGroupName:row.businessGroupName||row.groupName,quantity:row.eligibleArea},headName:row.name,recipientName:row.name,household:row.category!=='village_cadre',explicitRecipientId:row.personId,projectId:p.id,projectName:p.name||`${p.year}年地力保护补贴`,categoryName:'地力保护补贴',year:p.year,amountCents:Number(row.amountCents||0),paidCents:0,paymentStatus:'pending',attempts:[],sources:[],mutable:false});
 return rows;
}
function upsert(rows,value,predicate=r=>r.id===value.id){value=JSON.parse(JSON.stringify(value));const at=rows.findIndex(predicate);if(at<0){rows.push(value);return true;}if(!same(rows[at],value)){rows[at]=value;return true;}return false;}
function sourceIdentities(source, resolver, { old, alias, review } = {}) {
 const cached = (id, name) => id && resolver.match({ personId: id, name }).status === 'matched' ? id : '';
 const recipient = { ...source.values, name: source.recipientName,
  personId: review?.recipientId || source.explicitRecipientId || cached(old?.recipientPersonId, source.recipientName) };
 const headId = review?.headId || source.explicitHeadId || cached(old?.headPersonId, source.headName) || alias?.headPersonId;
 const distinct = source.headName !== source.recipientName || Boolean(headId && recipient.personId && headId !== recipient.personId);
 const head = distinct ? { name: source.headName, businessGroupName: source.values.businessGroupName || source.values.groupName, personId: headId }
  : { ...recipient, personId: headId || recipient.personId };
 return { head, recipient, distinct };
}

function pendingSource(db, sourceKey) {
 const entry = list(db.fundsResidentLinks).find(link => link.sourceKey === sourceKey && link.status === 'pending');
 const source = entry && descriptors(db).find(item => item.sourceKey === sourceKey);
 if (!source) require('./foundation-data-model').fail('VERSION_CONFLICT', '这条关联已处理或来源已变化，请重新检查');
 return { entry, source };
}

function reviewPendingSource(db, sourceKey) {
 const { entry, source } = pendingSource(db, sourceKey);
 const people = list(db.personnel);
 const ids = new Map(people.map((person, index) => [person, personRecordId(person, index)]));
 const resolver = Match.resolver(people, person => ids.get(person));
 const { head, recipient, distinct } = sourceIdentities(source, resolver, { old: entry });
 const tail = value => text(value).length >= 4 ? text(value).slice(-4) : '';
 const target = (key, label, values) => {
  const match = resolver.match(values);
  return { key, label, name: values.name, status: match.status, reason: match.reason,
   candidates: (match.candidates || []).filter(({ personId }) => resolver.match({ ...values, personId }).status === 'matched')
    .map(({ person, personId }) => ({ id: personId, name: Match.name(person), groups: [...Match.groups(person)],
     idTail: tail(Match.identity(person)), accountTails: [...Match.accounts(person)].map(tail).filter(Boolean) })) };
 };
 return { fingerprint: fingerprint(db), entry, amountCents: source.amountCents,
  accountTail: tail(source.values.bankCard), sourceRow: source.values.sourceRowNumber,
  targets: distinct ? [target('headId', '受益户主', head), target('recipientId', '实际收款人', recipient)] : [target('headId', '收款人', head)] };
}

function resolvePendingSource(db, body, options) {
 const context = reviewPendingSource(db, body.sourceKey);
 const { fail } = require('./foundation-data-model');
 if (context.fingerprint !== body.fingerprint) fail('VERSION_CONFLICT', '居民或发放资料已变化，请重新打开待核对记录');
 const reason = text(body.reason);
 if (!reason || reason.length > 200) fail('INVALID_INPUT', '请填写 200 字以内的关联依据');
 const review = { reason, at: options.now.toISOString() };
 for (const target of context.targets.filter(item => item.status === 'manual')) {
  const id = text(body[target.key]);
  if (!target.candidates.some(person => person.id === id)) fail('INVALID_INPUT', '请选择符合原表身份信息的居民档案');
  review[target.key] = id;
 }
 const result = reconcile(db, { ...options, sourceKey: body.sourceKey, review });
 if (result.stats.linked !== 1) fail('VERSION_CONFLICT', '关联条件已变化，请重新检查');
 return result;
}
function reconcile(db,options={}){
 const now=options.now||new Date(),stamp=now.toISOString(),uuid=options.uuid||randomUUID,people=db.personnel||=[],households=db.households||[],links=db.fundsResidentLinks||=[],ids=new Map(people.map((p,i)=>[p,personRecordId(p,i)])),resolver=Match.resolver(people,p=>ids.get(p)||p.id),byLink=new Map(links.map(l=>[l.sourceKey,l]));
 const revised=new Set();const stats={processed:0,createdPeople:0,createdHouseholds:0,linked:0,pending:0,changed:0},issues=[];
 const getId=p=>ids.get(p)||p.id;
 function fill(p,values,source){
  const before=clone(p);if(!p.id)p.id=getId(p);const put=(key,value,aliases=[])=>{if(present(value)&&![p[key],...aliases.map(k=>p[k])].some(present))p[key]=value;};
  put('name',values.name);const profile=Identity.validate(values.idCard);if(profile.valid){put('id_card',profile.normalized,['idCard']);put('birth_date',profile.birthDate,['birthDate']);put('gender',profile.gender);if(p.identityStatus==='待补充')p.identityStatus='已登记证件';}
  for(const [k,a]of [['registeredGroup','registered_group'],['residentialCommunity','residential_community']])put(k,values[k],[a]);
  const phone=require('../shared/resident-location').phone(values.phone);if(phone&&!require('../shared/resident-location').residentPhone(p))p.phone=phone;
  const group=text(values.businessGroupName||values.groupName);if(group){p.fundsSourceGroups=[...new Set([...list(p.fundsSourceGroups),group])];put('businessGroupName',group);}
  const card=source.batch.residentSyncDecisions?.[source.rowId]?.bankCardDecision==='once'?'':Fee.normalizeBankCard(values.bankCard);if(card){let account=Fee.bankAccounts(p).find(a=>Fee.normalizeBankCard(a.cardNumber)===card);if(!account){if(Fee.defaultBankCard(p))Fee.addBankAccount(p,{cardNumber:card,bankName:values.bankName,accountName:values.name},{source:'funds-auto-link',now});else Fee.setDefaultBankCard(p,card,{source:'funds-auto-link',now});account=Fee.bankAccounts(p).find(a=>Fee.normalizeBankCard(a.cardNumber)===card);}if(account&&!present(account.bankName)&&present(values.bankName))account.bankName=text(values.bankName);if(account){if(!Array.isArray(p.bankAccounts)){p.bankAccounts=Fee.bankAccounts(p).map(a=>({...a}));account=p.bankAccounts.find(a=>Fee.normalizeBankCard(a.cardNumber)===card);}Accounts.remember(account,p,source.accountBusiness);}if(Fee.defaultBankCard(p)===card)put('bank_name',values.bankName,['bankName']);}
  if(!same(before,p)){p.updated_at=stamp;stats.changed++;resolver.register(p);}
  return p;
 }
 function canFillAccount(source){
  if(source.batch.status&&!['draft','prepared','correcting'].includes(source.batch.status)||source.attempts.length||source.batch.snapshots?.length)return false;
  if(source.mutable)return true;
  if(source.collection!=='contractFeeDistributionPlans'||source.batch.allocationMeta?.components?.length)return false;
  return !Fee.workspacePolicy.locked(db,source.batch.id,source.groupId)&&!Fee.contractFeeSourceUsers(db.contractFeeDistributionPlans,source.batch.id,source.groupId,'',db.contractFeeDistributionBatches).length;
 }
 function resolve(values,source){const found=resolver.match(values);if(found.status==='manual')return found;let p=found.person;if(!p){p={id:uuid(),name:values.name,identityStatus:Identity.validate(values.idCard).valid?'已登记证件':'待补充',registry_type:'待核实',registry_status:'待完善',include_in_pop:false,created_at:stamp};people.push(p);ids.set(p,p.id);resolver.register(p);stats.createdPeople++;stats.changed++;}fill(p,values,source);return {status:'matched',person:p,personId:getId(p)};}
 function household(head,source,old){
  if(!source.household)return null;
  const no=text(head.household_id||head.householdNo),known=households.find(h=>head.householdId&&h.id===head.householdId||old?.householdId&&h.id===old.householdId||no&&text(h.householdNo||h.household_no||h.household_id)===no);
  if(known)return known;
  const id=no?head.householdId||derivedId('household',no):uuid();let serial=households.length+1,number=no||`资金临时户-${String(serial).padStart(4,'0')}`;while(!no&&households.some(h=>h.householdNo===number))number=`资金临时户-${String(++serial).padStart(4,'0')}`;
  const h={id,householdNo:number,headPersonId:getId(head),identityStatus:no?'已有户号':'待核实',isProvisional:!no,createdAt:stamp,sourceType:'funds-auto-link'};households.push(h);
  if(!no){head.householdId=id;head.household_id=head.householdNo=number;head.relation_to_head='户主';}
  stats.createdHouseholds++;stats.changed++;return h;
 }
 function publish(p,s,role,h){
  const sourceId=`funds-auto:${s.sourceKey}`,agency=role==='recipient',sourceStamp=s.batch.updatedAt||s.batch.updated_at||s.batch.createdAt||'',group=text(s.values.businessGroupName||s.values.groupName);
  const part={id:sourceId,sourceType:s.collection==='fundsWorkbookProjects'?'funds_workbook':'disbursement',projectId:s.projectId,batchId:s.batch.id,entryId:s.rowId,recordId:s.rowId,...(s.groupId?{groupId:s.groupId}:{}),projectName:s.projectName,category:s.categoryName,year:s.year,businessGroupName:group,quantity:s.values.quantity,householdPopulation:s.values.householdPopulation,amountCents:agency?0:s.amountCents,paidCents:agency?0:s.paidCents,receivedAmountCents:agency?s.paidCents:undefined,relationshipRole:role,householdId:h?.id,status:s.paymentStatus,sources:clone(s.sources||[]),updatedAt:sourceStamp};
  if(s.collection==='fundsWorkbookProjects')part.unitPrice=s.values.unitPrice;
  p.fundsParticipation||=[];const existing=p.fundsParticipation.find(r=>r.projectId===s.projectId&&(r.entryId||r.recordId)===s.rowId&&(!r.batchId||r.batchId===s.batch.id)&&(!s.groupId||r.groupId===s.groupId||!r.groupId&&r.businessGroupName===group));if(existing){
    part.id=existing.id;
    if(s.collection==='fundsWorkbookProjects'){
      part.unit=existing.unit;
      // Only merge the redundant participation projection, never payment attempts.
      const filtered=p.fundsParticipation.filter(r=>r===existing||r.projectId!==s.projectId||
        (r.entryId||r.recordId)!==s.rowId||Boolean(r.batchId&&r.batchId!==s.batch.id));
      if(filtered.length!==p.fundsParticipation.length){p.fundsParticipation=filtered;stats.changed++;}
    }
  }if(upsert(p.fundsParticipation,part,r=>r.id===part.id))stats.changed++;
  if(s.attempts.length){
   const attempts=s.attempts.map((a,i)=>({...clone(a),id:a.id||a.operationId||`${s.sourceKey}:${i}`,bankCard:Fee.normalizeBankCard(s.collection==='fundsWorkbookProjects'?a.bankCard:a.bankCard||s.values.bankCard)})),lastPaid=attempts.filter(a=>a.status==='paid').at(-1);
   const record={id:sourceId,sourceType:part.sourceType,collection:s.collection,projectId:s.projectId,batchId:s.batch.id,recordId:s.rowId,categoryName:s.categoryName,workItem:s.values.workItem||s.values.originalData?.['用工事项']||s.projectName,projectName:s.projectName,year:s.year,batchDate:lastPaid?.date||'',bankCard:Fee.normalizeBankCard(lastPaid?lastPaid.bankCard:s.values.bankCard),bankName:(lastPaid?lastPaid.bankName:s.values.bankName)||'',paymentStatus:s.paymentStatus,amountCents:agency?0:s.paidCents,receivedAmountCents:agency?s.paidCents:undefined,relationshipRole:role,householdId:h?.id,householderName:s.headName,recipientName:s.recipientName,businessGroupName:group,quantity:s.values.quantity,householdPopulation:s.values.householdPopulation,paymentAttempts:attempts,aggregationKey:s.sourceKey,
    period:s.batch.period,workDate:s.values.workDate||s.values.originalData?.['用工日期'],role:s.values.role,responsibilityArea:s.values.responsibilityArea,unitPrice:s.values.unitPrice??(present(s.values.unitPriceCents)?Fee.centsToYuan(s.values.unitPriceCents):undefined),remark:s.values.remark||s.values.originalData?.['备注'],
    fileName:s.batch.importSource?.fileName||s.sources?.[0]?.fileName,sheetName:s.values.sourceSheetName||s.batch.importSource?.sheetName||s.sources?.[0]?.sheetName,sourceRowNumber:s.values.sourceRowNumber||s.sources?.[0]?.row};
   p.disbursementHistory||=[];if(upsert(p.disbursementHistory,record,r=>r.batchId===s.batch.id&&r.recordId===s.rowId))stats.changed++;
   if(h&&!agency){h.disbursementHistory||=[];if(upsert(h.disbursementHistory,record,r=>r.aggregationKey===s.sourceKey))stats.changed++;}
  }
  p.importSources||=[];if(!p.importSources.some(r=>r.id===sourceId)){p.importSources.push({id:sourceId,sourceType:part.sourceType,batchId:s.batch.id,recordId:s.rowId,projectId:s.projectId,recordSummary:s.projectName,businessGroupName:group,relationshipRole:role,importedAt:stamp});stats.changed++;}
 }
 if(options.before){for(const collection of ['disbursementBatches','contractFeeBatches'])for(const b of list(db[collection])){if(b.isTest||same(list(options.before[collection]).find(p=>p.id===b.id),b))continue;const previous=list(options.before[collection]).find(p=>p.id===b.id);for(const row of list(b.items)){const old=list(previous?.items).find(r=>r.id===row.id),status=text(row.paymentStatus)||(b.status==='completed'?'paid':'pending'),oldStatus=text(old?.paymentStatus)||(previous?.status==='completed'?'paid':'pending');if(!['paid','failed','returned'].includes(status)||old&&status===oldStatus)continue;const event=(r,s,id)=>({id,status:s,amountCents:s==='failed'?0:Number(r.amountCents||r.finalAmountCents||0),date:s==='paid'?text(r.paidAt):'',at:stamp,bankCard:Fee.normalizeBankCard(r.bankCard),reason:text(r.paymentNote)});const attempts=clone(list(old?.paymentAttempts));if(!attempts.length&&old&&['paid','failed','returned'].includes(oldStatus))attempts.push(event(old,oldStatus,'legacy-result'));attempts.push(event(row,status,uuid()));row.paymentAttempts=attempts;stats.changed++;}}}
 for(const s of descriptors(db,options)){
  if(options.sourceKey && options.sourceKey !== s.sourceKey)continue;
  stats.processed++;const legacy=byLink.get(s.legacySourceKey),old=byLink.get(s.sourceKey)||(legacy&&(!s.groupId||legacy.groupName===(s.values.businessGroupName||s.values.groupName)||!legacy.groupName&&list(s.batch.groups).flatMap(g=>list(g.items)).filter(r=>r.id===s.rowId).length===1)?legacy:null);
  const alias= s.householdSourceId&&links.find(l=>l.projectId===s.projectId&&l.householdSourceId===s.householdSourceId&&l.name===s.headName&&(!s.groupId||l.groupName===s.values.businessGroupName)&&l.status==='linked');
  const manualReview=options.review||old?.manualReview;
  const { head: headValues, recipient: recipientValues, distinct }=sourceIdentities(s,resolver,{old,alias,review:manualReview});
  const preHead=resolver.match(headValues),preRecipient=distinct?resolver.match(recipientValues):preHead;let head=preHead,recipient=preRecipient;
  if(preHead.status!=='manual'&&preRecipient.status!=='manual'){head=resolve(headValues,s);recipient=distinct?resolve(recipientValues,s):head;}
  if(head.status==='manual'||recipient.status==='manual'){
   const reason=[head,recipient].filter(r=>r.status==='manual').map(r=>r.reason).join('；'),entry={id:old?.id||uuid(),sourceKey:s.sourceKey,collection:s.collection,batchId:s.batch.id,rowId:s.rowId,...(s.groupId?{groupId:s.groupId}:{}),projectId:s.projectId,projectName:s.projectName,year:s.year,name:s.headName,groupName:s.values.businessGroupName||s.values.groupName,status:'pending',reason,headPersonId:old?.headPersonId||'',recipientPersonId:old?.recipientPersonId||''};
   if(upsert(links,entry,r=>r.sourceKey===s.sourceKey||Boolean(old&&r.id===old.id)))stats.changed++;issues.push(entry);stats.pending++;continue;
  }
  const h=household(head.person,s,old),entry={id:old?.id||uuid(),sourceKey:s.sourceKey,collection:s.collection,batchId:s.batch.id,rowId:s.rowId,...(s.groupId?{groupId:s.groupId}:{}),projectId:s.projectId,projectName:s.projectName,year:s.year,name:s.headName,groupName:s.values.businessGroupName||s.values.groupName,status:'linked',headPersonId:head.personId,recipientPersonId:recipient.personId,householdId:h?.id||'',householdSourceId:s.householdSourceId||''};
  if(manualReview)entry.manualReview=manualReview;
  if(s.mutable&&s.raw.personId!==recipient.personId){s.raw.personId=recipient.personId;if(s.collection==='fundsWorkbookProjects'&&!revised.has(s.batch.id)){s.batch.revision=Number(s.batch.revision||0)+1;revised.add(s.batch.id);}stats.changed++;}
  const selectedAccount=Accounts.select(recipient.person,s.accountBusiness);
  if(!text(s.values.bankCard)&&selectedAccount.cardNumber&&canFillAccount(s)){
    const target=s.collection==='fundsWorkbookProjects'?s.raw.values:s.raw;
    target.bankCard=selectedAccount.cardNumber;if(!text(target.bankName))target.bankName=selectedAccount.account.bankName||'';
    if(s.collection==='fundsWorkbookProjects'&&!revised.has(s.batch.id)){s.batch.revision=Number(s.batch.revision||0)+1;revised.add(s.batch.id);}
    s.values.bankCard=target.bankCard;s.values.bankName=target.bankName;fill(recipient.person,s.values,s);stats.changed++;
  }
  entry.paymentAccountStatus=text(s.values.bankCard)?'provided':selectedAccount.status;entry.paymentAccountLabel=selectedAccount.label;entry.paymentAccountNote=text(s.values.bankCard)?'':selectedAccount.message;
  if(upsert(links,entry,r=>r.sourceKey===s.sourceKey||Boolean(old&&r.id===old.id)))stats.changed++;byLink.set(s.sourceKey,entry);if(s.groupId&&old?.sourceKey===s.legacySourceKey)byLink.delete(s.legacySourceKey);
  publish(head.person,s,distinct?'beneficiary':'self',h);if(distinct)publish(recipient.person,s,'recipient',h);stats.linked++;
 }
 if(stats.changed){db.personnel=people;db.households=households;db.fundsResidentLinks=links;}
 return {stats,issues};
}
async function authorizeChanges(before,after,authorize,workspaceContext){
 const old=new Map(list(before.personnel).map((p,i)=>[personRecordId(p,i),p])),added=list(after.personnel).some((p,i)=>!old.has(personRecordId(p,i))),edited=list(after.personnel).some((p,i)=>old.has(personRecordId(p,i))&&!same(p,old.get(personRecordId(p,i)))),newHousehold=list(after.households).some(h=>!list(before.households).some(old=>old.id===h.id));
 await authorize({method:'GET',path:'/people',workspaceContext});if(added||newHousehold)await authorize({method:'POST',path:'/people',workspaceContext});if(edited||!same(before.households,after.households))await authorize({method:'PATCH',path:'/people',workspaceContext});
}
function pendingIssues(db){const active=new Set(descriptors(db).map(s=>s.sourceKey));return list(db.fundsResidentLinks).filter(l=>l.status==='pending'&&active.has(l.sourceKey));}
module.exports={reconcile,descriptors,fingerprint,authorizeChanges,sourceCollections,pendingIssues,reviewPendingSource,resolvePendingSource};
