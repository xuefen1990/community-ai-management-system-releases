'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {dashboardQueue,searchCounts}=require('../../src/main/dashboard-queue');
const {FoundationAuthService}=require('../../src/main/foundation-auth-service');

test('工作台显示最早的到期工作、待处理诉求和未结报修',()=>{
  const db={communitySites:[{id:'a',name:'测试小区'}],workItems:[{id:'2',plannedEndDate:'2026-01-10'},{id:'1',plannedEndDate:'2026-01-01'},{id:'3',plannedEndDate:'2026-01-05',status:'已完成'}],visitRecords:[{status:'待处理'}],propertyRepairs:[{siteId:'a',status:'处理中'},{siteId:'a',status:'已完成'}]};
  const queue=dashboardQueue(db,'2026-01-10');
  assert.deepEqual(queue.map(r=>r.count),[2,1,1]);
  assert.equal(queue[0].query.workItem,'1');
  assert.deepEqual(queue.at(-1).query,{siteId:'a',tab:'repairs'});
});

test('综合搜索只计数，不包含证件号码、已删除资料或物业财务',()=>{
  const db={personnel:[{name:'测试',idCard:'12345678'},{name:'测试',deletedAt:'已删除'}],communityProperties:[{roomNo:'测试'}],propertyFinanceEntries:[{summary:'测试'}],workItems:[{name:'测试事项'}]};
  assert.deepEqual(searchCounts(db,'测试'),{personnel:1,'community-housing':1,finance:0,'work-management':1});
  assert.equal(searchCounts(db,'12345678').personnel,0);
  assert.deepEqual(searchCounts(db,''),{});
});

test('待办与搜索汇总只允许所属工作区主账号读取',async()=>{
  let account={role:'member',id:'m',mainAccountId:'owner'};
  const auth=new FoundationAuthService({authService:{getStatus:async()=>({authenticated:true,account,entitlement:{type:'licensed'}})}});
  for(const path of ['/dashboard/owner-queue','/dashboard/owner-search']){
    account.role='member';
    await assert.rejects(auth.authorize({method:'GET',path}),/主账号/);
    account.role='main_account';
    await assert.rejects(auth.authorize({method:'GET',path}),/主账号/);
    account.mainAccountId=account.id;
    await auth.authorize({method:'GET',path});
    await assert.rejects(auth.authorize({method:'POST',path}),/主账号/);
    account.mainAccountId='owner';
  }
});
