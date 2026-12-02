'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const XLSX=require('xlsx');
const {grid,headers}=require('../helpers/bank-statement.cjs');
const {parseFinanceGrid}=require('../../src/main/finance-excel-parser');
const {classifySummaries,signature}=require('../../src/main/finance-summary-classifier');
const {recognizeFinanceWorkbook}=require('../../src/main/finance-ai-recognition');
const {FinanceWorkbookService}=require('../../src/main/finance-workbook-service');
const {prepareFinanceImport}=require('../../src/main/finance-import-integrity');
const {FoundationBusinessService}=require('../../src/main/foundation-business-service');
const catalog=require('../../src/shared/finance-import-review').categories;

test('银行元信息明确排除但空摘要、空账户、相同流水号的交易均保留',()=>{
 const s=parseFinanceGrid(grid());assert.equal(s.headerRowNumber,7);assert.equal(s.rows.length,4);assert.equal(s.skipped.length,7);
 assert.deepEqual(s.rows.map(r=>r.sourceRowNumber),[8,9,10,11]);assert.equal(s.coverage.length,11);
 assert.equal(s.rows[2].amountCents,300000);assert(s.rows[2].issues.includes('请填写收支摘要'));
 assert.equal(s.rows[3].counterpartyAccount,'');assert.equal(s.rows[0].counterpartyAccount,'000012345678901234567890');assert.equal(s.rows[0].bankTransactionNo,s.rows[1].bankTransactionNo);
 const unknown=parseFinanceGrid([['无法确认的前置内容','123'],headers,['1','2026-01-01','','1','','1','合计转账','','','','']]);
 assert(unknown.rows.some(r=>r.sourceRowNumber===1));assert(unknown.rows.some(r=>r.sourceRowNumber===3));
 const repeat=parseFinanceGrid([...grid(),['总笔数:','4'],headers,['5','2026-07-01','','1','','4001','合计费用退回','','','','']]);assert.equal(repeat.rows.length,5);
});

test('相同转账摘要按交易信息分别分类，缓存不串用途，AI输入不含账号',async()=>{
 const rows=parseFinanceGrid(grid()).rows.slice(0,2);const result=await classifySummaries(rows,{});
 assert.notEqual(signature(rows[0]),signature(rows[1]));assert.equal(result.classified[0].result.category,'办公家具费');assert.notEqual(result.classified[0].result.category,result.classified[1].result.category);
 const row={recordType:'expense',summary:'转帐支取',transactionInfo:'合成专项服务',counterparty:'合成单位',counterpartyAccount:'000012345678901234567890'};
 const ai=await classifySummaries([row],{aiRouter:{chat:async({messages})=>{assert(!JSON.stringify(messages).includes(row.counterpartyAccount));const data=JSON.parse(messages[1].content);assert.equal(data[0].transactionInfo,row.transactionInfo);return {content:'[{"index":0,"confident":false}]'};}}});assert.equal(ai.classified[0].result.status,'uncertain');
});

test('已识别银行表无需模型重映射，分类失败也不改变原始交易或漏行',async()=>{
 const source=grid(),sheet=parseFinanceGrid(source),preview={fileName:'合成银行.xls',revision:0,grids:new Map([['银行',source]]),sheets:new Map([['银行',{...sheet,sheetName:'银行'}]])};
 const result=await recognizeFinanceWorkbook({workbookService:{getPreview:()=>preview},previewId:'x',sheetNames:['银行'],aiRouter:{chat:async({messages})=>{assert(!messages[0].content.includes('识别财务 Excel'));throw Error('合成断线');}}});
 assert.equal(result.sheets[0].rows.length,4);assert.equal(result.sheets[0].rows[2].summary,'');assert.equal(result.sheets[0].rows[2].amountCents,300000);assert.equal(result.sheets[0].rows[2].categoryClassificationStatus,'uncertain');
});

test('完整核对、入账、版本编辑与Excel再导出保留所有银行文本字段及历史资料',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'bank-roundtrip-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const input=path.join(root,'银行.xls'),output=path.join(root,'再导出.xlsx');
 const book=XLSX.utils.book_new();const sheet=XLSX.utils.aoa_to_sheet(grid());sheet['!merges']=[{s:{r:2,c:6},e:{r:3,c:6}}];XLSX.utils.book_append_sheet(book,sheet,'银行');XLSX.writeFile(book,input,{bookType:'biff8'});
 const svc=new FinanceWorkbookService({dialog:{showOpenDialog:async()=>({filePaths:[input]}),showSaveDialog:async()=>({filePath:output})}}),preview=await svc.select();const source=preview.sheets[0];
 const rows=source.rows.map(r=>({...r,summary:r.summary||'经人工核对：待说明收入',category:r.recordType==='income'?'其他收入':'其他支出',categorySource:'manual',manualFields:r.summary?[]:['summary'],balanceConfirmation:{reason:'已核对合成银行原表'}}));
 const review=require('../../src/shared/finance-import-review');review.review(rows,[],new Set(['银行']),catalog,[source]);
 // Confirm the first balance's explicitly reviewed opening anchor.
 for(const r of rows)if(r.sourceBalanceCheck&&!r.sourceBalanceCheck.accepted)r.balanceConfirmation={reason:'已核对合成银行原表',fingerprint:r.sourceBalanceCheck.fingerprint};
 review.review(rows,[],new Set(['银行']),catalog,[source]);
 const payload=prepareFinanceImport(svc,{previewId:preview.previewId,fileHash:preview.fileHash,fileName:preview.fileName,sheets:['银行'],batchId:'bank-test',reviewRows:rows,rows},[],catalog);
 let db={finances:[],financeRecords:[]};const service=new FoundationBusinessService({store:{read:async()=>structuredClone(db),update:async mutate=>{const draft=structuredClone(db),result=await mutate(draft);db=draft;return {result,data:draft};}},authorize:async()=>{}});
 const imported=await service.request({method:'POST',path:'/api/v3/finance-imports',body:payload});assert.equal(imported.ok,true,JSON.stringify(imported.error));assert.equal(imported.data.count,4);
 const first=db.finances[0];first.customHistory={zero:0,flag:false};
 const updated=await service.request({method:'PATCH',path:'/api/v3/finance-records/'+first.id,body:{baseVersion:require('../../src/main/foundation-data-model').revision(first),changes:{counterpartyAccount:'00009999888877776666',transactionInfo:'合成人工补充'}}});assert.equal(updated.ok,true,JSON.stringify(updated.error));assert.deepEqual(db.finances[0].customHistory,{zero:0,flag:false});
 await svc.export(db.finances);const exported=XLSX.readFile(output),records=XLSX.utils.sheet_to_json(exported.Sheets['财务收支']);assert.equal(records.length,4);assert.equal(records[0]['对方账号'],'00009999888877776666');assert.equal(records[0]['交易流水号'],'0000TEST001');assert.equal(records[0]['交易信息'],'合成人工补充');assert.equal(records[0]['对方户名'],'合成单位');assert.equal(records[0]['交易时间'],'16:18');
});

test('Excel数值格式的前导零保留；超精度数字账号必须人工核对后才能导入',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'bank-identifiers-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const file=path.join(root,'synthetic.xlsx'),book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet(grid());sheet.H8={t:'n',v:123,z:'000000'};sheet.H9={t:'n',v:12345678901234567890};XLSX.utils.book_append_sheet(book,sheet,'银行');XLSX.writeFile(book,file);
 const svc=new FinanceWorkbookService({dialog:{showOpenDialog:async()=>({filePaths:[file]})}}),result=(await svc.select()).sheets[0];assert.equal(result.rows[0].counterpartyAccount,'000123');
 const row=result.rows[1],{issuesOf}=require('../../src/shared/finance-import-review');assert(row.issues.some(issue=>issue.includes('丢失精度')));assert(issuesOf(row).some(issue=>issue.includes('丢失精度')));row.counterpartyAccount='000012345678901234567890';assert(!issuesOf(row).some(issue=>issue.includes('丢失精度')));
});
