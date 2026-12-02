'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const policy = require('./mobile-sync-policy.generated.json');
const core = require('./mobile-sync-core.generated');
const { revision, buildPersonnelView, findPersonRecord, upsertPeople } = require('./foundation-data-model');
const { saveEditor } = require('./foundation-resident-editor');
const { mutateDomain, domainRows } = require('./foundation-domains');
const { registerCategories } = require('./finance-category-service');
const workModel = require('../renderer/js/modules/work-management-model');
const identityCard = require('../shared/chinese-identity-card');
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k,canonical(v[k])])) : v;
const hash = v => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(canonical(v))).digest('hex');
const fail = (status, message, code) => { throw Object.assign(new Error(message), { status, ...(code ? { code } : {}) }); };
const main = (user, owner) => ['main_account', 'unit_admin'].includes(user?.role) && String(user.id) === String(owner);
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{16,100}$/.test(id);
const encode = value => String(value).replace(/~/g, '~0').replace(/\//g, '~1');
function can(user, owner, entity, action) {
  const module = policy.entities[entity]?.module;
  return !!module && (main(user, owner) || module !== 'finance' && user.permissions?.[module]?.includes('view') && user.permissions[module].includes(action));
}
function fieldType(field) {
  const options = (field.options || []).filter(o => !o?.deleted).map(o => typeof o === 'object' ? String(o.value ?? o.label) : String(o));
  return { ...field, type: field.type === 'number' ? 'decimal' : field.type === 'month' ? 'text' : field.type || 'text', options,
    optionLabels: (field.options || []).filter(o => !o?.deleted).map(o => typeof o === 'object' ? String(o.label ?? o.value) : String(o)) };
}
async function metadata(database, payload, user, owner, only = null) {
  const WorkMode = require('../shared/work-mode');
  const mode = WorkMode.fromDatabase(database);
  const schemas = Object.fromEntries(Object.entries(policy.entities).map(([entity, def]) =>
    [entity, core.copy(def.fields).map(field => ({ ...field, label: WorkMode.wording(field.label, mode) }))]));
  const { categoryCatalog } = await import('../renderer/foundation/special-category-model.mjs');
  const categories = categoryCatalog(database.specialCategories || []);
  for (const category of categories.filter(c => !c.deleted)) {
    schemas.resident.push({ key: 'tag:' + category.id, label: category.displayName, type: 'boolean', tagAliases: category.aliases, tagValue: category.name, defaultValue: false });
    for (const field of category.basicSchema || []) if (!field.deleted) schemas.resident.push(fieldType({ ...field,
      key: `customFields/${encode(field.storageGroup)}/${encode(field.key)}`, label: `${category.displayName} · ${field.label}`, visibleTag: 'tag:' + category.id }));
    for (const field of category.fieldSchema || []) if (!field.deleted) {
      schemas.resident.push(fieldType({ ...field, key: `specialField/${encode(category.id)}/${encode(field.key)}`, label: `${category.displayName} · ${field.label}`, categoryName: category.name, visibleTag: 'tag:' + category.id }));
      schemas.special.push(fieldType({ ...field, key: `values/${encode(field.key)}`, categoryId: category.id }));
    }
  }
  for (const field of database.residentCustomFields || []) if (!field.deletedAt && !field.deleted && field.id && !/[\/]/.test(field.id)) schemas.resident.push(fieldType({ ...field, key: 'customFields/' + encode(field.id), label: field.label || field.name || field.id }));
  const workOptions = (database.workItems || []).filter(row => !row.deletedAt && !row.deleted_at);
  for (const entity of ['progress', 'resource']) {
    const f = schemas[entity].find(f => f.key === 'workId'); Object.assign(f, { type: 'select', options: workOptions.map(row => String(row.id)), optionLabels: workOptions.map(row => row.name || row.title || '工作事项') });
  }
  Object.assign(schemas.special.find(f => f.key === 'personnelId'), { type: 'hidden' });
  const availableCategories = (database.specialCategories || []).filter(row => !row.deletedAt);
  Object.assign(schemas.special.find(f => f.key === 'categoryId'), { type: 'select', options: availableCategories.map(row => row.id), optionLabels: availableCategories.map(row => row.displayName || row.name), defaultValue: availableCategories[0]?.id || '' });
  Object.assign(schemas.finance.find(f => f.key === 'recordType'), { defaultValue: 'income' });
  const people = new Map((payload.data.personnel || []).map(row => [String(row.id), row]));
  const view = buildPersonnelView(database), sources = {};
  for (const [entity, def] of Object.entries(policy.entities)) {
    if (only && only.entity !== entity) continue;
    const permitted = can(user, owner, entity, 'view');
    if (!permitted) continue;
    let rows = database[def.collection] || [];
    if (entity === 'resident') rows = view.people.filter(row => !only || String(row.id) === only.id).map(row => ({ ...people.get(String(row.id)), version: row.version }));
    if (entity === 'household') rows = payload.data.households || [];
    if (entity === 'finance') rows = domainRows(database, '/finance-records');
    if (entity === 'special') rows = rows.map(row => ({ ...row, values: row.values || row.fields || row.data || {}, personnelId: row.personnelId || row.personId || row.personnel_id, categoryId: row.categoryId || availableCategories.find(c => c.name === row.categoryName)?.id }));
    sources[entity] = Object.fromEntries(rows.filter(row => row && (!only || String(row.id) === only.id) && !row.deletedAt && !row.deleted_at).map(row => {
      const fields = schemas[entity].filter(f => !f.categoryId || String(f.categoryId) === String(row.categoryId));
      const values = core.valuesOf(row, fields);
      for (const f of fields) {
        if (f.key.startsWith('tag:')) values[f.key] = (row.tags || []).some(tag => f.tagAliases?.includes(tag));
        if (f.key.startsWith('specialField/')) {
          const [, categoryId, fieldKey] = f.key.split('/').map(v => v.replace(/~1/g, '/').replace(/~0/g, '~'));
          const category = categories.find(c => c.id === categoryId);
          const groups = row.customFields?.specialCustomInfo || {};
          const group = [categoryId, category?.code, category?.name].map(id => groups[id]).find(Boolean);
          values[f.key] = group?.fields?.find(item => item.key === fieldKey)?.value ?? null;
        }
      }
      if (entity === 'household') {
        const head = view.people.find(p => p.id === row.headPersonId);
        values.address = head?.address || row.address || null;
      }
      return [String(row.id), { version: row.version || revision(row), values }];
    }));
  }
  return { editSchemas: schemas, editRecords: sources,
    editCapabilities: Object.fromEntries(Object.keys(policy.entities).map(entity => [entity, { create: can(user, owner, entity, 'create'), update: can(user, owner, entity, 'update') }])) };
}

class MobileSyncV2 {
  constructor(mobile) { this.mobile = mobile; this.workspace = mobile.workspace; this.sessions = new Map(); }
  async device(req) {
    if (this.workspace.config?.authMode !== 'standalone' || !this.workspace.resolveMobileAccount) fail(409, '请升级并使用主电脑本机账号服务');
    const id = String(req.headers['x-device-id'] || ''), device = (await this.mobile.devices())[id], digest = hash(String(req.headers['x-device-key'] || ''));
    if (!device || device.revoked || !/^[a-f0-9]{64}$/.test(device.keyHash || '') || !timingSafeEqual(Buffer.from(digest), Buffer.from(device.keyHash))) fail(403, '手机已解除绑定，请重新扫码验证', 'MOBILE_DEVICE_REVOKED');
    const account = await this.workspace.resolveMobileAccount(device.userId, this.workspace.config.ownerId);
    if (!account?.user || !account.valid) fail(403, '账号已停用或没有本工作区权限，手机原稿已保留', 'MOBILE_ACCESS_REVOKED');
    if (!device.offlineGrantId || device.credentialVersion !== account.credentialVersion) fail(401, '请连接主电脑，用本机账号密码重新验证', 'MOBILE_REAUTH_REQUIRED');
    return { id, device, ...account };
  }
  async activate(deviceId, user, verifiedToken = '') {
    if (!this.workspace.resolveMobileAccount || this.workspace.config?.authMode !== 'standalone') return;
    let expectedVersion = null;
    try {
      const claims = JSON.parse(Buffer.from(String(verifiedToken).replace(/^Bearer /, '').split('.')[1], 'base64url'));
      if (Number.isSafeInteger(claims.sessionVersion)) expectedVersion = claims.sessionVersion;
    } catch {}
    // The local account process persists changes after a short debounce. A
    // freshly verified login/password change must not bind the preceding file
    // revision. No device grant is written until the committed state agrees.
    const deadline = Date.now() + 1500;
    let account;
    do {
      account = await this.workspace.resolveMobileAccount(user.id, this.workspace.config.ownerId);
      if (account?.valid && (expectedVersion === null || account.sessionVersion === expectedVersion)) break;
      if (Date.now() >= deadline) fail(403, '本机账号资料尚未就绪，请稍后重新登录');
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (true);
    await this.mobile.serialDevice(async () => {
      const devices = await this.mobile.devices(), d = devices[deviceId];
      if (!d || d.userId !== user.id) fail(403, '手机绑定账号不一致');
      devices[deviceId] = { ...d, credentialVersion: account.credentialVersion, offlineGrantId: d.offlineGrantId || randomUUID(), revoked: false };
      await this.workspace.writeJson(this.mobile.devicesPath, devices);
      for (const [key, value] of this.sessions) if (value.deviceId === deviceId) this.sessions.delete(key);
    });
  }
  async renew(req) {
    const d = await this.device(req), oldToken = String(req.headers.authorization || '').replace(/^Bearer /,''), old = this.sessions.get(hash(oldToken));
    const reusable = old?.deviceId === d.id && old.until > Date.now()+60000;
    const token = reusable ? oldToken : 'mobile2.' + randomBytes(32).toString('hex'), until = reusable ? old.until : Date.now() + policy.sessionMinutes * 60000;
    for (const [key, value] of this.sessions) if (value.until <= Date.now()) this.sessions.delete(key);
    this.sessions.set(hash(token), { deviceId: d.id, until });
    return { token, user: d.user, sessionUntil: until, offlineGrant: { id: d.device.offlineGrantId, accountId: d.user.id, ownerId: this.workspace.config.ownerId,
      workspaceId: this.mobile.identity.workspaceId, deviceId: d.id, mode: policy.offlineMode }, syncProtocolVersion: 2 };
  }
  async authorize(req) {
    const d = await this.device(req), token = String(req.headers.authorization || '').replace(/^Bearer /, ''), session = this.sessions.get(hash(token));
    if (!session || session.until <= Date.now() || session.deviceId !== d.id) fail(401, '同步会话需要续期', 'MOBILE_SESSION_EXPIRED');
    return d.user;
  }
  async snapshot(user) {
    const source = await this.workspace.readWorkspace();
    const shadow = Object.assign(Object.create(Object.getPrototypeOf(this.mobile)), this.mobile, { workspace: Object.assign(Object.create(Object.getPrototypeOf(this.workspace)), this.workspace, { readWorkspace: async () => source }) });
    const { payload, files } = await shadow.snapshot(user);
    Object.assign(payload, await metadata(source.data, payload, user, this.workspace.config.ownerId), { syncProtocolVersion: 2, offlineMode: policy.offlineMode });
    payload.etag = hash({ data: payload.data, finance: payload.finance, work: payload.work, attachments: payload.attachments, account: payload.account, capabilities: payload.capabilities,
      editRecords: payload.editRecords, editCapabilities: payload.editCapabilities, editSchemas: payload.editSchemas });
    return { payload, files };
  }
  async transaction(user, mutate) {
    const task = this.workspace.queue.catch(() => {}).then(async () => {
      const before = await this.workspace.readWorkspace(), next = structuredClone(before);
      const result = await mutate(next);
      if (!core.same(before, next)) {
        const backup = path.join(this.workspace.directory, 'backups', `mobile-${Date.now()}-${randomUUID()}.json`);
        await fs.mkdir(path.dirname(backup), { recursive: true }); await this.workspace.writeJson(backup, before);
        next.version = before.version + 1; next.updatedAt = new Date().toISOString(); next.updatedBy = user.id;
        await this.workspace.writeJson(this.workspace.dataPath, next);
        this.workspace.events.emit('change', { mainAccountId: this.workspace.config.ownerId, version: next.version, updatedAt: next.updatedAt });
      }
      return result;
    });
    this.workspace.queue = task; return task;
  }
  async current(database, user, entity, id) {
    if (entity) {
      const view = ['resident', 'household'].includes(entity) ? buildPersonnelView(database) : null;
      const person = entity === 'resident' ? view.people.find(row => String(row.id) === id) : null;
      const raw = person ? findPersonRecord(database, id)?.record : null;
      const payload = { data: { personnel: person ? [{ ...raw, ...person, villageGroupName: view.villageGroups.find(g => g.id === person.villageGroupId)?.name || '', householdNo: view.households.find(h => h.id === person.householdId)?.householdNo || '' }] : [], households: view?.households || [] } };
      return { ...payload, ...await metadata(database, payload, user, this.workspace.config.ownerId, { entity, id }) };
    }
    // Project using the same normalizer as the read snapshot, without writing it back.
    const shadow = Object.assign(Object.create(Object.getPrototypeOf(this.mobile)), this.mobile, { workspace: Object.assign(Object.create(Object.getPrototypeOf(this.workspace)), this.workspace, { readWorkspace: async () => ({ data: database, version: 0 }) }) });
    const { MobileWorkspaceService } = require('./mobile-workspace-service');
    const payload = (await MobileWorkspaceService.prototype.snapshot.call(shadow, user)).payload;
    return { ...payload, ...await metadata(database, payload, user, this.workspace.config.ownerId) };
  }
  async apply(database, user, op, changes) {
    const current = await this.current(database, user, op.entity, op.recordId);
    const now = () => new Date(), uuid = () => op.recordId, schema = current.editSchemas[op.entity];
    const def = policy.entities[op.entity];
    core.validateChanges(schema, changes);
    const raw = { id: op.recordId };
    const projected = current.editRecords[op.entity]?.[op.recordId];
    const values = { ...projected?.values, ...changes };
    for (const [key, value] of Object.entries(values)) if (!key.startsWith('tag:') && !key.startsWith('specialField/')) core.setPath(raw, key, value);
    for (const f of schema) if (f.required && !String(values[f.key] ?? '').trim()) fail(400, '请填写' + f.label);
    if (op.entity === 'resident') {
      const found = findPersonRecord(database, op.recordId), original = found?.record;
      if (op.action === 'create' && (database.personnel || []).some(row => identityCard.normalize(row.idCard || row.id_card) && identityCard.normalize(row.idCard || row.id_card) === identityCard.normalize(raw.idCard))) fail(409, '身份证号已存在，请在主电脑核对档案');
      const fields = { ...(original || {}), ...raw, customFields: structuredClone(original?.customFields || original?.custom_fields || {}) };
      delete fields.id;
      for (const [key, value] of Object.entries(changes)) if (key.startsWith('customFields/')) core.setPath(fields, key, value);
      let tags = [...(original?.tags || [])];
      for (const f of schema.filter(f => f.key.startsWith('tag:') && Object.hasOwn(changes, f.key))) {
        tags = tags.filter(tag => !f.tagAliases.includes(tag)); if (changes[f.key]) tags.push(f.tagValue);
      }
      for (const f of schema.filter(f => f.key.startsWith('specialField/') && Object.hasOwn(changes, f.key))) {
        const [, categoryId, fieldKey] = f.key.split('/').map(v => v.replace(/~1/g, '/').replace(/~0/g, '~'));
        const groups = fields.customFields.specialCustomInfo ||= {}, group = groups[categoryId] ||= { name: f.categoryName, fields: [] };
        const entry = group.fields.find(item => item.key === fieldKey); if (entry) entry.value = changes[f.key]; else group.fields.push({ key: fieldKey, label: f.label.split(' · ').slice(1).join(' · '), value: changes[f.key] });
      }
      const cardChanged = original && identityCard.normalize(fields.idCard) !== identityCard.normalize(original.idCard || original.id_card);
      if (cardChanged && (!op.identityChangeConfirmation?.firstConfirmed || !op.identityChangeConfirmation?.secondConfirmed)) fail(409, '身份证号更正需要完成双重确认');
      const household = raw.householdNo ? buildPersonnelView(database).households.find(h => h.householdNo === raw.householdNo) : null;
      if (['户主', '本人'].includes(raw.relationToHead) && household?.headPersonId && household.headPersonId !== op.recordId) fail(409, '该户已有户主，请在主电脑核对家庭关系');
      if (original) await saveEditor(database, { id: op.recordId, baseVersion: revision(original), fields, identityChangeConfirmation: op.identityChangeConfirmation }, { authorize: async () => {}, now, uuid: randomUUID });
      else {
        const result = upsertPeople(database, [{ fields, householdNo: raw.householdNo, villageGroupName: raw.villageGroupName, tags }], { now, uuid, validateIdentity: true });
        if (result.failed.length) fail(400, result.failed[0].error);
      }
      const saved = findPersonRecord(database, op.recordId).record;
      if (Object.hasOwn(changes, 'householdNo') || op.action === 'create') saved.household_id = saved.householdNo = raw.householdNo || '';
      if (Object.hasOwn(changes, 'villageGroupName') || op.action === 'create') saved.village_group = raw.villageGroupName || '';
      saved.tags = tags;
    } else if (op.entity === 'finance') {
      if (!main(user, this.workspace.config.ownerId)) fail(403, '财务仅主账号可修改');
      const result = mutateDomain(database, op.action === 'create' ? 'POST' : 'PATCH', '/finance-records' + (op.action === 'create' ? '' : '/' + encodeURIComponent(op.recordId)), op.action === 'create' ? raw : { baseVersion: projected.version, changes }, { now, uuid });
      registerCategories(database, [result.item]);
    } else {
      const rows = database[def.collection] ||= [], index = rows.findIndex(row => String(row.id) === op.recordId), previous = index >= 0 ? rows[index] : null;
      const next = { ...(previous || { createdAt: now().toISOString() }), ...raw, updatedAt: now().toISOString() };
      if (op.entity === 'work') {
        const errors = workModel.validateWork(next); if (Object.keys(errors).length) fail(400, Object.values(errors)[0]);
        if (previous && ['已完成', '已归档', 'archived', 'completed'].includes(previous.status)) fail(409, '事项已完成或归档，请在电脑处理');
        next.status ||= '未开始'; next.number ||= workModel.createWorkNumber(rows);
      }
      if (['resource', 'progress'].includes(op.entity)) {
        const work = (database.workItems || []).find(row => String(row.id) === next.workId);
        if (!work || ['已完成', '已归档', 'archived', 'completed'].includes(work.status)) fail(409, '工作事项已删除、完成或归档，请在电脑处理');
        if (op.entity === 'resource') { for (const key of ['quantity', 'duration', 'unitPrice']) if (!Number.isFinite(Number(next[key])) || Number(next[key]) <= 0 || Number(next[key]) > 1e9) fail(400, '投入数量、时长和单价不正确'); next.amount = workModel.calculateResourceAmount(next); if (!Number.isSafeInteger(Math.round(next.amount*100))) fail(400, '投入金额超出范围'); }
      }
      if (op.entity === 'household') {
        const duplicate = buildPersonnelView(database).households.find(h => h.householdNo === next.householdNo && h.id !== next.id);
        if (duplicate) fail(409, '该户号已存在，请在主电脑核对');
        const view = buildPersonnelView(database), oldHousehold = view.households.find(h => h.id === op.recordId);
        for (const person of view.people.filter(p => p.householdId === op.recordId)) {
          const stored = findPersonRecord(database, person.id).record;
          if (Object.hasOwn(changes, 'householdNo')) stored.household_id = stored.householdNo = next.householdNo;
          // Household address is distinct from a member's individual current address.
          if (oldHousehold?.headPersonId === person.id && Object.hasOwn(changes, 'address')) stored.address = next.address;
        }
      }
      if (op.entity === 'special') {
        if (!findPersonRecord(database, next.personnelId)) fail(409, '关联居民不存在');
        const category = (database.specialCategories || []).find(c => c.id === next.categoryId && !c.deletedAt);
        if (!category) fail(409, '专项类别已删除或不存在，请在主电脑核对');
        for (const key of Object.keys(next.values || {})) if (!(category.fieldSchema || []).some(f => f.key === key && !f.deleted)) fail(409, '专项字段配置已变化');
        const storageKey = previous?.fields && !Array.isArray(previous.fields) ? 'fields' : previous?.data && !Array.isArray(previous.data) ? 'data' : 'values';
        next[storageKey] = { ...(previous?.[storageKey] || {}), ...next.values };
        if (storageKey !== 'values') delete next.values;
      }
      if (index < 0) rows.push(next); else rows[index] = next;
    }
    (database.operationLogs ||= []).push({ id: randomUUID(), action: '手机' + (op.action === 'create' ? '新增' : '修改') + def.label, source: 'mobile-sync-v2', operatorId: user.id, operationId: op.operationId, recordId: op.recordId, changes: core.copy(changes), createdAt: now().toISOString() });
  }
  async submit(user, deviceId, operations) {
    if (!Array.isArray(operations) || operations.length > policy.maxBatch) fail(400, '同步批次不正确');
    return this.transaction(user, async next => {
      const receipts = next.mobileEdits ||= {}, results = [];
      for (const input of operations) {
        const account = await this.workspace.resolveMobileAccount(user.id, this.workspace.config.ownerId);
        if (!account?.valid) fail(403, '账号权限已变化，未同步资料仍保留');
        user = account.user;
        if (!validId(input?.operationId) || !validId(input?.recordId) && input?.action === 'create' || !policy.entities[input?.entity] || !['create', 'update'].includes(input?.action)) fail(400, '修改标识或类型不正确');
        const op = core.copy(input);
        if (!op.changes || typeof op.changes !== 'object' || Array.isArray(op.changes) || !op.baseValues || typeof op.baseValues !== 'object' || !Array.isArray(op.dependsOn || []) || (op.dependsOn || []).some(id => !validId(id))) fail(400, '修改内容或关联标识不正确');
        const key = hash(user.id + '\0' + op.operationId), digest = hash({ entity: op.entity, action: op.action, recordId: op.recordId, baseVersion: op.baseVersion, baseValues: op.baseValues, changes: op.changes, dependsOn: op.dependsOn || [], identityChangeConfirmation: op.identityChangeConfirmation || null });
        const saved = receipts[key];
        if (saved) { if (saved.digest !== digest) fail(409, '同一修改编号的内容发生变化，请保留原稿'); results.push(saved.receipt); continue; }
        let receipt = { operationId: op.operationId, recordId: op.recordId, status: 'blocked', workspaceVersion: next.version + 1 };
        if (!can(user, this.workspace.config.ownerId, op.entity, op.action)) receipt.error = '当前账号没有此资料的修改权限';
        else if ((op.dependsOn || []).some(id => receipts[hash(user.id + '\0' + id)]?.receipt.status !== 'saved')) { results.push({ ...receipt, status: 'pending', error: '等待前一条修改处理' }); continue; }
        else {
          const current = await this.current(next.data, user, op.entity, op.recordId), record = current.editRecords[op.entity]?.[op.recordId];
          try {
            const fields = core.editFields(current, policy, op.entity, op.recordId, op.changes); core.validateChanges(fields, op.changes);
            if (!op.changes || !Object.keys(op.changes).length) fail(400, '修改内容为空');
            const merge = core.mergeChanges(op.baseValues || {}, record?.values || {}, op.changes, policy.entities[op.entity].groups);
            if (op.action === 'update' && !record || op.action === 'create' && record || merge.conflicts.length) {
              receipt = { ...receipt, status: 'conflict', error: record ? '双方修改需要主电脑确认' : '主电脑记录已删除或不存在', conflictVersion: record?.version || null, currentValues: record?.values || null, conflictingFields: merge.conflicts };
            } else {
              const draft = structuredClone(next.data); await this.apply(draft, user, op, op.changes); next.data = draft;
              receipt = { ...receipt, status: 'saved' };
            }
          } catch (error) { receipt.error = error.message; receipt.status = error.status === 409 ? 'conflict' : 'blocked'; receipt.conflictVersion = record?.version || null; receipt.currentValues = record?.values || null; }
        }
        receipts[key] = { userId: user.id, deviceId, digest, operation: op, receipt, receivedAt: new Date().toISOString() };
        results.push(receipt);
      }
      return { results };
    });
  }
  async status(user, ids) {
    if (!Array.isArray(ids) || ids.length > policy.maxBatch || ids.some(id => !validId(id))) fail(400, '回执查询不正确');
    const current = await this.workspace.readWorkspace();
    return { results: ids.map(id => current.mobileEdits?.[hash(user.id + '\0' + id)]?.receipt || { operationId: id, status: 'pending' }) };
  }
  async conflicts(user) {
    if (!main(user, this.workspace.config.ownerId)) fail(403, '只有工作区实际主账号可处理同步冲突');
    const source = await this.workspace.readWorkspace(), values = await this.current(source.data, user);
    return { items: Object.values(source.mobileEdits || {}).filter(row => ['conflict', 'blocked'].includes(row.receipt.status)).map(row => ({ ...row,
      current: values.editRecords[row.operation.entity]?.[row.operation.recordId] || null,
      fields: core.editFields(values, policy, row.operation.entity, row.operation.recordId, row.operation.changes), label: policy.entities[row.operation.entity].label })) };
  }
  async resolve(user, input) {
    if (!main(user, this.workspace.config.ownerId)) fail(403, '只有工作区实际主账号可处理同步冲突');
    return this.transaction(user, async next => {
      const entry = next.mobileEdits?.[hash(String(input.userId) + '\0' + String(input.operationId))];
      if (!entry || !['conflict', 'blocked'].includes(entry.receipt.status)) fail(409, '该修改已处理，请刷新');
      const op = entry.operation, current = (await this.current(next.data, user)).editRecords[op.entity]?.[op.recordId];
      if (!core.same(current?.version || null, input.currentVersion || null)) fail(409, '电脑资料又有变化，请重新核对');
      if (entry.receipt.status === 'blocked' && input.choice !== 'computer') fail(403, '无法提交的原稿仅可保留电脑内容；请修正权限或资料后重新提交');
      let changes = {};
      if (!['computer', 'phone', 'fields'].includes(input.choice)) fail(400, '请选择处理方式');
      if (input.choice !== 'computer') {
        if (!current && op.action !== 'create') fail(409, '原记录已删除，不能自动恢复');
        const account = await this.workspace.resolveMobileAccount(entry.userId, this.workspace.config.ownerId);
        if (!account?.valid || !can(account.user, this.workspace.config.ownerId, op.entity, op.action)) fail(403, '原提交账号权限已撤销，不能自动写入此原稿');
        changes = input.choice === 'phone' ? op.changes : Object.fromEntries(Object.entries(op.changes).filter(([key]) => input.phoneFields?.includes(key)));
        for (const group of policy.entities[op.entity].groups) { const selected = group.filter(k => Object.hasOwn(changes, k)), touched = group.filter(k => Object.hasOwn(op.changes, k)); if (selected.length && selected.length !== touched.length) fail(400, '关联字段需要一起采用手机或电脑内容'); }
        if (Object.keys(changes).length) { const draft = structuredClone(next.data); await this.apply(draft, user, op, changes); next.data = draft; }
      }
      entry.receipt = { operationId: op.operationId, recordId: op.recordId, status: 'saved', workspaceVersion: next.version + 1, resolvedChanges: changes, resolvedAt: new Date().toISOString(), resolvedBy: user.id };
      return entry.receipt;
    });
  }
  async handle(req, res, readBody) {
    const route = new URL(req.url, 'https://localhost').pathname.slice('/api/mobile/v2'.length);
    if (route === '/session/renew' && req.method === 'POST') { this.workspace.send(res, 200, await this.renew(req)); return; }
    const user = await this.authorize(req);
    if (route === '/snapshot' && req.method === 'GET') {
      const payload = (await this.snapshot(user)).payload;
      if (new URL(req.url, 'https://localhost').searchParams.get('known') === payload.etag) {
        const { data, finance, work, attachments, editRecords, editSchemas, ...envelope } = payload;
        this.workspace.send(res, 200, { ...envelope, unchanged: true });
      } else this.workspace.send(res, 200, payload);
      return;
    }
    if (route === '/operations' && req.method === 'POST') { this.workspace.send(res, 200, await this.submit(user, req.headers['x-device-id'], (await readBody(req)).operations)); return; }
    if (route === '/operations/status' && req.method === 'POST') { this.workspace.send(res, 200, await this.status(user, (await readBody(req)).operationIds)); return; }
    fail(404, '同步接口不存在');
  }
}
module.exports = { MobileSyncV2, metadata, can };
