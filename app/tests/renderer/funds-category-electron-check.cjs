'use strict';

// A disposable browser profile and synthetic in-memory database only.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const directory = process.env.FUNDS_CATEGORY_TEST_DIR;
if (!directory || !path.basename(directory).startsWith('community-funds-category-')) throw Error('Disposable funds UI directory required');
require('node:fs').mkdirSync(path.join(directory, 'user-data'), { recursive: true });
app.setPath('userData', path.join(directory, 'user-data'));
const deadline = setTimeout(() => app.exit(2), 60000);

app.whenReady().then(async () => {
  let win;
  try {
    win = new BrowserWindow({ show: false, width: 1600, height: 950, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const js = source => win.webContents.executeJavaScript(source);
    const rendererBase = require('node:url').pathToFileURL(path.resolve(__dirname, '../../src/renderer') + path.sep).href;
    const testHtml = path.join(directory, 'category-test.html');
    await fs.writeFile(testHtml, '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><base href="' + rendererBase + '"><title>分类办理隔离验收</title></head><body><main id="mount"></main></body></html>');
    await win.loadFile(testHtml);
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
      window.communityFoundationApi={readDb:async()=>structuredClone(database),writeDb:async value=>{database=structuredClone(value);writes++;return{ok:true}},listDisbursementPrinters:async()=>[],getLocalAuthStatus:async()=>({authenticated:true,account:owner?{id:'owner',role:'main_account'}:{id:'member',mainAccountId:'owner',role:'member'}})};void 0;`);
    for (const name of ['funds-duplicate-review.js', 'contract-fee-views.js', 'contract-fee-workspace.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src/renderer/js', name), 'utf8'));
    const result = await js(`(async()=>{
      window.check=(ok,message)=>{if(!ok)throw Error(message)};
      window.click=selector=>{const node=document.querySelector(selector);check(node,'Missing '+selector);node.click()};
      window.waitFor=async f=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10))}throw Error('UI timeout: '+JSON.stringify(notices)+' '+document.querySelector('#cf-modal-overlay')?.textContent?.slice(0,350))};
      window.settle=()=>new Promise(r=>setTimeout(r,100));
      window.sourceBatches=structuredClone(database.disbursementBatches);
      window.openCategoryCase=async (name,code='salary')=>{
        if(name==='public')code='public_service_salary';if(name==='casual')code='casual_labor';if(name==='custom')code='audit_custom';if(name==='no-template')code='audit_unconfigured';
        let category=database.disbursementCategories.find(c=>c.code===code);
        if(!category){category={id:code,code,name:code==='audit_custom'?'合成自定义类别':'合成未配置类别',active:true};database.disbursementCategories.push(category);if(code==='audit_custom')database.disbursementTemplates.push({...structuredClone(database.disbursementTemplates[0]),id:'audit-custom-template',key:'custom_audit',builtIn:false,categoryCode:code});}
        const template=database.disbursementTemplates.find(t=>t.categoryCode===code);
        const own=sourceBatches.filter(b=>b.categoryId===categoryId).map(b=>({...structuredClone(b),categoryId:category.id,categoryName:category.name,templateId:template?.id,templateKey:template?.key||'position_salary'}));
        if(['empty','no-template'].includes(name))database.disbursementBatches=[];
        else if(['single','zero'].includes(name)){const draft=own.find(b=>b.status==='draft');database.disbursementBatches=[draft];if(name==='zero'){draft.items=[];draft.title='工资结算单';}}
        else database.disbursementBatches=own;
        window.categorySnapshot=JSON.stringify(database.disbursementBatches);
        await ContractFeeWorkspace.loadDatabase();ContractFeeWorkspace.render();click('[data-cf-view="special"]');click('[data-cf-action="open-management-category"][data-id="'+category.id+'"]');
        if(name==='no-results'){document.getElementById('cf-disbursement-query').value='不存在的分类关键词';click('[data-cf-action="query-disbursement-batches"]');}
        await settle();
      };
      await ContractFeeWorkspace.init(document.getElementById('mount'));await ContractFeeWorkspace.loadDatabase();ContractFeeWorkspace.render();
      await openCategoryCase('many');click('[data-cf-action="funds-list-page"][data-page="2"]');check(document.querySelector('.cf-funds-pagination').textContent.includes('第 2 / 2 页'),'Category pagination incorrect');
      document.getElementById('cf-disbursement-query').value='合成待办1';document.getElementById('cf-disbursement-query').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));check(document.querySelectorAll('.cf-category-list tbody tr').length===11,'Category search incorrect');check(document.querySelector('.cf-funds-pagination').textContent.includes('第 1 / 1 页'),'Search did not reset page');
      click('[data-cf-action="category-history"]');check(document.getElementById('cf-disbursement-query').value===''&&document.querySelector('.cf-history-table').textContent.includes('合成工资批次1'),'Category history retained old search');
      await openCategoryCase('zero');check(document.querySelector('.cf-next-action').textContent==='添加人员','Zero draft has wrong action');check(!document.querySelector('.cf-category-list [data-cf-action="preview-template-sync"]')&&!document.querySelector('.cf-category-list [data-cf-action="preview-template"]')&&!document.querySelector('.cf-category-list [data-cf-action="copy-disbursement-batch"]'),'Empty draft exposes irrelevant actions');check(document.getElementById('cf-category-reuse-hint'),'Reuse explanation absent');click('.cf-next-action');await waitFor(()=>document.getElementById('disbursement-workbench'));click('#disbursement-workbench [data-action="close"]');await waitFor(()=>!document.getElementById('disbursement-workbench'));
      check(JSON.stringify(database.disbursementBatches)===categorySnapshot&&writes===0,'Category editing entry wrote data');
      return {categoryScopedQuery:true,pagination:true,enterSearch:true,historyClearsQuery:true,zeroDraftEditor:true,zeroDraftActions:true,visibleReuseReason:true,browsingNoWrite:true};
    })()`);
    result.layouts=[];result.menus=[];
    for(const [width,height,zoom] of [[1600,950,1],[1080,720,1],[1080,720,1.15]]){
      win.setSize(width,height);win.webContents.setZoomFactor(zoom);
      const [cw,ch]=win.getContentSize();await js(`waitFor(()=>Math.abs(innerWidth-${cw/zoom})<3&&Math.abs(innerHeight-${ch/zoom})<3)`);
      for(const entry of ['many','single','zero','empty','no-results','no-template','public','casual','custom']){
        await js(`openCategoryCase('${entry}')`);
        const layout=await js(`(()=>{const list=document.querySelector('.cf-category-list'),scroll=list.querySelector('.cf-table-wrap'),head=list.querySelector('thead'),pager=list.querySelector('.cf-funds-pagination').getBoundingClientRect(),rows=[...list.querySelectorAll('tbody tr')];return{entry:'${entry}',viewport:innerHeight,pagerBottom:pager.bottom,overflow:document.documentElement.scrollWidth>innerWidth+1,empty:list.classList.contains('is-empty'),rows:rows.length,visibleRows:rows.filter(row=>{const r=row.getBoundingClientRect();return r.top>=head.getBoundingClientRect().bottom-1&&r.bottom<=scroll.getBoundingClientRect().bottom+1;}).length,verticalOverflow:scroll?scroll.scrollHeight>scroll.clientHeight+1:false,tableOverflow:scroll?scroll.scrollWidth>scroll.clientWidth+1:false,templateCount:document.querySelector('.cf-category-identity p').textContent,headingHeight:document.querySelector('.cf-management-detail').getBoundingClientRect().height}})()`);
        result.layouts.push({width,height,zoom,...layout});
        await fs.writeFile(path.join(directory,`${entry}-${width}-${zoom}.png`),(await win.webContents.capturePage()).toPNG());
        assert(!layout.overflow&&layout.pagerBottom<=layout.viewport+1,'Category viewport overflow');assert(layout.empty||layout.visibleRows>=Math.min(3,layout.rows),'Category list too short');assert(!layout.tableOverflow,'Simple category columns require horizontal scrolling');if(entry!=='no-template')assert(layout.templateCount.includes('1 个可用模板'),'Category template fixture missing');if(['single','zero'].includes(entry))assert(!layout.verticalOverflow,'Single batch has needless scrollbar');
        if(entry==='many'){
          const menu=await js(`(async()=>{const scroll=document.querySelector('.cf-category-list .cf-table-wrap');scroll.scrollTop=scroll.scrollHeight;await settle();const head=document.querySelector('.cf-category-list thead th').getBoundingClientRect();check(Math.abs(head.top-scroll.getBoundingClientRect().top)<2,'Sticky category header moved');const details=document.querySelector('.cf-category-list tbody tr:last-child .cf-batch-more'),summary=details.querySelector('summary');summary.click();await settle();const panel=details.querySelector('div'),r=panel.getBoundingClientRect(),anchor=summary.getBoundingClientRect(),action=panel.querySelector('[data-cf-action="preview-template"]'),a=action.getBoundingClientRect(),hit=document.elementFromPoint(a.left+a.width/2,a.top+a.height/2);check(r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,'Menu outside viewport');check(hit===action||action.contains(hit),'Menu action clipped or covered');const position={top:r.top,bottom:r.bottom,viewport:innerHeight,opensUp:r.bottom<=anchor.top+1,headerSticky:true,actionHit:true};window.lastCategoryMenu=details;return position;})()`);
          assert(menu.opensUp,'Bottom menu did not open upward');result.menus.push({width,height,zoom,...menu});await fs.writeFile(path.join(directory,`menu-${width}-${zoom}.png`),(await win.webContents.capturePage()).toPNG());
          await js(`(async()=>{lastCategoryMenu.querySelector('[data-cf-action="preview-template"]').click();await waitFor(()=>document.getElementById('disbursement-workbench'));check(!lastCategoryMenu.open,'Selected menu remained open');click('#disbursement-workbench [data-action="close"]');await waitFor(()=>!document.getElementById('disbursement-workbench'));const scroll=document.querySelector('.cf-category-list .cf-table-wrap');scroll.scrollTop=scroll.scrollHeight;await settle();window.lastCategoryMenu=document.querySelector('.cf-category-list tbody tr:last-child .cf-batch-more');const summary=lastCategoryMenu.querySelector('summary');summary.click();await settle();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));check(!lastCategoryMenu.open&&document.activeElement===summary,'Escape did not close/focus menu');summary.click();await settle();document.querySelector('.cf-management-detail h3').click();check(!lastCategoryMenu.open,'Outside click did not close menu');summary.click();await settle();document.querySelector('.cf-category-list .cf-table-wrap').dispatchEvent(new Event('scroll'));check(!lastCategoryMenu.open,'Scroll did not close menu');check(writes===0&&JSON.stringify(database.disbursementBatches)===categorySnapshot,'Menu browsing wrote data');})()`);
        }
      }
    }
    Object.assign(result,{ok:true,syntheticOnly:true,productionDataAccessed:false,electron:process.versions.electron});
    await fs.writeFile(path.join(directory,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
  } catch(error) { console.error(error);await fs.writeFile(path.join(directory,'failure.txt'),error.stack);process.exitCode=1; }
  finally { clearTimeout(deadline);win?.destroy();app.exit(process.exitCode||0); }
});
