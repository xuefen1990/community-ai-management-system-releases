'use strict';
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FundsPaymentAccounts=api;})(typeof globalThis==='undefined'?this:globalThis,function(){
  const text=v=>String(v??'').normalize('NFKC').trim(),card=v=>text(v).replace(/[\s-]/g,''),list=v=>Array.isArray(v)?v:[];
  const labels={subsidy:'补贴一卡通',minfeng:'江苏民丰农商行',both:'一卡通及民丰共用'};
  function purpose(business={}){
    if(typeof business==='string')business={category:business};
    const key=text(business.category||business.templateKey||business.code||business.key||business.collection);
    if(['farmland','straw','rice','subsidy','farmlandSubsidyLedgers','workbook-farmland','workbook-straw','workbook-rice'].includes(key))return 'subsidy';
    if(['salary','labor','contract','contract_fee','casual_labor','position_salary','public_service','custom'].includes(key))return 'minfeng';
    return /补贴|补助|一卡通/.test([key,business.categoryName,business.name].map(text).join(' '))?'subsidy':'minfeng';
  }
  function usages(account,person={}){
    if(['subsidy','minfeng','both'].includes(account?.paymentUsage))return account.paymentUsage==='both'?['subsidy','minfeng']:[account.paymentUsage];
    const found=new Set(),number=card(account?.cardNumber),source=text(account?.source);
    if(/farmland-subsidy|subsidy-import/.test(source)||/一卡通/.test(text(account?.label)))found.add('subsidy');
    if(/民丰/.test(text(account?.bankName)))found.add('minfeng');
    for(const row of list(person.farmlandSubsidyHistory))if(card(row.bankCard)===number&&number)found.add('subsidy');
    for(const row of list(person.disbursementHistory))if(card(row.bankCard)===number&&number)found.add(row.sourceType==='farmland_subsidy'?'subsidy':purpose(row));
    return [...found];
  }
  function accounts(person={}){
    const out=list(person.bankAccounts).filter(a=>card(a.cardNumber)).map(a=>({...a,cardNumber:card(a.cardNumber)}));
    const legacy=card(person.bank_card||person.bank_account||person.bankCard);
    if(legacy&&!out.some(a=>a.cardNumber===legacy))out.push({cardNumber:legacy,bankName:person.bank_name||person.bankName||'',isDefault:true,source:person.bankSource||''});
    return out.filter(a=>!['historical','disabled'].includes(a.status));
  }
  function select(person,business){
    const usage=purpose(business),eligible=accounts(person).filter(a=>usages(a,person).includes(usage));
    const selected=eligible.find(a=>a.isDefault)|| (eligible.length===1?eligible[0]:null);
    return {usage,label:labels[usage],account:selected||null,cardNumber:selected?.cardNumber||'',status:selected?'ready':eligible.length?'multiple':'missing',message:selected?'':eligible.length?`有多张${labels[usage]}账户，请确认本次收款卡`:`未登记${labels[usage]}账户，请补充`};
  }
  function remember(account,person,business){
    const usage=purpose(business),bank=text(account.bankName);
    // An explicitly named other bank remains a one-off account, never a
    // default Minfeng account merely because it appeared in a wage sheet.
    if(usage==='minfeng'&&bank&&/银行/.test(bank)&&!/民丰/.test(bank))return account;
    const all=new Set([...usages(account,person),usage]);account.paymentUsage=all.size>1?'both':[...all][0];return account;
  }
  return {purpose,usages,accounts,select,remember,labels};
});
