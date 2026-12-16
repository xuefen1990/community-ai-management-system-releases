'use strict';

const { fail, revision, checkVersion } = require('./foundation-data-model');
const { text, housingIndex } = require('./housing-import');
const { mutateDomain } = require('./foundation-domains');

const base = '/community-housing/property-operations';
const kinds = ['电梯', '水泵', '消防设施', '照明', '门禁', '其他'];
const conditions = ['在用', '检修中', '停用'];
const finished = status => ['已完成', '已办结', '已处理', '已办理'].includes(status);
function publicRow(record) {
  const { events, ...row } = record;
  return { ...row, version: revision(record) };
}
const required = (value, label) => {
  const result = text(value);
  if (!result) fail('INVALID_INPUT', '请填写' + label);
  return result;
};

function dateValue(input) {
  if (!input) return '';
  const value = String(input);
  const parsed = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || Number.isNaN(+parsed) || parsed.toISOString().slice(0, 10) !== value) {
    fail('INVALID_INPUT', '日期无效');
  }
  return value;
}

function evidence(value = []) {
  if (!Array.isArray(value) || value.length > 4) fail('INVALID_INPUT', '每次最多上传四张照片');
  return value.map(photo => {
    if (typeof photo !== 'string' || photo.length > 2800000 || !/^data:image\/(?:jpeg|png|webp);base64,[\w+/]+=*$/u.test(photo)) {
      fail('INVALID_INPUT', '请选择不超过 2 MB 的 JPG、PNG 或 WebP 照片');
    }
    return photo;
  });
}

function inSite(db, table, siteId, id) {
  const row = (db[table] || []).find(entry => entry.siteId === siteId && entry.id === id);
  if (!row) fail('NOT_FOUND', '本小区没有这条记录，请刷新后重试');
  return row;
}

function readOperations(db, params) {
  const siteId = params.get('siteId');
  if (!(db.communitySites || []).some(site => site.id === siteId && !site.deletedAt && !site.deleted_at)) fail('NOT_FOUND', '请选择已有小区');
  for (const [key, table] of [['facilityId', 'propertyFacilities'], ['repairId', 'propertyRepairs']]) {
    if (params.get(key)) {
      const row = inSite(db, table, siteId, params.get(key));
      return { item: { ...publicRow(row), events: row.events } };
    }
  }
  const list = table => (db[table] || []).filter(row => row.siteId === siteId).map(publicRow);
  return { facilities: list('propertyFacilities'), repairs: list('propertyRepairs').reverse() };
}

function lookupSource(db, id) {
  return (db.visitRecords || []).find(row => String(row.id) === String(id) && !row.deletedAt && !row.deleted_at);
}

function syncSource(db, ticket, context) {
  const source = ticket.sourceId && lookupSource(db, ticket.sourceId);
  if (!source) return;
  const last = ticket.events.at(-1);
  const changes = { propertyRepairId: ticket.id, propertyRepairSiteId: ticket.siteId, propertyRepairCompany: ticket.company,
    propertyRepairHandler: ticket.handler, propertyRepairCompleted: ticket.completed || '',
    status: ticket.status === '已完成' ? '已办结' : ticket.status === '处理中' ? '处理中' : '待处理' };
  if (last.note) changes.result = changes.handling_result = last.note;
  mutateDomain(db, 'PATCH', '/service-records/' + encodeURIComponent(source.id),
    { baseVersion: revision(source), changes }, context);
}

// A visit can also be completed or reopened from its original handling screen.
function reflectVisitEdit(db, source, changes, context) {
  if (!source || !Object.hasOwn(changes, 'status') && !Object.hasOwn(changes, 'result')) return;
  const ticket = (db.propertyRepairs || []).find(item => item.sourceId === String(source.id));
  if (!ticket) return;
  const state = finished(source.status) ? '已完成' : source.status === '处理中' ? '处理中' : '待派单';
  const note = text(source.result);
  if (state === ticket.status && (!Object.hasOwn(changes, 'result') || note === ticket.events.at(-1)?.note)) return;
  const now = context.now().toISOString();
  ticket.completed = state === '已完成' ? ticket.completed || now.slice(0, 10) : '';
  ticket.status = state;
  ticket.events.push({ at: now, action: '原诉求更新', note, photos: [] });
  source.propertyRepairCompleted = ticket.completed;
}

async function writeOperations(db, method, path, body, context) {
  const siteId = required(body.siteId, '小区');
  const index = housingIndex(db, siteId);
  const facilityPath = path === base + '/facility';
  if (!facilityPath && path !== base + '/repair') fail('NOT_FOUND', '物业业务入口不存在');
  const table = facilityPath ? 'propertyFacilities' : 'propertyRepairs';
  const rows = db[table] ||= [];
  const requestId = required(body.requestId, '操作标识');
  const now = context.now().toISOString();
  if (method === 'POST') {
    if (body.sourceId) await context.authorize({ method: 'PATCH', path: '/service-records' });
    const existing = rows.find(item => item.siteId === siteId && item.requestId === requestId);
    if (existing) return { id: existing.id };
    const row = { id: context.uuid(), siteId, requestId, createdAt: now, events: [] };
    if (facilityPath) {
      Object.assign(row, facilityFields(body));
      if (row.code && rows.some(x => x.siteId === siteId && x.code === row.code)) fail('CONFLICT', '本小区已有相同的设施编号');
      row.events.push({ at: now, action: '设施建档', note: row.condition });
    } else {
      const sourceId = text(body.sourceId);
      if (sourceId) {
        const source = lookupSource(db, sourceId);
        if (!source) fail('NOT_FOUND', '原诉求不存在');
        if ((db.propertyRepairs || []).some(x => x.sourceId === sourceId)) fail('CONFLICT', '原诉求已转派，请打开已有工单');
        checkVersion(source, body.sourceVersion);
        if (finished(source.status)) fail('CONFLICT', '原诉求已办结');
        const home = source.propertyId || source.property_id;
        if (home && !index.properties.some(p => p.id === home)) fail('INVALID_INPUT', '所选小区与原诉求关联房屋不符');
      }
      const facility = body.facilityId && inSite(db, 'propertyFacilities', siteId, body.facilityId);
      Object.assign(row, { sourceId, title: required(body.title, '报修内容'), location: required(body.location, '报修位置'),
        facilityId: facility?.id || '', facilityName: facility?.name || '', company: text(body.company), handler: text(body.handler) });
      row.status = row.company ? '处理中' : '待派单';
      row.events.push({ at: now, action: sourceId ? '诉求转派' : '登记报修', company: row.company, handler: row.handler,
        note: text(body.note), photos: evidence(body.photos) });
      syncSource(db, row, context);
    }
    rows.push(row);
    return { id: row.id };
  }
  if (method !== 'PATCH') fail('METHOD_NOT_ALLOWED', '操作方式不正确');
  const row = inSite(db, table, siteId, body.id);
  if (row.sourceId) await context.authorize({ method: 'PATCH', path: '/service-records' });
  if (row.events.some(e => e.requestId === requestId)) return { id: row.id };
  checkVersion(row, body.version);
  const event = { at: now, requestId, action: body.action, note: text(body.note), photos: evidence(body.photos) };
  if (facilityPath) {
    if (body.action === '编辑档案') {
      const fields = facilityFields(body);
      if (fields.code && rows.some(x => x.siteId === siteId && x.id !== row.id && x.code === fields.code)) fail('CONFLICT', '设施编号重复');
      Object.assign(row, fields);
    } else if (body.action === '登记维保') {
      event.date = dateValue(required(body.date, '维保日期'));
      event.note = required(body.note, '维保内容');
      event.handler = required(body.handler, '维保人员或单位');
      row.nextDate = dateValue(body.nextDate);
      if (row.nextDate && row.nextDate < event.date) fail('INVALID_INPUT', '下次维保日期应在本次维保日期之后');
    } else fail('INVALID_INPUT', '设施操作无效');
  } else {
    if (row.status === '已完成') fail('CONFLICT', '工单已经完成');
    if (body.action === '派单' || body.action === '改派') {
      row.company = event.company = required(body.company, '负责单位');
      row.handler = event.handler = text(body.handler);
      row.status = '处理中';
    } else if (row.status === '处理中' && ['登记进度', '完成维修'].includes(body.action)) {
      event.note = required(body.note, '处理情况');
      if (body.action === '完成维修') {
        row.completed = event.date = dateValue(required(body.date, '完成日期'));
        row.status = '已完成';
      }
    } else fail('INVALID_INPUT', '请先派单，再登记处理情况');
  }
  row.events.push(event);
  if (!facilityPath) syncSource(db, row, context);
  return { id: row.id };
}

function facilityFields(input) {
  if (!kinds.includes(input.kind) || !conditions.includes(input.condition)) fail('INVALID_INPUT', '请选择设施类型和使用状态');
  return { name: required(input.name, '设施名称'), code: text(input.code), kind: input.kind,
    location: required(input.location, '设施位置'), condition: input.condition, contact: text(input.contact), nextDate: dateValue(input.nextDate) };
}
module.exports = { evidence, base, readOperations, writeOperations, reflectVisitEdit };
