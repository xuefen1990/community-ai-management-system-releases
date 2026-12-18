'use strict';
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { JsonDatabaseStore } = require('../../src/main/database-store');
const { registerCompatibilityHandlers } = require('../../src/main/ipc-handlers');
const root = process.env.FOUNDATION_ELECTRON_TEST_DIR;
if (!root || !path.resolve(root).includes('/community-mobile-pairing-electron-')) throw Error('Disposable fixture required');
app.setPath('userData', path.join(root, 'isolated-user-data'));
const timer = setTimeout(() => app.exit(2), 110000);
app.whenReady().then(async () => {
  let window;
  try {
    const store = new JsonDatabaseStore({ userDataPath: app.getPath('userData') });
    await store.write({ settings: { villageName: '二维码隔离测试社区' }, personnel: [] });
    let account = { id: 'synthetic-owner', mainAccountId: 'synthetic-owner', role: 'main_account', name: '合成主账号' };
    let calls = 0, reviewSaved = 0, preview = false, catalogFailed = true, catalogCalls = 0, memberCalls = 0, accountMode = 'cloud';
    let conflicts = [{ userId:'synthetic-member',deviceId:'synthetic-device',operation:{operationId:'synthetic-operation-0001',entity:'resident',recordId:'person-1',changes:{phone:'13800000000'},baseValues:{phone:'13900000000'}},receipt:{status:'conflict',error:'双方修改需要主电脑确认'},current:{version:123,values:{name:'合成居民',phone:'13700000000'}},fields:[{key:'phone',label:'联系电话'}],label:'居民资料' }];
    const authService = {
      request: async route => { if (route === '/ai/quota') throw Error('synthetic quota failure'); return {}; },
      getStatus: async () => ({ authenticated: true, developmentPreview: preview, entitlement: { type: 'licensed' }, account, mode: accountMode }),
      getServerConfig: async () => ({ baseUrl: 'https://xuefeng0901.cn' }), getLoginPrefill: async () => ({ phone: '', password: '' }),
      getWorkspaceConnection: async () => ({ baseUrl: '' }),
      listUnitMembers: async () => { memberCalls++; return { members: [] }; },
      getUnitPermissionCatalog: async () => { catalogCalls++; if (catalogFailed) throw Error('synthetic catalog failure'); return { modules: [], presets: { custom: { label: '自定义', permissions: {} } } }; },
      listMemberApplications: async () => ({ applications: [] }),
    };
    const lanWorkspaceService = {
      prepareLocal: async () => {},
      mobileConflicts: async () => ({items:conflicts}),
      resolveMobileConflict: async (_user,input) => {assert.equal(input.choice,'fields');assert.deepEqual(input.phoneFields,['phone']);assert.equal(input.currentVersion,123);conflicts=[];reviewSaved++;return{status:'saved'};},
      mobileDevices: async () => ({devices:[{id:'synthetic-device',userId:'synthetic-member',pairedAt:'2026-11-01T00:00:00Z',revoked:false}]}),
      info: () => ({ enabled: true, ownerId: 'synthetic-owner', ips: ['192.168.50.2'], mobile: { workspaceId: 'synthetic-workspace' } }),
      mobilePairing: async () => {
        calls++;
        const data = { protocol: 'village-mobile-pair-v1', workspaceId: 'synthetic-workspace', ownerId: 'synthetic-owner', accountMode,
          endpoint: 'https://192.168.50.2:3002', port: 3002, fingerprint: 'a'.repeat(64), cloudBaseUrl: 'https://xuefeng0901.cn',
          pairingToken: String(calls).padStart(48, 'b'), expiresAt: Date.now() + 300000,
          miniProgram: { protocol: 'village-mini-channel-v1', port: 3003, endpoint: 'http://192.168.50.2:3003' } };
        return { payload: JSON.stringify(data), data, expiresAt: data.expiresAt };
      },
    };
    app.setLoginItemSettings = () => {};
    registerCompatibilityHandlers({ app, ipcMain, dialog, databaseStore: store, authService, lanWorkspaceService, shell: { openPath: async () => '' } });
    ipcMain.handle('check-for-app-update', async () => ({ ok: true, disabled: true }));
    for (const [channel, response] of Object.entries({ 'get-ai-assistant-conversation': { messages: [] }, 'list-ai-assistant-files': [], 'list-ai-assistant-operations': [], 'get-ai-settings': { mode: 'online', online: { enabled: false, providers: [] }, local: { enabled: false } } })) ipcMain.handle(channel, async () => response);
    window = new BrowserWindow({ show: false, width: 1600, height: 900, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, sandbox: false, nodeIntegration: false, webSecurity: true, preload: path.resolve(__dirname, '../../src/preload/index.js') } });
    await window.loadFile(path.resolve(__dirname, '../../src/renderer/foundation/index.html'));
    await window.webContents.executeJavaScript(`(async () => {
      const originalInterval = window.setInterval.bind(window);
      window.setInterval = (fn, ms, ...args) => { if (ms === 10000) window.qaRefreshPair = fn; return originalInterval(fn, ms, ...args); };
      const { foundation } = await import(new URL('./bootstrap.mjs', location.href).href);
      await foundation.router.push('/settings?tab=mobile');
    })()`);
    const wait = async expression => {
      for (let i = 0; i < 200; i++) { if (await window.webContents.executeJavaScript(expression)) return; await new Promise(resolve => setTimeout(resolve, 25)); }
      throw Error('Pairing UI timeout: ' + expression);
    };
    await wait(`!!document.querySelector('[data-testid="mobile-pairing-create"]')`);
    await window.webContents.executeJavaScript(`document.querySelector('[data-testid="mobile-pairing-create"]').click()`);
    await wait(`document.querySelector('[data-testid="mobile-pairing-code"] img')?.complete`);
    const result = { passed: true, layouts: [], refresh: false, expiry: false, memberDenied: false };
    for (const [width, height, zoom] of [[1600, 900, 1], [1080, 680, 1], [1080, 680, 1.15]]) {
      window.setContentSize(width, height); window.webContents.setZoomFactor(zoom);
      await new Promise(resolve => setTimeout(resolve, 200));
      const layout = await window.webContents.executeJavaScript(`(() => {
        const area = document.querySelector('[data-testid="mobile-pairing-code"]'), image = area.querySelector('img');
        const tabs = document.querySelector('[data-testid="settings-tabs-bar"]');
        const header = document.querySelector('[data-testid="settings-header-card"]');
        const pane = document.querySelector('[data-testid="settings-subtab-pane"]');
        pane.scrollTop = 0;
        const top = [tabs, header].map(el => el.getBoundingClientRect().top);
        const separated = tabs.getBoundingClientRect().bottom <= pane.getBoundingClientRect().top + 1
          && pane.getBoundingClientRect().top <= area.getBoundingClientRect().top;
        pane.scrollTop = 200;
        const fixed = [tabs, header].every((el, i) => el.getBoundingClientRect().top === top[i]);
        const scrolls = pane.scrollTop > 0;
        pane.scrollTop = 0;
        return { width: image.getBoundingClientRect().width, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
          overflow: area.scrollWidth > area.clientWidth + 1, text: area.innerText, separated, fixed, scrolls,
          rawText: !!area.querySelector('textarea'), copy: [...document.querySelectorAll('button')].some(b => b.textContent.includes('复制手机配对内容')) };
      })()`);
      assert.equal(layout.overflow, false); assert.equal(layout.rawText, false); assert.equal(layout.copy, false);
      assert(layout.separated && layout.fixed && layout.scrolls, JSON.stringify(layout));
      assert(Math.abs(layout.width - 280) < 1); assert.equal(layout.naturalWidth, 560); assert.equal(layout.naturalHeight, 560);
      assert(layout.text.includes('有效至') && layout.text.includes('手机扫码连接主电脑，同一局域网内同步'));
      assert(!layout.text.includes('pairingToken'));
      const capture = path.join(root, `pairing-${width}-${zoom}.png`);
      await fs.writeFile(capture, (await window.webContents.capturePage()).toPNG());
      result.layouts.push({ viewportWidth: width, viewportHeight: height, zoom, ...layout, screenshot: capture });
    }
    const first = await window.webContents.executeJavaScript(`document.querySelector('[data-testid="mobile-pairing-code"] img').src`);
    await window.webContents.executeJavaScript(`document.querySelector('[data-testid="mobile-pairing-create"]').click()`);
    await wait(`document.querySelector('[data-testid="mobile-pairing-create"]')?.disabled === false`);
    const second = await window.webContents.executeJavaScript(`document.querySelector('[data-testid="mobile-pairing-code"] img').src`);
    assert.notEqual(first, second); assert.equal(calls, 2); result.refresh = true;
    accountMode = 'standalone';
    await window.webContents.executeJavaScript(`document.querySelector('[data-testid="mobile-pairing-create"]').click()`);
    await wait(`[...document.querySelectorAll('[data-testid="mobile-pairing-code"] button')].some(button => button.textContent === '复制主电脑配对码')`);
    result.standalonePairingAction = true;
    accountMode = 'cloud';
    await window.webContents.executeJavaScript(`(async () => { const now = Date.now; Date.now = () => now() + 300001; await window.qaRefreshPair(); Date.now = now; })()`);
    await wait(`!document.querySelector('[data-testid="mobile-pairing-code"]')`); result.expiry = true;
    account = { id: 'synthetic-member', mainAccountId: 'synthetic-owner', role: 'member', permissions: { finance: ['view', 'update'] } };
    await window.webContents.executeJavaScript(`window.qaRefreshPair()`);
    await wait(`!document.querySelector('[data-testid="mobile-pairing-create"]')`); result.memberDenied = true;
    account = { id:'synthetic-owner',mainAccountId:'synthetic-owner',role:'main_account',name:'合成主账号' };
    const clickTab = async id => {
      const group = {members:'账号与权限',basic:'常规与外观',mobile:'设备互联'}[id];
      await window.webContents.executeJavaScript(`[...document.querySelectorAll('#settingsTabbar button')].find(b=>b.textContent==='${group}').click()`);
      await wait(`!!document.querySelector('[data-settings-tab="${id}"]')`);
      await window.webContents.executeJavaScript(`document.querySelector('[data-settings-tab="${id}"]').click()`);
      await wait(`document.querySelector('[data-settings-tab="${id}"]').getAttribute('aria-pressed')==='true'`);
    };
    preview = true;
    const memberCallsBeforePreview = memberCalls;
    await window.webContents.executeJavaScript(`document.querySelector('[data-testid="settings-subtab-pane"]').scrollTop = 200`);
    await clickTab('members');
    await wait(`document.querySelector('[data-testid="community-access-management"]')?.innerText.includes('当前为开发预览')`);
    assert.equal(catalogCalls, 0);
    assert.equal(memberCalls, memberCallsBeforePreview);
    assert(await window.webContents.executeJavaScript(`document.querySelector('[data-testid="settings-subtab-pane"]').scrollTop === 0 &&
      !document.querySelector('[data-testid="community-mobile-pairing"], [data-add-member], [data-quota-remaining]')`));
    result.preview = true;

    preview = false;
    await clickTab('basic');
    await clickTab('members');
    await wait(`document.querySelector('[data-member-list] [role="alert"]')?.innerText.includes('暂时无法加载') &&
      document.querySelector('[data-quota-remaining]')?.textContent === '暂不可用'`);
    assert(await window.webContents.executeJavaScript(`document.querySelector('[data-add-member]').disabled &&
      !document.querySelector('[data-member-list]').innerText.includes('synthetic catalog failure')`));
    catalogFailed = false;
    await window.webContents.executeJavaScript(`document.querySelector('[data-member-list] button').click()`);
    await wait(`document.querySelector('[data-member-count]')?.textContent === '0 人' && !document.querySelector('[data-add-member]').disabled`);
    await window.webContents.executeJavaScript(`document.querySelector('[data-add-member]').click()`);
    await wait(`!document.querySelector('[data-member-editor]').hidden`);
    result.memberRetry = true;

    await clickTab('mobile');
    await wait(`document.querySelector('[data-testid="mobile-sync-review"]')?.innerText.includes('合成居民')`);
    await window.webContents.executeJavaScript(`document.querySelector('[data-testid="mobile-sync-review"]').scrollIntoView({ block: 'start' })`);
    const reviewCapture = path.join(root,'sync-conflict-review.png');await fs.writeFile(reviewCapture,(await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript(`(()=>{const root=document.querySelector('[data-testid="mobile-sync-review"]');root.querySelector('input[type="checkbox"]').click();[...root.querySelectorAll('button')].find(b=>b.textContent==='保存勾选字段').click();})()`);
    await wait(`document.querySelector('[data-testid="mobile-sync-review"]')?.innerText.includes('暂无需要处理的同步修改')`);
    assert.equal(reviewSaved,1);result.conflictReview={passed:true,screenshot:reviewCapture};
    await fs.writeFile(path.join(root, 'result.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result)); clearTimeout(timer); window.destroy(); app.exit(0);
  } catch (error) {
    if (window && !window.isDestroyed()) await fs.writeFile(path.join(root, 'failure.png'), (await window.webContents.capturePage()).toPNG());
    await fs.writeFile(path.join(root, 'result.json'), JSON.stringify({ passed: false, error: error.stack }));
    console.error(error); clearTimeout(timer); window?.destroy(); app.exit(1);
  }
});
