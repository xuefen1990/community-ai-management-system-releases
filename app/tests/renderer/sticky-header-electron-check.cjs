'use strict';
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),XLSX=require('xlsx');
const {JsonDatabaseStore}=require('../../src/main/database-store');
const {registerCompatibilityHandlers}=require('../../src/main/ipc-handlers');
const {grid}=require('../helpers/bank-statement.cjs');
const root=process.env.FOUNDATION_ELECTRON_TEST_DIR;if(!root?.includes('/community-foundation-electron-'))throw Error('Disposable synthetic profile required');
app.setPath('userData',path.join(root,'bank-user-data'));
const timeout=setTimeout(()=>app.exit(2),210000);
app.whenReady().then(async()=>{let win;const errors=[];try{
 const store=new JsonDatabaseStore({userDataPath:app.getPath('userData')});
 const rows=Array.from({length:59},(_,i)=>({id:'bank-demo-'+i,recordDate:'2026-07-'+String(i%28+1).padStart(2,'0'),recordType:i%5?'expense':'income',summary:i%3?'合成银行流水'+i:'转帐支取',category:i%5?'其他支出':'其他收入',amountCents:103005+i,counterparty:'用于检查长户名显示的合成往来单位名称'+i,counterpartyAccount:'00001234567890123456789012',transactionTime:'16:18',transactionInfo:'合成附言：办公桌椅及设备费用，完整内容可在编辑页查看',bankTransactionNo:'000000ABC1234567890123456789',sourceBalanceCents:null,customHistory:{zero:0,flag:false}}));
 await store.write({personnel:Array.from({length:6000},(_,i)=>({id:'sticky-person-'+i,name:'合成居民'+i,gender:i%2?'女':'男',household_id:'H'+Math.floor(i/4),relation_to_head:i%4?'子':'户主',village_group:'合成一组'})),settings:{villageName:'合成银行预览社区'},finances:rows,financeRecords:structuredClone(rows),financeOpeningBalance:{startDate:'2026-01-01',amountCents:100000000}});
 const account={id:'bank-owner',mainAccountId:'bank-owner',role:'main_account',name:'合成主账号',phone:'10000000000'};
 await store.update(db=>{
  db.certificateAiDrafts=[{draftId:'overview-proof-check',title:'合成待办证明',content:'合成草稿正文',messages:[],subjects:{},updatedAt:'2026-11-01T07:00:00.000Z'}];
  return true;
 });
 const authService={session:{user:account},request:async()=>({user:account}),getStatus:async()=>({authenticated:true,entitlement:{type:'licensed'},account}),getServerConfig:async()=>({mode:'standalone',baseUrl:'http://127.0.0.1:1'}),getLoginPrefill:async()=>({phone:'',password:''})};app.setLoginItemSettings=()=>{};
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(grid()),'银行');const input=path.join(root,'synthetic-bank.xls');XLSX.writeFile(book,input,{bookType:'biff8'});
 registerCompatibilityHandlers({app,ipcMain,dialog:{showOpenDialog:async()=>({filePaths:[input]}),showSaveDialog:async()=>({canceled:true})},databaseStore:store,authService,mapService:{config:async()=>({hasApiKey:false,keyStorage:'none'}),ortho:{config:async()=>({configured:false})},search:async()=>[],tile:async()=>Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')},shell:{openPath:async()=>''},aiRouter:{chat:async()=>({content:'[]'})}});
 for(const[channel,value]of Object.entries({'check-for-app-update':{ok:true,disabled:true},'get-ai-assistant-conversation':{messages:[]},'list-ai-assistant-files':[],'list-ai-assistant-operations':[],'get-ai-settings':{mode:'online',online:{hasApiKey:false}},'get-update-diagnostics':{}}))if(!ipcMain._invokeHandlers.has(channel))ipcMain.handle(channel,async()=>value);
 win=new BrowserWindow({show:false,width:1600,height:950,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:false,nodeIntegration:false,preload:path.resolve(__dirname,'../../src/preload/index.js')}});
 win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)errors.push(message);});await win.loadFile(path.resolve(__dirname,'../../src/renderer/foundation/index.html'),{hash:'/finance'});
 let operationRows=Array.from({length:24},(_,i)=>({id:'sticky-operation-'+i,type:['resident_phone_update','document_category_assign','finance_record_update'][i%3],module:['居民一户一档','电子档案柜','财务收支'][i%3],object:{name:'合成业务对象 '+i},createdAt:'2026-11-08T01:00:00.000Z',status:['completed','undone','cancelled','failed'][i%4],recoverable:i%4===0,operator:{name:'合成操作人'},before:{phone:'旧号码',record:{summary:'原摘要',amountCents:1000}},after:{phone:'合成新号码',record:{summary:'新摘要',amountCents:2000}}}));
 const {INVOKE_CHANNELS}=require('../../src/shared/ipc-contract');ipcMain.removeHandler(INVOKE_CHANNELS.listAiAssistantOperations);ipcMain.handle(INVOKE_CHANNELS.listAiAssistantOperations,()=>operationRows);
 let undoCalls=0;
 ipcMain.removeHandler(INVOKE_CHANNELS.undoAiAssistantOperation);ipcMain.handle(INVOKE_CHANNELS.undoAiAssistantOperation,(_event,{operationId})=>{undoCalls++;operationRows=operationRows.map(row=>row.id===operationId?{...row,status:'undone'}:row);return{message:'合成操作已撤销'};});
 const js=code=>win.webContents.executeJavaScript(code);
 await js(`(async()=>{
  const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);
  await foundation.router.push('/overview');
  window.waitForWorkbench=async (find,message)=>{
   for(let i=0;i<150;i++){const item=find();if(item)return item;await new Promise(resolve=>setTimeout(resolve,30));}
   throw Error(message);
  };
  await waitForWorkbench(()=>document.querySelector('[data-testid="overview-work-queue"] button'),'Work queue item not available');
 })()`);
 await store.update(db=>{
  db.certificateAiDrafts.push({draftId:'overview-proof-older',title:'合成旧证明',content:'合成旧草稿正文',messages:[],subjects:{},updatedAt:'2026-11-01T06:00:00.000Z'});
  return true;
 });
 await js(`(async()=>{
  const wait=window.waitForWorkbench;
  window.dispatchEvent(new Event('focus'));
  const draft=await wait(()=>[...document.querySelectorAll('[data-testid="overview-work-queue"] button')].find(button=>/AI 证明草稿\\s+2/.test(button.textContent)),'Work queue did not refresh after focus');
  const grid=document.querySelector('.wb-compact-grid');
  const cards=[...grid.querySelectorAll(':scope > .wb-stat-card')].map(card=>card.getBoundingClientRect());
  const queue=draft.closest('[data-testid="overview-work-queue"]');
  if(cards.length!==5||cards.some(card=>Math.abs(card.top-cards[0].top)>1)||queue.getBoundingClientRect().top<grid.getBoundingClientRect().bottom)throw Error('Workbench metrics must share one row above the queue');
  draft.click();
  await wait(()=>document.querySelector('[data-ai-session="overview-proof-check"]'),'Work queue did not open the selected draft');
  document.querySelector('[data-action="mode-template"]').click();
  await wait(()=>document.querySelector('[data-page-sticky-title="/certificate-workspace"]'),'Template form did not restore its header');
 })()`);
 const routes=require('../../src/shared/desktop-features.json').features;
 const results=[];
 for(const [width,height,zoom]of [[1600,950,1],[1080,720,1],[1080,720,1.15]]){
  win.setSize(width,height);win.webContents.setZoomFactor(zoom);await new Promise(r=>setTimeout(r,100));
  for(const feature of routes){
   const item=await js(`(async()=>{const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);await foundation.router.push(${JSON.stringify(feature.route)});const wait=ms=>new Promise(r=>setTimeout(r,ms));const settings=location.hash.split('?')[0]==='#/settings';const titleSelector=settings?'[data-testid=settings-header-card]':'[data-page-sticky-title]';let header;for(let i=0;i<200;i++){header=document.querySelector('.app-main '+titleSelector);if((settings?header&&document.querySelector('[data-testid=settings-tabs-bar]'):header?.dataset.pageStickyTitle===${JSON.stringify(feature.route)})&&!document.querySelector('.app-main .foundation-extension-loading'))break;await wait(30);}await wait(180);header=document.querySelector('.app-main '+titleSelector);if(!header)throw Error('Missing pinned header '+location.hash);const main=document.querySelector('.app-main');const scrollers=[...main.querySelectorAll('*')].filter(p=>p.getClientRects().length&&/auto|scroll/.test(getComputedStyle(p).overflowY));for(const p of scrollers)p.scrollTop=0;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const before=header.getBoundingClientRect().toJSON();for(const p of scrollers)p.scrollTop=p.scrollHeight;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const after=header.getBoundingClientRect().toJSON();const buttons=[...header.querySelectorAll('button')].filter(b=>!b.disabled&&b.getClientRects().length&&getComputedStyle(b).visibility!=='hidden'&&!b.closest('[aria-hidden=true]')).map(b=>{const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{text:b.textContent.trim(),within:r.top>=0&&r.bottom<=innerHeight,clickable:hit===b||b.contains(hit)};});const nav=main.querySelector(settings?'[data-testid=settings-tabs-bar]':'[data-page-sticky-nav]'),navBounds=nav?.getBoundingClientRect();return{route:location.hash,title:header.querySelector('h1,h2')?.textContent||header.innerText.slice(0,30),viewport:{width:innerWidth,height:innerHeight},before,after,buttons,outerScroll:main.scrollTop,bodyWidth:document.documentElement.scrollWidth,scrollFrames:scrollers.length,nav:nav?{top:navBounds.top,bottom:navBounds.bottom,height:navBounds.height,position:getComputedStyle(nav).position}:null};})()`);
   assert(item.after.top>=-1&&item.after.bottom<=item.viewport.height+1,JSON.stringify(item));assert(item.after.top<=item.before.top+3,JSON.stringify(item));if(item.nav)assert(item.nav.top>=item.after.bottom-2,JSON.stringify(item));assert(item.bodyWidth<=item.viewport.width+2,JSON.stringify(item));assert(item.buttons.every(b=>b.within&&b.clickable),JSON.stringify(item));
   results.push({key:feature.key,width,height,zoom,...item});
   if(['/finance','/funds','/certificate-workspace','/assistant-records','/settings'].includes(feature.route))await fs.writeFile(path.join(root,feature.key+'-'+width+'-'+zoom+'.png'),(await win.webContents.capturePage()).toPNG());
  }
 }
 await js(`(async()=>{const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);await foundation.router.push('/assistant-records');document.querySelector('[data-ai-assistant-operation-refresh]').click();for(let i=0;i<80;i++){if(document.querySelectorAll('.ai-operation-row').length===24)break;await new Promise(r=>setTimeout(r,30));}const counters=[...document.querySelectorAll('[data-operation-count]')].map(n=>n.textContent);if(counters.join(',')!=='24,6,6')throw Error('Incorrect operation counters '+counters);document.querySelector('.ai-operation-details').click();if(!document.querySelector('.ai-operation-row.is-expanded .ai-operation-detail'))throw Error('Details did not expand');const search=document.querySelector('[data-ai-assistant-operation-keyword]');search.value='不会匹配的关键字';search.dispatchEvent(new Event('input',{bubbles:true}));for(let i=0;i<80;i++){if(document.querySelector('.ai-operation-empty h3')?.textContent.includes('没有符合'))break;await new Promise(r=>setTimeout(r,30));}if(document.querySelectorAll('.ai-operation-row').length)throw Error('Search not applied');document.querySelector('[data-ai-assistant-operation-clear]').click();for(let i=0;i<80;i++){if(document.querySelectorAll('.ai-operation-row').length===24)return;await new Promise(r=>setTimeout(r,30));}throw Error('Clear filters failed');})()`);
 await js(`(async()=>{for(const p of document.querySelectorAll('.app-main *'))if(/auto|scroll/.test(getComputedStyle(p).overflowY))p.scrollTop=0;await new Promise(r=>requestAnimationFrame(r));})()`);
 await fs.writeFile(path.join(root,'assistant-populated.png'),(await win.webContents.capturePage()).toPNG());
 await js(`(async()=>{document.querySelector('.ai-operation-undo').click();for(let i=0;i<80;i++){const cancel=[...document.querySelectorAll('button')].find(b=>b.getClientRects().length&&b.textContent.trim()==='取消');if(cancel){cancel.click();return;}await new Promise(r=>setTimeout(r,30));}throw Error('Undo confirmation not shown');})()`);assert.equal(undoCalls,0,'Cancel must not undo');
 await js(`(async()=>{document.querySelector('.ai-operation-undo').click();for(let i=0;i<80;i++){const confirm=[...document.querySelectorAll('button')].find(b=>b.getClientRects().length&&b.textContent.trim()==='确定');if(confirm){confirm.click();break;}await new Promise(r=>setTimeout(r,30));}for(let i=0;i<80;i++){if(document.querySelector('[data-operation-count="undone"]').textContent==='7')return;await new Promise(r=>setTimeout(r,30));}throw Error('Confirmed undo not reflected');})()`);assert.equal(undoCalls,1);
 operationRows=[];await js(`(async()=>{document.querySelector('[data-ai-assistant-operation-refresh]').click();for(let i=0;i<80;i++){if(document.querySelector('.ai-operation-empty h3')?.textContent==='暂无 AI 操作记录')return;await new Promise(r=>setTimeout(r,30));}throw Error('Empty state missing');})()`);await fs.writeFile(path.join(root,'assistant-empty.png'),(await win.webContents.capturePage()).toPNG());
 assert.deepEqual(errors,[]);await fs.writeFile(path.join(root,'result.json'),JSON.stringify({results,operationUi:{populated:true,accurateCounters:true,filterAndClear:true,expandDetails:true,undoCancel:true,undoConfirmed:true,empty:true},errors},null,2));clearTimeout(timeout);win.destroy();app.exit(0);
}catch(error){console.error(error.stack);await fs.writeFile(path.join(root,'failure.txt'),error.stack+'\n'+JSON.stringify(errors));if(win&&!win.isDestroyed())await fs.writeFile(path.join(root,'failure.png'),(await win.webContents.capturePage()).toPNG());clearTimeout(timeout);app.exit(1);}});
