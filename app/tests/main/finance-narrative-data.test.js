'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { financeNarrativeData } = require('../../src/main/finance-narrative-data');

test('AI data uses yuan consistently including negative balances, categories, months and legacy records', () => {
  const report = { startDate: '2026-01-01', endDate: '2026-10-31',
    totals: { incomeCents: 154679854, expenseCents: 212570736, balanceCents: -57890882, incomeCount: 32, expenseCount: 132 },
    categories: [{ type: 'expense', category: '办公支出', amountCents: 12345, count: 1 }],
    months: [{ month: '2026-01', incomeCents: 12345, expenseCents: 56789 }], recordCount: 164,
    records: [{ amountCents: 12345 }, { amount: 67.89 }] };
  const data = financeNarrativeData(report);
  assert.equal(data.unit, '元');
  assert.equal(data.totals.income, '1546798.54');
  assert.equal(data.totals.balance, '-578908.82');
  assert.equal(data.categories[0].amount, '123.45');
  assert.equal(data.months[0].expense, '567.89');
  assert.equal(data.sample[1].amount, '67.89');
  assert.doesNotMatch(JSON.stringify(data), /Cents/);
  assert.equal(data.months.length, 1); // Do not fabricate unrecorded months.
  assert.equal(report.totals.incomeCents, 154679854);
});

test('59笔银行流水全部进入AI分析明细，长区间明确标注样本覆盖范围',()=>{
 const records=Array.from({length:59},(_,i)=>({recordType:'income',recordDate:'2026-07-01',summary:'原始摘要'+i,transactionInfo:'合成用途'+i,counterparty:'合成单位'+i,counterpartyAccount:'不应发送的账号',amountCents:100}));
 const report={startDate:'2026-05-01',endDate:'2026-07-31',totals:{incomeCents:5900,expenseCents:0,balanceCents:5900,incomeCount:59,expenseCount:0},categories:[],months:[],recordCount:59,records};
 const brief=financeNarrativeData(report);assert.equal(brief.sample.length,59);assert.equal(brief.sample[58].transactionInfo,'合成用途58');assert.equal(brief.detailCoverage.mode,'all');assert(!JSON.stringify(brief).includes('不应发送的账号'));
 const big=financeNarrativeData({...report,records:Array.from({length:6000},(_,i)=>records[i%59]),recordCount:6000});assert.equal(big.sample.length,200);assert.equal(big.detailCoverage.mode,'sample');assert.equal(big.detailCoverage.total,6000);
});
