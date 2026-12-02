'use strict';
// Executed in the isolated renderer against the real signed workspace API.
module.exports = async function ledgerScenario() {
  const check=(value,message)=>{if(!value)throw Error(message);};
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const until=async(fn,label)=>{for(let i=0;i<200;i++){const result=await fn();if(result)return result;await pause(50);}throw Error('Ledger timeout: '+label);};
  const clickText=(container,text)=>{const b=[...container.querySelectorAll('button')].find(b=>b.textContent.trim()===text);check(b,'missing button '+text);b.click();};
  const input=(container,placeholder,value)=>{const e=container.querySelector('input[placeholder="'+placeholder+'"]');check(e,'missing input '+placeholder);e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}));};
  const workspace=async()=>(await window.api.readFoundationWorkspace()).database;
  const {foundation}=await import(new URL('foundation/bootstrap.mjs',document.baseURI).href);
  await foundation.router.push('/custom-modules');
  await until(()=>document.querySelector('[data-testid="custom-mod-tab-ui-ledger"]'),'historical ledger tab');
  document.querySelector('[data-testid="custom-mod-tab-ui-ledger"]').click();
  const table=()=>document.querySelector('[data-testid="custom-records-table"]');
  const row=text=>[...(table()?.querySelectorAll('tbody tr')||[])].find(r=>r.innerText.includes(text));
  await until(()=>row('历史记录保留'),'historical record');
  check(table().innerText.includes('000012345678901234'),'historical leading zeros');
  check(typeof window.api.getPathForFile==='function','native attachment path bridge');
  clickText(row('历史记录保留'),'编辑');
  let form=await until(()=>document.querySelector('[data-testid="custom-record-form-dialog"] input'),'edit form');
  form=form.closest('[data-testid="custom-record-form-dialog"]');
  input(form,'请输入项目名称','历史记录已编辑');clickText(form,'保存修改');
  await until(()=>row('历史记录已编辑'),'edited historical record');
  let db=await workspace(),saved=db.customLedgerRecords.find(r=>r.id==='ui-ledger-record');
  check(saved.values['retired-field']==='历史隐藏字段'&&saved.values['retired-zero']===0&&saved.values['retired-false']===false,'retired values preserved');
  check(saved.personId==='ui-person'&&saved.householdId==='ui-household','historical associations preserved');
  clickText(row('历史记录已编辑'),'查看');
  const detail=await until(()=>document.querySelector('[data-testid="custom-record-detail-dialog"]'),'record detail');
  check(detail.innerText.includes('000012345678901234'),'detail retains textual identifier');clickText(detail,'关闭');
  document.querySelector('[data-testid="btn-add-custom-record"]').click();
  form=await until(()=>document.querySelector('[data-testid="custom-record-form-dialog"] input'),'new form');form=form.closest('[data-testid="custom-record-form-dialog"]');
  input(form,'请输入项目名称','恢复验收新增');input(form,'请输入编号','000000000000000001');clickText(form,'确认入库');
  await until(()=>row('恢复验收新增'),'created record');
  db=await workspace();check(db.customLedgerRecords.filter(r=>r.ledgerId==='ui-ledger'&&!r.deletedAt).length===2,'exactly one created record');
  clickText(row('恢复验收新增'),'删除');
  const confirm=await until(()=>[...document.querySelectorAll('button')].find(b=>['确认删除','确定删除','确定'].includes(b.textContent.trim())&&b.getBoundingClientRect().height>0),'delete confirmation');confirm.click();
  await until(async()=>!(await workspace()).customLedgerRecords.find(r=>r.values['legacy-name']==='恢复验收新增'&&!r.deletedAt),'recoverable deletion');
  clickText(document,'已删除数据');
  const trash=await until(()=>[...document.querySelectorAll('[role="dialog"]')].find(e=>e.innerText.includes('已删除数据')&&e.innerText.includes('恢复验收新增')),'deleted-record recovery');
  clickText(trash,'恢复');await until(async()=>(await workspace()).customLedgerRecords.filter(r=>r.ledgerId==='ui-ledger'&&!r.deletedAt).length===2,'record restored');clickText(trash,'关闭');
  // Restore remounts the ledger view after its API response. Wait for the
  // restored row in that new view before opening its module designer.
  await until(()=>row('恢复验收新增')&&document.querySelector('[data-testid="btn-create-module"]')&&(!trash.isConnected||!trash.getBoundingClientRect().height),'restored list');
  document.querySelector('[data-testid="btn-create-module"]').click();
  const designer=await until(()=>document.querySelector('[data-testid="custom-module-designer-dialog"]'),'native designer');
  check(designer.innerText.includes('医保缴费台账')&&designer.innerText.includes('二轮土地延包'),'both original templates');clickText(designer,'取消');
  await until(()=>row('历史记录已编辑'),'final ledger list');
  return {entry:true,historicalRecord:true,leadingZeros:true,edit:true,retiredFieldsPreserved:true,associationsPreserved:true,create:true,detail:true,recoverableDelete:true,restore:true,nativeDesigner:true,templates:true,nativeFileSelection:'bridge present; real dialog and phone upload remain separate acceptance'};
};
