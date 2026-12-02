'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { JsonDatabaseStore } = require('../../src/main/database-store');
const { FoundationWorkspaceService } = require('../../src/main/foundation-workspace-service');
const { FoundationAuthService } = require('../../src/main/foundation-auth-service');
const { FoundationBusinessService } = require('../../src/main/foundation-business-service');
const M = require('../../src/shared/funds-finance-links');
const ref = { collection: 'disbursementBatches', batchId: 'batch' };
async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'community-funds-finance-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new JsonDatabaseStore({ userDataPath: directory });
  await store.write({ settings: {}, personnel: [], disbursementBatches: [{ id: 'batch', status: 'completed', items: [{ id: 'a', amountCents: 10000 }] }], finances: [{ id: 'one', type: 'expense', date: '2026-11-09', amount: 100, summary: '模拟支出' }, { id: 'two', type: 'expense', amount: 100, summary: '模拟另一笔' }] });
  let account = { id: 'owner', mainAccountId: 'owner', role: 'main_account' };
  const auth = new FoundationAuthService({ authService: { getStatus: async () => ({ authenticated: true, account, entitlement: { type: 'licensed' } }) } });
  const service = new FoundationWorkspaceService({ store, auth });
  return { directory, store, service, auth, switchAccount(value) { account = value; }, async prepare(id, amount = 10000) {
    const read = await service.read(), after = structuredClone(read.database); M.setLink(after, ref, id, amount, '已核对模拟凭证'); return { before: read.database, token: read.token, after };
  } };
}
test('真实资料事务保存关联后重开可查，解除保留记录且财务总额不变', async t => {
  const h = await setup(t), patch = await h.prepare('one'); await h.service.write(patch);
  const reopened = await new JsonDatabaseStore({ userDataPath: h.directory }).read();
  assert.equal(M.summary(reopened, ref).status, 'matched'); assert.equal(reopened.finances[0].amount, 100);
  const read = await h.service.read(), after = structuredClone(read.database); M.removeLink(after, ref, 'one', '核对后解除');
  await h.service.write({ before: read.database, after, token: read.token });
  const saved = await h.store.read(); assert.equal(M.summary(saved, ref).status, 'unlinked'); assert.equal(saved.finances[0].fundsReconciliation.history.length, 2);
  assert.equal(saved.disbursementBatches[0].status, 'completed'); assert.equal(saved.finances.length, 2);
});
test('不同页面同时关联不同流水到同批次，最终事务拒绝超额分配', async t => {
  const h = await setup(t), a = await h.prepare('one', 6000), b = await h.prepare('two', 6000);
  await h.service.write(a);
  await assert.rejects(h.service.write(b), /其他流水分配/);
  const saved = await h.store.read(); assert.equal(M.summary(saved, ref).allocatedCents, 6000); assert.equal(saved.finances[1].fundsReconciliation, undefined);
});
test('批次或流水在读后改变拒绝提交；账号切换和子账号不能保存关联', async t => {
  const h = await setup(t), stale = await h.prepare('one');
  await h.store.update(db => { db.disbursementBatches[0].items[0].amountCents = 20000; });
  await assert.rejects(h.service.write(stale), /流水或发放批次已变化/);
  const member = { id: 'member', mainAccountId: 'owner', role: 'member', permissions: { funds: ['view', 'update'], finance: ['view', 'update'] } };
  const ownerPatch = await h.prepare('one'); h.switchAccount(member);
  await assert.rejects(h.service.write(ownerPatch), /账号已切换/);
  const memberPatch = await h.prepare('one'); await assert.rejects(h.service.write(memberPatch), /财务仅限主账号/);
  assert.equal((await h.store.read()).finances[0].fundsReconciliation, undefined);
});
test('普通财务编辑保留关联但标为待复核，不能用普通修改接口绕过关联核对', async t => {
  const h = await setup(t); await h.service.write(await h.prepare('one'));
  const service = new FoundationBusinessService({ store: h.store, authorize: request => h.auth.authorize(request) });
  let read = await service.request({ method: 'GET', path: '/api/v3/finance-records/one' });
  assert.equal(read.ok, true);
  const row = read.data.record || read.data.item || read.data;
  const edit = await service.request({ method: 'PATCH', path: '/api/v3/finance-records/one', body: { baseVersion: row.version, changes: { summary: '更正摘要' } } });
  assert.equal(edit.ok, true, JSON.stringify(edit)); assert.equal(M.summary(await h.store.read(), ref).status, 'review');
  const invalid = await service.request({ method: 'PATCH', path: '/api/v3/finance-records/one', body: { changes: { fundsReconciliation: { links: [] } } } });
  assert.equal(invalid.ok, false);
  assert.equal(M.links((await h.store.read()).finances[0]).length, 1);
});
