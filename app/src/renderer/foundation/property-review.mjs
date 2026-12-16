// Read only. A repeated receipt can be a joint payment, so it is a lead, never a deduction.
export function reviewPropertyLedger({houses,items,rate}) {
  const rows=[], byHouse=new Map(), receipts=new Map(), addresses=new Map();
  function check(map,key,record,label){
    if (!key) return;
    const previous=map.get(key);
    if(previous) rows.push({record,label,related:previous});
    else map.set(key,record);
  }
  for (const bill of items) {
    if(bill.status==='待核对') rows.push({record:bill,label:'账单金额待核对'});
    check(byHouse,bill.propertyId,bill,'年度账单重复');
    for (const payment of bill.payments||[]) {
      const receipt=String(payment.receipt||'').trim();
      if(receipt) check(receipts,JSON.stringify([payment.companyId||'',receipt]),bill,'缴费凭据号重复');
    }
  }
  for (const house of houses) {
    if (!(Number(house.area)>0)) rows.push({record:house,label:'缺少有效建筑面积'});
    const address=[house.buildingName,house.unitName,house.roomNo].map(v=>String(v||'').trim());
    if(address[0]&&address[2]) check(addresses,JSON.stringify(address),house,'在册房号重复');
  }
  if(!rate && houses.some(h=>!byHouse.has(h.propertyId))) rows.unshift({label:'待出账房屋尚未设置费率'});
  return rows;
}
