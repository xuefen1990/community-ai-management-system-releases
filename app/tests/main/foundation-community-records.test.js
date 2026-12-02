'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FoundationAuthService } = require('../../src/main/foundation-auth-service');
const { FoundationBusinessService } = require('../../src/main/foundation-business-service');

function fixture() {
  let database = {
    personnel: [{ id: 'resident', name: '合成居民', gender: '男', birthDate: '1980-01-01' }],
    visitRecords: [{ id: 'old', type: 'visit', date: '2026-11-20', content: '旧版诉求', status: '待处理' }],
  };
  let account = { role: 'main_account', id: 'owner', mainAccountId: 'owner' };
  let sequence = 0;
  const auth = new FoundationAuthService({ authService: { getStatus: async () => ({
    mode: 'standalone', authenticated: true, entitlement: { type: 'licensed' }, account,
  }) } });
  const service = new FoundationBusinessService({
    authorize: scope => auth.authorize(scope),
    store: {
      read: async () => structuredClone(database),
      update: async fn => {
        const draft = structuredClone(database);
        const result = await fn(draft);
        database = draft;
        return { result };
      },
    },
    now: () => new Date('2026-12-01T12:00:00Z'),
    uuid: () => 'demo-' + ++sequence,
  });
  const request = (method, path, body) => service.request({ method, path: '/api/v3' + path, body });
  const run = async (method, path, body) => {
    const result = await request(method, path, body);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    return result.data;
  };
  return { request, run, data: () => structuredClone(database), asMember: permissions => {
    account = { role: 'member', id: 'member', mainAccountId: 'owner', permissions };
  } };
}

test('housing hierarchy and resident links feed both housing and appeal searches', async () => {
  const { run, request, data, asMember } = fixture();
  const root = '/community-housing/';
  const site = (await run('POST', root + 'sites', { name: '合成小区' })).item;
  const building = (await run('POST', root + 'buildings', { name: '一栋', siteId: site.id })).item;
  const unit = (await run('POST', root + 'units', { name: '一单元', buildingId: building.id })).item;
  const property = (await run('POST', root + 'properties', { unitId: unit.id, roomNo: '101', useStatus: 'rented',
    area: '80.50 ㎡', isThreeSmall: true, threeSmallType: '小商店' })).item;
  const rooms = await run('POST', root + 'properties/batch', { unitId: unit.id, rooms: [{ roomNo: '101' }, { roomNo: '102' }] });
  assert.equal(rooms.createdCount, 1);
  assert.equal(rooms.skippedCount, 1);
  const path = root + 'properties/' + property.id;
  const person = (await run('POST', path + '/people', { personId: 'resident', relationType: 'tenant' })).item;
  await run('POST', path + '/merchants', { name: '合成店铺', responsiblePersonId: 'resident' });
  await run('POST', path + '/leases', { tenantPersonId: 'resident', rentAmount: '1500', status: 'active' });
  await run('POST', path + '/leases', { tenantPersonId: 'resident', endDate: '2026-12-20', status: 'active' });
  await run('POST', path + '/leases', { tenantPersonId: 'resident', endDate: '2026-11-30', status: 'expired' });
  const visit = (await run('POST', '/service-records', { recordKind: 'work', propertyId: property.id,
    recordDate: '2026-11-25', matterType: '消防巡查', content: '核查消防通道', status: '待处理' })).record;
  assert.equal((await run('GET', '/service-records?scene=visit')).items[0].id, 'old');
  const listedVisit = (await run('GET', '/service-records?scene=housing&siteId=' + site.id)).items[0];
  assert.equal(listedVisit.id, visit.id);
  const list = await run('GET', root + 'properties');
  assert.equal(list.items[0].pendingRectificationCount, 1);
  assert.equal(list.items[0].activeLeaseCount, 2);
  assert.deepEqual(list.items[0].tenantNames, ['合成居民']);
  assert.equal((await run('GET', root + 'scope-stats?scopeType=sites&scopeId=' + site.id)).population.total, 1);
  const summary = await run('GET', root + 'statistics?year=2026');
  assert.deepEqual(summary.totals, { propertyCount: 2, area: 80.5, vacant: 0, rented: 1, shops: 1, threeSmall: 1,
    activeLeases: 2, linkedRooms: 1, linkedPeople: 1, inspections: 1, pending: 1 });
  assert.deepEqual(summary.overview, { siteCount: 1, buildingCount: 1, areaCount: 1, leasesDueWithin45Days: 2, roomsWithPending: 1 });
  assert.deepEqual(summary.threeSmallTypes, [['小商店', 1]]);
  assert.equal(summary.useStatus.rented, 1);
  assert.equal(summary.leaseExpiry.month, 1);
  assert.equal(summary.leaseExpiry.overdue, 1);
  assert.equal(summary.leaseExpiry.unknown, 1);
  assert.equal(summary.sites[0].id, site.id);
  assert.equal(summary.sites[0].buildingCount, 1);
  assert.equal(summary.sites[0].pending, 1);
  const previousYear = await run('GET', root + 'statistics?year=2025');
  assert.deepEqual(previousYear.totals, { ...summary.totals, inspections: 0, pending: 0 });
  assert.equal(previousYear.overview.roomsWithPending, 0);
  const closed = (await run('PATCH', '/service-records/' + listedVisit.id, {
    baseVersion: listedVisit.version, changes: { status: '已办结', attachments: [{ relativePath: 'data:image/png;base64,YQ==' }] },
  })).record;
  assert.equal(closed.attachments.length, 1);
  assert.equal((await run('GET', root + 'properties')).items[0].pendingRectificationCount, 0);
  assert.equal((await run('GET', root + 'statistics')).totals.pending, 0);
  await run('DELETE', path + '/people/' + person.id);
  assert.equal((await run('GET', path + '/people')).items[0].isCurrent, false);
  assert.equal(data().personnel[0].id, 'resident');
  asMember({ personnel: ['view'], visit: ['view'] });
  assert.equal((await run('GET', root + 'statistics')).totals.linkedPeople, 0);
  assert.equal((await request('POST', root + 'sites', { name: '无权保存' })).error.code, 'FORBIDDEN');
  assert.equal((await request('POST', '/service-records/batch-delete', { selection: [visit] })).error.code, 'FORBIDDEN');
  asMember({ visit: ['view'] });
  assert.equal((await request('GET', root + 'statistics')).error.code, 'FORBIDDEN');
});

test('meeting edits use the saved version and preserve historical attachments and attendance', async () => {
  const { run, request, asMember } = fixture();
  const { meeting } = await run('POST', '/meetings', {
    title: '合成议事记录', meetingType: '社区“两委”会', meetingTime: '2026-12-01 09:00',
    attendees: ['合成居民'], topics: [{ title: '合成议题', agree: 1 }], photos: [{ relativePath: 'data:image/png;base64,YQ==' }],
  });
  const updated = (await run('PATCH', '/meetings/' + meeting.id, { baseVersion: meeting.version,
    changes: { content: '会议纪要正文' } })).meeting;
  assert.deepEqual(updated.attendees, meeting.attendees);
  assert.deepEqual(updated.photos, meeting.photos);
  assert.equal((await request('DELETE', '/meetings/' + meeting.id, { baseVersion: meeting.version })).error.code, 'VERSION_CONFLICT');
  asMember({ work: ['view'] });
  assert.equal((await run('GET', '/meetings?keyword=正文')).items[0].id, meeting.id);
  assert.equal((await request('PATCH', '/meetings/' + meeting.id, { baseVersion: updated.version, changes: { title: '无权修改' } })).error.code, 'FORBIDDEN');
});
