'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const locations=require('../../src/shared/resident-location'),model=require('../../src/shared/contract-fee-model');
const card='11010519491231002X';
test('phone placeholders are blank, real phone aliases survive and non-phone zero/false remain untouched',()=>{
  for(const value of ['无','未填写','—','0',null,''])assert.equal(locations.phone(value),'');
  assert.equal(locations.residentPhone({phone:'无',mobile:'138 0000-0000'}),'13800000000');
  assert.equal(locations.phone('0512-12345678'),'051212345678');
});
test('household group, residential community and business group coexist without cross-purpose conflict or migration',()=>{
  const people=[{id:'p',id_card:card,name:'合成居民',registeredGroup:'东一组',residentialCommunity:'运河雅居',village_group:'旧运河雅居',phone:'无',oldZero:0,oldFalse:false}];
  const ledger=model.createFarmlandSubsidyLedger({year:2026,groupUsage:'business',records:[{name:'合成居民',idCard:card,groupName:'东一组',phone:'13800000000'}]},{personnel:people,id:'usage'});
  const result=model.autoAssociateFarmlandSubsidyResidents(ledger,people);
  assert.equal(result.summary.merged,1);assert.equal(result.personnel[0].phone,'13800000000');
  assert.equal(result.personnel[0].registeredGroup,'东一组');assert.equal(result.personnel[0].residentialCommunity,'运河雅居');assert.equal(result.personnel[0].village_group,'旧运河雅居');
  assert.equal(result.personnel[0].oldZero,0);assert.equal(result.personnel[0].oldFalse,false);
  assert.equal(result.ledger.records[0].businessGroupName,'东一组');assert.equal(result.ledger.records[0].residentDataReview,undefined);
  assert.equal(people[0].phone,'无');
});
test('residential imports supplement the residential field without altering registered or legacy groups',()=>{
  const people=[{id:'p',id_card:card,name:'合成居民',registeredGroup:'东一组',village_group:'原分组'}];
  const ledger=model.createFarmlandSubsidyLedger({year:2026,groupUsage:'residential',records:[{name:'合成居民',idCard:card,groupName:'运河雅居'}]},{personnel:people});
  const result=model.autoAssociateFarmlandSubsidyResidents(ledger,people);
  assert.equal(result.personnel[0].residentialCommunity,'运河雅居');assert.equal(result.personnel[0].registeredGroup,'东一组');assert.equal(result.personnel[0].village_group,'原分组');
  assert.equal(result.ledger.records[0].residentDataReview,undefined);
});
test('old false phone and cross-purpose group reviews are resolved automatically once with audit retained',()=>{
  const people=[{id:'p',id_card:card,name:'合成居民',village_group:'运河雅居',phone:'无'}];
  const ledger=model.createFarmlandSubsidyLedger({year:2026,records:[{name:'合成居民',idCard:card,groupName:'东一组',phone:'13800000000'}]},{personnel:people,id:'old'});
  const record=ledger.records[0];record.residentSyncStatus='synced';record.residentDataReview={status:'pending',personId:'p',conflicts:[{field:'居民组',residentValue:'运河雅居',subsidyValue:'东一组'},{field:'手机号',residentValue:'无',subsidyValue:'13800000000'}]};
  const result=model.autoAssociateFarmlandSubsidyResidents(ledger,people);
  assert.equal(result.summary.merged,1);assert.equal(result.personnel[0].phone,'13800000000');assert.equal(result.personnel[0].village_group,'运河雅居');
  assert.equal(result.ledger.records[0].residentDataReview.status,'auto_resolved');assert.equal(result.ledger.records[0].residentDataReviewHistory[0].conflicts.length,2);
  const repeated=model.autoAssociateFarmlandSubsidyResidents(result.ledger,result.personnel);assert.equal(repeated.summary.merged,0);assert.equal(repeated.ledger,result.ledger);
});
test('different real phones and same-purpose groups still need review',()=>{
  const people=[{id:'p',id_card:card,name:'合成居民',registeredGroup:'东一组',phone:'13900000000'}];
  const ledger=model.createFarmlandSubsidyLedger({year:2026,groupUsage:'registered',records:[{name:'合成居民',idCard:card,groupName:'东二组',phone:'13800000000'}]},{personnel:people});
  const result=model.autoAssociateFarmlandSubsidyResidents(ledger,people);assert.equal(result.summary.merged,1);
  assert.deepEqual(result.ledger.records[0].residentDataReview.conflicts.map(x=>x.field),['户籍所属组','手机号']);assert.equal(result.personnel[0].registeredGroup,'东一组');assert.equal(result.personnel[0].phone,'13900000000');
});

test('resident views and field saves retain the separate locations and untouched original group/history',()=>{
  const {buildPersonnelView,upsertPeople}=require('../../src/main/foundation-data-model');
  const db={personnel:[{id:'p',id_card:card,name:'合成居民',village_group:'运河雅居',registeredGroup:'东一组',residentialCommunity:'运河雅居',bankAccounts:[{cardNumber:'synthetic'}],oldFalse:false,oldZero:0}],households:[],village_groups:[]};
  const view=buildPersonnelView(db).people[0];assert.equal(view.registeredGroup,'东一组');assert.equal(view.residentialCommunity,'运河雅居');
  const saved=upsertPeople(db,[{id:'p',baseVersion:view.version,fields:{name:'合成居民',idCard:card,registeredGroup:'东二组',residentialCommunity:'合成新小区'}}]);assert.equal(saved.failed.length,0);
  assert.equal(db.personnel[0].village_group,'运河雅居');assert.equal(db.personnel[0].registeredGroup,'东二组');assert.equal(db.personnel[0].residentialCommunity,'合成新小区');assert.equal(db.personnel[0].oldFalse,false);assert.equal(db.personnel[0].bankAccounts[0].cardNumber,'synthetic');
});

test('contract-fee business groups do not conflict with residential grouping and preserve explicit location columns',()=>{
  const parser=require('../../src/shared/contract-fee-excel-parser');
  const imported=parser.parseContractFeeExcelGrid([['户主姓名','身份证号','户籍组','居住小区','本次业务归属','面积','联系电话'],['合成居民',card,'东一组','运河雅居','东一组',2,'13800000000']]);
  const row=model.contractFeeDistributionItem(imported.rows[0]);
  assert.equal(row.registeredGroup,'东一组');assert.equal(row.residentialCommunity,'运河雅居');assert.equal(row.businessGroupName,'东一组');assert.equal(imported.groupMappingRequired,false);
  const people=[{id:'p',id_card:card,name:'合成居民',village_group:'运河雅居',phone:'无'}];
  const batch={id:'contract-test',status:'draft',items:[{id:'item',name:'合成居民',personId:'p',idCard:card,groupName:'东一组',groupUsage:'business',registeredGroup:row.registeredGroup,residentialCommunity:row.residentialCommunity,phone:'13800000000'}]};
  const plan=model.disbursementResidentImportPlan(batch,people);assert(!plan[0].conflicts?.some(x=>x.field==='居民组'));assert.notEqual(plan[0].status,'manual');
  const result=model.syncDisbursementBatchResidents({batch,personnel:people});
  assert.equal(result.personnel[0].village_group,'运河雅居');assert.equal(result.personnel[0].registeredGroup,'东一组');assert.equal(result.personnel[0].residentialCommunity,'运河雅居');assert.equal(result.personnel[0].phone,'13800000000');
});
