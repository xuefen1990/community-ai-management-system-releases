'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { AiRouter } = require('../../src/main/ai-router');
const { DocumentDraftingService } = require('../../src/main/document-drafting-service');
const { createEmptyDatabase } = require('../../src/main/empty-database');

function fixture(mode='online') {
  let data = createEmptyDatabase(), localCalls = 0;
  const calls = [];
  const router = new AiRouter({
    settingsStore: {
      readRaw: async () => ({ mode }),
      getOnlineCredentials: async () => ({ baseUrl: 'https://synthetic.invalid/v1', model: 'synthetic-online', apiKey: 'test-only' }),
    },
    authService: { mode: 'standalone' },
    localRuntime: { getStatus: () => ({ running: true }), chat: async () => { localCalls++; throw new Error('本地 AI 服务尚未启动'); } },
    onlineClient: { chat: async value => { calls.push(value); return { content: JSON.stringify({ documentKind: 'report', templateId: 'report-free', fields: { title: '合成报告' }, documentText: '合成测试正文。' }), model: value.model }; } },
  });
  const service = new DocumentDraftingService({
    databaseStore: { read: async () => structuredClone(data), update: async mutate => { const next = structuredClone(data); const result = await mutate(next); data = next; return { result: structuredClone(result) }; } },
    getCurrentAccount: async () => ({ id: 'synthetic-owner' }), aiRouter: router,
  });
  return { service, router, calls, get localCalls() { return localCalls; } };
}

test('report and contract drafting and later edits use configured online API in online mode', async () => {
  for (const preferredKind of ['report', 'contract']) {
    const f = fixture();
    const first = await f.service.converse({ preferredKind, message: '合成测试事项' });
    const edited = await f.service.converse({ documentId: first.document.id, preferredKind, message: '请精简文字' });
    assert.equal(edited.document.documentKind, preferredKind);
    assert.equal(edited.version.aiMode, 'online');
    assert.equal(f.localCalls, 0);
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[0].model, 'synthetic-online');
    assert.equal(f.calls[0].maxTokens, 4096);
  }
});

test('legacy generation also uses online API and an online failure never retries locally or overwrites text', async () => {
  const f = fixture();
  const created = await f.service.createDraft({ documentKind: 'report' });
  await f.service.generate({ documentId: created.document.id });
  const before = await f.service.getDocument(created.document.id);
  let failedCalls = 0;
  f.router.onlineClient.chat = async () => { failedCalls++; throw new Error('合成在线连接失败'); };
  await assert.rejects(f.service.converse({ documentId: created.document.id, preferredKind: 'report', message: '未完成的修改要求' }), /合成在线连接失败/);
  const after = await f.service.getDocument(created.document.id);
  assert.equal(f.localCalls, 0);
  assert.equal(failedCalls, 1);
  assert.equal(after.document.workingContentHtml, before.document.workingContentHtml);
  assert.equal(after.document.conversationState.lastInstruction, '未完成的修改要求');
});

test('纯本机模式的拟写与再次生成均不向在线模型回退', async () => {
  const f=fixture('local');
  const {document}=await f.service.createDraft({documentKind:'report'});
  await assert.rejects(f.service.generate({documentId:document.id}), /本地 AI/);
  await assert.rejects(f.service.converse({documentId:document.id,message:'拟写一份报告'}), /本地 AI/);
  assert.equal(f.localCalls,2);
  assert.equal(f.calls.length,0);
});
