'use strict';
const {app,BrowserWindow,ipcMain,dialog}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {JsonDatabaseStore}=require('../../src/main/database-store');
const {registerCompatibilityHandlers}=require('../../src/main/ipc-handlers');
const {MapService}=require('../../src/main/map-service');
const {validate}=require('../../src/shared/chinese-identity-card');
const {FOUNDATION_CHANNELS}=require('../../src/shared/ipc-contract');
const newMemberIds=['99000020210101001','99000020230101002'].map(prefix=>
 [...'0123456789X'].map(check=>prefix+check).find(identity=>validate(identity).valid));
const root=process.env.FOUNDATION_ELECTRON_TEST_DIR;if(!root?.includes('/community-foundation-electron-'))throw Error('Disposable test profile required');
app.setPath('userData',path.join(root,'isolated-user-data'));
const timer=setTimeout(()=>app.exit(2),95000);
app.whenReady().then(async()=>{let win;const errors=[];try{
 const store=new JsonDatabaseStore({userDataPath:app.getPath('userData')});
 const people=Array.from({length:8},(_,i)=>({id:`fixture-${i}`,idCard:i===0?'11010519491231002X':i===1?'110105199001010015':'',name:`合成居民${String(i).padStart(5,'0')}`,gender:i%2?'女':'男',birthDate:'1990-01-01',householdNo:'H'+Math.floor(i/4),relationToHead:i%4?'子':'户主',village_group:'合成一组',registryStatus:'正常',tags:i%10===0?['党员']:[],customFields:{zero:0,flag:false,hidden:'保留资料'}}));
 people[0].bankAccounts=[{id:'owner-card',cardNumber:'6222000000001000',bankName:'江苏民丰农村商业银行股份有限公司合成测试支行',source:'funds-auto-link',accountName:people[0].name,isDefault:true,status:'active'},{id:'owner-old-card',cardNumber:'6222000000001999',bankName:'合成历史银行',accountName:people[0].name,status:'historical',active:false}];
 people[0].disbursementHistory=Array.from({length:12},(_,i)=>({id:'paid-'+i,recordId:'paid-'+i,batchId:'synthetic-batch-'+i,batchDate:'2026-01-'+String(i+1).padStart(2,'0'),categoryName:i%2?'合成务工':'合成补助',workItem:'合成发放事项'+i,amountCents:12345,bankCard:'6222000000001000',paymentStatus:'paid'}));
 people[0].residentOperationLog=[{id:'retained-operation',action:'合成历史发放',description:'用于核对历史操作保留',occurredAt:'2026-01-12T10:00:00Z'}];
 people[0].importSources=[{sourceType:'disbursement',recordSummary:'合成原始发放来源',importedAt:'2026-01-12T10:00:00Z'}];
 people[1].bankAccounts=[{id:'member-card',cardNumber:'6222000000002000',bankName:'合成成员银行',accountName:people[1].name,isDefault:true,status:'active'}];
 people[1].disbursementHistory=[{id:'member-paid',categoryName:'合成成员补助',batchDate:'2026-02-03',amountCents:67890,paymentStatus:'paid'}];
 await store.write({settings:{villageName:'合成测试社区'},personnel:people,foundationSettings:{map_center_coordinates:'[34.1,118.1]',map_zoom_level:'14',map_boundary_coords:'[[34.1,118.1],[34.2,118.1],[34.1,118.2]]'},mapBuildings:[]});
 let member=false,memberPermissions=['view'];
 const authService={session:{user:{id:'fixture-owner'}},request:async()=>({}),getStatus:async()=>({authenticated:true,entitlement:{type:'licensed'},account:member?{id:'fixture-member',mainAccountId:'fixture-owner',role:'member',permissions:{personnel:memberPermissions},name:'合成只读成员'}:{id:'fixture-owner',mainAccountId:'fixture-owner',role:'unit_admin',phone:'10000000000',name:'合成账号'}}),getServerConfig:async()=>({mode:'standalone',baseUrl:'http://127.0.0.1:1'}),getLoginPrefill:async()=>({phone:'',password:''})};app.setLoginItemSettings=()=>{};
 const mapService=new MapService({userDataPath:app.getPath('userData'),safeStorage:{isEncryptionAvailable:()=>false},fetchImpl:async()=>{await new Promise(resolve=>setTimeout(resolve,200));return{ok:true,arrayBuffer:async()=>Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')).buffer};}});
 registerCompatibilityHandlers({app,ipcMain,dialog,databaseStore:store,authService,mapService,shell:{openPath:async()=>''}});
 const businessRequest=ipcMain._invokeHandlers.get(FOUNDATION_CHANNELS.businessRequest);
 ipcMain.removeHandler(FOUNDATION_CHANNELS.businessRequest);
 const identityLookups=new Map();
 ipcMain.handle(FOUNDATION_CHANNELS.businessRequest,async(event,input)=>{
  const url=new URL(input.path,'http://localhost');
  const identity=url.pathname==='/api/v3/people'&&url.searchParams.get('keyword');
  if(newMemberIds.includes(identity)){
   identityLookups.set(identity,(identityLookups.get(identity)||0)+1);
   await new Promise(resolve=>setTimeout(resolve,350));
  }
  return businessRequest(event,input);
 });
 for(const[channel,value]of Object.entries({'check-for-app-update':{ok:true,disabled:true},'get-ai-assistant-conversation':{messages:[]},'list-ai-assistant-files':[],'list-ai-assistant-operations':[],'get-ai-settings':{mode:'online',online:{hasApiKey:false}},'get-update-diagnostics':{}}))if(!ipcMain._invokeHandlers.has(channel))ipcMain.handle(channel,async()=>value);
 win=new BrowserWindow({show:false,width:1600,height:950,webPreferences:{offscreen:true,backgroundThrottling:false,contextIsolation:true,sandbox:false,nodeIntegration:false,webSecurity:true,preload:path.resolve(__dirname,'../../src/preload/index.js')}});
 win.webContents.on('console-message',async(_e,level,message)=>{if(message.startsWith('[capture]')){const name=message.slice(9);if(!/^[a-z0-9-]+$/.test(name))throw Error('Invalid capture name');await fs.writeFile(path.join(root,name+'.png'),(await win.webContents.capturePage()).toPNG());await win.webContents.executeJavaScript('window.__captureDone='+JSON.stringify(name));}if(level>=3)errors.push(message);console.log('[renderer]',message.slice(0,500));});await win.loadFile(path.resolve(__dirname,'../../src/renderer/foundation/index.html'),{hash:'/overview'});

 const result=await win.webContents.executeJavaScript(`(async()=>{
 const pause=ms=>new Promise(r=>setTimeout(r,ms)),wait=async(fn,label)=>{for(let i=0;i<200;i++){if(await fn())return;await pause(30)}throw Error('Timeout '+label)},check=(value,label)=>{if(!value)throw Error(label)};
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__copiedAccount=value;}}});
 const {foundation}=await import(new URL('./bootstrap.mjs',location.href).href);const {useReferencePeopleStore}=await import(new URL('./vendor/reference300.mjs',location.href).href);
 await foundation.router.push('/personnel');await wait(()=>document.querySelector('[data-testid="reference300-residents"] table'),'residents');const store=useReferencePeopleStore();await store.load({force:true});
 store.sensitiveVisible=true;store.filters.search='合成居民00000';store.page=1;await pause(200);document.querySelector('[data-testid="person-name-fixture-0"]').click();await wait(()=>document.querySelector('[data-resident-history-tab]'),'family');
 const dialog=document.querySelector('.household-360-dialog');check(dialog,'Household dialog missing');
 check(!dialog.querySelector('[data-testid^="household-delete-person-"]'),'Member delete action still exists');
 check([...dialog.querySelectorAll('.member-name')].every(n=>getComputedStyle(n).whiteSpace==='nowrap'),'Member names wrap');
 const record=(await window.api.businessRequest({path:'/api/v3/people/editor?id=fixture-0'})).data.person;window.__residentBefore=JSON.stringify(record);
 const tab=async key=>{dialog.querySelector('[data-resident-history-tab="'+key+'"]').click();await wait(()=>document.querySelector('[data-testid="resident-history-content"]')?.textContent.length>0,'tab '+key);await pause(100)};
 await tab('accounts');const content=document.querySelector('[data-testid="resident-history-content"]');
 check(content.textContent.includes('资金发放自动关联')&&!content.textContent.includes('funds-auto-link'),'Raw source code shown');
 check(content.querySelector('.resident-account-number').textContent==='6222000000001000','Full account missing in sensitive mode');
 check(getComputedStyle(content.querySelector('.resident-account-number')).whiteSpace==='nowrap','Account can wrap');
 const copy=content.querySelector('[data-resident-copy-account]');check(copy&&!copy.disabled,'Copy account unavailable');copy.click();await wait(()=>copy.textContent==='已复制','account copied');
 for(const key of ['payments','operations','sources']){await tab(key);check([...content.querySelectorAll('.cf-table th,.cf-table td')].every(n=>getComputedStyle(n).whiteSpace==='nowrap'),'Data/table headers wrap in '+key);check(!content.textContent.includes('undefined')&&!content.textContent.includes('NaN')&&!content.textContent.includes('�'),'Invalid display in '+key);}
 await tab('accounts');return{deleteActionRemoved:true,copyControl:true,sourceLabelTranslated:true,accountSingleLine:true,allRecordTablesSingleLine:true};
 })()`);
 assert.equal(await win.webContents.executeJavaScript('window.__copiedAccount'),'6222000000001000','Clipboard did not receive complete account');
 await fs.mkdir(root,{recursive:true});await fs.writeFile(path.join(root,'household-account-wide.png'),(await win.webContents.capturePage()).toPNG());
 win.setSize(1000,720);await new Promise(r=>setTimeout(r,500));
 const narrow=await win.webContents.executeJavaScript(`(async()=>{
 const d=document.querySelector('.household-360-dialog');console.log('[layout]'+JSON.stringify({dialog:d.getBoundingClientRect().toJSON(),innerHeight,innerWidth,height:getComputedStyle(d).height,footer:d.querySelector('.el-dialog__footer')?.getBoundingClientRect().toJSON()}));if(d.getBoundingClientRect().bottom>innerHeight+1)throw Error('Dialog outside viewport');const copy=d.querySelector('[data-resident-copy-account]'),r=copy.getBoundingClientRect();if(r.right>innerWidth||r.bottom>innerHeight)throw Error('Copy button outside viewport');
 if(getComputedStyle(d.querySelector('.resident-account-number')).whiteSpace!=='nowrap')throw Error('Narrow account wraps');
 const after=(await window.api.businessRequest({path:'/api/v3/people/editor?id=fixture-0'})).data.person;if(JSON.stringify(after)!==window.__residentBefore)throw Error('Reading/copying changed resident');
 return{narrowLayout:true,recordsUnchanged:true};
 })()`);await fs.writeFile(path.join(root,'household-account-narrow.png'),(await win.webContents.capturePage()).toPNG());
 await win.webContents.executeJavaScript("window.__copiedAccount='synthetic-clipboard-sentinel'");
 const privacy=await win.webContents.executeJavaScript(`(async()=>{
 const pause=ms=>new Promise(r=>setTimeout(r,ms));const {useReferencePeopleStore}=await import(new URL('./vendor/reference300.mjs',location.href).href);useReferencePeopleStore().sensitiveVisible=false;await pause(300);
 const host=document.querySelector('[data-testid="resident-history-content"]'),copy=host.querySelector('[data-resident-copy-account]');if(!copy?.disabled)throw Error('Hidden account can be copied');if(host.innerHTML.includes('6222000000001000'))throw Error('Hidden account exposed in markup');copy.click();await pause(100);return{hiddenAccountProtected:true};
 })()`);assert.equal(await win.webContents.executeJavaScript('window.__copiedAccount'),'synthetic-clipboard-sentinel');
 const registration=await win.webContents.executeJavaScript(`(async()=>{
 const d=document.querySelector('.household-360-dialog'), footer=d.querySelector(':scope > .el-dialog__footer');
 const wait=async(fn,label)=>{for(let i=0;i<200;i++){const value=fn();if(value)return value;await new Promise(r=>setTimeout(r,25))}throw Error('Timeout '+label)};
 const check=(value,label)=>{if(!value)throw Error(label)};
 d.querySelector('.household-member-add-button').click();
 const form=await wait(()=>d.querySelector('.household-member-form'),'registration form');
 const [cancel,continueButton,finish]=form.querySelectorAll('.household-member-actions button');
 const scrollArea=form.querySelector('.household-member-form-scroll');
 const id=form.querySelector('input[placeholder="输入18位身份证号"]');
 const name=form.querySelector('input[placeholder="输入新成员姓名"]');
 const relation=form.querySelector('select');
 const clickConfirm=async()=>{
  const button=await wait(()=>{
   const action=document.querySelector('[data-confirm-action="confirm"]');
   if(action?.textContent.trim()!=='确认保存')return null;
   const rect=action.getBoundingClientRect();
   return action.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))?action:null;
  },'clickable save confirmation');
  button.click();
 };
 const fill=(identity,newName)=>{
  id.value=identity;id.dispatchEvent(new Event('input',{bubbles:true}));
  name.value=newName;relation.value='孙女';
 };
 await new Promise(r=>setTimeout(r,250));
 check(getComputedStyle(footer).display==='none','Legacy close footer is visible during registration');
 check(getComputedStyle(d.querySelector('.household-member-add-button').closest('aside')).display==='none','Member list competes for space with the registration form');
 scrollArea.scrollTop=scrollArea.scrollHeight;
 for(const button of [cancel,continueButton,finish]){
  const rect=button.getBoundingClientRect();
  const target=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
  check(rect.width>0&&button.contains(target),'Registration action is not visible and clickable: '+button.textContent);
 }
 finish.click();
 check(form.querySelector('[role="alert"]').textContent.includes('身份证号'),'Missing identity validation not shown');
 const [first,second]=${JSON.stringify(newMemberIds)};
 fill(first,'合成新增成员甲');continueButton.click();await clickConfirm();
 await wait(()=>id.value===''&&!finish.disabled&&d.textContent.includes('本户共 5 人'),'form and household ready for another member');
 check(d.contains(form),'Save and continue closed the form');
 fill(second,'合成新增成员乙');finish.click();await clickConfirm();
 await wait(()=>{
  const names=[...d.querySelectorAll('.member-name')].map(el=>el.textContent.trim());
  return !d.contains(form)&&d.textContent.includes('本户共 6 人')&&['甲','乙'].every(suffix=>names.some(name=>name.endsWith(suffix)));
 },'refreshed household members');
 check(getComputedStyle(footer).display!=='none','Household dialog footer was not restored');
 return{registrationActionsVisible:true,saveAndContinue:true,saveAndFinish:true,householdCountRefreshed:true};
 })()`);
 const saved=(await store.read()).personnel.filter(person=>newMemberIds.includes(person.idCard));
 assert.equal(saved.length,2);
 assert.deepEqual(newMemberIds.map(identity=>identityLookups.get(identity)),[1,1],'Saving also ran a delayed duplicate lookup');
 for(const person of saved){
  assert.equal(person.household_id,'H0');
  assert.equal(person.village_group,'合成一组');
  assert.equal(person.relationToHead,'孙女');
 }
 const report={...result,...narrow,...privacy,...registration,fullAccountCopied:true};
 await fs.writeFile(path.join(root,'result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));clearTimeout(timer);win.destroy();app.exit(0);
}catch(error){console.error(error);await fs.mkdir(root,{recursive:true});await fs.writeFile(path.join(root,'failure.txt'),error.stack);if(win)await fs.writeFile(path.join(root,'failure.png'),(await win.webContents.capturePage()).toPNG());clearTimeout(timer);win?.destroy();app.exit(1);}});
