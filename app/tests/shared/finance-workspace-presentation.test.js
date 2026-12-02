'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),model=require('../../src/shared/finance-workspace-presentation');
test('列偏好保留基础字段，限制宽度，兼容损坏与未知配置',()=>{
 const p=model.preferences({visible:['serial','made-up'],widths:{date:300,summary:999,serial:-1},pageSize:10});assert.equal(p.pageSize,10);assert(p.visible.includes('summary'));assert(p.visible.includes('amount'));assert(!p.visible.includes('made-up'));assert(!p.visible.includes('category'));assert.equal(p.widths.date,108);assert.equal(p.widths.summary,480);assert.equal(p.widths.serial,80);assert.equal(model.preferences(null).visible.length,12);assert.equal(model.preferences({pageSize:3}).pageSize,20);
});
test('金额与科目/户名/核对/批次筛选组合，零与边界值准确，错误范围明确报错',()=>{
 const rows=[{category:'水费',counterparty:'测试甲',amountCents:0,balanceStatus:'matched',importBatchId:'a'},{category:'水费',counterparty:'测试乙',amountCents:12345,balanceStatus:'mismatch',importBatchId:'a'},{category:'电费',counterparty:'测试乙',amountCents:12346,balanceStatus:'no-source',importBatchId:'b'}];
 assert.equal(model.filterRecords(rows,{minimum:'0',maximum:'0'}).rows.length,1);assert.deepEqual(model.filterRecords(rows,{category:'水费',counterparty:'乙',minimum:'123.45',maximum:'123.45',balanceStatus:'pending',batchId:'a'}).rows,[rows[1]]);assert.equal(model.filterRecords(rows,{minimum:'1e3'}).rows.length,0);assert.match(model.filterRecords(rows,{minimum:'1e3'}).error,/两位小数/);assert.match(model.filterRecords(rows,{minimum:'2',maximum:'1'}).error,/最低金额/);assert.equal(model.filterRecords(rows,{balanceStatus:'no-source'}).rows[0],rows[2]);
});
test('分类只展示保存的来源与理由，未知历史不编造依据或准确率',()=>{
 assert.equal(model.classification({categorySource:'ai',categoryClassificationReason:'依据附言明确用途'}).description,'依据附言明确用途');assert.equal(model.classification({categorySource:'manual'}).label,'人工指定');assert.equal(model.classification({categorySource:'manual',categoryClassificationReason:'旧 AI 理由'}).description,'由经办人指定或修改科目');assert.equal(model.classification({}).label,'历史未记录');assert.match(model.classification({}).description,/未保留/);assert(!JSON.stringify(model.classification({categorySource:'ai'})).includes('%'));
});
test('批次依据保留原表行和跳过说明；缺失历史为空',()=>{
 const rows=model.batchAudit({sourceAudit:{decisions:[{key:'7%E6%9C%88:9',status:'existing',reason:'已经入账'},{key:'7%E6%9C%88:10',status:'non-business',reason:'手工核对排除'}],coverage:[{sheetName:'7月',nonBusiness:[{sourceRowNumber:1,reason:'银行标题'}]}]}});assert.equal(rows.length,3);assert.equal(rows[0].position,'7月 / 第 9 行');assert.equal(rows[0].status,'已入账跳过');assert.equal(rows[2].reason,'银行标题');assert.deepEqual(model.batchAudit({}),[]);
});
