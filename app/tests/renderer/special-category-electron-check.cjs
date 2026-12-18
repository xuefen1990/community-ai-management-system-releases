'use strict';
const {app,BrowserWindow,ipcMain,dialog}=require('electron');
const fs=require('node:fs/promises');const path=require('node:path');const {once}=require('node:events');const assert=require('node:assert/strict');
const {JsonDatabaseStore}=require('../../src/main/database-store');
const {registerCompatibilityHandlers}=require('../../src/main/ipc-handlers');
const root=process.env.FOUNDATION_ELECTRON_TEST_DIR;
if(!root || !path.resolve(root).includes('/community-foundation-electron-'))throw Error('Disposable test directory required');
app.setPath('userData',path.join(root,'isolated-user-data'));const timer=setTimeout(()=>app.exit(2),110000);
app.whenReady().then(async()=>{let window;try{
 const store=new JsonDatabaseStore({userDataPath:app.getPath('userData')});
 const cardFor=i=>{const prefix=`11010520000101${String(i+1).padStart(3,'0')}`;const weights=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2];return prefix+'10X98765432'[[...prefix].reduce((sum,n,j)=>sum+Number(n)*weights[j],0)%11];};
 // Distinct timestamps keep the edited fixture on the first page when sorting by recency.
 const residents=Array.from({length:40},(_,i)=>({id:`synthetic-${i}`,created_at:new Date(Date.UTC(2026,0,1,0,1,0)-i*1000).toISOString(),name:`合成居民${i}`,id_card:cardFor(i),household_id:`H${i}`,village_group:'合成组',relation_to_head:'户主',gender:'男',birth_date:'2000-01-01',tags:i<2?['雨露计划','脱贫户','特色台账']:[],yulu_info:{school:'合成学校'},poverty_info:{year:'2020',is_monitor:'是'},special_custom_info:{standard_yulu:{name:'雨露计划',fields:[{key:'f_existing',label:'历史说明',type:'text',value:'历史值'}]},synthetic_custom:{name:'特色台账',fields:[{key:'f_custom',label:'台账说明',type:'text',value:'历史台账'}]}}}));
 await store.write({settings:{villageName:'标签隔离测试社区'},personnel:residents,specialCategories:[{id:'sc_standard_yulu',code:'standard_yulu',name:'雨露计划',isSystem:1,fieldSchema:[{key:'f_existing',label:'历史说明',type:'text'}]},{id:'synthetic_custom',code:'synthetic_custom',name:'特色台账',isSystem:0,fieldSchema:[{key:'f_custom',label:'台账说明',type:'text'}]}]});
 const before=JSON.stringify((await store.read()).personnel);app.setLoginItemSettings=()=>{};
 const authService={request:async()=>({}),getStatus:async()=>({authenticated:true,entitlement:{type:'licensed'},account:{role:'unit_admin',name:'测试账号',phone:'10000000000'}}),getServerConfig:async()=>({baseUrl:'http://127.0.0.1:1'}),getLoginPrefill:async()=>({phone:'',password:''})};
 registerCompatibilityHandlers({app,ipcMain,dialog,databaseStore:store,authService,shell:{openPath:async()=>''}});
 ipcMain.handle('get-ortho-tiles-config',async()=>({enabled:false}));
 ipcMain.handle('get-village-map-tile',async()=>Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));
 ipcMain.handle('search-village-map',async()=>[]);
 ipcMain.handle('get-map-service-config',async()=>({hasApiKey:false}));
 ipcMain.handle('check-for-app-update',async()=>({ok:true,disabled:true}));
 for(const [channel,response] of Object.entries({'get-ai-assistant-conversation':{messages:[]},'list-ai-assistant-files':[],'list-ai-assistant-operations':[],'get-ai-settings':{mode:'online',online:{enabled:false,providers:[]},local:{enabled:false}}}))ipcMain.handle(channel,async()=>response);
 window=new BrowserWindow({show:false,width:1600,height:900,titleBarStyle:'hiddenInset',webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:false,nodeIntegration:false,webSecurity:true,preload:path.resolve(__dirname,'../../src/preload/index.js')}});
 await window.loadFile(path.resolve(__dirname,'../../src/renderer/foundation/index.html'));
 const execute=name=>window.webContents.executeJavaScript(`import(new URL('../../../tests/renderer/special-category-scenarios.mjs',location.href).href).then(m=>m.${name}())`);
 const result=await execute('checkSpecialCategories');const edited=(await store.read()).personnel.find(p=>p.id==='synthetic-0');assert.equal(edited.phone,'13900000001');assert.deepEqual(edited.tags,residents[0].tags);assert.deepEqual(edited.yulu_info,residents[0].yulu_info);assert.deepEqual(edited.special_custom_info.standard_yulu,residents[0].special_custom_info.standard_yulu);const database=await store.read();await store.write({...database,personnel:residents});result.editAfterDeletePreservesHistory=true;assert.equal(JSON.stringify((await store.read()).personnel),before);
 const ready=once(window.webContents,'did-finish-load');window.webContents.reload();await ready;
 Object.assign(result,await execute('checkSpecialCategoryRestartAndRestore'));assert.equal(JSON.stringify((await store.read()).personnel),before);result.residentDataByteEquivalent=true;
 Object.assign(result,await execute('checkBasicFields'));
 const basicSaved=(await store.read()).personnel.find(p=>p.id==='synthetic-0');assert.equal(basicSaved.phone,'13900000002');assert.equal(basicSaved.yulu_info.school,'合成学校');assert.equal(basicSaved.poverty_info.is_monitor,'否');result.hiddenBasicValuePreserved=true;
 const basicReady=once(window.webContents,'did-finish-load');window.webContents.reload();await basicReady;
 Object.assign(result,await execute('checkBasicFieldsAfterReload'));const savedOption=(await store.read()).personnel.find(p=>p.id==='synthetic-0').poverty_info.is_monitor;assert.match(savedOption,/^custom_/);
 const screenshots=[];for(const [width,height]of [[1600,900],[1080,680]]){window.setContentSize(width,height);await new Promise(r=>setTimeout(r,200));
 const layout=await window.webContents.executeJavaScript(`({overflow:document.querySelector('.special-category-manager').scrollWidth>document.querySelector('.special-category-manager').clientWidth,cards:[...document.querySelectorAll('.special-category-card')].length})`);assert.equal(layout.overflow,false);assert.equal(layout.cards,11);
 const screenshot=path.join(root,`special-categories-${width}.png`);await fs.writeFile(screenshot,(await window.webContents.capturePage()).toPNG());screenshots.push(screenshot);}
 for(const [width,height] of [[1600,900],[1080,680]]){window.setContentSize(width,height);await window.webContents.executeJavaScript(`document.querySelector('[data-testid="special-edit-standard_poverty"]').click()`);await new Promise(r=>setTimeout(r,200));
 const editorLayout=await window.webContents.executeJavaScript(`(()=>{const e=document.querySelector('.special-category-editor'),r=e.getBoundingClientRect();return {overflow:e.scrollWidth>e.clientWidth,outside:r.left<0||r.right>innerWidth||r.top<0||r.bottom>innerHeight,types:[...e.querySelectorAll('.special-basic-type')].map(e=>e.textContent)};})()`);assert.equal(editorLayout.overflow,false);assert.equal(editorLayout.outside,false);assert.equal(editorLayout.types.length,4);
 const capture=path.join(root,`basic-field-editor-${width}.png`);await fs.writeFile(capture,(await window.webContents.capturePage()).toPNG());screenshots.push(capture);await window.webContents.executeJavaScript(`document.querySelector('[data-testid="special-cancel"]').click()`);}
 result.screenshots=screenshots;result.navigation=[];for(const [width,height,zoom] of [[1600,900,1],[1080,680,.9],[1600,900,1.15],[1080,680,1.15]]) {window.webContents.setZoomFactor(zoom);window.setContentSize(width,height);await new Promise(r=>setTimeout(r,150));const layout=await window.webContents.executeJavaScript(`import(new URL('../../../tests/renderer/green-skin-scenarios.mjs',location.href).href).then(m=>m.checkGreenSkinLayout(innerWidth,innerHeight))`);result.navigation.push({width,height,zoom,pages:layout.pages.length,reverseNavigation:layout.reverseNavigation,residentPagination:layout.residentPagination});}
 result.screenshots=screenshots;await fs.writeFile(path.join(root,'result.json'),JSON.stringify({ok:true,...result}));console.log(JSON.stringify(result));clearTimeout(timer);window.destroy();app.exit(0);
 }catch(error){if(window&&!window.isDestroyed()){await fs.writeFile(path.join(root,'failure.png'),(await window.webContents.capturePage()).toPNG());await fs.writeFile(path.join(root,'failure.html'),await window.webContents.executeJavaScript('document.documentElement.outerHTML'));}await fs.writeFile(path.join(root,'result.json'),JSON.stringify({ok:false,error:error.stack}));console.error(error);clearTimeout(timer);window?.destroy();app.exit(1);}
});
