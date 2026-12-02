'use strict';

// Disposable profile and synthetic baseline; optional user workbook is imported only into memory.
const { app, BrowserWindow, ipcMain } = require('electron');
const { FoundationBackupService, hashFile } = require('../../src/main/foundation-backup-service');
const { JsonDatabaseStore } = require('../../src/main/database-store');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const directory = process.env.SUBSIDY_AUTO_TEST_DIR;
if (!directory || !path.basename(directory).startsWith('community-subsidy-recycle-')) throw Error('Disposable funds UI directory required');
require('node:fs').mkdirSync(path.join(directory, 'user-data'), { recursive: true });
app.setPath('userData', path.join(directory, 'user-data'));
const deadline = setTimeout(() => app.exit(2), 60000);

app.whenReady().then(async () => {
  let win;
  try {
    const backupStore = new JsonDatabaseStore({ userDataPath: path.join(directory, 'synthetic-backup-data') });
    const backupService = new FoundationBackupService({ store: backupStore, authorize: async () => {} });
    const completedBackups = [];
    const preload = path.join(directory, 'backup-preload.cjs');
    await fs.writeFile(preload, 'const {contextBridge,ipcRenderer}=require("electron");contextBridge.exposeInMainWorld("syntheticBackupApi",{create:()=>ipcRenderer.invoke("subsidy-synthetic-backup")});');
    win = new BrowserWindow({ show: false, width: 1600, height: 950, webPreferences: { preload, offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const js = source => win.webContents.executeJavaScript(source);
    ipcMain.handle('subsidy-synthetic-backup', async () => {
      const before = await js('structuredClone(database)'); await backupStore.write(before);
      const result = await backupService.create();
      assert.equal(result.success, true); assert.equal(result.ok, undefined);
      const manifest = JSON.parse(await fs.readFile(path.join(result.path, 'manifest.json'), 'utf8'));
      assert.equal(manifest.databaseSha256, await hashFile(path.join(result.path, 'database.json')));
      const snapshot = JSON.parse(await fs.readFile(path.join(result.path, 'database.json'), 'utf8'));
      assert.equal(JSON.stringify(snapshot.personnel), JSON.stringify(before.personnel));
      completedBackups.push({ success: result.success, hashVerified: true, personnel: before.personnel.length });
      return result;
    });
    const rendererBase = require('node:url').pathToFileURL(path.resolve(__dirname, '../../src/renderer') + path.sep).href;
    const testHtml = path.join(directory, 'subsidy-auto-test.html');
    await fs.writeFile(testHtml, '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><base href="' + rendererBase + '"><title>分类办理隔离验收</title></head><body><main id="mount"></main></body></html>');
    await win.loadFile(testHtml);
    await win.webContents.insertCSS(`:root{--primary:#078365;--primary-color:#078365;--text-primary:#263649;--text-secondary:#596b7c;--border-color:#d5dfe8;--bg-card:#fff;--bg-body:#f4f7fa;--bg-input:#fff}*{box-sizing:border-box}body{margin:0;background:var(--bg-body);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif}#mount{margin:14px 14px 14px 214px}.btn{border:1px solid var(--border-color);border-radius:7px;padding:7px 12px;background:white;color:var(--text-primary);cursor:pointer;font:inherit}.btn-primary{background:var(--primary);border-color:var(--primary);color:white}.text-secondary{color:var(--text-secondary)}`);
    for (const name of ['contract-fee-ledger.css', 'contract-fee-workspace.css']) await win.webContents.insertCSS(await fs.readFile(path.resolve(__dirname, '../../src/renderer/css', name), 'utf8'));
    for (const name of ['shared/chinese-identity-card.js', 'shared/resident-policy.generated.js', 'shared/resident-location.js', 'shared/contract-fee-model.js', 'shared/disbursement-workbench-model.js', 'shared/funds-finance-links.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src', name), 'utf8'));
    await js(`window.communityFoundation=true;window.ContractFeeExcelParser={};window.ContractFeeLedgerUI={};window.writes=0;window.backups=0;window.notices=[];window.showToast=m=>notices.push(m);window.failBackup=false;
      window.validCard=sequence=>{const base='11010519900101'+String(sequence).padStart(3,'0'),weights=[7,9,10,5,8,4,2,1,6,3,7,9,10,5,8,4,2],checks=['1','0','X','9','8','7','6','5','4','3','2'];return base+checks[weights.reduce((sum,weight,index)=>sum+Number(base[index])*weight,0)%11]};
      window.resetFixture=()=>{database={settings:{},disbursementCategories:ContractFeeModel.defaultDisbursementCategories(),disbursementTemplates:ContractFeeModel.defaultDisbursementTemplates(),personnel:[{id:'a',id_card:validCard(1),name:'合成已登记',village_group:'合成一组',customFalse:false,customZero:0},{id:'c',id_card:validCard(3),name:'合成资料差异',village_group:'合成三组',phone:'13900000003'}],financeRecords:[{id:'preserve-finance',amount:100}]};
        database.farmlandSubsidyLedgers=[ContractFeeModel.createFarmlandSubsidyLedger({year:2026,villageName:'合成社区',records:[{name:'合成已登记',idCard:validCard(1),groupName:'合成一组',phone:'13800000001'},{groupUsage:'registered',name:'合成待新增',idCard:validCard(2),groupName:'合成二组',phone:'13800000002',bankCard:'synthetic-bank-2',bankName:'合成银行'},{name:'合成资料差异',idCard:validCard(3),groupName:'合成三组',phone:'13800000003'}]},{personnel:database.personnel,id:'auto-fixture'})];};
      window.database;resetFixture();window.communityFoundationApi={readDb:async()=>structuredClone(database),writeDb:async value=>{database=structuredClone(value);writes++;return{ok:true}},createV3DbBackup:async()=>{if(failBackup)return{success:false,ok:true,error:'合成备份失败'};const result=await syntheticBackupApi.create();backups++;return result},getLocalAuthStatus:async()=>({authenticated:true,account:{id:'synthetic-owner',role:'main_account'}})};void 0;`);
    for (const name of ['funds-duplicate-review.js', 'contract-fee-views.js', 'contract-fee-workspace.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src/renderer/js', name), 'utf8'));
    const result=await js(`(async()=>{
      window.check=(ok,message)=>{if(!ok)throw Error(message)};window.click=selector=>{const node=document.querySelector(selector);check(node,'Missing '+selector);node.click()};
      window.waitFor=async predicate=>{for(let i=0;i<150;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10))}throw Error('Timeout '+JSON.stringify(notices))};window.settle=()=>new Promise(r=>setTimeout(r,60));
      window.openList=async()=>{document.querySelector('[data-cf-action="close-modal"]')?.click();await ContractFeeWorkspace.loadDatabase();ContractFeeWorkspace.render();click('[data-cf-view="special"]');const category=database.disbursementCategories.find(item=>item.code==='subsidy');click('[data-cf-action="open-management-category"][data-id="'+category.id+'"]');click('[data-cf-action="manage-subsidies"]');};
      await ContractFeeWorkspace.init(document.getElementById('mount'));await openList();click('[data-cf-action="resolve-subsidy-issues"]');await waitFor(()=>document.querySelector('[data-cf-action="select-all-subsidy-issues"]'));
      check(writes===1&&backups===1,'Automatic match was not saved/backed up once');check(database.personnel.length===2&&database.personnel[0].phone==='13800000001','Automatic match created person or failed fill');
      check(document.querySelector('.cf-subsidy-check-summary').textContent.includes('已关联 2 人'),'Auto result not shown');check(document.querySelectorAll('.cf-modal-body tbody tr').length===1,'Existing records still occupy new list');
      click('[data-cf-action="select-all-subsidy-issues"]');await waitFor(()=>document.querySelector('[data-cf-action="preview-subsidy-resident-import"]')?.disabled===false);click('[data-cf-action="preview-subsidy-resident-import"]');
      check(document.querySelector('.cf-modal-body').textContent.includes('13800000002')&&document.querySelector('.cf-modal-body').textContent.includes('syntheticbank2'),'Known information absent in preview');
      click('[data-cf-action="confirm-subsidy-resident-import"]');await waitFor(()=>writes===2);await settle();
      const created=database.personnel.find(person=>person.id_card===validCard(2));check(created&&created.registeredGroup==='合成二组'&&created.phone==='13800000002'&&created.bankAccounts[0].cardNumber==='syntheticbank2','New resident known information incorrect');
      check(database.personnel[0].customFalse===false&&database.personnel[0].customZero===0&&database.financeRecords.length===1,'Historical fields/finance altered');
      click('[data-cf-action="subsidy-issue-filter"][data-filter="manual"]');await settle();check(!document.querySelector('[data-cf-action="toggle-subsidy-issue-selection"]')&&document.querySelector('.cf-modal-body').textContent.includes('已关联 · 手机号差异待核对'),'Conflicts not separately retained');
      check(database.personnel[1].phone==='13900000003'&&database.farmlandSubsidyLedgers[0].records[2].residentSyncStatus==='synced','Difference prevented association or overwrote phone');
      click('[data-cf-action="resolve-subsidy-record"]');check(!document.getElementById('cf-subsidy-person-choice'),'Associated person requires identity reconfirmation');check(document.querySelector('.cf-modal-body').textContent.includes('13900000003')&&document.querySelector('.cf-modal-body').textContent.includes('13800000003'),'Difference values missing');
      click('[data-cf-action="complete-subsidy-data-review"]');await settle();check(writes===2&&document.getElementById('cf-subsidy-data-review-error').textContent.includes('核对说明'),'Empty review saved');
      database.personnel[1].phone='13700000003';document.querySelector('#cf-subsidy-data-review-form textarea').value='合成核对保留原值';click('[data-cf-action="complete-subsidy-data-review"]');await settle();check(writes===2&&document.getElementById('cf-subsidy-data-review-error').textContent.includes('资料已变化'),'Stale review overwrote resident');database.personnel[1].phone='13900000003';
      click('[data-cf-action="complete-subsidy-data-review"]');await waitFor(()=>writes===3);await settle();check(database.personnel[1].phone==='13900000003'&&database.farmlandSubsidyLedgers[0].records[2].residentDataReview.status==='kept','Review changed original values');
      await openList();click('[data-cf-action="edit-subsidy"]');click('[data-cf-action="view-subsidy-data-review"]');check(document.querySelector('.cf-modal-body').textContent.includes('合成核对保留原值'),'Review history unavailable');
      await openList();click('[data-cf-action="resolve-subsidy-issues"]');await settle();check(writes===3&&backups===3&&database.personnel.length===3,'Reopening duplicated writes/residents');
      resetFixture();await openList();failBackup=true;const previous=JSON.stringify(database),previousWrites=writes;click('[data-cf-action="resolve-subsidy-issues"]');await settle();check(writes===previousWrites&&JSON.stringify(database)===previous,'Failed backup changed data');check(notices.some(message=>message.includes('备份失败')),'Backup failure not explained');failBackup=false;
      await openList();click('[data-cf-action="resolve-subsidy-issues"]');await waitFor(()=>document.querySelector('[data-cf-action="select-all-subsidy-issues"]'));click('[data-cf-action="select-all-subsidy-issues"]');await settle();click('[data-cf-action="preview-subsidy-resident-import"]');
      database.personnel.push({id:'concurrent-person',id_card:validCard(2),name:'合成待新增',village_group:'合成二组'});const before=writes;click('[data-cf-action="confirm-subsidy-resident-import"]');await settle();check(writes===before&&database.personnel.length===3,'Concurrent matching resident duplicated');check(notices.some(message=>message.includes('未重复建档')),'Concurrent conflict not explained');
      return{automaticLinkNoClicks:true,onlyFillBlanks:true,backupBeforeWrite:true,missingPeopleSelectAll:true,knownGroupAndFields:true,previewKnownInformation:true,conflictsSeparated:true,associatedBeforeDifferenceReview:true,reviewNoOverwrite:true,staleReviewGuard:true,reviewHistoryVisible:true,reopenIdempotent:true,backupFailureAtomic:true,concurrentCreateGuard:true,financeUnchanged:true,historicalZeroFalsePreserved:true};
    })()`);
    result.layouts=[];
    for(const [width,height,zoom] of [[1600,950,1],[1080,720,1],[1080,720,1.15]]){
      win.setSize(width,height);win.webContents.setZoomFactor(zoom);await js('settle()');
      const layout=await js(`(()=>{const modal=document.querySelector('.cf-modal'),foot=modal.querySelector('.cf-modal-foot').getBoundingClientRect();return{viewport:innerHeight,footBottom:foot.bottom,overflow:document.documentElement.scrollWidth>innerWidth+1}})()`);
      assert(!layout.overflow&&layout.footBottom<=layout.viewport,'Subsidy auto modal overflow');result.layouts.push({width,height,zoom,...layout});await fs.writeFile(path.join(directory,'auto-'+width+'-'+zoom+'.png'),(await win.webContents.capturePage()).toPNG());
    }
    if (process.env.SUBSIDY_REAL_WORKBOOK) {
      const { ContractFeeFileService } = require('../../src/main/contract-fee-file-service');
      const imported = new ContractFeeFileService({ userDataPath: directory }).readFarmlandSubsidyExcel(process.env.SUBSIDY_REAL_WORKBOOK);
      // Read the user-provided file, but import only into this disposable renderer's memory.
      // The real backup is created before import and contains only the synthetic baseline.
      await js(`window.actualWorkbook=${JSON.stringify(imported)};resetFixture();database.farmlandSubsidyLedgers=[];communityFoundationApi.selectAndReadFarmlandSubsidyExcel=async()=>({ok:true,data:structuredClone(actualWorkbook)});void 0`);
      result.realWorkbookImport = await js(`(async()=>{await openList();const before=writes;click('[data-cf-action="import-subsidy"]');await settle();if(document.querySelector('[data-cf-action="confirm-subsidy-group-usage"]'))click('[data-cf-action="confirm-subsidy-group-usage"]');await waitFor(()=>writes===before+1);check(database.farmlandSubsidyLedgers.length===1,'Real workbook import failed');const ledger=database.farmlandSubsidyLedgers[0];check(ledger.records.length===actualWorkbook.records.length,'Real workbook rows lost');check(database.personnel.length===2,'Real missing residents created without selection');return{records:ledger.records.length,amountCents:ContractFeeModel.summarizeFarmlandSubsidyLedger(ledger).totalAmountCents,backupAccepted:true,missingResidentsNotAutoCreated:true,onlyDisposableMemory:true,productionDataWritten:false}})()`);
    }
    Object.assign(result,{realBackupApi:true,completedBackups,ok:true,syntheticOnly:!process.env.SUBSIDY_REAL_WORKBOOK,productionDataAccessed:false,electron:process.versions.electron});await fs.writeFile(path.join(directory,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  }catch(error){console.error(error);await fs.writeFile(path.join(directory,'failure.txt'),error.stack);process.exitCode=1;}
  finally{clearTimeout(deadline);win?.destroy();app.exit(process.exitCode||0);}
});
