'use strict';

// A disposable browser profile and synthetic in-memory database only.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const directory = process.env.FUNDS_UI_TEST_DIR;
if (!directory || !path.basename(directory).startsWith('community-funds-ui-')) throw Error('Disposable funds UI directory required');
require('node:fs').mkdirSync(path.join(directory, 'user-data'), { recursive: true });
app.setPath('userData', path.join(directory, 'user-data'));
const deadline = setTimeout(() => app.exit(2), 60000);

app.whenReady().then(async () => {
  let win;
  try {
    win = new BrowserWindow({ show: false, width: 1600, height: 950, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const js = source => win.webContents.executeJavaScript(source);
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>资金界面隔离验收</title><body><main id="mount"></main></body></html>'));
    await win.webContents.insertCSS(`:root{--primary:#078365;--primary-color:#078365;--text-primary:#263649;--text-secondary:#596b7c;--border-color:#d5dfe8;--bg-card:#fff;--bg-body:#f4f7fa;--bg-input:#fff}*{box-sizing:border-box}body{margin:0;background:var(--bg-body);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif}#mount{margin:14px 14px 14px 214px}.btn{border:1px solid var(--border-color);border-radius:7px;padding:7px 12px;background:white;color:var(--text-primary);cursor:pointer;font:inherit}.btn-primary{background:var(--primary);border-color:var(--primary);color:white}.text-secondary{color:var(--text-secondary)}`);
    for (const name of ['contract-fee-ledger.css', 'contract-fee-workspace.css']) await win.webContents.insertCSS(await fs.readFile(path.resolve(__dirname, '../../src/renderer/css', name), 'utf8'));
    for (const name of ['shared/resident-policy.generated.js', 'shared/resident-location.js', 'shared/contract-fee-model.js', 'shared/disbursement-workbench-model.js', 'shared/funds-finance-links.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src', name), 'utf8'));
    await js(`window.communityFoundation=true;window.ContractFeeExcelParser={};window.ContractFeeLedgerUI={};window.owner=true;window.writes=0;window.notices=[];window.showToast=m=>notices.push(m);
      window.database={settings:{},personnel:[],disbursementCategories:ContractFeeModel.defaultDisbursementCategories(),disbursementTemplates:ContractFeeModel.defaultDisbursementTemplates(),disbursementBatches:[]};
      const template=database.disbursementTemplates.find(t=>t.key==='position_salary'),category=database.disbursementCategories.find(c=>c.code==='salary');
      window.templateId=template.id;window.categoryId=category.id;
      database.disbursementBatches=Array.from({length:31},(_,i)=>({id:'synthetic-'+i,title:'合成工资批次'+i,period:'2026年11月',categoryId:category.id,categoryName:category.name,templateKey:template.key,templateId:template.id,templateSnapshot:structuredClone(template),status:i===0?'partial':'completed',batchDate:'2026-11-09',items:[{id:'person-'+i,name:'合成人员'+i,amountCents:1234500,paymentStatus:'paid'}]}));
      database.disbursementBatches[0].items.push({id:'failed-person',name:'合成待办人员',amountCents:20000,paymentStatus:'failed'});
      database.disbursementBatches.push(...Array.from({length:22},(_,i)=>({id:'draft-'+i,title:'合成待办'+i,categoryId:category.id,categoryName:category.name,templateKey:template.key,templateId:template.id,status:'draft',updatedAt:'2026-11-09',items:[{id:'draft-person-'+i,name:'合成草稿人员'+i,amountCents:10000}]})),{id:'test-only',title:'仅管理可见的合成测试批次',status:'draft',isTest:true,items:[{name:'合成测试人员',amountCents:100}]} );
      window.originalHistory=JSON.stringify(database.disbursementBatches);window.FundsFinanceUI={labels:{matched:'金额已对齐',partial:'部分关联',unlinked:'未关联',review:'待复核'}};
      window.communityFoundationApi={readDb:async()=>structuredClone(database),writeDb:async value=>{database=structuredClone(value);writes++;return{ok:true}},getLocalAuthStatus:async()=>({authenticated:true,account:owner?{id:'owner',role:'main_account'}:{id:'member',mainAccountId:'owner',role:'member'}})};void 0;`);
    for (const name of ['funds-duplicate-review.js', 'contract-fee-views.js', 'contract-fee-workspace.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src/renderer/js', name), 'utf8'));
    const result = await js(`(async()=>{
      const check=(ok,message)=>{if(!ok)throw Error(message)};
      const wait=async f=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10))}throw Error('UI timeout')};
      window.click=selector=>{const node=document.querySelector(selector);check(node,'Missing '+selector);node.click()};
      await ContractFeeWorkspace.init(document.getElementById('mount'));await ContractFeeWorkspace.loadDatabase();ContractFeeWorkspace.render();
      const navTop=document.querySelector('.cf-funds-nav').getBoundingClientRect().top,headerHeight=document.querySelector('.cf-funds-header').getBoundingClientRect().height;
      for(const view of ['all','special','settings','overview']){click('[data-cf-view="'+view+'"]');check(Math.abs(document.querySelector('.cf-funds-nav').getBoundingClientRect().top-navTop)<1,'Navigation jumps');check(Math.abs(document.querySelector('.cf-funds-header').getBoundingClientRect().height-headerHeight)<1,'Heading jumps')}
      click('[data-cf-view="all"]');check(document.querySelector('thead').textContent.includes('流水核对'),'Owner status column absent');check(document.querySelector('tbody').textContent.includes('未关联'),'Status absent');
      owner=false;await ContractFeeWorkspace.loadDatabase();ContractFeeWorkspace.render();check(!document.querySelector('thead').textContent.includes('流水核对')&&!document.querySelector('[data-cf-action="finance-link"]'),'Member saw finance controls');owner=true;await ContractFeeWorkspace.loadDatabase();ContractFeeWorkspace.render();
      click('[data-cf-view="settings"]');click('[data-cf-action="open-settings-category"][data-id="'+categoryId+'"]');click('[data-cf-action="edit-template"][data-id="'+templateId+'"]');await wait(()=>document.getElementById('cf-template-editor-form'));
      const form=document.getElementById('cf-template-editor-form'),name=form.querySelector('[name="name"]');name.value='合成模板改名';
      click('[data-tab="fields"]');const field=form.querySelector('[data-metadata-label]');field.value='合成账期';
      click('[data-tab="print"]');form.querySelector('[name="paper"]').value='A4';
      for(let i=0;i<20;i++){click('[data-tab="basic"]');click('[data-tab="fields"]');click('[data-tab="print"]')}
      check(name===form.querySelector('[name="name"]')&&name.value==='合成模板改名'&&field.value==='合成账期','Section switch lost input');check(writes===0,'Section switch wrote database');
      const tab=document.querySelector('[data-tab="print"]');tab.focus();tab.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));check(document.activeElement.dataset.tab==='basic'&&!document.querySelector('[data-template-panel="basic"]').hidden,'Keyboard navigation failed');
      click('[data-cf-action="close-modal"]');check(writes===0&&!document.getElementById('cf-modal-overlay'),'Cancel wrote data');
      click('[data-cf-action="edit-template"][data-id="'+templateId+'"]');await wait(()=>document.getElementById('cf-template-editor-form'));const saved=document.getElementById('cf-template-editor-form');saved.querySelector('[name="name"]').value='合成保存模板';click('[data-tab="print"]');saved.querySelector('[name="paper"]').value='A4';click('[data-tab="basic"]');click('[data-cf-action="save-template"]');await wait(()=>writes===1&&!document.getElementById('cf-modal-overlay'));
      check(database.disbursementTemplates.find(t=>t.id===templateId).paper==='A4','Hidden section not saved');check(JSON.stringify(database.disbursementBatches)===originalHistory,'Historical snapshots changed');
      window.secondaryBatches=structuredClone(database.disbursementBatches);
      window.openSecondaryCase=async name=>{
        database.disbursementBatches=name==='empty'?[]:structuredClone(secondaryBatches);
        await ContractFeeWorkspace.loadDatabase();ContractFeeWorkspace.render();
        click('[data-cf-view="overview"]');click('.cf-pending-panel [data-cf-view="unfinished"]');
        if(name==='archive'){click('[data-cf-view="all"]');click('.cf-history-controls .cf-batch-more > summary');click('[data-cf-view="archive-all"]');}
        if(name==='pending-all')click('[data-cf-action="batch-list-status"][data-status="all"]');
        if(name==='pending-completed')click('[data-cf-action="batch-list-status"][data-status="completed"]');
        if(name==='no-results'){document.getElementById('cf-disbursement-query').value='不存在的合成关键词';click('[data-cf-action="query-disbursement-batches"]');}
      };
      await openSecondaryCase('pending');
      check(document.querySelector('.cf-list-tabs [data-status="unfinished"]').getAttribute('aria-pressed')==='true','Pending entry default wrong');
      check(!document.querySelector('.cf-batch-list').textContent.includes('仅管理可见'),'Test data leaked to pending');
      click('[data-cf-action="funds-list-page"][data-page="2"]');check(document.querySelector('.cf-funds-pagination').textContent.includes('第 2 / 2 页'),'Pending pagination absent');
      document.getElementById('cf-disbursement-query').value='合成工资批次1';click('[data-cf-action="batch-list-status"][data-status="completed"]');
      check(document.querySelector('.cf-funds-pagination').textContent.includes('第 1 / 1 页')&&document.getElementById('cf-disbursement-query').value==='合成工资批次1','Status lost search or page reset');
      await openSecondaryCase('no-results');check(document.querySelector('.cf-batch-empty').textContent.includes('没有匹配'),'Search empty message missing');check(!document.querySelector('[data-cf-funds-jump]'),'Empty search has jump controls');click('.cf-batch-empty [data-cf-action="clear-disbursement-query"]');check(document.querySelector('.cf-batch-list tbody'),'Clear search failed');
      await openSecondaryCase('empty');check(document.querySelector('.cf-batch-empty').textContent.includes('暂无待办理'),'Empty pending message missing');check(!document.querySelector('[data-cf-funds-page-size]'),'Empty list has page controls');
      await openSecondaryCase('archive');click('[data-cf-action="batch-list-status"][data-status="unfinished"]');document.getElementById('cf-disbursement-query').value='仅管理可见';click('[data-cf-action="query-disbursement-batches"]');check(document.querySelector('.cf-batch-list').textContent.includes('仅管理可见'),'Archive test scope lost');
      await ContractFeeWorkspace.openEvidenceSource({source:'通用发放批次',batchId:'synthetic-1'});check(document.querySelector('#cf-disbursement-form').dataset.id==='synthetic-1','AI source opened wrong batch');check(document.querySelector('.cf-list-tabs [data-status="all"]').getAttribute('aria-pressed')==='true','AI source background scope wrong');check(document.getElementById('cf-disbursement-query').value==='','AI source retained unrelated search');click('[data-cf-action="close-modal"]');
      check(writes===1&&JSON.stringify(database.disbursementBatches)===originalHistory,'Secondary browsing wrote or changed batch data');
      return {navigationStable:true,ownerColumnOnly:true,twentySectionSwitchesPreserveInputs:true,keyboardTabs:true,cancelNoWrite:true,saveHiddenFields:true,historicalSnapshotsPreserved:true,secondary:{homePendingPath:true,archivePath:true,statusFilterStaysInList:true,paginationAndSearch:true,emptyStates:true,testScopeExplicit:true,aiSourceExactBatch:true,browsingNoWrite:true}};
    })()`);
    result.layouts = [];
    for (const [width, height, zoom] of [[1600, 950, 1], [1080, 720, 1], [1080, 720, 1.15]]) {
      win.setSize(width, height);win.webContents.setZoomFactor(zoom);
      for (const view of ['overview', 'all', 'special', 'settings']) {
        await js(`click('[data-cf-view="${view}"]');new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
        const layout = await js(`(()=>{const list=document.querySelector('.cf-history-list'),pager=list?.querySelector('.cf-funds-pagination')?.getBoundingClientRect();return{view:'${view}',horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,navTop:document.querySelector('.cf-funds-nav').getBoundingClientRect().top,pagerBottom:pager?.bottom,viewport:innerHeight,rows:list?.querySelectorAll('tbody tr').length}})()`);
        assert.equal(layout.horizontalOverflow, false);if(layout.pagerBottom)assert(layout.pagerBottom<=layout.viewport);
        result.layouts.push({width,height,zoom,...layout});
        await new Promise(resolve=>setTimeout(resolve,120));
        await fs.writeFile(path.join(directory, `${view}-${width}-${zoom}.png`), (await win.webContents.capturePage()).toPNG());
      }
      await js(`click('[data-cf-action="open-settings-category"][data-id="'+categoryId+'"]');click('[data-cf-action="edit-template"][data-id="'+templateId+'"]');new Promise(r=>setTimeout(r,30))`);
      for (const tab of ['basic','fields','print']) {
        await js(`click('[data-tab="${tab}"]');new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
        const layout=await js(`(()=>{const dialog=document.querySelector('.cf-modal').getBoundingClientRect(),foot=document.querySelector('.cf-modal-foot').getBoundingClientRect(),tabs=document.querySelector('.cf-template-tabs').getBoundingClientRect();return{tab:'${tab}',top:dialog.top,bottom:dialog.bottom,footerBottom:foot.bottom,tabsTop:tabs.top,fieldWidth:document.querySelector('[data-template-panel="${tab}"] [data-editor-label]')?.getBoundingClientRect().width,viewport:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth+1}})()`);
        assert(layout.top>=0&&layout.footerBottom<=layout.viewport&&!layout.overflow);assert(Math.abs(layout.footerBottom-layout.bottom)<3,'Template footer must stay at the bottom');result.layouts.push({width,height,zoom,...layout});
        if(tab==='fields')assert(layout.fieldWidth>=120,'Field name input is squeezed');
        await new Promise(resolve=>setTimeout(resolve,120));
        await fs.writeFile(path.join(directory, `template-${tab}-${width}-${zoom}.png`),(await win.webContents.capturePage()).toPNG());
      }
      await js(`click('[data-cf-action="close-modal"]');void 0`);
      for(const entry of ['pending','pending-all','pending-completed','archive','no-results','empty']){
        await js(`openSecondaryCase('${entry}').then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))`);
        await new Promise(resolve=>setTimeout(resolve,120));
        const layout=await js(`(()=>{const list=document.querySelector('.cf-batch-list'),pager=list.querySelector('.cf-funds-pagination').getBoundingClientRect(),input=document.getElementById('cf-disbursement-query'),tab=document.querySelector('.cf-list-tabs button');return{entry:'${entry}',viewport:innerHeight,pagerBottom:pager.bottom,overflow:document.documentElement.scrollWidth>innerWidth+1,inputWidth:input.getBoundingClientRect().width,inputBorder:getComputedStyle(input).borderRadius,tabRadius:getComputedStyle(tab).borderRadius,empty:list.classList.contains('is-empty'),visibleRows:[...list.querySelectorAll('tbody tr')].filter(row=>{const r=row.getBoundingClientRect(),box=list.querySelector('.cf-table-wrap').getBoundingClientRect();return r.top>=list.querySelector('thead').getBoundingClientRect().bottom-1&&r.bottom<=box.bottom+1;}).length,jumpAligned:!list.querySelector('.cf-pagination-jump')||Math.abs(list.querySelector('.cf-pagination-jump input').getBoundingClientRect().top-list.querySelector('.cf-pagination-jump button').getBoundingClientRect().top)<3}})()`);
        console.log(JSON.stringify({width,height,zoom,...layout}));
        await fs.writeFile(path.join(directory,`secondary-${entry}-${width}-${zoom}.png`),(await win.webContents.capturePage()).toPNG());
        assert(!layout.overflow&&layout.pagerBottom<=layout.viewport+1);assert(layout.empty||layout.visibleRows>=3,'Secondary table has too little visible space');assert(layout.jumpAligned,'Jump controls split across lines');assert(layout.inputWidth>=150&&parseFloat(layout.inputBorder)>0&&parseFloat(layout.tabRadius)>0,'Unstyled secondary controls');result.layouts.push({width,height,zoom,...layout});
      }
      await js(`database.disbursementBatches=structuredClone(secondaryBatches);ContractFeeWorkspace.loadDatabase().then(()=>ContractFeeWorkspace.render());`);
    }
    Object.assign(result,{ok:true,syntheticOnly:true,productionDataAccessed:false,electron:process.versions.electron});
    await fs.writeFile(path.join(directory,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  } catch(error) { console.error(error);await fs.writeFile(path.join(directory,'failure.txt'),error.stack);process.exitCode=1; }
  finally { clearTimeout(deadline);win?.destroy();app.exit(process.exitCode||0); }
});
