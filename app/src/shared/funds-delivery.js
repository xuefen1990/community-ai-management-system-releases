'use strict';

// Shared by the preview and the authorized desktop export. Only explicit columns leave the ledger.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./funds-workbook-model'));
  else root.FundsDelivery=factory(root.FundsWorkbookModel);
})(globalThis,function(M){
  const {text,paid,list}=M;
  const clean=v=>text(v).replace(/[\s-]/g,'');
  const labels={summary:'项目汇总',recipients:'收款人汇总',detail:'内部明细',bank:'银行待发清单',sign:'签领表',public:'公示表',
    exceptions:'异常清单',retry:'补发清单',statement:'发放核对表',feedback:'回单填写模板',archive:'内部归档包'};
  const archiveKinds=['summary','recipients','detail','sign','public','exceptions','statement'];
  const resultNames={paid:'已发放',partial:'部分发放',pending:'待发放',returned:'退回',failed:'失败'};
  const fields=['项目编号','明细编号','姓名','银行卡号','金额','发放结果','交易流水号','交易日期','原因','原交易流水号'];
  const masked=name=>name?name.slice(0,1)+'＊'.repeat(Math.max(1,name.length-1)):'';
  function material(p,kind,preview=false){
    const bank=['bank','retry','feedback'].includes(kind);
    if(bank&&(!p.snapshots.length||p.snapshots.at(-1).paymentChannel==='offline'))throw Error('请先完成银行代发名单核对');
    const title=labels[kind],rows=[],groups=new Map();
    if(!Object.hasOwn(labels,kind))throw Error('没有此材料');
    if(kind==='archive')return {title,headers:['文件','说明'],rows:[
      ...archiveKinds.map(k=>[labels[k]+'.xlsx','本项目当前版本']),
      ['归档说明.txt','版本、来源及操作时间，不包含银行代发表或原始附件']]};
    const headers={
      recipients:['收款人','卡尾号','明细笔数','应发金额','净实发','待发余额','内部明细序号'],
      summary:['业务组','明细数','应发金额','净实发','待发余额'],
      detail:['姓名','业务组','计发数量','计发标准','应发金额','净实发','待发余额','卡尾号','办理状态'],
      bank:['项目编号','明细编号','姓名','银行卡号','开户行','金额'],
      retry:['项目编号','明细编号','姓名','银行卡号','开户行','金额'],
      sign:['序号','姓名','业务组','应发金额','签收金额','签字','日期'],
      public:['序号','姓名（脱敏）','应发金额','净实发'],
      exceptions:['姓名','业务组','待发余额','原因'],
      statement:['姓名','日期','卡尾号','交易流水号','结果','收付金额','说明'],feedback:fields,
    }[kind];
    for(const [index,e] of p.entries.entries()){
      const v=e.values,name=text(v.recipientName||v.name),group=text(v.businessGroupName),card=clean(v.bankCard);
      const net=paid(e),left=e.amountCents-net,last=list(e.attempts).at(-1);
      const failed=left>0&&['returned','failed'].includes(last?.status);
      if(kind==='recipients'){
        // Only merge identical, linked payees. Keep one bank row per source for reconciliation.
        const key=JSON.stringify([e.personId||e.id,name,card]);
        const item=groups.get(key)||[name,card.slice(-4),0,0,0,0,[]];
        item[2]++;item[3]+=e.amountCents;item[4]+=net;item[5]+=left;item[6].push(index+1);
        groups.set(key,item);
      }else if(kind==='summary'){
        const item=groups.get(group)||[group||'未分组',0,0,0,0];
        item[1]++;item[2]+=e.amountCents;item[3]+=net;item[4]+=left;groups.set(group,item);
      }else if(kind==='detail')rows.push([name,group,text(v[p.template.formula.quantity||'quantity']),text(v[p.template.formula.price||'unitPrice']),e.amountCents/100,net/100,left/100,card.slice(-4),resultNames[M.paymentStatus(e)]]);
      else if(kind==='public')rows.push([rows.length+1,masked(name),e.amountCents/100,net/100]);
      else if(kind==='sign')rows.push([rows.length+1,name,group,e.amountCents/100,'','','']);
      else if(kind==='statement')for(const a of e.attempts)rows.push([name,text(a.date),clean(a.bankCard).slice(-4),text(a.bankTransactionId),resultNames[a.status],(a.status==='returned'?-1:1)*a.amountCents/100,text(a.reason)]);
      else if(kind==='exceptions'){
        if(!card||failed||!e.personId)rows.push([name,group,left/100,[!card&&'缺卡',!e.personId&&'未关联档案',failed&&resultNames[last.status]].filter(Boolean).join('、')]);
      }else if(bank&&left>0&&(kind!=='retry'||failed)){
        if(!card||!e.personId)throw Error('存在未关联档案或缺失卡号，请先核对');
        if(!/^\d+$/.test(card))throw Error('待发名单存在掩码或非数字账号，请核对完整卡号');
        const base=[p.id,e.id,name,preview?'**** '+card.slice(-4):card];
        rows.push(kind==='feedback'?[...base,left/100,'','','','','']:[...base,text(v.bankName),left/100]);
      }
    }
    if(kind==='summary')for(const [group,n,total,net,balance] of groups.values())rows.push([group,n,total/100,net/100,balance/100]);
    if(kind==='recipients')for(const [name,tail,n,total,net,left,refs] of groups.values())rows.push([name,tail,n,total/100,net/100,left/100,refs.join('、')]);
    return {title,headers,rows};
  }

    const aliases=[['项目编号','批次编号'],['明细编号','明细号'],['姓名','收款人','户名'],['银行卡号','收款账号','卡号'],
      ['金额','实发金额','交易金额','金额（元）'],['发放结果','状态','交易状态'],['交易流水号','流水号','交易号'],
      ['交易日期','日期','发放日期'],['原因','备注','失败原因'],['原交易流水号','原流水号']];
  function receiptMapping(grid,index){
    if(index===undefined){
      index=0;
      let best=-1;
      for(const [i,row] of grid.entries()){
        const score=aliases.filter(group=>row.some(v=>group.includes(text(v)))).length;
        if(score>best){best=score;index=i;}
        if(score===aliases.length)break;
      }
    }
    if(!Number.isInteger(index)||!grid[index])throw Error('请选择有效表头行');
    const columns=aliases.map(group=>{
      const found=grid[index].map((v,i)=>group.includes(text(v))?i:-1).filter(i=>i>=0);
      return found.length===1?found[0]:found.length>1?-2:-1;
    });
    return {index,columns};
  }
  // Do not infer payment from a blank status, a name alone or a rounded/masked card.
  function receiptPreview(p,grid,mapping=receiptMapping(grid)){
    if(!p.snapshots.length||p.snapshots.at(-1).paymentChannel==='offline')throw Error('请先确认银行代发项目');
    const {index,columns}=mapping;
    const header=receiptMapping(grid,index);
    if(columns.length!==fields.length||columns.some(c=>!Number.isInteger(c)||c>=grid[index].length||c< -1))
      throw Error('请核对重复或无效的回单表头，逐项选择对应列');
    if(columns.slice(2,8).includes(-1))throw Error('请映射姓名、银行卡号、金额、发放结果、交易流水号和交易日期');
    const active=columns.filter(c=>c>=0);
    if(new Set(active).size!==active.length)throw Error('同一列不能映射到多个字段');
    for(const i of [0,1])if(header.columns[i]!==-1&&columns[i]===-1)throw Error('请保留表中的'+fields[i]+'用于核对');
    const seen=new Set(p.entries.flatMap(e=>e.attempts.map(a=>a.bankTransactionId).filter(Boolean)));
    const matches=new Map(),byId=new Map(p.entries.map(e=>[e.id,e]));
    for(const e of p.entries){
      const k=JSON.stringify([text(e.values.recipientName||e.values.name),clean(e.values.bankCard)]);
      if(!matches.has(k))matches.set(k,[]);
      matches.get(k).push(e);
    }
    const rows=[];
    for(let i=index+1;i<grid.length;i++){
      const cells=grid[i];
      if(!cells.some(v=>text(v)))continue;
      const [projectId,id,name,rawCard,money,statusText,tx,dateText,reason,original]=columns.map(c=>text(cells[c]));
      const status=new Map([['成功','paid'],['已发放','paid'],['失败','failed'],['退回','returned'],['银行退回','returned']]).get(statusText);
      const date=dateText.replace(/^(\d{4})[\/.年-](\d{1,2})[\/.月-](\d{1,2})日?$/,(_,y,m,d)=>[y,m.padStart(2,'0'),d.padStart(2,'0')].join('-'));
      const card=clean(rawCard);
      const row={line:i+1,name,statusText,tx,amount:money};
      rows.push(row);
      try{
        if(projectId&&projectId!==p.id)throw Error('项目编号不符');
        if(!status||!tx||/^\d+(?:\.\d+)?e[+-]?\d+$/i.test(tx)||!name||!/^\d+$/.test(card)||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw Error('结果、流水号、日期或完整账号无效');
        if(seen.has(tx))throw Error('流水已登记');
        if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(money)||M.cents(money)<=0)throw Error('金额无效');
        const candidates=id?[byId.get(id)].filter(Boolean):matches.get(JSON.stringify([name,card]))||[];
        if(candidates.length!==1)throw Error('未匹配或同户多笔，请填写明细编号');
        const entry=candidates[0],v=entry.values;
        if(text(v.recipientName||v.name)!==name)throw Error('姓名不符');
        const originalPayment=status==='returned'&&original?M.refundablePayments(entry).find(a=>a.bankTransactionId===original):null;
        if(status==='returned'&&!originalPayment)throw Error('未匹配原交易流水号');
        if(card!==clean(originalPayment?originalPayment.bankCard:v.bankCard))throw Error('收款账号不符');
        if(status!=='paid'&&!reason)throw Error('缺少反馈原因');
        if(status==='returned'?M.cents(money)>originalPayment.remainingCents:M.cents(money)!==entry.amountCents-paid(entry))throw Error('金额不符，请人工核对');
        row.item={entryId:entry.id,status,amount:money,date,reason,bankTransactionId:tx,
          ...(originalPayment?{originalPaymentId:originalPayment.id}:{})};
      }catch(error){row.issue=error.message;}
    }
    for(const key of ['tx','entryId']){
      const count=new Map(),get=r=>key==='tx'?r.tx:r.item?.entryId;
      for(const r of rows)if(get(r))count.set(get(r),(count.get(get(r))||0)+1);
      for(const r of rows)if(count.get(get(r))>1)r.issue='同一流水或明细重复，请拆分核实';
    }
    return {rows,items:rows.filter(r=>!r.issue).map(r=>r.item)};
  }
  return {material,labels,archiveKinds,fields,receiptMapping,receiptPreview};
});
