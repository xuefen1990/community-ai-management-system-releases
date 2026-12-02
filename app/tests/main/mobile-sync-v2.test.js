'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { LanWorkspaceService } = require('../../src/main/lan-workspace-service');
const core = require('../../src/main/mobile-sync-core.generated');
const policy = require('../../src/main/mobile-sync-policy.generated.json');
const owner = { id: 'owner', mainAccountId: 'owner', role: 'main_account', isActive: true };
const member = { id: 'member', mainAccountId: 'owner', role: 'member', isActive: true, permissions: { personnel: ['view', 'create', 'update'], work: ['view', 'create', 'update'], finance: ['view', 'create', 'update'] } };
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mobile-sync-v2-'));
  const profiles = { owner, member }, credentials = { owner: 'pwd1', member: 'pwd1' };
  const workspace = new LanWorkspaceService({ userDataPath: root, port: 0, discovery: false, host: '127.0.0.1', fetchImpl: async (url, req) => ({ ok: true, status: 200, json: async () => url.endsWith('/profile') ? { user: profiles[req.headers.Authorization.slice(7)] } : { valid: true, plan: 'permanent' } }) });
  workspace.resolveMobileAccount = async id => ({ user: profiles[id], valid: !!profiles[id]?.isActive, credentialVersion: credentials[id] });
  await workspace.initialize({ ownerId: 'owner', cloudBaseUrl: 'http://127.0.0.1:3302', data: { personnel: [{ id: 'person-1', name: '合成居民', id_card: '320811198602055827', phone: '13900000000', address: '原地址', household_id: '10001', relation_to_head: '户主', customFields: { history: '历史值' }, bankAccounts: [{ account: '保留原有资料' }] }], workItems: [{ id: 'work-1', name: '清理水沟', status: '进行中' }], financeRecords: [], financeOpeningBalance: { startDate: '2026-01-01', amountCents: 100000 } } });
  workspace.config.authMode = 'standalone'; await workspace.writeJson(workspace.configPath, workspace.config);
  const mobile = workspace.mobile, id = randomUUID(), key = 'device-secret';
  const crypto = require('node:crypto'); await workspace.writeJson(mobile.devicesPath, { [id]: { userId: 'owner', keyHash: crypto.createHash('sha256').update(key).digest('hex') } });
  await mobile.syncV2.activate(id, owner);
  const req = { headers: { 'x-device-id': id, 'x-device-key': key } }, session = await mobile.syncV2.renew(req); req.headers.authorization = 'Bearer ' + session.token;
  t.after(async () => { await workspace.stop(); await fs.rm(root, { recursive: true, force: true }); });
  return { workspace, sync: mobile.syncV2, profiles, credentials, req, session, id };
}
async function operation(sync, user, entity, id, changes, previous = []) { const snapshot = (await sync.snapshot(user)).payload; return core.makeOperation(snapshot, policy, entity, id, changes, randomUUID(), previous); }
test('刚改密的账号等本机资料落盘后才绑定新凭据，不发放旧版本设备授权', async t => {
  const { workspace, sync, id } = await fixture(t);
  let reads = 0;
  workspace.resolveMobileAccount = async () => {
    reads++;
    assert.equal((await workspace.mobile.devices())[id].credentialVersion, 'pwd1');
    return { user: owner, valid: reads !== 2, sessionVersion: reads < 3 ? 0 : 1, credentialVersion: reads < 3 ? 'pwd1' : 'pwd2' };
  };
  const verifiedToken = ['test', Buffer.from(JSON.stringify({ sessionVersion: 1 })).toString('base64url'), 'verified-upstream'].join('.');
  await sync.activate(id, owner, verifiedToken);
  assert.equal(reads, 3);
  assert.equal((await workspace.mobile.devices())[id].credentialVersion, 'pwd2');
});
test('设备授权独立于旧 JWT；每次续期重新验证密码、权限、绑定与账号', async t => {
  const f = await fixture(t);
  assert.equal(f.session.offlineGrant.mode, 'until-revoked'); assert.equal(await f.sync.authorize(f.req).then(u => u.id), 'owner');
  assert.equal((await f.sync.renew(f.req)).token,f.session.token,'续期检查不会使并行下载使用的会话失效');
  f.profiles.owner = { ...owner, isActive: false }; await assert.rejects(f.sync.renew(f.req), /停用/);
  f.profiles.owner = owner; f.credentials.owner = 'pwd2'; await assert.rejects(f.sync.renew(f.req), /重新验证/);
  await f.sync.activate(f.id, owner); assert((await f.sync.renew(f.req)).token.startsWith('mobile2.'));
  await f.workspace.writeJson(f.workspace.mobile.devicesPath, {}); await assert.rejects(f.sync.renew(f.req), /解除绑定/);
});
test('居民只修改实际字段；保留原账户、历史字段及电脑其他改动；回执丢失重试不重复', async t => {
  const { sync, workspace, id } = await fixture(t), op = await operation(sync, owner, 'resident', 'person-1', { phone: '13800000000' });
  const current = await workspace.readWorkspace(); current.data.personnel[0].address = '电脑新地址'; await workspace.writeJson(workspace.dataPath, current);
  const result = await sync.submit(owner, id, [op]); assert.equal(result.results[0].status, 'saved', JSON.stringify(result));
  let db = (await workspace.readWorkspace()).data; assert.equal(db.personnel[0].phone, '13800000000'); assert.equal(db.personnel[0].address, '电脑新地址'); assert.equal(db.personnel[0].customFields.history, '历史值'); assert.equal(db.personnel[0].bankAccounts[0].account, '保留原有资料');
  const version = (await workspace.readWorkspace()).version; assert.deepEqual(await sync.submit(owner, id, [op]), result); assert.equal((await workspace.readWorkspace()).version, version);
  await assert.rejects(sync.submit(owner, id, [{ ...op, changes: { phone: 'changed' } }]), /同一修改编号/);
});
test('同字段冲突持久化，其他记录继续；主电脑审核再次核对版本并下发处理回执', async t => {
  const { sync, workspace, id } = await fixture(t), op = await operation(sync, owner, 'resident', 'person-1', { phone: '13800000000' });
  let current = await workspace.readWorkspace(); current.data.personnel[0].phone = '13700000000'; await workspace.writeJson(workspace.dataPath, current);
  assert.equal((await sync.submit(owner, id, [op])).results[0].status, 'conflict');
  const items = (await sync.conflicts(owner)).items; assert.equal(items.length, 1); await assert.rejects(sync.conflicts(member), /主账号/);
  await assert.rejects(sync.resolve(owner, { userId: owner.id, operationId: op.operationId, currentVersion: 1, choice: 'phone' }), /又有变化/);
  const receipt = await sync.resolve(owner, { userId: owner.id, operationId: op.operationId, currentVersion: items[0].current.version, choice: 'phone' }); assert.equal(receipt.status, 'saved'); assert.equal((await workspace.readWorkspace()).data.personnel[0].phone, '13800000000');
  assert.deepEqual((await sync.status(owner, [op.operationId])).results, [receipt]);
});
test('主账号财务新增只记账一次；成员历史财务权限不能写财务，不能提交任意字段或删除', async t => {
  const { sync, workspace, id } = await fixture(t), fid = randomUUID(), op = await operation(sync, owner, 'finance', fid, { recordType: 'income', recordDate: '2026-10-01', summary: '合成测试收入', category: '测试收入', amountCents: 12345 });
  const result = await sync.submit(owner, id, [op]); assert.equal(result.results[0].status, 'saved', JSON.stringify(result)); await sync.submit(owner, id, [op]);
  assert.equal((await sync.snapshot(owner)).payload.finance.balance.amountCents, 112345); assert.equal((await workspace.readWorkspace()).data.financeRecords.length, 1);
  assert.equal((await sync.submit(member, id, [{ ...op, operationId: randomUUID(), recordId: randomUUID() }])).results[0].status, 'blocked');
  assert.equal((await sync.submit(owner, id, [{ ...op, operationId: randomUUID(), recordId: randomUUID(), changes: { financeOpeningBalance: 1 } }])).results[0].status, 'blocked');
  await assert.rejects(sync.submit(owner, id, [{ ...op, action: 'delete' }]), /类型/);
});
test('手机编辑财务保留电脑的流水关联和历史，资料变化显示待复核且成员看不到财务', async t => {
  const { sync, workspace, id } = await fixture(t), fid = randomUUID();
  const create = await operation(sync, owner, 'finance', fid, { recordType: 'expense', recordDate: '2026-10-01', summary: '合成发放支出', category: '其他支出', amountCents: 10000 });
  assert.equal((await sync.submit(owner, id, [create])).results[0].status, 'saved');
  const M = require('../../src/shared/funds-finance-links'), current = await workspace.readWorkspace();
  const ref = { collection: 'disbursementBatches', batchId: 'mobile-compatibility-batch' };
  current.data.disbursementBatches = [{ id: ref.batchId, status: 'completed', items: [{ id: 'paid-person', personId: 'person-1', amountCents: 10000, paymentStatus: 'paid' }] }];
  M.setLink(current.data, ref, fid, 10000, '电脑已核对的合成关联');
  await workspace.writeJson(workspace.dataPath, current);
  const original = structuredClone(M.financeRows(current.data).find(row => row.id === fid).fundsReconciliation);
  const before = (await sync.snapshot(owner)).payload;
  assert.equal(Object.hasOwn(before.editRecords.finance[fid].values, 'fundsReconciliation'), false);
  const edit = core.makeOperation(before, policy, 'finance', fid, { summary: '手机更正后的支出摘要' }, randomUUID());
  const receipt = await sync.submit(owner, id, [edit]); assert.equal(receipt.results[0].status, 'saved');
  assert.deepEqual(await sync.submit(owner, id, [edit]), receipt);
  let saved = (await workspace.readWorkspace()).data;
  for (const collection of ['finances', 'financeRecords']) assert.deepEqual(saved[collection].find(row => row.id === fid).fundsReconciliation, original);
  assert.equal(M.summary(saved, ref).status, 'review'); assert.equal(M.summary(saved, ref).allocatedCents, 10000);
  const amount = await operation(sync, owner, 'finance', fid, { amountCents: 9000 });
  assert.equal((await sync.submit(owner, id, [amount])).results[0].status, 'saved');
  saved = (await workspace.readWorkspace()).data;
  assert.equal(M.summary(saved, ref).status, 'review'); assert.equal(saved.disbursementBatches[0].items[0].amountCents, 10000);
  const restricted = (await sync.snapshot(member)).payload;
  assert.equal(restricted.finance, undefined); assert.equal(restricted.editRecords.finance, undefined);
});
test('手机叠加结果不被下载新快照覆盖；已确认回执待新快照到达后移除，关联字段冲突', async t => {
  const { sync } = await fixture(t), snapshot = (await sync.snapshot(owner)).payload;
  const op = core.makeOperation(snapshot, policy, 'resident', 'person-1', { phone: '13800000000' }, randomUUID());
  assert.equal(core.overlay(snapshot, [op], policy).data.personnel[0].phone, '13800000000'); assert.equal(snapshot.data.personnel[0].phone, '13900000000');
  op.state = 'saved'; op.receipt = { workspaceVersion: snapshot.version + 1 };
  assert.equal(core.activeEdits(snapshot, [op]).length, 1); assert.equal(core.activeEdits({ ...snapshot, version: snapshot.version + 1 }, [op]).length, 0);
  assert(core.mergeChanges({ householdNo: '1', relationToHead: '子' }, { householdNo: '2', relationToHead: '子' }, { relationToHead: '户主' }, policy.entities.resident.groups).conflicts.length);
});
test('先建家庭再新增居民，关联依赖与户号更正一致；工作、进展及投入沿用电脑公式', async t => {
  const { sync, workspace, id } = await fixture(t), snapshot = (await sync.snapshot(owner)).payload;
  const hid=randomUUID(), pid=randomUUID(), wid=randomUUID();
  const house=core.makeOperation(snapshot,policy,'household',hid,{householdNo:'0009000',address:'合成新地址'},randomUUID());
  const person=core.makeOperation(core.overlay(snapshot,[house],policy),policy,'resident',pid,{name:'合成新居民',idCard:'11010519491231002X',householdNo:'0009000',relationToHead:'户主'},randomUUID(),[house]);
  assert.deepEqual(person.dependsOn,[house.operationId]);
  const work=core.makeOperation(snapshot,policy,'work',wid,{name:'合成工程',type:'工程',location:'测试地点',startDate:'2026-10-01',responsiblePerson:'合成负责人'},randomUUID());
  const workSnapshot=core.overlay(snapshot,[work],policy);
  const progress=core.makeOperation(workSnapshot,policy,'progress',randomUUID(),{workId:wid,date:'2026-10-02',content:'完成清理'},randomUUID(),[work]);
  assert.deepEqual(progress.dependsOn,[work.operationId]);
  const result=await sync.submit(owner,id,[house,person,work,progress]);assert(result.results.every(r=>r.status==='saved'),JSON.stringify(result));
  const view=(await sync.snapshot(owner)).payload;assert.equal(view.data.personnel.find(p=>p.id===pid).householdNo,'0009000');assert.equal(view.data.workProgressRecords[0].workId,wid);
  const resource=core.makeOperation(view,policy,'resource',randomUUID(),{workId:wid,category:'人员',name:'杂工',usage:'清理',date:'2026-10-02',quantity:2,duration:3,unitPrice:12.35},randomUUID());
  assert.equal((await sync.submit(owner,id,[resource])).results[0].status,'saved');assert.equal((await workspace.readWorkspace()).data.workResourceEntries[0].amount,74.1);
});
test('专项扩展修改保留删除字段历史；身份证双重确认保留更正记录', async t => {
  const {sync,workspace,id}=await fixture(t);const db=await workspace.readWorkspace();
  db.data.specialCategories=[{id:'school-category',name:'学生专项',fieldSchema:[{key:'school',label:'学校',type:'text'}]}];
  db.data.specialPersonnelProfiles=[{id:'profile-1',personnelId:'person-1',categoryId:'school-category',fields:{school:'原学校',removed:'已删字段历史'}}];await workspace.writeJson(workspace.dataPath,db);
  const special=await operation(sync,owner,'special','profile-1',{'values/school':'新学校'});
  assert.equal((await sync.submit(owner,id,[special])).results[0].status,'saved');const saved=(await workspace.readWorkspace()).data.specialPersonnelProfiles[0];assert.equal(saved.fields.school,'新学校');assert.equal(saved.fields.removed,'已删字段历史');
  const snapshot=(await sync.snapshot(owner)).payload;
  const identity=core.makeOperation(snapshot,policy,'resident','person-1',{idCard:'11010519491231002X',$identityConfirmation:{firstConfirmed:true,secondConfirmed:true,previousIdCard:'320811198602055827',newIdCard:'11010519491231002X'}},randomUUID());
  const result=await sync.submit(owner,id,[identity]);assert.equal(result.results[0].status,'saved',JSON.stringify(result));const person=(await workspace.readWorkspace()).data.personnel[0];assert.equal(person.identityCardHistory.length,1);assert.equal(person.birth_date||person.birthDate,'1949-12-31');assert.equal(person.bankAccounts[0].account,'保留原有资料');
});

test('workspace mode follows the host in mobile snapshots without changing permissions or saved facts', async t => {
  const { workspace, sync } = await fixture(t);
  const before = (await sync.snapshot(member)).payload;
  assert.equal(before.data.settings.work_mode, 'community');
  const stored = await workspace.readWorkspace();
  stored.data.foundationSettings = { ...stored.data.foundationSettings, work_mode: 'village' };
  await workspace.writeJson(workspace.dataPath, stored);
  const after = (await sync.snapshot(member)).payload;
  assert.equal(after.data.settings.work_mode, 'village');
  assert.notEqual(after.etag, before.etag);
  assert.deepEqual(after.data.personnel, before.data.personnel);
  assert.deepEqual(after.capabilities, before.capabilities);
  assert.equal(after.finance, undefined);
});
