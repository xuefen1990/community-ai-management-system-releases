'use strict';
(function(root){
  const policy=typeof module!=='undefined'&&module.exports?require('./resident-policy.generated'):root.CommunityResidentPolicy;
  const text=value=>String(value??'').trim();
  function phone(value){const raw=text(value);return policy.phoneEmptyValues.includes(raw.toLowerCase())?'':raw.replace(/[\s-]/gu,'');}
  function residentPhone(person){return [person?.phone,person?.mobile,person?.mobile_phone].map(phone).find(Boolean)||'';}
  function groups(record={}){
    const raw=record.sourceData||record.rawData||record.customData||{};const out={};
    for(const def of policy.groupUsages){out[def.field]=text(record[def.field]??record[def.field==='registeredGroup'?'registered_group':def.field==='residentialCommunity'?'residential_community':'business_group_name']);if(!out[def.field])out[def.field]=def.aliases.map(key=>text(raw[key])).find(Boolean)||'';}
    const usage=policy.groupUsages.find(def=>def.key===record.groupUsage);
    if(usage&&!out[usage.field])out[usage.field]=text(record.groupName||record.group);
    // Generic and old group columns remain business context until classified.
    out.businessGroupName ||= text(record.groupName||record.group);
    return out;
  }
  function suggestion(value){const raw=text(value);if(!raw)return'';if(/(?:社区|小区|雅居|家园|花园|公寓|苑)$/u.test(raw))return'建议核实为居住小区';if(/组$/u.test(raw))return'建议核实为户籍组';return'原有分组含义待核实';}
  function sourceUsage(headers=[]){for(const def of policy.groupUsages)if(headers.some(header=>def.aliases.includes(text(header))))return def.key;return '';}
  const api={phone,residentPhone,groups,suggestion,sourceUsage,policy};if(typeof module!=='undefined'&&module.exports)module.exports=api;if(root)root.ResidentLocation=api;
})(typeof window==='undefined'?globalThis:window);
