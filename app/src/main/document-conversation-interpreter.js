'use strict';

const { extractAiJsonObject } = require('./ai-json-response');
const { getTemplate, listTemplates, validateFields } = require('./document-template-catalog');

const CONTRACT_REQUIRED = Object.freeze([
  ['partyA', '甲方信息'],
  ['partyB', '乙方信息'],
  ['subject', '标的或服务内容'],
  ['amount', '金额或计价方式'],
  ['term', '履行期限'],
  ['payment', '付款方式'],
  ['breach', '违约责任'],
  ['dispute', '争议解决'],
]);
const REQUIRED_PLACEHOLDER = '【待补充】';

function cleanText(value) {
  return String(value ?? '').replaceAll(/\r\n?/gu, '\n').trim();
}

function detectDocumentKind(text, preferredKind = 'auto') {
  if (preferredKind === 'report' || preferredKind === 'contract') return preferredKind;
  const normalized = cleanText(text);
  if (/(合同|协议|甲方|乙方|出租|承租|采购方|供应方)/u.test(normalized)) return 'contract';
  return 'report';
}

function defaultTemplateFor(kind) {
  return kind === 'contract' ? 'contract-free' : 'report-free';
}

function buildConversationMessages({
  preferredKind = 'auto',
  conversation = [],
  currentFields = {},
  currentContent = '',
  referencePrompt = '无',
}) {
  const templates = ['report-free', 'contract-free'].map(id => getTemplate(id));
  const fieldSchemas = Object.fromEntries(templates.map(item => [item.documentKind, item.fields.map(({key,label}) => ({key,label}))]));
  const schema = {
    documentKind: 'report 或 contract',
    templateId: '报告使用 report-free，合同使用 contract-free',
    assistantMessage: '简短说明已经生成或重新生成',
    fields: `所选模板的字段对象，只能填写用户明确提供或确认的事实；合同关键项缺失时填写${REQUIRED_PLACEHOLDER}`,
    documentText: `直接生成的完整公文纯文本；合同关键项缺失时在正文对应位置写${REQUIRED_PLACEHOLDER}`,
  };
  return [
    {
      role: 'system',
      content: [
        "你是村居公文拟写助手。收到用户要求后必须直接生成完整正文，不得向用户追问。",
        '只输出一个可解析的严格 JSON 对象，不要 Markdown 代码块，不要分析过程，不要输出 JSON 之外的文字。',
        `不得杜撰姓名、主体、金额、日期、政策编号或其他事实。地点、工作方式、成效、问题和统计数字等未提供的信息，不得扩写成已经发生的事实。未提供的成效和问题章节直接省略，不得写成“没有问题”“未收到反馈”或“意识增强”。不要为凑字数编造；合同必需信息缺失时使用${REQUIRED_PLACEHOLDER}。`,
        `合同中的甲乙双方、标的或服务、金额或计价、期限、付款、违约责任和争议解决缺失时，字段和正文都必须明确写${REQUIRED_PLACEHOLDER}，不能因此停止生成。`,
        `输出结构：${JSON.stringify(schema)}`,
        '只区分报告与合同，不套用固定模板。报告根据用户描述组织请示、通知、通告、总结、方案或其他材料，避免机械拼接背景、成效、问题等无关章节。合同根据实际标的组织必要条款。',
        `可提取的事项字段：${JSON.stringify(fieldSchemas)}`,
        '按系统指定的村居模式使用单位称谓。保留用户明确要求保留的表述。用户标记为本次事实的文件、业务记录可以作为拟写依据，历史范文和仅参考写法的材料不得提供本次事实。',
        '优先级：本次明确要求高于长期写作偏好；人工设置或明确长期要求高于自动归纳习惯，个人偏好高于历史写法。历史写法只影响表达与结构，不能提供本次主体、金额、日期、事实或合同条款中的具体约定。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `用户类型偏好：${preferredKind}`,
        `当前已确认字段：${JSON.stringify(currentFields || {})}`,
        `当前公文正文：${cleanText(currentContent) || '无'}`,
        `已确认参考资料：${cleanText(referencePrompt) || '无'}`,
        `本次拟写或补充要求：${JSON.stringify(conversation.map((item) => ({ role: item.role, content: cleanText(item.content) })))}`,
        '如果已有正文，请结合当前正文与本次补充要求重新生成全文；不要只返回修改片段。',
      ].join('\n\n'),
    },
  ];
}

function parseConversationResponse(content, {
  fallbackKind = 'report',
  fallbackTemplateId = defaultTemplateFor(fallbackKind),
  currentFields = {},
  forceKind = null,
} = {}) {
  const normalizedContent = cleanText(content);
  if (!normalizedContent) throw new Error('AI 未返回完整公文正文，请重试');
  const structured = extractAiJsonObject(normalizedContent);
  if (!structured && /^\s*(?:```(?:json)?\s*)?\{/iu.test(normalizedContent)) {
    throw new Error('AI 返回公文格式不完整，请保留当前草稿后重试');
  }
  const parsed = structured || { documentText: normalizedContent };
  const documentKind = ['report', 'contract'].includes(forceKind) ? forceKind : ['report', 'contract'].includes(parsed.documentKind) ? parsed.documentKind : fallbackKind;
  let templateId = cleanText(parsed.templateId) || fallbackTemplateId;
  let template;
  try {
    template = getTemplate(templateId);
    if (template.documentKind !== documentKind || template.isCustom) throw new Error('mismatch');
  } catch {
    templateId = defaultTemplateFor(documentKind);
    template = getTemplate(templateId);
  }
  const allowedKeys = new Set(template.fields.map((field) => field.key));
  const merged = { ...(currentFields || {}), ...(parsed.fields && typeof parsed.fields === 'object' && !Array.isArray(parsed.fields) ? parsed.fields : {}) };
  const fields = Object.fromEntries(Object.entries(merged).filter(([key]) => allowedKeys.has(key)).map(([key, value]) => [key, cleanText(value)]));
  const validation = validateFields(templateId, fields);
  const missingKeys = documentKind === 'contract'
    ? [...new Set([...validation.missing, ...CONTRACT_REQUIRED.filter(([key]) => !cleanText(fields[key]) || ['待补充', '请补充'].includes(cleanText(fields[key]))).map(([key]) => key)])]
    : validation.missing;
  if (!cleanText(fields.title)) fields.title = cleanText(parsed.title) || cleanText(parsed.documentText).split('\n')[0].slice(0, 80) || (documentKind === 'contract' ? '新建合同' : '新建报告');
  const missing = missingKeys.map((key) => template.fields.find((field) => field.key === key)?.label || key);
  if (documentKind === 'contract') {
    for (const key of missingKeys) fields[key] = REQUIRED_PLACEHOLDER;
  }
  const status = 'ready';
  let assistantMessage = cleanText(parsed.assistantMessage);
  if (!assistantMessage) assistantMessage = '公文已生成，请在右侧核验和修改。';
  let documentText = cleanText(parsed.documentText);
  if (!documentText) throw new Error('AI 未返回完整公文正文，请重试');
  if (documentKind === 'contract' && missing.length) {
    const missingNotice = missing.map((label) => `${label}：${REQUIRED_PLACEHOLDER}`).join('\n');
    documentText = `${documentText}\n\n待补充事项\n${missingNotice}`;
  }
  return { documentKind, templateId, status, assistantMessage, fields, documentText, missing };
}

module.exports = {
  CONTRACT_REQUIRED,
  REQUIRED_PLACEHOLDER,
  buildConversationMessages,
  defaultTemplateFor,
  detectDocumentKind,
  parseConversationResponse,
};
