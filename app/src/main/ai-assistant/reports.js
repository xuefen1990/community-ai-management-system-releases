'use strict';

const {randomUUID}=require('node:crypto');

function stageReport(service,actor,conversationId,data) {
  const cache=service.agentReports ||= new Map();
  for (const [id,row] of cache) if (row.expires<=Date.now()) cache.delete(id);
  if (cache.size>=8) cache.delete(cache.keys().next().value);
  const id=randomUUID();
  cache.set(id,{actor:actor.key,conversationId,data,expires:Date.now()+900000});
  return id;
}

function scopedReport(service,actor,{id,conversationId}) {
  const item=service.agentReports?.get(id);
  if (!item||item.expires<=Date.now()||item.actor!==actor.key||item.conversationId!==conversationId)
    throw Error('预览已过期或账号已改变，请重新查询');
  return item;
}

async function checkRelationship(service,actor,value,item) {
  const {canRead,identity}=require('./agent');
  const allowed=who=>['personnel','certificate'].every(module=>canRead(who,{permission:{module}}));
  if (!allowed(actor) || !item.data.relationshipDraft) throw Error('没有审阅此证明的权限');
  const db=await service.databaseStore.read();
  const {left,right,relationshipDraft}=item.data;
  const names=[left,right].map(p=>p.groupName+' '+p.name).join(' 和 ');
  const check=service.answerResidentRelationshipQuestion(db,names+' 关系',[left.name,right.name]);
  const current=await identity(service);
  const draft=require('./relationship').draftFor(check?.data,db,relationshipDraft.date);
  const {isDeepStrictEqual}=require('node:util');
  if (current.key!==actor.key || !allowed(current) || scopedReport(service,current,value)!==item ||
      !isDeepStrictEqual(draft,relationshipDraft) || !isDeepStrictEqual(left,check?.data?.left) ||
      !isDeepStrictEqual(right,check?.data?.right))
    throw Error('档案、单位或账号已变化，请重新核对');
}

// The confirmed text, including its paragraph roles, is the only source for Word.
function proofParagraphs(draft, fields) {
  function field(key,label,limit,required=false) {
    const value=fields?.[key];
    if(typeof value!=='string'||value.length>limit||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value))
      throw Error('请检查'+label+'，限填'+limit+'个字的单行文字');
    if(required&&!value.trim())throw Error('请填写'+label);
    return value.trim();
  }
  const title=field('title','证明标题',20,true);
  const recipient=field('recipient','抬头',30).replace(/[：:]+$/u,'');
  const purpose=field('purpose','用途说明',100);
  const unit=field('unit','落款单位',30,true);
  const date=field('date','落款日期',10,true);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date) throw Error('请核对落款日期');
  const body=field('body','证明正文',400,true);
  if(body!==draft.concise && body!==draft.detailed)throw Error('正文与档案不一致，请重新核对姓名和关系');
  const [year,month,day]=date.split('-');
  return [
    ['title',title],['addressee',recipient?recipient+'：':''],['body',body],
    ['body',purpose],['closing',draft.closing],['signature',unit],['date',year+'年'+Number(month)+'月'+Number(day)+'日']
  ].filter(([,line])=>line);
}

async function confirmRelationship(service,actor,value) {
  const item=scopedReport(service,actor,value);
  await checkRelationship(service,actor,value,item);
  const paragraphs=proofParagraphs(item.data.relationshipDraft,value.fields);
  item.approval={token:randomUUID(),paragraphs};
  return structuredClone(item.approval);
}

async function exportReport(service,actor,value) {
  const {format}=value;
  const item=scopedReport(service,actor,value);
  const {propertyReport,summaryTable,dailyReport,relationshipDraft}=item.data;
  if (relationshipDraft) {
    if(format!=='docx'||!item.approval||item.approval.token!==value.token)
      throw Error('请先审阅并确认本次证明内容');
    await checkRelationship(service,actor,value,item);
    const approved=item.approval;
    if(!approved||approved.token!==value.token ||
       !require('node:util').isDeepStrictEqual(approved.paragraphs,proofParagraphs(relationshipDraft,value.fields)))
      throw Error('内容已修改，请重新确认');
    const {createDocxBuffer,safeFilename}=require('../document-export-service');
    const escape=line=>line.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const [[,title]]=approved.paragraphs;
    const contentHtml=approved.paragraphs.map(([role,line])=>'<p data-doc-role="'+role+'">'+escape(line)+'</p>').join('');
    const layout=require('../../shared/certificate-layout').normalize({titleBold:true});
    const bytes=createDocxBuffer({title,contentHtml,layout});
    delete item.approval;
    return {filename:safeFilename(title)+'（待签章）.docx',bytes};
  }
  if ((propertyReport||dailyReport)&&!actor.owner) throw Error('仅主账号可以导出该表');
  if (format==='docx' && propertyReport?.draft) {
    const {createDocxBuffer}=require('../document-export-service');
    const [title,...lines]=propertyReport.draft.split('\n');
    return {filename:'物业缴费提醒（草稿）.docx',bytes:createDocxBuffer({title,contentText:lines.join('\n')})};
  }
  if (format!=='xlsx') throw Error('没有此格式的可用文件');
  const XLSX=require('xlsx');
  const book=XLSX.utils.book_new();
  let rows,filename;
  if (propertyReport) {
    rows=[[propertyReport.heading,propertyReport.label],['楼栋','单元','房号','应缴（元）','实缴（元）','欠缴（元）'],
      ...propertyReport.rows.map(row=>row.map((v,index)=>index<3?String(v??''):Number.isSafeInteger(v)?v/100:'待核对'))];
    filename='物业缴费核对表.xlsx';
  } else {
    rows=dailyReport?[['检查项','待核对数量'],...dailyReport]:[['办理步骤','查询摘要'],...summaryTable];
    filename=dailyReport?'巡查简报.xlsx':'查询摘要.xlsx';
  }
  const sheet=XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols']=(propertyReport?[32,22,16,18,18,18]:[30,90]).map(wch=>({wch}));
  XLSX.utils.book_append_sheet(book,sheet,'核对结果');
  return {filename,bytes:XLSX.write(book,{bookType:'xlsx',type:'buffer'})};
}
module.exports={stageReport,confirmRelationship,exportReport};
