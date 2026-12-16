'use strict';
module.exports = async ({ js, win, drafting, store, directory, fs, path, assert }) => {
  const source = await drafting.createDraft({ documentKind: 'report', fields: { title: '合成环境清理费用报告' } });
  await drafting.saveVersion({ documentId: source.document.id, contentText: '一、工作情况\n合成测试事实，费用8888元。\n特此报告。' });
  await drafting.finalize(source.document.id);
  await js(`(async()=>{const a=__doc;a.click('#documentProfileBtn');await a.wait(()=>!a.node('#documentProfilePanel').classList.contains('hidden')&&document.querySelector('[data-memory-row]'),'memory panel');if(!a.node('#documentProfileSummary').textContent.includes('1 份'))throw Error('Final not learned');a.node('[data-memory-row] textarea').value='报告写作保持简洁，避免套话。';a.click('#documentMemoryAdd');const rows=document.querySelectorAll('[data-memory-row] textarea');rows[rows.length-1].value='先写具体事项，再写请求。';a.node('#documentProfileAutoReference').checked=false;a.click('[data-profile-kind="contract"]');await a.wait(()=>a.node('#documentProfileSummary').textContent.startsWith('合同'),'contract memory');if(a.node('#documentMemoryList').textContent.includes('特此报告'))throw Error('Kinds mixed');a.click('#documentMemoryAdd');a.node('[data-memory-row] textarea').value='合同明确验收要求。';a.click('#documentProfileSaveBtn');await a.wait(()=>a.node('#documentProfilePanel').classList.contains('hidden'),'saved memories');})()`);
  let data = await store.read(), profile = data.writingProfiles.find(item => item.userId === 'owner');
  assert.equal(profile.byKind.report.autoReference, false);
  assert(Object.values(profile.byKind.contract.memoryOverrides).includes('合同明确验收要求。'));
  await js(`(async()=>{const a=__doc;a.click('#documentProfileBtn');await a.wait(()=>!a.node('#documentProfilePanel').classList.contains('hidden'),'reopen memory');if(!a.node('[data-memory-row] textarea').value.includes('简洁'))throw Error('Memory edit lost');})()`);
  for (const width of [1600, 1024]) {
    win.setSize(width, 950);
    await js(`(()=>{const rect=__doc.node('.document-memory-card').getBoundingClientRect();if(rect.left<0||rect.right>innerWidth+1||rect.bottom>innerHeight+1)throw Error('Memory panel clipped');})()`);
    await fs.writeFile(path.join(directory, `writing-memory-${width}.png`), (await win.webContents.capturePage()).toPNG());
  }
  await js(`(async()=>{const a=__doc;a.node('[data-memory-source]').checked=false;a.click('#documentProfileSaveBtn');await a.wait(()=>a.node('#documentProfilePanel').classList.contains('hidden'),'source excluded');a.click('#documentProfileBtn');await a.wait(()=>a.node('#documentProfileSummary').textContent.includes('0 份'),'exclusion persisted');window.confirm=()=>true;a.click('#documentProfileResetBtn');await a.wait(()=>!document.querySelector('[data-memory-row]'),'cleared');a.click('[data-profile-kind="contract"]');await a.wait(()=>document.querySelector('[data-memory-row] textarea')?.value.includes('验收'),'contract retained');a.click('#documentProfileCloseBtn');})()`);
  data = await store.read();profile = data.writingProfiles.find(item => item.userId === 'owner');
  assert(profile.byKind.report.excludedDocumentIds.includes(source.document.id));
  assert(data.documentDrafts.some(item => item.id === source.document.id));
  // Exercise the real finalize IPC from the editor, opting this synthetic test out of learning.
  await js(`(async()=>{const a=__doc;await DocumentDrafting.startNew();a.click('#dwBlank');a.node('#documentEditor').innerHTML='<p>本稿仅为合成验收，不用于学习。</p>';a.node('#documentEditor').dispatchEvent(new Event('input',{bubbles:true}));a.node('#documentLearnStyle').checked=false;a.node('#documentLearnStyle').dispatchEvent(new Event('change',{bubbles:true}));await DocumentDrafting.flush();a.click('#documentFinalizeBtn');await a.wait(()=>!a.node('[data-document-pane-body="facts"]').hidden,'review panel');a.click('#dwVerified');a.click('#dwConfirm');await a.wait(()=>a.node('#documentDraftStatus').textContent.includes('已定稿'),'finalized via IPC');})()`);
  assert((await store.read()).documentDrafts.some(item => item.styleLearningAllowed === false && item.status === 'final'));
  return { memoryPanel: true, separateKinds: true, editsSaved: true, sourcesExcluded: true, clearRetainsOtherKindAndHistory: true, finalOptOut: true };
};
