'use strict';

const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const { classifyAiTask, defaultAiMaxTokens } = require('./ai-model-routing');

function checkTextIntegrity(response) {
  if (String(response?.content || '').includes('\uFFFD')) {
    throw new Error('AI 返回的文字含有损坏字符，请重新生成；原有内容已保留');
  }
  return response;
}

function applyTokenReminderPolicy(estimate = {}, mode = 'high_cost_only') {
  const normalizedMode = ['high_cost_only', 'always', 'insufficient_only'].includes(mode) ? mode : 'high_cost_only';
  const insufficient = estimate.sufficient === false;
  const highCost = estimate.highCost === true || Number(estimate.estimatedTokens || 0) >= 4000;
  const requiresConfirmation = estimate.billingUnit === 'credits' ? (insufficient || estimate.estimatedCredits > 3) : insufficient || normalizedMode === 'always' || (normalizedMode === 'high_cost_only' && highCost);
  return { ...estimate, highCost, reminderMode: normalizedMode, requiresConfirmation,
    reminderReason: insufficient ? '额度不足' : normalizedMode === 'always' ? '已设置为每次提醒' : highCost ? (estimate.reminderReason || '预计用量较高') : '' };
}

class AiRouter {
  constructor({ settingsStore, localRuntime, onlineClient, authService = null, confirmOnline = null, confirmCredits = null }) {
    this.billingContext = new AsyncLocalStorage();
    this.confirmCredits = confirmCredits;
    this.confirmOnline = confirmOnline;
    this.settingsStore = settingsStore;
    this.localRuntime = localRuntime;
    this.onlineClient = onlineClient;
    this.authService = authService;
  }

  async assertAiAccess() {
    if (!this.authService?.request) return;
    if (!this.authService.session) {
      if ('session' in this.authService) throw new Error("请先登录村居账号");
      return;
    }
    const { user } = await this.authService.request('/auth/profile');
    this.authService.session.user = user;
    if (user.role === 'member' && user.aiAccessEnabled === false) throw new Error('单位管理员未授权当前账号使用 AI');
  }

  assertLocalModelReady(settings) {
    const status = this.localRuntime.getStatus();
    if (status.running) return;
    if (status.loading) throw new Error('本机 AI 模型正在加载，请稍候重试');
    const reason = settings.localModelPath ? '本机 AI 模型尚未启动' : '当前使用本机 AI，但还没有选择 GGUF 模型';
    const action = settings.localModelPath ? '启动本机模型' : '选择或导入 GGUF 模型后启动';
    throw new Error(`${reason}。请到「系统设置 → 智能助理」${action}，或选择已配置的自用在线服务`);
  }

  async isLocalOnly() {
    return (await this.settingsStore?.readRaw?.())?.mode === 'local';
  }

  async preferLocal() {
    const mode = (await this.settingsStore?.readRaw?.())?.mode;
    return mode === 'local' || mode === 'auto' && this.localRuntime?.getStatus?.().running;
  }

  // Cost estimation must never send the original conversation.
  estimatePayload(input) {
    return { ...input, messages:(input.messages || []).map(m => ({
      role:m.role, content:'字'.repeat(Math.ceil(Buffer.byteLength(JSON.stringify(m.content ?? ''))/3))
    })) };
  }

  async chat({ messages, task = {} }) {
    await this.assertAiAccess();
    const taskTier = classifyAiTask({ messages, taskKind: task.taskKind, requestedTier: task.taskTier });
    const settings = await this.settingsStore.readRaw();
    if (settings.mode === 'local') {
      this.assertLocalModelReady(settings);
      return { ...checkTextIntegrity(await this.localRuntime.chat(messages)), routing: { taskTier, provider: 'local' } };
    }
    if (this.authService?.mode === 'standalone' && await this.authService.hostClient?.config()) {
      return this._onlineChat(messages, { ...task, taskTier, hostMode: settings.mode === 'online' ? 'online' : 'auto' });
    }
    if (settings.mode === 'online') return this._onlineChat(messages, { ...task, taskTier });
    if (this.localRuntime?.getStatus?.().running) {
      try {
        return { ...checkTextIntegrity(await this.localRuntime.chat(messages)), routing: { taskTier, provider: 'local' } };
      } catch (error) {
        if (!this.authService && !(await this.settingsStore.getOnlineCredentials()).apiKey) throw error;
      }
    }
    return this._onlineChat(messages, { ...task, taskTier });
  }

  async estimateOnline(messages, options = {}) {
    if (await this.isLocalOnly()) throw new Error('纯本机模式禁止在线估算');
    const taskTier = classifyAiTask({ messages, taskKind: options.taskKind, requestedTier: options.taskTier });
    const maxTokens = Math.min(8192, Math.max(16, Number(options.maxTokens) || defaultAiMaxTokens({ messages, taskKind: options.taskKind, taskTier })));
    if (this.authService && this.authService.mode !== 'standalone') {
      return this.authService.request('/ai/estimate', {
        method: 'POST',
        body: { ...this.estimatePayload({messages}), maxTokens, taskTier, taskKind: options.taskKind || '', taskId: options.taskId || '', attachmentCount: Number(options.attachmentCount || 0) },
      });
    }
    const promptTokens = Math.ceil(Buffer.byteLength(JSON.stringify(messages || []), 'utf8') / 3);
    const outputTokens = maxTokens;
    const estimatedTokens = promptTokens + outputTokens;
    const highCost = estimatedTokens >= 4000 || options.taskKind === 'vision-document-review' || Number(options.attachmentCount || 0) >= 3;
    return { taskTier, estimatedTokens, remainingTokens: null, sufficient: true, highCost, requiresConfirmation: highCost };
  }

  async estimate({ messages = [], options = {} } = {}) {
    await this.assertAiAccess();
    const taskTier = classifyAiTask({ messages, taskKind: options.taskKind, requestedTier: options.taskTier });
    const settings = await this.settingsStore.readRaw();

    if (settings.mode === 'local') this.assertLocalModelReady(settings);
    if ((settings.mode === 'local' || (settings.mode === 'auto' && this.localRuntime?.getStatus?.().running))) {
      return { provider: 'local', taskTier, estimatedTokens: 0, remainingTokens: null, sufficient: true, requiresConfirmation: false };
    }
    return applyTokenReminderPolicy(await this.estimateOnline(messages, { ...options, taskTier }), settings.tokenReminderMode);
  }

  async withBillingTask(input, work, { forceOnline = false } = {}) {
    if (this.billingContext.getStore() || !this.authService || this.authService.mode === 'standalone') return work();
    const settings = await this.settingsStore.readRaw();
    if (settings.mode === 'local') return work();
    if (!forceOnline && settings.mode === 'auto' && this.localRuntime?.getStatus?.().running) return work();
    input = this.estimatePayload(input);
    const estimate = await this.authService.request('/ai/credit-tasks/estimate', {method:'POST',body:input}).catch(error => {
      if(error?.statusCode===404 || /路由不存在/.test(error.message)) return {billingUnit:'tokens'};
      throw error;
    });
    if (estimate.billingUnit !== 'credits') return this.billingContext.run({legacy:true},work);
    const approvedMaxCredits = estimate.estimatedCredits>3 ? estimate.estimatedCredits : Math.max(estimate.minimumCredits||1,Math.min(3,Math.floor(estimate.remainingCredits ?? 3)));
    if(approvedMaxCredits>3 && !(await this.confirmCredits?.({...estimate,approvedMaxCredits}))) throw new Error('已取消 AI 操作，未扣除积分');
    const task = await this.authService.request('/ai/credit-tasks',{method:'POST',body:{...input,approvedMaxCredits,usageConfirmed:true}});
    let result,error;
    try { result = await this.billingContext.run({taskId:task.id},work); } catch(e) {error=e;}
    let billing;
    try {billing = await this.authService.request(`/ai/credit-tasks/${encodeURIComponent(task.id)}/finish`,{method:'POST',body:{}});} catch(e) {
      // A repeated finish is safe when its response was lost.
      billing = await this.authService.request(`/ai/credit-tasks/${encodeURIComponent(task.id)}/finish`,{method:'POST',body:{}}).catch(()=>null);
      if(!billing && !error) error = new Error('AI 已完成，积分结算结果暂不可用，请刷新余额；后台将自动结算');
    }
    if(error) throw error;
    return result && typeof result==='object' ? {...result,routing:{...(result.routing||{}),...billing,billingPending:false,billingUnit:'credits'}} : result;
  }

  async getOnlineCapabilities() {
    if (await this.isLocalOnly()) return {supportsVision:false,visionModel:'',models:[]};
    if (this.authService?.mode === 'standalone' && await this.authService.hostClient?.config()) return this.authService.hostClient.capabilities(this.authService.session?.token);
    if (this.authService && this.authService.mode !== 'standalone') {
      const response = await this.authService.request('/ai/models', { method: 'GET' });
      const data = response?.data || response || {};
      return { supportsVision: data.supportsVision === true, visionModel: data.visionModel || '', models: data.models || [] };
    }
    const settings = await this.settingsStore.getPublicSettings?.();
    return { supportsVision: settings?.online?.supportsVision === true, visionModel: settings?.online?.supportsVision ? settings.online.model : '', models: settings?.online?.model ? [settings.online.model] : [] };
  }

  // Only a fixed connectivity probe can use an unsaved endpoint. Never route business requests through it.
  async testOnlineSettings(online) {
    await this.assertAiAccess();
    if (this.authService?.mode !== 'standalone' || await this.authService.hostClient?.config()) throw Error('请在主电脑测试模型服务');
    if (await this.isLocalOnly()) throw Error('当前为纯本机模式，请先启用在线服务再测试');
    const credentials = await this.settingsStore.testCredentials(online);
    const result = await this.onlineClient.chat({
      ...credentials, messages: [{ role: 'user', content: '请只回复：连接成功' }], maxTokens: 64, temperature: 0,
    });
    if (!checkTextIntegrity(result)?.content?.trim()) throw Error('模型未返回有效内容，请核对模型名称');
    return { ok: true, model: credentials.model };
  }

  async onlineChat(messages, options = {}) {
    if (await this.isLocalOnly()) throw new Error('纯本机模式禁止调用在线模型');
    await this.assertAiAccess();
    return this._onlineChat(messages, options);
  }

  // Only reached after the public entry point checks current account permissions.
  async _onlineChat(messages, { maxTokens, temperature = 0.2, taskTier = '', taskKind = '', taskId = '', requestId = '', hostMode = 'online' } = {}) {
    const rawRecords = /已核对本机资料[：:]\s*\{|"(?:(?:personnel|households)"\s*:\s*\[|(?:household_id|relation_to_head)"\s*:)/;
    if (messages.some(({content})=>Array.isArray(content)
      ? content.some(part=>rawRecords.test(part?.text || '')) : rawRecords.test(content)))
      throw Error('已阻止发送原始档案，请改用本机核对。');
    const mode = (await this.settingsStore?.readRaw?.())?.mode;
    if (mode === 'local') throw new Error('纯本机模式禁止调用在线模型');
    if (this.confirmOnline && (this.authService?.mode === 'standalone' || !this.authService || this.billingContext.getStore())) {
      const { sensitiveContentLabels, redactOnlineAnalysisText } = require('./ai-assistant/helpers');
      const raw = messages.map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n');
      if (mode === 'auto' || messages.some(m => typeof m.content !== 'string') || sensitiveContentLabels(raw).length || /已核对本机资料|对话理解器|家庭成员|病情|低保|住址|台账|档案|流水|财务/.test(raw)) {
        messages = messages.map(m => {
          if (typeof m.content === 'string') return {...m,content:redactOnlineAnalysisText(m.content)};
          if (!Array.isArray(m.content)) return m;
          return {...m,content:m.content.map(part=>typeof part?.text==='string'?{...part,text:redactOnlineAnalysisText(part.text)}:part)};
        });
        if (!await this.confirmOnline(messages)) throw Object.assign(new Error('已取消在线处理，本次没有发送资料'), {code:'ONLINE_DECLINED'});
      }
    }
    const resolvedTier = classifyAiTask({ messages, taskKind, requestedTier: taskTier });
    const resolvedMaxTokens = Math.min(8192, Math.max(16, Number(maxTokens) || defaultAiMaxTokens({ messages, taskKind, taskTier: resolvedTier })));
    const resolvedRequestId = requestId || `ai-request-${crypto.randomUUID()}`;
    if (this.authService && this.authService.mode !== 'standalone') {
      const active = this.billingContext.getStore();
      if(!active && !this.legacyBillingCall) return this.withBillingTask({messages,maxTokens:resolvedMaxTokens,taskTier:resolvedTier,taskKind},()=>this._onlineChat(messages,{maxTokens:resolvedMaxTokens,temperature,taskTier:resolvedTier,taskKind,taskId,requestId:resolvedRequestId}),{forceOnline:true});
      let response;
      const send = () => this.authService.request('/ai/chat', {
        method: 'POST',
        body: { messages, maxTokens: resolvedMaxTokens, temperature, taskTier: resolvedTier, taskKind, taskId, requestId: resolvedRequestId, billingTaskId:active?.taskId },
      });
      try { response = await send(); } catch(error) {
        if(error.code!=='AI_CREDIT_CAP_REACHED' || !active?.taskId) throw error;
        const cap=error.details?.estimatedCredits;
        if(!Number.isSafeInteger(cap) || !(await this.confirmCredits?.({...error.details,approvedMaxCredits:cap}))) throw new Error('已停止后续 AI 调用，仅结算此前成功步骤');
        await this.authService.request(`/ai/credit-tasks/${encodeURIComponent(active.taskId)}/extend`,{method:'POST',body:{approvedMaxCredits:cap,usageConfirmed:true}});
        response=await send();
      }
      const data = response?.data || response || {};
      const choice = Array.isArray(data.choices) ? data.choices[0] : null;
      const content = choice?.message?.content ?? choice?.text ?? response?.content ?? '';
      checkTextIntegrity({ content });
      try { await this.settingsStore.clearLegacyOnlineSettings?.(); } catch { /* legacy cleanup must not block a successful request */ }
      return {
        content: String(content || ''),
        provider: 'online',
        model: data.model || response?.model || '',
        usage: data.usage || response?.usage || null,
        routing: data.communityAi || response?.communityAi || { requestId: resolvedRequestId, taskTier: resolvedTier },
        data,
      };
    }

    if (this.authService?.mode === 'standalone' && await this.authService.hostClient?.config()) {
      return this.authService.hostClient.chat(messages, { maxTokens: resolvedMaxTokens, taskKind, hostMode, token: this.authService.session?.token });
    }
    const credentials = await this.settingsStore.getOnlineCredentials();
    if (!credentials.apiKey && credentials.credentialStatus === 'secure-storage-unavailable') {
      throw new Error('macOS 安全存储不可用。请在“系统设置 → AI 配置”重新输入 API 密钥；密钥只在本次打开软件期间有效，关闭软件后会自动清除。');
    }
    const response = await this.onlineClient.chat({
      ...credentials,
      messages,
      maxTokens: resolvedMaxTokens,
      temperature,
    });
    return { ...checkTextIntegrity(response), provider: 'online', routing: { requestId: resolvedRequestId, taskTier: resolvedTier, model: response?.model || credentials.model || '', ...(this.authService?.mode === 'standalone' ? { billingUnit: 'provider', provider: 'direct' } : {}) } };
  }
}

module.exports = { AiRouter, applyTokenReminderPolicy };
