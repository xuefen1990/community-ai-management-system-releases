'use strict';
(function(root){
 const fields=['name','idCard','gender','birthDate','ethnicity','phone','villageGroup','householdNo','address'];
 const clean=v=>String(v??'').trim(),copy=v=>structuredClone(v);
 function context(draft={}){const subjects={};for(const [key,p]of Object.entries(draft.subjects||{}).slice(0,6)){if(!/^person[1-6]$/.test(key)||!p)continue;subjects[key]=Object.fromEntries(fields.filter(f=>p[f]!=null&&clean(p[f])).map(f=>[f,clean(p[f]).slice(0,500)]));}
  return {subjects,manualValues:Object.fromEntries(Object.entries(draft.manualValues||{}).slice(0,50).map(([k,v])=>[clean(k).slice(0,80),clean(v).slice(0,2000)])),title:clean(draft.title).slice(0,100),content:clean(draft.content).slice(0,12000),organizationName:clean(draft.system?.organizationName??draft.organizationName).slice(0,100),issuedDate:clean(draft.system?.issuedDate??draft.issuedDate).slice(0,10)};
 }
 function merge(draft,response,userText=''){
  const next=copy(draft),warnings=[];next.subjects||={};next.manualValues={...draft.manualValues,...Object.fromEntries(Object.entries(response.manualValues||{}).filter(([,v])=>clean(v)))};
  const spoken=clean(userText).replace(/\s/g,'').toUpperCase();
  for(const incoming of (response.residents||[]).slice(0,6)){
   const key=incoming.subjectKey;if(!/^person[1-6]$/.test(key))continue;const old=next.subjects[key]||{};
   if(old.name&&incoming.name&&old.name!==incoming.name){warnings.push('请核对'+key+'的姓名，未替换已确认人员');continue;}
   const supplied={};for(const field of fields){const value=clean(incoming[field]);if(!value)continue;if(['idCard','phone'].includes(field)&&value!==old[field]&&!spoken.includes(value.replace(/\s/g,'').toUpperCase())){warnings.push('请核对'+(field==='idCard'?'身份证号':'联系电话')+'来源');continue;}supplied[field]=value;}
   if(!old.name&&!supplied.name)continue;
   const fieldSources={...old.fieldSources};for(const [f,v]of Object.entries(supplied))if(v!==old[f])fieldSources[f]='manual';
   next.subjects[key]={...old,...supplied,source:old.id?'archive':'manual',temporary:!old.id,fieldSources};
  }
  // Bind names to stable slots; a model changing order cannot swap two confirmed identities.
  const names=[...new Set([...(draft.residentNames||[]),...(response.residentNames||[])].filter(Boolean))];
  for(const name of names){if(Object.values(next.subjects).some(p=>p?.name===name))continue;const key=Array.from({length:6},(_,i)=>'person'+(i+1)).find(k=>!next.subjects[k]);if(key)next.subjects[key]={name,temporary:true,source:'manual'};}
  next.residentNames=Object.entries(next.subjects).sort(([a],[b])=>a.localeCompare(b)).map(([,p])=>p.name).filter(Boolean);
  next.title=clean(response.title)||draft.title;next.content=clean(response.content)||draft.content;next.recommendedTemplateId=response.recommendedTemplateId||draft.recommendedTemplateId||'';next.questions=[...(response.questions||[]),...warnings];next.needsMoreInfo=Boolean(response.needsMoreInfo||warnings.length);next.changeSummary=response.changeSummary||'';
  return next;
 }
 function errorMessage(error){
  return clean(error?.message||error).replace(/^(?:Error invoking remote method ['"][^'"]+['"]:\s*(?:Error:\s*)?|Error:\s*)+/u,'').trim()||'AI 起草暂未完成，请保留草稿后重新发送。';
 }
 function render(draft={}){
  const p=draft.subjects||{},values={
   '村民姓名':p.person1?.name,'身份证号':p.person1?.idCard,'性别':p.person1?.gender,'出生日期':p.person1?.birthDate,
   '村民小组':p.person1?.villageGroup,'户号':p.person1?.householdNo,'常住地址':p.person1?.address,
   '第二村民姓名':p.person2?.name,'第二居民':p.person2?.name,'第二村民身份证号':p.person2?.idCard,'第二居民身份证号':p.person2?.idCard,
   '第三村民姓名':p.person3?.name,'第三村民身份证号':p.person3?.idCard,...(draft.manualValues||{})};
  for(const [label,value]of Object.entries(values)){const alias=label.replace(/村民/gu,'居民');if(!(alias in values))values[alias]=value;}
  // Unprovided supplemental facts stay blank on paper; never guess a population, identity or cause.
  return String(draft.content||'').replace(/\{([^{}]+)\}/gu,(_,label)=>clean(values[clean(label)])||'________');
 }
 function issues(draft){const text=clean(draft.content),errors=[];if(!text)errors.push('请先完成证明正文');if(/\{[^{}]+\}/.test(text))errors.push('证明正文仍有未填写字段');const allowed=new Set(Object.values(draft.subjects||{}).map(p=>clean(p?.idCard)).filter(Boolean));for(const match of text.matchAll(/\b\d{17}[\dXx]\b/g))if(!allowed.has(match[0].toUpperCase()))errors.push('正文身份证号未在本次人员资料中确认');return [...new Set(errors)];}
 const api={context,merge,errorMessage,render,issues,fields};if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.CertificateConversation=api;
})(typeof window!=='undefined'?window:globalThis);
