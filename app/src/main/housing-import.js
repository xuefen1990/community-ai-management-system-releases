'use strict';

const { fail, revision } = require('./foundation-data-model');

const text = value => String(value ?? '').trim();
const normalized = value => text(value).normalize('NFKC').replace(/\s+/gu, '').toUpperCase();
const fields = ['area', 'ownerName', 'ownerPhone', 'remarks'];
const active = records => (records || []).filter(row => !row.deletedAt && !row.deleted_at);
const key = (...parts) => JSON.stringify(parts);
const block = (row, message) => ({ row: row.row, address: text(row.address), status: 'blocked', message });

function locationName(value, kind) {
  const name = normalized(value);
  return name.replace(kind === 'building' ? /(?:号楼|栋|幢|楼)$/u : /(?:单元)$/u, '') || name;
}
const unitKey = value => ['无单元', '默认单元'].includes(text(value)) ? '无单元' : locationName(value, 'unit');

function indexBy(rows, getKey) {
  const index = new Map();
  for (const row of rows) {
    const id = getKey(row);
    const group = index.get(id);
    if (group) group.push(row); else index.set(id, [row]);
  }
  return index;
}

function positiveDecimal(value) {
  const source = normalized(value).replace(/(?:㎡|M2|平方米|元)$/u, '').replace(/,/gu, '');
  return /^\d{1,9}(?:\.\d{1,6})?$/u.test(source) ? source : '';
}

function housingIndex(db, siteId) {
  const site = active(db.communitySites).find(row => row.id === siteId);
  if (!site) fail('NOT_FOUND', '请选择已有小区');
  const buildings = active(db.communityBuildings).filter(row => row.siteId === siteId);
  const buildingIds = new Set(buildings.map(row => row.id));
  const units = active(db.communityUnits).filter(row => buildingIds.has(row.buildingId));
  const byUnit = new Map(units.map(row => [row.id, row]));
  const properties = active(db.communityProperties).filter(row => byUnit.has(row.unitId));
  const buildingsByName = indexBy(buildings, row => locationName(row.name, 'building'));
  const unitsByName = indexBy(units, row => key(row.buildingId, unitKey(row.name)));
  const homesByAddress = indexBy(properties, row => key(row.unitId, normalized(row.roomNo)));
  const byBuildingId = new Map(buildings.map(row => [row.id, row]));
  return { site, properties, byUnit, byBuildingId, buildingsByName, unitsByName, homesByAddress };
}

function locate(index, row, buildingId, noUnit) {
  if (row.locationConflict) return { error: '独立字段与综合地址不一致，请核对原表或取消综合地址对应' };
  if (text(row.site) && normalized(row.site) !== normalized(index.site.name)) return { error: '原表小区与所选小区不一致' };
  const roomNo = text(row.roomNo);
  if (!roomNo || !/[\p{L}\p{N}]/u.test(roomNo)) return { error: '缺少有效房号' };
  const fixed = buildingId ? index.byBuildingId.get(buildingId) : null;
  const buildingName = text(fixed?.name || row.building);
  if (!buildingName || buildingId && !fixed) return { error: '请选择楼栋或识别楼栋列' };
  if (fixed && text(row.building) && locationName(row.building, 'building') !== locationName(fixed.name, 'building')) {
    return { error: '原表楼栋与所选楼栋不一致' };
  }
  const buildingKey = locationName(buildingName, 'building');
  const matches = fixed ? [fixed] : index.buildingsByName.get(buildingKey) || [];
  if (matches.length > 1) return { error: '存在同名楼栋，请明确选择楼栋' };
  const building = matches[0];
  const noUnitName = name => ['无单元', '默认单元'].includes(text(name));
  if (noUnit && text(row.unit) && !noUnitName(row.unit)) return { error: '原表有单元，请核对“无单元”选项' };
  const unitName = noUnit || noUnitName(row.unit) ? '无单元' : text(row.unit);
  if (!unitName) return { error: '请补充单元，确实没有单元时可选“无单元”' };
  const normalizedUnit = unitKey(unitName);
  const units = building ? index.unitsByName.get(key(building.id, normalizedUnit)) || [] : [];
  if (units.length > 1) return { error: '存在同名单元，请先核对房屋台账' };
  const unit = units[0];
  if (building && unitName === '未标注单元' && index.properties.some(item => item.unitId !== unit?.id
      && index.byUnit.get(item.unitId)?.buildingId === building.id && normalized(item.roomNo) === normalized(roomNo))) {
    return { error: '现有楼栋中已有同房号，请核对单元' };
  }
  const homes = unit ? index.homesByAddress.get(key(unit.id, normalized(roomNo))) || [] : [];
  if (homes.length > 1) return { error: '存在重复房号，请先核对现有台账' };
  return {
    key: key(building?.id || buildingKey, unit?.id || normalizedUnit, normalized(roomNo)),
    buildingKey, unitKey: normalizedUnit,
    buildingId: building?.id, buildingName: building?.name || buildingName, unitId: unit?.id,
    unitName: unit?.name || unitName, roomNo: homes[0]?.roomNo || roomNo, existing: homes[0],
  };
}

function validateBatch(body) {
  if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length > 10000 ||
      body.rows.some(row => !row || typeof row !== 'object' || !Number.isSafeInteger(row.row))) {
    fail('INVALID_INPUT', '请选择含有效数据的工作表，每批最多 10000 行');
  }
}

function previewHousingImport(db, body) {
  validateBatch(body);
  const index = housingIndex(db, body.siteId);
  const groups = new Map();
  const blocked = [];
  for (const row of body.rows) {
    const target = locate(index, row, body.buildingId, body.noUnit);
    if (target.error) { blocked.push(block(row, target.error)); continue; }
    const area = positiveDecimal(row.area);
    if (text(row.area) && (!area || Number(area) <= 0)) { blocked.push(block(row, '建筑面积应为大于零的数值')); continue; }
    const values = { area, ownerName: text(row.ownerName), ownerPhone: text(row.ownerPhone), remarks: text(row.remarks) };
    const group = groups.get(target.key) || { ...target, row: row.row, sourceRows: [], address: text(row.address), candidates: {} };
    group.sourceRows.push(row.row);
    for (const field of fields) {
      if (!values[field]) continue;
      const options = group.candidates[field] ||= [];
      if (!options.includes(values[field])) options.push(values[field]);
    }
    groups.set(target.key, group);
  }
  const items = [...groups.values()].map(({ existing, candidates, ...item }) => {
    if (item.unitName === '未标注单元' && item.sourceRows.length > 1) {
      return { ...item, status: 'blocked', message: '同一楼栋房号重复且单元不明，请核对原表' };
    }
    const changes = {};
    const conflicts = {};
    for (const [field, options] of Object.entries(candidates)) {
      const current = text(existing?.[field]);
      const same = value => field === 'area' ? !!current && Number(positiveDecimal(current)) === Number(value) : value === current;
      if (options.length > 1 || current && !same(options[0])) conflicts[field] = { current, options };
      else if (!current) changes[field] = options[0];
    }
    const status = Object.keys(conflicts).length ? 'review' : !existing ? 'new' : Object.keys(changes).length ? 'fill' : 'same';
    return { ...item, existingId: existing?.id, recordVersion: existing && revision(existing), status, changes, conflicts };
  });
  const result = { siteId: index.site.id, items: [...items, ...blocked].sort((a, b) => a.row - b.row) };
  return { ...result, version: revision(result) };
}

function acceptedHousingRows(db, body) {
  const preview = previewHousingImport(db, body);
  if (body.version !== preview.version) fail('VERSION_CONFLICT', '房屋或导入内容已变化，请重新预览');
  return preview.items.flatMap(item => {
    if (item.status === 'blocked' || item.status === 'same') return [];
    const changes = { ...item.changes };
    for (const [field, conflict] of Object.entries(item.conflicts)) {
      const picked = body.decisions?.[item.row]?.[field];
      if (picked === undefined) return [];
      if (picked !== '' && !conflict.options.includes(picked)) fail('INVALID_INPUT', '所选值不在核对结果中');
      if (picked !== '' && picked !== conflict.current) changes[field] = picked;
    }
    return !item.existingId || Object.keys(changes).length ? [{ ...item, changes }] : [];
  });
}

function batchSource(body) {
  return { fileName: text(body.fileName).slice(0, 255), sheetName: text(body.sheetName).slice(0, 100) };
}

module.exports = { active, acceptedHousingRows, batchSource, housingIndex, locate, positiveDecimal, previewHousingImport, text, validateBatch };
