'use strict';

const { fail, revision, checkVersion } = require('./foundation-data-model');
const { domainRows, mutateDomain } = require('./foundation-domains');
const { acceptedHousingRows, batchSource } = require('./housing-import');
const { getPropertyFees, mutatePropertyFees, routes: feeRoutes } = require('./property-fees');
const operations = require('./property-operations');
const propertyFinance = require('./property-finance');
const propertyReconciliation = require('./property-reconciliation');

const directory = require('./property-directory');
const disposal = require('./housing-disposal');

const housing = '/community-housing';
const meetings = '/meetings';
const visits = '/service-records';
const structure = {
  sites: { key: 'communitySites', title: '小区', required: 'name', fields: ['name', 'code', 'gridLeaderName', 'gridLeaderPhone', 'gridWorkerName', 'gridWorkerPhone'] },
  buildings: { key: 'communityBuildings', title: '楼栋', required: 'name', parent: ['sites', 'siteId'], fields: ['name', 'code', 'siteId'] },
  units: { key: 'communityUnits', title: '单元', required: 'name', parent: ['buildings', 'buildingId'], fields: ['name', 'code', 'buildingId'] },
  properties: { key: 'communityProperties', title: '房屋', required: 'roomNo', parent: ['units', 'unitId'],
    fields: ['name', 'unitId', 'roomNo', 'gridId', 'propertyType', 'useStatus', 'floorLabel', 'area', 'address', 'threeSmallType', 'remarks', 'isThreeSmall', 'ownerName', 'ownerPhone'] },
};
const related = {
  people: { key: 'communityPropertyPeople', title: '住户', required: 'personId', fields: ['personId', 'relationType', 'startDate', 'endDate', 'remarks', 'isCurrent'] },
  merchants: { key: 'communityMerchants', title: '商户', required: 'name', fields: ['name', 'businessType', 'status', 'responsiblePersonId', 'responsibleName', 'licenseNo', 'contactPhone', 'remarks', 'attachments'] },
  leases: { key: 'communityLeases', title: '租约', required: 'tenantName', fields: ['contractNo', 'landlordPersonId', 'landlordName', 'tenantPersonId', 'tenantName', 'startDate', 'endDate', 'rentAmount', 'status', 'remarks', 'attachmentPaths'] },
};
const meeting = { key: 'communityMeetings', title: '会议', required: 'title',
  fields: ['title', 'meetingType', 'meetingTime', 'fourTwoStep', 'location', 'host', 'recorder', 'expectedCount', 'attendees', 'topics', 'content', 'photos', 'attachments', 'watermarkStyle'] };

const list = value => Array.isArray(value) ? value : [];
const text = value => String(value ?? '').trim();
const active = record => !record.deletedAt && !record.deleted_at;
const rows = (db, table) => list(db[table.key]).filter(active);
const is = (path, base) => path === base || path.startsWith(base + '/');
const convertPath = (path, base) => path.slice(base.length).split('/').filter(Boolean).map(decodeURIComponent);
const timestamp = context => context.now().toISOString();

function rowOf(db, table, id) {
  const row = rows(db, table).find(item => String(item.id) === String(id));
  if (!row) fail('NOT_FOUND', table.title + '记录不存在，可能已由其他人删除');
  return row;
}

function page(items, params) {
  const limit = Math.min(100000, Math.max(1, Math.trunc(Number(params.get('limit'))) || 100000));
  const offset = Math.max(0, Math.trunc(Number(params.get('offset'))) || 0);
  return { items: items.slice(offset, offset + limit).map(item => ({ ...item, version: item.version ?? revision(item) })),
    total: items.length, limit, offset };
}

function contains(value, part) {
  return text(value).toLocaleLowerCase().includes(text(part).toLocaleLowerCase());
}

function housingScope(db, type, id) {
  const all = rows(db, structure.properties);
  if (!id || type === 'all') return all;
  if (type === 'properties') return all.filter(item => item.id === id);
  const buildingIds = new Set(rows(db, structure.buildings).filter(item => item.siteId === id || item.id === id).map(item => item.id));
  const unitIds = new Set(rows(db, structure.units).filter(item => buildingIds.has(item.buildingId) || item.id === id).map(item => item.id));
  return all.filter(item => unitIds.has(item.unitId));
}

function ageAt(person, date) {
  const birth = text(person.birthDate || person.birthday || person.birth_date).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(birth)) return null;
  const age = Number(date.slice(0, 4)) - Number(birth.slice(0, 4)) - (date.slice(5) < birth.slice(5) ? 1 : 0);
  return age >= 0 && age < 130 ? age : null;
}

function scopeStats(db, people, type, id, context) {
  const properties = housingScope(db, type, id);
  const ids = new Set(properties.map(item => item.id));
  const inhabitants = new Set(rows(db, related.people).filter(item => ids.has(item.propertyId) && item.isCurrent !== false).map(item => item.personId));
  const population = { total: 0, maleCount: 0, femaleCount: 0, seniorCount: 0, laborCount: 0, minorCount: 0, ageBuckets: [] };
  const today = timestamp(context).slice(0, 10);
  const buckets = [0, 18, 35, 45, 60, 80].map((min, index, values) => ({ min, max: values[index + 1] ?? Infinity, male: 0, female: 0 }));
  for (const person of people) {
    if (!inhabitants.has(person.id)) continue;
    population.total++;
    const gender = person.gender || person.sex;
    if (gender === '男') population.maleCount++;
    if (gender === '女') population.femaleCount++;
    const age = ageAt(person, today);
    if (age == null) continue;
    if (age < 18) population.minorCount++;
    else if (age >= 60) population.seniorCount++;
    else population.laborCount++;
    const bucket = buckets.find(item => item.min <= age && age < item.max);
    if (gender === '男') bucket.male++;
    if (gender === '女') bucket.female++;
  }
  population.ageBuckets = buckets.map(({ min, max, male, female }) => ({ label: Number.isFinite(max) ? `${min}–${max - 1}岁` : `${min}岁以上`, male, female }));
  const byStatus = Object.fromEntries(['self_occupied', 'rented', 'vacant', 'shop', 'other'].map(status => [status, properties.filter(item => item.useStatus === status).length]));
  const housing = { propertyCount: properties.length, ...byStatus, threeSmallCount: properties.filter(item => item.isThreeSmall).length };
  population.unknownGenderCount = population.total - population.maleCount - population.femaleCount;
  const grids = rows(db, structure.sites).filter(site => site.gridLeaderName || site.gridWorkerName)
    .filter(site => type !== 'sites' || !id || id === site.id)
    .map(site => ({ ...site, propertyCount: housingScope(db, 'sites', site.id).filter(item => ids.has(item.id)).length }));
  return { population, housing, grids };
}

function housingList(db, tableKey, params) {
  const table = structure[tableKey];
  let items = rows(db, table);
  if (table.parent && params.get(table.parent[1])) items = items.filter(item => item[table.parent[1]] === params.get(table.parent[1]));
  if (params.get('keyword')) items = items.filter(item => [item.name, item.roomNo, item.address, item.ownerName, item.ownerPhone].some(value => contains(value, params.get('keyword'))));
  if (tableKey !== 'properties') return page(items, params);

  const knownProperties = new Map(items.map(item => [item.id, {
    visitCount: 0, pendingRectificationCount: 0, merchantCount: 0, activeLeaseCount: 0,
    residentNames: [], ownerNames: item.ownerName ? [item.ownerName] : [], tenantNames: [], merchantNames: [], leaseEndDates: [],
  }]));
  for (const item of rows(db, related.people)) {
    const stats = knownProperties.get(item.propertyId);
    if (!stats || item.isCurrent === false) continue;
    const names = stats[item.relationType === 'tenant' ? 'tenantNames' : item.relationType === 'owner' ? 'ownerNames' : 'residentNames'];
    if (item.personName && !names.includes(item.personName)) names.push(item.personName);
  }
  for (const item of rows(db, related.merchants)) {
    const stats = knownProperties.get(item.propertyId);
    if (!stats) continue;
    stats.merchantCount++;
    stats.merchantNames.push(item.name);
  }
  for (const item of rows(db, related.leases)) {
    const stats = knownProperties.get(item.propertyId);
    if (!stats) continue;
    if (item.endDate) stats.leaseEndDates.push(item.endDate);
    if (!['expired', 'terminated'].includes(item.status)) stats.activeLeaseCount++;
  }
  for (const record of domainRows(db, visits)) {
    const stats = knownProperties.get(record.propertyId || record.property_id);
    if (!stats || !active(record)) continue;
    stats.visitCount++;
    if (pendingVisit(record)) stats.pendingRectificationCount++;
  }
  return page(items.map(item => ({ ...item, ...knownProperties.get(item.id), version: revision(item) })), params);
}

function readHousingStatistics(db, year, people, context) {
  const today = context.now().toLocaleDateString('sv-SE');
  const empty = () => ({
    propertyCount: 0, area: 0, vacant: 0, rented: 0, shops: 0, threeSmall: 0,
    activeLeases: 0, linkedRooms: 0, inspections: 0, pending: 0,
  });
  const totals = empty();
  const sites = new Map(rows(db, structure.sites).map(site => [site.id, { id: site.id, name: site.name, ...empty() }]));
  const buildings = rows(db, structure.buildings);
  const overview = { siteCount: sites.size, buildingCount: buildings.length, areaCount: 0, leasesDueWithin45Days: 0, roomsWithPending: 0 };
  const unassigned = { id: null, name: '未分配小区', buildingCount: 0, ...empty() };
  for (const site of sites.values()) site.buildingCount = 0;
  const siteByBuilding = new Map(buildings.map(item => {
    const site = sites.get(item.siteId) || unassigned;
    site.buildingCount++;
    return [item.id, site];
  }));
  const siteByUnit = new Map(rows(db, structure.units).map(item => [item.id, siteByBuilding.get(item.buildingId)]));
  const properties = rows(db, structure.properties);
  const siteByProperty = new Map(properties.map(item => [item.id, siteByUnit.get(item.unitId) || unassigned]));
  const residents = new Set(people.map(person => String(person.id)));
  const linkedRooms = new Set(), tenantRooms = new Set(), linkedPeople = new Set();
  const businessRooms = new Set(rows(db, related.merchants).map(item => item.propertyId));
  const rentalRooms = new Set();
  const leaseExpiry = { overdue: 0, month: 0, quarter: 0, halfYear: 0, later: 0, unknown: 0 };
  const threeSmallTypes = new Map();
  const propertyTypes = new Map();
  const pendingRooms = new Set();
  const useStatus = { self_occupied: 0, rented: 0, partly_rented: 0, vacant: 0, shop: 0, other: 0 };

  for (const item of rows(db, related.people)) {
    if (!siteByProperty.has(item.propertyId) || item.isCurrent === false || !residents.has(String(item.personId))) continue;
    linkedPeople.add(String(item.personId));
    linkedRooms.add(item.propertyId);
    if (item.relationType === 'tenant') tenantRooms.add(item.propertyId);
  }
  for (const item of rows(db, related.leases)) {
    const site = siteByProperty.get(item.propertyId);
    const start = text(item.startDate).slice(0, 10), end = text(item.endDate).slice(0, 10);
    if (!site || item.status === 'terminated' || (start && start > today)) continue;
    const days = (Date.parse(end) - Date.parse(today)) / 86400000;
    if (item.status === 'expired' && !(days < 0)) continue;
    if (days <= 45) overview.leasesDueWithin45Days++;
    if (days < 0) {
      leaseExpiry.overdue++;
      continue;
    }
    const range = !Number.isFinite(days) ? 'unknown' : days <= 30 ? 'month' : days <= 90 ? 'quarter' : days <= 180 ? 'halfYear' : 'later';
    leaseExpiry[range]++;
    rentalRooms.add(item.propertyId);
    totals.activeLeases++;
    site.activeLeases++;
  }
  for (const item of properties) {
    const site = siteByProperty.get(item.id);
    const status = Object.hasOwn(useStatus, item.useStatus) ? item.useStatus : 'other';
    useStatus[status]++;
    const type = text(item.propertyType) || 'other';
    propertyTypes.set(type, (propertyTypes.get(type) || 0) + 1);
    const area = Number(text(item.area).replace(/\s*(㎡|平方米|平米|平|m²|m2)$/iu, '').trim());
    const hasArea = Number.isFinite(area) && area > 0;
    if (hasArea) overview.areaCount++;
    const isRented = ['rented', 'partly_rented'].includes(status) || rentalRooms.has(item.id) || tenantRooms.has(item.id);
    const isShop = status === 'shop' || ['shop', 'mixed'].includes(item.propertyType) || businessRooms.has(item.id);
    if (item.isThreeSmall) {
      const label = text(item.threeSmallType) || '未分类';
      threeSmallTypes.set(label, (threeSmallTypes.get(label) || 0) + 1);
    }
    for (const stats of [totals, site]) {
      stats.propertyCount++;
      if (hasArea) stats.area += area;
      stats.vacant += Number(status === 'vacant');
      stats.rented += Number(isRented);
      stats.shops += Number(isShop);
      stats.threeSmall += Number(Boolean(item.isThreeSmall));
      stats.linkedRooms += Number(linkedRooms.has(item.id));
    }
  }
  for (const item of visitRows(db)) {
    if (visitScene(item) !== 'housing' || (year && year !== 'all' && text(item.recordDate).slice(0, 4) !== year)) continue;
    const pending = Number(pendingVisit(item));
    totals.inspections++;
    totals.pending += pending;
    const site = siteByProperty.get(item.propertyId);
    if (site) {
      site.inspections++;
      site.pending += pending;
      if (pending) pendingRooms.add(item.propertyId);
    }
  }
  overview.roomsWithPending = pendingRooms.size;
  const siteRows = [...sites.values()].sort((a, b) => b.propertyCount - a.propertyCount || a.name.localeCompare(b.name, 'zh-CN'));
  if (unassigned.propertyCount) siteRows.push(unassigned);
  return { totals: { ...totals, linkedPeople: linkedPeople.size }, overview, sites: siteRows, useStatus, leaseExpiry,
    propertyTypes: [...propertyTypes], threeSmallTypes: [...threeSmallTypes] };
}

function readHousing(db, path, params, people, context) {
  if (path === directory.root) return directory.list(db, params, context);
  if (path === housing + '/recycle-bin') return disposal.recycledHomes(db);
  if (path === propertyFinance.root) return propertyFinance.readPropertyFinance(db, params, context);
  if (path === propertyReconciliation.root + '/evidence') return propertyReconciliation.evidenceChoices(db, params);
  if (path === propertyReconciliation.root + '/legacy-candidates') return propertyReconciliation.legacyCandidates(db, params);
  if (path === propertyReconciliation.root + '/transfer-candidates') return propertyReconciliation.transferCandidates(db, params);
  if (is(path, propertyReconciliation.root)) return propertyReconciliation.read(db, path, params);
  if (path === operations.base) return operations.readOperations(db, params);
  if (path === feeRoutes.ledger) return getPropertyFees(db, params);
  const [type, id, sub] = convertPath(path, housing);
  if (type === 'field-defs' && !id) return { items: list(db.communityHousingFields) };
  if (type === 'scope-stats' && !id) return scopeStats(db, people, params.get('scopeType'), params.get('scopeId'), context);
  if (type === 'statistics' && !id) return readHousingStatistics(db, params.get('year'), people, context);
  if (type === 'people-properties' && !id) {
    const personIds = new Set((params.get('personIds') || '').split(','));
    const properties = new Map(rows(db, structure.properties).map(item => [item.id, item]));
    return page(rows(db, related.people).filter(item => personIds.has(item.personId) && properties.has(item.propertyId))
      .map(item => ({ ...item, property: properties.get(item.propertyId) })), params);
  }
  if (!Object.hasOwn(structure, type)) fail('NOT_FOUND', '房屋管理项目不存在');
  if (!id) return housingList(db, type, params);
  const parent = rowOf(db, structure[type], id);
  if (!sub) return { item: { ...parent, version: revision(parent) } };
  if (type !== 'properties' || !Object.hasOwn(related, sub)) fail('NOT_FOUND', '房屋关联项目不存在');
  const byId = new Map(people.map(person => [String(person.id), person]));
  return page(rows(db, related[sub]).filter(item => item.propertyId === id).map(item => {
    if (sub === 'merchants') return { ...item, responsibleName: byId.get(String(item.responsiblePersonId))?.name || item.responsibleName || '' };
    if (sub === 'leases') return { ...item,
      tenantName: byId.get(String(item.tenantPersonId))?.name || item.tenantName || '',
      landlordName: byId.get(String(item.landlordPersonId))?.name || item.landlordName || '' };
    const person = byId.get(String(item.personId));
    return { ...item, personName: person?.name || item.personName, personPhone: person?.phone || '', personIdCard: person?.idCard || '' };
  }), params);
}

function pendingVisit(item) {
  return !['已办结', '已办理', '已处理', '已完成', 'closed', 'completed'].includes(item.status);
}

function visitScene(item) {
  if (item.propertyId || item.property_id || item.scene === 'housing' || item.recordKind === 'housing') return 'housing';
  return item.recordKind === 'work' || item.scene === 'work' ? 'work' : 'visit';
}

const inspectionLabel = value => typeof value === 'string' ? value.replaceAll('三小场所', '九小场所') : value;

function visitRows(db) {
  return domainRows(db, visits).filter(active).map(item => ({ ...item, recordDate: item.recordDate || item.visitDate,
    matterType: inspectionLabel(item.matterType), workType: inspectionLabel(item.workType), visitType: inspectionLabel(item.visitType),
    propertyId: item.propertyId || item.property_id || null, record_kind: item.recordKind }));
}

function scopedVisits(db, all, params, today) {
  const prop = params.get('propertyId');
  const site = params.get('siteId');
  const properties = site ? new Set(housingScope(db, 'sites', site).map(item => item.id)) : null;
  const status = params.get('status');
  const urgency = params.get('urgency');
  const cadre = params.get('cadre');
  const filter = inspectionLabel(params.get('typeFilter'));
  const start = params.get('startDate');
  const end = params.get('endDate');
  const keyword = params.get('keyword');
  const stat = params.get('statFilter');
  return all.filter(item => {
    const date = (item.recordDate || item.visitDate || '').slice(0, 10);
    if (params.get('scene') && visitScene(item) !== params.get('scene')) return false;
    if (params.get('recordKind') && item.recordKind !== params.get('recordKind')) return false;
    if (prop && item.propertyId !== prop || properties && !properties.has(item.propertyId)) return false;
    if (params.get('householdId') && (item.householdId || item.household_id) !== params.get('householdId')) return false;
    if (filter && ![item.recordKind, item.matterType, item.workType, item.visitType].includes(filter)) return false;
    if (status && status !== 'all' && item.status !== status || urgency && urgency !== 'all' && (item.urgency || item.urgencyLevel) !== urgency) return false;
    if (cadre && !contains([item.cadreId, item.cadreName, ...list(item.cadreIds), ...list(item.cadreNames)].join(' '), cadre)) return false;
    if (start && date < start || end && date > end) return false;
    if ((stat === 'pending') && !pendingVisit(item)) return false;
    if ((stat === 'overdue' || params.get('onlyDue') === 'true') && !overdueVisit(item, today)) return false;
    return !keyword || [item.visitorName, item.visitorPhone, item.content, item.summary, item.cadreName, item.matterType, item.result, item.workOrderNo, item.propertyAddress]
      .some(value => contains(value, keyword));
  });
}

function overdueVisit(item, today) {
  const due = item.followDate || item.follow_date || item.dueDate || item.deadline || item.deadlineDate;
  return Boolean(due && due <= today && pendingVisit(item));
}

function readVisits(db, path, params, today) {
  const all = visitRows(db);
  const [id] = convertPath(path, visits);
  if (id === 'summary') {
    const sceneCounts = Object.fromEntries(['visit', 'work', 'housing'].map(scene => [scene, all.filter(item => visitScene(item) === scene).length]));
    const scoped = params.get('scene') ? all.filter(item => visitScene(item) === params.get('scene')) : all;
    return { total: scoped.length, sceneCounts,
      pending: scoped.filter(pendingVisit).length, overdueCount: scoped.filter(item => overdueVisit(item, today)).length,
      globalStats: { ...sceneCounts, pending: all.filter(pendingVisit).length, overdue: all.filter(item => overdueVisit(item, today)).length,
        pendingNoHousing: all.filter(item => visitScene(item) !== 'housing' && pendingVisit(item)).length,
        overdueNoHousing: all.filter(item => visitScene(item) !== 'housing' && overdueVisit(item, today)).length } };
  }
  if (id) {
    const item = all.find(record => String(record.id) === id);
    if (!item) fail('NOT_FOUND', '诉求或巡查记录不存在');
    return { item, record: item };
  }
  const filtered = scopedVisits(db, all, params, today);
  filtered.sort((left, right) => text(right.recordDate).localeCompare(text(left.recordDate)));
  return page(filtered, params);
}

// Queries in this list can be answered without materializing the resident directory.
const houseStructureKeys = Object.values(structure).map(table => table.key);
const communityCollections = new Map([
  [directory.root, directory.storageKeys],
  [housing + '/recycle-bin', houseStructureKeys],
  ...['sites', 'buildings', 'units'].map(type => [housing + '/' + type, [structure[type].key]]),
  [housing + '/field-defs', ['communityHousingFields']],
  [housing + '/properties', [structure.properties.key, ...Object.values(related).map(table => table.key), 'visitRecords']],
  [feeRoutes.ledger, [...houseStructureKeys, 'propertyFeeRates', 'propertyFeeBills', 'propertyFeeImportBatches', 'propertyCompanies']],
  [propertyFinance.root, ['communitySites', 'propertyFinanceEntries', 'propertyFinanceImports', propertyReconciliation.collection]],
  [operations.base, ['communitySites', 'propertyFacilities', 'propertyRepairs']],
]);
function communityReadCollections(path) {
  if (is(path, propertyReconciliation.root)) return propertyReconciliation.storageKeys;
  if (is(path, meetings)) return [meeting.key];
  if (is(path, visits)) return ['visitRecords', ...houseStructureKeys];
  return communityCollections.get(path);
}

function readCommunityRecords(db, path, params, people, context) {
  if (is(path, housing)) return readHousing(db, path, params, people, context);
  if (is(path, visits)) return readVisits(db, path, params, timestamp(context).slice(0, 10));
  if (!is(path, meetings)) return null;
  const [id, extra] = convertPath(path, meetings);
  if (extra) fail('NOT_FOUND', '会议记录不存在');
  if (id) { const item = rowOf(db, meeting, id); return { meeting: { ...item, version: revision(item) } }; }
  const keyword = params.get('keyword');
  const type = params.get('meetingType');
  const items = rows(db, meeting).filter(item => (!type || item.meetingType === type)
    && (!keyword || [item.title, item.location, item.host, item.content].some(value => contains(value, keyword))));
  return page(items.sort((left, right) => text(right.meetingTime).localeCompare(text(left.meetingTime))), params);
}

function saveRow(db, table, changes, id, context, { body = changes } = {}) {
  const current = id ? rowOf(db, table, id) : null;
  if (current && (table === meeting || body.baseVersion != null)) checkVersion(current, body.baseVersion);
  const row = current ? { ...current } : { id: context.uuid(), createdAt: timestamp(context) };
  for (const key of [...table.fields, 'customFields']) {
    if (Object.hasOwn(changes, key)) row[key] = structuredClone(changes[key]);
  }
  if (table === structure.properties) {
    row.propertyType ||= 'residential';
    row.useStatus ||= 'self_occupied';
  }
  if (table === related.leases && !text(row.tenantName) && row.tenantPersonId) row.tenantName = text(context.people.get(String(row.tenantPersonId))?.name);
  for (const key of ['personId', 'tenantPersonId', 'landlordPersonId', 'responsiblePersonId']) {
    if (changes[key] && !context.people.has(String(changes[key]))) fail('INVALID_INPUT', '请选择当前工作区的居民档案');
  }
  if (table === related.people && row.personId) {
    row.personName = context.people.get(String(row.personId))?.name || row.personName;
    row.isCurrent ??= true;
  }
  row[table.required] = text(row[table.required]);
  if (!row[table.required]) fail('INVALID_INPUT', '请填写' + table.title + '必填信息');
  if (table.parent) rowOf(db, structure[table.parent[0]], row[table.parent[1]]);
  if (table === meeting && (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/u.test(text(row.meetingTime)) || !text(row.meetingType))) {
    fail('INVALID_INPUT', '请填写会议类型和召开时间');
  }
  if (Object.values(structure).includes(table)) {
    const duplicate = rows(db, table).some(item => item.id !== id
      && (!table.parent || item[table.parent[1]] === row[table.parent[1]]) && item[table.required] === row[table.required]);
    if (duplicate) fail('CONFLICT', '此位置已登记同名' + table.title);
  }
  if (changes.propertyId) row.propertyId = changes.propertyId;
  row.updatedAt = timestamp(context);
  db[table.key] ||= [];
  const index = current ? db[table.key].indexOf(current) : -1;
  if (index < 0) db[table.key].push(row);
  else db[table.key][index] = row;
  return { ...row, version: revision(row) };
}

function findOrCreate(db, tableName, name, hierarchy, context) {
  const table = structure[tableName];
  const existing = rows(db, table).find(item => item.name === name && (!table.parent || item[table.parent[1]] === hierarchy[table.parent[1]]));
  return existing || saveRow(db, table, { name, ...hierarchy }, null, context);
}

function importHousing(db, body, context) {
  if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length > 10000) fail('INVALID_INPUT', '每次可导入 1 至 10000 行房屋资料');
  const mode = body.mode || 'supplement';
  if (!['overwrite', 'supplement', 'insert_only'].includes(mode)) fail('INVALID_INPUT', '导入方式不正确');
  const mapped = new Set(list(body.mappedFields));
  const result = { createdProperties: 0, updatedProperties: 0, skippedExisting: 0, skippedRows: 0, failedRows: 0, createdMerchants: 0, linkedPeople: 0, details: [] };
  for (const [index, raw] of body.rows.entries()) {
    const siteName = text(raw.siteName), buildingName = text(raw.buildingName), unitName = text(raw.unitName) || '默认单元', roomNo = text(raw.roomNo);
    const detail = { rowNo: raw._rowNo || index + 1, siteName, buildingName, unitName, roomNo };
    if (!siteName || !buildingName || !unitName || !roomNo) {
      result.failedRows++;
      result.details.push({ ...detail, status: 'failed', note: '缺少小区、楼栋、单元或房号' });
      continue;
    }
    const site = findOrCreate(db, 'sites', siteName, {}, context);
    const building = findOrCreate(db, 'buildings', buildingName, { siteId: site.id }, context);
    const unit = findOrCreate(db, 'units', unitName, { buildingId: building.id }, context);
    const property = rows(db, structure.properties).find(item => item.unitId === unit.id && item.roomNo === roomNo);
    if (property && !['overwrite', 'supplement'].includes(mode)) {
      result.skippedExisting++;
      result.details.push({ ...detail, status: 'skipped', note: '已存在同一房屋' });
      continue;
    }
    const values = { unitId: unit.id, roomNo };
    for (const key of [...structure.properties.fields, 'customFields']) {
      if (!Object.hasOwn(raw, key) || ['unitId', 'roomNo'].includes(key)) continue;
      if (!property || (!mapped.size || mapped.has(key) || key === 'customFields') &&
          (mode !== 'supplement' || property[key] == null || property[key] === '')) values[key] = raw[key];
    }
    const saved = saveRow(db, structure.properties, values, property?.id, context);
    const merchantName = text(raw.merchantName);
    if (merchantName && !rows(db, related.merchants).some(merchant => merchant.propertyId === saved.id && merchant.name === merchantName)) {
      saveRow(db, related.merchants, { propertyId: saved.id, name: merchantName, businessType: raw.businessType, licenseNo: raw.licenseNo }, null, context);
      result.createdMerchants++;
    }
    const resident = text(raw.personName || raw.ownerName);
    const matches = resident ? [...context.people.values()].filter(person => person.name === resident && (!raw.personPhone || person.phone === raw.personPhone)) : [];
    if (matches.length === 1 && !rows(db, related.people).some(item => item.propertyId === saved.id && item.personId === matches[0].id)) {
      saveRow(db, related.people, { propertyId: saved.id, personId: matches[0].id, relationType: 'owner', isCurrent: true }, null, context);
      result.linkedPeople++;
    }
    result[property ? 'updatedProperties' : 'createdProperties']++;
    result.details.push({ ...detail, status: property ? 'updated' : 'created' });
  }
  return result;
}

async function applyHousingImport(db, body, context) {
  const accepted = acceptedHousingRows(db, body);
  if (!accepted.length) return { count: 0 };
  if (accepted.some(item => item.existingId)) await context.authorize({ method: 'PATCH', path: housing });
  if (!(await context.createBackup?.())?.ok) fail('BACKUP_UNAVAILABLE', '备份失败，房屋资料未修改');
  const batch = { id: context.uuid(), siteId: body.siteId, ...batchSource(body), importedAt: timestamp(context), rows: [] };
  const people = new Map();
  for (const person of context.people.values()) {
    const key = JSON.stringify([text(person.name), text(person.phone)]);
    if (!people.has(key)) people.set(key, []);
    people.get(key).push(person);
  }
  const existingOwnerLinks = new Set(rows(db, related.people).filter(row => row.relationType === 'owner' && row.isCurrent !== false)
    .map(row => row.propertyId));
  const newBuildings = new Map(), newUnits = new Map();
  for (const item of accepted) {
    const buildingId = item.buildingId || newBuildings.get(item.buildingKey)
      || findOrCreate(db, 'buildings', item.buildingName, { siteId: body.siteId }, context).id;
    newBuildings.set(item.buildingKey, buildingId);
    const unitKey = JSON.stringify([buildingId, item.unitKey]);
    const unitId = item.unitId || newUnits.get(unitKey) || findOrCreate(db, 'units', item.unitName, { buildingId }, context).id;
    newUnits.set(unitKey, unitId);
    const saved = saveRow(db, structure.properties, { unitId, roomNo: item.roomNo, ...item.changes }, item.existingId, context);
    const matches = people.get(JSON.stringify([text(saved.ownerName), text(saved.ownerPhone)])) || [];
    if (saved.ownerName && saved.ownerPhone && matches.length === 1 && !existingOwnerLinks.has(saved.id)) {
      saveRow(db, related.people, { propertyId: saved.id, personId: matches[0].id, relationType: 'owner' }, null, context);
    }
    batch.rows.push({ id: saved.id, sourceRows: item.sourceRows, action: item.existingId ? 'updated' : 'created' });
  }
  (db.housingImportBatches ||= []).push(batch);
  return { count: accepted.length, batch };
}

function deleteHousing(db, type, id, context) {
  // Include inactive descendants so that historical billing locations survive hierarchy cleanup.
  const protectedIds = disposal.financialPropertyIds(db);
  const bindingHomes = new Set(list(db.propertyDirectory).filter(row => row.kind === 'bindings').map(row => row.propertyId));
  const buildings = new Map(list(db.communityBuildings).map(row => [row.id, row]));
  const units = new Map(list(db.communityUnits).map(row => [row.id, row]));
  for (const home of list(db.communityProperties)) {
    if (!home.recycledAt && !protectedIds.has(home.id) && !bindingHomes.has(home.id)) continue;
    const buildingId = units.get(home.unitId)?.buildingId;
    const keys = { properties: home.id, units: home.unitId, buildings: buildingId, sites: buildings.get(buildingId)?.siteId };
    if (!type || keys[type] === id) fail('CONFLICT', home.recycledAt ? '范围内有回收站房屋，请先恢复并核对' : bindingHomes.has(home.id) ? '范围内有业主认证记录，只能单独停用房屋' : '范围内有物业账单或缴费记录，只能单独停用房屋');
  }
  const counts = {};
  const names = { sites: 'siteCount', buildings: 'buildingCount', units: 'unitCount', properties: 'propertyCount' };
  let parentIds;
  const hierarchy = Object.keys(structure);
  for (const name of hierarchy.slice(type ? hierarchy.indexOf(type) : 0)) {
    const table = structure[name];
    const selected = rows(db, table).filter(item => !id || (name === type ? item.id === id : parentIds.has(item[table.parent[1]])));
    counts[names[name]] = selected.length;
    parentIds = new Set(selected.map(item => item.id));
    for (const row of selected) row.deletedAt = timestamp(context);
  }
  for (const table of Object.values(related)) for (const row of rows(db, table)) {
    if (parentIds.has(row.propertyId)) row.deletedAt = timestamp(context);
  }
  for (const row of list(db.visitRecords)) if (parentIds.has(row.propertyId || row.property_id) && active(row)) {
    row.propertyId = row.property_id = null;
  }
  return counts;
}

async function mutateCommunityRecords(db, method, path, body, context) {
  if (is(path, directory.root)) return directory.save(db, path, method, body, context);
  if (path === housing + '/batch-delete' && method === 'POST') return disposal.recycle(db, body, context.now);
  if (path === housing + '/recycle-bin' && method === 'PATCH') return disposal.restore(db, body.id);
  const seen = context.getPeople();
  context.people = new Map(seen.map(person => [String(person.id), person]));
  if (is(path, meetings)) {
    const [id, extra] = convertPath(path, meetings);
    if (extra) fail('METHOD_NOT_ALLOWED', '不支持此会议操作');
    if (method === 'DELETE' && id) {
      const row = rowOf(db, meeting, id);
      checkVersion(row, body.baseVersion);
      row.deletedAt = timestamp(context);
      return { id };
    }
    if (method === 'PATCH' && id || method === 'POST' && !id) {
      return { meeting: saveRow(db, meeting, body.changes || body, id, context, { body }) };
    }
    fail('METHOD_NOT_ALLOWED', '不支持此会议操作');
  }
  if (path === visits + '/batch-delete' && method === 'POST') {
    await context.authorize({ method: 'DELETE', path: visits });
    const selection = list(body.selection);
    if (!selection.length || selection.length > 10000) fail('INVALID_INPUT', '请选择要删除的记录');
    for (const { id, baseVersion, version } of selection) {
      mutateDomain(db, 'DELETE', visits + '/' + String(id), { baseVersion: baseVersion ?? version }, context);
    }
    return { affectedCount: selection.length };
  }
  if (is(path, visits)) {
    const changes = { ...(method === 'PATCH' ? body.changes : body) };
    for (const key of ['propertyRepairId', 'propertyRepairSiteId', 'propertyRepairCompany', 'propertyRepairHandler', 'propertyRepairCompleted']) {
      delete changes[key];
    }
    if (method === 'PATCH' && (Object.hasOwn(changes, 'result') || Object.hasOwn(changes, 'handling_result'))) {
      const id = convertPath(path, visits)[0];
      if ((db.propertyRepairs || []).some(ticket => ticket.sourceId === id)) {
        if (Object.hasOwn(changes, 'result')) changes.handling_result = changes.result;
        else changes.result = changes.handling_result;
      }
    }
    if (changes.propertyId || changes.property_id) rowOf(db, structure.properties, changes.propertyId || changes.property_id);
    const result = mutateDomain(db, method, path, method === 'PATCH' ? { ...body, changes } : changes, context);
    if (method === 'PATCH' && result.record.propertyRepairId) {
      const saved = db.visitRecords.find(row => String(row.id) === String(result.record.id));
      operations.reflectVisitEdit(db, saved, changes, context);
      result.record.propertyRepairCompleted = saved.propertyRepairCompleted;
      result.record.version = revision(saved);
    }
    return result;
  }
  if (is(path, operations.base)) return operations.writeOperations(db, method, path, body, context);
  if (is(path, propertyReconciliation.root)) return propertyReconciliation.write(db, method, path, body, context);
  if (is(path, propertyFinance.root)) return propertyFinance.mutatePropertyFinance(db, method, path, body, context);
  const [type, id, sub, subId, more] = convertPath(path, housing);
  if (more) fail('NOT_FOUND', '房屋管理项目不存在');
  if (path === housing + '/reviewed-import' && method === 'POST') return applyHousingImport(db, body, context);
  if (path === feeRoutes.company && ((method === 'POST' && !body.id) || (method === 'PATCH' && body.id))) return mutatePropertyFees(db, path, body, context);
  if ((path === feeRoutes.rate && method === 'PATCH') ||
      (method === 'POST' && [feeRoutes.issue, feeRoutes.payment, feeRoutes.history].includes(path))) {
    if (path === feeRoutes.history && Object.values(body.decisions || {}).includes('replace')) {
      await context.authorize({ method: 'PATCH', path: feeRoutes.ledger });
    }
    return mutatePropertyFees(db, path, body, context);
  }
  if (type === 'import' && method === 'POST') {
    if (['overwrite', 'supplement'].includes(body.mode || 'supplement')) await context.authorize({ method: 'PATCH', path: housing });
    return importHousing(db, body, context);
  }
  if (type === 'clear-all' && method === 'POST') {
    await context.authorize({ method: 'DELETE', path: housing });
    const backup = await context.createBackup?.();
    if (backup?.ok !== true) fail('BACKUP_UNAVAILABLE', '清空前备份失败，房屋资料未被修改');
    return deleteHousing(db, null, null, context);
  }
  if (type === 'field-defs' && method === 'PUT') {
    if (!Array.isArray(body.fields) || body.fields.length > 100) fail('INVALID_INPUT', '房屋字段数量不正确');
    db.communityHousingFields = body.fields.map(field => {
      if (!text(field.fieldKey || field.key || field.name)) fail('INVALID_INPUT', '房屋字段名称不能为空');
      return { ...field, id: field.id || context.uuid() };
    });
    return { items: db.communityHousingFields };
  }
  if (type === 'properties' && sub === 'deactivate' && !subId && method === 'POST') {
    const home = rowOf(db, structure.properties, id);
    disposal.financialPropertyIds(db, id);
    home.disabledAt = home.deletedAt = timestamp(context);
    return { id };
  }
  if (!Object.hasOwn(structure, type)) fail('NOT_FOUND', '房屋管理项目不存在');
  const table = structure[type];
  if (type === 'properties' && id === 'batch' && method === 'POST') {
    const batch = list(body.rooms);
    if (!batch.length || batch.length > 200) fail('INVALID_INPUT', '每批最多登记 200 套房屋');
    const known = new Set(rows(db, table).filter(item => item.unitId === body.unitId).map(item => item.roomNo));
    const items = [];
    for (const row of batch) {
      const room = text(row.roomNo);
      if (known.has(room)) continue;
      items.push(saveRow(db, table, { ...body, ...row, unitId: body.unitId }, null, context));
      known.add(room);
    }
    return { items, createdCount: items.length, skippedCount: batch.length - items.length };
  }
  if (type === 'properties' && sub && Object.hasOwn(related, sub)) {
    rowOf(db, table, id);
    const resource = related[sub];
    if (method === 'POST' && !subId) {
      const existingId = body.id || (sub === 'people'
        ? rows(db, resource).find(item => item.propertyId === id && item.personId === body.personId && item.relationType === body.relationType && item.isCurrent !== false)?.id : null);
      if (existingId) {
        if (rowOf(db, resource, existingId).propertyId !== id) fail('NOT_FOUND', '房屋关联记录不存在');
        await context.authorize({ method: 'PATCH', path: housing });
      }
      return { item: saveRow(db, resource, { ...body, propertyId: id }, existingId, context) };
    }
    if (method === 'DELETE' && subId) {
      const row = rowOf(db, resource, subId);
      if (row.propertyId !== id) fail('NOT_FOUND', '房屋关联记录不存在');
      if (sub === 'people') { row.isCurrent = false; row.endDate ||= timestamp(context).slice(0, 10); }
      else row.deletedAt = timestamp(context);
      return { id: subId };
    }
  }
  if (!sub && method === 'DELETE' && id) {
    rowOf(db, table, id);
    return deleteHousing(db, type, id, context);
  }
  if (!sub && (method === 'PATCH' && id || method === 'POST' && !id)) {
    return { item: saveRow(db, table, body.changes || body, id, context, { body }) };
  }
  fail('METHOD_NOT_ALLOWED', '不支持此房屋操作');
}

module.exports = { communityReadCollections, readCommunityRecords, mutateCommunityRecords };
