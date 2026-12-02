'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const model=require('../../src/shared/contract-fee-model');
function fixture(){
 const root={};vm.runInNewContext(fs.readFileSync(require.resolve('../../src/renderer/js/contract-fee-views.js'),'utf8'),{window:root});
 const db={settings:{},disbursementCategories:[{id:'contract',code:'contract_fee',name:'承包费'},{id:'salary',code:'salary',name:'工资'}],personnel:[{id:'p',name:'后来改名',groupName:'新组',bankCard:'8888888888888888888'}],contractFeeDistributionPlans:[{id:'plan',projectId:'garden',projectName:'现在改过的项目名'}],disbursementBatches:[{id:'same',contractFeeDistributionBatchId:'source',status:'partial',year:'2026',title:'原发放表',categoryId:'contract',categoryName:'承包费',batchDate:'2026-01-01',metadataValues:{'contract-fee-allocation-scheme':'东一组按全组人口分配'},signers:{handler:'原经办人'},items:[{id:'a',personId:'p',name:'原姓名',householderName:'原户主',groupName:'东一组',amountCents:10000,bankCard:'0012345678901234567',quantity:'2',unitPrice:'50.00',paymentStatus:'paid',paidAt:'2026-01-02'},{id:'b',name:'待领',groupName:'东二组',amountCents:20000,paymentStatus:'failed'}]}],contractFeeDistributionBatches:[{id:'source',planId:'plan',year:'2026',status:'partial',projectName:'原大枣园',groups:[{groupName:'东一组',items:[{id:'a',amountCents:999999}]}]}],contractFeeBatches:[{id:'same',year:'2025',status:'completed',contractId:'pond',contractName:'旧鱼塘',completedAt:'2025-12-02',items:[{id:'old',name:'旧姓名',groupName:'西一组',finalAmountCents:5000}]}],fundsWorkbookProjects:[{id:'wb',name:'水稻补贴',year:'2026',category:'rice',status:'partial',entries:[{id:'e',amountCents:30000,values:{name:'原补贴户',businessGroupName:'西一组',bankCard:'1234567890001',quantity:3,unitPrice:100},attempts:[{status:'paid',amountCents:30000,date:'2026-01-03',bankCard:'000000001111'},{status:'returned',amountCents:10000,date:'2026-01-04',reason:'退回'}]}]}],disbursementRecycleBin:[]};
 const state={database:db,historyYear:'2026',historyCategory:'',historyStatus:'',historyProject:'',historyGroup:'',disbursementQuery:'',disbursementPageSize:20,historyPeoplePageSize:20,historyBatchId:'',historyDetailOpen:false,historyAccounts:new Set()};
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const views=root.createContractFeeViews({state,model,text:v=>String(v??'').trim(),escapeHtml:esc,money:n=>'¥'+model.centsToYuan(n),paymentLabels:{paid:'已发放',pending:'待发放',failed:'发放失败'},statusBadge:v=>v});
 return {root,db,state,views};
}
test('统一来源使用集合加编号定位，打印与清册只计一次，查询零写入',()=>{
 const h=fixture(),before=JSON.stringify(h.db),rows=h.root.FundsHistory.entries(h.db);
 assert.equal(rows.length,3);assert.equal(new Set(rows.map(r=>r.historyKey)).size,3);
 assert.equal(rows.find(r=>r.collection==='disbursementBatches').projectName,'原大枣园');
 assert.equal(h.root.FundsHistory.progress(rows.find(r=>r.collection==='disbursementBatches')).paidCents,10000);
 assert.equal(h.root.FundsHistory.progress(rows.find(r=>r.collection==='contractFeeBatches')).paidCents,5000);
 assert.equal(JSON.stringify(h.db),before);
});
test('同批多个组筛选只合计该组，按组重新计算状态，支持历年项目查看',()=>{
 const h=fixture();h.state.historyProject='contract:garden';h.state.historyGroup='东一组';
 let rows=h.views.filteredHistory();assert.equal(rows.length,1);assert.equal(rows[0].items.length,1);assert.equal(rows[0].historyStatus,'completed');assert.equal(h.root.FundsHistory.progress(rows[0]).totalCents,10000);
 h.state.historyGroup='东二组';rows=h.views.filteredHistory();assert.equal(rows[0].historyStatus,'pending');assert.equal(h.root.FundsHistory.progress(rows[0]).remainingCents,20000);
 h.state.historyYear='';h.state.historyProject='';h.state.historyGroup='';assert.equal(h.views.filteredHistory().length,3);
});
test('年度项目多次支付与银行退回按净额统计，已打印不等于实发',()=>{
 const h=fixture(),rows=h.root.FundsHistory.entries(h.db),wb=rows.find(r=>r.collection==='fundsWorkbookProjects');
 assert.equal(h.root.FundsHistory.progress(wb).paidCents,20000);assert.equal(wb.historyStatus,'partial');assert.equal(wb.printed,false);
 h.db.fundsWorkbookProjects[0].entries[0].attempts.push({status:'returned',amountCents:20000,date:'2026-01-05'});
 const returned=h.root.FundsHistory.entries(h.db).find(r=>r.id==='wb');assert.equal(returned.historyStatus,'pending');assert.equal(returned.items[0].paymentStatus,'returned');assert.equal(h.root.FundsHistory.progress(returned).paidCents,0);
 h.db.disbursementBatches.push({id:'printed',year:'2026',status:'printed',items:[{id:'pending',name:'未领',amountCents:100}]});
 assert.equal(h.root.FundsHistory.entries(h.db).find(r=>r.id==='printed').historyStatus,'pending');
});
test('历史不借用现居民资料，账户默认遮挡，分配方案经办人及次数保留',()=>{
 const h=fixture();h.state.historyBatchId='disbursementBatches:same';h.state.historyDetailOpen=true;
 let html=h.views.renderFundsHistory();assert.match(html,/原姓名/);assert.match(html,/原户主/);assert.match(html,/原经办人/);assert.match(html,/东一组按全组人口分配/);
 assert.doesNotMatch(html,/后来改名|8888888888888888888|0012345678901234567/);assert.match(html,/\*\*\*\* 4567/);
 h.state.historyAccounts.add('disbursementBatches:same|a');html=h.views.renderFundsHistory();assert.match(html,/0012345678901234567/);
 assert.doesNotMatch(html,/recycle-disbursement-batch" data-id="same"/);
});
test('测试/回收批次不借原清册重新出现，撤销记录单独有状态且不计实发',()=>{
 const h=fixture();h.db.disbursementBatches[0].isTest=true;
 assert.ok(!h.root.FundsHistory.entries(h.db).some(r=>r.id==='same'&&r.collection==='disbursementBatches'));
 assert.ok(!h.root.FundsHistory.entries(h.db).some(r=>r.id==='source'));
 h.db.disbursementBatches[0].isTest=false;h.db.contractFeeDistributionBatches[0].voidedAt='2026-02-01';
 const row=h.root.FundsHistory.entries(h.db).find(r=>r.historyKey==='disbursementBatches:same');assert.equal(row.historyStatus,'cancelled');assert.equal(h.root.FundsHistory.progress(row).paidCents,0);
 h.db.disbursementRecycleBin.push(h.db.disbursementBatches.shift());assert.ok(!h.root.FundsHistory.entries(h.db).some(r=>r.id==='source'));
});
