'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../../src/shared/funds-workbook-model'),R=require('../../src/shared/funds-workbook-reuse');
const template=category=>M.defaults().find(t=>t.category===category);
const entry=(values,formula)=>M.recalc({id:'e',personId:'p',values,sources:[],attempts:[],localValues:{}},formula);

test('category defaults expose different business fields, units, labels and calculations',()=>{
 const subsidy=template('farmland'),labor=template('labor'),salary=template('salary');
 assert.equal(subsidy.unit,'household');assert.equal(labor.unit,'work');
 assert.equal(subsidy.rosterColumns.find(c=>c.key==='quantity').label,'补贴面积（亩）');
 assert(labor.rosterColumns.some(c=>c.key==='workDate'&&c.type==='date'));
 assert(!labor.rosterColumns.some(c=>c.key==='householdPopulation'));
 assert(salary.rosterColumns.some(c=>c.key==='basePay'));assert.equal(salary.formula.mode,'sum');
 assert.equal(entry({basePay:'2000.01',extraPay:'100.02',deduction:'50.03'},salary.formula).amountCents,205000);
 assert.throws(()=>entry({basePay:10,deduction:20},salary.formula),/扣减/);
 assert.throws(()=>entry({basePay:'9999999999999999'},salary.formula),/过大/);
});

test('custom roster fields participate in calculation and survive template and project round trips',()=>{
 let p=M.create({year:2026},template('labor'));
 p.template.rosterName='本组工时';p.template.rosterColumns.push(M.column({key:'hours',label:'核定工时',type:'number'}));
 p.template.rosterColumns.push(M.column({key:'site',label:'施工地点'}));p.template.formula.quantity='hours';
 p.entries=[entry({name:'合成工人',unitKey:'work-1',hours:'2.5',unitPrice:'100.10',workDate:'2026-11-10',site:'合成地点'},p.template.formula)];
 p=M.normalizeDraft(p,p);assert.equal(p.entries[0].amountCents,25025);
 const next=R.instantiate({year:2027},R.makeTemplate(p,{name:'工时模板'}));
 assert.equal(next.template.rosterName,'本组工时');assert.equal(next.template.formula.quantity,'hours');
 assert.equal(next.entries[0].values.hours,'2.5');assert.equal(next.entries[0].values.site,'合成地点');
 assert.equal(next.entries[0].values.unitPrice,'');assert.equal(next.entries[0].amountCents,0);
 assert(R.quantityFields(next).some(c=>c.key==='hours'));
 assert.equal(p.entries[0].amountCents,25025);
});

test('hide, reorder and remove presentation fields retain all original values and sheets',()=>{
 const p=M.create({year:2026},template('farmland'));p.entries=[entry({name:'甲',quantity:3,unitPrice:100,phone:'00123',legacy:'保留'},p.template.formula)];
 const input=M.copy(p);input.template.rosterColumns=input.template.rosterColumns.filter(c=>c.key!=='phone').reverse();input.template.rosterColumns.find(c=>c.key==='name').visible=false;
 const next=M.normalizeDraft(p,input);assert.deepEqual(next.entries,p.entries);assert.deepEqual(next.template.sheets,p.template.sheets);
 assert(!M.entryFields(next.template,{visibleOnly:true}).some(c=>c.key==='name'));
 assert.equal(next.template.rosterColumns[0].key,'signature');
});

test('invalid formula references and duplicate roster fields cannot be saved',()=>{
 const p=M.create({year:2026},template('labor')),input=M.copy(p);input.template.formula.quantity='missing';
 assert.throws(()=>M.normalizeDraft(p,input),/引用/);
 input.template.formula={mode:'sum',addFields:['amount']};assert.throws(()=>M.normalizeDraft(p,input),/字段不正确/);
 input.template.formula={mode:'sum',addFields:['quantity'],subtractFields:['quantity']};assert.throws(()=>M.normalizeDraft(p,input),/同时/);
 input.template.formula=p.template.formula;input.template.rosterColumns.push(M.copy(input.template.rosterColumns[0]));assert.throws(()=>M.normalizeDraft(p,input),/重复/);
});

test('old projects without roster metadata get contextual presentation without rewriting source fields or formula',()=>{
 const t=template('labor');delete t.rosterColumns;delete t.rosterName;t.sheets[0].headerRows=[['原表头']];t.formula={mode:'manual'};
 const snapshot=JSON.stringify(t);assert(M.rosterColumns(t).some(c=>c.key==='workDate'));assert.equal(JSON.stringify(t),snapshot);
 const p=M.create({year:2026},t);assert.equal(p.template.formula.mode,'manual');assert.deepEqual(p.template.sheets[0].headerRows,[['原表头']]);
});

test('salary copies and next-year reuse clear all money inputs and payment results',()=>{
 const p=M.create({year:2026},template('salary'));p.entries=[entry({name:'甲',payMonth:'11月',position:'岗位',basePay:2000,extraPay:100,deduction:50},p.template.formula)];
 p.entries[0].attempts=[{status:'paid',amountCents:205000}];
 for(const next of [R.copyProject(p,{year:2027}),M.reuse(p,2027)]){for(const key of ['basePay','extraPay','deduction'])assert.equal(next.entries[0].values[key],'');assert.equal(next.entries[0].values.position,'岗位');assert.equal(next.entries[0].attempts.length,0);assert.equal(M.recalc(next.entries[0],next.template.formula).amountCents,0);}
 assert.equal(p.entries[0].attempts.length,1);
});

test('labor import maps business labels and distinguishes repeat workers by date and work item',()=>{
 const p=M.create({year:2026},template('labor'));const labels=['工人姓名','身份证号','用工日期','用工事项','天数 / 工时','工价（元/天或小时）'];
 const mapping=Object.fromEntries(labels.map((label,i)=>[i,M.infer(label)]));assert.equal(mapping[2],'workDate');assert.equal(mapping[5],'unitPrice');
 const next=M.importRows(p,{fingerprint:'f',sheets:[{id:'s',name:'用工表',mapping,rows:[{row:2,cells:['甲','id','2026-11-01','清理',2,100]},{row:3,cells:['甲','id','2026-11-02','清理',3,100]}]}]}).project;
 assert.equal(next.entries.length,2);assert.notEqual(next.entries[0].values.unitKey,next.entries[1].values.unitKey);assert.equal(next.entries[1].amountCents,30000);
});

test('confirmed project field settings and calculation stay immutable',()=>{
 let p=M.create({year:2026},template('salary'));p.entries=[entry({name:'甲',basePay:100},p.template.formula)];p=M.confirm(p);
 const before=JSON.stringify(p);assert.throws(()=>M.normalizeDraft(p,{...p,template:template('labor')}),/已确认/);assert.equal(JSON.stringify(p),before);
});

test('salary source amounts without wage components remain visible until calculation rules are reviewed',()=>{
 const p=M.create({year:2026},template('salary'));
 const next=M.importRows(p,{fingerprint:'salary-source',sheets:[{id:'s',name:'原工资表',mapping:{0:'name',1:'amount'},rows:[{row:2,cells:['甲','2050.00']}]}]}).project;
 assert.equal(next.entries[0].amountCents,205000);assert.equal(next.entries[0].sources[0].values.amount,'2050.00');
 assert(M.checks(next).issues.some(i=>/工资或增加项/.test(i.message)));
 const manual=M.copy(next);manual.template.formula.mode='manual';assert.equal(M.normalizeDraft(next,manual).entries[0].amountCents,205000);
});
