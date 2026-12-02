const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const XLSX=require('xlsx');
const model=()=>import('../../src/renderer/foundation/custom-ledger-model.mjs');

test('templates match inspected field counts and preserve IDs through renaming, ordering and removal',async()=>{
  const m=await model(),land=m.validateLedger(m.templateLedger('land')),medical=m.validateLedger(m.templateLedger('medical'));
  assert.equal(land.fields.length,18);assert.equal(medical.fields.length,22);
  const id=land.fields[0].id,values={[id]:'合成户主'},row={values};
  land.fields[0].label='承包户主';land.fields.reverse();assert.equal(m.exportGrid(land,[row])[1].at(-3),'合成户主');
  land.fields=land.fields.filter(f=>f.id!==id);assert.equal(row.values[id],'合成户主');
});
test('schema validation rejects duplicate names, reserved headings, invalid types and reminder targets',async()=>{
  const m=await model(),l=m.newLedger();l.name='台账';
  assert.throws(()=>m.validateLedger({...l,name:' '}),/名称/);
  assert.throws(()=>m.validateLedger(l,[{...l,id:'other'}]),/存在/);
  l.fields[1].label=l.fields[0].label;assert.throws(()=>m.validateLedger(l),/重复/);
  l.fields[1].label='登记人';assert.throws(()=>m.validateLedger(l),/系统列/);
  l.fields[1].label='状态';l.fields[0].width=-1;assert.throws(()=>m.validateLedger(l),/列宽/);
  l.fields[0].width=140;l.reminderEnabled=true;assert.throws(()=>m.validateLedger(l),/日期字段/);
  l.fields.push(m.newField('到期日期','date'));l.reminderFieldId=l.fields.at(-1).id;assert.equal(m.validateLedger(l).reminderEnabled,true);
});
test('record validation retains 18-digit IDs, zero amounts and removed option values only on existing records',async()=>{
  const m=await model(),f=[m.newField('身份证号码','text',{required:true}),m.newField('金额','number',{required:true}),m.newField('状态','select',{options:['是','否']}),m.newField('日期','date')],l={fields:f};
  const input={[f[0].id]:'001234567890123456',[f[1].id]:'0',[f[2].id]:'是',[f[3].id]:'2028-02-29'};
  const result=m.recordValues(l,input);assert.equal(result[f[0].id],input[f[0].id]);assert.equal(result[f[1].id],0);
  assert.throws(()=>m.recordValues(l,{...input,[f[1].id]:'Infinity'}),/有效数字/);
  assert.throws(()=>m.recordValues(l,{...input,[f[3].id]:'2027-02-29'}),/有效/);
  assert.throws(()=>m.recordValues(l,{...input,[f[2].id]:'旧选项'}),/下拉选项/);
  assert.equal(m.recordValues(l,{...input,[f[2].id]:'旧选项'},{allowLegacy:{[f[2].id]:'旧选项'}})[f[2].id],'旧选项');
});
test('search, exact select, inclusive date ranges and deletion remain isolated to the active ledger',async()=>{
  const m=await model(),l=m.newLedger();l.fields.push(m.newField('日期','date'));const [name,status,notes,date]=l.fields;
  const row=(id,n,s,d,extra={})=>({id,ledgerId:l.id,values:{[name.id]:n,[status.id]:s,[date.id]:d,[notes.id]:'隐藏词'},...extra});
  const rows=[row('1','张三','正常','2026-10-30'),row('2','张三','待处理','2026-10-31'),row('3','张三','正常','2026-10-30',{deletedAt:'now'}),row('4','张三','正常','2026-10-30',{ledgerId:'other'}),row('5','张三','正常','')];
  assert.deepEqual(m.filterRecords(l,rows,{query:'张',selects:{[status.id]:'正常'},dates:{[date.id]:{start:'2026-10-30',end:'2026-10-30'}}}).map(r=>r.id),['1']);
  assert.equal(m.filterRecords(l,rows,{query:'隐藏词'}).length,0);
});
test('reminders count each live record once for today through three days including month and year rollover',async()=>{
  const m=await model(),l=m.newLedger(),date=m.newField('到期','date');l.fields.push(date);l.reminderEnabled=true;l.reminderFieldId=date.id;
  const row=value=>({ledgerId:l.id,values:{[date.id]:value}});
  assert.equal(m.isDue(l,row('2027-01-02'),'2026-12-30'),true);
  for(const value of ['2026-12-29','2027-01-03','2026-02-30',''])assert.equal(m.isDue(l,row(value),'2026-12-30'),false);
  assert.equal(m.isDue(l,{...row('2027-01-02'),deletedAt:'now'},'2026-12-30'),false);
});
test('import previews report source row errors, reject repeated mappings, and block missing required fields',async()=>{
  const m=await model(),l=m.newLedger(),[name,status]=l.fields;
  const mapping={[name.id]:'项目',[status.id]:'状态'};
  const preview=m.importPreview(l,[{sourceRow:5,values:{项目:'测试',状态:'正常'}},{sourceRow:6,values:{项目:'',状态:'正常'}}],mapping);
  assert.equal(preview[0].error,'');assert.equal(preview[1].sourceRow,6);assert.match(preview[1].error,/名称/);
  assert.throws(()=>m.importPreview(l,[],{[name.id]:'项目',[status.id]:'项目'}),/重复匹配/);
  assert.throws(()=>m.importPreview(l,[],{}),/匹配/);
});
test('real XLSX/CSV imports retain textual IDs and zero, normalize date cells and allow choosing a title-offset header',async()=>{
  const m=await model(),book=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet([['合成台账标题'],['身份证号码','金额','日期'],['001234567890123456',0,new Date(2026,9,30)]]);
  XLSX.utils.book_append_sheet(book,sheet,'原表');
  const loaded=XLSX.read(XLSX.write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer',cellDates:false,cellNF:true,raw:true});
  const parsed=m.readImportSheet(XLSX,loaded,'原表',2);
  assert.equal(parsed.rows[0].values['身份证号码'],'001234567890123456');assert.equal(parsed.rows[0].values['金额'],'0');assert.equal(parsed.rows[0].values['日期'],'2026-10-30');assert.equal(parsed.rows[0].sourceRow,3);
  const csv=XLSX.read('身份证号码,金额\n001234567890123456,0',{type:'string',raw:true});
  assert.equal(m.readImportSheet(XLSX,csv,csv.SheetNames[0]).rows[0].values['身份证号码'],'001234567890123456');
  assert.throws(()=>m.readImportSheet(XLSX,loaded,'原表',0),/表头行/);
});
test('real XLSX export round-trips textual IDs and formula-like text without creating formulas',async()=>{
  const m=await model(),l=m.newLedger(),[name,status]=l.fields,book=XLSX.utils.book_new();
  const grid=m.exportGrid(l,[{values:{[name.id]:'=SUM(1,2)',[status.id]:'正常'},createdBy:'合成登记人',createdAt:'2026-10-30T00:00:00Z'}]);
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(grid),'台账');
  const loaded=XLSX.read(XLSX.write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});
  assert.equal(loaded.Sheets['台账'].A2.t,'s');assert.equal(loaded.Sheets['台账'].A2.v,'=SUM(1,2)');assert.equal(loaded.Sheets['台账'].A2.f,undefined);
});
test('formatted Excel amounts import their full numeric value while text fields retain leading zero formatting',async()=>{
  const m=await model(),book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([['编号','金额'],[123,1234.567],[456,0]]);
  sheet.A2.z='000000';sheet.A3.z='000000';sheet.B2.z='"¥"#,##0.00';sheet.B3.z='#,##0.00';
  XLSX.utils.book_append_sheet(book,sheet,'原表');
  const loaded=XLSX.read(XLSX.write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer',cellNF:true});
  const fields=[m.newField('编号'),m.newField('金额','number')],l={fields},parsed=m.readImportSheet(XLSX,loaded,'原表');
  const preview=m.importPreview(l,parsed.rows,Object.fromEntries(fields.map(f=>[f.id,f.label])));
  assert.equal(preview[0].error,'');assert.equal(preview[0].values[fields[0].id],'000123');assert.equal(preview[0].values[fields[1].id],1234.567);
  assert.equal(preview[1].values[fields[1].id],0);
  fields[0].required=true;assert.throws(()=>m.importPreview(l,[],{[fields[1].id]:'金额'}),/必填字段.*编号/);
});

async function fixture({deny=false,saveFails=false,initial,signedOut=false}={}) {
  const m=await model(),events={},results={innerHTML:''};let saved=initial||{personnel:[{id:'unrelated'}]},writes=0,reads=0;
  const document={visibilityState:'visible',body:{},activeElement:null,querySelectorAll:()=>[]};
  const host={innerHTML:'',classList:{add(){}},setAttribute(){},querySelectorAll:()=>[],querySelector:s=>s==='[data-results]'?results:null,addEventListener:(name,fn)=>events[name]=fn};
  const context={...m,crypto:{randomUUID},structuredClone,Date,console,queueMicrotask,setInterval:()=>0,setTimeout:()=>0,MutationObserver:class{observe(){}},document,window:{XLSX,communityFoundationApi:{readDb:async()=>{reads++;return structuredClone(saved);},writeDb:async db=>{writes++;if(saveFails){saveFails=false;throw Error('模拟保存失败');}saved=structuredClone(db);return{ok:true};}},api:{getLocalAuthStatus:async()=>signedOut?{authenticated:false}:({authenticated:true,account:{role:deny?'member':'unit_admin',id:'test',name:'测试账号',permissions:{}}})},showToast(){},communityConfirm:async()=>true}};
  vm.createContext(context);const source=fs.readFileSync(require.resolve('../fixtures/legacy-ledger/custom-ledger-workspace.mjs'),'utf8').replace(/^import[^\n]+\n/,'').replaceAll('export async function','async function').replaceAll('export function','function');
  vm.runInContext(source,context);await context.mountCustomLedgers(host);
  const settle=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
  const click=async(action,extra={})=>{events.click({target:{closest:()=>({dataset:{action,...extra},disabled:false})}});await settle();};
  const input=(dataset,value,type='text',checked=false)=>events.input({target:{dataset,value,type,checked,hasAttribute:()=>false}});
  const change=(dataset,value,type='select',checked=false)=>events.change({target:{dataset,value,type,checked,hasAttribute:()=>false}});
  return{host,results,click,input,change,events,settle,get saved(){return saved},get writes(){return writes},get reads(){return reads}};
}
test('workspace UI persists creation, record edits, recoverable deletion and restores without touching unrelated data',async()=>{
  const ui=await fixture();await ui.click('new');ui.input({ledgerProp:'name'},'测试台账');await ui.click('save-ledger');
  assert.equal(ui.saved.customLedgers.length,1);const l=ui.saved.customLedgers[0];
  await ui.click('new-record');ui.input({valueId:l.fields[0].id},'登记项目');ui.change({valueId:l.fields[1].id},'正常');await ui.click('save-record');
  assert.equal(ui.saved.customLedgerRecords.length,1);const id=ui.saved.customLedgerRecords[0].id;
  await ui.click('edit-record',{id});ui.input({valueId:l.fields[0].id},'修改项目');await ui.click('save-record');
  assert.equal(ui.saved.customLedgerRecords[0].values[l.fields[0].id],'修改项目');
  await ui.click('delete-record',{id});assert.ok(ui.saved.customLedgerRecords[0].deletedAt);
  await ui.click('record-trash');await ui.click('restore-record',{id});assert.equal(ui.saved.customLedgerRecords[0].deletedAt,null);
  await ui.click('close');await ui.click('configure');await ui.click('delete-ledger');assert.ok(ui.saved.customLedgers[0].deletedAt);
  await ui.click('trash');await ui.click('restore-ledger',{id:l.id});assert.equal(ui.saved.customLedgers[0].deletedAt,null);
  assert.deepEqual(ui.saved.personnel,[{id:'unrelated'}]);
});
test('UI preserves the draft after failed save and retries without creating duplicates',async()=>{
  const ui=await fixture({saveFails:true});await ui.click('new');ui.input({ledgerProp:'name'},'重试台账');await ui.click('save-ledger');
  assert.match(ui.host.innerHTML,/模拟保存失败/);assert.match(ui.host.innerHTML,/重试台账/);assert.equal(ui.saved.customLedgers,undefined);
  await ui.click('save-ledger');assert.equal(ui.saved.customLedgers.length,1);assert.equal(ui.writes,2);
});
test('UI imports a real workbook in one save, blocks invalid rows and retains source positions',async()=>{
  const m=await model(),l=m.newLedger();l.name='导入台账';const [name,status]=l.fields;
  const ui=await fixture({initial:{customLedgers:[l]}});await ui.click('import');
  const file=rows=>{const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([[name.label,status.label],...rows]),'原表');return{name:'合成数据.xlsx',arrayBuffer:async()=>XLSX.write(book,{type:'array',bookType:'xlsx'})};};
  const pick=async value=>{ui.events.change({target:{dataset:{},files:[value],hasAttribute:name=>name==='data-import-file'}});for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
  await pick(file([['项目1','正常'],['','正常']]));await ui.click('preview-import');await ui.click('confirm-import');assert.equal(ui.saved.customLedgerRecords,undefined);assert.match(ui.host.innerHTML,/修正导入错误/);
  await pick(file([['项目1','正常'],['项目2','待处理']]));await ui.click('preview-import');await ui.click('confirm-import');
  assert.equal(ui.saved.customLedgerRecords.length,2);assert.deepEqual(ui.saved.customLedgerRecords.map(r=>r.sourceRow),[2,3]);assert.equal(ui.writes,1);
});
test('members without workspace view permission never read custom ledger data',async()=>{
  const ui=await fixture({deny:true});assert.match(ui.host.textContent,/没有.*权限/);assert.equal(ui.writes,0);assert.equal(ui.reads,0);
});
test('signed-out pages never read ledger data',async()=>{
  const ui=await fixture({signedOut:true});assert.match(ui.host.textContent,/先登录/);assert.equal(ui.reads,0);
});
test('invalid header edits discard the previous import preview and block saving old rows',async()=>{
  const m=await model(),l=m.newLedger();l.name='表头测试';const ui=await fixture({initial:{customLedgers:[l]}});await ui.click('import');
  const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([l.fields.map(f=>f.label),['项目','正常','备注']]),'原表');
  ui.events.change({target:{dataset:{},files:[{name:'数据.xlsx',arrayBuffer:async()=>XLSX.write(book,{type:'array',bookType:'xlsx'})}],hasAttribute:name=>name==='data-import-file'}});
  await ui.settle();await ui.click('preview-import');assert.match(ui.host.innerHTML,/确认导入 1 条/);
  ui.events.change({target:{dataset:{},value:'99',hasAttribute:name=>name==='data-header-row'}});await ui.settle();
  assert.match(ui.host.innerHTML,/表头行号超出原表范围/);assert.doesNotMatch(ui.host.innerHTML,/确认导入 1 条/);
  await ui.click('confirm-import');assert.equal(ui.writes,0);
  ui.events.change({target:{dataset:{},value:'1',hasAttribute:name=>name==='data-header-row'}});await ui.settle();
  await ui.click('preview-import');await ui.click('confirm-import');assert.equal(ui.saved.customLedgerRecords.length,1);
});
test('new number fields start at zero and restoring a duplicate ledger name is rejected',async()=>{
  const m=await model(),l=m.newLedger();l.name='登记台账';const amount=m.newField('面积','number',{required:true});l.fields.push(amount);
  const removed={...structuredClone(l),id:'removed',deletedAt:'2026-10-29T00:00:00Z'};
  const ui=await fixture({initial:{customLedgers:[l,removed]}});await ui.click('new-record');
  ui.input({valueId:l.fields[0].id},'项目');ui.change({valueId:l.fields[1].id},'正常');await ui.click('save-record');
  assert.equal(ui.saved.customLedgerRecords[0].values[amount.id],0);
  await ui.click('trash');await ui.click('restore-ledger',{id:removed.id});assert.match(ui.host.innerHTML,/台账名称已存在/);assert.ok(ui.saved.customLedgers[1].deletedAt);
});
test('parked workspace merge retains concurrent data and rejects conflicting custom record edits',async()=>{
  const {mergeWorkspace}=require('../../src/main/foundation-workspace-service');
  const before={customLedgerRecords:[{id:'a',values:{name:'旧'}}],personnel:[{id:'p',name:'原'}]};
  const after=structuredClone(before);after.customLedgerRecords[0].values.name='本页';
  const current=structuredClone(before);current.personnel[0].name='另一页';current.customLedgerRecords.push({id:'b',values:{name:'新'}});
  const result=mergeWorkspace(before,after,current);assert.equal(result.personnel[0].name,'另一页');assert.equal(result.customLedgerRecords.length,2);
  current.customLedgerRecords[0].values.name='冲突';assert.throws(()=>mergeWorkspace(before,after,current),/已被其他页面修改/);
});
