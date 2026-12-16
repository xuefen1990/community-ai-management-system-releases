'use strict';

const { fail, revision } = require('./foundation-data-model');
const { housingIndex } = require('./housing-import');
const { houseMatch } = require('./property-reconciliation');

const base = '/community-housing';
const previewPath = base + '/delete-preview';
const isActive = row => !row.deletedAt && !row.deleted_at;
const byId = rows => new Map((rows || []).map(row => [row.id, row]));

function financialPropertyIds(db, retainMatchesFor) {
  const ids = new Set((db.propertyFeeBills || []).map(bill => bill.propertyId));
  const sites = byId(db.communitySites);
  for (const scope of db.propertyReconciliation || []) {
    let index;
    for (const row of scope.entries || []) {
      if (!['bill', 'order'].includes(row.kind)) continue;
      let id = row.propertyId;
      if (!id && sites.has(scope.siteId) && isActive(sites.get(scope.siteId))) {
        index ||= housingIndex(db, scope.siteId);
        id = houseMatch(index, row);
        if (id && id === retainMatchesFor) row.propertyId = id;
      }
      if (id) ids.add(id);
    }
  }
  return ids;
}

function linkedProperties(db) {
  const protectedIds = new Map();
  for (const table of ['communityPropertyPeople', 'communityLeases', 'communityMerchants', 'visitRecords', 'propertyRepairs']) {
    for (const row of db[table] || []) {
      const id = row.propertyId || row.property_id;
      if (id) protectedIds.set(id, '已关联业务记录');
    }
  }
  for (const row of db.propertyDirectory || []) if (row.kind === 'bindings') protectedIds.set(row.propertyId, '已关联业主认证');
  for (const id of financialPropertyIds(db)) protectedIds.set(id, '有物业账单或缴费记录');
  return protectedIds;
}

function locations(db) {
  const sites = byId(db.communitySites), buildings = byId(db.communityBuildings), units = byId(db.communityUnits);
  return row => {
    const unit = units.get(row.unitId), building = buildings.get(unit?.buildingId), site = sites.get(building?.siteId);
    return { siteName: site?.name || '未标注小区', address: [site?.name, building?.name, unit?.name, row.roomNo].filter(Boolean).join(' / '),
      valid: Boolean(unit && building && site && [unit, building, site].every(isActive)) };
  };
}

function preview(db, body) {
  if (!Array.isArray(body.ids) || !body.ids.length || body.ids.some(id => typeof id !== 'string' || !id)) {
    fail('INVALID_INPUT', '请先勾选房屋');
  }
  const ids = [...new Set(body.ids)], homes = byId(db.communityProperties), describe = locations(db);
  const protectedIds = linkedProperties(db), blocked = [], eligible = [], sites = new Set(), versions = [];
  for (const id of ids) {
    const home = homes.get(id);
    if (!home || !isActive(home)) fail('VERSION_CONFLICT', '选中的房屋已变化，请刷新列表后重新选择');
    const { siteName, address } = describe(home);
    sites.add(siteName);
    const reason = protectedIds.get(id);
    if (reason) blocked.push({ id, address, reason });
    else eligible.push(id);
    versions.push([id, revision(home), address, reason]);
  }
  return { total: ids.length, sites: [...sites], eligible, blocked, version: revision(versions) };
}

function recycle(db, body, now) {
  if (body.confirmation !== '确认删除') fail('INVALID_INPUT', '请手动输入“确认删除”');
  const selection = preview(db, body);
  if (body.version !== selection.version) fail('VERSION_CONFLICT', '房屋或关联记录已变化，请重新核对数量');
  if (!selection.eligible.length) fail('INVALID_INPUT', '所选房屋均有关联记录，只能停用');
  const ids = new Set(selection.eligible), date = now().toISOString();
  for (const home of db.communityProperties) {
    if (!ids.has(home.id)) continue;
    home.deletedAt = date;
    home.recycledAt = date;
  }
  return { affectedCount: ids.size, protectedCount: selection.blocked.length };
}

function recycledHomes(db) {
  const describe = locations(db);
  return { items: (db.communityProperties || []).filter(row => row.recycledAt).map(row => ({
    id: row.id, address: describe(row).address, recycledAt: row.recycledAt,
  })).sort((a, b) => b.recycledAt.localeCompare(a.recycledAt)) };
}

function restore(db, id) {
  const homes = db.communityProperties || [], home = homes.find(row => row.id === id && row.recycledAt);
  if (!home) fail('NOT_FOUND', '房屋已恢复或不存在');
  if (!locations(db)(home).valid) fail('CONFLICT', '原小区、楼栋或单元已停用，无法恢复');
  if (homes.some(row => isActive(row) && row.unitId === home.unitId && row.roomNo === home.roomNo)) fail('CONFLICT', '该单元已有相同房号，无法恢复');
  delete home.deletedAt;
  delete home.recycledAt;
  return { id };
}

module.exports = { previewPath, preview, financialPropertyIds, recycle, recycledHomes, restore };
