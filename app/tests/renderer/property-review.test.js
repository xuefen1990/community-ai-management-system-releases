'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
test('房号、费率、账单和凭据只提示复核，保留原始数据',async()=>{
  const {reviewPropertyLedger}=await import('../../src/renderer/foundation/property-review.mjs');
  const house={propertyId:'a',buildingName:'1栋',unitName:'一单元',roomNo:'101',area:'80'};
  const row={id:'bill',propertyId:'a',payments:[{companyId:'c',receipt:'p'}]};
  const ledger={rate:'',houses:[house,{...house,propertyId:'b',area:null}],items:[row,{...row,id:'b2',status:'待核对'}]};
  const copy=structuredClone(ledger);
  assert.deepEqual(reviewPropertyLedger(ledger).map(r=>r.label),['待出账房屋尚未设置费率','账单金额待核对','年度账单重复','缴费凭据号重复','缺少有效建筑面积','在册房号重复']);
  assert.deepEqual(ledger,copy);
  assert.deepEqual(reviewPropertyLedger({houses:[house],items:[row,{propertyId:'b',payments:[{companyId:'d',receipt:'p'}]}]}),[]);
});
