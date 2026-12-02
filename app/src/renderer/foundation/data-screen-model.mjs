import {categoryCatalog} from './special-category-model.mjs';

export const SCREEN_LAYOUT=Object.freeze({width:1920,height:1080,mapWidth:946,mapHeight:570});
const list=value=>Array.isArray(value)?value:[];
const text=value=>String(value??'').trim();
const count=value=>Math.max(0,Number.isFinite(Number(value))?Number(value):0);
export const screenDateKey=date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
export const screenScale=(width,height)=>Math.max(.05,Math.min(width/SCREEN_LAYOUT.width,height/SCREEN_LAYOUT.height));
function canceled(person){
 const status=text(person.registryStatus||person.registry_status),type=text(person.registryType||person.registry_type);
 return /注销|消户|销户|死亡|去世|病故|已故|迁出/.test(status)||/注销|消户|销户|死亡|去世|病故|已故/.test(type);
}
function birthday(person){
 const value=text(person.birthDate||person.birth_date||person.birthday),match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
 if(!match)return null;
 const [,year,month,day]=match.map(Number),date=new Date(year,month-1,day,12);
 return date.getFullYear()===year&&date.getMonth()===month-1&&date.getDate()===day?{year,month,day}:null;
}
function rosterForToday(profile,date){
 const roster=list(profile.dutyPeople).filter(r=>!r.deletedAt&&!r.deleted_at),byId=new Map(roster.map(r=>[text(r.id),r])),byName=new Map();
 for(const person of roster){const name=text(person.name||person.nameSnapshot);if(!byName.has(name))byName.set(name,[]);byName.get(name).push(person);}
 const entries=new Map();
 for(const plan of list(profile.dutyPlans)){
  if(plan.deletedAt||plan.deleted_at)continue;
  const days=list(plan.days).length?plan.days:Object.entries(plan.schedules||{}).map(([dutyDate,names])=>({dutyDate,assignments:list(names).map(nameSnapshot=>({nameSnapshot}))}));
  for(const day of days.filter(d=>d.dutyDate===date))for(const assignment of list(day.assignments)){
   const name=text(assignment.nameSnapshot||assignment.name),id=text(assignment.personId||assignment.person_id||assignment.cadreId||assignment.dutyPersonId),matches=byName.get(name)||[];
   const person=byId.get(id)||(matches.length===1?matches[0]:null)||assignment;
   if(!name&&!person.name)continue;
   const key=text(person.id||id)||name;
   if(!entries.has(key))entries.set(key,{id:key,name:text(person.name||name),phone:text(person.phone||person.mobile),role:text(person.position||person.role||assignment.role),responsibility:text(person.responsibility||person.duties),shift:text(assignment.shiftName)||'今日值班',assigned:true});
  }
 }
 const today=[...entries.values()];
 return {todayCount:today.length,rosterCount:roster.length,rows:today.length?today:roster.map((r,i)=>({id:text(r.id)||`roster-${i}`,name:text(r.name||r.nameSnapshot)||'未命名人员',phone:text(r.phone||r.mobile),role:text(r.position||r.role),responsibility:text(r.responsibility||r.duties),shift:'今日未排班',assigned:false}))};
}
const categoryMetrics={party:'Party',veteran:'Veteran',low_income:'LowIncome',extreme_poor:'ExtremePoor',disability:'Disabled',labor:'Labor',student:'Students',poverty:'Poverty',yulu:'Yulu',monitor:'Monitor'};
export function screenData(profile={},now=new Date()){
 const ready=domain=>profile._domainStatus?.[domain]==='ready';
 const value=(domain,key)=>ready(domain)?count(profile[key]):null;
 const groups=ready('personnel')?list(profile.groupList).map((g,i)=>({id:text(g.id)||`group-${i}`,name:text(g.name)||'未分组',population:count(g.population??g.count),households:count(g.households),care:count(g.care)})).sort((a,b)=>b.population-a.population):[];
 // Keep the existing group's unique care count and its definition, including veterans.
 const careCount=ready('personnel')?groups.reduce((sum,g)=>sum+g.care,0):null;
 const ageRows=['80plus','70-79','60-69','45-59','18-44','0-17'].map(key=>({key,label:({'80plus':'80岁+','70-79':'70–79岁','60-69':'60–69岁','45-59':'45–59岁','18-44':'18–44岁','0-17':'0–17岁'})[key],male:ready('personnel')?count(profile.agePyramid?.[key]?.male):0,female:ready('personnel')?count(profile.agePyramid?.[key]?.female):0}));
 const age=profile.ageSeg||{},ageSummary=[{label:'老龄（60岁+）',count:count(age['60岁以上']),tone:'amber'},{label:'成年（18–59）',count:count(age['18-44岁'])+count(age['45-59岁']),tone:'cyan'},{label:'少儿（0–17）',count:count(age['0-17岁']),tone:'green'}];
 const birthdays=[60,65,80,90].map(age=>({age,count:0}));
 if(ready('personnel'))for(const person of list(profile.people)){
  if(canceled(person))continue;
  const birth=birthday(person);if(!birth||birth.month!==now.getMonth()+1)continue;
  const target=birthdays.find(row=>row.age===now.getFullYear()-birth.year);if(target)target.count++;
 }
 const categories=ready('personnel')?categoryCatalog(list(profile.specialCategories)):[];
 const special=categories.filter(c=>!c.deleted).map(c=>{
  const metric=categoryMetrics[c.key],custom=list(profile.customCategoryStats).find(r=>String(r.id)===String(c.id)||r.name===c.name);
  return {id:c.id,name:c.displayName,count:count(metric?profile[`total${metric}`]:custom?.count),households:count(metric?profile[`total${metric}Households`]:custom?.households)};
 }).filter(c=>c.count>0);
 const duty=ready('work')?rosterForToday(profile,screenDateKey(now)):{todayCount:0,rosterCount:0,rows:[]};
 const logs=ready('visit')?list(profile.serviceRecords).filter(r=>!r.deletedAt&&!r.deleted_at).map((r,i)=>({id:text(r.id)||`log-${i}`,date:text(r.recordDate||r.visitDate||r.date||r.createdAt).slice(0,10),kind:text(r.recordKind||r.record_kind||r.type)||'民情记录',title:text(r.matterType||r.title||r.subject)||'日常走访',content:text(r.content||r.summary).slice(0,110),cadre:text(r.cadreName||r.cadre_name||r.responsiblePerson),status:text(r.status)})).sort((a,b)=>b.date.localeCompare(a.date)):[];
 const land=ready('land')?profile.landBrain||profile.landData||{}:{};
 const landTypes=list(land.typeAreaDistribution).filter(r=>count(r.value)>0).map(r=>({name:text(r.name),value:count(r.value),percent:count(r.percent)}));
 return {ready,groups,careCount,ageRows,ageSummary,birthdays,special,specialPeopleTimes:special.reduce((n,c)=>n+c.count,0),duty,logs,land,landTypes,
  villageName:text(list(profile.settings).find(r=>r.key==='village_name')?.value)||'村居',
  metrics:[{label:'常住家庭',value:value('personnel','householdCount'),unit:'户',hint:'本机在册家庭',tone:'cyan'},{label:'在籍及登记人口',value:value('personnel','total'),unit:'人',hint:'居民档案登记人口',tone:'cyan'},{label:'民情办结',value:value('visit','visitDoneCount'),unit:'件',hint:ready('visit')?`待处理 ${count(profile.visitPendingCount)} 件`:'民情记录',tone:'green'},{label:'在册党员',value:value('party','partyCount'),unit:'名',hint:'党务底册人数',tone:'amber'},{label:'登记土地地块',value:value('land','landCount'),unit:'块',hint:'土地确权登记台账',tone:'cyan'},{label:'重点关爱人员',value:careCount,unit:'人',hint:'低保、特困等重点关爱',tone:'amber'}],
  dynamics:[{label:'新生儿（0岁）',value:value('personnel','newbornCount'),hint:'在册新生幼婴',tone:'green'},{label:'外来常住人员',value:value('personnel','temporaryCount'),hint:'现有外来人口登记',tone:'cyan'},{label:'迁出注销',value:value('personnel','moveOutCount'),hint:'迁出记录',tone:'amber'},{label:'死亡注销',value:value('personnel','deathCount'),hint:'死亡注销记录',tone:'blue'}],
  finance:{income:ready('finance')?Number(profile.incomeTotal||0):null,expense:ready('finance')?Number(profile.expenseTotal||0):null,balance:ready('finance')?Number(profile.balance||0):null},
 };
}
