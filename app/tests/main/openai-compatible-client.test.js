'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { OpenAiCompatibleClient } = require('../../src/main/openai-compatible-client');

test('client calls an OpenAI-compatible chat completions endpoint', async () => {
  let request;
  const client = new OpenAiCompatibleClient({ fetchImplementation: async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ choices: [{ message: { content: '你好' } }] }) };
  } });
  const result = await client.chat({
    baseUrl: 'https://example.test/v1/', apiKey: 'key', model: 'model-a', messages: [{ role: 'user', content: '测试' }],
  });

  assert.equal(request.url, 'https://example.test/v1/chat/completions');
  assert.equal(request.options.headers.Authorization, 'Bearer key');
  assert.equal(result.content, '你好');
});

test('client joins text parts from a segmented assistant message', async () => {
  const client = new OpenAiCompatibleClient({ fetchImplementation: async () => ({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: [
        { type: 'text', text: '关于拨付费用的请示' },
        { type: 'text', text: '\n\n现申请拨付相关费用。' },
      ] } }],
    }),
  }) });

  const result = await client.chat({
    baseUrl: 'https://api.deepseek.com', apiKey: 'key', model: 'deepseek-v4-pro', messages: [{ role: 'user', content: '测试' }],
  });

  assert.equal(result.content, '关于拨付费用的请示\n\n现申请拨付相关费用。');
});

test('client disables DeepSeek V4 thinking by default and allows long document responses', async () => {
  let requestBody;
  const client = new OpenAiCompatibleClient({ fetchImplementation: async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return { ok: true, json: async () => ({ choices: [{ message: { content: '完整公文正文' } }] }) };
  } });

  await client.chat({
    baseUrl: 'https://api.deepseek.com', apiKey: 'key', model: 'deepseek-v4-pro', messages: [{ role: 'user', content: '拟写公文' }],
  });

  assert.deepEqual(requestBody.thinking, { type: 'disabled' });
  assert.equal(client.timeoutMs, 120_000);
});

test('client accepts a legacy choice text field from a compatible provider', async () => {
  const client = new OpenAiCompatibleClient({ fetchImplementation: async () => ({
    ok: true,
    json: async () => ({ choices: [{ text: '兼容接口正文' }] }),
  }) });

  const result = await client.chat({
    baseUrl: 'https://example.test/v1', apiKey: 'key', model: 'model-a', messages: [{ role: 'user', content: '测试' }],
  });

  assert.equal(result.content, '兼容接口正文');
});

test('client exposes an error object even when a compatible provider returns HTTP 200', async () => {
  const client = new OpenAiCompatibleClient({ fetchImplementation: async () => ({
    ok: true,
    json: async () => ({ error: { message: 'Model is temporarily unavailable' } }),
  }) });

  await assert.rejects(
    client.chat({
      baseUrl: 'https://example.test/v1', apiKey: 'key', model: 'model-a', messages: [{ role: 'user', content: '测试' }],
    }),
    /Model is temporarily unavailable/u,
  );
});

test('client does not expose reasoning content as the final answer', async () => {
  const client = new OpenAiCompatibleClient({ fetchImplementation: async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: null, reasoning_content: '内部推理' } }] }),
  }) });

  await assert.rejects(
    client.chat({
      baseUrl: 'https://api.deepseek.com', apiKey: 'key', model: 'deepseek-v4-pro', messages: [{ role: 'user', content: '测试' }],
    }),
    /没有返回可用正文/u,
  );
});

test('client exposes the provider error message when an online request fails', async () => {
  const client = new OpenAiCompatibleClient({ fetchImplementation: async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: { message: 'Authentication Fails' } }),
  }) });

  await assert.rejects(
    client.chat({
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'invalid-key',
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: '测试' }],
    }),
    /Authentication Fails/u,
  );
});

test('client converts network failures into a user-readable message', async () => {
  const client = new OpenAiCompatibleClient({ fetchImplementation: async () => {
    throw new TypeError('fetch failed');
  } });

  await assert.rejects(
    client.chat({
      baseUrl: 'https://api.example.test',
      apiKey: 'key',
      model: 'model',
      messages: [{ role: 'user', content: '测试' }],
    }),
    /无法连接在线 AI 接口，请检查接口地址和网络/u,
  );
});

test('current official deepseek-flash alias disables thinking in one certificate request', async () => {
  const { AiRouter } = require('../../src/main/ai-router');
  const { AiAssistantService } = require('../../src/main/ai-assistant-service');
  let calls = 0;
  const client = new OpenAiCompatibleClient({ fetchImplementation: async (_url, options) => {
    calls++; const request = JSON.parse(options.body);
    assert.equal(request.model, 'deepseek-flash'); assert.deepEqual(request.thinking, { type: 'disabled' });
    return { ok: true, json: async () => ({ model: request.model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      title: '合成居住证明', content: '兹证明{居民姓名}现居{常住地址}。', residentNames: ['合成甲'], residents: [{ subjectKey: 'person1', name: '合成甲', address: '合成社区一号' }], needsMoreInfo: false,
    }) } }], usage: { total_tokens: 120 } }) };
  } });
  const router = new AiRouter({ authService: { mode: 'standalone' }, settingsStore: { getOnlineCredentials: async () => ({ baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', apiKey: 'test-only-key' }) }, onlineClient: client });
  const assistant = new AiAssistantService({ databaseStore: { read: async () => ({}) }, aiRouter: router });
  const result = await assistant.draftCertificateWithAi({ messages: [{ role: 'user', content: '给合成甲拟写居住证明，住址为合成社区一号' }], templates: [] });
  assert.equal(calls, 1); assert.equal(result.title, '合成居住证明'); assert.equal(result.residents[0].address, '合成社区一号'); assert.equal(result.usage.total_tokens, 120);
});

test('thinking toggle is restricted to supported models on the official DeepSeek host', async () => {
  for (const [baseUrl, model, disabled] of [
    ['https://api.deepseek.com', 'deepseek-flash', true], ['https://api.deepseek.com/v1', 'deepseek-v4-pro', true],
    ['https://api.deepseek.com', 'deepseek-v4-flash', true], ['https://api.deepseek.com', 'other-model', false],
    ['https://api.deepseek.com.example.test', 'deepseek-flash', false], ['https://example.test/v1', 'deepseek-flash', false],
  ]) {
    const client = new OpenAiCompatibleClient({ fetchImplementation: async (_url, options) => {
      const request = JSON.parse(options.body);
      assert.equal(Boolean(request.thinking), disabled, baseUrl + ' ' + model);
      return { ok: true, json: async () => ({ choices: [{ message: { content: '合成正文' } }] }) };
    } });
    await client.chat({ baseUrl, model, apiKey: 'test-only-key', messages: [{ role: 'user', content: '测试' }] });
  }
});

test('empty reasoning-only length-limited responses report a cause and never retry or expose reasoning', async () => {
  let calls = 0;
  const client = new OpenAiCompatibleClient({ fetchImplementation: async () => {
    calls++; return { ok: true, json: async () => ({ choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'PRIVATE-REASONING' } }] }) };
  } });
  await assert.rejects(client.chat({ baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', apiKey: 'test-only-key', messages: [{ role: 'user', content: '测试' }] }), error => {
    assert.equal(error.code, 'AI_OUTPUT_LIMIT'); assert.match(error.message, /输出长度上限/); assert(!error.message.includes('PRIVATE')); return true;
  });
  assert.equal(calls, 1);
});
