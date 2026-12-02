'use strict';
// Read-only inputs; every operation below targets disposable, private copies.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { JsonDatabaseStore } = require('../../src/main/database-store');
const { FoundationAuthService } = require('../../src/main/foundation-auth-service');
const { FoundationWorkspaceService } = require('../../src/main/foundation-workspace-service');
const { FoundationBusinessService } = require('../../src/main/foundation-business-service');
const { domainRows } = require('../../src/main/foundation-domains');
const model = require('../../src/shared/contract-fee-model');
const links = require('../../src/shared/funds-finance-links');
const directory = process.env.FUNDS_HISTORY_TEST_DIR;
const sources = [process.env.FUNDS_HISTORY_SOURCE, process.env.FUNDS_CURRENT_SOURCE];
if (!directory || !path.basename(directory).startsWith('community-funds-history-') || sources.some(p => !path.isAbsolute(p || ''))) throw Error('Explicit read-only sources and disposable output are required');
require('node:fs').mkdirSync(path.join(directory, 'private/electron'), { recursive: true, mode: 0o700 });
app.setPath('userData', path.join(directory, 'private/electron'));
app.on('window-all-closed', () => {}); // Let private-copy cleanup finish before exiting.
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const timer = setTimeout(() => app.exit(2), 120000);
app.whenReady().then(async () => {
  let win, service, business, writes = 0;
  const result = { productionDataWritten: false, networkRequestsAllowed: false, syntheticTransactionsUsed: true, realPaymentExecuted: false };
  try {
    const buffers = await Promise.all(sources.map(file => fs.readFile(file))), hashes = buffers.map(hash);
    const raw = buffers.map(bytes => { const value = JSON.parse(bytes); return value.data || value; });
    const legacy = structuredClone(raw[0]); model.normalizeDisbursementCollections(legacy);
    const original = legacy.disbursementBatches.find(batch => batch.status === 'completed' && !batch.isTest && batch.period && batch.items.length > 1 && model.disbursementResidentSyncPlan(model.copyDisbursementBatch(batch, legacy.personnel, { id: 'preflight-copy' }), legacy.personnel, {}).every(row => row.status === 'matched'));
    assert(original, 'No safe historical batch with resolved recipients available');
    const originalSnapshot = structuredClone(original), batchId = 'isolated-history-copy', copied = model.copyDisbursementBatch(original, legacy.personnel, { id: batchId });
    copied.status = 'printed'; copied.printedAt = new Date().toISOString();
    legacy.disbursementBatches.push(copied);
    const total = copied.items.reduce((n, row) => n + row.amountCents, 0), first = Math.floor(total / 2);
    assert(Number.isSafeInteger(total) && first > 0 && total - first > 0);
    const synthetic = [{ id: 'acceptance-flow-one', type: 'expense', date: '2026-11-09', amountCents: first, summary: '隔离验收专用支出一（非真实流水）' }, { id: 'acceptance-flow-two', type: 'expense', date: '2026-11-09', amountCents: total - first, summary: '隔离验收专用支出二（非真实流水）' }];
    legacy.finances = [...(legacy.finances || []), ...synthetic]; legacy.financeRecords = [...(legacy.financeRecords || []), ...structuredClone(synthetic)];
    const store = new JsonDatabaseStore({ userDataPath: path.join(directory, 'private/legacy') }); await store.write(legacy);
    const identity = { authenticated: true, account: { id: 'isolated-acceptance-owner', role: 'main_account', mainAccountId: 'isolated-acceptance-owner' }, entitlement: { type: 'licensed' } };
    const auth = new FoundationAuthService({ authService: { getStatus: async () => structuredClone(identity) } });
    service = new FoundationWorkspaceService({ store, auth }); business = new FoundationBusinessService({ store, authorize: value => auth.authorize(value) });
    const preload = path.join(directory, 'private/preload.cjs');
    await fs.writeFile(preload, `const{contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('api',{readFoundationWorkspace:()=>ipcRenderer.invoke('funds-qa:read'),writeFoundationWorkspace:value=>ipcRenderer.invoke('funds-qa:write',value),getLocalAuthStatus:()=>ipcRenderer.invoke('funds-qa:identity'),businessRequest:value=>ipcRenderer.invoke('funds-qa:business',value)});`, { mode: 0o600 });
    const guarded = callback => (event, value) => { if (!win || win.isDestroyed() || event.sender.isDestroyed()) return null; if (event.sender.id !== win.webContents.id) throw Error('Unexpected test sender'); return callback(value); };
    ipcMain.handle('funds-qa:read', guarded(() => service.read()));
    ipcMain.handle('funds-qa:write', guarded(async value => { const answer = await service.write(value); writes++; return answer; }));
    ipcMain.handle('funds-qa:identity', guarded(() => structuredClone(identity)));
    ipcMain.handle('funds-qa:business', guarded(value => { assert(/^\/api\/v3\/finance(?:-|\/|$)/.test(value.path)); return business.request(value); }));
    win = new BrowserWindow({ show: false, width: 1280, height: 850, webPreferences: { preload, partition: 'funds-history-private', contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: true, backgroundThrottling: false } });
    win.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/i.test(details.url) }));
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body><section id="tab-contract-fees"><div class="cf-shell"></div></section><div id="actions"><button data-cf-action="complete-template" data-id="isolated-history-copy">隔离验收登记</button><button data-cf-action="finance-link" data-id="isolated-history-copy">隔离验收流水核对</button></div><section id="finance-host"></section></body></html>'));
    const js = value => win.webContents.executeJavaScript(value);
    const workspaceApi = (await fs.readFile(path.resolve(__dirname, '../../src/renderer/foundation/workspace-api.mjs'), 'utf8')).replace('export function workspaceApi', 'function workspaceApi');
    await js(workspaceApi + '\nwindow.communityFoundationApi=workspaceApi(window.api);window.communityFoundation=true;window.ContractFeeExcelParser={};window.ContractFeeLedgerUI={};window.showToast=()=>{};void 0;');
    for (const file of ['shared/resident-policy.generated.js', 'shared/resident-location.js', 'shared/contract-fee-model.js', 'shared/funds-finance-links.js', 'renderer/js/funds-finance-ui.js', 'renderer/js/funds-duplicate-review.js', 'renderer/js/contract-fee-views.js', 'renderer/js/contract-fee-workspace.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src', file), 'utf8'));
    for (const file of ['contract-fee-workspace.css', 'funds-finance.css']) await win.webContents.insertCSS(await fs.readFile(path.resolve(__dirname, '../../src/renderer/css', file), 'utf8'));
    await js('ContractFeeWorkspace.init(document.getElementById("tab-contract-fees")).then(()=>ContractFeeWorkspace.loadDatabase()).then(()=>true)');
    result.historicalFlow = await js(`(async()=>{
      const check=(value,message)=>{if(!value)throw Error(message);};
      const wait=async(fn)=>{for(let i=0;i<300;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('Historical workflow timed out');};
      const start=()=>document.querySelector('#actions [data-cf-action="complete-template"]').click();
      const save=()=>document.querySelector('[data-cf-action="save-template-payment-results"]').click();
      start();await wait(()=>document.querySelector('[data-cf-payment-result]'));
      const rows=[...document.querySelectorAll('[data-cf-payment-result]')];window.qaRecipientCount=rows.length;
      rows[0].querySelector('[name="status"]').value='paid';rows[0].querySelector('[name="note"]').value='隔离副本第一笔';save();
      await wait(()=>document.getElementById('cf-duplicate-overlay'));
      document.querySelector('#cf-duplicate-overlay [data-action="cancel"]').click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      check(document.querySelector('[data-cf-payment-result] [name="note"]').value==='隔离副本第一笔','Cancel lost historical input');
      save();await wait(()=>document.getElementById('cf-duplicate-overlay'));document.querySelector('#cf-duplicate-reason').value='历史资料独立副本重复提醒验收，不代表真实发放';document.querySelector('#cf-duplicate-overlay [data-action="continue"]').click();
      await wait(()=>!document.getElementById('cf-modal-overlay'));
      let current=(await api.readFoundationWorkspace()).database.disbursementBatches.find(b=>b.id==='isolated-history-copy');check(current.status==='partial','Historical partial result missing');
      start();await wait(()=>document.querySelector('[data-cf-payment-result]'));check(!document.querySelector('[data-cf-payment-result]').querySelector('[name="status"]'),'Paid result editable again');
      document.querySelectorAll('[data-cf-payment-result] [name="status"]').forEach(node=>{node.value='paid';});save();
      await wait(()=>document.getElementById('cf-duplicate-overlay'));document.querySelector('#cf-duplicate-reason').value='历史副本续办验收，剩余人员逐项核对';document.querySelector('#cf-duplicate-overlay [data-action="continue"]').click();await wait(()=>!document.getElementById('cf-modal-overlay'));
      current=(await api.readFoundationWorkspace()).database.disbursementBatches.find(b=>b.id==='isolated-history-copy');check(current.status==='completed','Historical continuation incomplete');
      check(current.duplicatePaymentReviews.length===2,'Historical review audit missing');
      document.querySelector('#actions [data-cf-action="finance-link"]').click();await wait(()=>document.getElementById('ff-overlay'));
      const choose=id=>{const node=document.querySelector('input[name="finance"][value="'+id+'"]');node.checked=true;node.dispatchEvent(new Event('change',{bubbles:true}));};
      const link=async(id,reason)=>{choose(id);document.querySelector('[name="reason"]').value=reason;document.querySelector('[data-ff-action="save"]').click();await wait(()=>document.querySelector('.ff-message')?.textContent.includes('已保存关联'));};
      await link('acceptance-flow-one','隔离合成流水第一笔');check(document.querySelector('.ff-status').textContent==='部分关联','First split status incorrect');
      await link('acceptance-flow-two','隔离合成流水第二笔');check(document.querySelector('.ff-status').textContent==='金额已对齐','Split reconciliation incomplete');
      document.querySelector('[data-ff-action="close"]').click();await wait(()=>!document.getElementById('ff-overlay'));
      const read=await api.businessRequest({method:'GET',path:'/api/v3/finance-records/acceptance-flow-one'}),source=read.data.record || read.data.item || read.data;
      const response=await api.businessRequest({method:'PATCH',path:'/api/v3/finance-records/acceptance-flow-one',body:{baseVersion:source.version,changes:{summary:'隔离验收更正摘要（非真实流水）'}}});check(response.ok,'Source edit rejected');
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));document.querySelector('#actions [data-cf-action="finance-link"]').click();await wait(()=>document.getElementById('ff-overlay'));check(document.querySelector('.ff-status').textContent==='待复核','Changed source not flagged');
      document.querySelector('[data-ff-edit="acceptance-flow-one"]').click();document.querySelector('[name="reason"]').value='更正摘要后重新核对';document.querySelector('[data-ff-action="save"]').click();await wait(()=>document.querySelector('.ff-status')?.textContent==='金额已对齐');
      for(const id of ['acceptance-flow-one','acceptance-flow-two']){document.querySelector('[data-ff-remove="'+id+'"]').click();document.querySelector('[name="reason"]').value='隔离验收结束，解除合成关联';document.querySelector('[data-ff-action="save"]').click();await wait(()=>document.querySelector('.ff-message')?.textContent.includes('已解除'));}
      check(document.querySelector('.ff-status').textContent==='未关联','Unlink status incorrect');check(document.querySelector('[data-ff-history]').textContent.includes('隔离验收结束'),'Unlink reason not visible');document.querySelector('[data-ff-action="close"]').click();await wait(()=>!document.getElementById('ff-overlay'));
      return{recipientCount:qaRecipientCount,cancelPreservesInputs:true,partialThenComplete:true,duplicateReviewRequired:true,splitReconciliation:true,changedSourceReview:true,reconfirmation:true,unlinkAndHistory:true};
    })()`);
    const reopened = await new JsonDatabaseStore({ userDataPath: path.join(directory, 'private/legacy') }).read(), ref = { collection: 'disbursementBatches', batchId };
    const finalBatch = reopened.disbursementBatches.find(b => b.id === batchId);
    assert.deepEqual(reopened.disbursementBatches.find(b => b.id === original.id), originalSnapshot);
    assert.equal(links.batchHistory(reopened, ref).length, 5);
    assert.equal(reopened.personnel.reduce((n, p) => n + (p.disbursementHistory || []).filter(row => row.batchId === batchId).length, 0), copied.items.length);
    for (const person of legacy.personnel) {
      const after = reopened.personnel.find(row => row.id === person.id);
      assert.deepEqual(after.customFields, person.customFields);
      assert.deepEqual(after.identityCardHistory, person.identityCardHistory);
      for (const field of ['bankAccounts', 'disbursementHistory', 'farmlandSubsidyHistory', 'importSources']) for (const item of person[field] || []) {
        const comparable = value => { const copy = structuredClone(value); if (field === 'bankAccounts') delete copy.updatedAt; return JSON.stringify(copy); };
        assert((after[field] || []).some(value => comparable(value) === comparable(item)), 'A historical resident entry changed');
      }
    }
    assert.equal(finalBatch.status, 'completed'); result.originalHistoricalBatchUnchanged = true; result.residentHistoryWrittenOnce = true; result.bankAccountsAndOriginalHistoryPreserved = true; result.hiddenFieldsPreserved = true; result.reopenAuditPassed = true;
    for (const file of ['shared/finance-category-rules.js', 'shared/finance-import-review.js', 'shared/finance-chart-groups.js', 'shared/finance-default-period.js', 'shared/finance-workspace-presentation.js', 'renderer/js/finance-workspace-ui.js']) await js(await fs.readFile(path.resolve(__dirname, '../../src', file), 'utf8'));
    await js('CommunityFinanceWorkspace.mount(document.getElementById("finance-host")).then(()=>true)');
    result.financeDetail = await js(`(async()=>{const wait=async(fn)=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('Finance detail timeout');};document.querySelector('[data-detail-id="acceptance-flow-one"]').click();await wait(()=>document.querySelector('.ff-record'));if(!document.querySelector('.ff-record').textContent.includes('隔离验收结束'))throw Error('Finance history absent');document.querySelector('.ff-record [data-ff-batch]').click();await wait(()=>document.getElementById('ff-overlay'));document.querySelector('[data-ff-action="close"]').click();return{realDetailComponent:true,historyVisible:true,batchDialogOpened:true};})()`);
    // Current workspace is kept separate: no historical residents or batches are mixed in.
    const current = structuredClone(raw[1]), currentStore = new JsonDatabaseStore({ userDataPath: path.join(directory, 'private/current') });
    const expense = links.financeRows(current).find(row => links.expense(row) && links.cents(row) > 0); assert(expense, 'No current expense available');
    const currentRef = { collection: 'disbursementBatches', batchId: 'isolated-current-batch' };
    (current.disbursementBatches ||= []).push({ id: currentRef.batchId, title: '隔离验收批次（非真实发放）', status: 'completed', items: [{ id: 'synthetic-paid', amountCents: links.cents(expense), paymentStatus: 'paid' }] });
    await currentStore.write(current);
    const currentService = new FoundationWorkspaceService({ store: currentStore, auth }), baseline = domainRows(current, '/finance-records');
    const sum = rows => rows.reduce((n, row) => n + (row.recordType === 'income' ? row.amountCents : -row.amountCents), 0);
    const a = await currentService.read(), after = structuredClone(a.database); links.setLink(after, currentRef, expense.id, links.cents(expense), '仅验证当前流水副本，非真实业务对应'); await currentService.write({ before: a.database, after, token: a.token });
    const b = await currentService.read(), released = structuredClone(b.database); links.removeLink(released, currentRef, expense.id, '独立副本验收解除'); await currentService.write({ before: b.database, after: released, token: b.token });
    const finalCurrent = await new JsonDatabaseStore({ userDataPath: path.join(directory, 'private/current') }).read();
    assert.equal(domainRows(finalCurrent, '/finance-records').length, baseline.length); assert.equal(sum(domainRows(finalCurrent, '/finance-records')), sum(baseline));
    assert.deepEqual(finalCurrent.personnel, current.personnel);
    for (const collection of ['finances', 'financeRecords']) for (const row of current[collection] || []) {
      const after = finalCurrent[collection].find(item => item.id === row.id), originalFields = structuredClone(row), savedFields = structuredClone(after);
      delete originalFields.fundsReconciliation; delete savedFields.fundsReconciliation; assert.deepEqual(savedFields, originalFields);
    }
    result.currentFinanceCopy = { recordCount: baseline.length, associateAndUnlinkPassed: true, financialTotalsUnchanged: true, residentsUnchanged: true, usedSyntheticBatch: true };
    result.sourcesUnchanged = (await Promise.all(sources.map(file => fs.readFile(file)))).map(hash).every((value, i) => value === hashes[i]); assert(result.sourcesUnchanged);
    result.sourceHashes = { historical: hashes[0], current: hashes[1] }; result.workspaceWrites = writes; result.privateCopiesRemoved = true; result.ok = true; result.electron = process.versions.electron;
  } catch (error) { await fs.writeFile(path.join(directory, 'private-failure.txt'), error.stack, { mode: 0o600 }); console.error('Historical acceptance failed; private failure log retained locally.'); process.exitCode = 1; }
  finally {
    clearTimeout(timer); win?.destroy();
    if (!process.exitCode) {
      await fs.rm(path.join(directory, 'private'), { recursive: true, force: true });
      result.privateCopiesRemoved = !require('node:fs').existsSync(path.join(directory, 'private/legacy')) && !require('node:fs').existsSync(path.join(directory, 'private/current'));
      await fs.writeFile(path.join(directory, 'result.json'), JSON.stringify(result, null, 2));
      console.log(JSON.stringify(result));
    }
    app.exit(process.exitCode || 0);
  }
});
