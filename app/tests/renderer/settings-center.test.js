'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
test('settings retains all 18 destinations and filters administrator search results',async()=>{
  const {catalogFor,searchSettings}=await import('../../src/renderer/foundation/settings-catalog.mjs');
  const groups=catalogFor(false);
  assert.equal(groups.length,6);
  assert.equal(new Set(groups.flatMap(([,items])=>items.map(([id])=>id))).size,18);
  for(const [text,page] of [['更新','updates'],['模型','ai-assistant'],['手机配对','mobile'],['电脑配对','lan'],['名册','cadres']])
    assert.equal(searchSettings(groups,text)[0].id,page);
  assert.deepEqual(searchSettings(catalogFor(true),'干部名册'),[]);
});
test('settings log local dates include both boundaries, CSV protects formulas and payload is not displayed',async()=>{
  const {matchesLog,presentLog,csvCell}=await import('../../src/renderer/foundation/settings-log-model.mjs');
  const row=presentLog({createdAt:new Date(2026,11,17,23,59).toISOString(),domain:'settings',action:'修改',detail:{password:'private'}});
  assert.equal(matchesLog(row,{settings:true,start:'2026-12-17',end:'2026-12-17'}),true);
  assert.equal(matchesLog(row,{end:'2026-12-16'}),false);
  assert.doesNotMatch(JSON.stringify(row),/private/);
  assert.equal(csvCell('=1'),'"\'=1"');
});
