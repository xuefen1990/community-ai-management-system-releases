'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {AiAssistantService} = require('../../src/main/ai-assistant-service');
const {domainRows} = require('../../src/main/foundation-domains');

function setup(account) {
  const db={
    personnel:[
      {id:'p1',name:'张三',village_group:'一组',phone:'13800000001',id_card:'testcardx',address:'内部地址'},
      {id:'p2',person_name:'李四',villageGroup:'二组',mobile:'13800000002',idCard:'TEST2'},
      {id:'p3',name:'王小明',group:'三组'},
    ],
  };
  const databaseStore={
    read:async()=>structuredClone(db),
    update:async mutate=>{
      const draft=structuredClone(db);
      const result=await mutate(draft);
      Object.assign(db,draft);
      return {data:structuredClone(db),result};
    },
  };
  const service=()=>new AiAssistantService({databaseStore,
    authService:account?{getStatus:async()=>({authenticated:true,account})}:null,
    aiRouter:{chat:async()=>assert.fail('不得请求大模型')},
  });
  let ai=service();
  const ask=(content,conversationId='roster')=>ai.converse({conversationId,messages:[{role:'user',content}]});
  return {db,ask,ai,restart:()=>{ai=service();}};
}

test('roster: extract a list after an instruction, restore preview, write, verify and undo just this batch',async()=>{
  const {db,ask,ai,restart}=setup();
  const source=structuredClone(db.personnel);
  db.dutyCadres=[{id:'old',name:'原有人员'}];
  const result=await ask('帮我把以下几个人添加至村组干部名单中。张三、李四、王小明等三人，在居民档案里面调取一下数据，再添加至村组干部名单中。');
  assert.equal(result.action?.toolId,'duty.roster-add',result.content);
  assert.equal(result.action.rosterCount,3);
  assert.match(result.content,/张三（一组）.*李四（二组）.*王小明（三组）/);
  assert.doesNotMatch(JSON.stringify(result),/内部地址|TESTCARDX|13800000001/i);
  assert.equal(db.dutyCadres.length,1);
  restart();
  const done=await ask('确认执行');
  assert.equal(done.verification?.passed,true,done.content);
  assert.deepEqual(db.personnel,source);
  assert.deepEqual(domainRows(db,'/duty/people').slice(1).map(r=>[r.personType,r.personId,r.name,r.phone,r.idCard]),[
    ['cadre','p1','张三','13800000001','TESTCARDX'],['cadre','p2','李四','13800000002','TEST2'],['cadre','p3','王小明','',''],
  ]);
  assert.equal(db.dutyFlexible,undefined);
  assert.equal(db.finances,undefined);
  const [operation]=await ai.listOperations();
  assert.equal(operation.verification.passed,true);
  assert.doesNotMatch(JSON.stringify(operation),/内部地址|TESTCARDX|13800000001/i);
  await ai.undoOperation({operationId:operation.id});
  assert.deepEqual(db.dutyCadres,[{id:'old',name:'原有人员'}]);
});

test('roster: alternate word order, community mode, separated names and counts',async()=>{
  for (const input of [
    '请从居民档案里查出张三和李四，加入社区干部名单',
    '请在村组干部名单里加上张三和李四',
    '帮我把张三与李四两个人加入两委干部名册',
    '把张三、李四加入村组干部名单，先从居民档案调取信息',
    '村干部名单新增\n张三\n李四',
    '把张三（1组）、二组李四录入社区两委干部花名册',
  ]) {
    const {ask,db}=setup();
    const preview=await ask(input);
    assert.equal(preview.action?.rosterCount,2,input+preview.content);
    await ask('取消');
    assert.equal(db.dutyCadres,undefined);
  }
});

test('roster: multi-turn archive lookup, follow-up destination and conversation isolation',async()=>{
  const {ask,db}=setup();
  assert.match((await ask('把张三和李四的档案调出来')).content,/已匹配/);
  assert.equal((await ask('将他们加入公益岗名单','other')).action,undefined);
  assert.equal((await ask('把他们加入公益岗名单')).action?.rosterCount,2);
  assert.equal((await ask('确认加入')).verification.passed,true);
  assert.deepEqual(db.dutyPublicPosts.map(p=>p.personType),['public_post','public_post']);
  assert.equal(db.dutyCadres,undefined);
});

test('roster: do not partially add, resolve duplicates and correct unknown names across turns',async()=>{
  const {ask,db}=setup();
  db.personnel.push({id:'p4',name:'张三',group:'二组'});
  const first=await ask('把张三、李似加入干部名册');
  assert.match(first.content,/重名.*\n未查到 李似/);
  assert.equal(first.action,undefined);
  assert.match((await ask('二组')).content,/未查到 李似/);
  assert.equal(db.dutyCadres,undefined);
  assert.equal((await ask('把李似改为李四')).action?.rosterCount,2);
  await ask('确认');
  assert.deepEqual(db.dutyCadres.map(p=>p.personId),['p4','p2']);
});

test('roster: skip duplicate requests and existing people, do not overwrite existing fields',async()=>{
  const {ask,db}=setup();
  const existing={id:'old',name:'张三',personId:'p1',position:'原职务'};
  db.dutyCadres=[existing];
  const result=await ask('把张三、张三、李四加进村干部名册');
  assert.match(result.content,/已在名册.*重复提及/);
  assert.equal(result.action.rosterCount,1);
  await ask('确认');
  assert.deepEqual(db.dutyCadres[0],existing);
  assert.equal(db.dutyCadres.length,2);
  assert.equal((await ask('把李四加入村干部名册')).action,undefined);
});

test('roster: request missing names, reject inconsistent counts, negative requests and mixed destinations',async()=>{
  for(const input of ['把张三、李四等三人加入干部名册','不要把张三加入村干部名单','把张三加入村组干部工资名单','把张三加入干部和护林员名单','从居民档案查出张三加入志愿者名单']){
    const {ask,ai}=setup();
    assert.equal((await ask(input)).action,undefined,input);
    assert.equal(ai.pendingAction,null);
  }
  const {ask}=setup();
  assert.match((await ask('请从居民档案添加到护林员名单')).content,/哪几位/);
  assert.equal((await ask('张三、李四')).action?.rosterCount,2);
});

test('roster: block stale batch if any source or target changes',async()=>{
  for (const change of [db=>{db.personnel[1].mobile='13800000009';},db=>{db.dutyCadres=[{id:'manual',name:'李四'}];},db=>db.personnel.push({id:'same',name:'张三'})]){
    const {ask,db}=setup();
    await ask('把张三和李四加入村组干部名单');
    change(db);
    const before=structuredClone(db.dutyCadres);
    assert.match((await ask('确认')).content,/变化/);
    assert.deepEqual(db.dutyCadres,before);
  }
});

test('roster: require both read permissions and write access and recheck on confirmation',async()=>{
  const account={id:'m',role:'member',permissions:{work:['view','create']}};
  const {ask,db,ai}=setup(account);
  const input='把张三、李四加入干部名单';
  assert.match((await ask(input)).content,/权限/);
  account.permissions.personnel=['view'];
  account.permissions.work=['view'];
  assert.match((await ask(input)).content,/权限/);
  account.permissions.work.push('create');
  assert.equal((await ask(input)).action.rosterCount,2);
  account.permissions.personnel=[];
  assert.match((await ask('确认')).content,/权限/);
  assert.equal(db.dutyCadres,undefined);
  const local=setup();
  local.ai.agentModes=new Map([['local','read']]);
  assert.match((await local.ask(input)).content,/只读/);
  assert.equal(ai.pendingAction,null);
});

test('roster: undo refuses edited or scheduled entries',async()=>{
  for (const change of [db=>{db.dutyCadres[0].position='后续职务';},db=>{db.dutyFlexible={schedule:{'2026-12-14':['张三']}};}]){
    const {ask,db,ai}=setup();
    await ask('把张三和王小明加入干部名单');
    await ask('确认');
    change(db);
    await assert.rejects(ai.undoOperation({operationId:db.aiAssistantOperations[0].id}),/不能自动撤销/);
    assert.equal(db.dutyCadres.length,2);
  }
});

test('roster: a membership inquiry only reads, then the user can add those missing',async()=>{
  const {db,ask}=setup();
  db.dutyCadres=[{name:'张三',personId:'p1',id:'preexisting'}];
  const inquiry=await ask('查一下张三和李四在不在村组干部名单里');
  assert.equal(inquiry.action,undefined);
  assert.match(inquiry.content,/尚未加入 李四/);
  assert.match(inquiry.content,/张三 已在名册/);
  const proposal=await ask('把没在的加进去');
  assert.equal(proposal.action?.rosterCount,1,proposal.content);
  assert.equal(db.dutyCadres.length,1);
  await ask('确认');
  assert.equal(db.dutyCadres.length,2);
});

test('roster: each amendment retires the old preview, still needs confirmation after restart',async()=>{
  const {db,ask,restart}=setup();
  await ask('把张三和李四加入干部名册');
  const preview=await ask('再加上王小明');
  assert.equal(preview.action?.rosterCount,3,preview.content);
  const reduced=await ask('去掉李四');
  assert.equal(reduced.action?.rosterCount,2,reduced.content);
  assert.doesNotMatch(reduced.content,/李四/);
  const revised=await ask('把张三换成李四');
  assert.equal(revised.action?.rosterCount,2,revised.content);
  assert.equal(db.dutyCadres,undefined);
  assert.equal(db.aiAssistantTasks.filter(t=>t.status==='waiting-confirmation').length,1);
  restart();
  await ask('确认');
  assert.deepEqual(db.dutyCadres.map(p=>p.name),['李四','王小明']);
});

test('roster: read-only membership check and member cannot fall back to workspace create',async()=>{
  const account={id:'m',role:'member',permissions:{work:['view'],personnel:['view'],workspace:['create']}};
  const {ask,db}=setup(account);
  const result=await ask('看看张三是否已加入社区干部名单');
  assert.match(result.content,/尚未加入 张三/);
  assert.match((await ask('把没在的加进去')).content,/权限/);
  assert.equal(db.dutyCadres,undefined);
});

test('roster: a stale button cannot accept an amended proposal',async()=>{
  const {ask,ai,db}=setup();
  const first=await ask('把张三和李四加入干部名册');
  const second=await ask('去掉张三');
  assert.notEqual(first.action.proposalId,second.action.proposalId);
  const click=proposalId=>ai.converse({conversationId:'roster',proposalId,messages:[{role:'user',content:'确认'}]});
  assert.match((await click(first.action.proposalId)).content,/失效/);
  assert.equal(db.dutyCadres,undefined);
  await click(second.action.proposalId);
  const presentation=require('../../src/shared/ai-operation-presentation');
  assert.deepEqual(presentation.changes(db.aiAssistantOperations[0]),[{label:'李四',before:'未加入',after:'已加入干部名册'}]);
});

test('roster: singular pronouns require a single explicit resident and support natural cancellation',async()=>{
  const {ask,db}=setup();
  assert.match((await ask('把张三和李四的档案调出来')).content,/已匹配/);
  assert.match((await ask('把他加入干部名册')).content,/明确/);
  assert.match((await ask('把张三的档案调出来')).content,/已匹配/);
  const preview=await ask('把他加入干部名册');
  assert.equal(preview.action?.rosterCount,1,preview.content);
  assert.match((await ask('先不加')).content,/取消/);
  assert.equal(db.dutyCadres,undefined);
});
