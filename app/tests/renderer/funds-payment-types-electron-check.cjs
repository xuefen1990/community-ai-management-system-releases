'use strict';
const {app,BrowserWindow,ipcMain,dialog}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),XLSX=require('xlsx');
const {JsonDatabaseStore}=require('../../src/main/database-store');
const {RemoteDatabaseStore}=require('../../src/main/remote-database-store');
const {LanWorkspaceService}=require('../../src/main/lan-workspace-service');
const {registerCompatibilityHandlers}=require('../../src/main/ipc-handlers');
const directory=process.env.FUNDS_WORKBOOK_TEST_DIR;if(!directory?.startsWith('/tmp/community-funds-workbook-'))throw Error('Disposable directory required');
app.getVersion=()=>require('../../package.json').version;
app.setPath('userData',path.join(directory,'user-data'));const timeout=setTimeout(()=>app.exit(2),150000);
function card(i){const base='11010519900101'+String(i+1).padStart(3,'0'),weights=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2],sum=[...base].reduce((n,c,j)=>n+Number(c)*weights[j],0);return base+'10X98765432'[sum%11];}
app.whenReady().then(async()=>{let win,lan;try{
 await fs.mkdir(directory,{recursive:true});const file=path.join(directory,'synthetic.xlsx'),wb=XLSX.utils.book_new();
 const names=Array.from({length:40},(_,i)=>'合成居民'+String(i+1).padStart(2,'0'));
 const master=[['合成2026年度补贴'],['序号','姓名','身份证号','户籍所属组','居住小区','本次业务归属','亩数','补贴标准','补贴金额','联系电话'],...names.map((name,i)=>[i+1,name,card(i),'东六组','合成小区','东六组',3,120,360,'1380000'+String(i).padStart(4,'0')])];
 const bank=[['合成银行表'],['序号','姓名','身份证号','本次业务归属','银行卡号','开户行','补贴金额'],...names.map((name,i)=>[i+1,name,card(i),'东六组','00123456789'+String(i).padStart(3,'0'),'合成银行','360.00'])];
 const a=XLSX.utils.aoa_to_sheet(master);a['!merges']=[{s:{r:0,c:0},e:{r:0,c:9}}];a['!cols']=master[1].map(()=>({wch:18}));XLSX.utils.book_append_sheet(wb,a,'合成主表');XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(bank),'合成银行表');XLSX.writeFile(wb,file);
 const seed={personnel:names.slice(0,39).map((name,i)=>({id:'p'+i,name,id_card:card(i),phone:'无',village_group:'原有组',oldFalse:false,oldZero:0})),financeRecords:[{id:'untouched',amount:123}],contractFeeDistributionPlans:[{id:'legacy-plan',year:'2025',parcelName:'合成旧承包方案',groups:[]}],farmlandSubsidyLedgers:[{id:'legacy-ledger',year:2025,villageName:'合成社区',records:[{id:'legacy-row',name:'合成原台账',eligibleArea:1,ownershipArea:1,standardCents:12000,amountCents:12000}]}],settings:{villageName:'合成测试社区'}};
 const localStore=new JsonDatabaseStore({userDataPath:app.getPath('userData')});
 const owner={id:'owner',mainAccountId:'owner',role:'main_account',name:'合成账号',isActive:true};
 lan=new LanWorkspaceService({userDataPath:app.getPath('userData'),port:0,mobilePort:0,miniProgramPort:0,host:'127.0.0.1',discovery:false,fetchImpl:async url=>({ok:true,status:200,json:async()=>url.endsWith('/entitlement')?{valid:true,plan:'permanent'}:{user:owner}})});
 await lan.initialize({ownerId:owner.id,cloudBaseUrl:'https://synthetic.invalid',data:seed});
 const workspaceCalls=[];
 const authService={mode:'standalone',session:{user:owner,token:'owner'},request:async(route,options={})=>{if(!route.startsWith('/unit/workspace/'))return route==='/auth/profile'?{user:owner}:{};workspaceCalls.push({route,method:options.method||'GET'});const response=await fetch(`http://127.0.0.1:${lan.info().port}/api${route}`,{method:options.method||'GET',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},...(options.body?{body:JSON.stringify(options.body)}:{})});const body=await response.json();if(!response.ok)throw Error(body.error||'工作区请求失败');return body;},getStatus:async()=>({authenticated:true,entitlement:{type:'licensed'},account:owner}),getWorkspaceBaseUrl:async()=>`http://127.0.0.1:${lan.info().port}`,subscribeWorkspaceChanges:async callback=>{lan.events.on('change',callback);return()=>lan.events.off('change',callback);},getServerConfig:async()=>({mode:'standalone',baseUrl:'http://127.0.0.1:1'}),getLoginPrefill:async()=>({phone:'',password:''})};
 const store=new RemoteDatabaseStore({authService,localStore,localWorkspaceService:{dataDirectoryFor:()=>path.join(app.getPath('userData'),'data'),info:()=>lan.info(),config:lan.config}});
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});dialog.showSaveDialog=async options=>({canceled:false,filePath:path.join(directory,options.defaultPath.endsWith('.pdf')?'output.pdf':'output.xlsx')});app.setLoginItemSettings=()=>{};
 const printCalls=[];class TestPrintWindow extends BrowserWindow{constructor(options){super(options);this.webContents.print=(options,callback)=>{this.webContents.executeJavaScript('({text:document.body.innerText,editTools:!!document.querySelector(".fwp-edit-ui")})').then(state=>{printCalls.push({options,...state});callback(true);},error=>callback(false,error.message));};}}
 registerCompatibilityHandlers({app,ipcMain,dialog,databaseStore:store,authService,BrowserWindow:TestPrintWindow,shell:{openPath:async()=>''}});
 for(const[channel,value]of Object.entries({'check-for-app-update':{ok:true,disabled:true},'get-ai-assistant-conversation':{messages:[]},'list-ai-assistant-files':[],'list-ai-assistant-operations':[],'get-ai-settings':{mode:'online',online:{hasApiKey:false}},'get-update-diagnostics':{}}))if(!ipcMain._invokeHandlers.has(channel))ipcMain.handle(channel,async()=>value);
 win=new BrowserWindow({show:false,width:1600,height:950,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:false,nodeIntegration:false,preload:path.resolve(__dirname,'../../src/preload/index.js')}});
 win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)console.log('renderer:',message.slice(0,350));});await win.loadFile(path.resolve(__dirname,'../../src/renderer/foundation/index.html'),{hash:'/overview'});
 const js=code=>win.webContents.executeJavaScript(code);
 await js(`(async()=>{window.__fwbPause=ms=>new Promise(r=>setTimeout(r,ms));const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);await foundation.router.push('/funds');for(let i=0;i<250&&!document.querySelector('[data-fwb="nav-parent"][data-parent="salary"]');i++)await __fwbPause(30);if(!document.querySelector('[data-fwb="nav-parent"][data-parent="salary"]'))throw Error('Funds categories did not load');})()`);
 const result=await require('./funds-payment-types-scenario.cjs')({js,win,directory,store,fs,path,assert});
 assert(workspaceCalls.some(c=>c.route==='/unit/workspace/business'));assert(!workspaceCalls.some(c=>c.route==='/unit/workspace/data'&&c.method==='PUT'));
 await fs.writeFile(path.join(directory,'result.json'),JSON.stringify({...result,realIpc:true,realSharedHost:true,noGenericDatabaseWrite:true},null,2));console.log(JSON.stringify(result));
 }catch(error){console.error(error);await fs.mkdir(directory,{recursive:true});await fs.writeFile(path.join(directory,'failure.txt'),error.stack);if(win)await fs.writeFile(path.join(directory,'failure.png'),(await win.webContents.capturePage()).toPNG());process.exitCode=1;}finally{clearTimeout(timeout);win?.destroy();await lan?.stop();app.exit(process.exitCode||0);}});
