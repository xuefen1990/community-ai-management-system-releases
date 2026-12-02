'use strict';
const {buildPersonnelView,findPersonRecord,revision,fail}=require('./foundation-data-model');
const list=v=>Array.isArray(v)?v:[];
const text=v=>String(v??'').trim();
function householdNumber(value){const number=text(value);if(!number||number.length>80||/[\x00-\x1f]/.test(number))fail('INVALID_INPUT','请填写有效户号');return number;}
function mutateHouseholdTransaction(db,method,path,body,{uuid,now}){
 const match=path.match(/^\/households\/([^/]+)(\/split)?$/);if(!match||!(method==='PATCH'&&!match[2]||method==='POST'&&match[2]))return null;
 const id=decodeURIComponent(match[1]),operation=text(body.operationUuid),fingerprint=revision({...body,operationUuid:undefined});
 if(operation){const prior=list(db.foundationHouseholdOperations).find(item=>item.id===operation);if(prior){if(prior.fingerprint!==fingerprint||prior.path!==path)fail('INVALID_INPUT','操作编号已被其他请求使用');return {...structuredClone(prior.result),replayed:true};}}
 const view=buildPersonnelView(db),household=view.households.find(h=>text(h.id)===id);if(!household)fail('NOT_FOUND','原家庭档案已不存在');
 if(body.baseVersion!==household.version)fail('VERSION_CONFLICT','家庭档案已变化，请刷新后重试');
 const members=view.people.filter(p=>text(p.householdId)===id),oldNo=household.householdNo;
 const nextNo=householdNumber(match[2]?body.newHousehold?.householdNo:body.changes?.householdNo);
 if(match[2]&&nextNo===oldNo)fail('INVALID_INPUT','新户号不能与原户号相同');
 if(view.households.some(h=>text(h.id)!==id&&text(h.householdNo)===nextNo))fail('DUPLICATE_HOUSEHOLD','该户号已属于其他家庭，请重新填写');
 const records=db.households||=[];let original=records.find(h=>text(h.id)===id||text(h.householdNo??h.household_no??h.household_id)===oldNo);
 if(!original){original={...household};delete original.version;records.push(original);}
 original.id ||= id;
 const stamp=now().toISOString();
 const assign=(person,no,householdId)=>{const record=findPersonRecord(db,person.id)?.record;if(!record)fail('VERSION_CONFLICT','居民档案已变化');record.household_id=record.householdNo=no;record.householdId=householdId;record.updated_at=stamp;};
 let result;
 if(!match[2]){
  if(body.baseValues?.householdNo!==oldNo)fail('VERSION_CONFLICT','原户号已变化，请刷新后重试');
  original.householdNo=original.household_no=nextNo;original.updatedAt=stamp;
  members.forEach(person=>assign(person,nextNo,id));
  result={household:buildPersonnelView(db).households.find(h=>text(h.id)===id),recordIds:members.map(p=>p.id)};
 }else{
  const versions=new Map(list(body.members).map(p=>[text(p.id),p.version]));
  if(versions.size!==members.length||members.some(p=>versions.get(text(p.id))!==p.version))fail('VERSION_CONFLICT','整户成员或资料已变化，请刷新后重新分户');
  const selected=list(body.selectedPersonIds).map(text),ids=new Set(selected);
  if(ids.size!==selected.length||!ids.size||ids.size>=members.length||selected.some(id=>!members.some(p=>text(p.id)===id)))fail('INVALID_INPUT','请选择本户部分成员进行分户');
  const newHead=text(body.newHeadPersonId),oldHead=text(body.originalHeadPersonId);
  if(!ids.has(newHead)||!members.some(p=>text(p.id)===oldHead&&!ids.has(oldHead)))fail('INVALID_INPUT','请核对原户和新户户主，原户户主须留在原户');
  const newId=uuid();const created={id:newId,householdNo:nextNo,household_no:nextNo,headPersonId:newHead,createdAt:stamp,splitFromHouseholdId:id};records.push(created);
  original.headPersonId=oldHead;original.updatedAt=stamp;
  for(const person of members){const moved=ids.has(text(person.id));assign(person,moved?nextNo:oldNo,moved?newId:id);if(text(person.id)===(moved?newHead:oldHead)){const record=findPersonRecord(db,person.id).record;record.relationToHead=record.relation_to_head='户主';}}
  if(body.keepLinked){const groups=db.householdGroups||=[];let group=groups.find(g=>list(g.members).some(m=>text(m.householdId)===id)||list(g.memberHouseholdIds||g.householdIds).map(text).includes(id));if(!group){group={id:uuid(),mainHouseholdId:id,members:[{id:uuid(),householdId:id}],createdAt:stamp};groups.push(group);}if(!Array.isArray(group.members))group.members=list(group.memberHouseholdIds||group.householdIds).map(h=>({id:uuid(),householdId:h}));group.members.push({id:uuid(),householdId:newId});group.updatedAt=stamp;}
  const after=buildPersonnelView(db);result={household:after.households.find(h=>text(h.id)===id),newHousehold:after.households.find(h=>text(h.id)===newId),movedCount:ids.size,recordIds:members.map(p=>p.id)};
 }
 if(operation)(db.foundationHouseholdOperations||=[]).push({id:operation,path,fingerprint,result:structuredClone(result),createdAt:stamp});
 return result;
}
module.exports={mutateHouseholdTransaction};
