'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const directory = process.env.FUNDS_RESULTS_TEST_DIR;
if (!directory || !path.basename(directory).startsWith('community-funds-results-')) throw new Error('A disposable synthetic profile is required');
fsSync.mkdirSync(path.join(directory, 'user-data'), { recursive: true });
app.setPath('userData', path.join(directory, 'user-data'));
const timeout = setTimeout(() => app.exit(2), 60000);

app.whenReady().then(async () => {
  let win;
  let exitCode = 0;
  try {
    win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>资金结果隔离验证</title></head><body><section id="tab-contract-fees"><div class="cf-shell"></div></section><div id="audit-actions"><button data-cf-action="payment-results" data-id="shared-batch">旧承包费登记</button><button data-cf-action="complete-template" data-id="shared-batch">模板发放登记</button></div></body></html>'));
    const js = (source) => win.webContents.executeJavaScript(source);
    await js(`window.communityFoundation=true;window.ContractFeeExcelParser={};window.ContractFeeLedgerUI={};window.auditNotices=[];window.auditWrites=[];window.showToast=(message)=>auditNotices.push(message);window.auditDatabase={settings:{},personnel:[{id:'person-a',name:'模拟甲'},{id:'person-b',name:'模拟乙'}],contractFeeBatches:[{id:'shared-batch',status:'exported',exportedAt:'2026-11-01',items:[{id:'old-a',name:'模拟甲',groupName:'模拟组',finalAmountCents:10000,paymentStatus:'pending'},{id:'old-b',name:'模拟乙',groupName:'模拟组',finalAmountCents:20000,paymentStatus:'pending'}]}],disbursementBatches:[{id:'shared-batch',templateKey:'position_salary',categoryName:'模拟工资',period:'2026-11',batchDate:'2026-11-08',status:'printed',items:[{id:'new-a',personId:'person-a',name:'模拟甲',amountCents:30000,paymentStatus:'pending'},{id:'new-b',personId:'person-b',name:'模拟乙',amountCents:40000,paymentStatus:'pending'}]}]};window.communityFoundationApi={readDb:async()=>auditDatabase,writeDb:async(value)=>{auditWrites.push(structuredClone(value));return{ok:true};}};void 0;`);
    for (const relative of ['shared/resident-policy.generated.js', 'shared/resident-location.js', 'shared/contract-fee-model.js', 'renderer/js/funds-duplicate-review.js', 'renderer/js/contract-fee-views.js', 'renderer/js/contract-fee-workspace.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src', relative), 'utf8'));
    await win.webContents.insertCSS(':root{--primary:#059669;--bg-card:#fff;--bg-body:#f3f6f5;--bg-input:#fff;--text-primary:#263648;--text-secondary:#607385;--border-color:#d9e3e6}*{box-sizing:border-box}body{font:14px system-ui;margin:20px;background:var(--bg-body)}button{cursor:pointer}.btn{border:1px solid var(--border-color);border-radius:7px;padding:7px 12px;background:white;color:var(--text-primary);font:inherit}.btn-primary{background:var(--primary);border-color:var(--primary);color:white}');
    await win.webContents.insertCSS(await fs.readFile(path.resolve(__dirname, '../../src/renderer/css/contract-fee-workspace.css'), 'utf8'));
    await js('ContractFeeWorkspace.init(document.getElementById("tab-contract-fees")).then(()=>ContractFeeWorkspace.loadDatabase()).then(()=>true)');
    const result = await js(`(async()=>{
      const assert=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async(check)=>{for(let i=0;i<100;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('DOM save timeout');};
      const start=(action)=>document.querySelector('#audit-actions [data-cf-action="'+action+'"]').click();
      const save=()=>document.querySelector('#cf-modal-overlay .cf-modal-foot .btn-primary').click();
      start('payment-results');
      document.querySelector('[data-cf-payment-status="old-a"]').value='paid';
      document.querySelector('[data-cf-payment-status="old-b"]').value='failed';
      save();await wait(()=>auditNotices.length>0);
      assert(auditWrites.length===0,'Missing failure reason wrote data');
      assert(document.querySelector('[data-cf-payment-status="old-a"]').value==='paid','Rejected save lost input');
      document.querySelector('[data-cf-payment-note="old-b"]').value='银行退回，模拟原因';
      window.auditReadyForScreenshot=true;
      return {failureReasonBlocked:true};
    })()`);
    await fs.writeFile(path.join(directory, 'legacy-result-form.png'), (await win.webContents.capturePage()).toPNG());
    Object.assign(result, await js(`(async()=>{
      const assert=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async(check)=>{for(let i=0;i<100;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('DOM save timeout');};
      const start=(action)=>document.querySelector('#audit-actions [data-cf-action="'+action+'"]').click();
      const save=()=>document.querySelector('#cf-modal-overlay .cf-modal-foot .btn-primary').click();
      save();await wait(()=>!document.querySelector('#cf-modal-overlay'));
      assert(auditWrites.length===1,'Legacy save did not persist exactly once');
      assert(auditDatabase.contractFeeBatches[0].status==='partial','Legacy partial result missing');
      assert(auditDatabase.disbursementBatches[0].status==='printed','Legacy save changed same-ID template batch');
      start('complete-template');
      document.querySelector('[data-cf-payment-result="new-a"] [name="status"]').remove();
      const beforeNotices=auditNotices.length;save();await wait(()=>auditNotices.length>beforeNotices);
      assert(auditWrites.length===1,'Missing status became paid');
      document.querySelector('#cf-modal-overlay [data-cf-action="close-modal"]').click();
      start('complete-template');
      document.querySelector('[data-cf-payment-result="new-a"] [name="status"]').value='paid';
      document.querySelector('[data-cf-payment-result="new-a"] [name="note"]').value='首次登记';
      save();await wait(()=>!document.querySelector('#cf-modal-overlay'));
      assert(auditDatabase.disbursementBatches[0].status==='partial','Template partial result missing');
      start('complete-template');
      assert(!document.querySelector('[data-cf-payment-result="new-a"] [name="status"]'),'Paid person became editable');
      document.querySelector('[data-cf-payment-result="new-b"] [name="status"]').value='paid';
      save();await wait(()=>!document.querySelector('#cf-modal-overlay'));
      assert(auditDatabase.disbursementBatches[0].status==='completed','Template continuation incomplete');
      assert(auditDatabase.personnel.every(person=>person.disbursementHistory.length===1),'Paid history duplicated or missing');
      assert(auditDatabase.disbursementBatches[0].items[0].paymentNote==='首次登记','Existing payment note lost');
      assert(auditDatabase.contractFeeBatches[0].items[1].paymentStatus==='failed','Template save changed same-ID legacy batch');
      return {legacySaved:true,sameIdCollectionsIsolated:true,missingControlBlocked:true,templatePartialAndContinue:true,historyWrittenOnce:true,writes:auditWrites.length};
    })()`));
    assert.equal(result.writes, 3);
    result.query = await js(`(async()=>{
      const assert=(ok,message)=>{if(!ok)throw Error(message);};
      const change=(selector,value)=>{const node=document.querySelector(selector);node.value=value;node.dispatchEvent(new Event('change',{bubbles:true}));};
      const click=(selector)=>document.querySelector(selector).click();
      auditDatabase.disbursementCategories=[{id:'salary',code:'salary',name:'模拟工资'},{id:'fee',code:'other',name:'模拟承包费'}];
      auditDatabase.disbursementBatches=[{id:'partial-history',title:'模拟部分发放',templateKey:'position_salary',categoryId:'salary',categoryName:'模拟工资',status:'partial',batchDate:'2026-11-08',items:[{id:'paid-history',name:'已发模拟居民',amountCents:10000,paymentStatus:'paid'},{id:'unpaid-history',name:'待发模拟居民',amountCents:20000,paymentStatus:'failed',paymentNote:'模拟银行退回'}]},
        {id:'many-people',title:'模拟历史大批次',categoryId:'fee',categoryName:'模拟承包费',status:'completed',batchDate:'2025-09-01',items:Array.from({length:55},(_,i)=>({id:'history-person-'+i,name:'历史模拟居民'+i,groupName:'模拟组',amountCents:10000,paymentStatus:'paid'}))},
        ...Array.from({length:51},(_,i)=>({id:'query-batch-'+i,title:'模拟批次'+i,categoryId:'salary',categoryName:'模拟工资',status:'completed',batchDate:'2026-10-01',items:[{id:'query-item-'+i,name:'模拟居民'+i,amountCents:1000,paymentStatus:'paid'}]})),
        {id:'excluded-test',title:'必须排除的测试批次',isTest:true,status:'completed',items:[{amountCents:999999}]}];
      await ContractFeeWorkspace.loadDatabase();
      click('[data-cf-view="all"]');
      assert(document.querySelector('.cf-history-list').textContent.includes('53 笔'),'All-history count incorrect');
      assert(document.querySelectorAll('.cf-history-list tbody tr').length===20,'Default page size incorrect');
      const before=JSON.stringify(auditDatabase),writes=auditWrites.length;
      document.querySelector('[data-cf-funds-jump="batches"]').value='3';
      document.querySelector('[data-cf-funds-jump="batches"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      assert(document.querySelectorAll('.cf-history-list tbody tr').length===13,'Jump did not reach final page');
      change('[data-cf-funds-page-size="batches"]','10');
      assert(document.querySelector('.cf-funds-pagination strong').textContent==='第 1 / 6 页','Size change did not reset page');
      change('[data-cf-history-filter="status"]','partial');
      const row=document.querySelector('.cf-history-list tbody tr');
      assert(row.textContent.includes('1 / 2 人')&&row.textContent.includes('100.00')&&row.textContent.includes('200.00'),'Paid/pending split incorrect');
      row.click();
      assert(document.querySelector('.cf-history-detail').textContent.includes('待发模拟居民'),'Partial resident missing from drawer');
      click('[data-cf-action="close-history-detail"]');
      change('[data-cf-history-filter="status"]','');change('[data-cf-history-filter="year"]','2025');
      click('.cf-history-list tbody tr');
      assert(document.querySelectorAll('.cf-history-detail tbody tr').length===20,'Resident page size incorrect');
      document.querySelector('[data-cf-funds-jump="people"]').value='3';click('[data-cf-action="funds-list-jump"][data-scope="people"]');
      assert(document.querySelectorAll('.cf-history-detail tbody tr').length===15,'Resident jump incorrect');
      change('[data-cf-funds-page-size="people"]','50');
      assert(document.querySelectorAll('.cf-history-detail tbody tr').length===50,'Resident size change incorrect');
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      assert(!document.querySelector('.cf-history-detail'),'Escape did not close drawer');
      click('[data-cf-action="clear-disbursement-query"]');
      const menu=document.querySelector('.cf-history-list .cf-batch-more');menu.querySelector('summary').click();
      assert(menu.open,'More menu was intercepted by row selection');menu.open=false;
      assert(JSON.stringify(auditDatabase)===before&&auditWrites.length===writes,'Queries changed business data');
      return {allYearsAndCategories:true,partialAmounts:true,batchJump:true,peopleJump:true,pageSizes:true,drawerAndEscape:true,moreMenu:true,queriesReadOnly:true};
    })()`);
    const density = [];
    for (const [width, height, zoom] of [[1600, 950, 1], [1080, 720, 1], [1080, 720, 1.15]]) {
      win.setSize(width, height); win.webContents.setZoomFactor(zoom);
      const [contentWidth, contentHeight] = win.getContentSize();
      await js(`(async()=>{for(let i=0;i<100;i++){if(Math.abs(innerWidth-${contentWidth / zoom})<3&&Math.abs(innerHeight-${contentHeight / zoom})<3){await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));return;}await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Viewport zoom did not settle');})()`);
      const metrics = await js(`(()=>{const list=document.querySelector('.cf-history-list'),pager=list.querySelector('.cf-funds-pagination'),head=list.querySelector('thead'),scroll=list.querySelector('.cf-table-wrap'),box=scroll.getBoundingClientRect();return{pagerBottom:pager.getBoundingClientRect().bottom,viewport:innerHeight,headTop:head.getBoundingClientRect().top,rowHeight:list.querySelector('tbody tr').getBoundingClientRect().height,visibleRows:[...list.querySelectorAll('tbody tr')].filter(row=>{const r=row.getBoundingClientRect();return r.top>=head.getBoundingClientRect().bottom&&r.bottom<=box.bottom;}).length,horizontalPageOverflow:document.documentElement.scrollWidth>innerWidth+1};})()`);
      console.log(JSON.stringify({ width, height, zoom, ...metrics }));
      await fs.writeFile(path.join(directory, `history-${width}-${zoom}.png`), (await win.webContents.capturePage()).toPNG());
      assert(metrics.pagerBottom <= metrics.viewport + 1, 'Pager is below viewport');
      assert(metrics.headTop >= 0 && metrics.visibleRows >= 3, 'Table has too little visible space');
      assert(!metrics.horizontalPageOverflow, 'Page overflows horizontally');
      density.push({ width, height, zoom, ...metrics });
    }
    result.density = density;
    result.duplicateReview = await js(`(${require('./funds-duplicate-dom-scenarios.cjs').toString()})()`);
    await js(`(()=>{const current={id:'screenshot-current',categoryId:'salary',categoryName:'模拟工资',period:'2026年11月',batchDate:'2026-11-08',status:'printed',items:[{id:'screenshot-item',personId:'person-a',name:'模拟甲',amountCents:5000,paymentStatus:'pending'}]};const report=FundsDuplicateReview.find(auditDatabase,[{collection:'disbursementBatches',batch:current,results:[{itemId:'screenshot-item',status:'paid'}]}]);window.duplicateScreenshotPromise=FundsDuplicateReview.confirm(report,{database:auditDatabase});return true;})()`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    result.duplicateLayout = await js(`(()=>{const dialog=document.querySelector('.cf-duplicate-dialog'),footer=dialog.querySelector('.cf-modal-foot').getBoundingClientRect(),reason=dialog.querySelector('textarea').getBoundingClientRect();return{top:dialog.getBoundingClientRect().top,bottom:dialog.getBoundingClientRect().bottom,viewport:innerHeight,reasonVisible:reason.bottom<=footer.top+1,footerVisible:footer.bottom<=innerHeight};})()`);
    assert(result.duplicateLayout.top >= 0 && result.duplicateLayout.footerVisible && result.duplicateLayout.reasonVisible, 'Duplicate review input or footer is obscured');
    await fs.writeFile(path.join(directory, 'duplicate-review-1080-1.15.png'), (await win.webContents.capturePage()).toPNG());
    await js('document.querySelector("#cf-duplicate-overlay [data-action=cancel]").click();void 0');
    Object.assign(result, { ok: true, syntheticOnly: true, realDatabaseAccess: false, electron: process.versions.electron });
    await fs.writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.stack);
    await fs.writeFile(path.join(directory, 'failure.txt'), error.stack || String(error));
    exitCode = 1;
  } finally {
    clearTimeout(timeout); win?.destroy(); app.exit(exitCode);
  }
});
