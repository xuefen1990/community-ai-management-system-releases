'use strict';
const { randomUUID } = require('node:crypto');
const { revision, fail, buildPersonnelView } = require('./foundation-data-model');

const rows = db => Array.isArray(db.mapBuildings) ? db.mapBuildings : [];
const idOf = f => String(f?.id || f?.properties?.building_id || '');
function validateFeature(input, people, uuid = randomUUID, allowedMissing = new Set()) {
  if (!input || input.type !== 'Feature' || !['Polygon', 'Point'].includes(input.geometry?.type)) fail('INVALID_GEOJSON', '房屋须为 Polygon 或 Point 类型的 GeoJSON Feature');
  const pointGeometry = input.geometry.type === 'Point';
  const coords = input.geometry.coordinates;
  if (pointGeometry && (!Array.isArray(coords) || coords.length !== 2 || !coords.every(Number.isFinite) || Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90)) fail('INVALID_GEOJSON', '房屋坐标不正确');
  const rings = pointGeometry ? [[coords, coords, coords, coords]] : coords;
  if (!Array.isArray(rings) || !rings.length || rings.length > 32) fail('INVALID_GEOJSON', '房屋轮廓不正确');
  let count = 0;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4 || ring.length > 10000) fail('INVALID_GEOJSON', '房屋轮廓点数不正确');
    for (const point of ring) {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) fail('INVALID_GEOJSON', '房屋坐标不正确');
    }
    if (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) fail('INVALID_GEOJSON', '房屋轮廓必须闭合');
    count += ring.length;
  }
  if (count > 20000) fail('INVALID_GEOJSON', '房屋轮廓过于复杂');
  const props = input.properties || {};
  if (typeof props !== 'object' || Array.isArray(props) || Buffer.byteLength(JSON.stringify(props)) > 65536) fail('INVALID_GEOJSON', '房屋属性不正确或过大');
  const id = idOf(input) || uuid();
  if (id.length > 160 || /[\x00-\x1f<>"']/.test(id)) fail('INVALID_GEOJSON', '房屋编号不正确');
  // Stable resident IDs are authoritative. Never resolve an ambiguous name.
  let ids = Array.isArray(props.person_ids) ? props.person_ids.map(String) : [];
  if (Object.hasOwn(props,'person_id')) { const primary=String(props.person_id||''); if(!primary)ids=[];else if(ids[0]!==primary)ids=[primary]; }
  if ((!ids.length || ids.some(id=>!people.has(id)&&!allowedMissing.has(id))) && props.id_card && people instanceof Map) {
    const matches=[...people.values()].filter(p=>String(p.idCard||'').trim().toUpperCase()===String(props.id_card).trim().toUpperCase());
    if(matches.length!==1)fail('INVALID_BINDING','导入的身份证号未能唯一匹配居民，请先解除绑定或选择现有居民');ids=[String(matches[0].id)];
  }
  if (new Set(ids).size !== ids.length || ids.some(id => !people.has(id)&&!allowedMissing.has(id))) fail('INVALID_BINDING', '绑定居民已不存在，请重新选择居民');

  return { type: 'Feature', id, geometry: structuredClone(input.geometry), properties: { ...structuredClone(props), building_id: String(props.building_id || id), person_ids: ids, person_id: ids[0] || '' } };
}
function readBuildings(db) {
  return { type: 'FeatureCollection', features: structuredClone(rows(db)), version: revision(rows(db)) };
}
async function mutateBuildings(db, method, path, body, { authorize, now = () => new Date(), uuid = randomUUID }) {
  if (!/^\/map-buildings(?:\/|$)/.test(path)) return null;
  const previous = rows(db);
  if (body.baseVersion !== revision(previous)) fail('VERSION_CONFLICT', '房屋标记已被修改，请刷新后重试');
  const people = new Map(buildPersonnelView(db).people.map(p => [String(p.id),p]));
  let next = structuredClone(previous);
  const validate = input => {const prior=previous.find(f=>idOf(f)===idOf(input));const allowed=new Set([...(prior?.properties?.person_ids||[]),prior?.properties?.person_id].filter(Boolean).map(String));return validateFeature(input,people,uuid,allowed);};
  if (path === '/map-buildings/import' && method === 'POST') {
    const input = body.geojson;
    const features = input?.type === 'FeatureCollection' ? input.features : input?.type === 'Feature' ? [input] : null;
    if (!Array.isArray(features) || features.length > 20000) fail('INVALID_GEOJSON', '请选择有效 GeoJSON 文件（最多 20000 栋房屋）');
    const normalized = features.map(validate);
    if (new Set(normalized.map(idOf)).size !== normalized.length) fail('DUPLICATE_BUILDING', '导入文件存在重复房屋编号');
    if (body.replace && body.confirm !== '替换房屋标记') fail('CONFIRM_REQUIRED', '替换房屋标记前请明确确认');
    const merged = new Map((body.replace ? [] : previous).map(f => [idOf(f), f]));
    for (const f of normalized) merged.set(idOf(f), f);
    next = [...merged.values()];
  } else if (path === '/map-buildings' && method === 'DELETE') {
    if (body.confirm !== '清空房屋标记') fail('CONFIRM_REQUIRED', '清空房屋标记前请明确确认');
    next = [];
  } else if (path === '/map-buildings' && method === 'POST') {
    const feature = validate(body.feature);
    if (previous.some(f => idOf(f) === feature.id)) fail('DUPLICATE_BUILDING', '房屋编号已存在');
    next.push(feature);
  } else {
    const match = path.match(/^\/map-buildings\/([^/]+)$/);
    const id = match && decodeURIComponent(match[1]);
    const index = next.findIndex(f => idOf(f) === id);
    if (!match || index < 0) fail('NOT_FOUND', '房屋标记已不存在');
    if (method === 'DELETE') next.splice(index, 1);
    else if (method === 'PATCH') next[index] = validate({ ...body.feature, id });
    else fail('METHOD_NOT_ALLOWED', '不支持此房屋操作');
  }
  // Import may create, update AND delete. Check each actual action inside the
  // authoritative transaction, rather than trusting the HTTP verb.
  const old = new Map(previous.map(f => [idOf(f), f])), current = new Map(next.map(f => [idOf(f), f]));
  const actions = new Set();
  for (const [id, f] of current) if (!old.has(id)) actions.add('POST'); else if (revision(old.get(id)) !== revision(f)) actions.add('PATCH');
  for (const id of old.keys()) if (!current.has(id)) actions.add('DELETE');
  for (const action of actions) await authorize({ method: action, path: '/map-buildings' });
  if (body.viewport) {
    const { center, zoom } = body.viewport;
    if (center !== null && (!Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite) || Math.abs(center[0]) > 90 || Math.abs(center[1]) > 180)) fail('INVALID_VIEWPORT', '地图中心不正确');
    if (!Number.isFinite(zoom) || zoom < 3 || zoom > 23) fail('INVALID_VIEWPORT', '地图层级不正确');
    const changes = { map_zoom_level: String(zoom), ...(center ? { map_center_coordinates: JSON.stringify(center) } : {}) };
    if (Object.entries(changes).some(([k,v]) => db.foundationSettings?.[k] !== v)) {
      await authorize({ method: 'PATCH', path: '/map-buildings' });
      db.foundationSettings = { ...db.foundationSettings, ...changes };
      actions.add('PATCH');
    }
  }
  db.mapBuildings = next;
  if (actions.size) (db.operationLogs ||= []).push({ id: uuid(), action: `${method} ${path}`, source: 'map-buildings', createdAt: now().toISOString(), changes: { before: previous.length, after: next.length, actions: [...actions] } });
  return readBuildings(db);
}
module.exports = { readBuildings, mutateBuildings, validateFeature };
