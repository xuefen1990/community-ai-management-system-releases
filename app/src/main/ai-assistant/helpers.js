'use strict';
const { extractAiJsonObject } = require('../ai-json-response');

function text(value) {
  return String(value ?? '').trim();
}

function cleanRequestedDocumentCategory(value) {
  return text(value)
    .replace(/^[“”"'《》【】\s]+|[“”"'《》【】\s]+$/gu, '')
    .replace(/^(?:电子)?档案(?:分类|类别)[：:]?/u, '')
    .replace(/(?:分类|类别)(?:里|里面|下)?$/u, '')
    .replace(/(?:里|里面|下)$/u, '')
    .trim();
}

function requestedDocumentCategory(message) {
  const value = text(message);
  const quoted = value.match(/(?:新建|建立|创建|增加|添加|归档到|存档到|放到|移到)[^“”《》]{0,10}[“”《》]([^“”《》]{2,30})[“”《》]/u)?.[1];
  if (quoted) return cleanRequestedDocumentCategory(quoted);
  const patterns = [
    /(?:新建|建立|创建|增加|添加)(?:一个)?(?:电子)?档案(?:分类|类别)[：:]?\s*([^\n，,。；;]{2,30}?)(?=[，,。；;]?\s*(?:并|然后|再|把|将|用于|并归档|$))/u,
    /(?:新建|建立|创建|增加|添加)(?:一个)?\s*([^\n，,。；;]{2,30}?)(?=(?:分类|类别)?[，,。；;]?\s*(?:并|然后|再|把|将|里|里面|下|归档|存档|$))/u,
    /(?:归档到|存档到|放到|移到)(?:电子)?档(?:案柜)?(?:的)?(?:分类|类别)?[：:]?\s*([^\n，,。；;]{2,30}?)(?=(?:分类|类别)?[，,。；;]?\s*(?:里|里面|下|$))/u,
  ];
  for (const pattern of patterns) {
    const result = cleanRequestedDocumentCategory(value.match(pattern)?.[1]);
    if (result) return result;
  }
  return '';
}

function isDocumentCategoryArchiveRequest(message) {
  const value = text(message);
  const archiveIntent = /(?:归档|存档)|(?:录入|导入|放到|移到).{0,16}(?:电子)?档案|档案管理|电子档案柜/u.test(value);
  const categoryIntent = /(?:新建|建立|创建|增加|添加)|(?:归档到|存档到|放到|移到)/u.test(value);
  return archiveIntent && categoryIntent && Boolean(requestedDocumentCategory(value));
}

function yearFrom(value) {
  const matched = text(value).match(/(?:19|20)\d{2}/u);
  return matched ? Number(matched[0]) : null;
}

function cents(value) {
  const amount = Number(value || 0);
  return Number.isFinite(amount) ? amount : 0;
}

function financeAmountCents(record) {
  if (record?.amountCents !== undefined && record?.amountCents !== null && record?.amountCents !== '') return cents(record.amountCents);
  const amount = Number(String(record?.amount ?? 0).replace(/[￥¥元,，\s]/gu, ''));
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

function financeRecordDate(record) {
  return text(record?.date || record?.recordDate || record?.transactionDate || record?.createdAt);
}

function financeVoucherNumber(record) {
  return text(record?.voucherNumber || record?.voucher_number || record?.voucher);
}

function formatMoney(value) {
  return `¥${(cents(value) / 100).toFixed(2)}`;
}

function yuanToCents(value) {
  const normalized = text(value).replace(/[￥¥元,，\s]/gu, '');
  if (!/^\d+(?:\.\d{1,2})?$/u.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null;
}

function personId(person) {
  return text(person?.id || person?.personId || person?.id_card || person?.idCard);
}

function personName(person) {
  return text(person?.name || person?.person_name || person?.resident_name);
}

function personGroup(person) {
  return text(person?.village_group || person?.villageGroup || person?.group || person?.group_name);
}

function personIdentityCard(person) {
  return text(person?.id_card || person?.idCard || person?.identity_card || person?.identityCard);
}

function personHouseholdId(person) {
  return text(person?.household_id || person?.householdId || person?.household_no || person?.householdNo || person?.household_number || person?.householdNumber);
}

function personRelationToHead(person) {
  return text(person?.relation_to_head || person?.relationToHead || person?.household_relation || person?.householdRelation || person?.relationship_to_head || person?.relationshipToHead || person?.relation);
}

function relationDescription(relation) {
  const value = text(relation);
  if (/^(?:子|女|儿子|女儿|子女)$/u.test(value)) return '子女';
  if (/^(?:配偶|妻子|丈夫|夫|妻)$/u.test(value)) return '配偶';
  return value;
}

function onlineAnalysisRequested(message) {
  return /(?:在线|联网).{0,8}(?:AI|人工智能).{0,12}(?:分析|判断|研判)|(?:用|请用|交给).{0,8}(?:在线|联网).{0,8}(?:AI|人工智能)|(?:在线|联网)(?:分析|研判)/u.test(text(message));
}

function sensitiveContentLabels(message) {
  const value = text(message);
  const labels = [];
  if (/\b\d{17}[\dXx]\b/u.test(value) || /(身份证|证件号|身份号码)/u.test(value)) labels.push('身份证信息');
  if (/\b1\d{10}\b/u.test(value) || /手机号/u.test(value)) labels.push('手机号码');
  if (/\b\d{12,19}\b/u.test(value) || /(银行卡|卡号|银行账户)/u.test(value)) labels.push('银行卡或账户信息');
  if (/(?:姓名|住址|地址)[：:]/u.test(value)) labels.push('个人身份或住址信息');
  return labels;
}

function redactOnlineAnalysisText(message) {
  return text(message)
    .replace(/\b\d{17}[\dXx]\b/gu, '[身份证号已脱敏]')
    .replace(/\b1\d{10}\b/gu, '[手机号已脱敏]')
    .replace(/\b\d{12,19}\b/gu, '[银行卡号已脱敏]')
    .replace(/(姓名[：:]\s*)[\u4e00-\u9fff]{2,6}/gu, '$1[姓名已脱敏]')
    .replace(/((?:住址|地址)[：:]\s*)[^；;，,。\n]+/gu, '$1[住址已脱敏]');
}

function certificateCode(certificate) {
  return text(certificate?.recordCode || certificate?.code || certificate?.certificateCode);
}

function databaseFingerprint(database) {
  const snapshot = structuredClone(database || {});
  delete snapshot.aiAssistantOperations;
  delete snapshot.aiAssistantTasks;
  return JSON.stringify(snapshot);
}

function paymentYear(item, batch) {
  return yearFrom(item?.paidAt)
    || yearFrom(batch?.completedAt)
    || yearFrom(batch?.batchDate)
    || yearFrom(batch?.period)
    || yearFrom(batch?.createdAt);
}

function plannedPaymentYear(item, batch) {
  return yearFrom(batch?.batchDate)
    || yearFrom(batch?.period)
    || yearFrom(batch?.completedAt)
    || yearFrom(item?.createdAt)
    || yearFrom(batch?.createdAt);
}

function localDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function createWorkNumber(workItems, date = new Date()) {
  const prefix = `GZ-${localDate(date).replaceAll('-', '')}-`;
  const largestSequence = (Array.isArray(workItems) ? workItems : [])
    .map((item) => text(item?.number))
    .filter((number) => number.startsWith(prefix))
    .map((number) => Number(number.slice(prefix.length)))
    .filter(Number.isInteger)
    .reduce((largest, sequence) => Math.max(largest, sequence), 0);
  return `${prefix}${String(largestSequence + 1).padStart(3, '0')}`;
}

function lastUserMessage(messages) {
  return [...(Array.isArray(messages) ? messages : [])]
    .reverse()
    .find((message) => message?.role === 'user' && text(message.content));
}

function recentConversation(messages, limit = 60) {
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => ['user', 'assistant', 'system'].includes(text(message?.role)) && text(message?.content))
    .slice(-limit)
    .map((message) => ({ role: text(message.role), content: text(message.content) }));
}

function parseOnlinePlan(content) {
  const raw = text(content).replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    const plan = JSON.parse(raw.slice(start, end + 1));
    if (!plan || typeof plan.canonicalMessage!=='string' ||
        (plan.intent && !['query','navigate','create','update','delete','chat'].includes(plan.intent))) return null;
    const canonicalMessage = text(plan.canonicalMessage);
    if (!canonicalMessage || canonicalMessage.length > 2000) return null;
    return {
      canonicalMessage,
      intent: text(plan.intent) || 'query',
      needsFacts: plan.needsFacts === true,
      // The model is never allowed to request the complete resident database.
      // Local code selects a small, relevant fact bundle instead.
      dataScope: 'related_records',
    };
  } catch {
    return null;
  }
}

function parseCertificateDraftResponse(content, templates = [], mode) {
  const raw = text(content).replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '');
  if (!raw.includes('{')) throw new Error('AI 返回内容无法识别，请保留当前草稿后重试');
  const value = extractAiJsonObject(raw);
  if (!value) throw new Error('AI 返回内容格式不完整，请保留当前草稿后重试');
  const templateIds = new Set((Array.isArray(templates) ? templates : []).map(item => text(item?.id)).filter(Boolean));
  const recommendedTemplateId = templateIds.has(text(value?.recommendedTemplateId)) ? text(value.recommendedTemplateId) : '';
  const residentNames = [...new Set((Array.isArray(value?.residentNames) ? value.residentNames : []).map(name => text(name)).filter(Boolean))].slice(0, 6);
  const manualValues = value?.manualValues && typeof value.manualValues === 'object' && !Array.isArray(value.manualValues)
    ? Object.fromEntries(Object.entries(value.manualValues).map(([key, item]) => [text(key), text(item)]).filter(([key]) => key)) : {};
  const wording = mode === 'village' ? value => require('../../shared/work-mode').wording(value, mode)
    : require('../../shared/certificate-management-model').communityWording;
  return {
    reply: wording(text(value?.reply) || (value?.needsMoreInfo ? '还需要补充一些信息。' : '草稿已生成，请核对居民和正文。')),
    needsMoreInfo: value?.needsMoreInfo === true,
    questions: (Array.isArray(value?.questions) ? value.questions : []).map(item => wording(text(item))).filter(Boolean).slice(0, 5),
    residentNames,
    residents: (Array.isArray(value?.residents)?value.residents:[]).slice(0,6).filter(p=>/^person[1-6]$/.test(p?.subjectKey)).map(p=>Object.fromEntries(["subjectKey",...require("../../shared/certificate-conversation").fields].filter(k=>p[k]!=null).map(k=>[k,text(p[k]).slice(0,500)]))),
    recommendedTemplateId,
    draftMode: recommendedTemplateId && value?.draftMode !== 'temporary' ? 'template' : 'temporary',
    title: wording(text(value?.title)).slice(0, 100),
    content: wording(value?.content || '').trim().slice(0, 12000),
    manualValues,
    changeSummary: text(value?.changeSummary).slice(0, 500),
  };
}

function isResidentOverviewRequest(message) {
  return /(基本情况|基本信息|个人情况|居民情况|档案情况|个人资料)/u.test(text(message));
}

function safeOnlineError(error) {
  const message = text(error?.message || error)
    .replace(/Bearer\s+[^\s"']+/giu, 'Bearer ***')
    .replace(/sk-[A-Za-z0-9_-]{12,}/gu, '***')
    .slice(0, 240);
  return message || '在线服务暂时没有响应';
}

function sanitizeFactValue(value, depth = 0) {
  if (depth > 5) return null;
  if (Array.isArray(value)) return value.slice(0, 20).map(item => sanitizeFactValue(item, depth + 1));
  if (!value || typeof value !== 'object') return typeof value === 'string' ? value.slice(0, 500) : value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (/(?:identity|id_?card|身份证|bank|card_?number|银行卡|phone|mobile|电话|token|secret|password)/iu.test(key)) continue;
    result[key] = sanitizeFactValue(item, depth + 1);
  }
  return result;
}

function relationChildGender(relation) {
  const value = text(relation);
  if (/^(?:[长次幼独二三四五六七八九十]?(?:子|儿子))$/u.test(value)) return 'male';
  if (/^(?:[长次幼独二三四五六七八九十]?(?:女|女儿))$/u.test(value)) return 'female';
  return '';
}

function isAnnualAmountQuestion(message) {
  const value = text(message);
  return /(发了|发放|实发|已发|累计).{0,18}(多少钱|多少|金额|总额|合计)|(多少钱|多少|金额|总额|合计).{0,18}(发了|发放|实发|已发|累计)/u.test(value);
}

function isPaymentQuestion(message) {
  const value = text(message);
  return isAnnualAmountQuestion(value)
    || /(哪个|哪一个).{0,12}(组|(?:村民|居民)组).{0,12}(发放|实发|已发).{0,12}(最多|最高)/u.test(value)
    || /(发放|实发|已发).{0,12}(最多|最高).{0,12}(组|(?:村民|居民)组)/u.test(value);
}

function isAllYearsPaymentRequest(message) {
  const value = text(message);
  return /(历年|全部年份|所有年份|各年度|各年份|有记录以来|从建档以来|至今)/u.test(value)
    || /(累计|总计|总共|一共|共计).{0,18}(发了|发放|实发|已发|金额|多少)/u.test(value)
    || /(发了|发放|实发|已发).{0,18}(累计|总计|总共|一共|共计)/u.test(value);
}

function paymentPeriodLabel(year, allYears = false) {
  return allYears ? '历年' : `${year} 年`;
}

function isSystemDataRequest(message) {
  const value = text(message);
  return /(村民|居民|人员|档案|发放|资金|承包费|补贴|合同|地块|值班|党员|台账|系统).{0,24}(多少|查询|查|统计|修改|新增|删除|导出|跳转|打开|看看|信息|记录)/u.test(value)
    || /(查询|查|统计|修改|新增|删除|导出|跳转|打开).{0,24}(村民|居民|人员|档案|发放|资金|承包费|补贴|合同|地块|值班|党员|台账|系统)/u.test(value);
}

function isCountQuestion(message) {
  return /(多少|几(个|人|条|份|块)|数量|人数|总数)/u.test(text(message));
}

function navigationTarget(message) {
  const value = text(message);
  if (!/(打开|进入|跳转|去|查看).{0,14}|.{0,14}(打开|进入|跳转|去|查看)/u.test(value)) return null;
  const targets = [
    { pattern: /(资金发放|发放中心|承包费)/u, target: 'tab-contract-fees', label: '资金发放中心' },
    { pattern: /(居民一户一档|(?:村民|居民)档案|居民档案|人员档案)/u, target: 'tab-personnel', label: '居民一户一档' },
    { pattern: /党员/u, target: 'tab-party', label: '党员管理' },
    { pattern: /(民情|走访)/u, target: 'tab-visit-records', label: '民情记录' },
    { pattern: /值班/u, target: 'tab-duty', label: '村里值班' },
    { pattern: /(财务|收支)/u, target: 'tab-finance', label: '财务收支' },
    { pattern: /(土地|地块|确权)/u, target: 'tab-land', label: '土地承包确权' },
    { pattern: /工作管理/u, target: 'tab-work-management', label: '工作管理' },
    { pattern: /(公文拟写|公文)/u, target: 'tab-document-drafting', label: '公文拟写' },
    { pattern: /证明/u, target: 'tab-certificate', label: '证明开具' },
    { pattern: /(电子档案|档案柜)/u, target: 'tab-documents', label: '电子档案柜' },
    { pattern: /(系统设置|设置)/u, target: 'tab-settings', label: '系统设置' },
    { pattern: /统计/u, target: 'tab-statistics', label: '数据统计' },
  ];
  const matched = targets.find((item) => item.pattern.test(value));
  return matched ? { target: matched.target, label: matched.label } : null;
}

module.exports = { text, cleanRequestedDocumentCategory, requestedDocumentCategory, isDocumentCategoryArchiveRequest, yearFrom, cents, financeAmountCents, financeRecordDate, financeVoucherNumber, formatMoney, yuanToCents, personId, personName, personGroup, personIdentityCard, personHouseholdId, personRelationToHead, relationDescription, onlineAnalysisRequested, sensitiveContentLabels, redactOnlineAnalysisText, certificateCode, databaseFingerprint, paymentYear, plannedPaymentYear, localDate, createWorkNumber, lastUserMessage, recentConversation, parseOnlinePlan, parseCertificateDraftResponse, isResidentOverviewRequest, safeOnlineError, sanitizeFactValue, relationChildGender, isAnnualAmountQuestion, isPaymentQuestion, isAllYearsPaymentRequest, paymentPeriodLabel, isSystemDataRequest, isCountQuestion, navigationTarget };
