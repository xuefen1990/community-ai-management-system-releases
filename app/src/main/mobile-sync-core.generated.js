'use strict';
// Portable business logic. The desktop copy is generated; WeChat bundles this source.
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const object = v => v && typeof v === 'object' && !Array.isArray(v);
function getPath(value, key) { return key.split('/').reduce((v, part) => v?.[part.replace(/~1/g, '/').replace(/~0/g, '~')], value) ?? null; }
function setPath(value, key, item) {
  const parts = key.split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~')); let target = value;
  for (const part of parts.slice(0, -1)) { if (['__proto__', 'constructor', 'prototype'].includes(part)) throw Error('字段不正确'); if (!object(target[part]) && !Array.isArray(target[part])) target[part] = {}; target = target[part]; }
  const last = parts[parts.length - 1]; if (['__proto__', 'constructor', 'prototype'].includes(last)) throw Error('字段不正确'); target[last] = copy(item);
}
function mergeChanges(base, current, changes, groups = []) {
  const conflicts = new Set(), merged = {};
  for (const [key, value] of Object.entries(changes)) {
    if (!same(current[key], base[key]) && !same(current[key], value)) conflicts.add(key);
    else merged[key] = copy(value);
  }
  for (const group of groups) {
    const phone = group.some(k => Object.hasOwn(changes, k) && !same(base[k], changes[k]));
    const host = group.some(k => !same(base[k], current[k]));
    const identical = group.every(k => same(Object.hasOwn(changes, k) ? changes[k] : base[k], current[k]));
    if (phone && host && !identical) group.forEach(k => { if (Object.hasOwn(changes, k)) conflicts.add(k); });
  }
  return { changes: merged, conflicts: [...conflicts] };
}
function allowed(snapshot, entity, action) { return snapshot?.editCapabilities?.[entity]?.[action] === true; }
function clampAccess(snapshot, user, ownerId, policy) {
  if (!snapshot) return snapshot;
  const owner = ['main_account','unit_admin'].includes(user.role) && String(user.id) === String(ownerId);
  const can = (module, action) => owner || module !== 'finance' && user.permissions?.[module]?.includes('view') && user.permissions[module].includes(action) || false;
  const caps = { ...snapshot.capabilities, residents:can('personnel','view'),work:can('work','view'),workCreate:can('work','create'),finance:owner };
  const edits = Object.fromEntries(Object.entries(policy.entities).map(([key,def])=>[key,{create:can(def.module,'create'),update:can(def.module,'update')}]));
  if (same(caps,snapshot.capabilities) && same(edits,snapshot.editCapabilities)) return snapshot;
  const result = {...snapshot,etag:'',capabilities:caps,editCapabilities:edits,data:{...snapshot.data},editRecords:{...snapshot.editRecords}};
  for(const [entity,def] of Object.entries(policy.entities)) if(!can(def.module,'view')){delete result.data[def.collection];delete result.editRecords[entity];}
  if(!caps.residents)for(const key of ['village_groups','residentCustomFields','specialCategories'])delete result.data[key];
  if(!caps.work)delete result.work;
  if(!caps.finance){delete result.finance;for(const key of Object.keys(result.data))if(/^(finance|contractFee)/i.test(key)||key==='resourceContracts')delete result.data[key];}
  if(snapshot.capabilities.residents&&!caps.residents || snapshot.capabilities.work&&!caps.work || snapshot.capabilities.finance&&!caps.finance)result.attachments=[];
  return result;
}
function valuesOf(record, fields) { return Object.fromEntries(fields.map(f => [f.key, getPath(record, f.key)])); }
function editFields(snapshot, policy, entity, id = '', context = {}) {
  const definition = policy.entities[entity]; if (!definition) throw Error('不支持此类资料');
  const record = snapshot?.editRecords?.[entity]?.[id];
  const fields = copy(snapshot?.editSchemas?.[entity] || definition.fields);
  const categoryId = context.categoryId || record?.values?.categoryId || fields.find(f=>f.key==='categoryId')?.defaultValue;
  return fields.filter(f => (!f.recordIds || f.recordIds.includes(id)) && (!f.categoryId || f.categoryId === categoryId)).map(f => {
    if (f.key === 'workId') { f.options = (snapshot.data.workItems || []).map(row=>String(row.id));f.optionLabels=(snapshot.data.workItems || []).map(row=>row.name||row.title||'工作事项'); }
    return { ...f, value: copy(record?.values?.[f.key] ?? context[f.key] ?? f.defaultValue ?? (f.type === 'boolean' ? true : '')), options: f.options || [] };
  });
}
function validateChanges(fields, changes) {
  const byKey = new Map(fields.map(f => [f.key, f]));
  for (const [key, value] of Object.entries(changes)) {
    const f = byKey.get(key); if (!f || f.readonly) throw Error('字段不可修改：' + key);
    if (f.required && (value === null || String(value).trim() === '')) throw Error('请填写' + f.label);
    if (value !== null && typeof value === 'object') throw Error('字段格式不正确：' + f.label);
    if (typeof value === 'string' && value.length > 10000) throw Error(f.label + '过长');
    if (f.type === 'boolean' && typeof value !== 'boolean') throw Error(f.label + '格式不正确');
    if (value !== '' && value !== null && f.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw Error(f.label + '不正确');
    if (['money', 'decimal'].includes(f.type) && (value === '' || !Number.isFinite(Number(value)) || Number(value) < 0 || f.type === 'money' && !Number.isSafeInteger(Number(value)))) throw Error(f.label + '不正确');
    if (f.options?.length && !f.options.includes(String(value)) && value !== '') throw Error('请选择有效的' + f.label);
  }
}
function makeOperation(snapshot, policy, entity, recordId, input, operationId, previous = []) {
  const existing = snapshot.editRecords?.[entity]?.[recordId], pending = previous.filter(op => op.entity === entity && op.recordId === recordId && op.state !== 'saved');
  const last = pending[pending.length - 1], combine = last && !last.attempted && last.state === 'pending';
  const action = combine ? last.action : existing && (!existing.localNew || pending.some(op => op.action === 'create')) ? 'update' : 'create';
  if (!allowed(snapshot, entity, action)) throw Error('当前账号没有此资料的' + (action === 'create' ? '新增' : '修改') + '权限');
  const fields = editFields(snapshot, policy, entity, recordId, input), base = existing?.values || {};
  let confirmation;
  if (entity === 'resident' && input.idCard && !same(input.idCard, base.idCard)) {
    const identity = identityFor(input.idCard);
    if (existing && !input.$identityConfirmation?.secondConfirmed) throw Error('更正身份证号需要两次确认');
    confirmation = input.$identityConfirmation;
    input = { ...input, ...identity };
  }
  const changes = Object.fromEntries(fields.filter(f => Object.hasOwn(input, f.key) && (action === 'create' || !same(base[f.key], input[f.key]))).map(f => [f.key, copy(input[f.key])]));
  validateChanges(fields, changes);
  for (const f of fields) if (f.required && !String(Object.hasOwn(changes, f.key) ? changes[f.key] ?? '' : base[f.key] ?? '').trim()) throw Error('请填写' + f.label);
  if (!Object.keys(changes).length) throw Error('没有需要保存的修改');
  if (pending.some(op => ['conflict', 'blocked'].includes(op.state))) throw Error('此记录有待处理修改，请先在主电脑处理');
  const finalChanges = combine ? { ...last.changes, ...changes } : changes;
  const finalBase = combine ? last.baseValues : base;
  if (action === 'update') for (const key of Object.keys(finalChanges)) if (same(finalChanges[key], finalBase[key])) delete finalChanges[key];
  const dependencies = combine ? [...last.dependsOn] : last ? [last.operationId] : [];
  for (const op of previous.filter(op => op.state !== 'saved' && op.action === 'create')) {
    if (entity === 'resident' && op.entity === 'household' && op.changes.householdNo === (finalChanges.householdNo || finalBase.householdNo) || ['resource','progress'].includes(entity) && op.entity === 'work' && op.recordId === (finalChanges.workId || finalBase.workId) || entity === 'special' && op.entity === 'resident' && op.recordId === (finalChanges.personnelId || finalBase.personnelId)) dependencies.push(op.operationId);
  }
  return { operationId: combine ? last.operationId : operationId, entity, action, recordId, baseVersion: combine ? last.baseVersion : existing?.version || null,
    baseValues: copy(finalBase), changes: finalChanges, dependsOn: [...new Set(dependencies)], createdAt: combine ? last.createdAt : new Date().toISOString(), state: 'pending', attempted: false, cancelled: !Object.keys(finalChanges).length,
    ...(confirmation ? { identityChangeConfirmation: confirmation } : combine && last.identityChangeConfirmation ? { identityChangeConfirmation: last.identityChangeConfirmation } : {}) };
}
function identityFor(value) {
  const idCard = String(value).trim().toUpperCase();
  if (!/^[1-9]\d{16}[\dX]$/.test(idCard)) throw Error('身份证号格式不正确');
  const weights = [7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2], check = '10X98765432';
  if (check[weights.reduce((sum,w,i)=>sum+w*Number(idCard[i]),0)%11] !== idCard[17]) throw Error('身份证校验位不正确');
  const birthDate = idCard.slice(6,10)+'-'+idCard.slice(10,12)+'-'+idCard.slice(12,14);
  if (!Number.isFinite(Date.parse(birthDate)) || new Date(birthDate).toISOString().slice(0,10)!==birthDate) throw Error('身份证出生日期不正确');
  return { idCard, birthDate, gender: Number(idCard[16])%2?'男':'女' };
}
function activeEdits(snapshot, edits) { return edits.filter(op => op.state !== 'saved' || Number(op.receipt?.workspaceVersion || 0) > Number(snapshot?.version || 0)); }
function overlay(snapshot, edits, policy) {
  if (!snapshot) return snapshot;
  const active = activeEdits(snapshot, edits); if (!active.length) return snapshot;
  const result = { ...snapshot, data: { ...snapshot.data }, editRecords: { ...snapshot.editRecords } }, cloned = new Set();
  if (snapshot.finance) result.finance = { ...snapshot.finance, records: [...snapshot.finance.records], balance: copy(snapshot.finance.balance) };
  for (const op of active) {
    if (!allowed(snapshot, op.entity, op.action)) continue;
    const def = policy.entities[op.entity]; if (!def) continue;
    const changes = op.state === 'saved' && op.receipt?.resolvedChanges ? op.receipt.resolvedChanges : op.changes;
    const oldEdit = result.editRecords[op.entity]?.[op.recordId];
    result.editRecords[op.entity] = { ...result.editRecords[op.entity], [op.recordId]: { ...(oldEdit || {}), localNew: oldEdit?.localNew || op.action === 'create', values: { ...oldEdit?.values, ...copy(changes) }, pendingState: op.state } };
    let rows;
    if (op.entity === 'finance') rows = result.finance?.records;
    else { if (!cloned.has(def.collection)) { result.data[def.collection] = [...(result.data[def.collection] || [])]; cloned.add(def.collection); } rows = result.data[def.collection]; }
    if (!rows) continue;
    const i = rows.findIndex(row => String(row.id) === op.recordId), old = i < 0 ? null : rows[i];
    const row = copy(old || { id: op.recordId }); for (const [key, value] of Object.entries(changes)) {
      if (key.startsWith('tag:')) {
        const f = snapshot.editSchemas?.resident?.find(f => f.key === key); if (!f) continue;
        row.tags = (row.tags || []).filter(tag => !f.tagAliases.includes(tag)); if (value) row.tags.push(f.tagValue); row.mobileTags = row.tags;
      } else if (key.startsWith('specialField/')) {
        const [, categoryId, fieldKey] = key.split('/').map(v => v.replace(/~1/g, '/').replace(/~0/g, '~'));
        const f = snapshot.editSchemas?.resident?.find(f => f.key === key), groups = (row.customFields ||= {}).specialCustomInfo ||= {}, group = groups[categoryId] ||= { name: f?.categoryName, fields: [] };
        const entry = group.fields.find(item => item.key === fieldKey); if (entry) entry.value = value; else group.fields.push({ key: fieldKey, label: f?.label, value });
      } else setPath(row, key, value);
    }
    if (op.entity === 'resident') { row.householdId = (result.data.households || []).find(h => String(h.householdNo) === String(row.householdNo))?.id || (row.householdNo ? 'foundation:household:' + encodeURIComponent(row.householdNo) : row.householdId); row.household_id = row.householdNo; }
    if (op.entity === 'household') {
      if (!cloned.has('personnel')) { result.data.personnel = [...(result.data.personnel || [])]; cloned.add('personnel'); }
      result.editRecords.resident = { ...result.editRecords.resident };
      result.data.personnel = result.data.personnel.map(person => {
        if (String(person.householdId) !== op.recordId) return person;
        const patch = {}; if (Object.hasOwn(changes,'householdNo')) Object.assign(patch,{householdNo:changes.householdNo,household_id:changes.householdNo});
        if (row.headPersonId === person.id && Object.hasOwn(changes,'address')) patch.address = changes.address;
        const edit = result.editRecords.resident[person.id]; if(edit)result.editRecords.resident[person.id]={...edit,values:{...edit.values,...patch}};
        return {...person,...patch};
      });
    }
    if (op.entity === 'resource') row.amount = Math.round((Number(row.quantity) * Number(row.duration) * Number(row.unitPrice) + Number.EPSILON) * 100) / 100;
    if (op.entity === 'finance') {
      const contribution = item => !item || item.recordDate < (result.finance.balance?.startDate || '') || item.recordDate > (result.finance.balance?.asOfDate || '9999-12-31') ? 0 : (item.recordType === 'income' ? 1 : -1) * Number(item.amountCents || 0);
      if (Number.isSafeInteger(result.finance.balance?.amountCents)) result.finance.balance.amountCents += contribution(row) - contribution(old);
      result.finance.balance.estimated = true;
    }
    if (i < 0) rows.push(row); else rows[i] = row;
  }
  if (active.some(op=>op.entity==='resource')) {
    const totals = {};
    for (const row of result.data.workResourceEntries || []) {
      const group = totals[row.workId] ||= {total:0,byCategory:{}};
      const amount = row.quantity !== undefined && row.unitPrice !== undefined ? Math.round((Number(row.quantity)*Number(row.duration??1)*Number(row.unitPrice)+Number.EPSILON)*100)/100 : Number(row.amount||0);
      group.byCategory[row.category] = Math.round(((group.byCategory[row.category]||0)+amount+Number.EPSILON)*100)/100;group.total=Math.round((group.total+amount+Number.EPSILON)*100)/100;
    }
    result.work = {...result.work,resourceTotals:totals,estimated:true};
  }
  // Business values, not retry timestamps, identify this local read cache.
  result.etag = snapshot.etag + ':local:' + JSON.stringify(active.map(op => [op.operationId, op.changes, op.state === 'saved' ? op.receipt?.resolvedChanges : null]));
  return result;
}
function inputValue(field, value) {
  if (field.type === 'money') { if (!/^\d+(?:\.\d{0,2})?$/.test(String(value))) throw Error(field.label + '最多保留两位小数'); const [whole, fraction = ''] = String(value).split('.'); const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0')); if (!Number.isSafeInteger(cents)) throw Error('金额超出范围'); return cents; }
  if (field.type === 'boolean') return value === true;
  if (field.type === 'decimal' && value !== '') { const n=Number(value);if(!Number.isFinite(n)||n<0)throw Error(field.label+'不正确');return n; }
  return value;
}
module.exports = { copy, same, getPath, setPath, mergeChanges, allowed, clampAccess, valuesOf, editFields, validateChanges, makeOperation, activeEdits, overlay, inputValue, identityFor };
