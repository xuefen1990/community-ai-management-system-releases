'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createEmptyDatabase } = require('../../src/main/empty-database');
const { WritingProfileService, getWritingMemory } = require('../../src/main/writing-profile-service');
const { DocumentDraftingService } = require('../../src/main/document-drafting-service');
function fixture() {
  let data = createEmptyDatabase(), tick = 0;
  const calls = [], now = () => new Date(1800000000000 + tick++);
  const store = { read: async () => structuredClone(data), update: async mutate => { const draft = structuredClone(data), result = await mutate(draft); data = draft; return { result: structuredClone(result) }; } };
  const account = async () => ({ id: 'owner' });
  return { store, calls, get data() { return structuredClone(data); },
    profiles: new WritingProfileService({ databaseStore: store, getCurrentAccount: account, now }),
    drafts: new DocumentDraftingService({ databaseStore: store, getCurrentAccount: account, now,
      aiRouter: { onlineChat: async messages => { calls.push(messages);return { content: JSON.stringify({ fields: { title: '合成费用报告' }, documentText: '合成正文。' }), provider: 'online' }; } } }) };
}
async function finalDocument(f, kind, value, learnStyle = true) {
  const created = await f.drafts.createDraft({ documentKind: kind, fields: { title: '环境清理费用' } });
  await f.drafts.saveVersion({ documentId: created.document.id, contentText: value });
  await f.drafts.finalize({ documentId: created.document.id, learnStyle });
  return created.document.id;
}
test('only own accepted finals teach separate report and contract memories; no historical facts in memory', async () => {
  const f = fixture();
  await finalDocument(f, 'report', '一、情况\n张三花费4800元，日期2026年1月1日。\n特此报告。');
  await finalDocument(f, 'contract', '一、合同\n甲方与乙方约定验收。');
  await finalDocument(f, 'report', '测试结果不应学习。', false);
  await f.drafts.createDraft({ documentKind: 'report' });
  const report = await f.profiles.get({ documentKind: 'report' }), contract = await f.profiles.get({ documentKind: 'contract' });
  assert.equal(report.finalizedCount, 1);assert.equal(contract.finalizedCount, 1);
  assert(report.memories.some(item => item.text.includes('特此报告')));
  assert(!contract.memories.some(item => item.text.includes('特此报告')));
  assert.doesNotMatch(JSON.stringify(report.memories), /张三|4800|2026/);
});
test('memory edits, removals, source exclusion and reset persist without deleting documents or other kinds', async () => {
  const f = fixture(), id = await finalDocument(f, 'report', '特此报告。');
  const first = await f.profiles.get({ documentKind: 'report' });
  await f.profiles.save({ documentKind: 'report', memories: [{ id: first.memories[0].id, text: '结尾采用“妥否，请批示”。' }, { text: '避免套话。' }] });
  let report = await f.profiles.get({ documentKind: 'report' });assert(report.memories.some(item => item.text.includes('请批示')));
  await f.profiles.save({ documentKind: 'report', memories: [] });
  assert.equal((await f.profiles.get({ documentKind: 'report' })).memories.length, 0);
  await f.profiles.save({ documentKind: 'contract', memories: [{ text: '明确验收要求。' }] });
  await f.profiles.save({ documentKind: 'report', excludedDocumentIds: [id] });
  assert.equal((await f.profiles.get({ documentKind: 'report' })).finalizedCount, 0);
  await f.profiles.reset({ documentKind: 'report' });
  assert.equal((await f.profiles.get({ documentKind: 'report' })).finalizedCount, 0);
  assert.equal((await f.profiles.get({ documentKind: 'contract' })).memories.length, 1);
  assert.equal(f.data.documentDrafts.length, 1);
});
test('permanent dialogue requirements enter memory only after finalization, and a repeated edit has more weight', async () => {
  const f = fixture();
  const first = await f.drafts.converse({ preferredKind: 'report', message: '以后报告都简洁一点，不要空话套话。环境清理费用报告' });
  assert.equal((await f.profiles.get({ documentKind: 'report' })).memories.length, 0);
  await f.drafts.finalize(first.document.id);
  const memory = await f.profiles.get({ documentKind: 'report' });
  assert(memory.memories.some(item => item.origin === '明确要求' && item.text.includes('简洁')));
  await f.drafts.converse({ preferredKind: 'report', message: '这一次详细说明环境清理费用' });
  const prompt = f.calls.at(-1).at(-1).content;
  assert.match(prompt, /简洁/);assert.match(prompt, /当前要求.*优先|本次.*优先/);
});
test('automatic references require matching topic and own same-kind finals, sending style only', async () => {
  const f = fixture(), id = await finalDocument(f, 'report', '一、环境清理费用\n张三费用4800元，2026年1月1日。\n特此报告。');
  await f.drafts.converse({ preferredKind: 'report', message: '环境清理费用报告' });
  const prompt = f.calls.at(-1).at(-1).content;
  assert.match(prompt, /历史写法/);assert.doesNotMatch(prompt, /张三|4800|2026年1月1日/);
  await f.profiles.save({ documentKind: 'report', autoReference: false });
  await f.drafts.converse({ preferredKind: 'report', message: '环境清理费用报告' });
  assert.doesNotMatch(f.calls.at(-1).at(-1).content, /【历史写法/);
  assert.equal(f.data.documentDrafts.find(doc => doc.id === id).status, 'final');
});
test('exclusions cannot target another account or kind', async () => {
  const f = fixture();await finalDocument(f, 'contract', '合成合同。');
  await assert.rejects(f.profiles.save({ documentKind: 'report', excludedDocumentIds: [f.data.documentDrafts[0].id] }), /无权/);
  const data = f.data;assert.equal(getWritingMemory(data, 'other', 'report').finalizedCount, 0);
});

test('repeated human shortening and removing stock phrases teaches generic corrections, not edited facts', async () => {
  const f = fixture();
  for (let i = 0; i < 2; i++) {
    const generated = await f.drafts.converse({ preferredKind: 'report', message: '环境清理费用报告' });
    await f.store.update(data => { const version = data.documentVersions.find(item => item.id === generated.version.id);version.contentText = '在上级部门的指导下。' + '冗长合成说明。'.repeat(40); });
    await f.drafts.saveVersion({ documentId: generated.document.id, contentText: '一、费用\n李四费用9999元。\n特此报告。' });
    await f.drafts.finalize(generated.document.id);
  }
  const memory = await f.profiles.get({ documentKind: 'report' });
  assert.equal(memory.manualEditCount, 2);
  assert(memory.memories.some(item => item.id === 'correction-length'));
  assert(memory.memories.some(item => item.id === 'correction-phrases'));
  assert.doesNotMatch(JSON.stringify(memory.memories), /李四|9999/);
});

test('pausing learning excludes new finals, unrelated topics never auto-reference and clearing does not revive legacy fields', async () => {
  const f = fixture();
  await f.profiles.save({ documentKind: 'report', learnFromFinals: false });
  await finalDocument(f, 'report', '特此报告。');
  assert.equal((await f.profiles.get({ documentKind: 'report' })).finalizedCount, 0);
  await f.profiles.save({ documentKind: 'report', learnFromFinals: true });
  await f.drafts.converse({ preferredKind: 'report', message: '防汛值班安排通知' });
  assert.doesNotMatch(f.calls.at(-1).at(-1).content, /【历史写法/);
  await f.profiles.reset({ documentKind: 'report' });
  assert.deepEqual((await f.profiles.get({ documentKind: 'report' })).memories, []);
});

test('forgotten or replaced memories do not return through automatic style references', async () => {
  const f = fixture();await finalDocument(f, 'report', '一、环境清理\n事实仅用于合成测试。\n特此报告。');
  const profile = await f.profiles.get({ documentKind: 'report' });
  await f.profiles.save({ documentKind: 'report', memories: profile.memories.filter(item => item.id !== 'learned-closing') });
  await f.drafts.converse({ preferredKind: 'report', message: '环境清理费用报告' });
  const prompt = f.calls.at(-1).at(-1).content;
  assert.match(prompt, /历史写法/);assert.doesNotMatch(prompt, /特此报告/);
});

test('style extraction cannot carry a factual sentence into its generic closing', async () => {
  const { safeSignals, explicitStyleRules } = require('../../src/main/writing-profile-service');
  assert.equal(safeSignals('王某取得8000元，特此报告。').closing, '特此报告。');
  assert.deepEqual(explicitStyleRules([{ role:'user', content:'以后报告简洁一点。' }], 'contract'), []);
});
