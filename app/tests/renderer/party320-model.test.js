'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const base = path.resolve(__dirname, '../../src/renderer/foundation');
const roster = () => import(pathToFileURL(path.join(base, 'vendor/party320-roster.mjs')));
const model = () => import(pathToFileURL(path.join(base, 'party320-model.mjs')));

test('迁入名册保留未关联历史记录和居民标签不完整的显式党员', async () => {
  const { mergePartyPeople } = await roster();
  const result = mergePartyPeople([
    { id:'legacy', name:'历史党员', externalIdCard:'LEGACY', memberType:'本村党员' },
    { id:'linked', name:'标签不完整', externalIdCard:'LINKED', memberType:'本村党员' }
  ], [{ id:'person', version:7, name:'标签不完整', idCard:'LINKED', tags:[] }]);
  assert.equal(result.length,2);
  assert.equal(result.find(r=>r.id==='legacy').resident_link_state,'pending');
  assert.equal(result.find(r=>r.id==='linked').residentVersion,7);
});

test('同名不串档；无证明确关联去重；身份证空白及大小写统一', async () => {
  const { mergePartyPeople } = await roster();
  const people=[{id:'a',name:'同名',idCard:'A',tags:['党员']},{id:'b',name:'同名',idCard:'B',tags:['党员']},
    {id:'c',name:'无证党员',tags:['党员']}];
  const result=mergePartyPeople([{id:'ambiguous',name:'同名',memberType:'本村党员'},
    {id:'exact',name:'同名',externalIdCard:' a ',memberType:'本村党员'},
    {id:'no-card',personId:'c',name:'无证党员',memberType:'本村党员'}],people);
  assert.equal(result.length,4);
  assert.equal(result.find(r=>r.id==='ambiguous').person_id,'');
  assert.equal(result.find(r=>r.id==='exact').person_id,'a');
  assert.equal(result.filter(r=>r.name==='无证党员').length,1);
});

test('本居与非本居户籍、流动标志独立且居民明确标志优先', async () => {
  const { mergePartyPeople } = await roster();
  const result=mergePartyPeople([{id:'external',name:'独立非本居',externalIdCard:'C',memberType:'非本村户籍党员',is_mobile:true}],
    [{id:'a',name:'本居流动',idCard:'A',tags:['党员'],party_info:{is_mobile:true,branch:'第一支部'}},
     {id:'b',name:'非本居非流动',idCard:'B',tags:['党员'],registryType:'外来常住',party_info:{is_mobile:false}}],new Map([['branch1','第一支部']]));
  assert.equal(result.find(r=>r.id_card==='A').is_mobile_party,true);
  assert.equal(result.find(r=>r.id_card==='A').branchId,'branch1');
  assert.equal(result.find(r=>r.id_card==='B').member_type,'非本村户籍党员');
  assert.equal(result.find(r=>r.id_card==='B').is_mobile_party,false);
  assert.equal(result.find(r=>r.id==='external').member_type,'非本村户籍党员');
  assert.equal(result.find(r=>r.id==='external').is_mobile_party,true);
});

test('党费月金额与免缴零额、年度版本完整保留', async () => {
  const { normalizePartyDues }=await model();
  const rows=normalizePartyDues([{id:'d1',partyMemberId:'m1',dueYear:2026,dueMonth:1,amountCents:1234,annualVersion:4},
    {id:'d2',partyMemberId:'m1',dueYear:2026,dueMonth:2,amountCents:0,status:'免缴',annualVersion:4}],new Map([['m1',{name:'合成党员',dues_standard:10}]]));
  assert.equal(rows[0].annualVersion,4);assert.deepEqual(rows[0].paid_months,[1,2]);
  assert.deepEqual(rows[0].monthly_amounts,{'1':12.34,'2':0});assert.equal(rows[0].status,'免缴');
});

test('会议再次编辑保留历史编号、证件快照、缺席原因和分离旧格式', async () => {
  const { normalizePartyMeeting }=await model();
  const result=normalizePartyMeeting({id:'meeting',version:3,branchId:'branch1',meetingType:'党课',expectedCount:2,
    attendees:[{partyMemberId:'legacy-member',nameSnapshot:'到会',idCardSnapshot:'CARD'}],
    absentees:[{partyMemberId:'other',nameSnapshot:'请假',absenceReason:'因病'}]},new Map([['branch1','第一支部']]));
  assert.equal(result.attendees[0].id,'legacy-member');assert.equal(result.attendees[0].id_card,'CARD');
  assert.equal(result.absentees[0].id,'other');assert.equal(result.absentees[0].reason,'因病');
  assert.equal(result.branch,'第一支部');assert.equal(result.version,3);
});

test('一万居民名册合并保持确定性，不对每名党员反复扫描居民库', async () => {
  const { mergePartyPeople } = await roster();
  const people=Array.from({length:10000},(_,i)=>({id:'p'+i,name:'合成'+i,idCard:'CARD'+i,tags:i%5===0?['党员']:[]}));
  const members=people.filter((_,i)=>i%5===0).map((p,i)=>({id:'m'+i,name:p.name,externalIdCard:p.idCard,memberType:'本村党员'}));
  const result=mergePartyPeople(members,people);assert.equal(result.length,2000);
  assert.equal(result[1999].person_id,'p9995');
});
