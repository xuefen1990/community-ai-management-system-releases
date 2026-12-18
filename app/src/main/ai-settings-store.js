'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const DEFAULT_AI_SETTINGS = Object.freeze({
  mode: 'local',
  localModelPath: '',
  tokenReminderMode: 'high_cost_only',
  online: {
    baseUrl: 'https://api.openai.com/v1',
    model: '',
    encryptedApiKey: '',
  },
});

class AiSettingsStore {
  constructor({ userDataPath, safeStorage }) {
    this.directory = path.join(userDataPath, 'settings');
    this.filePath = path.join(this.directory, 'ai.json');
    this.safeStorage = safeStorage;
    // Used only while this process is open when macOS Keychain is unavailable.
    // It is deliberately never written to the settings file.
    this.sessionApiKey = '';
  }

  async readRaw() {
    await fs.mkdir(this.directory, { recursive: true });
    try {
      const saved = JSON.parse(await fs.readFile(this.filePath, 'utf8'));
      return {
        ...structuredClone(DEFAULT_AI_SETTINGS),
        ...saved,
        online: { ...DEFAULT_AI_SETTINGS.online, ...saved.online },
      };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return structuredClone(DEFAULT_AI_SETTINGS);
    }
  }

  async getPublicSettings() {
    const settings = await this.readRaw();
    const safeStorageAvailable = Boolean(this.safeStorage?.isEncryptionAvailable());
    const keyStorage = this.sessionApiKey ? 'session'
      : settings.online.encryptedApiKey ? (safeStorageAvailable ? 'secure' : 'unavailable')
        : 'none';
    return {
      mode: settings.mode,
      localModelPath: settings.localModelPath,
      tokenReminderMode: ['high_cost_only', 'always', 'insufficient_only'].includes(settings.tokenReminderMode) ? settings.tokenReminderMode : 'high_cost_only',
      online: {
        baseUrl: settings.online.baseUrl,
        model: settings.online.model,
        supportsVision: settings.online.supportsVision === true,
        hasApiKey: keyStorage === 'secure' || keyStorage === 'session',
        keyStorage,
      },
    };
  }

  endpoint(input, current) {
    const baseUrl = String(input.online?.baseUrl ?? current.online.baseUrl).replace(/\/+$/u, '');
    if (baseUrl && !/^https?:\/\//u.test(baseUrl)) throw new Error('在线 AI 接口地址必须以 http:// 或 https:// 开头');
    if (baseUrl) {
      const parsedUrl = new URL(baseUrl);
      if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) throw Error('服务地址请勿包含账号、密码或查询参数');
      const localHttp = parsedUrl.protocol === 'http:' && ['127.0.0.1', 'localhost', '::1'].includes(parsedUrl.hostname);
      if (parsedUrl.protocol !== 'https:' && !localHttp) {
        throw new Error('远程在线 AI 接口必须使用 HTTPS；HTTP 仅允许本机地址');
      }
    }
    if (!baseUrl && !(input.mode === 'local' && !current.online.baseUrl && !input.online?.apiKey)) throw Error('请先填写服务地址');
    if (baseUrl !== current.online.baseUrl.replace(/\/+$/u, '') &&
        (this.sessionApiKey || current.online.encryptedApiKey) && !String(input.online?.apiKey || '').trim()) {
      throw Error('更换服务地址时请重新输入对应的 API 密钥');
    }
    return baseUrl;
  }

  async testCredentials(online) {
    const current = await this.readRaw();
    const baseUrl = this.endpoint({ online }, current);
    const model = String(online?.model || '').trim();
    if (!model) throw Error('请先填写模型名称');
    const apiKey = String(online?.apiKey || '').trim() || (await this.getOnlineCredentials(current)).apiKey;
    if (!apiKey) throw Error('请先填写 API 密钥');
    return { baseUrl, model, apiKey };
  }

  async save(input) {
    if (!['local', 'online', 'auto'].includes(input?.mode)) throw new Error('AI 模式无效');
    const current = await this.readRaw();
    const baseUrl = input.online?.baseUrl != null ? this.endpoint(input, current) : current.online.baseUrl;
    const requestedApiKey = String(input.online?.apiKey || '').trim();
    let encryptedApiKey = current.online.encryptedApiKey;
    let nextSessionApiKey = this.sessionApiKey;
    if (requestedApiKey) {
      if (this.safeStorage?.isEncryptionAvailable()) {
        encryptedApiKey = this.encryptApiKey(requestedApiKey);
        nextSessionApiKey = '';
      } else {
        if (baseUrl !== current.online.baseUrl) encryptedApiKey = '';
        nextSessionApiKey = requestedApiKey;
      }
    }
    const settings = {
      mode: input.mode,
      localModelPath: String(input.localModelPath || ''),
      tokenReminderMode: ['high_cost_only', 'always', 'insufficient_only'].includes(input.tokenReminderMode)
        ? input.tokenReminderMode : current.tokenReminderMode || 'high_cost_only',
      online: {
        baseUrl,
        model: String(input.online?.model ?? current.online.model ?? ''),
        supportsVision: input.online?.supportsVision ?? current.online.supportsVision ?? false,
        encryptedApiKey,
      },
    };
    await fs.mkdir(this.directory, { recursive: true });
    const temporaryPath = `${this.filePath}.tmp-${process.pid}`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temporaryPath, this.filePath);
    // Replace the in-memory credential only after persistence succeeds. When
    // secure storage recovers, the newly saved key must supersede the session key.
    this.sessionApiKey = nextSessionApiKey;
    return this.getPublicSettings();
  }

  encryptApiKey(apiKey) {
    if (!this.safeStorage?.isEncryptionAvailable()) {
      throw new Error('macOS 安全存储当前不可用，无法保存 API 密钥');
    }
    return this.safeStorage.encryptString(String(apiKey)).toString('base64');
  }

  async getOnlineCredentials(snapshot) {
    const settings = snapshot || await this.readRaw();
    if (this.sessionApiKey) return { ...settings.online, apiKey: this.sessionApiKey, credentialStatus: 'session' };
    if (!settings.online.encryptedApiKey) return { ...settings.online, apiKey: '' };
    if (!this.safeStorage?.isEncryptionAvailable()) {
      return { ...settings.online, apiKey: '', credentialStatus: 'secure-storage-unavailable' };
    }
    return {
      baseUrl: settings.online.baseUrl,
      model: settings.online.model,
      apiKey: this.safeStorage.decryptString(Buffer.from(settings.online.encryptedApiKey, 'base64')),
    };
  }

  async clearLegacyOnlineSettings() {
    const settings = await this.readRaw();
    const hadLegacy = Boolean(settings.online?.encryptedApiKey || settings.online?.baseUrl || settings.online?.model || this.sessionApiKey);
    if (!hadLegacy) return false;
    this.sessionApiKey = '';
    const cleaned = { ...settings, online: { baseUrl: '', model: '', encryptedApiKey: '' } };
    await fs.mkdir(this.directory, { recursive: true });
    const temporaryPath = `${this.filePath}.tmp-${process.pid}`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(cleaned, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temporaryPath, this.filePath);
    return true;
  }
}

module.exports = { AiSettingsStore, DEFAULT_AI_SETTINGS };
