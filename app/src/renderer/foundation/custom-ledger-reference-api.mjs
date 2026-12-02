// Adapter for the imported v2.9.7 UI. All data stays in our signed local/LAN
// workspace; none of the reference application's API/auth code is executed.
import {uid,localDate,validateLedger,recordValues,optionsOf,filterRecords,validDate,readImportSheet} from './custom-ledger-model.mjs';
export const ledgerToday=localDate;
let permissions=[],identity='';
export const canLedger=action=>permissions.includes('view')&&permissions.includes(action);
export async function refreshLedgerAccess(){
  const status=await window.api.getLocalAuthStatus(),account=status.account;
  const next=status.authenticated&&account?JSON.stringify([account.id||account.phone,account.mainAccountId]):'';
  permissions=next?(account.role==='member'?account.permissions?.workspace||[]:['view','create','update','delete']):[];
  currentAccountName=account?.name||account?.phone||'本机账号';
  identity=next;return{status,identity,allowed:permissions.includes('view')};
}
function requireAccess(action){if(!canLedger(action))throw Error('当前账号没有执行此台账操作的权限');}
const live=db=>(db.customLedgers||[]).filter(l=>!l.deletedAt);
const version=row=>Number(row.version)||1;
export function toLedger(meta){return {...meta,id:meta.id||uid(),reminderEnabled:!!meta.reminderRule?.enabled,reminderFieldId:meta.reminderRule?.dateFieldKey||'',fields:(meta.fields||[]).map(f=>({...f,id:f.field_key,label:f.field_label,type:f.field_type,width:f.col_width||null,required:!!f.is_required,searchable:!!f.is_filterable,options:optionsOf(f.field_options)}))};}
export function toModule(ledger){return {...ledger,version:version(ledger),reminderRule:{enabled:!!ledger.reminderEnabled,dateFieldKey:ledger.reminderFieldId||'',version:ledger.reminderRuleVersion||1},fields:ledger.fields.map((f,i)=>({...f,field_key:f.id,field_label:f.label,field_type:f.type,col_width:f.width||0,is_required:f.required?1:0,is_filterable:f.searchable?1:0,field_options:optionsOf(f.options),show_in_list:f.show_in_list??1,sort_order:(i+1)*10}))};}
export function reminderFor(ledger,row,today=localDate()){
  if(!ledger.reminderEnabled)return null;
  const dueDate=row.values?.[ledger.reminderFieldId],ruleVersion=ledger.reminderRuleVersion||1;
  if(!validDate(dueDate))return{status:'invalid',attention:false,dueDate:dueDate||'',ruleVersion};
  const daysRemaining=(Date.parse(`${dueDate}T12:00:00Z`)-Date.parse(`${today}T12:00:00Z`))/86400000;
  const handled=row.reminderResolution?.handled&&row.reminderResolution.dueDate===dueDate&&row.reminderResolution.ruleVersion===ruleVersion;
  const status=handled?'handled':daysRemaining<0?'overdue':daysRemaining===0?'today':daysRemaining<=3?'expiring':'normal';
  return{status,dueDate,daysRemaining,ruleVersion,attention:['overdue','today','expiring'].includes(status)};
}
export function toRecord(ledger,row){return {...row,version:version(row),data:structuredClone(row.values),created_at:row.createdAt,created_by_name:row.createdBy||'',reminder:reminderFor(ledger,row)};}
function findLedger(db,id){const ledger=live(db).find(l=>l.id===id);if(!ledger)throw Error('台账不存在或已删除');return ledger;}
function findRecord(db,ledger,id){const row=(db.customLedgerRecords||[]).find(r=>r.ledgerId===ledger.id&&r.id===id&&!r.deletedAt);if(!row)throw Error('记录不存在或已删除');return row;}
function checkVersion(row,expected){if(expected!=null&&version(row)!==Number(expected))throw Error('记录已被其他页面修改，请刷新后再保存');}
function filtered(db,ledger,query){const filters=JSON.parse(query.get('filters')||'{}'),selects={},dates={};for(const f of ledger.fields){if(f.type==='date'&&Array.isArray(filters[f.id]))dates[f.id]={start:filters[f.id][0],end:filters[f.id][1]};else selects[f.id]=filters[f.id];}
  let rows=filterRecords(ledger,db.customLedgerRecords||[],{query:query.get('keyword')||'',selects,dates});const status=query.get('reminderStatus');if(status)rows=rows.filter(r=>{const reminder=reminderFor(ledger,r);return status==='attention'?reminder?.attention:reminder?.status===status;});
  return rows.sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
}
export function reminderSummary(db){const modules=live(db).map(l=>{const result={moduleId:l.id,attention:0,expiring:0,today:0,overdue:0,handled:0};for(const r of db.customLedgerRecords||[]){if(r.deletedAt||r.ledgerId!==l.id)continue;const info=reminderFor(l,r);if(info?.attention)result.attention++;if(info&&info.status in result)result[info.status]++;}return result;});return{modules,totalAttention:modules.reduce((n,m)=>n+m.attention,0),firstModuleId:modules.find(m=>m.attention)?.moduleId||'',today:localDate()};}
let writes=Promise.resolve();
async function transact(action,update){const session=identity;const pending=writes.catch(()=>{}).then(async()=>{await refreshLedgerAccess();if(!session||identity!==session)throw Error('账号已切换，请重新打开台账');requireAccess(action);const db=await window.communityFoundationApi.readDb(),result=await update(db);await window.communityFoundationApi.writeDb(db);window.dispatchEvent(new CustomEvent('custom-module-reminders-changed'));return result;});writes=pending;return pending;}
export async function request(input){
  const {allowed}=await refreshLedgerAccess();if(!allowed)throw Error('当前账号没有自定义台账查看权限');
  const {path,method='GET',body:rawBody={}}=typeof input==='string'?{path:input}:input;
  const body=JSON.parse(JSON.stringify(rawBody)); // Vue form values may contain nested reactive proxies.
  const url=new URL(path,'https://local.invalid'),parts=url.pathname.replace(/^\/api\/v3\/custom-modules\/?/,'').split('/').filter(Boolean).map(decodeURIComponent);
  if(!url.pathname.startsWith('/api/v3/custom-modules'))throw Error('台账接口路径不正确');
  if(method==='GET'){
    const db=await window.communityFoundationApi.readDb();
    if(parts[0]==='reminders'&&parts[1]==='summary')return reminderSummary(db);
    if(!parts.length)return live(db).map(toModule);
    const ledger=findLedger(db,parts[0]);if(parts.length===1)return toModule(ledger);
    if(parts[1]==='export-csv'){const rows=filtered(db,ledger,url.searchParams),grid=exportRows(toModule(ledger),rows.map(r=>toRecord(ledger,r)));const safe=grid.map(row=>row.map(v=>typeof v==='string'&&/^\s*[=+@-]/.test(v)?`'${v}`:v));return{csv:'\uFEFF'+window.XLSX.utils.sheet_to_csv(window.XLSX.utils.aoa_to_sheet(safe)),fileName:safeFilename(ledger.name)+'.csv'};}
    if(parts[1]==='records'){if(parts[2])return toRecord(ledger,findRecord(db,ledger,parts[2]));const rows=filtered(db,ledger,url.searchParams),limit=Math.max(1,Number(url.searchParams.get('limit'))||50),offset=Math.max(0,Number(url.searchParams.get('offset'))||0);return{items:rows.slice(offset,offset+limit).map(r=>toRecord(ledger,r)),total:rows.length};}
    throw Error('不支持的台账读取操作');
  }
  const action=method==='DELETE'||parts[2]==='batch-delete'?'delete':method==='POST'&&(!parts.length||parts.length===2||parts[2]==='batch')?'create':'update';
  return transact(action,db=>{
    const now=new Date().toISOString();
    if(!parts.length){const ledger=validateLedger(toLedger(body),live(db));ledger.createdAt=ledger.updatedAt=now;ledger.version=1;ledger.reminderRuleVersion=1;(db.customLedgers||=[]).push(ledger);return toModule(ledger);}
    const ledger=findLedger(db,parts[0]);
    if(parts.length===1){checkVersion(ledger,body.version);if(method==='DELETE'){ledger.deletedAt=now;ledger.version=version(ledger)+1;return{ok:true};}
      const next=validateLedger({...ledger,...toLedger({...body,id:ledger.id})},live(db));next.reminderRuleVersion=(ledger.reminderRuleVersion||1)+(next.reminderEnabled!==ledger.reminderEnabled||next.reminderFieldId!==ledger.reminderFieldId?1:0);next.version=version(ledger)+1;next.updatedAt=now;db.customLedgers[db.customLedgers.indexOf(ledger)]=next;return toModule(next);}
    if(parts[1]!=='records')throw Error('不支持的台账写入操作');
    const rows=db.customLedgerRecords||=[];
    if(parts.length===2||parts[2]==='batch'){
      const inputs=parts[2]==='batch'?body.records:[body];if(!Array.isArray(inputs)||!inputs.length)throw Error('没有可保存的记录');
      const additions=inputs.map((input,index)=>{try{return{id:uid(),ledgerId:ledger.id,values:recordValues(ledger,input.data||{}),personId:input.personId||input.data?._personId||'',householdId:input.householdId||input.data?._householdId||'',createdAt:now,updatedAt:now,createdBy:permissions.includes('create')?currentAccountName:'',version:1};}catch(error){throw Error(`第 ${index+1} 条：${error.message}`);}});
      for(const row of additions)rows.push(row);return parts[2]==='batch'?{insertedCount:additions.length}:toRecord(ledger,additions[0]);
    }
    if(parts[2]==='batch-delete'){const ids=new Set(body.ids||[]);let deletedCount=0;for(const row of rows)if(row.ledgerId===ledger.id&&!row.deletedAt&&ids.has(row.id)){row.deletedAt=now;row.version=version(row)+1;deletedCount++;}return{deletedCount};}
    const row=findRecord(db,ledger,parts[2]);checkVersion(row,body.recordVersion??body.version);
    if(parts[3]==='reminder-resolution'){const info=reminderFor(ledger,row);if(!info||body.dueDate!==info.dueDate||body.ruleVersion!==info.ruleVersion)throw Error('提醒日期或规则已变化，请刷新后处理');row.reminderResolution={handled:!!body.handled,dueDate:info.dueDate,ruleVersion:info.ruleVersion,handledAt:now};}
    else if(method==='DELETE')row.deletedAt=now;
    else{
      const incoming=body.data||{};
      row.values=recordValues(ledger,{...row.values,...incoming},{allowLegacy:row.values});
      for(const [property,key] of [['personId','_personId'],['householdId','_householdId']]){
        if(Object.hasOwn(body,property))row[property]=body[property]||'';
        else if(Object.hasOwn(incoming,key))row[property]=incoming[key]||'';
      }
    }
    row.version=version(row)+1;row.updatedAt=now;return toRecord(ledger,row);
  });
}
let currentAccountName='本机账号';
export async function initializeLedgerAccess(){const access=await refreshLedgerAccess();currentAccountName=access.status.account?.name||access.status.account?.phone||'本机账号';return access;}
const safeFilename=name=>String(name||'自定义台账').replace(/[\\/:*?"<>|]/g,'_');
function exportRows(module,rows){return [module.fields.map(f=>f.field_label).concat(['登记人','登记时间']),...rows.map(row=>module.fields.map(f=>{const value=row.data[f.field_key];return ['image','file'].includes(f.field_type)?(Array.isArray(value)?value:[]).map(a=>a.name||'附件').join('; '):value??'';}).concat([row.created_by_name||'',row.created_at||'']))];}
export function downloadLedgerTemplate(module){const book=window.XLSX.utils.book_new(),grid=[module.fields.map(f=>f.field_label),module.fields.map(f=>`${f.is_required?'【必填】':'【选填】'} ${f.field_type==='select'?'可填: '+optionsOf(f.field_options).join('/'):f.field_type==='date'?'格式: YYYY-MM-DD':f.field_label}`)];window.XLSX.utils.book_append_sheet(book,window.XLSX.utils.aoa_to_sheet(grid),'导入模板');window.XLSX.writeFile(book,safeFilename(module.name)+'_批量导入模板.xlsx');}
export function exportLedgerWorkbook(module,rows){const book=window.XLSX.utils.book_new(),sheet=window.XLSX.utils.aoa_to_sheet(exportRows(module,rows));sheet['!cols']=module.fields.map(f=>({wch:Math.max(14,(f.col_width||140)/8)}));window.XLSX.utils.book_append_sheet(book,sheet,'台账');window.XLSX.writeFile(book,safeFilename(module.name)+`_${localDate()}.xlsx`);}
export async function parseLedgerImport(file,module){
  if(!/\.(xlsx|xls|csv)$/i.test(file.name))throw Error('仅支持 .xlsx、.xls 或 .csv 表格文件');
  const xlsx=window.XLSX,book=xlsx.read(await file.arrayBuffer(),{type:'array',cellDates:false,cellNF:true,raw:true});
  const parsed=readImportSheet(xlsx,book,book.SheetNames[0]),ledger=toLedger(module),mapping={},matched=[];
  for(const field of ledger.fields){const original=parsed.headers.find(h=>h===field.label||h===field.id);if(original){mapping[field.id]=original;matched.push(module.fields.find(f=>f.field_key===field.id));}}
  if(!matched.length)throw Error('未匹配到台账字段，请使用当前台账的导入模板');
  const missing=ledger.fields.find(f=>f.required&&!mapping[f.id]);if(missing)throw Error(`缺少必填列“${missing.label}”`);
  const rows=parsed.rows.filter((r,i)=>!(i===0&&Object.values(r.values).some(v=>String(v).startsWith('【必填】')||String(v).startsWith('【选填】'))));
  if(!rows.length)throw Error('表格中没有有效数据行');
  const records=rows.map(row=>{const values={};for(const f of ledger.fields){if(!mapping[f.id])continue;const col=mapping[f.id];values[f.id]=(f.type==='number'?row.rawValues?.[col]:undefined)??row.values[col];}try{return{data:recordValues(ledger,values)};}catch(error){throw Error(`原表第 ${row.sourceRow} 行：${error.message}`);}});
  return{records,fields:matched};
}
export async function archiveLedgerAttachment(file){
  await refreshLedgerAccess();if(!canLedger('create')&&!canLedger('update'))throw Error('当前账号不能添加台账附件');
  const sourceFilePath=file.path||window.api.getPathForFile?.(file);if(!sourceFilePath)throw Error('无法获取本机文件，请重新选择文件');
  const result=await window.api.documentFileOperation({action:'archive',sourceFilePath,name:file.name,category:'自定义台账附件',links:[]});
  if(!result.success)throw Error(result.error||'附件归档失败');
  return{fileName:result.document.name,relativePath:`community-file://document/?id=${encodeURIComponent(result.document.id)}`,size:file.size||result.document.sizeBytes||0};
}
export async function archiveMobileLedgerAttachment(item){if(item.relativePath?.startsWith('community-file:'))return item;const saved=await archiveLedgerAttachment({path:item.tempPath||item.path,name:item.name||item.filename,size:item.size});return{...item,...saved,name:saved.fileName};}
export function ledgerAttachmentUrl(path){const text=String(path||'');if(text.startsWith('community-file://document/?id='))return text;return '';}
export async function openLedgerAttachment(item){const url=ledgerAttachmentUrl(item.relativePath||item.url);if(!url)throw Error('附件路径不可用');const id=new URL(url).searchParams.get('id'),result=await window.api.documentFileOperation({action:'open',documentId:id});if(!result.success)window.showToast?.(result.error||'附件打开失败','error');}
export async function deletedLedgerItems(){const access=await refreshLedgerAccess();if(!access.allowed)throw Error('没有台账查看权限');const db=await window.communityFoundationApi.readDb();return[...(db.customLedgers||[]).filter(l=>l.deletedAt).map(l=>({id:l.id,kind:'ledger',name:l.name})),...(db.customLedgerRecords||[]).filter(r=>r.deletedAt&&live(db).some(l=>l.id===r.ledgerId)).map(r=>({id:r.id,kind:'record',name:Object.values(r.values).filter(v=>typeof v==='string'||typeof v==='number').slice(0,3).join(' / ')}))];}
export async function restoreLedgerItem(item){return transact('update',db=>{if(item.kind==='ledger'){const l=(db.customLedgers||[]).find(l=>l.id===item.id&&l.deletedAt);if(!l)throw Error('台账不存在');validateLedger(l,live(db));l.deletedAt=null;l.version=version(l)+1;}else{const r=(db.customLedgerRecords||[]).find(r=>r.id===item.id&&r.deletedAt);if(!r)throw Error('记录不存在');findLedger(db,r.ledgerId);r.deletedAt=null;r.version=version(r)+1;}});}
