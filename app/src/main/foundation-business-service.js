'use strict';
const { previewResidentMerge, mergeResidents } = require('./foundation-resident-merge');
const { deleteResidents } = require('./foundation-resident-bulk-delete');
const { editorSnapshot, saveEditor } = require('./foundation-resident-editor');
const { householdRegistrationContext, registerHouseholdMember } = require('./foundation-household-member-registration');

const { mutateHouseholdTransaction } = require('./foundation-household-transactions');
const { readLand, mutateLand } = require('./foundation-land-service');
const { readFunds, mutateFunds } = require('./funds-workbook-service');
const { readBuildings, mutateBuildings } = require('./map-buildings');
const { randomUUID } = require('node:crypto');
const { buildPersonnelView, settingsView, upsertPeople, checkVersion, revision, derivedId, personRecordId, fail } = require('./foundation-data-model');
const { domainRows, mutateDomain } = require('./foundation-domains');
const { readCommunityRecords, mutateCommunityRecords, communityReadCollections } = require('./foundation-community-records');
const { previewHousingImport } = require('./housing-import');
const { issuePreview, historyPreview, routes: feeRoutes } = require('./property-fees');
const { previewPath: propertyFinancePreviewPath, propertyFinancePreview } = require('./property-finance');
const { previewPath: propertyReconciliationPreviewPath, preview: propertyReconciliationPreview, storageKeys: propertyReconciliationKeys } = require('./property-reconciliation');
const housingDisposal = require('./housing-disposal');
const housingPreviews = new Map([
  [housingDisposal.previewPath, housingDisposal.preview],
  ['/community-housing/import-preview', previewHousingImport], [feeRoutes.issuePreview, issuePreview], [feeRoutes.historyPreview, historyPreview],
  [propertyFinancePreviewPath, propertyFinancePreview],
  [propertyReconciliationPreviewPath, propertyReconciliationPreview],
]);
const WorkMode = require('../shared/work-mode');
const communityPath = /^\/(?:community-housing|meetings|service-records)(?:\/|$)/u;
const { analyzeFinanceRecords } = require('./finance-ledger-analysis');
const { calculateAccountBalance, validateOpeningBalance, localToday } = require('./finance-account-balance');
const { catalogOf, registerCategories, applyCategories } = require('./finance-category-service');
const { transactionBalances, saveTransactionOrder } = require('./finance-transaction-balances');
const { importFinanceBatch } = require('./finance-imports');
const { mutatePersonnelAction, groupUsage } = require('./foundation-personnel-actions');
const { householdLinks, mutateHouseholdLink } = require('./foundation-households');
const { dutyPlans, mutateDuty } = require('./foundation-duty');
const { dutyTasks, mutateDutyReference } = require('./foundation-duty-reference');
const { partyDues, mutateParty } = require('./foundation-party');
const { mutatePartyReference } = require('./foundation-party-reference');
const { documentRows } = require('./foundation-document-service');
const { templateRows: certificateTemplateRows, recordRows: certificateRecordRows, archivedRecordRows, readCertificateArchive, readCertificateResource, mutateCertificateResource } = require('./foundation-certificate-service');
const list = (value) => Array.isArray(value) ? value : [];
const str = (value) => value == null ? '' : String(value);
const collection = (db, primary, fallback) => list(db[primary]).length ? db[primary] : list(db[fallback || primary]);
const residentCollections = ['/people', '/households', '/village-groups', '/special-categories', '/household-link-groups', '/system-settings'];

function collectionViews(db, getPersonnel) {
  const versioned = record => ({ ...structuredClone(record), version: revision(record) });
  const loaders = new Map([
    ['/people', () => getPersonnel().people], ['/households', () => getPersonnel().households],
    ['/village-groups', () => getPersonnel().villageGroups], ['/system-settings', () => settingsView(db)],
    ['/special-categories', () => list(db.specialCategories).map(versioned)],
    ['/household-link-groups', () => householdLinks(db, getPersonnel())],
    ['/dictionaries', () => [...list(db.foundationDictionaries).filter(item => item.category !== 'duty_category').map(versioned), ...dutyTasks(db)]],
    ['/documents', () => documentRows(db)], ['/certificate-templates', () => certificateTemplateRows(db)],
    ['/certificate-records', () => certificateRecordRows(db)], ['/duty/plans', () => dutyPlans(db)],
    ['/party/dues', () => partyDues(db)], ['/audit-logs', () => list(db.residentOperationLog).map(versioned)],
    ['/operation-logs', () => list(db.operationLogs).map(versioned)],
  ]);
  for (const path of ['/finance-records', '/land-parcels', '/service-records', '/duty/people',
    '/party/branches', '/party/members', '/party/meetings', '/import-jobs']) {
    loaders.set(path, () => domainRows(db, path));
  }
  const loaded = new Map();
  return {
    has: path => loaders.has(path),
    get(path) {
      if (!loaded.has(path)) loaded.set(path, loaders.get(path)());
      return loaded.get(path);
    },
  };
}

function page(items, params) {
  let filtered = items;
  const keyword = (params.get('keyword') || '').trim().toLocaleLowerCase();
  if (keyword) filtered = filtered.filter(item => ['name', 'idCard', 'externalIdCard', 'phone', 'householdNo', 'summary', 'visitorName', 'content', 'title', 'recordNo', 'personName']
    .some(key => str(item[key]).toLocaleLowerCase().includes(keyword)));
  for (const key of ['category', 'recordKind', 'domain', 'partyMemberId', 'dueYear', 'personType', 'theme', 'storageArea']) {
    if (params.get(key)) filtered = filtered.filter(item => str(item[key]) === params.get(key));
  }
  if (params.get('startDate')) filtered = filtered.filter(item => !item.endDate || item.endDate >= params.get('startDate'));
  if (params.get('endDate')) filtered = filtered.filter(item => !item.startDate || item.startDate <= params.get('endDate'));
  const limit = Math.min(100000, Math.max(1, Number(params.get('limit')) || 100000));
  const offset = Math.max(0, Number(params.get('offset')) || 0);
  return { items: structuredClone(filtered.slice(offset, offset + limit)), total: filtered.length, limit, offset, revision: revision(filtered) };
}

class FoundationBusinessService {
  constructor({ store, authorize, now = () => new Date(), uuid = randomUUID }) {
    if (!store || typeof store.update !== 'function') throw new TypeError('A transactional database store is required');
    if (typeof authorize !== 'function') throw new TypeError('An authorization callback is required');
    this.store = store;
    this.authorize = authorize;
    this.now = now;
    this.uuid = uuid;
    this.readPromise = null;
    this.derivedCache = null;
    this.mutationQueue = Promise.resolve();
  }

  // Every burst still reads the authoritative store. Reuse derived DTOs only
  // when its complete content hash matches, including account/extension edits
  // that do not increment legacy version fields. Nothing is persisted here.
  async load() {
    if (!this.readPromise) {
      const previous = this.derivedCache;
      const read = this.store.readIfChanged
        ? this.store.readIfChanged(previous?.token)
        : this.store.read().then(database => ({database}));
      const pending = read.then(({database, token, unchanged}) => {
        if (unchanged) return previous.value;
        const fingerprint = revision(database);
        if (previous?.fingerprint === fingerprint) {
          this.derivedCache = { ...previous, token };
          return previous.value;
        }
        let personnel;
        const getPersonnel = () => personnel ??= buildPersonnelView(database);
        const value = { fingerprint, database, get personnel() { return getPersonnel(); },
          views: collectionViews(database, getPersonnel), residentRevisions: null, balances: null };
        this.derivedCache = { fingerprint, value, token };
        return value;
      });
      this.readPromise = pending;
      pending.finally(() => { if (this.readPromise === pending) this.readPromise = null; }).catch(() => {});
    }
    return this.readPromise;
  }

  async request(input = {}) {
    try {
      if (typeof input.path !== 'string' || !input.path.startsWith('/api/v3/')) fail('INVALID_PATH', '业务接口路径不正确');
      const url = new URL(input.path, 'http://foundation.local');
      const path = url.pathname.slice('/api/v3'.length).replace(/\/$/, '');
      const method = str(input.method || 'GET').toUpperCase();
      const disposalRequest = [housingDisposal.previewPath, '/community-housing/batch-delete', '/community-housing/recycle-bin'].includes(path) || /^\/community-housing\/properties\/[^/]+\/deactivate$/u.test(path);
      const actionMethod = disposalRequest ? 'DELETE' : method === 'POST' && housingPreviews.has(path) ? 'GET'
        : method === 'POST' && ['/service-records/batch-delete', '/community-housing/clear-all'].includes(path) ? 'DELETE'
        : method === 'POST' && (path === '/land-parcels/batch-patch' || path === '/land-parcels/import-row' && input.body?.id) ? 'PATCH' : method;
      const scope = { method: actionMethod, path, domain: input.domain || input.body?.domain || url.searchParams.get('domain') || '', workspaceContext: input.body?.workspaceContext, personId: url.searchParams.get('personId') };
      const access = await this.authorize(scope);
      if (communityPath.test(path) && this.store.requestCommunityBusiness) {
        const forwarded = await this.store.requestCommunityBusiness(input);
        if (forwarded) {
          if (method !== 'GET') { this.readPromise = null; this.derivedCache = null; }
          return forwarded;
        }
      }
      if (method === 'POST' && housingPreviews.has(path)) {
        await this.mutationQueue.catch(() => {});
        const database = path === propertyReconciliationPreviewPath && this.store.readCollections
          ? await this.store.readCollections(propertyReconciliationKeys) : await this.store.read();
        return { ok: true, data: housingPreviews.get(path)(database, input.body || {}) };
      }
      if (method === 'GET' && (path === '/work-mode' || path === '/dashboard/member-overview' || /^\/certificate-archive(?:\/[^/]+)?$/u.test(path))) {
        const forwarded = await this.store.requestSharedRead?.(input);
        if (forwarded) return forwarded;
      }
      // Shared host and member desktops must run this transaction at the
      // authoritative workspace, rather than persisting a whole-DB patch.
      if (/^\/funds-workbooks(?:\/residents-preview)?$/.test(path) && this.store.requestFundsWorkbookBusiness) {
        const forwarded = await this.store.requestFundsWorkbookBusiness(input);
        if (forwarded) {
          this.readPromise = null;
          if (method !== 'GET' || !this.store.readIfChanged) this.derivedCache = null;
          return forwarded;
        }
      }
      if(/^\/certificate-(?:templates|records|residents|ai-drafts?)(?:\/|$)/.test(path)&&this.store.requestCertificateBusiness){const forwarded=await this.store.requestCertificateBusiness(input);if(forwarded){this.readPromise=null;if(method!=='GET'||!this.store.readIfChanged)this.derivedCache=null;return forwarded;}}
      if (method === 'GET') {
        await this.mutationQueue.catch(() => {});
        return { ok: true, data: await this.read(path, url.searchParams, access) };
      }
      if (method === 'POST' && path === '/people/merge-preview') {
        await this.mutationQueue.catch(() => {});
        if (await this.store.isRemoteChild?.()) fail('HOST_REQUIRED', '请在保存数据的主电脑上合并居民档案');
        return { ok:true, data:previewResidentMerge(await this.store.read(), input.body || {}) };
      }
      if (method === 'POST' && path === '/finance-balance-preview') {
        await this.mutationQueue.catch(() => {});
        const { database, views } = await this.load();
        if (!Array.isArray(input.body?.rows) || input.body.rows.length > 20000) fail('INVALID_INPUT', '预览记录数量不正确');
        const rows = input.body.rows.map((row, index) => ({ ...row, id: `preview-${index}`, importBatchId: 'balance-preview', sourceSheetName: row.sheetName, transactionOrder: Number.MAX_SAFE_INTEGER - 20000 + index }));
        const result = transactionBalances([...views.get('/finance-records'), ...rows], database.financeOpeningBalance, { today: localToday(this.now()) });
        return { ok: true, data: { ...result, items: result.items.filter(row => row.importBatchId === 'balance-preview') } };
      }
      // The AI certificate composer saves its local draft with PUT. Keep the
      // mutation surface explicit: PUT is accepted only for that draft
      // resource, while all other business resources retain their existing
      // POST/PATCH/DELETE contract.
      const allowedMutation = ['POST', 'PATCH', 'DELETE'].includes(method)
        || (method === 'PUT' && ['/certificate-ai-draft', '/community-housing/field-defs'].includes(path));
      if (!allowedMutation) fail('METHOD_NOT_ALLOWED', '不支持此业务操作');
      const operation = this.mutationQueue.catch(() => {}).then(async () => {
        const authorization = await this.authorize(scope);
        if(path.startsWith('/funds-workbooks') && !['save','create'].includes(input.body?.action)) {
          if(typeof this.store.createBackup!=='function')fail('BACKUP_UNAVAILABLE','无法创建业务修改前备份');
          const backup=await this.store.createBackup();if(backup?.ok!==true)fail('BACKUP_UNAVAILABLE','备份失败，未修改项目或居民资料');
        }
        const remoteChild = await this.store.isRemoteChild?.();
        if (method === 'POST' && path === '/people/merge') {
          if (remoteChild) fail('HOST_REQUIRED', '请在保存数据的主电脑上合并居民档案');
          if (typeof this.store.createBackup !== 'function') fail('BACKUP_UNAVAILABLE', '无法创建合并前备份，未修改档案');
          const backup = await this.store.createBackup();
          if (!backup?.ok) fail('BACKUP_UNAVAILABLE', '合并前备份失败，未修改档案');
        }
        const referenceWrite = ['/party/member-save', '/party/member-remove', '/party/dues/batch', '/duty/schedule', '/duty/tasks'].some(base => path === base || path.startsWith(`${base}/`));
        if (referenceWrite && !remoteChild && !(await this.store.read()).foundationPartyDutyCompatibilityVersion) {
          if (typeof this.store.createBackup !== 'function') fail('BACKUP_UNAVAILABLE', '首次整理党员和值班数据前无法创建备份，请重试');
          await this.store.createBackup();
        }
        const outcome = await this.store.update(async database => {
          const currentAuthorization = await this.authorize(scope);
          const result = await this.mutate(database, method, path, input.body || {}, { ...authorization, ...currentAuthorization, remoteChild });
          if (referenceWrite && !remoteChild) database.foundationPartyDutyCompatibilityVersion = 1;
          return result;
        });
        this.readPromise = null;
        this.derivedCache = null;
        return { ok: true, data: outcome.result };
      });
      this.mutationQueue = operation;
      return await operation;
    } catch (error) { return { ok: false, error: { code: error.code || 'BUSINESS_ERROR', message: error.message || '业务操作失败' } }; }
  }

  async read(path, params, access) {
    if (path === '/dashboard/owner-search') {
      const {searchCounts,searchKeys}=require('./dashboard-queue');
      const db=this.store.readCollections ? await this.store.readCollections(searchKeys) : await this.store.read();
      return searchCounts(db,params.get('q'));
    }
    if (path === '/dashboard/owner-queue') {
      const {dashboardQueue,keys} = require('./dashboard-queue');
      const db = this.store.readCollections ? await this.store.readCollections(keys) : await this.store.read();
      return dashboardQueue(db,localToday(this.now()));
    }
    if (path === '/work-mode') {
      const database = this.store.readCollections ? await this.store.readCollections(['foundationSettings','settings']) : await this.store.read();
      return { mode: WorkMode.fromDatabase(database), configured: Object.hasOwn(WorkMode.modes, database.foundationSettings?.[WorkMode.setting] ?? database.settings?.[WorkMode.setting]) };
    }
    if (/^\/certificate-archive(?:\/[^/]+)?$/u.test(path)) return readCertificateArchive(await this.store.read(), path, params);
    if (path === '/dashboard/member-overview') {
      const database = await this.store.read();
      const today = localToday(this.now());
      const month = today.slice(0, 7);
      const { totals: { incomeCents, expenseCents, balanceCents } } = analyzeFinanceRecords(domainRows(database, '/finance-records'), { startDate: `${month}-01`, endDate: today });
      const people = buildPersonnelView(database).people.filter(person => person.registryStatus !== '已注销');
      const monthCertificates = archivedRecordRows(database).filter(row => String(row.issuedAt || '').slice(0, 7) === month);
      return { month, finance: { incomeCents, expenseCents, balanceCents }, counts: {
        residents: people.length, households: new Set(people.map(person => person.householdId).filter(Boolean)).size,
        party: domainRows(database, '/party/members').length, visits: domainRows(database, '/service-records').length,
        duty: dutyPlans(database).length, work: list(database.workItems).length, land: domainRows(database, '/land-parcels').length,
        funds: list(database.fundsWorkbookProjects).length,
        documents: documentRows(database).filter(row => row.storageArea === 'archives').length, certificates: monthCertificates.length,
      } };
    }
    const keys = communityReadCollections(path);
    if (keys) {
      const database = this.store.readCollections ? await this.store.readCollections(keys) : (await this.load()).database;
      return readCommunityRecords(database, path, params, [], { now: this.now, ...access });
    }
    const snapshot = await this.load();
    const { database, views } = snapshot;
    if (communityPath.test(path)) return readCommunityRecords(database, path, params, snapshot.personnel.people, { now: this.now });
    if (path === '/statistics/revision') return { revision: snapshot.fingerprint };
    if (path === '/people/collection-revisions') {
      snapshot.residentRevisions ??= Object.fromEntries(residentCollections.map(key => [key, revision(views.get(key))]));
      return { revisions: { ...snapshot.residentRevisions } };
    }
    if (path === '/map-buildings') return readBuildings(database);
    if((path.endsWith('/residents-preview')||['preview','review'].includes(params.get('residentLinks'))) && path.startsWith('/funds-workbooks'))await this.authorize({method:'GET',path:'/people'});
    const funds=readFunds(database,path,params);if(funds)return funds;
    const land = path.startsWith('/land-parcels') && readLand(database, path, path.startsWith('/land-parcels/context/') ? snapshot.personnel : null);
    if (land) return land;
    if (path === '/duty/tasks') return page(dutyTasks(database), params);
    if (['/party/context/people', '/duty/context/people'].includes(path)) return page(snapshot.personnel.people.map(person => ({
      id: person.id, version: person.version, name: person.name, idCard: person.idCard, phone: person.phone,
      villageGroupId: person.villageGroupId, villageGroupName: person.villageGroupName,
      registryStatus: person.registryStatus, registryType: person.registryType, includeInPop: person.includeInPop,
      tags: person.tags, ...(path.startsWith('/party/') ? { party_info: person.party_info || person.customFields?.party_info } : {}),
    })), params);
    if (['/party/context/village-groups', '/duty/context/village-groups'].includes(path)) return page(snapshot.personnel.villageGroups, params);
    if (path === '/party/context/special-categories') return page(list(database.specialCategories).filter(row => /党员|党组织|积极分子|申请人|发展对象/.test(row.name || '')), params);
    if (path === '/finance-categories') return { categories: catalogOf(database) };
    if (path === '/finance-opening-balance') return { openingBalance: structuredClone(database.financeOpeningBalance || null) };
    if (path === '/finance-account-balance') return calculateAccountBalance(views.get('/finance-records'), database.financeOpeningBalance, { asOfDate: params.get('asOfDate'), today: localToday(this.now()) });
    if (['/finance-balance-review', '/finance-records', '/finance-analysis'].includes(path)) {
      const today = localToday(this.now());
      if (snapshot.balances?.today !== today) snapshot.balances = {
        today, value: transactionBalances(views.get('/finance-records'), database.financeOpeningBalance, { today }),
      };
      const balances = snapshot.balances.value;
      if (path === '/finance-balance-review') return { ...structuredClone(balances), includesFullLedger: true };
      if (path === '/finance-records') return page(balances.items, params);
      return analyzeFinanceRecords(balances.items, { startDate: params.get('startDate'), endDate: params.get('endDate') });
    }
    if (path === '/finance-imports') return page(list(database.financeImportBatches), params);
    if(path.startsWith('/certificate-residents')||path==='/certificate-records/link-review')await this.authorize({method:'GET',path:'/people'});
    const certificate = readCertificateResource(database, path, params);
    if (certificate) return certificate;
    if (path === '/people/editor') return editorSnapshot(database, params.get('id'));
    const householdRegistration = path.match(/^\/households\/([^/]+)\/member-registration$/);
    if (householdRegistration) return householdRegistrationContext(database, decodeURIComponent(householdRegistration[1]));
    if (path === '/people/revision') return { revision: snapshot.personnel.revision };
    if (path === '/dashboard/overview') {
      const active = snapshot.personnel.people.filter(person => person.registryStatus !== '已注销');
      return { overview: { totalActivePeople: active.length, totalHouseholds: new Set(active.map(p => p.householdId).filter(Boolean)).size,
        totalLandCount: views.get('/land-parcels').length, totalDocs: views.get('/documents').length,
        monthCertCount: views.get('/certificate-records').filter(record => str(record.createdAt || record.created_at).startsWith(this.now().toISOString().slice(0, 7))).length } };
    }
    if (path === '/dashboard/profile') return { profile: structuredClone(database.settings || {}) };
    if (path === '/village-groups' && params.get('checkUsage') === '1') {
      await this.authorize({method:'DELETE',path});
      return page(groupUsage(database,views.get(path)),params);
    }
    if (path === '/audit-logs' && params.get('includeSettings') === '1') {
      const changes = list(database.operationLogs).filter(row => row.source === 'settings-center');
      const rows = [...views.get(path), ...changes].sort((a,b) => Date.parse(b.createdAt || b.time) - Date.parse(a.createdAt || a.time));
      return page(rows, params);
    }
    if (views.has(path)) return page(views.get(path), params);
    const base = path.slice(0, path.lastIndexOf('/'));
    const id = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1));
    if (views.has(base)) {
      const item = views.get(base).find(record => str(record.id) === id);
      if (!item) fail('NOT_FOUND', '记录不存在');
      return { item: structuredClone(item) };
    }
    fail('NOT_IMPLEMENTED', `此接口尚未完成适配：${path}`);
  }

  mutate(database, method, path, body, authorization) {
    if (communityPath.test(path)) return mutateCommunityRecords(database, method, path, body, {
      authorize: this.authorize, now: this.now, uuid: this.uuid, actor: authorization?.actor,
      getPeople: () => buildPersonnelView(database).people,
      createBackup: () => this.store.createBackup?.(),
    }).then(result => {
      this.log(database, `${method} ${path}`, [result.item?.id || result.meeting?.id || result.id].filter(Boolean));
      return result;
    });
    if(path.startsWith('/funds-workbooks'))return mutateFunds(database,method,path,body,{authorize:this.authorize,now:this.now,uuid:this.uuid,createBackup:()=>this.store.createBackup?.(),sourceDirectory:require('node:path').join(this.store.dataDirectory||'', 'funds-workbook-sources')});
    if (path === '/land-parcels/batch-patch' || path === '/land-parcels/import-row') return mutateLand(database,method,path,body,{authorize:this.authorize,now:this.now,uuid:this.uuid});
    if (path.startsWith('/land-parcels') && ['currentTransfer','transferHistory'].some(key => Object.hasOwn(body.changes || body,key))) fail('INVALID_INPUT','流转资料请通过流转登记保存');
    if (/^\/households\/[^/]+(?:\/split)?$/.test(path) && (method === 'PATCH' || method === 'POST' && path.endsWith('/split'))) return (async () => {
      if (method === 'POST') await this.authorize({method:'PATCH',path:'/households'});
      const result = mutateHouseholdTransaction(database,method,path,body,{now:this.now,uuid:this.uuid});
      if (!result.replayed && !authorization?.remoteChild) this.log(database, path.endsWith('/split')?'居民分户':'修改整户户号', result.recordIds);
      return result;
    })();
    if (/^\/map-buildings(?:\/|$)/.test(path)) return mutateBuildings(database, method, path, body, { authorize: this.authorize, now: this.now, uuid: this.uuid });
    if (method === 'DELETE' && path === '/people') return deleteResidents(database, body, { now: this.now, uuid: this.uuid });
    if (method === 'PATCH' && path === '/finance-transaction-order') {
      const result = saveTransactionOrder(database, body, { now: this.now, uuid: this.uuid, today: localToday(this.now()) });
      if (!authorization?.remoteChild) this.log(database, '审核财务同日交易顺序', result.recordIds);
      return result;
    }
    if (method === 'PATCH' && path === '/finance-reclassifications') {
      const result = applyCategories(database, body, { now: this.now, uuid: this.uuid });
      if (!authorization?.remoteChild) this.log(database, '智能整理收支科目', result.recordIds);
      return result;
    }
    if (method === 'PATCH' && path === '/finance-opening-balance') {
      validateOpeningBalance(body, localToday(this.now()));
      const previous = database.financeOpeningBalance || null;
      if (body.baseVersion !== (previous?.version || 0)) fail('VERSION_CONFLICT', '期初余额已被修改，请重新打开设置');
      database.financeOpeningBalance = { startDate: body.startDate, amountCents: body.amountCents,
        version: (previous?.version || 0) + 1, updatedAt: this.now().toISOString() };
      this.log(database, '设置财务期初余额', []);
      database.operationLogs[database.operationLogs.length - 1].changes = { previous: structuredClone(previous), current: structuredClone(database.financeOpeningBalance) };
      return { openingBalance: structuredClone(database.financeOpeningBalance) };
    }
    if (method === 'POST' && path === '/finance-imports') {
      const result = importFinanceBatch(database, body, { now: this.now, uuid: this.uuid });
      if (!authorization?.remoteChild) this.log(database, '财务 Excel 导入', result.recordIds || []);
      return result;
    }
    if (method === 'PATCH' && path === '/people/editor') return saveEditor(database, body, { authorize: this.authorize, now: this.now, uuid: this.uuid }).then(result => {
      this.log(database, '编辑居民资料与收款账户', [body.id]);
      return result;
    });
    const householdMember = path.match(/^\/households\/([^/]+)\/members$/);
    if (method === 'POST' && householdMember) {
      const result = registerHouseholdMember(database, decodeURIComponent(householdMember[1]), body, {
        now: this.now,
        uuid: this.uuid,
        checkWrite: existing => {
          if (authorization?.personWriteActions && !authorization.personWriteActions.includes(existing ? 'update' : 'create')) {
            fail('FORBIDDEN', '当前账号没有保存此居民档案的权限');
          }
        },
      });
      this.log(database, result.action, [result.person.id]);
      return result;
    }
    const certificateResult = mutateCertificateResource(database, method, path, body, { now: this.now, uuid: this.uuid });
    if (certificateResult) { this.log(database, `${method} ${path}`, [certificateResult.item?.id || certificateResult.id].filter(Boolean)); return certificateResult; }
    for (const mutate of [mutateHouseholdLink, mutateDutyReference, mutateDuty, mutatePartyReference, mutateParty]) {
      const result = mutate(database, method, path, body, { now: this.now, uuid: this.uuid });
      if (result) { if (!authorization?.remoteChild) this.log(database, `${method} ${path}`, result.recordIds || [result.item?.id || result.id].filter(Boolean)); return result; }
    }
    const personnelResult = mutatePersonnelAction(database, method, path, body, { now: this.now, uuid: this.uuid });
    if (personnelResult) { this.log(database, `${method} ${path}`, personnelResult.items?.map(item => item.id) || []); return personnelResult; }
    const domainResult = mutateDomain(database, method, path, body, { now: this.now, uuid: this.uuid });
    if (domainResult) { if (path.startsWith('/finance-records') && domainResult.item) registerCategories(database, [domainResult.item]); if (!authorization?.remoteChild) this.log(database, `${method} ${path}`, [domainResult.item?.id || domainResult.id]); return domainResult; }
    if (method === 'POST' && path === '/people/merge') return mergeResidents(database, body, { now:this.now, uuid:this.uuid });
    if (method === 'POST' && path === '/people/batch-upsert') {
      const outcome = upsertPeople(database, body.items, { now: this.now, uuid: this.uuid, validateIdentity: true,
        checkWrite: existing => {
          if (authorization?.personWriteActions && !authorization.personWriteActions.includes(existing ? 'update' : 'create')) fail('FORBIDDEN', '当前账号没有保存此居民档案的权限');
        } });
      if (outcome.upserted.length) this.log(database, '居民档案保存', outcome.upserted.map(item => item.id));
      return outcome;
    }
    if (method === 'DELETE' && /^\/people\/[^/]+$/.test(path)) {
      const id = decodeURIComponent(path.slice('/people/'.length));
      const index = list(database.personnel).findIndex((record, recordIndex) => personRecordId(record, recordIndex) === id);
      if (index < 0) fail('NOT_FOUND', '居民档案不存在');
      const record = database.personnel[index];
      checkVersion(record, body.baseVersion);
      // Keep the complete resident recoverable, including extension fields.
      (database.foundationDeletedResidents ||= []).push({ id: this.uuid(), person: structuredClone(record), deletedAt: this.now().toISOString() });
      database.personnel.splice(index, 1);
      this.log(database, '居民档案删除', [record.id]);
      return { deleted: true, id: record.id };
    }
    if (method === 'PATCH' && path === '/work-mode') {
      if (!Object.hasOwn(WorkMode.modes, body.mode)) fail('INVALID_INPUT', '请选择社区居委会模式或村委模式');
      const previous = WorkMode.fromDatabase(database);
      if (previous !== body.mode) this.logSetting(database, '工作模式', previous === 'village' ? '村委' : '社区居委会',
        body.mode === 'village' ? '村委' : '社区居委会', authorization);
      database.foundationSettings = { ...database.foundationSettings, [WorkMode.setting]: body.mode };
      return { mode: body.mode, configured: true };
    }
    if (method === 'PATCH' && path === '/system-settings') {
      if (!body.changes || typeof body.changes !== 'object' || Array.isArray(body.changes)) fail('INVALID_INPUT', '设置格式不正确');
      for (const key of Object.keys(body.changes)) {
        if (key === WorkMode.setting) fail('INVALID_INPUT', '请在菜单设置中切换工作模式');
        if (['__proto__', 'constructor', 'prototype'].includes(key)) fail('INVALID_INPUT', '设置名称不正确');
      }
      // Record only known display fields. Never serialize a settings payload or model credentials.
      const current = Object.fromEntries(settingsView(database).map(({key,value}) => [key,value]));
      const names = { name_category:'姓名和文件类型', name_idcard_category:'姓名、证件号和文件类型',
        group_name_category:'小组、姓名和文件类型', landcode_landname_category:'地块编号、名称和文件类型', keep_original:'原文件名' };
      for (const [key, label, display] of [
        ['village_name','单位名称', value => typeof value === 'string' ? value.trim().slice(0,80) : '未设置'],
        ['watermark_enabled','单位水印', value => value ? '开启' : '关闭'],
        ['naming_template','归档命名', value => Object.hasOwn(names,value) ? names[value] : '默认规则'],
        ['map_zoom_level','地图缩放级别', value => Number.isFinite(Number(value)) ? String(Number(value)) : '默认'],
        ['map_center_coordinates','大屏中心位置', value => value ? '已设置' : '未设置'],
      ]) {
        if (!Object.hasOwn(body.changes,key) || current[key] === body.changes[key]) continue;
        const before = display(current[key]), after = display(body.changes[key]);
        if (before !== after || key === 'map_center_coordinates') this.logSetting(database, label, before, before === after ? '重新定位' : after, authorization);
      }
      database.foundationSettings = { ...(database.foundationSettings || {}), ...structuredClone(body.changes) };
      if (Object.hasOwn(body.changes, 'village_name')) {
        database.settings ||= {};
        database.settings.villageName = str(body.changes.village_name).trim();
      }
      return { items: settingsView(database) };
    }
    if (method === 'POST' && path === '/village-groups') {
      const name = str(body.name).trim();
      if (!name) fail('INVALID_INPUT', '居民组名称不能为空');
      const existing = buildPersonnelView(database).villageGroups.find(group => group.name === name);
      if (existing) return { group: existing, item: existing };
      const record = { id: derivedId('group', name), name, sortOrder: list(database.village_groups).length };
      (database.village_groups ||= []).push(record);
      return { group: { ...record, version: revision(record) }, item: { ...record, version: revision(record) } };
    }
    // Unsupported mutations fail visibly. Never acknowledge a save that has
    // not been mapped to the authoritative database and extension contracts.
    fail('NOT_IMPLEMENTED', `此操作尚未完成适配：${method} ${path}`);
  }

  logSetting(database, action, before, after, authorization) {
    (database.operationLogs ||= []).push({ id:this.uuid(), createdAt:this.now().toISOString(),
      source:'settings-center', domain:'settings', operator:authorization?.settingsOperator || '', action, before, after });
  }

  log(database, action, residentIds) {
    (database.operationLogs ||= []).push({ id: this.uuid(), action, residentIds, createdAt: this.now().toISOString(), source: 'foundation' });
  }
}

module.exports = { FoundationBusinessService, collectionViews, page };
