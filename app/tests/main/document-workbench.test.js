'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {createEmptyDatabase} = require('../../src/main/empty-database');
const {DocumentDraftingService} = require('../../src/main/document-drafting-service');
const {DocumentExportService} = require('../../src/main/document-export-service');
const {buildDocumentContext} = require('../../src/main/document-context-builder');
const {review,clarify,classify} = require('../../src/shared/document-review');

function fixture(){
  let data=createEmptyDatabase(), now=1800000000000;
  const account={role:'main_account',id:'a'};
  const calls=[];
  const service=new DocumentDraftingService({
    databaseStore:{read:async()=>structuredClone(data),update:async fn=>{
      const draft=structuredClone(data),result=await fn(draft);data=draft;return {result:structuredClone(result)};
    }},
    now:()=>new Date(now++),getCurrentAccount:async()=>account,
    aiRouter:{onlineChat:async messages=>{
      calls.push(messages);
      const amount=calls.length===1?'100元':'200元';
      return {content:JSON.stringify({documentKind:'contract',templateId:'contract-free',fields:{title:'服务合同'+amount,amount},
        documentText:'合计'+amount+'。',assistantMessage:'已拟写'})};
    }}
  });
  return {account,service,calls};
}

test('AI suggestions retain reviewed amount and title until applied, and version restore rolls back both',async()=>{
  const {service}=fixture();
  const first=await service.converse({message:'起草服务合同100元',preferredKind:'contract'});
  const documentId=first.document.id;
  const second=await service.converse({documentId,message:'改为200元',reviewChanges:true,preferredKind:'contract'});
  assert.match(second.version.contentText,/200元/);
  assert.equal(second.document.currentVersionId,first.version.id);
  assert.equal(second.document.fieldSnapshot.amount,'100元');
  assert.equal(second.document.title,first.document.title);
  const {document}=await service.getDocument(documentId);
  assert.equal(document.conversationState.fields.amount,'100元');
  await assert.rejects(service.restoreVersion({documentId,versionId:second.version.id,expectedUpdatedAt:first.document.updatedAt}),/新修改/);
  await service.restoreVersion({documentId,versionId:second.version.id});
  assert.equal((await service.getDocument(documentId)).document.fieldSnapshot.amount,'200元');
  await service.restoreVersion({documentId,versionId:first.version.id});
  assert.equal((await service.getDocument(documentId)).document.fieldSnapshot.amount,'100元');
});

test('draft exports use latest unsnapshotted text, shared readers cannot read private input or unaccepted versions',async()=>{
  const {account,service}=fixture();
  const {document}=await service.createDraft({documentKind:'report',workspace:{input:'private'}});
  assert.equal(document.visibility,'private');
  const documentId=document.id;
  await service.saveVersion({documentId,contentHtml:'<p>旧稿</p>',contentText:'旧稿'});
  await service.saveDraft({documentId,visibility:'shared',contentHtml:'<p>最新正文</p>',pendingReferences:[{type:'material',text:'private'}]});
  const exporter=new DocumentExportService({documentDraftingService:service});
  assert.equal((await exporter.selectedVersion({documentId})).version.contentText,'最新正文');
  await assert.rejects(service.finalize(documentId),/最新正文/);
  await service.archive(documentId);
  assert.equal((await service.listDocuments({archived:true})).length,1);
  await service.archive(documentId,true);
  assert((await service.listDocuments({recent:true}))[0].updatedAt);
  account.id='b';
  const result=await service.getDocument(documentId);
  assert(result.document.readOnly);
  assert.equal(result.document.workspace,undefined);
  assert.equal(result.document.pendingReferences,undefined);
  assert.equal(result.versions.length,1);
  await assert.rejects(service.saveDraft({documentId,title:'x'}),/只有创建人/);
});

test('style-only extracts omit facts and financial references keep separate, owner-only accounts',async()=>{
  const ref={type:'material',mode:'style',name:'旧范文',text:'一、事项\n示例项目合计999元，日期2020年1月1日。\n特此报告。'};
  const ctx=buildDocumentContext({database:{},accountId:'a',template:{},selectedReferences:[ref]});
  assert.doesNotMatch(ctx.prompt,/999|示例项目|2020/);
  assert.match(ctx.prompt,/特此报告/);
  const {service,account}=fixture();
  account.role='member';
  for(const collection of ['propertyFinanceEntries','finances']){
    await assert.rejects(service.listBusinessSources({collection}),/主账号/);
  }
  await assert.rejects(service.listBusinessSources({collection:'communityMeetings'}),/无权/);
  assert.throws(()=>buildDocumentContext({database:{},template:{},selectedReferences:['finances','propertyFinanceEntries'].map(collection=>({type:'business',collection}))}),/分开引用/);
});

test('review flags invalid dates, missing details and conflicting totals before finalization', async()=>{
  assert.equal(classify('请起草一份保洁服务协议'),'contract');
  assert.equal(clarify('工作通知','report').length,0);
  assert(clarify('费用请示','report').length>0);
  assert(review('2026年2月29日','report').some(issue=>issue.block));
  assert(!review('2028年2月29日','report').length);
  const refs=[{type:'material',text:'共计1万元'}];
  assert.equal(review('合计10,000元','report',{},refs).length,0);
  assert(review('合计100元','report',{},refs).some(i=>i.label.includes('合计不同')));
  const {service}=fixture();
  const {document}=await service.createDraft({documentKind:'report'});
  await service.saveVersion({documentId:document.id,contentText:'【待补充】'});
  await assert.rejects(service.finalize(document.id),/未填写/);
});

test('dropped Excel supports multiple sheets and ignores hidden sheets, rejects paths and unsupported file bytes',async()=>{
  const XLSX=require('xlsx'),wb=XLSX.utils.book_new();
  for(const title of ['甲','乙','丙'])XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['资料'+title,100]]),title);
  XLSX.utils.book_set_sheet_visibility(wb,'丙',1);
  const service=new DocumentExportService({});
  const ref=await service.selectReference({name:'账单.xlsx',bytes:XLSX.write(wb,{type:'buffer',bookType:'xlsx'})});
  assert.match(ref.text,/资料甲/);assert.match(ref.text,/资料乙/);assert.doesNotMatch(ref.text,/资料丙/);
  await assert.rejects(service.selectReference({name:'file.txt',path:'/tmp/example'}),/不支持/);
  await assert.rejects(service.selectReference({name:'file.js',bytes:new Uint8Array(100)}),/不支持/);
});
