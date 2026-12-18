'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { createHash, randomBytes } = require('node:crypto');
const { StandaloneAccountRuntime, atomicJson } = require('../../src/main/standalone-account-runtime');
const { StandaloneAuthService } = require('../../src/main/standalone-auth-service');
const { StandaloneLanClient, parsePairing } = require('../../src/main/standalone-lan-client');
const { LocalBackendManager } = require('../../src/main/local-backend-manager');
const { AuthStore } = require('../../src/main/auth-store');
const { AccountWorkspaceManager } = require('../../src/main/account-workspace-manager');
const { seal: sealAccount } = require('../../src/main/offline-session-cache');
const { seal, open, pairId, seedOf } = require('../../src/main/mini-program-crypto');
const { FoundationBusinessService } = require('../../src/main/foundation-business-service');
const { FoundationAuthService } = require('../../src/main/foundation-auth-service');
const { RemoteDatabaseStore } = require('../../src/main/remote-database-store');
const { LanDesktopUpdateClient } = require('../../src/main/lan-desktop-updates');

async function port() { const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const value = server.address().port; await new Promise(resolve => server.close(resolve)); return value; }

test('旧主账号在完全禁止外网的真实本机服务中迁移、登录、读取原工作区；手机加密登录和配对不依赖云端', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'standalone-integration-'));
  const user = { id: 'original-owner', mainAccountId: 'original-owner', phone: '18800000000', role: 'main_account', isActive: true };
  const oldAuth = { accounts: [], remoteAccount: user, lastLoginPhone: user.phone, offlineSessions: { [user.phone]: sealAccount({ user, token: 'old-cloud-token' }, 'test-password') } };
  await atomicJson(path.join(root, 'license/local-auth.json'), oldAuth);
  await atomicJson(path.join(root, 'lan-workspace/config.json'), { ownerId: user.id, cloudBaseUrl: 'https://unreachable-cloud.invalid', shareEnabled: false });
  const today = new Date().toLocaleDateString('sv-SE');
  const business = { version: 12, data: {
    personnel: [{ id: 'person-one', name: '测试居民' }], settings: { villageName: '测试社区' },
    financeRecords: [{ id: 'sensitive-finance-row', recordDate: today, recordType: 'income', amountCents: 250000, summary: '财务测试明细' },
      { id: 'expense-row', recordDate: today, recordType: 'expense', amountCents: 8000 }],
    visitRecords: [{ id: 'visit-one', title: '可查看的民情记录', content: '已登记内容' }],
    certificateRecords: [{ id: 'issued-one', status: '有效', templateName: '测试证明', internalRecordNo: 'TEST-001', issuedAt: today,
      subjectSnapshots: { person1: { id: 'person-one', name: '测试居民' } },
      outputSnapshot: { title: '归档证明标题', content: '归档原文' } },
    { id: 'draft-one', status: 'draft', templateName: '未归档草稿', outputSnapshot: { content: '不能透露的草稿' } }],
  } };
  await atomicJson(path.join(root, 'lan-workspace/workspace.json'), business);
  const original = await fs.readFile(path.join(root, 'lan-workspace/workspace.json'));
  const requested = [];
  const fetchImpl = (url, options) => { requested.push(String(url)); assert.equal(new URL(url).hostname, '127.0.0.1', 'no cloud requests allowed'); return fetch(url, options); };
  const runtime = new StandaloneAccountRuntime({ userDataPath: root });
  const manager = new LocalBackendManager({ backendEntry: path.resolve(__dirname, '../../..', 'backend/src/index.js'), prepareData: () => runtime.prepareData(), isolated: true, fetchImpl });
  const auth = new StandaloneAuthService({ runtime, store: new AuthStore({ userDataPath: runtime.directory }), machineId: 'fixture-device', baseUrl: `http://127.0.0.1:${await port()}`, fetchImpl, ensureReady: config => manager.ensureReady(config) });
  const workspaces = new AccountWorkspaceManager({ userDataPath: root, fetchImpl, port: 0, host: '127.0.0.1', discovery: false }); auth.localWorkspaceService = workspaces;
  workspaces.resolveMobileAccount = (userId, ownerId) => runtime.mobileAccount(userId, ownerId);
  t.after(async () => { await workspaces.stop(); await manager.stop(); await fs.rm(root, { recursive: true, force: true }); });
  const status = await auth.login({ phone: user.phone, password: 'test-password' });
  assert.equal(status.account.id, user.id); assert.equal(status.mode, 'standalone'); assert.equal(status.entitlement.plan, 'permanent');
  assert.equal((await auth.request('/unit/workspace/data')).data.personnel[0].id, 'person-one');
  const ownerStore = new RemoteDatabaseStore({ authService: auth });
  const ownerAuth = new FoundationAuthService({ authService: auth });
  const ownerBusiness = new FoundationBusinessService({ store: ownerStore, authorize: value => ownerAuth.authorize(value) });
  const overview = () => ownerBusiness.request({ path: '/api/v3/dashboard/overview', method: 'GET' });
  await assert.rejects(auth.changePassword({ oldPassword: 'wrong-password', newPassword: 'another-password' }), /原密码错误/u);
  assert.equal((await ownerAuth.bootstrap()).state, 'licensed');

  const invalidateSession = () => { auth.session = { ...auth.session, token: 'invalid-test-token' }; };
  invalidateSession();
  assert.deepEqual((await overview()).error, { code: 'PRODUCT_AUTH_REQUIRED', message: '本机登录已失效，请重新登录' });
  assert.equal((await ownerAuth.refresh()).reauthMessage, '本机登录已失效，请重新登录');
  assert.equal((await ownerAuth.bootstrap()).state, 'login-required');
  const credentials = { phone: user.phone, password: 'test-password' };
  assert.equal((await ownerAuth.login(credentials)).state, 'licensed');
  invalidateSession();
  assert.equal((await ownerAuth.refresh()).state, 'login-required');
  assert.equal((await ownerAuth.login(credentials)).reauthMessage, undefined);
  assert.equal((await overview()).ok, true);
  assert.equal((await ownerStore.read()).personnel[0].id, 'person-one');
  await ownerStore.resetForAccountChange();
  assert.deepEqual(await fs.readFile(path.join(root, 'lan-workspace/workspace.json')), original);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, 'license/local-auth.json'))), oldAuth);
  assert.equal(workspaces.active.config.authMode, 'standalone');
  const mobile = workspaces.active.mobile, pair = (await mobile.pairing('127.0.0.1')).data;
  assert.equal(pair.accountMode, 'standalone');
  async function exchange(payload, mode = 'pair', device = {}) {
    const seed = seedOf(mode === 'pair' ? pair.pairingToken : device.deviceKey);
    const envelope = { workspaceId: pair.workspaceId, mode, keyId: mode === 'pair' ? pairId(pair.pairingToken) : device.deviceId, requestId: randomBytes(16).toString('hex'), issuedAt: Date.now() };
    const response = await fetch(`http://127.0.0.1:${mobile.miniProgram.info().port}/api/mobile-channel/v1/exchange`, { method: 'POST', body: JSON.stringify(seal({ ...payload, ...device }, envelope, seed, 'request')) });
    assert.equal(response.status, 200); return open(await response.json(), seed, 'response');
  }
  const login = await exchange({ kind: 'auth', path: '/login', method: 'POST', body: { phone: user.phone, password: 'test-password' } });
  assert.equal(login.status, 200); assert.equal(login.data.user.id, user.id);
  const wrong = await exchange({ kind: 'auth', path: '/login', method: 'POST', body: { phone: user.phone, password: 'wrong-password' } }); assert.equal(wrong.status, 401);
  const paired = await exchange({ kind: 'request', path: '/pair', method: 'POST', token: login.data.token, body: { pairingToken: pair.pairingToken, deviceId: 'test-mobile-device' } });
  const receipt = JSON.parse(Buffer.from(paired.body, 'base64').toString()); assert.equal(receipt.account.id, user.id);
  const snapshot = await exchange({ kind: 'request', path: '/snapshot', method: 'GET', token: login.data.token }, 'device', { deviceId: 'test-mobile-device', deviceKey: receipt.deviceKey });
  assert.equal(snapshot.status, 200); assert.equal(JSON.parse(Buffer.from(snapshot.body, 'base64').toString()).data.personnel[0].id, 'person-one');
  assert.equal((await auth.request('/ai/quota')).billingUnit, 'provider');
  const member = await auth.createUnitMember({ phone: '13700000001', name: '测试成员', preset: 'custom', permissions: { personnel: ['view'] }, aiAccessEnabled: false });
  const hostAddress = '192.168.44.3';
  t.mock.method(os, 'networkInterfaces', () => ({ fixture: [{ address: hostAddress, family: 'IPv4', internal: false }] }));
  const childFetch = (url, options) => {
    const target = new URL(url);
    if (target.hostname === hostAddress) target.hostname = '127.0.0.1';
    return fetchImpl(target, options);
  };
  const invalidated = await workspaces.desktopPairing();
  const shortPairing = await workspaces.desktopPairing();
  assert.equal(shortPairing.code.length, 22);
  const hostClient = new StandaloneLanClient({ userDataPath: path.join(root, 'child'), fetchImpl: childFetch });
  await assert.rejects(hostClient.configure(invalidated.code), /过期/u);
  const child = new StandaloneAuthService({ runtime: new StandaloneAccountRuntime({ userDataPath: path.join(root, 'child') }), hostClient,
    store: new AuthStore({ userDataPath: path.join(root, 'child/standalone') }), machineId: 'child-computer', baseUrl: 'http://127.0.0.1:1', fetchImpl: childFetch,
    ensureReady: () => { throw new Error('member must never start a second account service'); } });
  await child.setServerConfig({ pairingCode: shortPairing.code });
  const initial = await child.login({ phone: member.user.phone, password: member.initialPassword });
  assert.equal(initial.account.mustChangePassword, true); assert.equal(hostClient.binding.deviceKey, undefined);
  const ready = await child.changePassword({ oldPassword: member.initialPassword, newPassword: 'member-new-password' });
  assert.equal(ready.account.id, member.user.id); assert.equal(ready.account.mustChangePassword, false); assert.ok(hostClient.binding.deviceKey);
  assert.equal((await child.checkLanWorkspace({ ip: hostAddress })).baseUrl, `http://${hostAddress}:${workspaces.info().port}`);

  const packageDir = path.join(root, 'offline-update');
  await fs.mkdir(packageDir);
  const packageName = 'community-ai-management-system-9.0.0-win-x64.exe';
  const packageBytes = Buffer.from('synthetic update package');
  const updateInfo = { version: '9.0.0', releaseDate: '2026-12-01T00:00:00Z', files: [{
    url: packageName, size: packageBytes.length, sha512: createHash('sha512').update(packageBytes).digest('base64'),
  }] };
  const manifest = path.join(packageDir, 'latest.yml');
  await fs.writeFile(manifest, JSON.stringify(updateInfo));
  await fs.writeFile(path.join(packageDir, 'release-notes.md'), '- 修复模拟发放查询\n- 新增模拟更新记录\n');
  await fs.writeFile(path.join(packageDir, packageName), Buffer.alloc(packageBytes.length));
  await assert.rejects(workspaces.active.desktopUpdates.importManifest(manifest), /校验信息不一致/u);
  assert.deepEqual(await workspaces.active.desktopUpdates.list(), []);
  await fs.writeFile(path.join(packageDir, packageName), packageBytes);
  await fs.writeFile(path.join(packageDir, packageName + '.blockmap'), 'synthetic block index');
  await workspaces.active.desktopUpdates.importManifest(manifest);
  const updater = new LanDesktopUpdateClient((platform, version) => hostClient.desktopUpdate(platform, version, child.session.token));
  const offer = await updater.check({ platform: 'win32-x64', currentVersion: '8.0.0' });
  assert.equal(offer.latestVersion, '9.0.0');
  assert.match(offer.releaseNotes, /修复模拟发放查询/u);
  assert.equal(offer.updateInfo.releaseDate, updateInfo.releaseDate);
  assert.deepEqual(await updater.check({ platform: 'darwin-arm64', currentVersion: '8.0.0' }), { hasUpdate: false, noPackage: true });
  const macPackageName = 'community-ai-management-system-9.1.0-arm64.zip';
  const macManifest = path.join(packageDir, 'latest-mac.yml');
  await fs.writeFile(path.join(packageDir, macPackageName), packageBytes);
  await fs.writeFile(macManifest, JSON.stringify({ ...updateInfo, version: '9.1.0', files: [{ ...updateInfo.files[0], url: macPackageName }] }));
  await workspaces.active.desktopUpdates.importManifest(macManifest);
  const history = await workspaces.active.desktopUpdates.history();
  assert.deepEqual(history.map(item=>item.version), ['9.1.0','9.0.0']);
  assert.match(history[1].releaseNotes, /修复模拟发放查询/u);
  assert.equal(history[0].file,undefined);
  const macOffer = await updater.check({ platform: 'darwin-arm64', currentVersion: '9.0.0' });
  assert.equal(macOffer.latestVersion, '9.1.0');
  assert.equal(await (await childFetch(new URL(macPackageName, macOffer.url))).text(), packageBytes.toString());
  assert.deepEqual(await updater.check({ platform: 'win32-x64', currentVersion: '9.0.0' }), { hasUpdate: false });
  const feedOptions = await updater.feedOptions(offer);
  const provider = new feedOptions.updateProvider(feedOptions, {}, {});
  const certified = await provider.getLatestVersion();
  const [resolved] = provider.resolveFiles(certified);
  assert.equal(resolved.info.sha512, updateInfo.files[0].sha512);
  assert.equal(provider.isUseMultipleRangeRequest, false);
  const range = await childFetch(resolved.url, { headers: { Range: 'bytes=0-8' } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), packageBytes.subarray(0, 9).toString());
  assert.equal(await (await childFetch(resolved.url)).text(), packageBytes.toString());
  assert.equal(await (await childFetch(new URL(packageName + '.blockmap', offer.url))).text(), 'synthetic block index');
  const unknown = new URL(resolved.url);
  unknown.pathname = unknown.pathname.replace(/desktop-update\/[^/]+/u, 'desktop-update/invalid');
  assert.equal((await childFetch(unknown)).status, 404);
  const otherComputer = new StandaloneLanClient({ userDataPath: path.join(root, 'other'), fetchImpl: childFetch });
  await assert.rejects(otherComputer.configure(shortPairing.code), /过期/u);

  const store = new RemoteDatabaseStore({ authService: child });
  const authorize = new FoundationAuthService({ authService: child });
  const service = new FoundationBusinessService({ store, authorize: value => authorize.authorize(value) });
  const read = (path, method = 'GET') => service.request({ path: `/api/v3${path}`, method });
  const summary = await read('/dashboard/member-overview');
  assert.deepEqual(summary.data?.finance, { incomeCents: 250000, expenseCents: 8000, balanceCents: 242000 });
  assert.equal(summary.data?.counts.certificates, 1);
  assert.doesNotMatch(JSON.stringify(summary), /财务测试明细|sensitive-finance-row|归档原文/u);
  for (const route of ['/finance-records', '/finance-account-balance', '/certificate-records', '/certificate-archive']) {
    assert.equal((await read(route)).error?.code, 'FORBIDDEN');
  }
  assert.equal((await read('/dashboard/member-overview', 'PATCH')).error?.code, 'FORBIDDEN');
  assert.equal((await read('/certificate-records/issued-one/issue', 'POST')).error?.code, 'FORBIDDEN');
  const archive = await read('/certificate-archive?personId=person-one');
  assert.deepEqual(archive.data?.items.map(row => row.id), ['issued-one']);
  assert.doesNotMatch(JSON.stringify(archive), /未归档|归档原文/u);
  assert.equal((await read('/certificate-archive/issued-one?personId=person-one')).data?.item.content, '归档原文');
  assert.equal((await read('/certificate-archive/draft-one?personId=person-one')).error?.code, 'NOT_FOUND');
  const snapshotForMember = await child.request('/unit/workspace/data');
  assert.equal(snapshotForMember.data.financeRecords, undefined);
  assert.equal(snapshotForMember.data.certificateRecords, undefined);
  assert.equal((await read('/service-records')).error?.code, 'FORBIDDEN');
  assert.deepEqual((await read('/community-housing/sites')).data?.items, []);
  assert.equal((await read('/community-housing/sites', 'POST')).error?.code, 'FORBIDDEN');
  assert.equal((await read('/meetings')).error?.code, 'FORBIDDEN');

  await auth.updateMemberPermissions({ memberId: member.user.id, permissions: { personnel: ['view'], archive: ['view'], visit: ['view'] } });
  await child.login({ phone: member.user.phone, password: 'member-new-password' });
  assert.equal((await read('/certificate-archive?keyword=TEST-001')).data?.items[0].internalRecordNo, 'TEST-001');
  assert.equal((await read('/certificate-archive/issued-one')).data?.item.content, '归档原文');
  assert.equal((await read('/service-records')).data?.items[0].id, 'visit-one');
  assert.equal((await read('/service-records/summary')).data?.sceneCounts.visit, 1);
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    assert.equal((await read('/service-records/visit-one', method)).error?.code, 'FORBIDDEN');
  }
  const forbiddenWrite = await child.request('/unit/workspace/data');
  await assert.rejects(child.request('/unit/workspace/data', {
    method: 'PUT', body: { version: forbiddenWrite.version, data: { visitRecords: [] } },
  }), /无权修改/u);
  await store.resetForAccountChange();
  await assert.rejects(child.login({ phone: user.phone, password: 'test-password' }), /主账号请在原主电脑|不属于当前配对/);
  await auth.updateMemberStatus({ memberId: member.user.id, isActive: false });
  await assert.rejects(child.request('/auth/profile'), /停用|无效|失效|账号|过期/);
  const housing = (path, method = 'GET', body) => ownerBusiness.request({ path: '/api/v3/community-housing' + path, method, body });
  const site = (await housing('/sites', 'POST', { name: '合成物业小区' })).data.item;
  const importBody = { siteId: site.id, noUnit: true, rows: [{ row: 2, building: '一栋', roomNo: '0102', area: '100', ownerName: '合成户主' }] };
  const checked = (await housing('/import-preview', 'POST', importBody)).data;
  assert.equal(checked.items[0].status, 'new');
  assert.equal((await housing('/reviewed-import', 'POST', { ...importBody, version: checked.version })).data.count, 1);
  const billing = { siteId: site.id, year: 2026 };
  assert.equal((await housing('/property-fees/rate', 'PATCH', { ...billing, rate: '1.2' })).ok, true);
  const issue = (await housing('/property-fees/issue-preview', 'POST', billing)).data;
  assert.equal((await housing('/property-fees/issue', 'POST', { ...billing, version: issue.version })).data.count, 1);
  const bills = (await housing('/property-fees?' + new URLSearchParams(billing))).data.items;
  assert.equal(bills[0].dueCents, 144000);
  assert.deepEqual((await workspaces.active.readWorkspace()).data.financeRecords, business.data.financeRecords);
  await manager.stop();
  await assert.rejects(workspaces.active.authorize({ headers: { authorization: `Bearer ${login.data.token}` } }), /本机账号核验/);
  assert.equal(requested.some(url => url.includes('unreachable-cloud')), false);
});

test('子电脑拒绝公开服务器、缺失到期时间和过期配对码', () => {
  const value = { protocol: 'village-mobile-pair-v1', accountMode: 'standalone', workspaceId: 'a'.repeat(32), ownerId: 'owner', pairingToken: 'b'.repeat(48), expiresAt: Date.now() + 60000, miniProgram: { protocol: 'village-mini-channel-v1', endpoint: 'http://192.168.1.10:3003' } };
  assert.equal(parsePairing(JSON.stringify(value)).ownerId, 'owner');
  for (const invalid of [{ ...value, expiresAt: undefined }, { ...value, expiresAt: 1 }, { ...value, miniProgram: { ...value.miniProgram, endpoint: 'http://public.example:3003' } }]) assert.throws(() => parsePairing(JSON.stringify(invalid)), /配对码/);
});
