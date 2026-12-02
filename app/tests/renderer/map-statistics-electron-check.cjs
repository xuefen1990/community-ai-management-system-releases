'use strict';
// Disposable synthetic-data Electron renderer test, never the installed application.
const {app,BrowserWindow,ipcMain,dialog}=require('electron');const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {JsonDatabaseStore}=require('../../src/main/database-store'),{registerCompatibilityHandlers}=require('../../src/main/ipc-handlers'),{MapService}=require('../../src/main/map-service');
const root=process.env.FOUNDATION_ELECTRON_TEST_DIR;if(!root||!path.resolve(root).includes('/community-foundation-electron-'))throw Error('Disposable test directory required');app.setPath('userData',path.join(root,'isolated-user-data'));const timer=setTimeout(()=>app.exit(2),95000);
app.whenReady().then(async()=>{let win;try{const store=new JsonDatabaseStore({userDataPath:app.getPath('userData')}),boundary='[[34.1,118.1],[34.2,118.1],[34.1,118.2]]';
 const statsOnly=process.env.STATISTICS_NAV_ONLY==='1';
 const people=Array.from({length:statsOnly?6902:25},(_,i)=>({id:`test-p${i}`,name:`合成居民${i}`,birthDate:'1990-01-01',gender:i%2?'女':'男',household_id:`H${Math.floor(i/2)}`,relation_to_head:i%2?'配偶':'户主',village_group:statsOnly?`测试${Math.floor(i/2)%21+1}组`:'测试组',registryStatus:'正常',tags:[]}));
 await store.write({settings:{villageName:'地图统计测试社区'},personnel:people,foundationSettings:{map_center_coordinates:'[34.1,118.1]',map_zoom_level:'14',map_boundary_coords:boundary},finances:[{id:'income1',type:'income',date:'2026-01-02',amount:123.45,category:'经营收入',summary:'测试收入'},{id:'expense1',type:'expense',date:'2026-02-02',amount:23.45,category:'办公支出'}],landParcel:[{id:'land1',name:'测试地块',area:2.5,contractEnd:'2027-12-31'}]});
 const today=new Date().toLocaleDateString('sv-SE');const seeded=await store.read();seeded.personnel[0].tags=['低保户'];seeded.personnel[1].tags=['退役军人'];seeded.dutyCadres=[{id:'synthetic-duty',name:'合成值班员',phone:'10000000001',position:'综合服务岗',duties:'综合服务'}];seeded.dutyRecords=[{id:'synthetic-plan',title:'合成当日值班',days:[{dutyDate:today,assignments:[{personId:'synthetic-duty',nameSnapshot:'合成值班员',shiftName:'全天'}]}]}];seeded.visitRecords=[{id:'synthetic-log',type:'干部工作',date:today,category:'合成工作走访',content:'用于隔离大屏验收的合成内容',responsiblePerson:'合成值班员',status:'已办结'}];await store.write(seeded);
 const snapshot=JSON.stringify((await store.read()).personnel);let member=false;app.setLoginItemSettings=()=>{};
 const authService={session:{user:{id:'test-admin'}},request:async()=>({}),getStatus:async()=>({authenticated:true,entitlement:{type:'licensed'},account:member?{id:'test-member',mainAccountId:'test-admin',role:'member',permissions:{personnel:['view'],workspace:['view']}}:{id:'test-admin',mainAccountId:'test-admin',role:'unit_admin',phone:'10000000000',name:'测试账号'}}),getServerConfig:async()=>({mode:'standalone',baseUrl:'http://127.0.0.1:1'}),getLoginPrefill:async()=>({phone:'',password:''})};
 let tileRequests=0;
 const mapService=new MapService({userDataPath:app.getPath('userData'),safeStorage:{isEncryptionAvailable:()=>false},fetchImpl:async url=>{const parsed=new URL(url);if(!['https://t0.tianditu.gov.cn','https://server.arcgisonline.com'].includes(parsed.origin))throw Error('Fixture blocks all unmocked HTTP requests');tileRequests++;await new Promise(resolve=>setTimeout(resolve,200));return{ok:true,arrayBuffer:async()=>Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')).buffer};}});
 registerCompatibilityHandlers({app,ipcMain,dialog,databaseStore:store,authService,mapService,shell:{openPath:async()=>''}});
 const businessChannel=require('../../src/shared/ipc-contract').FOUNDATION_CHANNELS.businessRequest;
 const handleBusiness=ipcMain._invokeHandlers.get(businessChannel),businessReads=[];
 ipcMain.removeHandler(businessChannel);
 ipcMain.handle(businessChannel,(event,value)=>{businessReads.push(value.path);return handleBusiness(event,value);});
 ipcMain.handle('check-for-app-update',async()=>({ok:true,disabled:true}));for(const[channel,value]of Object.entries({'get-ai-assistant-conversation':{messages:[]},'list-ai-assistant-files':[],'list-ai-assistant-operations':[],'get-ai-settings':{mode:'online',online:{hasApiKey:false}},'get-update-diagnostics':{}}))if(!ipcMain._invokeHandlers.has(channel))ipcMain.handle(channel,async()=>value);
 win=new BrowserWindow({show:false,width:1600,height:900,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:false,nodeIntegration:false,webSecurity:true,preload:path.resolve(__dirname,'../../src/preload/index.js')}});
 const errors=[];await fs.writeFile(path.join(root,'progress.log'),'window-created\n');win.webContents.on('console-message',(_event,level,message)=>{if(message.startsWith('[wheelcheck]'))void fs.appendFile(path.join(root,'progress.log'),message+'\n');if(level>=3)errors.push(message);});await win.loadFile(path.resolve(__dirname,'../../src/renderer/foundation/index.html'));
 const readStatistics=opts=>win.webContents.executeJavaScript(`(async()=>{const {loadStatistics}=await import(new URL('./map-statistics-api.mjs',location.href).href);const data=await loadStatistics(${JSON.stringify(opts)});return data.balance;})()`);
 assert.equal(await readStatistics({}),100);
 businessReads.length=0;
 assert.equal(await readStatistics({}),100);
 assert.deepEqual(businessReads,['/api/v3/statistics/revision'],'Returning statistics should only check its revision');
 await store.update(db=>{db.finances[0].amount=124.45;});
 businessReads.length=0;
 assert.equal(await readStatistics({}),101);
 assert.ok(businessReads.some(path=>path.startsWith('/api/v3/people?')));
 await store.update(db=>{db.finances[0].amount=123.45;});
 assert.equal(await readStatistics({}),100);
 businessReads.length=0;
 assert.equal(await readStatistics({force:true}),100);
 assert.ok(businessReads.some(path=>path.startsWith('/api/v3/people?')),'Manual refresh should reread the business data');
 if(statsOnly){
  const openStatistics=()=>win.webContents.executeJavaScript(`(async()=>{
   const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);
   const start=performance.now();
   await foundation.router.push('/statistics');
   for(let i=0;i<200;i++){
    if(document.querySelector('[data-testid="stat-tab-demographics"]')&&document.querySelector('.canvas-wrapper canvas'))return Math.round(performance.now()-start);
    await new Promise(resolve=>setTimeout(resolve,25));
   }
   throw Error('切换后统计图表未出现');
  })()`);
  await win.webContents.executeJavaScript(`(async()=>{const api=await import(new URL('./map-statistics-api.mjs',location.href).href);api.clearStatisticsSession({discard:true});})()`);
  const firstOpenMs=await openStatistics();
  await win.webContents.executeJavaScript(`(async()=>{const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);await foundation.router.push('/assistant-records');})()`);
  businessReads.length=0;
  const reopenMs=await openStatistics();
  assert.equal(businessReads.filter(path=>path.startsWith('/api/v3/people?')).length,0);
  assert.equal(businessReads.filter(path=>path==='/api/v3/statistics/revision').length,1);
  const graph=await win.webContents.executeJavaScript(`(async()=>{
   const graph=document.querySelector('.canvas-wrapper').parentElement;
   const readSearch=()=>!!graph.querySelector('[data-testid="statistics-household-search"]');
   const overviewSearchHidden=!readSearch();
   const flows=[...graph.querySelectorAll('.segmented-btn')];
   flows.find(button=>button.textContent==='单户深度穿透').click();
   await new Promise(resolve=>requestAnimationFrame(resolve));
   const householdSearchAvailable=readSearch();
   flows.find(button=>button.textContent==='全域户群图谱').click();
   await new Promise(resolve=>requestAnimationFrame(resolve));
   return {overviewSearchHidden,householdSearchAvailable,returnedToGroups:!readSearch()};
  })()`);
  assert.deepEqual(graph,{overviewSearchHidden:true,householdSearchAvailable:true,returnedToGroups:true});
  const drilldown=await win.webContents.executeJavaScript(`(async()=>{
   const {loadStatistics,statisticsGraphGroups}=await import(new URL('./map-statistics-api.mjs',location.href).href);
   const {statisticsGroupGraph}=await import(new URL('./map-statistics-model.mjs',location.href).href);
   const profile=await loadStatistics();
   const overview=statisticsGroupGraph(profile,statisticsGraphGroups(profile,profile.people),[]);
   const target=overview.nodes.find(node=>node.type==='group'&&node.groupName==='测试1组');
   const group=profile.groupList.find(group=>group.name===target.groupName);
   const canvas=document.querySelector('.canvas-wrapper canvas');
   const openGroup=()=>{
    const bounds=canvas.getBoundingClientRect();
    const coordinate={bubbles:true,clientX:bounds.left+bounds.width/2+target.x,clientY:bounds.top+bounds.height/2+target.y};
    canvas.dispatchEvent(new MouseEvent('mousemove',coordinate));
    canvas.dispatchEvent(new MouseEvent('click',coordinate));
   };
   openGroup();
   const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const wait=async(check,label)=>{for(let i=0;i<30;i++){await frame();if(check())return;}throw Error('Graph did not finish rendering: '+label);};
   await wait(()=>document.querySelector('[data-testid="statistics-group-household"]'),'initial group');
   const panel=document.querySelector('[data-testid="statistics-group-households"]');
   if(!panel)throw Error('Clicking a group did not open its households');
   const houses=()=>[...panel.querySelectorAll('[data-testid="statistics-group-household"]')];
   const checkLayout=panel=>{
    const stage=panel.querySelector('.statistics-drilldown-stage');
    const bounds=stage.getBoundingClientRect();
    const circles=[...stage.querySelectorAll('.statistics-drilldown-node')];
    if(circles.length!==stage.querySelectorAll('svg line').length+1)throw Error('Each connection must end at a circle');
    for(const node of circles){
     const css=getComputedStyle(node),rect=node.getBoundingClientRect();
     if(css.position!=='absolute'||css.borderRadius!=='50%'||Math.abs(rect.width-rect.height)>1||rect.left<bounds.left||rect.right>bounds.right||rect.top<bounds.top||rect.bottom>bounds.bottom)throw Error('Graph node is not circular or is outside the graph');
    }
   };
   const correctCount=panel.querySelector('.statistics-drilldown-total').textContent===('共 '+group.households+' 户');
   const householdCount=houses().length,groupLinks=panel.querySelectorAll('svg line').length;
   if(householdCount!==group.households||groupLinks!==householdCount||panel.querySelector('footer'))throw Error('The graph must show and connect every household on one page');
   checkLayout(panel);
   const last=houses().at(-1),scroller=panel.querySelector('.statistics-drilldown-area');
   scroller.scrollIntoView({block:'center',behavior:'instant'});
   const flow=panel.querySelector('.statistics-drilldown-flow');
   await wait(()=>flow&&getComputedStyle(flow).animationPlayState==='running','flow visible');
   const initialMotion=getComputedStyle(flow).transform;
   await wait(()=>getComputedStyle(flow).transform!==initialMotion,'flow movement');
   [...panel.querySelectorAll('header button')].find(button=>button.textContent==='适应').click();
   await wait(()=>scroller.scrollWidth<=scroller.clientWidth+1&&scroller.scrollHeight<=scroller.clientHeight+1,'fit all households');
   const stage=panel.querySelector('.statistics-drilldown-stage');
   const fitWidth=stage.getBoundingClientRect().width;
   scroller.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true,clientX:scroller.getBoundingClientRect().x+50,clientY:scroller.getBoundingClientRect().y+50}));
   await wait(()=>stage.getBoundingClientRect().width>fitWidth,'wheel zoom');
   const viewBounds=scroller.getBoundingClientRect(),end=last.getBoundingClientRect();
   scroller.scrollTo({top:scroller.scrollTop+end.y+end.height/2-viewBounds.y-scroller.clientHeight/2,
    left:scroller.scrollLeft+end.x+end.width/2-viewBounds.x-scroller.clientWidth/2,behavior:'instant'});
   await frame();
   const previousScroll={left:scroller.scrollLeft,top:scroller.scrollTop};
   const lastBounds=last.getBoundingClientRect(),scrollBounds=scroller.getBoundingClientRect();
   if(lastBounds.left<scrollBounds.left-1||lastBounds.right>scrollBounds.right+1||lastBounds.top<scrollBounds.top-1||lastBounds.bottom>scrollBounds.bottom+1)throw Error('Cannot scroll to the last household');
   last.click();
   await wait(()=>document.querySelector('.household-360-dialog .member-mini-card'),'direct one-household ledger');
   const detail=document.querySelector('.household-360-dialog');
   const householdOpened=detail.textContent.includes(last.title.split(' · ')[1].split('，')[0]);
   const memberRelationships=[...detail.querySelectorAll('.member-mini-card .member-role-tag')].map(node=>node.textContent.trim());
   if(memberRelationships.join(',')!=='户主,配偶')throw Error('The ledger did not open on the selected household');
   if(!['家庭成员档案','户名下地块','电子档案柜','民情来访台账'].every(label=>detail.textContent.includes(label)))throw Error('Standard ledger tabs are missing');
   if(detail.querySelector('[data-testid="add-household-member"], [data-testid="edit-household-member"]')||document.querySelector('[aria-label="家庭档案"]'))throw Error('Statistics must only show the standard read-only ledger');
   detail.querySelector('.el-dialog__headerbtn').click();
   await wait(()=>!document.querySelector('.household-360-dialog')&&houses().at(-1)===last&&scroller.scrollLeft===previousScroll.left&&scroller.scrollTop===previousScroll.top,'restore group view');
   [...panel.querySelectorAll('button')].find(button=>button.textContent.includes('返回总览')).click();
   await frame();
   const overviewRestored=!document.querySelector('[data-testid="statistics-group-households"]')&&getComputedStyle(canvas).visibility==='visible';
   openGroup();
   await wait(()=>document.querySelector('[data-testid="statistics-group-household"]'),'reopen group');
   return {correctCount,householdOpened,overviewRestored,allHouseholdsTogether:true,readOnlyLedger:true,groupScrollRestored:true,animatedLinks:true,fitAndWheelZoom:true};
  })()`);
  assert.deepEqual(drilldown,{correctCount:true,householdOpened:true,overviewRestored:true,allHouseholdsTogether:true,readOnlyLedger:true,groupScrollRestored:true,animatedLinks:true,fitAndWheelZoom:true});
  await fs.writeFile(path.join(root,'group-households.png'),(await win.webContents.capturePage()).toPNG());
  const dragPoint=await win.webContents.executeJavaScript(`(async()=>{
   const area=document.querySelector('.statistics-drilldown-area');
   area.scrollIntoView({block:'center',behavior:'instant'});
   await new Promise(resolve=>requestAnimationFrame(resolve));
   const box=area.getBoundingClientRect();
   const y=Math.round(box.y+box.height/2);
   for(let x=Math.round(box.left)+10;x<box.right-10;x+=13){
    const hit=document.elementFromPoint(x,y);
    if(hit?.closest('.statistics-drilldown-area')===area&&!hit.closest('button'))return {x,y,top:area.scrollTop};
   }
   throw Error('No drag surface in the graph');
  })()`);
  win.webContents.sendInputEvent({type:'mouseDown',x:dragPoint.x,y:dragPoint.y,button:'left',clickCount:1});
  win.webContents.sendInputEvent({type:'mouseMove',x:dragPoint.x,y:dragPoint.y-60,movementY:-60,modifiers:['leftButtonDown']});
  win.webContents.sendInputEvent({type:'mouseUp',x:dragPoint.x,y:dragPoint.y-60,button:'left',clickCount:1});
  const draggedTop=await win.webContents.executeJavaScript(`(async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return document.querySelector('.statistics-drilldown-area').scrollTop;})()`);
  assert.ok(draggedTop>dragPoint.top+20,'Dragging should move the graph');
  drilldown.dragPansGraph=true;
  await win.webContents.executeJavaScript(`(async()=>{document.querySelector('[data-testid="statistics-group-household"]').click();await new Promise(resolve=>setTimeout(resolve,350));})()`);
  await fs.writeFile(path.join(root,'household-ledger.png'),(await win.webContents.capturePage()).toPNG());
  win.setSize(1080,760);
  await win.webContents.executeJavaScript(`(async()=>{
   document.querySelector('.household-360-dialog .el-dialog__headerbtn').click();
   await new Promise(resolve=>requestAnimationFrame(resolve));
   const group=document.querySelector('[data-testid="statistics-group-households"]');
   group.scrollIntoView({block:'center'});
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const area=group.querySelector('.statistics-drilldown-stage').getBoundingClientRect();
   const nodes=[...group.querySelectorAll('[data-testid="statistics-group-household"]')];
   if(!nodes.length||!nodes.every(node=>{const b=node.getBoundingClientRect();return b.left>=area.left&&b.right<=area.right&&b.top>=area.top&&b.bottom<=area.bottom;}))throw Error('Narrow window clips household circles');
   const header=group.querySelector('header'),bounds=header.getBoundingClientRect();
   if(![...header.querySelectorAll('button')].every(button=>{
    const b=button.getBoundingClientRect();return b.left>=bounds.left&&b.right<=bounds.right&&b.top>=bounds.top&&b.bottom<=bounds.bottom;
   }))throw Error('Narrow window clips the controls');
  })()`);
  await fs.writeFile(path.join(root,'group-households-narrow.png'),(await win.webContents.capturePage()).toPNG());
  member=true;
  const denied=await win.webContents.executeJavaScript(`(async()=>{const {loadStatistics}=await import(new URL('./map-statistics-api.mjs',location.href).href);const profile=await loadStatistics();return {status:profile._domainStatus.finance,rows:profile.financeRecords.length};})()`);
  assert.deepEqual(denied,{status:'forbidden',rows:0});
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'result.json'),JSON.stringify({residents:people.length,firstOpenMs,reopenMs,reusedCollectionDownloads:true,dataChange:true,manualRefresh:true,memberPermission:true,graph,drilldown,errors},null,2));
  clearTimeout(timer);win.destroy();app.exit(0);return;
 }
 const result=await win.webContents.executeJavaScript(`(${async function(){const pause=ms=>new Promise(r=>setTimeout(r,ms));const wait=async(fn,label)=>{for(let i=0;i<180;i++){if(fn())return;await pause(50);}throw Error('等待超时：'+label);};window.__screenOpenedWindows=0;window.open=()=>{window.__screenOpenedWindows++;throw Error('大屏不得打开外部窗口');};console.log('[wheelcheck] bootstrap');const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);
 const {loadMapLibrary}=await import(new URL('./map-settings-panel.mjs',location.href).href),L=await loadMapLibrary(),maps=[];const makeMap=L.map;L.map=(...args)=>{const map=makeMap(...args);maps.push(map);return map;};
 const scroll=async(map,deltaY,count=1)=>{const node=map.getContainer(),rect=node.getBoundingClientRect();for(let i=0;i<count;i++)node.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaMode:0,deltaY,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2}));await pause(map.options.wheelDebounceTime+60);await wait(()=>!map._animatingZoom,'滚轮缩放结束');};
 window.__fixtureMaps=maps;
 const settleZoom=async map=>{await pause(60);await wait(()=>!map._animatingZoom,'按钮缩放结束');};
 window.__checkMapWheel=async(map)=>{
  const start=map.getZoom();await scroll(map,-20);const small=map.getZoom()-start;if(!(small>0&&small<=.5))throw Error('轻滚缩放过快：'+small);
  await scroll(map,20);if(map.getZoom()!==start)throw Error('反向轻滚未回到原比例尺');
  await scroll(map,-120);const normal=map.getZoom()-start;if(!(normal>0&&normal<=.5))throw Error('单次滚轮缩放过快：'+normal);
  map.setZoom(start,{animate:false});await scroll(map,-5,8);const burst=map.getZoom()-start;if(!(burst>0&&burst<=.5))throw Error('触控板小幅连续滚动缩放过快：'+burst);
  map.setZoom(start,{animate:false});map.getContainer().querySelector('.leaflet-control-zoom-in').click();await settleZoom(map);if(map.getZoom()!==start+1)throw Error('加号按钮未保持整级缩放');
  map.getContainer().querySelector('.leaflet-control-zoom-out').click();await settleZoom(map);if(map.getZoom()!==start)throw Error('减号按钮未保持整级缩放');
  map.setZoom(23,{animate:false});await scroll(map,-120);if(map.getZoom()!==23)throw Error('超过地图最高级别');
  map.setZoom(3,{animate:false});await scroll(map,120);if(map.getZoom()!==3)throw Error('低于地图最小级别');
  map.setZoom(start,{animate:false});await scroll(map,-20);return{small,normal,burst,finalZoom:map.getZoom(),buttonsOneLevel:true,limitsPreserved:true,animated:map._zoomAnimated};
 };
 window.__checkMapContinuity=async map=>{
  const base=map.getContainer().querySelector('.leaflet-tile-pane .leaflet-layer');if(!base)throw Error('缺少地图底图');
  const hasImage=()=>{const r=map.getContainer().getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;return [...base.querySelectorAll('img.leaflet-tile-loaded')].some(tile=>{const b=tile.getBoundingClientRect();return tile.complete&&tile.naturalWidth>0&&b.left<=x&&b.right>=x&&b.top<=y&&b.bottom>=y&&getComputedStyle(tile).visibility!=='hidden'&&Number(getComputedStyle(tile).opacity)>.05;});};
  await wait(hasImage,'缩放前地图影像');const start=map.getZoom();const samples=[];
  for(const zoom of [start+1,start]){const old=[...base.querySelectorAll('img.leaflet-tile-loaded')];map.setZoom(zoom);const retainedAtStart=old.some(tile=>tile.isConnected);let frames=0,blankCenterFrames=0,animatedFrames=0;const until=performance.now()+700;do{frames++;if(!hasImage())blankCenterFrames++;if(map._animatingZoom)animatedFrames++;await new Promise(resolve=>requestAnimationFrame(resolve));}while(performance.now()<until);samples.push({zoom,frames,blankCenterFrames,animatedFrames,retainedAtStart});}
  if(samples.some(s=>s.blankCenterFrames||!s.retainedAtStart||!s.animatedFrames))throw Error('地图缩放闪白：'+JSON.stringify(samples));return samples;
 };

 console.log('[wheelcheck] baseline');const baselineNode=document.createElement('div');baselineNode.style.cssText='position:fixed;left:-10000px;top:0;width:300px;height:200px';document.body.appendChild(baselineNode);const baseline=L.map(baselineNode,{center:[34.1,118.1],zoom:14,zoomAnimation:false});await scroll(baseline,-20);window.__defaultWheelDelta=baseline.getZoom()-14;baseline.remove();baselineNode.remove();
 await foundation.router.push('/statistics');await wait(()=>document.querySelector('[data-testid="stat-tab-land-brain"]'),'统计分区');const {loadStatistics}=await import(new URL('./map-statistics-api.mjs',location.href).href);const profile=await loadStatistics();if(profile.total!==25||profile.incomeTotal!==123.45||profile.balance!==100||profile.landCount!==1)throw Error('统计结果与真实台账不符：'+JSON.stringify([profile.total,profile.incomeTotal,profile.balance,profile.landCount]));
 const tabs=['demographics','housing-brain','party-duty','visits-brain','duty-brain','finance-brain','land-brain'];for(const tab of tabs){document.querySelector('[data-testid="stat-tab-'+tab+'"]').click();await pause(180);if(!document.querySelector('[data-testid="stat-tab-'+tab+'"].active'))throw Error('分区切换失败：'+tab);}await foundation.router.push('/settings?tab=map');await wait(()=>{const b=[...document.querySelectorAll('[data-testid="map-settings-panel"] button')].find(b=>b.textContent==='重标村委会');return document.querySelector('[data-testid="settings-map-canvas"] .leaflet-map-pane')&&b&&!b.disabled;},'本地地图');const panel=document.querySelector('[data-testid="map-settings-panel"]');if(panel.querySelector('[data-testid="aerial-imagery-panel"]')||window.api.importAerialImagery||window.api.getAerialImagery)throw Error('图片底图功能仍可访问');const settingsMap=maps.find(m=>m.getContainer()===panel.querySelector('[data-testid="settings-map-canvas"]'));console.log('[wheelcheck] settings-wheel');const settingsWheel=await window.__checkMapWheel(settingsMap);console.log('[wheelcheck] settings-done');if(window.__defaultWheelDelta<=settingsWheel.small)throw Error('滚轮没有比默认行为变慢');const buttons=[...panel.querySelectorAll('button')];if(!buttons.find(b=>b.textContent==='智能寻村定位').disabled)throw Error('无密钥时搜索应停用');buttons.find(b=>b.textContent==='重标村委会').click();const canvas=panel.querySelector('[data-testid="settings-map-canvas"]'),rect=canvas.getBoundingClientRect();canvas.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:rect.left+rect.width*.6,clientY:rect.top+rect.height*.6}));await pause(80);buttons.find(b=>b.textContent==='保存并同步大屏').click();await wait(()=>document.querySelector('[data-testid="map-save-status"]').textContent==='已保存','地图保存');
 const settings=await window.api.businessRequest({path:'/api/v3/system-settings'}),values=Object.fromEntries(settings.data.items.map(r=>[r.key,r.value]));if(values.map_boundary_coords!=='[[34.1,118.1],[34.2,118.1],[34.1,118.2]]')throw Error('已有村界被覆盖');if(values.village_name!=='地图统计测试社区')throw Error('村名被改写');if(Number(values.map_zoom_level)!==settingsWheel.finalZoom)throw Error('小步缩放保存后精度丢失');panel.querySelectorAll('button').forEach(b=>{if(b.textContent==='查看数据大屏')b.click();});await wait(()=>document.querySelector('[data-testid="statistics-big-screen"] .leaflet-map-pane'),'同步数据大屏');const screenRoot=document.querySelector('[data-testid="statistics-big-screen"]');if(!screenRoot.textContent.includes('合成值班员')||!screenRoot.textContent.includes('合成工作走访')||!screenRoot.textContent.includes('低保户'))throw Error('大屏未展示本机合成值班、工作记录或专项标签');const screenCanvas=document.querySelector('[data-testid="statistics-big-screen"] .community-screen-map-canvas'),screenMap=maps.find(m=>m.getContainer()===screenCanvas);if(screenMap.getZoom()!==settingsWheel.finalZoom)throw Error('大屏未同步小步缩放比例尺');console.log('[wheelcheck] screen-wheel');const screenWheel=await window.__checkMapWheel(screenMap);const screenContinuity=await window.__checkMapContinuity(window.__fixtureMaps.find(m=>m.getContainer().classList.contains('community-screen-map'))||window.__fixtureMaps.at(-1));window.__screenContinuity=screenContinuity;console.log('[wheelcheck] screen-done');const afterScreen=await window.api.businessRequest({path:'/api/v3/system-settings'});if(Number(afterScreen.data.items.find(r=>r.key==='map_zoom_level').value)!==settingsWheel.finalZoom)throw Error('只读大屏意外改写地图配置');const title=document.querySelector('[data-testid="statistics-big-screen"] h1').textContent;if(!title.includes('地图统计测试社区'))throw Error('大屏村名不一致');const screenText=document.querySelector('[data-testid="statistics-big-screen"]').textContent;return {wheel:{defaultSmall:window.__defaultWheelDelta,settings:settingsWheel,screen:screenWheel,fractionalZoomSynced:true,imageImportRemoved:true,screenContinuity:window.__screenContinuity},tabs,profile:{population:profile.total,income:profile.incomeTotal,expense:profile.expenseTotal,balance:profile.balance,land:profile.landCount},center:values.map_center_coordinates,boundaryPreserved:true,screenTitle:title,screenHasPopulation:screenText.includes('25')};}})()`,true);
 if(process.env.MAP_ZOOM_ONLY==='1'){
  await mapService.save({apiKey:'unitTestMapOnlyMock0123456789012345'});
  const settings=await win.webContents.executeJavaScript(`(async()=>{const {createVillageMap}=await import(new URL('./map-settings-panel.mjs',location.href).href);const host=document.createElement('div');host.style.cssText='position:fixed;left:0;top:0;width:500px;height:350px;z-index:99999';document.body.appendChild(host);const handle=await createVillageMap(host,{map_center_coordinates:'[34.1,118.1]',map_zoom_level:'14'});try{return{wheel:await window.__checkMapWheel(handle.map),continuity:await window.__checkMapContinuity(handle.map)};}finally{handle.destroy();host.remove();}})()`);
  assert.equal(errors.length,0,errors.join('\n'));await fs.writeFile(path.join(root,'result.json'),JSON.stringify({scope:'map zoom only',...result,settings,rendererErrors:errors,tileRequests,network:'all tile requests mocked; no live provider requests'},null,2));console.log(root);clearTimeout(timer);win.destroy();app.exit(0);return;
 }
 await win.webContents.executeJavaScript(`window.__checkScreenLayout=async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const root=document.querySelector('[data-testid="statistics-big-screen"]'),frame=root.querySelector('.community-screen-scale'),map=root.querySelector('.community-screen-map'),r=root.getBoundingClientRect(),f=frame.getBoundingClientRect(),m=map.getBoundingClientRect();const ratio=m.width/m.height;if(ratio<1.64||ratio>1.68)throw Error('地图不是横向参考比例：'+ratio);if(f.left<r.left-2||f.top<r.top-2||f.right>r.right+2||f.bottom>r.bottom+2)throw Error('大屏整体溢出应用窗口');const columns=root.querySelectorAll('.community-screen-dashboard>aside,.community-screen-dashboard>main');if(columns.length!==3)throw Error('三栏结构不完整');for(const e of root.querySelectorAll('.community-screen-panel,.community-screen-kpis')){const b=e.getBoundingClientRect();if(b.left<f.left-2||b.right>f.right+2||b.bottom>f.bottom+2)throw Error('模块超出画布');}if(window.__screenOpenedWindows!==0)throw Error('大屏打开了浏览器窗口');return{width:innerWidth,height:innerHeight,ratio:Number(ratio.toFixed(4)),columns:columns.length,frame:{width:f.width,height:f.height},inApp:true};};void 0;`);
 const layouts=[await win.webContents.executeJavaScript('window.__checkScreenLayout()')];
 await fs.writeFile(path.join(root,'screen-1600.png'),(await win.webContents.capturePage()).toPNG());
 for(const size of [[1080,680],[1600,900]]){win.setSize(...size);await new Promise(r=>setTimeout(r,250));layouts.push(await win.webContents.executeJavaScript('window.__checkScreenLayout()'));const check=await win.webContents.executeJavaScript('({width:innerWidth,scroll:document.querySelector(".community-data-screen").scrollWidth,viewport:document.querySelector(".community-data-screen").clientWidth})');assert.ok(check.scroll<=check.viewport+2,JSON.stringify(check));await fs.writeFile(path.join(root,`screen-${size[0]}x${size[1]}.png`),(await win.webContents.capturePage()).toPNG());}
 for(const zoom of [1.15,.9]){win.webContents.setZoomFactor(zoom);await new Promise(r=>setTimeout(r,250));layouts.push({...await win.webContents.executeJavaScript('window.__checkScreenLayout()'),zoom});}win.webContents.setZoomFactor(1);await new Promise(r=>setTimeout(r,150));
 await win.webContents.executeJavaScript(`(async()=>{const root=document.querySelector('[data-testid="statistics-big-screen"]');const button=[...root.querySelectorAll('button')].find(b=>b.textContent==='全屏展示');if(!button)throw Error('全屏按钮缺失');button.click();await new Promise(r=>setTimeout(r,300));window.__screenFullscreen=!!document.fullscreenElement;if(document.fullscreenElement)await document.exitFullscreen();const back=[...document.querySelectorAll('[data-testid="statistics-big-screen"] button')].find(b=>b.textContent==='返回');back.click();for(let i=0;i<100&&document.querySelector('[data-testid="statistics-big-screen"]');i++)await new Promise(r=>setTimeout(r,20));if(document.querySelector('[data-testid="statistics-big-screen"]')||document.body.classList.contains('community-data-screen-active'))throw Error('返回后大屏或资源状态未清理');})()`,true);
 const fullscreen=await win.webContents.executeJavaScript('window.__screenFullscreen');
 for(const tab of ['demographics','housing-brain','party-duty','visits-brain','duty-brain','finance-brain','land-brain']){await win.webContents.executeJavaScript(`(async()=>{const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);await foundation.router.push('/statistics');for(let i=0;i<160&&!document.querySelector('[data-testid="stat-tab-${tab}"]');i++)await new Promise(r=>setTimeout(r,25));const target=document.querySelector('[data-testid="stat-tab-${tab}"]');target.click();await new Promise(r=>setTimeout(r,200));if(document.querySelector('[data-testid="statistics-big-screen"]'))throw Error('普通统计页应退出大屏');})()`);await fs.writeFile(path.join(root,`statistics-${tab}.png`),(await win.webContents.capturePage()).toPNG());}
 await mapService.save({apiKey:'unitTestMapOnlyMock0123456789012345'});
 await win.webContents.executeJavaScript(`(async()=>{const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);await foundation.router.push('/settings?tab=map');for(let i=0;i<160;i++){if([...document.querySelectorAll('.leaflet-tile')].some(t=>t.complete&&t.naturalWidth>0))break;await new Promise(r=>setTimeout(r,50));}const config=await window.api.getMapServiceConfig();if(Object.hasOwn(config,'apiKey'))throw Error('页面不应获得密钥');if(![...document.querySelectorAll('.leaflet-tile')].some(t=>t.complete&&t.naturalWidth>0))throw Error('模拟底图瓦片未能显示');window.__settingsContinuity=await window.__checkMapContinuity(window.__fixtureMaps.at(-1));})()`);result.wheel.settingsContinuity=await win.webContents.executeJavaScript('window.__settingsContinuity');assert.ok(tileRequests>0);await fs.writeFile(path.join(root,'map-editor.png'),(await win.webContents.capturePage()).toPNG());
 member=true;const permissions=await win.webContents.executeJavaScript(`(async()=>{const {loadStatistics}=await import(new URL('./map-statistics-api.mjs',location.href).href);const data=await loadStatistics();return {status:data._domainStatus,financeRecords:data.financeRecords.length,errors:data.loadErrors};})()`);assert.equal(permissions.status.finance,'forbidden');assert.equal(permissions.financeRecords,0);assert.equal(JSON.stringify((await store.read()).personnel),snapshot);assert.equal(errors.length,0,errors.join('\n'));await fs.writeFile(path.join(root,'result.json'),JSON.stringify({...result,layouts,fullscreen,permissions,screenshots:['screen-1600.png','screen-1080x680.png'],rendererErrors:errors,tileRequests,network:'all tile requests mocked; no live provider requests'},null,2));console.log(root);clearTimeout(timer);win.destroy();app.exit(0);
 }catch(error){console.error(error.stack);await fs.writeFile(path.join(root,'failure.txt'),String(error.stack));if(win&&!win.isDestroyed())await fs.writeFile(path.join(root,'failure.png'),(await win.webContents.capturePage()).toPNG()).catch(()=>{});clearTimeout(timer);app.exit(1);}});
