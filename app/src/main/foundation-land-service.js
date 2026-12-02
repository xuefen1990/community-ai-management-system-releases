'use strict';
// Local/LAN land transactions. Original holders and transfer recipients are
// separate; no UI round trip may overwrite an older parcel or its history.
const { domainRows, mutateDomain } = require('./foundation-domains');
const { checkVersion, revision, fail } = require('./foundation-data-model');
const { documentRows } = require('./foundation-document-service');
const list = value => Array.isArray(value) ? value : [];
const text = value => String(value ?? '').trim();
const fields = new Set(['parcelNo','name','parcelType','areaSquareMeterX100','contractStart','contractEnd','east','south','west','north','remarks','customFields','holders','groupMode','villageGroupId']);
function parcelById(db, id) {
  const row = domainRows(db, '/land-parcels').find(row => String(row.id) === String(id));
  if (!row) fail('NOT_FOUND', '地块不存在，请刷新后重试');
  return row;
}
function linked(document, parcel) { return document.storageArea !== 'trash' && document.storage_area !== 'trash' && !document.is_trash && !document.deleted_at && document.file_category !== 'TRASH' && list(document.links).some(link => link.targetType === 'land_parcel' && (String(link.landParcelId || '') === String(parcel.id) || !link.landParcelId && link.landParcelNo === parcel.parcelNo)); }
function readLand(db, path, personnel) {
  if (path === '/land-parcels/context/people') return { items: personnel.people.map(p => ({ id:p.id, name:p.name, idCard:p.idCard, villageGroupId:p.villageGroupId, villageGroupName:p.villageGroupName })) };
  if (path === '/land-parcels/context/village-groups') return { items: personnel.villageGroups };
  if (path === '/land-parcels/attachments') {
    const parcels = domainRows(db, '/land-parcels');
    return { items: documentRows(db).filter(doc => parcels.some(parcel => linked(doc, parcel))).map(doc => { const {sourcePath,...safe}=doc; return safe; }) };
  }
  const match = path.match(/^\/land-parcels\/([^/]+)(\/transfers)?$/);
  if (!match) return null;
  const parcel = parcelById(db, decodeURIComponent(match[1]));
  return match[2] ? { items: structuredClone(list(parcel.transferHistory)), parcel } : { parcel, item:parcel };
}
function cleanFields(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_INPUT', '地块字段格式不正确');
  return Object.fromEntries(Object.entries(value).filter(([key]) => fields.has(key)));
}
function transferChange(parcel, input, body, {now,uuid}, db) {
  const current = parcel.currentTransfer || null;
  if ((body.transferBaseVersion ?? null) !== (current?.version ?? null)) fail('VERSION_CONFLICT', '流转记录已变化，请刷新后重新确认');
  if (!['register','amend','end'].includes(input.action)) fail('INVALID_INPUT', '流转操作不正确');
  if (input.action === 'register' && current) {
    if (input.existingPolicy === 'skip') return null;
    fail('TRANSFER_EXISTS', '该地块已有流转，请选择变更或先结束');
  }
  if (input.action !== 'register' && !current) fail('NOT_FOUND', '当前没有可变更或结束的流转');
  const at = now().toISOString();
  const history = structuredClone(list(parcel.transferHistory));
  if (input.action === 'end') {
    history.push({ ...current, id:uuid(), transferId:current.id, action:'end', endedAt:at, status:'ended' });
    return { currentTransfer:null, transferHistory:history };
  }
  const recipient = input.recipient || {};
  const person = recipient.personId ? list(db.personnel).find(p => String(p.id) === String(recipient.personId)) : null;
  if (recipient.personId && !person) fail('INVALID_INPUT', '流转接收居民已不存在');
  const name = text(person?.name || recipient.name);
  if (!name || name.length > 200) fail('INVALID_INPUT', '请填写有效的流转对象');
  const date = value => { const result=text(value); if(result && (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(Date.parse(result)) || new Date(result).toISOString().slice(0,10)!==result))fail('INVALID_INPUT','流转日期格式不正确'); return result; };
  const startDate=date(input.startDate),endDate=date(input.endDate);
  if (startDate && endDate && endDate < startDate) fail('INVALID_INPUT', '流转结束日期不能早于开始日期');
  const next = { id:current?.id || uuid(), version:(current?.version || 0)+1, recipientPersonId:person?.id || null, recipientNameSnapshot:name,
    phone:text(input.phone), startDate,endDate,remarks:text(input.remarks),createdAt:current?.createdAt || at,updatedAt:at };
  history.push({...next,id:uuid(),transferId:next.id,action:input.action,recordedAt:at,...(current?{previous:structuredClone(current)}:{})});
  return {currentTransfer:next,transferHistory:history};
}
async function mutateLand(db,method,path,body,options) {
  if (!path.startsWith('/land-parcels')) return null;
  const {authorize,now,uuid}=options;
  const batch = path === '/land-parcels/batch-patch', importing = path === '/land-parcels/import-row';
  if (method !== 'POST' || !batch && !importing) return null;
  const operationUuid = text(body.operationUuid);
  if (!operationUuid || operationUuid.length > 250) fail('INVALID_INPUT','缺少有效的操作编号');
  const payloadHash=revision({path,body:{...body,workspaceContext:undefined}});
  const receipt=list(db.landOperationReceipts).find(r=>r.id===operationUuid);
  if(receipt){if(receipt.payloadHash!==payloadHash)fail('OPERATION_CHANGED','操作编号已用于其他内容');return {...structuredClone(receipt.result),replayed:true};}
  const draft=structuredClone(db), appliedIds=[],skippedIds=[];
  if(batch){
    await authorize({method:'PATCH',path:'/land-parcels',workspaceContext:body.workspaceContext});
    if(body.selection?.mode!=='manual'||!Array.isArray(body.selection.items)||!body.selection.items.length||body.selection.items.length>20000)fail('INVALID_INPUT','请选择有效的地块');
    const ids=new Set;
    for(const item of body.selection.items){
      if(ids.has(String(item.id)))fail('INVALID_INPUT','选中地块重复');ids.add(String(item.id));
      const parcel=parcelById(draft,item.id);if(Number(item.baseVersion)!==parcel.version)fail('VERSION_CONFLICT','地块已变化，请刷新后重试');
      const transfer=body.patch?.transfer;
      const changes=cleanFields(body.patch?.fields || {});
      if(transfer){const next=transferChange(parcel,transfer,{transferBaseVersion:item.transferBaseVersion},options,draft);if(!next){skippedIds.push(parcel.id);continue;}Object.assign(changes,next);}
      if(!Object.keys(changes).length)fail('INVALID_INPUT','没有可保存的地块修改');
      mutateDomain(draft,'PATCH',`/land-parcels/${encodeURIComponent(parcel.id)}`,{baseVersion:parcel.version,changes},options);appliedIds.push(parcel.id);
    }
  }else{
    await authorize({method:body.id?'PATCH':'POST',path:'/land-parcels',workspaceContext:body.workspaceContext});
    const existing=body.id?parcelById(draft,body.id):null;if(existing && Number(body.baseVersion)!==existing.version)fail('VERSION_CONFLICT','地块已变化，请刷新后重试');
    const changes=cleanFields(body.fields);
    const result=mutateDomain(draft,existing?'PATCH':'POST',existing?`/land-parcels/${encodeURIComponent(existing.id)}`:'/land-parcels',existing?{baseVersion:existing.version,changes}:changes,options);
    let parcel=result.parcel;
    if(body.transfer){
      const next=transferChange(parcel,body.transfer,body,options,draft);
      if(next)parcel=mutateDomain(draft,'PATCH',`/land-parcels/${encodeURIComponent(parcel.id)}`,{baseVersion:parcel.version,changes:next},options).parcel;
    }
    appliedIds.push(parcel.id);
  }
  const result={appliedIds,skippedIds,...(importing?{parcel:parcelById(draft,appliedIds[0])}:{})};
  (draft.landOperationReceipts ||= []).push({id:operationUuid,payloadHash,result:structuredClone(result),createdAt:now().toISOString()});
  (draft.operationLogs ||= []).push({id:uuid(),action:importing?'导入土地档案':'修改土地流转',recordIds:appliedIds,createdAt:now().toISOString()});
  Object.assign(db,draft);return result;
}
module.exports={readLand,mutateLand,linked,cleanFields};
