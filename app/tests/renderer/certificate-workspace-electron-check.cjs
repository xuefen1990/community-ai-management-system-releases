'use strict';
const {app,BrowserWindow,ipcMain,dialog}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),XLSX=require('xlsx');
const {JsonDatabaseStore}=require('../../src/main/database-store');
const {RemoteDatabaseStore}=require('../../src/main/remote-database-store');
const {LanWorkspaceService}=require('../../src/main/lan-workspace-service');
const {registerCompatibilityHandlers}=require('../../src/main/ipc-handlers');
const directory=process.env.CERTIFICATE_TEST_DIR;if(!directory?.startsWith('/tmp/community-certificate-ui-'))throw Error('Disposable directory required');
app.getVersion=()=>require('../../package.json').version;
app.setPath('userData',path.join(directory,'user-data'));const timeout=setTimeout(()=>app.exit(2),150000);
function card(i){const base='11010519900101'+String(i+1).padStart(3,'0'),weights=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2],sum=[...base].reduce((n,c,j)=>n+Number(c)*weights[j],0);return base+'10X98765432'[sum%11];}
app.whenReady().then(async()=>{let win,lan;try{
 await fs.mkdir(directory,{recursive:true});const file=path.join(directory,'synthetic.xlsx'),wb=XLSX.utils.book_new();
 const names=Array.from({length:40},(_,i)=>'合成居民'+String(i+1).padStart(2,'0'));
 const master=[['合成2026年度补贴'],['序号','姓名','身份证号','户籍所属组','居住小区','本次业务归属','亩数','补贴标准','补贴金额','联系电话'],...names.map((name,i)=>[i+1,name,card(i),'东六组','合成小区','东六组',3,120,360,'1380000'+String(i).padStart(4,'0')])];
 const bank=[['合成银行表'],['序号','姓名','身份证号','本次业务归属','银行卡号','开户行','补贴金额'],...names.map((name,i)=>[i+1,name,card(i),'东六组','00123456789'+String(i).padStart(3,'0'),'合成银行','360.00'])];
 const a=XLSX.utils.aoa_to_sheet(master);a['!merges']=[{s:{r:0,c:0},e:{r:0,c:9}}];a['!cols']=master[1].map(()=>({wch:18}));XLSX.utils.book_append_sheet(wb,a,'合成主表');XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(bank),'合成银行表');XLSX.writeFile(wb,file);
 const seed={certificateAiDraft:{title:'历史保留草稿',content:'历史虚构正文',messages:[{role:'user',content:'之前的虚构事项'}],subjects:{person1:{name:'历史虚构甲'}},updatedAt:'2026-01-01T00:00:00Z'},personnel:names.slice(0,39).map((name,i)=>({id:'p'+i,name,id_card:card(i),phone:'无',village_group:'原有组',oldFalse:false,oldZero:0})),financeRecords:[{id:'untouched',amount:123}],contractFeeDistributionPlans:[{id:'legacy-plan',year:'2025',parcelName:'合成旧承包方案',groups:[]}],farmlandSubsidyLedgers:[{id:'legacy-ledger',year:2025,villageName:'合成社区',records:[{id:'legacy-row',name:'合成原台账',eligibleArea:1,ownershipArea:1,standardCents:12000,amountCents:12000}]}],settings:{villageName:'合成测试社区'}};
 seed.personnel.push(...Array.from({length:6961},(_,i)=>({id:'extra-'+i,name:'合成大名册'+i,village_group:'示例组'})));
 const localStore=new JsonDatabaseStore({userDataPath:app.getPath('userData')});
 const owner={id:'owner',mainAccountId:'owner',role:'main_account',name:'合成账号',isActive:true};
 lan=new LanWorkspaceService({userDataPath:app.getPath('userData'),port:0,mobilePort:0,miniProgramPort:0,host:'127.0.0.1',discovery:false,fetchImpl:async url=>({ok:true,status:200,json:async()=>url.endsWith('/entitlement')?{valid:true,plan:'permanent'}:{user:owner}})});
 await lan.initialize({ownerId:owner.id,cloudBaseUrl:'https://synthetic.invalid',data:seed});
 const workspaceCalls=[];
 const authService={mode:'standalone',session:{user:owner,token:'owner'},request:async(route,options={})=>{if(!route.startsWith('/unit/workspace/'))return route==='/auth/profile'?{user:owner}:{};workspaceCalls.push({route,method:options.method||'GET'});const response=await fetch(`http://127.0.0.1:${lan.info().port}/api${route}`,{method:options.method||'GET',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},...(options.body?{body:JSON.stringify(options.body)}:{})});const body=await response.json();if(!response.ok)throw Error(body.error||'工作区请求失败');return body;},getStatus:async()=>({authenticated:true,entitlement:{type:'licensed'},account:owner}),getWorkspaceBaseUrl:async()=>`http://127.0.0.1:${lan.info().port}`,subscribeWorkspaceChanges:async callback=>{lan.events.on('change',callback);return()=>lan.events.off('change',callback);},getServerConfig:async()=>({mode:'standalone',baseUrl:'http://127.0.0.1:1'}),getLoginPrefill:async()=>({phone:'',password:''})};
 const store=new RemoteDatabaseStore({authService,localStore,localWorkspaceService:{dataDirectoryFor:()=>path.join(app.getPath('userData'),'data'),info:()=>lan.info(),config:lan.config}});
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});dialog.showSaveDialog=async options=>({canceled:false,filePath:path.join(directory,options.defaultPath.endsWith('.pdf')?'output.pdf':'output.xlsx')});app.setLoginItemSettings=()=>{};
 const printCalls=[];class TestPrintWindow extends BrowserWindow{constructor(options){super(options);this.webContents.print=(options,callback)=>{this.webContents.executeJavaScript('({text:document.body.innerText,editTools:!!document.querySelector(".fwp-edit-ui")})').then(state=>{printCalls.push({options,...state});callback(true);},error=>callback(false,error.message));};}}
 registerCompatibilityHandlers({app,ipcMain,dialog,databaseStore:store,authService,certificateDocumentService:new (require('../../src/main/certificate-document-service').CertificateDocumentService)({store,dialog,BrowserWindow}),BrowserWindow:TestPrintWindow,shell:{openPath:async()=>''}});
 for(const[channel,value]of Object.entries({'check-for-app-update':{ok:true,disabled:true},'get-ai-assistant-conversation':{messages:[]},'list-ai-assistant-files':[],'list-ai-assistant-operations':[],'get-ai-settings':{mode:'online',online:{hasApiKey:false}},'get-update-diagnostics':{}}))if(!ipcMain._invokeHandlers.has(channel))ipcMain.handle(channel,async()=>value);
 const certificateCalls=[],aiCalls=[],previewCalls=[],previewResults=[];
 const realCertificatePrint=ipcMain._invokeHandlers.get('print-certificate-document');
 for(const channel of ['print-certificate-document','draft-certificate-with-ai'])ipcMain.removeHandler(channel);
 ipcMain.handle('print-certificate-document',async(_event,value)=>{if(value.previewDraft){previewCalls.push(structuredClone(value.previewDraft));const result=await realCertificatePrint(_event,value);if(result.ok&&result.data?.pdfBase64)previewResults.push(result.data);return result;}certificateCalls.push(value);return {ok:true,data:{preview:true}};});
 ipcMain.handle('draft-certificate-with-ai',async(_event,value)=>{aiCalls.push(value);if(process.env.CERTIFICATE_AI_RETRY_TEST==='1'&&aiCalls.length===1)throw Error('AI 证明起草暂时不可用：在线 AI 没有返回可用正文，请重试或切换模型。当前对话和草稿会保留。');const text=value.messages.filter(m=>m.role==='user').map(m=>m.content).join(' '),hasId=text.includes('11010519491231002X');if(text.includes('延迟测试'))await new Promise(resolve=>setTimeout(resolve,2000));return {reply:hasId?'已补齐，请核对':'请补充身份证和用途',residentNames:['合成临时甲'],residents:[{subjectKey:'person1',name:'合成临时甲',...(hasId?{idCard:'11010519491231002X',address:'合成地址'}:{})}],needsMoreInfo:!hasId,questions:hasId?[]:['身份证号与用途是什么'],title:'合成情况证明',content:hasId?'兹证明{居民姓名}，身份证号{身份证号}，住址合成地址。此证明用于测试。': '兹证明{居民姓名}的有关情况。',manualValues:hasId?{用途:'测试'}:{},changeSummary:'合成测试响应'};});
 win=new BrowserWindow({show:false,width:1600,height:950,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:false,nodeIntegration:false,preload:path.resolve(__dirname,'../../src/preload/index.js')}});
 win.webContents.on('console-message',(_e,level,message)=>{if(level>=3)console.log('renderer:',message.slice(0,350));});await win.loadFile(path.resolve(__dirname,'../../src/renderer/foundation/index.html'),{hash:'/overview'});
 const js=code=>win.webContents.executeJavaScript(code);
 const entryStarted=Date.now();await js(`(async()=>{window.__certPause=ms=>new Promise(r=>setTimeout(r,ms));const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);await foundation.router.push('/certificate-workspace');for(let i=0;i<250&&!document.querySelector('.cm-mode-bar');i++)await __certPause(30);if(!document.querySelector('.cm-mode-bar'))throw Error('Certificate workspace did not load');})()`);
 const entryMilliseconds=Date.now()-entryStarted;
 if(process.env.CERTIFICATE_AI_RETRY_TEST==='1'){
  const before=await store.read(),result=await require('./certificate-ai-retry-scenario.cjs')({js,win,directory,store,fs,path,assert,aiCalls,certificateCalls,previewCalls}),after=await store.read();
  assert.deepEqual(after.personnel,before.personnel);assert.deepEqual(after.financeRecords,before.financeRecords);assert(!after.certificateRecords?.some(r=>r.status==='有效'));
  assert(!workspaceCalls.some(c=>c.route==='/unit/workspace/data'&&c.method==='PUT'));
  await fs.writeFile(path.join(directory,'result.json'),JSON.stringify({...result,realIpc:true,realSharedHost:true,modelMocked:true,noFormalProofIssued:true,originalPeopleAndFinancePreserved:true},null,2));console.log(JSON.stringify(result));return;
 }
 if(process.env.CERTIFICATE_SEARCH_TEST==='1'){
  const before=await store.read(),result=await require('./certificate-template-search-scenario.cjs')({js,win,directory,fs,path,assert,workspaceCalls}),after=await store.read();
  assert.deepEqual(after.personnel,before.personnel);assert.deepEqual(after.financeRecords,before.financeRecords);assert(!after.certificateRecords?.some(r=>r.status==='有效'));
  assert(!workspaceCalls.some(c=>c.route==='/unit/workspace/data'&&c.method==='PUT'));
  await fs.writeFile(path.join(directory,'result.json'),JSON.stringify({...result,realIpc:true,realSharedHost:true,noFormalProofIssued:true,originalPeopleAndFinancePreserved:true},null,2));console.log(JSON.stringify(result));return;
 }
 const result=await require('./certificate-workspace-scenario.cjs')({js,win,directory,store,fs,path,assert});if(process.env.CERTIFICATE_LAYOUT_TEST==='1')Object.assign(result,await require('./certificate-ai-layout-scenario.cjs')({js,win,directory,store,fs,path,assert,previewCalls}));
 if(process.env.CERTIFICATE_OPTIONAL_TEST==='1')Object.assign(result,await require('./certificate-ai-optional-scenario.cjs')({js,win,directory,store,fs,path,assert,previewCalls}));
 assert(certificateCalls.length===(process.env.CERTIFICATE_OPTIONAL_TEST==='1'?3:2),'Only explicit synthetic print requests');assert(aiCalls.length>=2);assert(aiCalls.some(call=>call.context.subjects.person1?.idCard==='11010519491231002X'));
 assert(workspaceCalls.some(c=>c.route==='/unit/workspace/business'));assert(!workspaceCalls.some(c=>c.route==='/unit/workspace/data'&&c.method==='PUT'));
 if(previewResults.length)await fs.writeFile(path.join(directory,'ai-live-preview.pdf'),Buffer.from(previewResults.at(-1).pdfBase64,'base64'));
 await fs.writeFile(path.join(directory,'result.json'),JSON.stringify({...result,syntheticResidentCount:7000,entryMilliseconds,realIpc:true,printMocked:true,aiModelMocked:true,realSharedHost:true,noGenericDatabaseWrite:true},null,2));console.log(JSON.stringify(result));
 }catch(error){console.error(error);await fs.mkdir(directory,{recursive:true});await fs.writeFile(path.join(directory,'failure.txt'),error.stack);if(win)await fs.writeFile(path.join(directory,'failure.png'),(await win.webContents.capturePage()).toPNG());process.exitCode=1;}finally{clearTimeout(timeout);win?.destroy();await lan?.stop();app.exit(process.exitCode||0);}});
