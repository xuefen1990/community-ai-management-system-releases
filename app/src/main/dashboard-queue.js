'use strict';
const reconciliation = require('./property-reconciliation');
const keys = [...reconciliation.storageKeys,'workItems','visitRecords','propertyRepairs'];
function dashboardQueue(db,today) {
  const year=today.slice(0,4),month=today.slice(0,7);
  const rows=[];
  const add=(menu,label,path,count,query={})=>{
    if(count) rows.push({menu,label,path,count,query});
  };
  const open=r=>!r.deletedAt&&!r.deleted_at&&!['已完成','已归档','已办结','已处理','已办理','已取消'].includes(r.status);
  const work=(db.workItems||[]).filter(w=>open(w)&&w.plannedEndDate&&w.plannedEndDate<=today);
  add('work-management','到期工作','/work',work.length,{workItem:work.sort((a,b)=>a.plannedEndDate.localeCompare(b.plannedEndDate))[0]?.id});
  add('visit-records','待处理诉求','/visits',(db.visitRecords||[]).filter(r=>open(r)&&r.status==='待处理').length);
  for(const site of db.communitySites||[]){
    if(!site.id||site.deletedAt||site.deleted_at)continue;
    const siteId=site.id;
    const entry=(label,count,tab)=>add('property-management',site.name+' · '+label,'/property-management',count,{siteId,tab});
    entry('未结报修',(db.propertyRepairs||[]).filter(r=>r.siteId===siteId&&open(r)).length,'repairs');
    const queue=reconciliation.read(db,reconciliation.root+'/queue',new URLSearchParams({year,month,siteId}));
    entry('年度待对账',queue.pending,'pending');
    entry(month+' 公示待复核',queue.notices,'notices');
  }
  return rows;
}
// Return counts only. Search terms and record details stay out of recent items.
const searchKeys=['personnel','communityProperties','financeRecords','workItems'];
function searchCounts(db,term) {
  const query=String(term||'').trim().toLowerCase();
  if(query.length<2 || query.length>64)return {};
  const count=(collection,fields)=>{
    let total=0;
    for(const row of db[collection]||[]){
      if(!row.deletedAt&&!row.deleted_at && fields.some(key=>String(row[key]??'').toLowerCase().includes(query)))total++;
    }
    return total;
  };
  return {
    personnel:count('personnel',['name','residentName','person_name']),
    'community-housing':count('communityProperties',['roomNo','ownerName']),
    finance:count('financeRecords',['summary']),
    'work-management':count('workItems',['name','number','location','responsiblePerson']),
  };
}
module.exports={dashboardQueue,keys,searchCounts,searchKeys};
