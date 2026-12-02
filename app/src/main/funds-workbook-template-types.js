'use strict';
// Desktop host template transactions. No project, resident or payment mutations here.
const M=require('../shared/funds-workbook-model');
const Reuse=require('../shared/funds-workbook-reuse');
const {revision,fail}=require('./foundation-data-model');
const categories=new Set(['salary','farmland','straw','rice','labor','custom']);
function templates(db){const rows=new Map(M.defaults().map(t=>[t.id,t]));for(const t of M.list(db.fundsWorkbookTemplates))rows.set(t.id,t);return [...rows.values()].filter(t=>!t.deletedAt);}
function named(value){const name=M.text(value);if(!name||name.length>40||/[\r\n\0]/.test(name))throw Error('请填写1至40字的发放类型名称');return name;}
function summary(t){const value=M.copy(t);value.rosterCount=M.list(t.rosterSeed).length;value.templateRevision=revision(t);delete value.rosterSeed;delete value.sourceImports;return value;}
function find(db,id){const t=templates(db).find(t=>t.id===id);if(!t)fail('NOT_FOUND','发放类型不存在');return t;}
function validate(template,source){
 const next=M.template(template);M.validateFormula(next);
 if(!categories.has(next.category))throw Error('请选择工资、补贴、杂工或自定义款项类别');
 if(!next.sheets.length||next.sheets.length>30||new Set(next.sheets.map(s=>s.id)).size!==next.sheets.length)throw Error('请保留1至30张编号不重复的工作表');
 const references=new Set(M.list(source?.sheets).map(s=>s.sourceFileRef).filter(Boolean));
 for(const s of next.sheets){if(s.sourceFileRef&&!references.has(s.sourceFileRef))throw Error('模板原件来源不正确，请复制已有类型或重新导入');delete s.controls;delete s.controlReviews;}
 return next;
}
function mutate(db,body,{uuid,now}){
 const action=M.text(body.action),all=templates(db),current=all.find(t=>t.id===body.id),creating=action==='type-create';
 const signature=revision({action,id:body.id,sourceTemplateId:body.sourceTemplateId,sourceTemplateRevision:body.sourceTemplateRevision,template:body.template,includeRoster:body.includeRoster,name:body.name,active:body.active});
 if(current&&body.operationId&&current.lastTypeOperationId===body.operationId){if(current.lastTypeOperationSignature!==signature)throw Error('本次保存编号已用于其他修改，请重新打开');return {template:summary(current),templateRevision:revision(current),replayed:true};}
 if(!creating&&!current)fail('NOT_FOUND','该发放类型已不存在，请刷新');
 if(creating&&current)fail('VERSION_CONFLICT','该发放类型已保存，请刷新查看，避免重复创建');
 if(current&&body.templateRevision!==revision(current))fail('VERSION_CONFLICT','默认模板已被其他操作修改，请保留当前内容，重新打开核对');
 const source=creating&&body.sourceTemplateId?find(db,body.sourceTemplateId):current;
 if(creating&&source&&body.sourceTemplateRevision!==revision(source))fail('VERSION_CONFLICT','复制来源已变化，请重新选择类型');
 let next;
 if(action==='type-status'){
  if(typeof body.active!=='boolean')throw Error('请选择停用或恢复');next=M.copy(current);next.active=body.active;
 }else if(action==='type-rename')next={...M.copy(current),name:named(body.name)};
 else if(['type-create','type-save'].includes(action)){
  const name=named(body.template?.name),id=creating?M.text(body.id):current.id;
  if(!id||id.length>100||!/^[-\w]+$/.test(id))throw Error('发放类型编号不正确');
  next=validate({...body.template,id,name},source);
  // Whitelist original source facts. Client input cannot introduce residents, old payments or file references.
  delete next.deletedAt;delete next.rosterSeed;delete next.sourceImports;delete next.lastTypeOperationId;delete next.lastTypeOperationSignature;
  next.active=current?.active!==false;next.typeDefinition=true;next.builtIn=Boolean(current?.builtIn);
  next.sourceYear=source?.sourceYear;next.sourceProjectId=source?.sourceProjectId;
  next.sourceImports=M.copy(source?.sourceImports||[]);
  next.rosterSeed=body.includeRoster===false?[]:M.list(source?.rosterSeed).map(e=>Reuse.seedEntry(e,next,{projectId:source?.sourceProjectId}));
  const ids=new Set(next.rosterSeed.map(e=>e.id));for(const s of next.sheets)s.rowHeights=Object.fromEntries(Object.entries(s.rowHeights||{}).filter(([id])=>ids.has(id)));
 }else throw Error('未知发放类型操作');
 if(next.active!==false&&all.some(t=>t.id!==next.id&&t.active!==false&&t.category===next.category&&t.name===next.name))throw Error('本类别已有同名发放类型，请换一个名称');
 next.typeRevision=(Number(current?.typeRevision)||0)+1;next.updatedAt=now().toISOString();
 next.lastTypeOperationId=M.text(body.operationId)||uuid();next.lastTypeOperationSignature=signature;
 db.fundsWorkbookTemplates||=[];const index=db.fundsWorkbookTemplates.findIndex(t=>t.id===next.id);if(index<0)db.fundsWorkbookTemplates.push(next);else db.fundsWorkbookTemplates[index]=next;
 const nav=db.settings?.fundsNavigation?.businesses?.find(r=>r.key==='template:'+next.id);if(nav)nav.name=next.name;
 (db.operationLogs||=[]).push({id:uuid(),action:'发放类型：'+({ 'type-create':'新增','type-save':'保存默认模板','type-rename':'重命名','type-status':next.active===false?'停用':'恢复'})[action],templateId:next.id,createdAt:next.updatedAt});
 return {template:summary(next),templateRevision:revision(next)};
}
module.exports={templates,summary,find,validate,mutate};
