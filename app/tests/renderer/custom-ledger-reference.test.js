const test=require('node:test'),assert=require('node:assert/strict'),XLSX=require('xlsx'),fs=require('node:fs'),vm=require('node:vm'),{randomUUID}=require('node:crypto');
const adapter=()=>import('../../src/renderer/foundation/custom-ledger-reference-api.mjs');
async function fixture({permissions,initial={}}={}){
  let db=structuredClone(initial),writes=0,reads=0,downloads=[];
  global.window={XLSX:{...XLSX,writeFile:(book,name)=>downloads.push({book,name})},api:{getLocalAuthStatus:async()=>({authenticated:true,account:{id:'owner',name:'合成登记员',role:permissions?'member':'main_account',permissions:{workspace:permissions||[]}}})},communityFoundationApi:{readDb:async()=>{reads++;return structuredClone(db);},writeDb:async next=>{writes++;db=structuredClone(next);return{ok:true};}},dispatchEvent(){}};
  if(!global.CustomEvent)global.CustomEvent=class{constructor(type){this.type=type;}};
  const a=await adapter();await a.initializeLedgerAccess();
  const call=(path,method='GET',body)=>a.request({path:'/api/v3/custom-modules'+path,method,body});
  return{a,call,downloads,get db(){return db},get writes(){return writes},get reads(){return reads}};
}
const fields=[{field_key:'name',field_label:'姓名',field_type:'text',is_required:1,is_filterable:1,col_width:110,show_in_list:1},{field_key:'amount',field_label:'金额',field_type:'number',is_required:1,is_filterable:1,show_in_list:1},{field_key:'date',field_label:'到期日',field_type:'date',is_filterable:1,show_in_list:1},{field_key:'files',field_label:'附件',field_type:'file',show_in_list:1}];
const meta={name:'合成台账',description:'业务说明',fields,reminderRule:{enabled:true,dateFieldKey:'date'}};
test('imported UI endpoints preserve existing ledger IDs and records through schema renaming, edits and recovery',async()=>{
  const ui=await fixture({initial:{personnel:[{id:'unrelated',name:'保留'}]}}),l=await ui.call('','POST',meta);
  const r=await ui.call('/'+l.id+'/records','POST',{data:{name:'项目',amount:0,date:'2026-10-30',files:[]}});
  assert.equal(r.data.amount,0);assert.equal(r.created_by_name,'合成登记员');
  const next={...l,fields:l.fields.map(f=>f.field_key==='name'?{...f,field_label:'户主姓名'}:f).reverse()};
  await ui.call('/'+l.id,'PATCH',next);const detail=await ui.call('/'+l.id+'/records/'+r.id);assert.equal(detail.data.name,'项目');
  await ui.call('/'+l.id+'/records/'+r.id,'PATCH',{version:r.version,data:{...r.data,name:'修改'}});
  await assert.rejects(ui.call('/'+l.id+'/records/'+r.id,'PATCH',{version:r.version,data:r.data}),/其他页面修改/);
  const updated=await ui.call('/'+l.id+'/records/'+r.id);await ui.call('/'+l.id+'/records/'+r.id,'DELETE',{version:updated.version});
  assert.equal((await ui.call('/'+l.id+'/records')).total,0);await ui.a.restoreLedgerItem({id:r.id,kind:'record'});
  assert.equal((await ui.call('/'+l.id+'/records')).items[0].data.name,'修改');
  assert.deepEqual(ui.db.personnel,[{id:'unrelated',name:'保留'}]);
});
test('editing a historical record retains retired field values and unchanged associations while accepting explicit clears',async()=>{
  const ui=await fixture(),l=await ui.call('','POST',meta);
  const r=await ui.call('/'+l.id+'/records','POST',{personId:'historic-person',householdId:'historic-household',data:{name:'原项目',amount:10,date:'2026-10-30',files:[],retired_label:'历史资料',retired_zero:0,retired_false:false}});
  await ui.call('/'+l.id+'/records/'+r.id,'PATCH',{version:r.version,data:{name:'修改后项目',amount:0,date:'',files:[]}});
  const saved=ui.db.customLedgerRecords[0];
  assert.equal(saved.values.retired_label,'历史资料');assert.equal(saved.values.retired_zero,0);assert.equal(saved.values.retired_false,false);
  assert.equal(saved.personId,'historic-person');assert.equal(saved.householdId,'historic-household');
  assert.equal(saved.values.name,'修改后项目');assert.equal(saved.values.amount,0);assert.equal(saved.values.date,'');
  await ui.call('/'+l.id+'/records/'+r.id,'PATCH',{version:saved.version,personId:null,householdId:null,data:{name:'修改后项目',amount:0,date:'',files:[]}});
  assert.equal(ui.db.customLedgerRecords[0].personId,'');assert.equal(ui.db.customLedgerRecords[0].householdId,'');
});
test('native import retains formatted IDs, stored numeric precision, real dates and rejects the entire invalid batch',async()=>{
  const ui=await fixture(),l=await ui.call('','POST',meta),book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([['姓名','金额','到期日'],['【必填】 姓名','【必填】 金额','【选填】 格式: YYYY-MM-DD'],['001234567890123456',1234.567,new Date(2026,9,30)]]);
  sheet.B3.z='"¥"#,##0.00';XLSX.utils.book_append_sheet(book,sheet,'导入模板');
  const parsed=await ui.a.parseLedgerImport({name:'数据.xlsx',arrayBuffer:async()=>XLSX.write(book,{type:'array',bookType:'xlsx'})},l);
  assert.equal(parsed.records.length,1);assert.equal(parsed.records[0].data.name,'001234567890123456');assert.equal(parsed.records[0].data.amount,1234.567);assert.equal(parsed.records[0].data.date,'2026-10-30');
  const before=ui.writes;await assert.rejects(ui.call('/'+l.id+'/records/batch','POST',{records:[parsed.records[0],{data:{name:'',amount:10}}]}),/第 2 条/);assert.equal(ui.writes,before);assert.equal(ui.db.customLedgerRecords,undefined);
  await ui.call('/'+l.id+'/records/batch','POST',{records:parsed.records});assert.equal(ui.db.customLedgerRecords.length,1);
});
test('reminders distinguish overdue, today, three-day expiry and handled state, and reject stale resolution',async()=>{
  const ui=await fixture(),l=await ui.call('','POST',meta),today=ui.a.ledgerToday(),d=new Date(today+'T12:00:00');d.setDate(d.getDate()-1);const old=require('node:util').format('%s-%s-%s',d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0'));
  const r=await ui.call('/'+l.id+'/records','POST',{data:{name:'项目',amount:10,date:old}});
  assert.equal(r.reminder.status,'overdue');assert.equal((await ui.call('/reminders/summary')).totalAttention,1);
  await ui.call('/'+l.id+'/records/'+r.id+'/reminder-resolution','POST',{recordVersion:r.version,dueDate:old,ruleVersion:1,handled:true});
  assert.equal((await ui.call('/'+l.id+'/records?reminderStatus=handled')).total,1);assert.equal((await ui.call('/reminders/summary')).totalAttention,0);
  const updated=await ui.call('/'+l.id+'/records/'+r.id);await ui.call('/'+l.id+'/records/'+r.id,'PATCH',{version:updated.version,data:{...updated.data,date:today}});
  assert.equal((await ui.call('/'+l.id+'/records/'+r.id)).reminder.status,'today');
  await assert.rejects(ui.call('/'+l.id+'/records/'+r.id+'/reminder-resolution','POST',{dueDate:old,ruleVersion:1,handled:true}),/日期或规则已变化/);
  const ledger=ui.db.customLedgers[0],row=ui.db.customLedgerRecords[0];assert.equal(ui.a.reminderFor(ledger,{...row,values:{...row.values,date:'2027-01-02'}},'2026-12-30').status,'expiring');
});
test('view-only members cannot mutate ledgers or process reminders; denied members never read the workspace',async()=>{
  const setup=await fixture(),l=await setup.call('','POST',meta),initial=setup.db;
  const view=await fixture({permissions:['view'],initial});assert.equal((await view.call('')).length,1);
  await assert.rejects(view.call('/'+l.id+'/records','POST',{data:{name:'项目',amount:1}}),/没有执行/);assert.equal(view.writes,0);
  const denied=await fixture({permissions:[]});await assert.rejects(denied.call(''),/查看权限/);assert.equal(denied.reads,0);
});
test('eight field types retain attachment arrays and workbook exports retain text and long names safely',async()=>{
  const ui=await fixture(),model=await import('../../src/renderer/foundation/custom-ledger-model.mjs');assert.equal(model.fieldTypes.length,8);
  const l=await ui.call('','POST',{...meta,name:'很长的台账名称'.repeat(10),fields:[...fields,{field_key:'resident',field_label:'关联居民',field_type:'person_link',show_in_list:1},{field_key:'photos',field_label:'现场图片',field_type:'image',show_in_list:1}]});
  const file={name:'附件.docx',relativePath:'community-file://document/?id=synthetic'},r=await ui.call('/'+l.id+'/records','POST',{data:{name:'=SUM(1,2)',amount:10,files:new Proxy([new Proxy(file,{})],{}),photos:[],resident:'居民'}});
  assert.deepEqual(r.data.files,[file]);ui.a.exportLedgerWorkbook(l,[r]);assert.equal(ui.downloads.length,1);assert.equal(ui.downloads[0].book.Sheets['台账'].A2.t,'s');
  assert.equal(ui.a.ledgerAttachmentUrl('https://untrusted.invalid/file'), '');assert.equal(ui.a.ledgerAttachmentUrl(file.relativePath),file.relativePath);
});
test('the copied Vue designer applies the original templates and the list renders through its original setup',async()=>{
  const manifest=require('../../../scripts/custom-ledger-reference-map.json'),runtime=fs.readFileSync(require.resolve('../../src/renderer/foundation/vendor/assets/foundation-runtime.mjs'),'utf8');
  for(const[name,mapped]of Object.entries(manifest.bindings))if(!manifest.localBindings.includes(name))assert.match(runtime,new RegExp(`\\b${mapped.replace(/[$]/g,'\\$&')}\\b`));
  const watchers=[],mounts=[],stores=new Map(),ref=value=>({value}),computed=value=>Object.defineProperty({},'value',typeof value==='function'?{get:value}:{get:value.get,set:value.set});
  const vnode=(type,props,children)=>({type,props:props||{},children}),bindings=new Proxy({B:ref,O:computed,na:v=>v,We:(source,cb)=>watchers.push(cb),fa:()=>({notify(){},confirm:async()=>true}),Kt:(c,attrs)=>Object.assign(c,Object.fromEntries(attrs)),kd:(id,setup)=>()=>{if(!stores.has(id))stores.set(id,new Proxy(setup(),{get:(obj,key)=>obj[key]&&Object.hasOwn(obj[key],'value')?obj[key].value:obj[key]}));return stores.get(id);},zt:f=>mounts.push(f),ka(){},ll:()=>({replace(){}}),zR:()=>({query:{}}),mg:()=>({}),x(){},ve:vnode,S:vnode,P:vnode,d:vnode,u:v=>v&&Object.hasOwn(v,'value')?v.value:v,I:f=>f,Pe:(items,f)=>items.map(f),fe:()=>null,X:(text)=>text,L:String,kt:f=>f,ne:v=>v,Is:v=>v,_t:v=>v},{get:(obj,key)=>obj[key]||String(key)});
  const source=fs.readFileSync(require.resolve('../../src/renderer/foundation/vendor/custom-ledger-297.mjs'),'utf8').replace(/^import[^\n]+\n/gm,'').replace('export {cUt as CustomLedgerReferenceView,_3 as useCustomLedgerReminders};','globalThis.designer=tzt;globalThis.rootView=cUt;globalThis.types=y7t;');
  const moduleMeta={...meta,id:'native-ledger',version:1};const context={bindings,PersonSearchAutocomplete:{},MobileUploadQrDialog:{},window:{XLSX},crypto:{randomUUID},request:async input=>input.path.endsWith('/reminders/summary')?{modules:[],totalAttention:0}:input.path.includes('/records')?{items:[],total:0}:input.path.endsWith('/native-ledger')?moduleMeta:[moduleMeta],canLedger:()=>true,archiveLedgerAttachment(){},archiveMobileLedgerAttachment(){},ledgerAttachmentUrl(){},openLedgerAttachment(){},downloadLedgerTemplate(){},exportLedgerWorkbook(){},parseLedgerImport(){},ledgerToday:()=> '2026-10-30',console,URL,URLSearchParams,Map,Set,Proxy,Date,setTimeout,clearTimeout};vm.createContext(context);vm.runInContext(source,context);
  assert.equal(context.types.length,8);assert.equal(typeof context.rootView.setup,'function');
  const emitted=[],render=context.designer.setup({modelValue:true,moduleMeta:null},{emit:(...args)=>emitted.push(args)});watchers.at(-1)(true);
  const tree=render({},[]);assert.equal(tree.props['data-testid'],'custom-module-designer-dialog');assert.equal(tree.props.title,'创建全新自定义台账模块');
  const content=tree.children.default(),flatten=nodes=>(Array.isArray(nodes)?nodes:[nodes]).flatMap(n=>n&&typeof n==='object'?[n,...(Array.isArray(n.children)?flatten(n.children):[])]:[]);assert.ok(content.length>0);
  const template=flatten(content).find(n=>n.props?.key==='医保缴费台账');assert.ok(template);template.props.onClick();
  const footer=flatten(render({},[]).children.footer()),save=footer.find(n=>n.props?.type==='primary');await save.props.onClick();
  assert.equal(emitted.at(-1)[0],'saved');assert.equal(emitted.at(-1)[1].payload.fields.length,22);
  const listRender=context.rootView.setup({});await mounts.at(-1)();const list=listRender({},[]);assert.equal(list.type,'section');assert.equal(list.props['data-testid'],'custom-modules-view');
});
