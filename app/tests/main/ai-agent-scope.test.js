'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {AiAssistantService}=require('../../src/main/ai-assistant-service');
const {resolvePeriod}=require('../../src/main/ai-assistant/period');
const now=()=>new Date('2026-01-02T00:00:00Z');
function demo(){
  const db={communitySites:[{id:'a',name:'甲小区'}],
    propertyFeeBills:[0,1,2].map(i=>({year:2026,siteId:'a',propertyId:String(i),buildingName:(i===2?'2':'1')+'栋',unitName:'一单元',roomNo:'10'+i,dueCents:10000,payments:i===1?[{date:'2026-02-03',amountCents:5000}]:[]})),
    propertyFinanceEntries:[],financeRecords:[]};
  for(let month=1;month<=12;month++) {
    const recordDate='2026-'+String(month).padStart(2,'0')+'-01';
    db.financeRecords.push({recordType:'income',recordDate,amountCents:100*month});
    db.propertyFinanceEntries.push({siteId:'a',recordType:'income',recordDate,amountCents:1000*month});
  }
  const service=new AiAssistantService({databaseStore:{read:async()=>structuredClone(db),update:async fn=>({result:await fn(db)})},
    aiRouter:{preferLocal:async()=>true,chat:async()=>({content:'local'})},now});
  const ask=(content,conversationId='')=>service.converse({messages:[{role:'user',content}],conversationId});
  return {ask,service,db};
}
for(let month=1;month<=12;month++) for(const word of ['多少','合计','总额','金额','统计多少']) for(const property of [true,false]){
  const q='2026年'+month+'月'+(property?'甲小区物业':'居委会')+'收入'+word;
  test(q,async()=>{
    const {ask}=demo();
    const r=await ask(q);
    assert.equal(property?r.data?.income:r.data?.amountCents,month*(property?1000:100),r.content);
  });
}
test('invalid and relative periods',()=>{
  assert.equal(resolvePeriod('上个月',now()).start,'2025-12-01');
  assert.equal(resolvePeriod('去年第4季度',now()).start,'2025-10-01');
  assert.equal(resolvePeriod('2024年2月1日至2月29日',now()).end,'2024-02-29');
  for(const s of ['2026年2月30日','2026年13月','2026年1月和3月','2026年5月至2月','2026年上半年和下半年']) assert.ok(resolvePeriod(s,now()).error,s);
});
test('bill scope, followups and export',async()=>{
  const {ask}=demo();
  const r=await ask('甲小区今年1号楼物业费没交的找出来按楼栋做个表格再写催缴通知','a');
  assert.equal(r.data?.owingCount,1,r.content);
  assert.equal(r.data.propertyReport.rows[0][2],'100');
  assert.ok(r.data.propertyReport.draft);
  assert.equal((await ask('那2栋呢','a')).data?.billCount,1);
  assert.equal((await ask('那2栋呢','b')).data?.billCount,undefined);
  assert.match((await ask('2026年甲小区1栋物业收入多少')).content,/没有可靠/);
  assert.equal((await ask('甲小区今年1栋欠费多少')).data.owingCount,2);
});
test('followup does not mix ledgers',async()=>{
  const {ask}=demo();
  await ask('2026年1月甲小区收入多少','a');
  const r=await ask('那2月呢','a');
  assert.equal(r.data?.income,2000,r.content);
  assert.equal((await ask('支出呢','a')).data?.expense,0);
  assert.equal((await ask('2026年1月居委会收入多少','a')).data?.amountCents,100);
  assert.equal((await ask('那2月呢','a')).data?.amountCents,200);
});
const agent=require('../../src/main/ai-assistant/agent');
test('scope and exports use the real account, no contacts, workbooks and Word reopen',async()=>{
  const {service,ask}=demo();
  let account={id:'main',role:'main_account'};
  service.authService={getStatus:async()=>({account,authenticated:true})};
  const r=await ask('今年甲小区欠费按楼栋分类，做个表格，再写催缴通知','a');
  const payload={id:r.data.reportId,action:'export',conversationId:'a',format:'xlsx'};
  const file=await agent.control(service,payload);
  const XLSX=require('xlsx');
  const book=XLSX.read(file.bytes);
  const rows=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1});
  assert.deepEqual(rows.slice(2).map(row=>row[5]),[100,50,100]);
  assert.equal(rows[1].length,6);
  const doc=await agent.control(service,{...payload,format:'docx'});
  const xml=new (require('pizzip'))(doc.bytes).file('word/document.xml').asText();
  assert.match(xml,/甲小区/);
  assert.match(xml,/物业服务中心/);
  await assert.rejects(agent.control(service,{...payload,conversationId:'b'}),/过期/);
  account={id:'main',role:'member',mainAccountId:'admin'};
  await assert.rejects(agent.control(service,payload),/过期|仅主账号/);
  await assert.rejects(agent.control(service,{action:'mode',mode:'full'}),/不能使用/);
  assert.equal((await ask('今年甲小区物业收入多少')).denied,true);
});
test('only opt-in full mode uses the selected site and year',async()=>{
  const {service}=demo();
  const q=content=>service.converse({messages:[{role:'user',content}],pageContext:{siteId:'a',year:'2026'}});
  assert.equal((await q('物业欠费多少')).needsConfirmation,true);
  await agent.control(service,{action:'mode',mode:'full'});
  assert.equal((await q('物业欠费多少')).data?.owingCount,3);
  assert.equal((await q('乙小区物业欠费多少')).needsConfirmation,true);
  assert.equal((await q('2026年1月居委会收入多少')).data.amountCents,100);
});
test('read-only mode is checked again before a pending change applies',async()=>{
  const {service,ask,db}=demo();
  db.personnel=[{id:'r',name:'张三',village_group:'一组',phone:'13800000000'}];
  const p=await ask('把一组张三的电话改成13900000000','c');
  assert.equal(p.needsConfirmation,true,p.content);
  await agent.control(service,{action:'mode',mode:'read'});
  assert.match((await ask('确认','c')).content,/只读/);
  assert.equal(db.personnel[0].phone,'13800000000');
});
test('private preferences cannot persist, pinned expiry applies per user',async()=>{
  const {service,ask}=demo();
  assert.match((await ask('记住：手机13800000000')).content,/未保存/);
  const actor={key:'user'};
  service.preferences.change(actor,'m','pin');
  service.preferences.change(actor,'m','month');
  const [pref]=service.preferences.decorate(actor,[{id:'m'}]);
  assert.ok(pref.pinned&&pref.expires>Date.now());
  assert.equal(service.preferences.decorate({key:'other'},[{id:'m'}])[0].pinned,false);
  assert.ok(!JSON.stringify(service.preferences.values).includes('user'));
});
test('pause, resume and retry start at incomplete step only',async()=>{
  const {service,ask}=demo();
  const calls=[];
  const plan={conversationId:'c',title:'test',originalRequest:'查询',clarifiedRequest:'查询',steps:['work.status-query','resident.overview'].map((toolId,i)=>({id:'s'+i,toolId,title:toolId,status:'pending'}))};
  service.aiToolRegistry.execute=async id=>{
    calls.push(id);
    if (calls.length===1) await agent.control(service,{action:'pause',conversationId:'c'});
    if (calls.length===2) throw Error('模拟失败');
    return {content:'成功'};
  };
  const paused=await service.executeTask(plan,{database:{}});
  assert.equal(paused.task.status,'waiting-input');
  assert.equal((await ask('继续任务','c')).task.status,'failed');
  assert.equal((await ask('重试失败步骤','c')).task.status,'completed');
  assert.deepEqual(calls,['work.status-query','resident.overview','resident.overview']);
});
test('daily checks are local and leave business data unchanged',async()=>{
  const {ask,db}=demo();
  const before=structuredClone(db);
  const report=await ask('今日巡查');
  assert.ok(report.data.dailyReport.length>=5);
  assert.deepEqual(db,before);
  assert.ok((await ask('能力清单')).data.agentCatalog.length>=42);
});
test('meeting topics remain draft inputs until reviewed and confirmed',async()=>{
  const {db,ask}=demo();
  db.communityMeetings=[{id:'m',title:'安全例会',meetingTime:'2026-01-02 10:00',topics:[{title:'楼道巡查'},{title:'绿化'}]}];
  db.workItems=[];
  const first=await ask('根据今天的会议记录建立任务','meeting');
  assert.equal(first.data.drafts.length,2);
  assert.equal(db.workItems.length,0);
  const next=await ask(first.data.drafts[0].command.replace('类型=','类型=巡查检查').replace('地点=','地点=社区').replace('责任人=','责任人=示例').replace('开始日期=','开始日期=2026-01-02'),'meeting');
  assert.equal(next.action?.type,'confirm',next.content);
  assert.equal(db.workItems.length,0);
  const result=await ask('确认','meeting');
  assert.equal(result.verification?.passed,true,result.content);
  assert.equal(db.workItems[0].name,'楼道巡查');
});
test('property notice draft checks display three ledgers and exact month',async()=>{
  const {ask,db}=demo();
  const before=structuredClone(db);
  const r=await ask('甲小区2026年二月三类公示进度');
  for(const name of ['物业服务费','公共收益','代收代交费','本月待对账 1 笔']) assert.ok(r.content.includes(name),r.content);
  assert.deepEqual(db,before);
  const partial=await ask('甲小区2026年1月1日至1月28日对账');
  assert.equal(partial.needsConfirmation,true);
});
test('daily prompt is opt-in and account scoped',async()=>{
  const {service}=demo();
  const brief=()=>agent.control(service,{action:'briefing'});
  assert.deepEqual(await brief(),{});
  await agent.control(service,{action:'mode',mode:'full'});
  assert.equal((await brief()).date,'2026-01-02');
  service.authService={getStatus:async()=>({authenticated:true,account:{id:'another',role:'main_account'}})};
  assert.deepEqual(await brief(),{});
});
test('unauthorized reader cannot use module counts, individual or multi-step tools',async()=>{
  const {service,ask,db}=demo();
  db.personnel=[{id:'r',name:'测试甲',phone:'13800000000',village_group:'一组'}];
  service.authService={getStatus:async()=>({authenticated:true,account:{id:'u',role:'member',permissions:{work:['view']}}})};
  const result=await ask('查询测试甲的居民档案');
  assert.doesNotMatch(JSON.stringify(result),/13800000000/);
  assert.equal((await ask('2026年1月居委会收入多少')).denied,true);
  assert.equal((await ask('今日巡查')).denied,true);
});
test('snapshot and issued counts only use active properties in the selected building',async()=>{
  const {db,ask}=demo();
  db.communityBuildings=[{id:'b1',name:'1栋',siteId:'a'},{id:'b2',name:'2栋',siteId:'a'}];
  db.communityUnits=[{id:'u1',buildingId:'b1'},{id:'u2',buildingId:'b2'}];
  db.communityProperties=[{id:'1',unitId:'u1',area:'98.8'},{id:'4',unitId:'u1'},{id:'2',unitId:'u2'},{id:'3',unitId:'u1',deletedAt:'x'}];
  const r=await ask('甲小区1号楼2026年待出账几套房');
  assert.deepEqual(r.data.summaryTable.map(row=>row[1]),[2,1,1,1]);
  db.propertyRepairs=[{id:'r1',siteId:'a',status:'处理中'},{id:'r2',siteId:'a',status:'已完成'}];
  assert.match((await ask('甲小区报修工单情况')).content,/未完成工单 1/);
});
test('local commands and previews do not enter billing or send attachments to the model', async()=>{
  const {service,ask}=demo();
  let calls=0;
  service.aiRouter={withBillingTask:async(input,work)=>{calls++;return work();},preferLocal:async()=>false,chat:async()=>({content:'model'})};
  await ask('甲小区今年物业收入多少');
  await ask('今日巡查');
  await ask('能力清单');
  const r=await service.converse({attachmentIds:['missing'],messages:[{role:'user',content:'清空资料'}]});
  assert.match(r.content,/附件无法完整读取/);
  assert.equal(calls,0);
  await ask('你好');
  assert.equal(calls,1);
});
