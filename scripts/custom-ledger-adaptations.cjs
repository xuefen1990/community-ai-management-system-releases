'use strict';
// Keep the imported Vue render functions and scope IDs. Adapt only storage,
// native file access, permissions, recovery wording and reliable import/export.
function once(source,before,after){if(source.split(before).length!==2)throw Error(`自定义台账适配锚点变化：${before.slice(0,90)}`);return source.replace(before,after);}
function replaceFunction(source,name,end,replacement){const start=source.indexOf(`async function ${name}(`),last=source.indexOf(end,start);if(start<0||last<0)throw Error(`自定义台账函数边界变化：${name}`);return source.slice(0,start)+replacement+source.slice(last);}
function adaptNode(name,source){
  if(name==='v7t')return 'async function v7t(file){return archiveLedgerAttachment(file)}';
  if(name==='Ad')return 'function Ad(path){return ledgerAttachmentUrl(path)}';
  if(name==='aH')return 'async function aH(module){return downloadLedgerTemplate(module)}';
  if(name==='C7t')return 'async function C7t(module,records=[]){return exportLedgerWorkbook(module,records)}';
  if(name==='G7t'){
    source=once(source,'let v="";','let v="",uploadSession=crypto.randomUUID();');
    source=once(source,'function S(){var V;','function S(){var V;uploadSession=crypto.randomUUID();');
    source=once(source,'new Date().toISOString().slice(0,10)','ledgerToday()');
    source=once(source,'_.value=V||"台账图片"','_.value=`${a.moduleMeta.id}:${uploadSession}:${R}`');
    source=once(source,'function F(R){if(!y.value||!R)return;','async function F(R){if(!y.value||!R||R.ownerType!=="自定义台账"||R.ownerKey!==_.value)return;try{R=await archiveMobileLedgerAttachment(R);}catch(error){s.notify({type:"error",message:error.message});return;}');
    source=once(source,'onUploaded:F,onFileUploaded:F,','onUploaded:F,');
    source=once(source,'function G(R){const V=Ad(R.relativePath||R.url);','function G(R){return openLedgerAttachment(R);const V=Ad(R.relativePath||R.url);');
    source=once(source,'n("saved",{isEdit:r.value,','n("saved",{isEdit:r.value,');
  }
  if(name==='SBt')source=once(source,'function f(h){const v=Ad(h.relativePath||h.url);','function f(h){return openLedgerAttachment(h);const v=Ad(h.relativePath||h.url);');
  if(name==='tzt'){
    source=source.replaceAll('彻底删除此模块','删除此模块').replaceAll('高危操作：确认删除模块','确认删除模块').replaceAll('确认彻底删除','确认删除');
    source=once(source,'彻底删除自定义模块将同步清空该模块下的所有历史台账记录与字段配置，数据一经清除将无法找回！','删除后该模块及记录会隐藏，可通过“已删除数据”恢复。');
    source=once(source,'const k=f.value.length+1,w=`field_${Date.now().toString(36).slice(-4)}`;','const k=f.value.length+1,w=`field_${crypto.randomUUID()}`;');
    source=once(source,'type:"danger",plain:"",onClick:x','type:"danger",plain:"",disabled:!canLedger("delete"),onClick:x');
  }
  if(name==='hzt'){
    source=replaceFunction(source,'D','async function T()',`async function D(file){S();i.value=file;try{const result=await parseLedgerImport(file,a.moduleMeta);m.value=result.records;h.value=result.fields;}catch(error){p.value=error.message;m.value=[];h.value=[];}}`);
    source=once(source,'if(m.value.length!==0){','if(m.value.length!==0&&!p.value){');
  }
  if(name==='dUt'){
    for(const[id,action]of [['btn-create-module','create'],['btn-config-module','update'],['btn-add-custom-record','create']])source=once(source,`"data-testid":"${id}",`,`"data-testid":"${id}",disabled:!canLedger("${action}"),`);
    source=once(source,'command:"import-excel"','command:"import-excel",disabled:!canLedger("create")');
    source=once(source,'onClick:Ne=>pe("edit",Ue)','disabled:!canLedger("update"),onClick:Ne=>pe("edit",Ue)');
    source=once(source,'onClick:Ne=>ge(Ue)','disabled:!canLedger("delete"),onClick:Ne=>ge(Ue)');
    source=once(source,'onClick:Ie[1]||(Ie[1]=qe=>ue("create"))','disabled:!canLedger("create"),onClick:Ie[1]||(Ie[1]=qe=>ue("create"))');
    source=source.replaceAll('删除后不可恢复。','可通过“已删除数据”恢复。').replaceAll('模块已彻底删除','模块已删除，可恢复');
  }
  if(name==='Z7t')source=once(source,'loading:l.value,"data-testid":','loading:l.value,disabled:!canLedger("update"),"data-testid":');
  if(name==='Mzt')source=source.replaceAll('删除后数据不可恢复。','可通过“已删除数据”恢复。');
  return source;
}
module.exports={adaptNode};
