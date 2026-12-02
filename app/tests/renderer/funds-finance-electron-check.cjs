'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const directory = process.env.FUNDS_FINANCE_TEST_DIR;
if (!directory || !path.basename(directory).startsWith('community-funds-finance-')) throw Error('A disposable synthetic profile is required');
require('node:fs').mkdirSync(path.join(directory, 'user-data'), { recursive: true });
app.setPath('userData', path.join(directory, 'user-data'));
const deadline = setTimeout(() => app.exit(2), 60000);
app.whenReady().then(async () => {
  let win;
  try {
    await fs.mkdir(directory, { recursive: true });
    win = new BrowserWindow({ show: false, width: 1600, height: 950, webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>资金流水隔离验证</title><body><main id="original"><input id="draft" value="原输入保留"></main></body></html>'));
    const js = value => win.webContents.executeJavaScript(value);
    for (const name of ['shared/funds-finance-links.js', 'renderer/js/funds-finance-ui.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src', name), 'utf8'));
    await win.webContents.insertCSS(await fs.readFile(path.resolve(__dirname, '../../src/renderer/css/funds-finance.css'), 'utf8'));
    await js(`window.ffDatabase={settings:{},personnel:[],disbursementBatches:[{id:'batch',title:'模拟十一月工资',period:'2026年11月',status:'partial',items:[{id:'paid',name:'模拟甲',amountCents:10000,paymentStatus:'paid'},{id:'failed',name:'模拟乙',amountCents:20000,paymentStatus:'failed'}]}],finances:[{id:'flow',type:'expense',date:'2026-11-09',amount:150,summary:'模拟工资银行出账',counterparty:'模拟银行代发',counterpartyAccount:'000012345678901234',bankTransactionNo:'SYNTHETIC-001',sourceRaw:[0,false]},...Array.from({length:44},(_,i)=>({id:'other-'+i,type:'expense',date:'2026-11-08',amount:5,summary:'其他模拟流水'+i}))]};window.ffWrites=0;window.ffMember=false;window.ffDeny=false;window.api={getLocalAuthStatus:async()=>({authenticated:true,account:ffMember?{id:'member',mainAccountId:'owner',role:'member'}:{id:'owner',role:'main_account'}})};window.communityFoundationApi={readDb:async()=>structuredClone(ffDatabase),writeDb:async(value)=>{if(ffDeny)throw Error('模拟写入失败');FundsFinanceLinks.assertTransition(ffDatabase,value);ffDatabase=structuredClone(value);ffWrites++;return{ok:true};}};window.ffOpen=()=>{window.ffClosed=FundsFinanceUI.open({collection:'disbursementBatches',batchId:'batch'});};void 0;`);
    await js('ffOpen();window.ffSecond=FundsFinanceUI.open({collection:"disbursementBatches",batchId:"batch"});void 0');
    const result = await js(`(async()=>{
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async(checker)=>{for(let i=0;i<150;i++){if(checker())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI timeout');};
      const click=action=>document.querySelector('[data-ff-action="'+action+'"]').click();
      const set=(name,value)=>{document.querySelector('[name="'+name+'"]').value=value;};
      const choose=id=>{const node=document.querySelector('input[name="finance"][value="'+id+'"]');node.checked=true;node.dispatchEvent(new Event('change',{bubbles:true}));};
      await wait(()=>document.getElementById('ff-overlay'));check(await ffSecond===false&&document.querySelectorAll('#ff-overlay').length===1,'Rapid open created duplicate dialogs');
      click('close');await ffClosed;check(ffWrites===0,'Cancel wrote data');ffOpen();await wait(()=>document.getElementById('ff-overlay'));
      check(document.querySelectorAll('tbody tr').length===20,'Expected 20 per page');
      click('next');check(document.querySelector('.ff-pager').textContent.includes('第 2 / 3 页'),'Second page absent');
      set('query','SYNTHETIC-001');click('search');check(document.querySelectorAll('tbody tr').length===1,'Transaction search failed');choose('flow');
      set('amount','100.001');set('reason','精确核对');click('save');await wait(()=>!document.querySelector('[data-ff-action="close"]').disabled);
      check(ffWrites===0&&document.querySelector('[name="amount"]').value==='100.001','Invalid amount wrote or input lost');
      check(document.querySelector('.ff-error').textContent.length>0,'Validation error absent');
      set('amount','100.00');set('reason','');click('save');check(ffWrites===0,'Empty reason wrote');
      set('reason','切换身份后不应保存');ffMember=true;click('save');await wait(()=>document.querySelector('.ff-error').textContent.includes('主账号'));check(ffWrites===0,'Account switch wrote');ffMember=false;
      set('reason','工资批次合并银行出账核对');ffDeny=true;click('save');await wait(()=>document.querySelector('.ff-error').textContent.includes('模拟写入失败'));
      check(ffWrites===0&&document.querySelector('[name="reason"]').value==='工资批次合并银行出账核对','Failed save lost reason');ffDeny=false;
      ffDatabase.finances[0].summary='模拟更正后的银行出账';click('save');await wait(()=>document.querySelector('.ff-error').textContent.includes('已变化'));check(ffWrites===0,'Stale source was saved');
      click('refresh');await wait(()=>document.querySelector('.ff-message').textContent.includes('最新资料'));click('save');await wait(()=>ffWrites===1);
      check(FundsFinanceLinks.summary(ffDatabase,{collection:'disbursementBatches',batchId:'batch'}).status==='matched','Amounts not reconciled');
      check(ffDatabase.finances[0].amount===150&&ffDatabase.finances[0].counterpartyAccount==='000012345678901234','Bank data changed');
      check(JSON.stringify(ffDatabase.finances[0].sourceRaw)==='[0,false]','Original zero/false changed');
      check(ffDatabase.disbursementBatches[0].items[1].paymentStatus==='failed','Failed recipient changed');
      document.querySelector('[data-ff-remove="flow"]').click();set('reason','发现选错凭证，保留解除依据');click('save');await wait(()=>ffWrites===2);
      check(ffDatabase.finances[0].fundsReconciliation.history.length===2,'Unlink history missing');
      check(document.querySelector('[data-ff-history]').textContent.includes('发现选错凭证，保留解除依据'),'Batch unlink explanation not visible');
      check(FundsFinanceLinks.summary(ffDatabase,{collection:'disbursementBatches',batchId:'batch'}).status==='unlinked','Unlink failed');
      check(FundsFinanceUI.recordHtml(ffDatabase.finances[0]).includes('发现选错凭证'),'Finance detail history absent');
      click('close');await ffClosed;check(!document.getElementById('ff-overlay')&&!document.getElementById('original').inert,'Modal did not restore page');check(document.getElementById('draft').value==='原输入保留','Original input changed');
      ffMember=true;let denied=false;try{await FundsFinanceUI.open({collection:'disbursementBatches',batchId:'batch'});}catch(e){denied=e.message.includes('主账号');}check(denied&&!document.getElementById('ff-overlay'),'Member opened financial records');ffMember=false;
      return {rapidOpenSingleDialog:true,cancelNoWrite:true,pagination:true,transactionSearch:true,invalidAmountBlocked:true,reasonRequired:true,accountSwitchBlocked:true,failedSavePreservesInputs:true,staleSourceBlocked:true,reloadAndLink:true,unlinkHistory:true,originalDataPreserved:true,modalRestore:true,memberDenied:true};
    })()`);
    await js('ffOpen();void 0');
    await js(`(async()=>{for(let i=0;i<100&&!document.getElementById('ff-overlay');i++)await new Promise(r=>setTimeout(r,10));document.querySelector('input[name="finance"][value="flow"]').dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[name="reason"]').value='用于展示的合成资料，尚未保存';return true;})()`);
    result.layouts = [];
    for (const [width, height, zoom] of [[1600, 950, 1], [1080, 720, 1], [1080, 720, 1.15]]) {
      win.setSize(width, height); win.webContents.setZoomFactor(zoom);
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      const layout = await js(`(()=>{const footer=document.querySelector('.ff-dialog footer').getBoundingClientRect(),head=document.querySelector('.ff-dialog header').getBoundingClientRect(),input=document.querySelector('[name="reason"]').getBoundingClientRect();return{viewport:innerHeight,headTop:head.top,footerBottom:footer.bottom,reasonTop:input.top,reasonBottom:input.bottom,horizontalOverflow:document.documentElement.scrollWidth>innerWidth,bodyScroll:document.querySelector('.ff-body').scrollHeight>document.querySelector('.ff-body').clientHeight};})()`);
      assert(layout.headTop >= 0 && layout.footerBottom <= layout.viewport && layout.reasonTop > 0 && layout.reasonBottom <= layout.viewport);
      assert.equal(layout.horizontalOverflow, false);
      result.layouts.push({ width, height, zoom, ...layout });
      await fs.writeFile(path.join(directory, `funds-finance-${width}-${zoom}.png`), (await win.webContents.capturePage()).toPNG());
    }
    result.syntheticOnly = true; result.productionDataAccessed = false; result.electron = process.versions.electron; result.ok = true;
    await fs.writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
  } catch (error) { await fs.writeFile(path.join(directory, 'failure.txt'), error.stack); console.error(error); process.exitCode = 1; }
  finally { clearTimeout(deadline); win?.destroy(); app.exit(process.exitCode || 0); }
});
