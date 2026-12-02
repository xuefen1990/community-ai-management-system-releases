'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createEmptyDatabase}=require('../../src/main/empty-database');
const {DocumentDraftingService,sanitizeDocumentHtml}=require('../../src/main/document-drafting-service');
const {createDocxBuffer,printableHtml}=require('../../src/main/document-export-service');
function fixture(){let data=createEmptyDatabase(),id=0,time=0;return {get data(){return structuredClone(data)},service:new DocumentDraftingService({databaseStore:{read:async()=>structuredClone(data),update:async f=>{const result=await f(data);return {result:structuredClone(result)}}},getCurrentAccount:async()=>({id:'synthetic-owner'}),now:()=>new Date(1800000000000+time++),createId:p=>p+'-'+(++id)})};}
test('free workspace saves first input before generating and rejects a stale save without losing data',async()=>{
 const f=fixture(),created=await f.service.createDraft({documentKind:'contract',workspace:{input:'合成合同要求',messages:[]}});
 assert.equal(created.document.templateId,'contract-free');assert.equal(created.document.workspace.input,'合成合同要求');
 const saved=await f.service.saveDraft({documentId:created.document.id,expectedUpdatedAt:created.document.updatedAt,workspace:{input:'增加金额',messages:[{role:'user',content:'合成要求'}]}});
 await assert.rejects(f.service.saveDraft({documentId:created.document.id,expectedUpdatedAt:created.document.updatedAt,workspace:{input:'陈旧覆盖'}}),/已有新修改/);
 assert.equal((await f.service.getDocument(saved.id)).document.workspace.input,'增加金额');
});
test('report and contract defaults are independent and do not rewrite existing drafts',async()=>{
 const f=fixture(),old=await f.service.createDraft({documentKind:'report'});
 await f.service.saveLayoutDefaults({documentKind:'report',layout:{preset:'report',bodyFont:'kaiti',bodySize:15}});
 await f.service.saveLayoutDefaults({documentKind:'contract',layout:{preset:'contract',bodyFont:'songti',bodySize:12}});
 const report=await f.service.createDraft({documentKind:'report'}),contract=await f.service.createDraft({documentKind:'contract'});
 assert.equal(report.document.layout.bodyFont,'kaiti');assert.equal(contract.document.layout.bodyFont,'songti');assert.equal(contract.document.layout.preset,'contract');
 assert.equal((await f.service.getDocument(old.document.id)).document.layout.bodyFont,old.document.layout.bodyFont);
});
test('table structure, merged cells and order survive save and editable Word export',()=>{
 const html='<p>前文</p><table onclick="bad()"><tbody><tr><th colspan="2">表头</th></tr><tr><td rowspan="2">合成项目</td><td>100.00</td></tr><tr><td>200.00</td></tr></tbody></table><p>后文</p>';
 const safe=sanitizeDocumentHtml(html);assert(safe.includes('<table>'));assert(safe.includes('colspan="2"'));assert(safe.includes('rowspan="2"'));assert(!safe.includes('onclick'));
 const word=createDocxBuffer({title:'测试',contentHtml:safe}).toString('utf8');assert(word.includes('<w:tbl>'));assert(word.includes('<w:gridSpan w:val="2"/>'));assert(word.includes('<w:vMerge w:val="restart"/>'));assert(word.includes('<w:vMerge w:val="continue"/>'));
 assert(word.indexOf('前文')<word.indexOf('<w:tbl>'));assert(word.indexOf('后文')>word.indexOf('</w:tbl>'));
 const print=printableHtml({title:'测试',contentHtml:safe});assert(print.includes('<table>'));assert(print.includes('table-header-group'));assert(print.includes('合成项目'));
});
test('reference Word is read locally without modifying the source or using a model',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'synthetic-document-reference-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const file=path.join(directory,'合成参考.docx'),bytes=createDocxBuffer({title:'合成标题',contentText:'确定事实：金额100元。'});await fs.writeFile(file,bytes);
 const {DocumentExportService}=require('../../src/main/document-export-service');
 const service=new DocumentExportService({dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[file]})}});
 const result=await service.selectReference();assert.equal(result.name,'合成参考.docx');assert(result.text.includes('金额100元'));assert.deepEqual(await fs.readFile(file),bytes);
 const {buildDocumentContext}=require('../../src/main/document-context-builder');
 const context=buildDocumentContext({database:{},accountId:'u',template:{name:'自由报告',sections:[]},fields:{},selectedReferences:[{type:'material',name:result.name,text:result.text}]});assert(context.prompt.includes('金额100元'));assert.equal(context.references[0].sourceType,'material');
});
