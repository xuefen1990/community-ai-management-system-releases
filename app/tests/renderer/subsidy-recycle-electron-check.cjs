'use strict';

// A disposable browser profile and synthetic in-memory database only.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const directory = process.env.SUBSIDY_RECYCLE_TEST_DIR;
if (!directory || !path.basename(directory).startsWith('community-subsidy-recycle-')) throw Error('Disposable funds UI directory required');
require('node:fs').mkdirSync(path.join(directory, 'user-data'), { recursive: true });
app.setPath('userData', path.join(directory, 'user-data'));
const deadline = setTimeout(() => app.exit(2), 60000);

app.whenReady().then(async () => {
  let win;
  try {
    win = new BrowserWindow({ show: false, width: 1600, height: 950, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const js = source => win.webContents.executeJavaScript(source);
    const rendererBase = require('node:url').pathToFileURL(path.resolve(__dirname, '../../src/renderer') + path.sep).href;
    const testHtml = path.join(directory, 'subsidy-test.html');
    await fs.writeFile(testHtml, '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><base href="' + rendererBase + '"><title>分类办理隔离验收</title></head><body><main id="mount"></main></body></html>');
    await win.loadFile(testHtml);
    await win.webContents.insertCSS(`:root{--primary:#078365;--primary-color:#078365;--text-primary:#263649;--text-secondary:#596b7c;--border-color:#d5dfe8;--bg-card:#fff;--bg-body:#f4f7fa;--bg-input:#fff}*{box-sizing:border-box}body{margin:0;background:var(--bg-body);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif}#mount{margin:14px 14px 14px 214px}.btn{border:1px solid var(--border-color);border-radius:7px;padding:7px 12px;background:white;color:var(--text-primary);cursor:pointer;font:inherit}.btn-primary{background:var(--primary);border-color:var(--primary);color:white}.text-secondary{color:var(--text-secondary)}`);
    for (const name of ['contract-fee-ledger.css', 'contract-fee-workspace.css']) await win.webContents.insertCSS(await fs.readFile(path.resolve(__dirname, '../../src/renderer/css', name), 'utf8'));
    for (const name of ['shared/chinese-identity-card.js', 'shared/resident-policy.generated.js', 'shared/resident-location.js', 'shared/contract-fee-model.js', 'shared/disbursement-workbench-model.js', 'shared/funds-finance-links.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src', name), 'utf8'));
    await js(`window.communityFoundation=true;window.ContractFeeExcelParser={};window.ContractFeeLedgerUI={};window.writes=0;window.notices=[];window.showToast=m=>notices.push(m);window.accountId='synthetic-owner';window.failWrite=false;
      window.syntheticLedger=ContractFeeModel.createFarmlandSubsidyLedger({year:2026,villageName:'合成测试社区',records:[1,2,3].map(i=>({name:'合成居民'+i,groupName:'合成组',eligibleArea:i,standard:120}))},{id:'synthetic-ledger'});
      syntheticLedger.records[0].oldZero=0;syntheticLedger.records[0].oldFalse=false;
      window.database={settings:{},disbursementCategories:ContractFeeModel.defaultDisbursementCategories(),disbursementTemplates:ContractFeeModel.defaultDisbursementTemplates(),personnel:[{id:'person',farmlandSubsidyHistory:[{ledgerId:syntheticLedger.id,recordId:syntheticLedger.records[0].id}]}],financeRecords:[{id:'finance',amount:120}],farmlandSubsidyLedgers:[syntheticLedger]};
      window.protectedData=JSON.stringify([database.personnel,database.financeRecords]);
      window.communityFoundationApi={readDb:async()=>structuredClone(database),writeDb:async value=>{if(failWrite)return{ok:false,error:'合成写入失败'};database=structuredClone(value);writes++;return{ok:true}},createV3DbBackup:async()=>({success:true}),getLocalAuthStatus:async()=>({authenticated:true,account:{id:accountId,role:'main_account'}}),selectAndReadFarmlandSubsidyExcel:async()=>({ok:true,data:{fileName:'合成2026.xlsx',records:[{name:'合成重新导入',eligibleArea:1,standard:120}]}})};void 0;`);
    for (const name of ['funds-duplicate-review.js', 'contract-fee-views.js', 'contract-fee-workspace.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src/renderer/js', name), 'utf8'));
    const result = await js(`(async()=>{
      window.check=(ok,message)=>{if(!ok)throw Error(message)};
      window.click=selector=>{const node=document.querySelector(selector);check(node,'Missing '+selector);node.click()};
      window.waitFor=async f=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,10))}throw Error('Timeout '+JSON.stringify(notices))};
      window.settle=()=>new Promise(r=>setTimeout(r,50));
      window.openSubsidies=async()=>{document.querySelector('[data-cf-action="close-modal"]')?.click();await ContractFeeWorkspace.loadDatabase();ContractFeeWorkspace.render();click('[data-cf-view="special"]');const category=database.disbursementCategories.find(item=>item.code==='subsidy');click('[data-cf-action="open-management-category"][data-id="'+category.id+'"]');click('[data-cf-action="manage-subsidies"]');await settle()};
      window.confirmRecycle=async(reason='合成测试操作')=>{document.querySelector('#cf-subsidy-recycle-form textarea').value=reason;click('[data-cf-action="confirm-subsidy-recycle"]');await settle()};
      await ContractFeeWorkspace.init(document.getElementById('mount'));await openSubsidies();
      check(writes===0,'Browsing wrote data');click('[data-cf-action="edit-subsidy"]');
      click('[data-cf-action="recycle-subsidy-record"]');await confirmRecycle(' ');check(document.getElementById('cf-subsidy-recycle-error').textContent.includes('原因')&&writes===0,'Blank reason saved');
      await confirmRecycle();await waitFor(()=>writes===1);check(database.farmlandSubsidyLedgers[0].records.length===3,'Record destroyed');check(document.querySelectorAll('[data-cf-action="edit-subsidy-record"]').length===2,'Recycled record remains active');
      check(ContractFeeModel.summarizeFarmlandSubsidyLedger(database.farmlandSubsidyLedgers[0]).totalAmountCents===60000,'Summary counted recycled record');
      click('[data-cf-action="subsidy-recycle-bin"]');click('[data-cf-action="subsidy-recycle-tab"][data-tab="records"]');check(document.querySelector('.cf-modal-body').textContent.includes('合成测试操作'),'Reason invisible');
      click('[data-cf-action="restore-subsidy-record"]');await confirmRecycle('核实后恢复');await waitFor(()=>writes===2);check(!database.farmlandSubsidyLedgers[0].records[0].recycleInfo,'Restore failed');
      await openSubsidies();click('[data-cf-action="edit-subsidy"]');click('[data-cf-action="recycle-subsidy-record"]');await confirmRecycle();await waitFor(()=>writes===3);await openSubsidies();
      click('[data-cf-action="recycle-subsidy-ledger"]');await confirmRecycle();await waitFor(()=>writes===4);check(!document.querySelector('[data-cf-action="edit-subsidy"]'),'Ledger still active');
      click('[data-cf-action="subsidy-recycle-bin"]');click('[data-cf-action="subsidy-recycle-tab"][data-tab="records"]');check(!document.querySelector('[data-cf-action="restore-subsidy-record"]')&&document.querySelector('.cf-modal-body').textContent.includes('请先恢复整份台账'),'Parent guard missing');
      click('[data-cf-action="subsidy-recycle-tab"][data-tab="ledgers"]');click('[data-cf-action="restore-subsidy-ledger"]');await confirmRecycle();await waitFor(()=>writes===5);check(ContractFeeModel.activeFarmlandSubsidyRecords(database.farmlandSubsidyLedgers[0]).length===2,'Whole restore revived single record');
      await openSubsidies();click('[data-cf-action="recycle-subsidy-ledger"]');await confirmRecycle();await waitFor(()=>writes===6);click('[data-cf-action="import-subsidy"]');await waitFor(()=>writes===7);check(database.farmlandSubsidyLedgers.length===2,'Reimport replaced archived original');
      click('[data-cf-action="subsidy-recycle-bin"]');click('[data-cf-action="restore-subsidy-ledger"]');await confirmRecycle();check(writes===7&&document.getElementById('cf-subsidy-recycle-error').textContent.includes('已有有效'),'Year conflict overwrote active ledger');click('[data-cf-action="cancel-subsidy-recycle"]');
      database.farmlandSubsidyLedgers.pop();await openSubsidies();click('[data-cf-action="subsidy-recycle-bin"]');click('[data-cf-action="restore-subsidy-ledger"]');await confirmRecycle();await waitFor(()=>writes===8);
      await openSubsidies();click('[data-cf-action="recycle-subsidy-ledger"]');database.farmlandSubsidyLedgers[0].concurrentNote='another page';await confirmRecycle();check(writes===8&&document.getElementById('cf-subsidy-recycle-error').textContent.includes('其他操作修改'),'Stale modal overwrote ledger');click('[data-cf-action="cancel-subsidy-recycle"]');
      await openSubsidies();click('[data-cf-action="recycle-subsidy-ledger"]');accountId='other-owner';await confirmRecycle();check(writes===8&&document.getElementById('cf-subsidy-recycle-error').textContent.includes('切换'),'Old account modal saved');accountId='synthetic-owner';click('[data-cf-action="cancel-subsidy-recycle"]');
      await openSubsidies();click('[data-cf-action="recycle-subsidy-ledger"]');failWrite=true;await confirmRecycle();check(writes===8&&!database.farmlandSubsidyLedgers[0].recycleInfo,'Failed write changed source');failWrite=false;click('[data-cf-action="cancel-subsidy-recycle"]');
      check(JSON.stringify([database.personnel,database.financeRecords])===protectedData,'Resident/payment history or finance changed');
      await openSubsidies();click('[data-cf-action="subsidy-recycle-bin"]');click('[data-cf-action="subsidy-recycle-tab"][data-tab="history"]');check(document.querySelectorAll('.cf-modal-body tbody tr').length===7,'Audit history lost');
      document.getElementById('cf-subsidy-recycle-query').value='核实后恢复';document.getElementById('cf-subsidy-recycle-query').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await settle();check(document.querySelectorAll('.cf-modal-body tbody tr').length===1,'Search failed');
      click('[data-cf-action="clear-subsidy-recycle"]');
      database.farmlandSubsidyLedgers[0].recycleHistory.push(...Array.from({length:24},(_,i)=>({id:'synthetic-log-'+i,action:'restore',scope:'record',reason:'合成分页',operator:'test',operatedAt:'2026-11-09'})));
      await openSubsidies();click('[data-cf-action="subsidy-recycle-bin"]');click('[data-cf-action="subsidy-recycle-tab"][data-tab="history"]');click('[data-cf-action="subsidy-recycle-page"][data-page="2"]');check(document.querySelector('.cf-modal-body .cf-pager').textContent.includes('11–20'),'Recycle pagination failed');
      return {blankReasonGuard:true,recordRecycleRestore:true,ledgerRecycleRestore:true,parentGuard:true,yearConflict:true,reimport:true,staleModalGuard:true,accountSwitchGuard:true,failedWriteAtomic:true,residentHistoryPreserved:true,financePreserved:true,searchAndPagination:true,browsingReadOnly:true};
    })()`);
    result.layouts=[];
    for (const [width,height,zoom] of [[1600,950,1],[1080,720,1],[1080,720,1.15]]) {
      win.setSize(width,height); win.webContents.setZoomFactor(zoom);
      await js('settle()');
      const layout = await js(`(()=>{const modal=document.querySelector('.cf-modal'),foot=modal.querySelector('.cf-modal-foot').getBoundingClientRect(),close=modal.querySelector('.cf-modal-foot button'),r=close.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{viewport:innerHeight,footBottom:foot.bottom,overflow:document.documentElement.scrollWidth>innerWidth+1,closeHit:hit===close||close.contains(hit)}})()`);
      assert(!layout.overflow&&layout.footBottom<=layout.viewport&&layout.closeHit,'Recycle modal layout overflow');
      result.layouts.push({width,height,zoom,...layout});
      await fs.writeFile(path.join(directory,`recycle-${width}-${zoom}.png`),(await win.webContents.capturePage()).toPNG());
    }
    Object.assign(result,{ok:true,syntheticOnly:true,productionDataAccessed:false,electron:process.versions.electron});
    await fs.writeFile(path.join(directory,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  } catch(error) { console.error(error);await fs.writeFile(path.join(directory,'failure.txt'),error.stack);process.exitCode=1; }
  finally { clearTimeout(deadline);win?.destroy();app.exit(process.exitCode||0); }
});
