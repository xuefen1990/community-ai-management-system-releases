'use strict';
// Run the real desktop entry against disposable synthetic data, never the installed profile.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { app, BrowserWindow, net, session, safeStorage } = require('electron');
const { seal } = require('../../src/main/offline-session-cache');
const root = process.env.STANDALONE_ELECTRON_TEST_DIR;
const desktopFeatures = require('../../src/shared/desktop-features.json');
// Historical packages can opt out explicitly; future checks include the restored ledger by default.
const firstRun=process.env.COMMUNITY_PACKAGED_FIRST_RUN==='1';
const expectLedger = process.env.COMMUNITY_EXPECT_CUSTOM_LEDGER !== '0';
if (!root || !path.resolve(root).startsWith('/tmp/community-standalone-ui-') && !path.resolve(root).startsWith('/private/tmp/community-standalone-ui-')) throw Error('Disposable synthetic directory required');
const profile = path.join(root, 'app-data', '社区AI管理系统'); fs.mkdirSync(path.join(profile, 'license'), { recursive: true }); fs.mkdirSync(path.join(profile, 'lan-workspace'), { recursive: true });
fs.writeFileSync(path.join(profile, 'development-profile.json'), JSON.stringify({ source: 'synthetic-test-only' }));
const user = { id: 'ui-owner', mainAccountId: 'ui-owner', phone: '18800000000', role: 'main_account', isActive: true };
const legacy = { accounts: [], remoteAccount: user, offlineSessions: { [user.phone]: seal({ user }, 'test-password') } };
if(!firstRun)fs.writeFileSync(path.join(profile, 'license/local-auth.json'), JSON.stringify(legacy));
if(!firstRun)fs.writeFileSync(path.join(profile, 'lan-workspace/config.json'), JSON.stringify({ ownerId: user.id, cloudBaseUrl: 'https://unreachable.invalid', shareEnabled: false }));
const ledgerSeed = expectLedger ? {
  customLedgers: [{ id:'ui-ledger',name:'历史台账兼容测试',version:1,fields:[
    {id:'legacy-name',label:'项目名称',type:'text',required:true,searchable:true,width:220},
    {id:'legacy-code',label:'编号',type:'text',required:true,searchable:true,width:220}
  ] }],
  customLedgerRecords: [{id:'ui-ledger-record',ledgerId:'ui-ledger',version:1,personId:'ui-person',householdId:'ui-household',
    values:{'legacy-name':'历史记录保留','legacy-code':'000012345678901234','retired-field':'历史隐藏字段','retired-zero':0,'retired-false':false},createdAt:'2026-10-30T00:00:00.000Z'}]
} : {};
const financeSeed=Array.from({length:21},(_,i)=>({id:'finance-fixture-'+i,recordDate:i?'2026-10-'+String(i).padStart(2,'0'):'2023-01-01',recordType:'income',category:'其他收入',summary:'合成财务验收 '+i,amountCents:10000+i,counterparty:'合成测试单位',counterpartyAccount:'000012345678901234',transactionInfo:'完整合成附言',bankTransactionNo:'TEST'+i}));
if(!firstRun)fs.writeFileSync(path.join(profile, 'lan-workspace/workspace.json'), JSON.stringify({ version: 1, data: { personnel: [{ id: 'ui-person', name: '合成测试居民', gender: '男' }], settings: { villageName: '独立模式测试社区' }, finances:financeSeed,financeRecords:financeSeed,financeOpeningBalance:{startDate:'2023-01-01',amountCents:0}, ...ledgerSeed } }));
assert.equal(app.isPackaged, true, 'Use the packaged runtime, not a development Electron process');
app.setPath('appData', path.join(root, 'app-data'));
app.setLoginItemSettings = () => {};
safeStorage.isEncryptionAvailable = () => false; // Disposable synthetic credentials only.
// Exercise the real update IPC without downloading or installing on the host.
const updateChecks = [];
const actualFetch = net.fetch.bind(net);
app.isInApplicationsFolder = () => true;
net.fetch = (input, options) => {
  const url = new URL(input);
  if (url.origin !== 'https://xuefeng0901.cn' || url.pathname !== '/api/update/check') return actualFetch(input, options);
  assert.equal(options?.headers, undefined);
  assert.equal(options?.body, undefined);
  assert.equal(url.searchParams.get('version'), app.getVersion());
  assert.equal(url.searchParams.get('platform'), 'darwin-arm64');
  assert.equal(url.searchParams.get('channel'), 'stable');
  updateChecks.push(url.pathname);
  return Promise.resolve(Response.json({ hasUpdate: false }));
};
// Keep the actual account/runtime implementation, but bind its local backend to an unused QA port.
const authModule = require('../../src/main/standalone-auth-service');
const BackendAuth = authModule.StandaloneAuthService;
const backendUrl = process.env.COMMUNITY_PACKAGED_TEST_BACKEND_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(backendUrl || '')) throw Error('Disposable loopback backend required');
authModule.StandaloneAuthService = class extends BackendAuth { constructor(options) { super({ ...options, baseUrl: backendUrl }); } };
// Online map tiles are explicitly optional; fixture them for the standalone
// offline QA so the test still rejects accidental public account/AI requests.
const mapModule=require('../../src/main/map-service');
const RealMapService=mapModule.MapService;
mapModule.MapService=class extends RealMapService {
  async tile(){return Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));}
  async search(){return [];}
};
const blocked = [], errors = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) { for (let n = 0; n < 240; n++) { const value = await fn(); if (value) return value; await pause(100); } throw Error('Timeout: ' + label); }
require('../../src/main/index');
const timer = setTimeout(() => { console.error('UI timeout'); app.exit(1); }, 150000);
app.whenReady().then(async () => {
  let window;
  try {
    session.defaultSession.webRequest.onBeforeRequest((request, done) => { const u = new URL(request.url); const cancel = ['https:', 'http:'].includes(u.protocol) && u.hostname !== '127.0.0.1'; if (cancel) blocked.push(u.origin); done({ cancel }); });
    window = await until(() => BrowserWindow.getAllWindows()[0], 'window');
    window.webContents.setBackgroundThrottling(false);
    window.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message); });
    const js = code => window.webContents.executeJavaScript(code);
    const capture = async name => {
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      const png=(await window.webContents.capturePage()).toPNG();assert.ok(png.length>1000,'complete screenshot');
      const image=path.join(root,name);await fsp.writeFile(image,png);console.log('Packaged QA captured '+name);return image;
    };
    if(firstRun){
      await until(()=>js("typeof window.api?.registerProductAuth==='function'"),'first-run bridge');
      const reopened=process.env.COMMUNITY_PACKAGED_FIRST_RUN_REOPEN==='1';
      const credentials={phone:'18800000001',password:'offline-fixture-password-147',confirmPassword:'offline-fixture-password-147'};
      const registered=await js(`window.api.${reopened?'loginProductAuth':'registerProductAuth'}(${JSON.stringify(credentials)})`);
      assert.equal(registered.ok,true,registered.error?.message);assert.equal(registered.data.state,'licensed');
      let parcel;
      if(!reopened){const result=await js(`window.api.businessRequest({method:'POST',path:'/api/v3/land-parcels',body:{parcelNo:'OFFLINE-001',name:'合成离线地块',parcelType:'水田',areaSquareMeterX100:125,customFields:{zero:0,flag:false}}})`);assert.equal(result.ok,true,result.error?.message);parcel=result.data.parcel;}
      else{const result=await js(`window.api.businessRequest({path:'/api/v3/land-parcels'})`);assert.equal(result.ok,true);parcel=result.data.items[0];assert.equal(parcel.parcelNo,'OFFLINE-001');assert.equal(parcel.customFields.flag,false);}
      const loggedOut=await js('window.api.logoutProductAuth()');assert.equal(loggedOut.ok,true);
      const loggedIn=await js(`window.api.loginProductAuth(${JSON.stringify(credentials)})`);assert.equal(loggedIn.ok,true,loggedIn.error?.message);
      const status=await js('window.api.getLocalAuthStatus()');assert.equal(status.authenticated,true);assert.equal(status.mode,'standalone');
      const rows=await js(`window.api.businessRequest({path:'/api/v3/land-parcels'})`);assert.equal(rows.data.items[0].id,parcel.id);assert.equal(rows.data.items[0].customFields.zero,0);
      const checksBefore=updateChecks.length;
      const update = await js('window.api.checkForAppUpdate()');
      assert.equal(update.ok, true);
      assert.equal(update.hasUpdate, false);
      assert.equal(update.noPackage, true);
      assert.equal(updateChecks.length, checksBefore);
      assert.deepEqual(blocked, []);
      const mode = await js("window.api.businessRequest({path:'/api/v3/work-mode'})");
      assert.equal(mode.ok, true);
      assert.ok(['community','village'].includes(mode.data.mode));
      const housing=await js("window.api.businessRequest({path:'/api/v3/community-housing/statistics'})");
      assert.equal(housing.ok,true,housing.error?.message);
      const result={ok:true,packaged:true,version:app.getVersion(),freshStandalone:!reopened,processReopen:reopened,offlineRegistration:!reopened,logoutAndLogin:true,dataRetained:true,updateCheck:true,publicOrigins:blocked};
      await fsp.writeFile(path.join(root,reopened?'fresh-reopen-result.json':'fresh-result.json'),JSON.stringify(result,null,2));await fsp.writeFile(path.join(root,'result.json'),JSON.stringify(result,null,2));clearTimeout(timer);app.quit();return;
    }
    await until(() => js("document.querySelector('[data-testid=community-auth-submit]') && document.body.innerText.includes('本机账号登录')"), 'local login');
    await js("localStorage.setItem('cwt_menu_visibility_config',JSON.stringify({statistics:{visible:true,customAlias:'合成统计别名',order:14}}))");
    await capture('login.png');
    await js(`(()=>{for (const [id,value] of [['login-phone','18800000000'],['login-password','test-password']]){const e=document.getElementById(id); if(!e) throw Error('missing '+id); e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}));}document.querySelector('.login-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));})()`);
    await until(() => js("location.hash.includes('overview') && !document.querySelector('.foundation-account-gate')"), 'migrated home');
    assert.equal((await js('window.api.getLocalAuthStatus()')).mode, 'standalone');
    const workspace = await js('window.api.readFoundationWorkspace()');
    assert.equal(workspace.database.personnel[0].id, 'ui-person');
    await until(async () => (await js('window.api.getAccountPreferences()')).menu.statistics?.customAlias === '合成统计别名', 'preserved menu alias');
    assert.equal(await js('window.api.getVersion()'), process.env.COMMUNITY_PACKAGED_TEST_VERSION);
    console.log('Packaged QA synthetic login passed');
    const menus = desktopFeatures.features.filter(feature => expectLedger || feature.key !== 'custom-ledgers').map(feature => feature.route);
    for (const route of menus) { await js(`import(new URL('foundation/bootstrap.mjs',document.baseURI).href).then(m=>m.foundation.router.push(${JSON.stringify(route)}))`); await pause(350); assert.equal((await js('location.hash')).split('?')[0], '#' + route); }
    assert.equal((await js('window.api.readFoundationWorkspace()')).database.personnel[0].id, 'ui-person');
    console.log(`Packaged QA ${menus.length} menus passed`);
    const features = await js(`(${async function () {
      const { foundation } = await import(new URL('foundation/bootstrap.mjs', document.baseURI).href);
      const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
      const wait = async (fn, label) => { for(let i=0;i<180;i++){if(fn())return;await pause(50);}throw Error('Timeout: '+label); };
      const check = (value,label) => {if(!value)throw Error(label);};
      await foundation.router.push('/settings?tab=map');
      await wait(()=>document.querySelector('[data-testid="settings-map-canvas"] .leaflet-map-pane'),'packaged map assets');
      const panel = document.querySelector('[data-testid="map-settings-panel"]');
      [...panel.querySelectorAll('button')].find(b=>b.textContent==='标记村委会'||b.textContent==='重标村委会').click();
      const canvas=panel.querySelector('[data-testid="settings-map-canvas"]'),rect=canvas.getBoundingClientRect();
      canvas.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:rect.left+rect.width*.55,clientY:rect.top+rect.height*.55}));
      await wait(()=>![...panel.querySelectorAll('button')].find(b=>b.textContent==='保存并同步大屏').disabled,'marker ready');
      [...panel.querySelectorAll('button')].find(b=>b.textContent==='保存并同步大屏').click();
      await wait(()=>document.querySelector('[data-testid="map-save-status"]').textContent==='已保存','real main/backend map settings save');
      await foundation.router.push('/statistics');
      await wait(()=>document.querySelector('[data-testid="stat-tab-land-brain"]'),'statistics');
      for(const tab of ['demographics','housing-brain','party-duty','visits-brain','duty-brain','finance-brain','land-brain']){
        document.querySelector('[data-testid="stat-tab-'+tab+'"]').click();await pause(150);
        check(document.querySelector('[data-testid="stat-tab-'+tab+'"].active'),'statistics tab '+tab);
      }
      document.querySelector('[data-testid="community-footer-screen"]').click();
      await wait(()=>document.querySelector('[data-testid="statistics-big-screen"]'),'footer data screen');
      check(document.querySelector('[data-testid="statistics-big-screen"] h1').textContent.includes('独立模式测试社区'),'workspace name');
      const screenMap=document.querySelector('.community-screen-map').getBoundingClientRect();
      const screenColumns=getComputedStyle(document.querySelector('.community-screen-dashboard')).gridTemplateColumns.split(' ').length;
      check(screenColumns===3,'three-column screen');
      check(Math.abs(screenMap.width/screenMap.height-946/570)<.01,'landscape map ratio');
      check(!Object.keys(window.api).some(key=>/aerial/i.test(key)),'withdrawn image import API');
      [...document.querySelectorAll('[data-testid="statistics-big-screen"] button')].find(b=>b.textContent==='返回').click();
      await wait(()=>!document.querySelector('[data-testid="statistics-big-screen"]'),'screen return');
      document.querySelector('[data-testid="community-footer-mobile"]').click();
      await wait(()=>document.querySelector('[data-testid="community-mobile-settings"]'),'mobile shortcut');
      check(document.querySelectorAll('.community-footer-shortcuts button').length===4,'four shortcuts');
      check(!document.querySelector('.foundation-connect-table').innerText.includes('底册接口待接通'),'no stale roster sync status');
      check(document.querySelectorAll('.foundation-connect-table thead th').length===4,'cadre roster shows actual fields');
      document.querySelector('[data-testid=community-mobile-sync-entry]').click();
      await wait(()=>document.querySelector('[data-settings-tab=mobile][aria-selected=\"true\"]') && document.activeElement === document.querySelector('[data-testid=community-mobile-pairing] h3'),'working phone pairing entry');
      check(!!window.echarts?.init,'browser chart runtime');
      const chartHost=document.createElement('div');chartHost.style.cssText='width:320px;height:240px';document.body.append(chartHost);
      const chart=window.echarts.init(chartHost);chart.setOption({xAxis:{type:'category',data:['测试']},yAxis:{},series:[{type:'bar',data:[7]}]});
      check(chart.getOption().series[0].data[0]===7 && !!chartHost.querySelector('canvas'),'chart renders after dependency slimming');chart.dispose();chartHost.remove();
      await foundation.router.push('/settings?tab=basic');
      await wait(()=>document.querySelector('[data-testid=community-check-update]'),'settings update entry');
      document.querySelector('[data-testid=community-check-update]').click();
      await wait(()=>document.querySelector('[data-testid=community-update-settings]').innerText.includes('当前已是最新版本'),'settings reports update check result');
      return {mapSavedWithRealMain:true,statisticsTabs:7,dataScreen:true,screenColumns,mapRatio:screenMap.width/screenMap.height,imageImportRemoved:true,mobileShortcut:true,mobileSyncEntry:true,browserChartRendered:true,fourShortcuts:true,updateCheck:true};
    }})()`);
    assert.equal(await js("[...document.querySelectorAll('aside button')].some(b=>b.textContent.includes('自定义台账'))"),expectLedger,'explicit delivery expectation for custom ledgers');
    features.customLedgerExcluded=!expectLedger;
    features.financeWorkspace=await js(`(async()=>{
      const {foundation}=await import(new URL('foundation/bootstrap.mjs',document.baseURI).href);
      await foundation.router.push('/finance');
      for(let i=0;i<180;i++){const table=document.querySelector('.fin-ledger-table');if(table?.getClientRects().length&&getComputedStyle(table).visibility==='visible')break;await new Promise(r=>setTimeout(r,50));}
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const check=(v,label)=>{if(!v)throw Error('Packaged finance: '+label);};
      check(document.querySelectorAll('[data-fin-tab]').length===4,'four sections');
      check(document.querySelector('[data-action="all-data"]')?.classList.contains('active'),'default all history');
      check(document.querySelector('[data-field="startDate"]').value==='2023-01-01','earliest history');
      check(document.querySelectorAll('[data-ledger-row]').length===20,'default page size');
      check(document.querySelector('.fin-page-position').textContent==='第 1 / 2 页','all-history pagination');
      const rowHeight=document.querySelector('[data-ledger-row]').getBoundingClientRect().height;
      check(rowHeight>0&&rowHeight<=40,'compact rows: '+rowHeight);
      document.querySelector('[data-detail-id]').click();
      check(document.querySelector('.fin-detail-panel').textContent.includes('000012345678901234'),'complete account in readonly detail');
      document.querySelector('[data-action="close-detail"]').click();
      return {fourSections:true,defaultAllHistory:true,historyRange:true,pagination:true,compactRows:true,completeReadonlyDetail:true};
    })()`);

    if(expectLedger){
      const scenario=require('./custom-ledger-electron-scenario.cjs');
      features.customLedger=await js('('+scenario.toString()+')()');
      const attachmentSource=path.join(root,'ledger-attachment.png');
      const attachmentBase64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      await fsp.writeFile(attachmentSource,Buffer.from(attachmentBase64,'base64'));
      await js("(()=>{const e=document.createElement('input');e.type='file';e.id='ledger-native-file-qa';e.hidden=true;document.body.append(e);})()");
      try{
        window.webContents.debugger.attach('1.3');
        const {root:node}=await window.webContents.debugger.sendCommand('DOM.getDocument');
        const {nodeId}=await window.webContents.debugger.sendCommand('DOM.querySelector',{nodeId:node.nodeId,selector:'#ledger-native-file-qa'});
        await window.webContents.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files:[attachmentSource]});
        features.customLedger.nativeFileArchive=await js(`(async()=>{const f=document.getElementById('ledger-native-file-qa').files[0];if(!f)throw Error('No native File');const a=await import(new URL('foundation/custom-ledger-reference-api.mjs',document.baseURI).href);const saved=await a.archiveLedgerAttachment(f);const response=await fetch(saved.relativePath);if(!response.ok)throw Error('Attachment response '+response.status);const bytes=new Uint8Array(await response.arrayBuffer());if(btoa(String.fromCharCode(...bytes))!==${JSON.stringify(attachmentBase64)})throw Error('Attachment bytes differ');return {nativeFile:true,archived:true,readBack:true};})()`);
      }finally{if(window.webContents.debugger.isAttached())window.webContents.debugger.detach();await js("document.getElementById('ledger-native-file-qa')?.remove()");}
      features.customLedger.screenshots=[];
      for(const [width,height,zoom] of [[1600,900,1],[1080,680,1],[1080,680,1.15]]){
        window.setContentSize(width,height);window.webContents.setZoomFactor(zoom);await pause(250);
        assert.equal(await js('document.documentElement.scrollWidth>innerWidth+2'),false,'ledger viewport overflow');
        await until(()=>js(`(()=>{const e=document.querySelector('.community-custom-ledger-page .el-pagination__jump input');if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e;})()`),`ledger jump input clickable at ${width}px, zoom ${zoom}`);
        features.customLedger.screenshots.push(await capture(`ledger-${width}-${zoom}.png`));
      }
      window.webContents.setZoomFactor(1);window.webContents.reload();
      await until(()=>js("document.querySelector('[data-testid=custom-records-table]')?.innerText.includes('历史记录已编辑')"),'ledger route reload and historical data');
      const db=(await js('window.api.readFoundationWorkspace()')).database;
      assert.equal(db.customLedgerRecords.find(r=>r.id==='ui-ledger-record').values['retired-field'],'历史隐藏字段');
      assert.equal(db.personnel[0].id,'ui-person');features.customLedger.reloadPreserved=true;
    }
    console.log('Packaged QA map, statistics and data screen passed');
    await js("document.querySelector('[data-testid=community-footer-screen]').click()");
    await until(() => js("document.querySelector('.community-screen-map-canvas .leaflet-map-pane')"), 'packaged screen map');
    const screenScreenshots=[];
    for(const [width,height] of [[1600,900],[1080,680]]){
      window.setContentSize(width,height);await pause(250);
      const layout=await js("(()=>{const e=document.querySelector('.community-screen-map').getBoundingClientRect(),d=document.querySelector('.community-screen-scale').getBoundingClientRect();return {ratio:e.width/e.height,overflow:d.width>innerWidth+2||d.height>innerHeight+2};})()");
      assert.ok(Math.abs(layout.ratio-946/570)<.01);assert.equal(layout.overflow,false);
      screenScreenshots.push(await capture(`screen-${width}.png`));
    }
    await js("[...document.querySelectorAll('[data-testid=statistics-big-screen] button')].find(b=>b.textContent==='返回').click()");
    await js("import(new URL('foundation/bootstrap.mjs',document.baseURI).href).then(m=>m.foundation.router.push('/settings?tab=ai-assistant'))");
    await until(() => js("document.querySelector('[data-testid=standalone-ai-settings] input[type=password]')"), 'own AI settings');
    const screenshots = [];
    for (const [width, height] of [[1600,900],[1080,680]]) { window.setContentSize(width,height); await pause(250); const layout = await js("(()=>{const e=document.querySelector('[data-testid=standalone-ai-settings]');return {overflow:e.scrollWidth>e.clientWidth,secret:!!e.querySelector('input[type=password]')};})()"); assert.equal(layout.overflow,false); assert.equal(layout.secret,true); screenshots.push(await capture(`ai-${width}.png`)); }
    assert.equal(blocked.length, 0, 'standalone must not contact a public origin');
    assert.equal(updateChecks.length, 0, 'standalone uses the main computer for updates');
    assert.deepEqual(JSON.parse(await fsp.readFile(path.join(profile,'license/local-auth.json'))),legacy);
    assert.equal(errors.length, 0, 'renderer must not report runtime errors');
    await fsp.writeFile(path.join(root,'result.json'),JSON.stringify({ok:true,packaged:app.isPackaged,version:app.getVersion(),features,isolatedBackend:true,menus:menus.length,savedMenuPreserved:true,blockedPublicOrigins:blocked,rendererErrors:errors,screenshots,screenScreenshots},null,2));
    console.log(`Standalone Electron migration, ${menus.length} menus and AI settings verified`); clearTimeout(timer); app.quit();
  } catch (error) { if(window&&!window.isDestroyed()) { await fsp.writeFile(path.join(root,'failure.png'),(await window.webContents.capturePage()).toPNG()); await fsp.writeFile(path.join(root,'failure-text.txt'),await window.webContents.executeJavaScript('document.body.innerText')); } await fsp.writeFile(path.join(root,'result.json'),JSON.stringify({ok:false,error:error.stack,blocked,errors},null,2)); console.error(error); clearTimeout(timer); app.quit(); process.exitCode=1; }
});
