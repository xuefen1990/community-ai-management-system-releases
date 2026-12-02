'use strict';
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./chinese-identity-card'):root.CommunityIdentityCard);if(typeof module==='object'&&module.exports)module.exports=api;else root.FundsResidentIdentity=api;})(typeof globalThis==='undefined'?this:globalThis,function(Identity){
 const text=v=>String(v??'').normalize('NFKC').trim(),card=v=>text(v).replace(/[\s-]/g,''),name=p=>text(p?.name||p?.person_name||p?.resident_name),identity=p=>Identity.normalize(p?.id_card||p?.idCard),id=p=>text(p?.id||p?.personId||identity(p));
 const groups=p=>new Set([p?.registeredGroup,p?.registered_group,p?.village_group,p?.villageGroup,p?.villageGroupName,p?.group,p?.group_name,p?.groupName,p?.businessGroupName,...(p?.fundsSourceGroups||[])].map(text).filter(Boolean));
 const accounts=p=>new Set([p?.bank_card,p?.bank_account,p?.bankCard,...(p?.bankAccounts||[]).filter(a=>!['historical','disabled'].includes(a.status)).map(a=>a.cardNumber)].map(card).filter(Boolean));
 const groupKey=v=>text(v).replace(/\s/g,'').replace(/(?:村民|居民)小组$/,'组').replace(/[一二三四五六七八九十]+/g,s=>{const digits='零一二三四五六七八九';if(s==='十')return '10';if(s.includes('十')){const [a,b]=s.split('十');return String((a?digits.indexOf(a):1)*10+(b?digits.indexOf(b):0));}return s.length===1?String(digits.indexOf(s)):s;});
 function resolver(people,getId=id){
  const ids=new Map(),names=new Map(),identities=new Map();
  const add=(map,key,p)=>{if(!key)return;if(!map.has(key))map.set(key,[]);if(!map.get(key).includes(p))map.get(key).push(p);};
  function register(p){ids.set(getId(p),p);if(id(p))ids.set(id(p),p);add(names,name(p),p);add(identities,identity(p),p);const c=identity(p);if(c){if(identities.get(c)?.length===1)ids.set(c,p);else ids.delete(c);}}
  people.forEach(register);
  function match(value){
   const n=name(value),c=identity(value),group=text(value.businessGroupName||value.groupName||value.registeredGroup),bank=card(value.bankCard),explicit=ids.get(text(value.personId)),sameName=names.get(n)||[],sameId=c?identities.get(c)||[]:[];
   const manual=reason=>({status:'manual',reason,candidates:[...new Set([...sameId,...sameName])].map(p=>({person:p,personId:getId(p)}))});
   const matched=p=>({status:'matched',person:p,personId:getId(p),reason:'身份唯一，自动关联'});
   if(!n)return manual('缺少姓名，请补充后关联');
   if(c&&!Identity.validate(c).valid)return manual('身份证号无效，请核对来源资料');
   if(explicit){if(name(explicit)!==n||c&&identity(explicit)&&identity(explicit)!==c)return manual('原关联与姓名或身份证不一致');if(c&&sameId.some(p=>p!==explicit))return manual('身份证对应多个档案');return matched(explicit);}
   if(value.personId)return manual('原关联档案已不存在，请重新核对');
   if(sameId.length>1)return manual('身份证对应多个档案');
   if(sameId.length===1)return name(sameId[0])===n?matched(sameId[0]):manual('同证异名，请核实身份');
   if(sameName.length>1)return manual('居民库有同名档案，请选择本次收款人');
   if(sameName.length===1){
    const p=sameName[0],knownGroups=groups(p);
    if(c&&identity(p)&&identity(p)!==c)return manual('同名档案的身份证号不同，请核对原表');
    if(group&&knownGroups.size&&![...knownGroups].some(g=>groupKey(g)===groupKey(group))&&!(bank&&accounts(p).has(bank)))return manual('姓名相同、组别不同，请核对具体人员');
    return matched(p);
   }
   return {status:'create',reason:'未找到已有档案，自动建立资料待完善档案',candidates:[]};
  }
  return {match,register,getId};
 }
 return {resolver,text,card,name,identity,id,groups,accounts};
});
