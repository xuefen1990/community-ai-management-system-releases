'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FoundationBusinessService } = require('../../src/main/foundation-business-service');
const { FoundationAuthService } = require('../../src/main/foundation-auth-service');

const root = '/community-housing/property-finance/reconciliation';
const bankHeader = ['小区名称', '交易类型', '平台交易流水', '交易日期', '收支类型', '交易金额（元）'];
const billHeader = ['小区名称', '楼栋号', '单元号', '门牌号', '应缴总金额', '缴费开始', '缴费结束',
  '物业服务费应缴金额（元）', '代收代缴费应缴金额（元）', '车位费总金额（元）', '人防车位费应缴金额（元）'];
const orderHeader = ['小区名称', '楼栋号', '单元号', '门牌号', '下单编号', '缴费状态', '缴费时间', '交易金额'];
const month = '2026-11';

function fixture() {
  let sequence = 0, account = { id: 'owner', role: 'main_account' };
  let database = {
    communitySites: [{ id: 'site', name: '本地小区' }, { id: 'other', name: '其他小区' }],
    communityBuildings: [{ id: 'b', siteId: 'site', name: '2栋' }],
    communityUnits: [{ id: 'u', buildingId: 'b', name: '1单元' }],
    communityProperties: [{ id: 'p', unitId: 'u', roomNo: '0101' }],
    financeRecords: [{ id: 'community', recordDate: '2026-11-02', recordType: 'income', amountCents: 1200, summary: '社区资金' }],
  };
  const store = {
    read: async () => structuredClone(database),
    readCollections: async keys => structuredClone(Object.fromEntries(keys.map(key => [key, database[key]]))),
    update: async mutator => {
      const next = structuredClone(database);
      const result = await mutator(next);
      database = next;
      return { result };
    },
  };
  const authorization = new FoundationAuthService({ authService: { getStatus: async () => ({
    account, authenticated: true, entitlement: { type: 'licensed' },
  }) } });
  const service = new FoundationBusinessService({ store, authorize: authorization.authorize.bind(authorization),
    now: () => new Date('2026-12-10T03:00:00Z'), uuid: () => String(++sequence) });
  const call = (path, body) => service.request({ path: '/api/v3' + path, method: body ? 'POST' : 'GET', body });
  async function ok(path, body) {
    const outcome = await call(path, body);
    assert.equal(outcome.ok, true, outcome.error?.message);
    return outcome.data;
  }
  const write = (path, body) => ok(root + path, { siteId: 'site', ...body });
  const list = (kind, siteId = 'site') => ok(root + '?' + new URLSearchParams({ siteId, kind, year: '2026' }));
  const notices = () => ok(root + '/notices?siteId=site&month=' + month);
  async function ingest(kind, grid, options = {}) {
    const body = { kind, grid, account: '监管户甲', siteId: 'site', sourceSite: '平台小区',
      fileName: kind + '.xls', sheetName: kind, requestId: 'import-' + ++sequence, ...options };
    const response = await ok(root + '/import-preview', body);
    if (response.count) await ok(root + '/import', { ...body, version: response.version });
    return response;
  }
  return { write, list, notices, ingest, call, ok, store, member: () => { account = { id: 'member', mainAccountId: 'owner', role: 'member', permissions: { finance: ['view'], personnel: ['view'] } }; } };
}

test('平台表以原字段导入，区分应缴、空交易表与尚未核对的账户流水', async () => {
  const f = fixture();
  const bill = [billHeader, ['平台小区', '2', '一', '0101', '1000', '20260601', '20270601', '800', '200', '0', '0']];
  assert.equal((await f.ingest('bill', bill)).count, 1);
  assert.equal((await f.ingest('bill', bill)).items[0].status, 'duplicate');
  assert.equal((await f.ingest('bill', [billHeader, bill[1].map((v, i) => i === 4 ? '1001' : i === 7 ? '801' : v)])).items[0].status, 'conflict');
  assert.equal((await f.list('bill')).items[0].propertyId, 'p');
  assert.equal((await f.list('bill')).items[0].end, '2027-06-01');
  assert.equal((await f.ingest('order', [orderHeader])).count, 0);
  assert.equal((await f.ingest('bank', [bankHeader, ['平台小区', '物业费', '000012345678901234', '2026-11-01', '收入', '1000']])).count, 1);
  assert.equal((await f.list('bank')).items[0].statementNo, '000012345678901234');
  assert.equal((await f.ok('/community-housing/property-finance?siteId=site&year=2026')).summary.incomeCents, 0);
  assert.equal((await f.list('bank', 'other')).total, 0);
  f.member();
  assert.equal((await f.call(root + '?siteId=site&year=2026')).error.code, 'FORBIDDEN');
});

test('订单与账户流水可对账、三账金额正确且居委会财务保持独立', async () => {
  const f = fixture(), original = (await f.store.read()).financeRecords;
  await f.ingest('bill', [billHeader, ['平台小区', '2', '1', '0101', '1000', '2026-11-01', '2027-11-01', '800', '200', '0', '0']]);
  await f.ingest('order', [orderHeader, ['平台小区', '2', '1', '0101', '12345678901234567890', '已缴', '2026-11-01 09:30:00', '1000']]);
  const order = (await f.list('order')).items[0], bill = (await f.list('bill')).items[0];
  const bank = [bankHeader, ['平台小区', '物业费', 'A', '2026-11-01', '收入', '1000'],
    ['平台小区', '公共收益', 'B', '2026-11-01', '收入', '500'], ['平台小区', '物业费', 'C', '2026-11-02', '支出', '200'],
    ['平台小区', '公共收益', 'D', '2026-11-02', '支出', '120'], ['平台小区', '代收代缴', 'E', '2026-11-02', '支出', '80'],
    ['平台小区', '物业费', 'F', '2026-11-03', '收入', '1']];
  await f.ingest('bank', bank);
  const entries = Object.fromEntries((await f.list('bank')).items.map(row => [row.statementNo, row]));
  const ref = { evidenceId: order.id, billId: bill.id };
  const old = await f.ok('/community-housing/property-finance', { siteId: 'site', requestId: 'manual', recordDate: '2026-11-01', summary: '原手工收款', recordType: 'income', amount: '1000' });
  const allocate = (key, parts, legacyId) => f.write('/allocate', { bankId: entries[key].id, parts, legacyId, reason: '凭证核对', requestId: key });
  await allocate('A', [{ ledger: 'service', amount: '800', ...ref }, { ledger: 'agency', amount: '200', ...ref }], old.id);
  await allocate('B', [{ ledger: 'public', amount: '500', category: '公共广告' }]);
  await allocate('C', [{ ledger: 'service', amount: '200' }]);
  await allocate('D', [{ ledger: 'public', amount: '120' }]);
  await allocate('E', [{ ledger: 'agency', amount: '80' }]);
  assert.equal((await f.call(root + '/allocate', { siteId: 'site', bankId: entries.F.id, parts: [{ ledger: 'service', amount: '1', ...ref }], requestId: 'too-much', reason: '复核' })).ok, false);
  assert.equal((await f.notices()).drafts[0].pendingCount, 1);
  await f.ingest('bank', [bankHeader, ['平台小区', '账户划转', 'G', '2026-11-03', '支出', '1']], { account: '监管户乙' });
  const other = (await f.list('bank')).items.find(row => row.statementNo === 'G');
  await f.write('/transfer', { bankId: entries.F.id, targetId: other.id, reason: '两账户回单', requestId: 'transfer' });
  assert.equal((await f.list('bill')).items[0].paid, 100000);
  assert.equal((await f.list('order')).items[0].paid, 100000);
  const summary = (await f.ok('/community-housing/property-finance?siteId=site&year=2026')).summary;
  assert.deepEqual([summary.incomeCents, summary.expenseCents], [150000, 40000]);
  for (const [ledger, amount, closing] of [['service', '2000', 260000], ['public', '1000', 138000], ['agency', '500', 62000]]) {
    let draft = (await f.notices()).drafts.find(row => row.ledger === ledger);
    await f.write('/opening', { ledger, amount, month, reason: '期初对账单', requestId: ledger + '-opening', version: draft.version });
    draft = (await f.notices()).drafts.find(row => row.ledger === ledger);
    const save = () => f.write('/finalize', { ledger, month, reason: '已复核', version: draft.version, requestId: ledger + '-publish' });
    assert.equal((await save()).id, (await save()).id);
    assert.equal(draft.closingCents, closing);
  }
  const stored = (await f.notices()).notices;
  assert.equal(stored.length, 3);
  const item = (await f.list('bank')).items.find(row => row.statementNo === 'D');
  await f.write('/allocate', { bankId: item.id, version: item.match.version, undo: true, reason: '重新核实维修款', requestId: 'undo' });
  const updated = await f.notices();
  assert.equal(updated.drafts.find(row => row.ledger === 'public').closingCents, 150000);
  assert.equal(updated.drafts[0].pendingCount, 1);
  assert.deepEqual(updated.notices, stored);
  assert.deepEqual((await f.store.read()).financeRecords, original);
});

test('审批、退款与收支关系独立，支持部分支付和跨月结转', async () => {
  const f = fixture();
  await f.ingest('order', [orderHeader, ['平台小区', '2', '1', '0101', 'order-1', '已缴', '2026-11-01', '100']]);
  const order = (await f.list('order')).items[0];
  const refund = { type: 'refund', ledger: 'service', title: '退款', orderId: order.id, amount: '80', recordDate: '2026-11-01', requestId: 'refund' };
  const { id } = await f.write('/documents', refund);
  assert.equal((await f.list('documents')).items[0].paid, 0);
  const rejected = await f.call(root + '/documents', { ...refund, siteId: 'site', requestId: 'more' });
  assert.equal(rejected.ok, false);
  await f.ingest('bank', [bankHeader, ['平台小区', '物业费', 'X', '2026-11-02', '支出', '30']]);
  const cash = (await f.list('bank')).items[0];
  const draft = (await f.list('documents')).items[0];
  assert.equal(draft.approval, '待审核');
  const blocked = await f.call(root + '/allocate', {siteId:'site',bankId:cash.id,parts:[{ledger:'service',evidenceId:id,amount:'30'}],reason:'核对',requestId:'premature'});
  assert.equal(blocked.ok,false);
  await f.write('/document-review', {id,version:draft.version,status:'已批准',note:'核对原订单'});
  await f.write('/allocate', { bankId: cash.id, parts: [{ ledger: 'service', evidenceId: id, amount: '30' }], reason: '退款到账凭证', requestId: 'confirm' });
  assert.equal((await f.list('documents')).items[0].paid, 3000);
  let service = (await f.notices()).drafts[0];
  await f.write('/opening', { ledger: 'service', amount: '100', month, reason: '期初对账单', requestId: 'start', version: service.version });
  service = (await f.notices()).drafts[0];
  await f.write('/finalize', { ledger: 'service', month, reason: '已复核', requestId: 'done', version: service.version });
  const next = await f.ok(root + '/notices?siteId=site&month=2026-12');
  assert.equal(next.drafts[0].openingCents, 7000);
});

test('银行净结算分别记总收款和手续费，核对后的账单不能超额入账', async () => {
  const f = fixture();
  await f.ingest('bill', [billHeader, ['平台小区','2','1','0101','100','2026-01-01','2026-12-31','100','0','0','0']]);
  await f.ingest('bank', [bankHeader, ['平台小区','物业费','net','2026-11-01','收入','99'],
    ['平台小区','物业费','extra','2026-11-02','收入','1']]);
  const [extra, bank] = (await f.list('bank')).items;
  const bill = (await f.list('bill')).items[0];
  await f.write('/allocate', { bankId:bank.id, parts:[{ ledger:'service',amount:'100',fee:'1',billId:bill.id }],
    reason:'净结算回单',requestId:'net' });
  const notice = (await f.notices()).drafts.find(n => n.ledger === 'service');
  assert.deepEqual([notice.incomeCents,notice.expenseCents,notice.netCents],[10000,100,9900]);
  assert.equal((await f.list('bill')).items[0].paid,10000);
  assert.equal((await f.call(root + '/allocate', {siteId:'site',bankId:extra.id,parts:[{ledger:'service',amount:'1',billId:bill.id}],
    reason:'重复归户',requestId:'extra'})).error.code,'INVALID_INPUT');
});

test('账户期末使用原始银行收支核算，导入变动重新计算差异，差额阻止定稿', async () => {
  const f = fixture(), url = root + '/statements?siteId=site&month=' + month;
  await f.ingest('bank', [bankHeader,['平台小区','物业费','B01','2026-11-02','收入','100']]);
  const entry = (await f.list('bank')).items[0];
  await f.write('/allocate',{bankId:entry.id,parts:[{ledger:'service',amount:'100'}],requestId:'first',reason:'核对流水'});
  const statement = {month,account:'监管户甲',opening:'150',closing:'240',reference:'测试月结单'};
  let [row] = (await f.ok(url)).items;
  await f.write('/statements',{...statement,version:row.version});
  [row] = (await f.ok(url)).items;
  assert.deepEqual([row.expected,row.difference],[25000,-1000]);
  let draft = (await f.notices()).drafts[0];
  await f.write('/opening',{month,ledger:'service',amount:'150',reason:'期初明细',version:draft.version,requestId:'opening'});
  draft = (await f.notices()).drafts[0];
  assert.equal((await f.call(root+'/finalize',{siteId:'site',month,ledger:'service',reason:'复核',version:draft.version,requestId:'blocked'})).error.code,'CONFLICT');
  await f.write('/statements',{...statement,closing:'250',version:row.version});
  assert.equal((await f.ok(url)).items[0].difference,0);
  draft = (await f.notices()).drafts[0];
  await f.write('/finalize',{month,ledger:'service',reason:'复核无差额',version:draft.version,requestId:'done'});
  await f.ingest('bank', [bankHeader,['平台小区','物业费','B02','2026-11-03','支出','1']]);
  assert.equal((await f.ok(url)).items[0].difference,100);
  assert.equal((await f.notices()).notices[0].statements[0].difference,0);
});

test('小区规则按原表类型及交易日推荐，跨日公示保留来源月报和期初', async () => {
  const f = fixture(), ledger = 'public';
  await f.write('/ledger-rules',{feeType:'车位费',start:'2026-11-02',ledger,reason:'合同约定'});
  await f.ingest('bank',[bankHeader,...['01','02','03'].map(day=>['平台小区','车位费','T'+day,month+'-'+day,'收入','15'])]);
  const bank=(await f.list('bank')).items;
  assert.equal(bank[2].suggestedLedger,'');
  assert.equal(bank[1].suggestedLedger,ledger);
  for(const row of bank) await f.write('/allocate',{bankId:row.id,parts:[{ledger,amount:'15'}],requestId:row.id,reason:'人工核对合同'});
  let draft=(await f.notices()).drafts.find(r=>r.ledger===ledger);
  await f.write('/opening',{month,ledger,amount:'100',version:draft.version,requestId:'open',reason:'期初'});
  draft=(await f.notices()).drafts.find(r=>r.ledger===ledger);
  await f.write('/finalize',{month,ledger,version:draft.version,requestId:'final',reason:'月报核准'});
  const args={siteId:'site',ledger,start:'2026-11-02',end:'2026-11-02'};
  const params=new URLSearchParams(args);
  const period=await f.ok(root+'/period-preview?'+params);
  assert.deepEqual([period.openingCents,period.incomeCents,period.closingCents],[11500,1500,13000]);
  const saved=await f.write('/period-finalize',{...args,version:period.version,reason:'试点'});
  assert.equal((await f.ok(root+'/period-history?'+params)).items[0].id,saved.id);
  const status = () => f.ok(root+'/delivery?siteId=site&noticeId='+saved.id);
  assert.equal((await status()).state,'待导出');
  await f.write('/delivery',{noticeId:saved.id,status:'已导出',reference:'本地文件.xlsx',requestId:'export'});
  const exported = await status();
  assert.equal((await f.call(root+'/delivery',{siteId:'site',noticeId:saved.id,status:'已接收',reference:'无报送',version:exported.version,requestId:'invalid'})).ok,false);
  await f.write('/delivery',{noticeId:saved.id,status:'已提交',reference:'报送单号',version:exported.version,requestId:'submit'});
  await f.write('/delivery',{noticeId:saved.id,status:'已接收',reference:'回执号',version:(await status()).version,requestId:'accept'});
  assert.equal((await status()).events.length,3);
  assert.equal((await status()).state,'已接收');
});
