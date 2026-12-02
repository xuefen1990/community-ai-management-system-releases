'use strict';
(function(root) {
 const E = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let report = null, inflight = null, identity = '', listeners = false;
 const accountKey = status => JSON.stringify({accountId:status.account?.id,ownerId:status.account?.mainAccountId||status.account?.id});
 async function request(api, key, query = '', body) {
  if (accountKey(await api.getLocalAuthStatus()) !== key) throw Error('账号已切换，请重新检查');
  const result = await api.businessRequest({
   path: '/api/v3/funds-workbooks' + query,
   method: body ? 'PATCH' : 'GET',
   ...(body ? {body:{...body,workspaceContext:JSON.parse(key)}} : {}),
  });
  if (!result.ok) throw Object.assign(Error(result.error?.message || result.error || '居民关联未完成'), {code:result.error?.code});
  if (accountKey(await api.getLocalAuthStatus()) !== key) throw Error('账号已切换，请重新检查');
  return result.data;
 }
 function render() {
  const target = document.getElementById('funds-resident-link-status');
  if (!target) return;
  const pending = report?.issues?.length || 0;
  const status = inflight ? '正在检查居民关联…' : report?.error || (report ? '居民关联已检查 · 待核对 ' + pending + ' 条' : '发放记录自动关联居民档案');
  target.innerHTML = '<span role="status">' + E(globalThis.CommunityWorkModeUi?.text(status) ?? status) + '</span><button type="button" class="btn btn-outline" data-funds-links="check">' + E((globalThis.CommunityWorkModeUi?.text("检查居民关联")??"检查居民关联")) + '</button>' +
   (pending ? '<button type="button" class="btn btn-outline" data-funds-links="issues">' + E((globalThis.CommunityWorkModeUi?.text("选择待核对居民")??"选择待核对居民")) + '</button>' : '');
 }
 function receive(result) {
  if (!result?.issues?.length) return;
  const issues = new Map((report?.issues || []).map(issue => [issue.sourceKey, issue]));
  for (const issue of result.issues) issues.set(issue.sourceKey, issue);
  report = {...result, issues:[...issues.values()]};
  render();
 }
 async function run(api = root.api, {refresh} = {}) {
  if (inflight) return inflight;
  inflight = (async () => {
   const status = await api.getLocalAuthStatus();
   if (!status?.authenticated) throw Error('请先登录后检查居民关联');
   const key = accountKey(status);
   identity = key;
   const preview = await request(api, key, '?residentLinks=preview');
   const next = preview.stats.changed ? await request(api, key, '', {action:'reconcile-residents',fingerprint:preview.fingerprint}) : preview;
   if (identity !== key) return null;
   report = next;
   if (preview.stats.changed) await refresh?.();
   root.dispatchEvent(new CustomEvent('funds-residents-linked'));
   return report;
  })().catch(error => { report = {error:error.message}; return report; }).finally(() => { inflight = null; render(); });
  render();
  return inflight;
 }
 function dialog(title, body) {
  document.getElementById('funds-resident-link-dialog')?.remove();
  const node = document.createElement('div');
  node.id = 'funds-resident-link-dialog';
  node.className = 'fwb-modal-backdrop';
  node.innerHTML = `<section class="fwb-modal" role="dialog" aria-modal="true" aria-label="${E(title)}"><header><h3>${E(title)}</h3><button type="button" data-funds-links="close" aria-label="关闭">×</button></header><div class="fwb-modal-content">${body}<p class="cf-error" data-funds-link-error role="alert"></p></div></section>`;
  document.body.appendChild(node);
  return node;
 }
 function showIssues() {
  const rows = (report?.issues || []).map(issue => `<tr><td>${E(issue.name)} ${E(issue.groupName)}</td><td>${E(issue.year)} · ${E(issue.projectName)}</td><td>${E(issue.reason)}</td><td><button type="button" class="btn btn-outline" data-funds-links="review" data-key="${E(issue.sourceKey)}">核对关联</button></td></tr>`).join('');
  dialog('居民关联待核对', rows ? `<div class="cf-table-wrap"><table class="cf-table"><thead><tr><th>来源姓名</th><th>年度与项目</th><th>待核对原因</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p>没有待核对资料</p>');
 }
 async function showReview(api, sourceKey, onResolved) {
  const status = await api.getLocalAuthStatus(), key = accountKey(status);
  if (!status?.authenticated) throw Error('请先登录后检查居民关联');
  const context = await request(api, key, '?'+new URLSearchParams({residentLinks:'review',sourceKey}));
  const {entry,targets,amountCents,accountTail,sourceRow} = context;
  const unresolved = targets.filter(target => target.status === 'manual');
  const blocked = unresolved.some(target => !target.candidates.length);
  const fields = unresolved.map(target => {
   const choices = target.candidates.map(candidate => {
    const details = [candidate.name, ...candidate.groups, candidate.idTail && '证件尾号 '+candidate.idTail,
     candidate.accountTails.length && '收款卡尾号 '+candidate.accountTails.join(' / ')].filter(Boolean).join(' · ');
    return `<option value="${E(candidate.id)}">${E(details)}</option>`;
   }).join('');
   return `<label>${E(target.label)} · ${E(target.name)}${choices ? `<select name="${E(target.key)}" required><option value="">${(globalThis.CommunityWorkModeUi?.text("请选择居民档案")??"请选择居民档案")}</option>${choices}</select>` : `<p>${E(target.reason)}${(globalThis.CommunityWorkModeUi?.text("。请核对原表和居民档案后重新检查。")??"。请核对原表和居民档案后重新检查。")}</p>`}</label>`;
  }).join('');
  const node = dialog('选择本次收款人', `<p>${E(entry.projectName)} · ${E(entry.name)} · ¥${(Number(amountCents||0)/100).toFixed(2)}
    ${accountTail ? ' · 原表收款卡尾号 '+E(accountTail) : ''}${sourceRow ? ' · 原表第 '+E(sourceRow)+' 行' : ''}</p>
    <form class="fwb-form">${fields}${blocked ? '' : '<label>关联依据<input name="reason" required maxlength="200" placeholder="例如：已按组别及银行卡核实"></label>'}
    <div class="cf-row-actions"><button type="button" class="btn btn-outline" data-funds-links="${onResolved ? 'close' : 'issues'}">${onResolved ? '取消' : '返回待核对'}</button>${blocked ? '' : '<button type="submit" class="btn btn-primary">确认关联</button>'}</div></form>`);
  node.querySelector('form').addEventListener('submit', async event => {
   event.preventDefault();
   const form = event.currentTarget;
   const submit = form.querySelector('[type="submit"]');
   if (blocked || submit.disabled) return;
   submit.disabled = true;
   try {
    const values = Object.fromEntries(new FormData(form));
    report = await request(api, key, '', {action:'resolve-resident-link',sourceKey,fingerprint:context.fingerprint,...values});
    root.dispatchEvent(new CustomEvent('funds-residents-linked'));
    render();
    if (onResolved) {
     await onResolved();
     node.remove();
    } else if (node.isConnected) showIssues();
   } catch (error) { node.querySelector('[data-funds-link-error]').textContent = error.message; }
   finally { submit.disabled = false; }
  });
 }
 function mount(target,api,options={}) {
  if (!target) return;
  target.id = 'funds-resident-link-status';
  target.className = 'cf-hint funds-resident-link-status';
  if (!listeners) {
   document.addEventListener('click', async event => {
    const button = event.target.closest('[data-funds-links]');
    if (!button) return;
    const action = button.dataset.fundsLinks;
    if (action === 'issues') showIssues();
    else if (action === 'close') document.getElementById('funds-resident-link-dialog')?.remove();
    else if (action === 'check') void run(api,options);
    else if (action === 'review') {
     button.disabled = true;
     try { await showReview(api,button.dataset.key); }
     catch (error) { const alert = button.closest('#funds-resident-link-dialog')?.querySelector('[data-funds-link-error]');if(alert)alert.textContent = error.message; }
     finally { button.disabled = false; }
    }
   });
   root.addEventListener('funds-resident-link-result', event => receive(event.detail));
   root.addEventListener('product-auth-required', () => {
    identity = ''; report = null;
    document.getElementById('funds-resident-link-dialog')?.remove();
    render();
   });
   listeners = true;
  }
  render();
 }
 root.FundsResidentLinking = {mount,run,receive,review:showReview,settled:()=>inflight||Promise.resolve()};
})(window);

