'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),C=require('../../src/shared/certificate-conversation');
test('conversation context contains selected proof facts/current manual body but excludes bank accounts and unrelated residents',()=>{const c=C.context({subjects:{person1:{name:'合成甲',idCard:'known-id',bankCard:'SECRET-CARD',otherResidents:['PRIVATE']}},content:'人工修改正文',manualValues:{用途:'测试'},settings:{key:'SECRET'}});assert.equal(c.content,'人工修改正文');assert.equal(c.subjects.person1.idCard,'known-id');assert(!JSON.stringify(c).includes('SECRET'));assert(!JSON.stringify(c).includes('PRIVATE'));});
test('conversation supplements facts without emptying previous fields or swapping confirmed subjects when model reorders names',()=>{const old={subjects:{person1:{id:'a',name:'合成甲',idCard:'old'},person2:{id:'b',name:'合成乙'}},residentNames:['合成甲','合成乙'],manualValues:{用途:'原用途'},content:'原正文',title:'原标题'};const next=C.merge(old,{residentNames:['合成乙','合成甲'],residents:[{subjectKey:'person2',name:'合成甲',idCard:'invented'},{subjectKey:'person1',name:'合成甲',address:'合成地址'}],content:'新正文',manualValues:{用途:''}},'地址是合成地址');assert.equal(next.subjects.person1.idCard,'old');assert.equal(next.subjects.person2.name,'合成乙');assert.equal(next.subjects.person1.address,'合成地址');assert.equal(next.manualValues.用途,'原用途');assert(next.needsMoreInfo);assert.equal(old.content,'原正文');});
test('manual identity from explicit dialogue is accepted; invented identity is rejected and unresolved placeholders block completion',()=>{const d={subjects:{},manualValues:{}};const n=C.merge(d,{residents:[{subjectKey:'person1',name:'合成甲',idCard:'11010519491231002X'}]},'合成甲的身份证号是11010519491231002X');assert.equal(n.subjects.person1.idCard,'11010519491231002X');assert.equal(n.subjects.person1.source,'manual');assert(C.issues({...n,content:'兹证明{居民姓名}'}).length);assert.equal(C.issues({...n,content:'兹证明合成甲，身份证11010519491231002X。'}).length,0);assert(C.issues({...d,content:'身份证11010519491231002X'}).length);});
test('AI supplemental questions are optional: missing values render as writable blanks and supplied facts remain intact',()=>{
 const draft={content:'兹证明{居民姓名}，身份证号{身份证号}，系我居{居民小组}居民，家庭人口{家庭人口数}人，情况为{困难原因}。',subjects:{person1:{name:'合成甲',villageGroup:'东一组'}},manualValues:{困难原因:'已提供的实际情况'},needsMoreInfo:true,questions:['身份证号','家庭人口数']};
 const before=structuredClone(draft),output=C.render(draft);
 assert.equal(output,'兹证明合成甲，身份证号________，系我居东一组居民，家庭人口________人，情况为已提供的实际情况。');
 assert.equal(C.issues({...draft,content:output}).length,0);assert.deepEqual(draft,before);
 assert.equal(C.render({...draft,manualValues:{...draft.manualValues,家庭人口数:3}}).includes('家庭人口3人'),true);
 assert.equal(C.render({content:'双方为{双方关系}关系',manualValues:{双方关系:'父子'}}),'双方为父子关系');
 assert.equal(C.render({content:'人口{家庭人口数}',manualValues:{家庭人口数:0}}),'人口0');
});
test('certificate error text removes native IPC wrappers and preserves the useful Chinese reason',()=>{
 assert.equal(C.errorMessage(new Error("Error invoking remote method 'draft-certificate-with-ai': Error: AI 证明起草暂时不可用：没有返回可用正文。当前草稿会保留。")),'AI 证明起草暂时不可用：没有返回可用正文。当前草稿会保留。');
 assert.equal(C.errorMessage('Error: Error: 无法连接在线 AI 接口'),'无法连接在线 AI 接口');
 assert.equal(C.errorMessage({message:'普通错误'}),'普通错误');assert(C.errorMessage('').includes('保留草稿'));
});
