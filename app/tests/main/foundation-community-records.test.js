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
      createBackup: async () => ({ ok: true }),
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
    recordDate: '2026-11-25', matterType: '三小场所消防巡查', content: '核查消防通道', status: '待处理' })).record;
  assert.equal((await run('GET', '/service-records?scene=visit')).items[0].id, 'old');
  const listedVisit = (await run('GET', '/service-records?scene=housing&siteId=' + site.id)).items[0];
  assert.equal(listedVisit.id, visit.id);
  assert.equal(listedVisit.matterType, '九小场所消防巡查');
  for (const label of ['九小场所消防巡查', '三小场所消防巡查']) {
    assert.equal((await run('GET', '/service-records?scene=housing&typeFilter=' + encodeURIComponent(label))).items[0].id, visit.id);
  }
  assert.equal(data().visitRecords.find(item => item.id === visit.id).matterType, '三小场所消防巡查');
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

test('reviewed housing import preserves room identity and contacts, and requires confirmation for differences', async () => {
  const { run, request, data } = fixture();
  const base = '/community-housing';
  const site = (await run('POST', base + '/sites', { name: '测试小区' })).item;
  const source = { siteId: site.id, fileName: '房屋表.xlsx', sheetName: '房屋数据', rows: [
    { row: 3, building: '3栋', unit: '2单元', roomNo: '0502', ownerName: '测试户主' },
    { row: 4, building: '3号楼', unit: '2', roomNo: '0502', ownerPhone: '13800000000', area: '100' },
    { row: 5, building: '3号楼', unit: '2', roomNo: '0503', area: '80' },
    { row: 6, building: '3号楼', unit: '2', householdNo: '0510' },
  ] };
  const preview = await run('POST', base + '/import-preview', source);
  assert.deepEqual(preview.items.map(item => item.status), ['new', 'new', 'blocked']);
  assert.equal(data().communityProperties, undefined);
  assert.equal((await run('POST', base + '/reviewed-import', { ...source, version: preview.version })).count, 2);
  assert.equal(data().communityBuildings.length, 1);
  assert.equal(data().communityUnits.length, 1);
  const room = data().communityProperties[0];
  assert.equal(room.roomNo, '0502');
  assert.equal(room.ownerName, '测试户主');
  assert.equal(room.ownerPhone, '13800000000');
  assert.equal((await request('POST', base + '/reviewed-import', { ...source, version: preview.version })).error.code, 'VERSION_CONFLICT');

  const change = { ...source, rows: [{ ...source.rows[0], area: '120' }] };
  const replay = await run('POST', base + '/import-preview', change);
  assert.deepEqual(replay.items[0].conflicts.area, { current: '100', options: ['120'] });
  assert.equal((await run('POST', base + '/reviewed-import', { ...change, version: replay.version })).count, 0);
  assert.equal((await run('POST', base + '/reviewed-import', { ...change, version: replay.version, decisions: { 3: { area: '120' } } })).count, 1);
  assert.equal(data().communityProperties[0].id, room.id);
  assert.equal(data().communityProperties[0].area, '120');
});

test('blank-unit imports keep conflicting room numbers in review instead of merging different owners', async () => {
  const { run } = fixture();
  const base = '/community-housing';
  const site = (await run('POST', base + '/sites', { name: '测试小区' })).item;
  const source = { siteId: site.id, rows: [
    { row: 3, building: '4栋', unit: '未标注单元', roomNo: '0502', ownerName: '合成业主甲' },
    { row: 4, building: '4栋', unit: '未标注单元', roomNo: '0502', ownerName: '合成业主乙' },
    { row: 5, building: '4栋', unit: '未标注单元', roomNo: '0503', ownerName: '合成业主丙' },
  ] };
  const preview = await run('POST', base + '/import-preview', source);
  assert.equal(preview.items[0].status, 'blocked');
  assert.deepEqual(preview.items[0].sourceRows, [3, 4]);
  assert.equal((await run('POST', base + '/reviewed-import', { ...source, version: preview.version })).count, 1);
  assert.equal((await run('GET', base + '/properties')).items[0].roomNo, '0503');
});

test('annual property fees keep rate snapshots, track installments and keep history outside community finance', async () => {
  const { run, request, data, asMember } = fixture();
  const root = '/community-housing';
  const fees = root + '/property-fees';
  const site = (await run('POST', root + '/sites', { name: '合成小区' })).item;
  const building = (await run('POST', root + '/buildings', { name: '1栋', siteId: site.id })).item;
  const unit = (await run('POST', root + '/units', { name: '无单元', buildingId: building.id })).item;
  await run('POST', root + '/properties', { unitId: unit.id, roomNo: '101', area: '100' });
  await run('POST', root + '/properties', { unitId: unit.id, roomNo: '102' });
  const scope = { siteId: site.id, year: 2026 };
  await run('PATCH', fees + '/rate', { ...scope, rate: '1.20' });
  const preview = await run('POST', fees + '/issue-preview', scope);
  assert.equal(preview.totalCents, 144000);
  assert.equal(preview.rows[1].reason, '缺少有效建筑面积');
  await run('POST', fees + '/issue', { ...scope, version: preview.version });
  await run('PATCH', fees + '/rate', { ...scope, rate: '1.50' });
  assert.equal((await run('POST', fees + '/issue-preview', scope)).count, 0);
  const ledger = () => run('GET', fees + '?' + new URLSearchParams(scope));
  let bill = (await ledger()).items[0];
  assert.equal(bill.rate, '1.20');
  assert.equal(bill.status, '未缴');
  const part = { billId: bill.id, amount: '500', date: '2026-03-01', requestId: 'payment-1', version: bill.version };
  bill = (await run('POST', fees + '/payment', part)).item;
  assert.equal(bill.owedCents, 94000);
  assert.equal(bill.status, '部分缴纳');
  assert.equal((await run('POST', fees + '/payment', part)).item.payments.length, 1);
  assert.equal((await run('POST', fees + '/payment', { ...part, amount: '940', requestId: 'payment-2', version: bill.version })).item.status, '已缴');

  const history = { ...scope, year: 2025, mode: 'summary', noUnit: true, buildingId: building.id,
    rows: [{ row: 2, roomNo: '101', due: '1000', paid: '900', owed: '100' }] };
  const archived = await run('POST', fees + '/history-preview', history);
  await run('POST', fees + '/history', { ...history, version: archived.version });
  assert.equal((await run('POST', fees + '/history-preview', history)).items[0].status, 'same');
  const detail = { ...history, mode: 'detail', rows: [
    { ...history.rows[0], paid: '400', date: '2025-01-03' },
    { ...history.rows[0], row: 3, paid: '500', date: '2025-05-03' },
  ] };
  const compared = await run('POST', fees + '/history-preview', detail);
  assert.equal(compared.items[0].status, 'review');
  assert.equal((await run('POST', fees + '/history', { ...detail, version: compared.version })).count, 0);
  assert.equal((await run('POST', fees + '/history', { ...detail, version: compared.version, decisions: { 2: 'replace' } })).count, 1);
  const old = data().propertyFeeBills.find(record => record.year === 2025);
  assert.equal(old.historyPaidCents, undefined);
  assert.deepEqual(old.payments.map(payment => payment.amountCents), [40000, 50000]);
  assert.equal(data().financeRecords, undefined);
  asMember({ personnel: ['view'] });
  assert.equal((await ledger()).items[0].status, '已缴');
  assert.equal((await request('PATCH', fees + '/rate', { ...scope, rate: '0' })).error.code, 'FORBIDDEN');
  assert.equal((await request('POST', fees + '/payment', part)).error.code, 'FORBIDDEN');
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

test('物业交接保留收款单位、跨年流水和导入后手工实收', async () => {
  const { run, request, asMember, data } = fixture();
  const root = '/community-housing', fees = root + '/property-fees';
  const site = (await run('POST', root + '/sites', { name: '交接测试' })).item;
  const building = (await run('POST', root + '/buildings', { name: '1栋', siteId: site.id })).item;
  const unit = (await run('POST', root + '/units', { name: '无单元', buildingId: building.id })).item;
  await run('POST', root + '/properties', { unitId: unit.id, roomNo: '0101', area: '100' });
  const scope = { siteId: site.id, year: 2026 };
  const url = fees + '?' + new URLSearchParams(scope);
  assert.equal((await run('GET', url)).pending.length, 1);
  const old = { siteId: site.id, name: '原物业', sellerName:'收据销方',taxNumber:'合成税号', start: '2024-01-01' };
  const { id } = await run('POST', fees + '/company', old);
  const next = { siteId: site.id, name: '新物业', start: '2027-01-01' };
  assert.equal((await request('POST', fees + '/company', next)).ok, false);
  const original = (await run('GET', url)).companies[0];
  await run('PATCH', fees + '/company', { ...original, end: '2026-12-31' });
  assert.equal((await request('PATCH', fees + '/company', original)).error.code, 'VERSION_CONFLICT');
  await run('POST', fees + '/company', next);
  const history = { ...scope, mode: 'summary', buildingId: building.id, noUnit: true,
    rows: [{ row: 2, roomNo: '0101', due: '1440', paid: '600', owed: '840' }] };
  const preview = await run('POST', fees + '/history-preview', history);
  await run('POST', fees + '/history', { ...history, version: preview.version });
  const ledger = await run('GET', url), bill = ledger.items[0];
  assert.equal(ledger.pending.length, 0);
  const installment = { requestId: 'p1', billId: bill.id, amount: '840', date: '2027-01-06', companyId: id, version: bill.version };
  await run('POST', fees + '/payment', installment);
  await run('POST', fees + '/payment', installment);
  const company = (await run('GET', url)).companies.find(c => c.id === id);
  await run('PATCH', fees + '/company', { ...company, name: '原公司更名',sellerName:'新销方',taxNumber:'新税号' });
  const { payments } = await run('GET', fees + '?' + new URLSearchParams({ ...scope, year: 2027, view: 'payments' }));
  assert.equal(payments.length, 1);
  assert.deepEqual([payments[0].sellerName,payments[0].taxNumber],['收据销方','合成税号']);
  assert.equal((await request('POST',fees+'/payment',{...installment,amount:'841'})).error.code,'CONFLICT');
  assert.deepEqual([payments[0].year, payments[0].date, payments[0].companyName], [2026, '2027-01-06', '原物业']);
  assert.equal((await run('GET', url)).items[0].owedCents, 0);
  history.rows[0].paid = '1440'; history.rows[0].owed = '0';
  const conflict = await run('POST', fees + '/history-preview', history);
  assert.equal(conflict.items[0].status, 'blocked');
  assert.equal((await run('POST', fees + '/history', { ...history, version: conflict.version, decisions: { 2: 'replace' } })).count, 0);
  assert.equal((await run('GET', url)).items[0].payments.length, 1);
  asMember({ personnel: ['view'] });
  assert.equal((await request('POST', fees + '/company', next)).error.code, 'FORBIDDEN');
  assert.equal(data().financeRecords, undefined);
});

test('property facilities retain maintenance history and only link tickets inside their site', async () => {
  const { run, request, asMember } = fixture();
  const base = '/community-housing/property-operations';
  const site = (await run('POST', '/community-housing/sites', {name:'甲小区'})).item.id;
  const other = (await run('POST', '/community-housing/sites', {name:'乙小区'})).item.id;
  const form = {siteId:site, requestId:'lamp', name:'楼道灯', kind:'照明', location:'3栋', condition:'在用', code:'L3'};
  const {id} = await run('POST', base + '/facility', form);
  assert.equal((await run('POST', base + '/facility', form)).id, id);
  const url = base + '?siteId=' + site + '&facilityId=' + id;
  const {version} = (await run('GET', url)).item;
  const maintenance = {id, siteId:site, version, requestId:'maintenance', action:'登记维保', note:'检查线路',
    handler:'电工', date:'2026-12-01', nextDate:'2027-03-01'};
  await run('PATCH', base + '/facility', maintenance);
  await run('PATCH', base + '/facility', maintenance);
  assert.equal((await run('GET', url)).item.events.length, 2);
  assert.equal((await run('GET', url)).item.nextDate, '2027-03-01');
  assert.equal((await request('PATCH', base + '/facility', {...maintenance, requestId:'new-event'})).error.code, 'VERSION_CONFLICT');
  const ticket = {requestId:'ticket', facilityId:id, title:'照明报修', location:'3栋', siteId:other};
  assert.equal((await request('POST', base + '/repair', ticket)).error.code, 'NOT_FOUND');
  const repair = await run('POST', base + '/repair', {...ticket, siteId:site});
  const list = await run('GET', base + '?siteId=' + site);
  assert.equal(list.repairs[0].id, repair.id);
  assert.equal(list.repairs[0].facilityId, id);
  assert.equal(list.repairs[0].status, '待派单');
  assert.equal(list.repairs[0].events, undefined);
  asMember({personnel:['view']});
  assert.equal((await run('GET', url)).item.name, form.name);
  assert.equal((await request('PATCH', base + '/facility', maintenance)).error.code, 'FORBIDDEN');
});

test('appeal transfer records assignee, progress and completion in the original case and supports reopening', async () => {
  const {run, request, asMember, data} = fixture();
  const base = '/community-housing/property-operations';
  const siteId = (await run('POST','/community-housing/sites',{name:'甲小区'})).item.id;
  const source = (await run('POST','/service-records',{content:'楼道灯损坏',recordKind:'work',status:'待处理',propertyRepairId:'invalid'})).record;
  assert.equal(source.propertyRepairId, undefined);
  const path = '/service-records/' + source.id;
  const form = {siteId, requestId:'transfer', sourceId:source.id, sourceVersion:source.version, title:source.content, location:'3栋'};
  const {id} = await run('POST',base+'/repair',form);
  assert.equal((await request('POST',base+'/repair',{...form, requestId:'again'})).error.code,'CONFLICT');
  const url = base + '?siteId=' + siteId + '&repairId=' + id;
  const read = async () => (await run('GET',url)).item;
  const change = async (action, args) => run('PATCH',base+'/repair',{id,siteId,version:(await read()).version,requestId:action,action,...args});
  await change('派单',{company:'小区物业',handler:'维修员'});
  assert.equal((await run('GET',path)).record.propertyRepairHandler,'维修员');
  await change('登记进度',{note:'已检查配电'});
  await change('完成维修',{date:'2026-12-01',note:'已更换照明灯',photos:['data:image/png;base64,YQ==']});
  const closed = (await run('GET',path)).record;
  assert.equal(closed.propertyRepairId,id);
  assert.equal(closed.status,'已办结');
  assert.equal(closed.result,'已更换照明灯');
  assert.equal(closed.propertyRepairCompleted,'2026-12-01');
  assert.equal((await read()).events.at(-1).photos.length,1);
  await run('PATCH',path,{baseVersion:closed.version,changes:{status:'处理中',result:'复查闪烁',propertyRepairId:'wrong'}});
  assert.equal((await read()).status,'处理中');
  assert.equal((await read()).completed,'');
  assert.equal((await read()).events.at(-1).note,'复查闪烁');
  assert.equal((await run('GET',path)).record.propertyRepairId,id);
  assert.equal(data().financeRecords,undefined);
  asMember({personnel:['view','create','update'],visit:['view']});
  assert.equal((await request('PATCH',base+'/repair',{id,siteId,version:(await read()).version,requestId:'no',action:'登记进度',note:'越权'})).error.code,'FORBIDDEN');
});

test('property finance imports and corrections stay within the selected site and outside community finance', async () => {
  const { run, request, asMember, data } = fixture();
  const root = '/community-housing/property-finance';
  const siteId = (await run('POST', '/community-housing/sites', { name: '物业小区' })).item.id;
  const otherId = (await run('POST', '/community-housing/sites', { name: '另一小区' })).item.id;
  const community = (await run('POST', '/finance-records', {
    recordType: 'income', recordDate: '2026-12-01', summary: '居委会原账', amountCents: 12345,
  })).item;
  const snapshot = data().financeRecords;
  const manual = { siteId, requestId: 'one', recordDate: '2026-12-01', recordType: 'income', amount: '1200.00', summary: '配套场地收入' };
  const { id } = await run('POST', root, manual);
  assert.equal((await run('POST', root, manual)).id, id);
  const body = { siteId, batchId: 'workbook-1', fileName: '物业.xlsx', sheetName: '收支明细', grid: [
    ['日期','摘要','科目','收入金额','支出金额','对方单位','凭证号','备注','状态'],
    ['2026-12-02','换玻璃','公共设施','','180.20','维保单位','P01','','已入账'],
    ['2026-12-02','换玻璃','公共设施','','180.20','维保单位','P01','','已入账'],
    ['2026-12-10','停车服务收入','车辆服务','50.00','','','P02','','已入账'],
    ['2026-02-31','日期错误','','','5','','','','已入账'],
    ['2026-12-05','已作废的支出','','','20','','P03','','已作废'],
  ] };
  const preview = await run('POST', root + '/import-preview', body);
  assert.deepEqual(preview.items.map(row => row.status), ['ready', 'duplicate', 'ready', 'review', 'ignored']);
  assert.equal(data().propertyFinanceEntries.length, 1);
  const stale = await request('POST', root + '/import', { ...body, version: preview.version, grid: body.grid.slice(0, -1) });
  assert.equal(stale.error.code, 'VERSION_CONFLICT');
  const { batch } = await run('POST', root + '/import', { ...body, version: preview.version });
  assert.deepEqual([batch.count, batch.incomeCents, batch.expenseCents], [2, 5000, 18020]);
  assert.equal((await run('POST', root + '/import', { ...body, version: preview.version })).batch.id, batch.id);
  const ledgerPath = root + '?siteId=' + siteId + '&year=2026';
  const ledger = await run('GET', ledgerPath);
  assert.deepEqual([ledger.summary.incomeCents, ledger.summary.expenseCents, ledger.summary.netCents], [125000, 18020, 106980]);
  assert.equal(ledger.summary.months[11].expenseCents, 18020);
  assert.equal(ledger.items.find(item => item.reference === 'P01').category, '公共设施');
  assert.equal((await run('GET', root + '?siteId=' + otherId)).items.length, 0);
  const update = { ...manual, id, version: ledger.items.find(item => item.id === id).version, requestId: 'edit', amount: '1250.00' };
  await run('PATCH', root, update);
  assert.equal((await request('PATCH', root, { ...update, requestId: 'stale' })).error.code, 'VERSION_CONFLICT');
  const expense = ledger.items.find(item => item.reference === 'P01');
  await run('PATCH', root, { id: expense.id, siteId, version: expense.version, requestId: 'void', void: true, reason: '凭证作废' });
  const corrected = await run('GET', ledgerPath);
  assert.equal(corrected.summary.expenseCents, 0);
  assert.equal(corrected.items.find(item => item.id === expense.id).voidReason, '凭证作废');
  assert.equal((await run('POST', root + '/import-preview', body)).count, 0);
  assert.deepEqual(data().financeRecords, snapshot);
  assert.deepEqual((await run('GET', '/finance-records')).items.map(item => item.id), [community.id]);
  asMember({ personnel: ['view','create','update'], finance: ['view','create','update'] });
  assert.equal((await request('GET', ledgerPath)).error.code, 'FORBIDDEN');
  assert.equal((await request('POST', root + '/import-preview', body)).error.code, 'FORBIDDEN');
  assert.equal((await request('POST', root, manual)).error.code, 'FORBIDDEN');
});

test('批量删除按选中快照复核，保护新增账单，允许从回收站恢复', async () => {
  const { run, request, data, asMember } = fixture();
  const base = '/community-housing/';
  const site = (await run('POST', base + 'sites', { name: '隔离小区' })).item;
  const building = (await run('POST', base + 'buildings', { name: '1栋', siteId: site.id })).item;
  const unit = (await run('POST', base + 'units', { name: '一单元', buildingId: building.id })).item;
  const [first, second] = (await run('POST', base + 'properties/batch', { unitId: unit.id, rooms: [{ roomNo: '101' }, { roomNo: '102' }] })).items;
  const selection = { ids: [first.id, second.id, first.id] };
  const preview = () => run('POST', base + 'delete-preview', selection);
  const original = await preview();
  assert.equal(original.total, 2);
  const commit = (snapshot, confirmation) => request('POST', base + 'batch-delete', { ...selection, confirmation, version: snapshot.version });
  assert.equal((await commit(original, '确认删除 ')).error.code, 'INVALID_INPUT');
  const history = { siteId: site.id, mode: 'summary', rows: [{ row: 1, building: '1栋', unit: '一单元', roomNo: '101', year: 2025, due: '600', paid: '600' }] };
  const historyPreview = await run('POST', base + 'property-fees/history-preview', history);
  await run('POST', base + 'property-fees/history', { ...history, version: historyPreview.version });
  assert.equal((await commit(original, '确认删除')).error.code, 'VERSION_CONFLICT');
  assert.equal((await run('GET', base + 'properties')).total, 2);
  const checked = await preview();
  assert.deepEqual(checked.eligible, [second.id]);
  assert.equal(checked.blocked[0].id, first.id);
  assert.equal((await commit(checked, '确认删除')).data.affectedCount, 1);
  assert.equal((await run('GET', base + 'recycle-bin')).items[0].id, second.id);
  assert.equal((await request('DELETE', base + 'properties/' + first.id)).error.code, 'CONFLICT');
  await run('POST', base + 'properties/' + first.id + '/deactivate');
  assert.equal(data().propertyFeeBills[0].propertyId, first.id);
  assert.equal((await run('GET', base + 'recycle-bin')).items.length, 1);
  await run('PATCH', base + 'recycle-bin', { id: second.id });
  assert.equal((await run('GET', base + 'properties')).items[0].id, second.id);
  assert.equal((await request('DELETE', base + 'sites/' + site.id)).error.code, 'CONFLICT');
  asMember({ personnel: ['view', 'create', 'update'] });
  assert.equal((await request('POST', base + 'delete-preview', { ids: [second.id] })).error.code, 'FORBIDDEN');
  assert.equal((await commit(checked, '确认删除')).error.code, 'FORBIDDEN');
});

test('物业档案隔离小区，绑定审核保留权属，成员无法从历史或搜索取得联系方式', async () => {
  const { run, request, asMember } = fixture();
  const root = '/community-housing/', directory = root + 'property-directory';
  const siteId = (await run('POST', root + 'sites', { name: '档案小区' })).item.id;
  const other = (await run('POST', root + 'sites', { name: '另一小区' })).item.id;
  const buildingId = (await run('POST', root + 'buildings', { siteId, name: '1栋' })).item.id;
  const unitId = (await run('POST', root + 'units', { buildingId, name: '一单元' })).item.id;
  const propertyId = (await run('POST', root + 'properties', { unitId, roomNo: '101', ownerName: '登记业主' })).item.id;
  const query = (kind, target = siteId) => directory + '?' + new URLSearchParams({ siteId: target, kind });
  const first = async kind => (await run('GET', query(kind))).items[0];
  const companyId = (await run('POST', root + 'property-fees/company', { siteId, name: '测试物业', start:'2020-01-01' })).id;
  const staff = { siteId, companyId, rows:[{name:'员工甲',role:'维修',badge:'W001',phone:'测试联系电话'}] };
  assert.equal((await run('POST', directory + '/staff', staff)).count, 1);
  assert.equal((await run('POST', directory + '/staff', staff)).skipped, 1);
  assert.equal((await request('POST', directory + '/staff', { ...staff,siteId:other })).ok,false);
  const employee = await first('staff');
  await run('PATCH',directory + '/staff',{...employee,siteId,editDetails:true,role:'主管'});
  assert.equal((await first('staff')).events.at(-1).previous.role,'维修');

  const binding = { siteId, propertyId, name:'实际申请人',identity:'家属',phone:'联系甲',source:'现场登记' };
  await run('POST', directory + '/bindings', binding);
  const pending = await first('bindings');
  assert.equal(pending.ownerName,'登记业主');
  assert.equal((await request('POST',directory + '/bindings',binding)).ok,false);
  const approval = {siteId,id:pending.id,version:pending.version,status:'已绑定',note:'已核实申请材料'};
  await run('PATCH',directory + '/bindings',approval);
  assert.equal((await request('PATCH',directory + '/bindings',approval)).error.code,'VERSION_CONFLICT');
  assert.equal((await request('DELETE',root + 'buildings/' + buildingId)).error.code,'CONFLICT');
  assert.equal((await run('GET',query('bindings',other))).total,0);
  assert.equal((await first('owners')).name,'登记业主');

  const committee = {siteId,name:'第一届',start:'2025-01-01',end:'2027-12-31',memberNames:'主任甲',handover:'原交接清单'};
  await run('POST',directory + '/committees',committee);
  const elected = await first('committees');
  await run('PATCH',directory + '/committees',{...elected,siteId,memberNames:'主任乙'});
  assert.equal((await first('committees')).events.at(-1).previous.memberNames,'主任甲');
  asMember({personnel:['view']});
  assert.equal((await first('staff')).phone,'已隐藏');
  assert.equal((await first('staff')).events.at(-1).previous,undefined);
  assert.equal((await run('GET',query('staff') + '&q=' + encodeURIComponent('测试联系电话'))).total,0);
  assert.equal((await first('bindings')).events.at(-1).note,undefined);
  assert.equal((await request('POST',directory + '/bindings',binding)).error.code,'FORBIDDEN');
});
