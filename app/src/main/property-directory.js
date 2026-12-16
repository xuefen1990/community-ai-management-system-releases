'use strict';

const { fail, revision, checkVersion } = require('./foundation-data-model');
const { text, housingIndex } = require('./housing-import');

const root = '/community-housing/property-directory';
const collection = 'propertyDirectory';
const storageKeys = [collection, 'communitySites', 'communityBuildings', 'communityUnits', 'communityProperties', 'propertyCompanies'];
const kinds = ['bindings', 'staff', 'committees'];
const required = (value, label) => {
  if (!text(value)) fail('INVALID_INPUT', '请填写' + label);
  return text(value);
};
function date(value, optional = false) {
  if (!value && optional) return '';
  const s = text(value), d = new Date(s);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(s) || !Number.isFinite(+d) || d.toISOString().slice(0, 10) !== s) fail('INVALID_INPUT', '请核对日期');
  return s;
}
function location(index, home) {
  const unit = index.byUnit.get(home.unitId), building = index.byBuildingId.get(unit.buildingId);
  return [building.name, unit.name, home.roomNo].join(' / ');
}

function list(db, params, access) {
  const siteId = params.get('siteId'), kind = params.get('kind');
  const index = housingIndex(db, siteId), q = text(params.get('q')).toLowerCase();
  let rows;
  if (kind === 'owners') {
    const today = access.now().toISOString().slice(0, 10);
    const company = (db.propertyCompanies || []).find(c => c.siteId === siteId && c.start <= today && (!c.end || c.end >= today));
    const district = ['region', 'street', 'community'].map(key => text(index.site[key] || company?.[key])).filter(Boolean).join(' / ');
    rows = index.properties.map(home => ({ id: home.id, address: location(index, home), name: home.ownerName, phone: home.ownerPhone, district,
      floor: home.floorLabel, area: home.area }));
  } else {
    if (!kinds.includes(kind)) fail('INVALID_INPUT', '未知物业档案类别');
    rows = (db[collection] || []).filter(row => row.siteId === siteId && row.kind === kind).slice().reverse();
  }
  const matches = rows.filter(row => !q || [row.name, row.address, row.district, row.ownerName, row.companyName, row.role,
    row.memberNames, row.status, access.privateDirectory && row.phone, access.privateDirectory && row.badge]
    .some(value => value && text(value).toLowerCase().includes(q)));
  const page = Math.min(Math.max(1, Math.ceil(matches.length / 50)), Math.max(1, parseInt(params.get('page'), 10) || 1));
  const items = matches.slice((page - 1) * 50, page * 50).map(row => {
    if (access.privateDirectory) return { ...row, version: revision(row) };
    return { ...row, phone: row.phone ? '已隐藏' : '', badge: row.badge ? '已隐藏' : '',
      events: (row.events || []).map(({ at, status }) => ({ at, status })) };
  });
  return { items, total: matches.length, page };
}

function save(db, path, method, body, ctx) {
  const { siteId } = body, index = housingIndex(db, siteId);
  const all = db[collection] ||= [];
  const kind = path.slice(root.length + 1);
  if (!kinds.includes(kind)) fail('NOT_FOUND', '未知物业档案类别');
  const rows = all.filter(row => row.siteId === siteId && row.kind === kind);
  const now = ctx.now().toISOString();
  const event = (status, note = '') => ({ status, note, at: now, actor: ctx.actor });
  const newRow = fields => ({ ...fields, id: ctx.uuid(), siteId, kind, events: [event(fields.status || '建档')] });
  if (kind === 'staff' && method === 'POST' && Array.isArray(body.rows)) {
    if (!body.rows.length || body.rows.length > 5000) fail('INVALID_INPUT', '每批可登记 1 至 5000 人');
    const companies = new Map((db.propertyCompanies || []).filter(c => c.siteId === siteId).map(c => [c.id, c]));
    const keys = new Map(rows.map(r => [JSON.stringify([r.companyId, r.badge]), r]));
    const company = companies.get(body.companyId);
    if (!company) fail('INVALID_INPUT', '请选择本小区的服务企业');
    const pending = [];
    for (const [i, r] of body.rows.entries()) {
      if (!r || typeof r !== 'object') fail('INVALID_INPUT','第 ' + (i + 1) + ' 条人员资料无效');
      const entry = { companyId: company.id, companyName: company.name, name: required(r.name, '姓名'), role: required(r.role, '岗位'),
        badge: required(r.badge, '工作证号'), phone: text(r.phone), status: text(r.status) || '在职' };
      if (!['在职', '离职'].includes(entry.status)) fail('INVALID_INPUT', '第 ' + (i + 1) + ' 条在职状态无效');
      const key = JSON.stringify([company.id, entry.badge]), prior = keys.get(key);
      if (prior) {
        if (Object.keys(entry).some(k => k !== 'companyName' && prior[k] !== entry[k])) fail('CONFLICT', '第 ' + (i + 1) + ' 条工作证号与已有资料冲突');
        continue;
      }
      keys.set(key, entry);
      pending.push(newRow(entry));
    }
    all.push(...pending);
    return { count: pending.length, skipped: body.rows.length - pending.length };
  }
  if (method === 'POST' && kind === 'bindings') {
    const home = index.properties.find(h => h.id === body.propertyId);
    if (!home) fail('INVALID_INPUT', '请选择本小区在册房屋');
    const name = required(body.name, '申请人姓名'), identity = required(body.identity, '绑定人身份'), phone = required(body.phone, '联系方式');
    if (rows.some(r => ['待审核', '已绑定'].includes(r.status) && r.propertyId === home.id && r.name === name && r.phone === phone)) fail('CONFLICT', '该房屋已有这位申请人的认证记录');
    const row = newRow({ name, identity, phone, source: required(body.source, '申请来源'), propertyId: home.id,
      ownerName: text(home.ownerName), address: location(index, home), status: '待审核' });
    all.push(row);
    return { id: row.id };
  }
  const current = rows.find(row => row.id === body.id);
  if (method === 'PATCH') {
    if (!current) fail('NOT_FOUND', '本小区没有该档案');
    checkVersion(current, body.version);
    if (kind === 'staff' && body.editDetails === true) {
      const badge = required(body.badge, '工作证号');
      if (rows.some(row => row !== current && row.companyId === current.companyId && row.badge === badge)) fail('CONFLICT', '该企业已使用此工作证号');
      const fields = { name: required(body.name, '姓名'), role: required(body.role, '岗位'), phone: text(body.phone), badge };
      current.events.push({ ...event('更新档案'), previous: Object.fromEntries(Object.keys(fields).map(key => [key, current[key]])) });
      Object.assign(current, fields);
      return { id: current.id };
    }
    if (kind !== 'committees') {
      const allowed = kind === 'staff' ? { 在职: ['离职'], 离职: ['在职'] } : { 待审核: ['已绑定', '已驳回'], 已绑定: ['已解绑'] };
      if (!allowed[current.status]?.includes(body.status)) fail('CONFLICT', '当前状态无法办理该操作');
      if (kind === 'bindings' && body.status === '已绑定' && !index.properties.some(h => h.id === current.propertyId)) fail('CONFLICT', '申请关联的房屋已停用');
      current.events.push(event(body.status, required(body.note, '办理依据')));
      current.status = body.status;
      return { id: current.id };
    }
  }
  if (kind === 'committees' && ['POST', 'PATCH'].includes(method)) {
    const start = date(body.start), end = date(body.end, true);
    if (end && end < start) fail('INVALID_INPUT', '任期结束早于开始');
    const fields = { name: required(body.name, '业委会名称'), start, end, formed: date(body.formed || start), contact: text(body.contact),
      phone: text(body.phone), memberNames: required(body.memberNames, '成员及职务'), handover: text(body.handover) };
    if (rows.some(r => r !== current && r.name === fields.name && r.start === start)) fail('CONFLICT', '该届业委会已登记');
    if (method === 'PATCH') {
      const previous = Object.fromEntries(Object.keys(fields).map(key => [key, current[key]]));
      current.events.push({ ...event('更新档案'), previous });
      Object.assign(current, fields);
      return { id: current.id };
    }
    const row = newRow(fields); all.push(row); return { id: row.id };
  }
  fail('METHOD_NOT_ALLOWED', '不支持此档案操作');
}
module.exports = { root, collection, storageKeys, list, save };
