'use strict';

const { canRead } = require('./document-recommendation');
const { safeSignals } = require('./writing-profile-service');
const { writingPrivateValues } = require('./writing-privacy');

const ALLOWED_BUSINESS_COLLECTIONS = Object.freeze([
  'personnel', 'households', 'partyMembers', 'visitRecords', 'dutyRecords',
  'finances', 'landParcel', 'certificates', 'documents',
]);

function stableJson(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.map(stableJson).join('；');
  return Object.keys(value).sort().map((key) => `${key}：${stableJson(value[key])}`).join('；');
}

function excerpt(text, limit = 1200) {
  const normalized = String(text || '').replaceAll(/\s+/gu, ' ').trim();
  return normalized.length > limit ? `${normalized.slice(0, limit)}…` : normalized;
}

function buildDocumentReference(database, accountId, reference) {
  const document = (database.documentDrafts || []).find((item) => item.id === reference.documentId);
  if (!document || !canRead(document, accountId)) throw new Error('无权引用该历史公文');
  const versionId = reference.versionId || document.currentVersionId;
  const version = (database.documentVersions || []).find((item) => item.id === versionId && item.documentId === document.id);
  if (!version) throw new Error('历史公文版本不存在');
  const usedExcerpt = excerpt(version.contentText, 1600);
  return {
    sourceType: 'document', sourceCollection: 'documentDrafts', sourceRecordId: document.id,
    sourceVersionId: version.id, sourceTitle: document.title, usedExcerpt,
    selectedBy: reference.selectedBy === 'recommended' ? 'recommended' : 'user',
    promptText: `【历史公文：${document.title}】\n${usedExcerpt}`,
  };
}

function buildBusinessReference(database, reference) {
  if (!ALLOWED_BUSINESS_COLLECTIONS.includes(reference.collection)) throw new Error(`不允许引用业务集合：${reference.collection}`);
  const requestedIds = new Set(Array.isArray(reference.recordIds) ? reference.recordIds : []);
  const records = (database[reference.collection] || []).filter((record) => requestedIds.has(record.id));
  if (records.length !== requestedIds.size) throw new Error('部分业务记录不存在');
  const usedExcerpt = excerpt(records.map(stableJson).join('\n'), 1600);
  return {
    sourceType: 'business', sourceCollection: reference.collection,
    sourceRecordId: [...requestedIds].join(','), sourceVersionId: null,
    sourceTitle: reference.title || `${reference.collection} 已选 ${records.length} 条`, usedExcerpt,
    selectedBy: reference.selectedBy === 'recommended' ? 'recommended' : 'user',
    promptText: `【业务数据：${reference.title || reference.collection}】\n${usedExcerpt}`,
    privateValues: writingPrivateValues(records),
  };
}

function buildStyleReference(database, accountId, reference, profile) {
  const document = (database.documentDrafts || []).find(item => item.id === reference.documentId);
  if (!document || document.ownerUserId !== accountId || document.status !== 'final' || document.styleLearningAllowed === false) throw new Error('该文稿不能作为个人写法参考');
  const version = (database.documentVersions || []).find(item => item.id === reference.versionId && item.documentId === document.id);
  if (!version) throw new Error('历史写法版本不存在');
  const signals = safeSignals(version.contentText), blocked=new Set(profile?.suppressedStyleSignals||[]);
  if(blocked.has('learned-closing')){delete signals.phraseCounts[signals.closing.replace(/[。！]$/u,'')];signals.closing='';}
  if(blocked.has('learned-salutation'))signals.salutation='';
  if(blocked.has('learned-headings'))signals.headingStyle='';
  const usedExcerpt = [signals.headingStyle, signals.closing ? `通用结尾：${signals.closing}` : '', signals.salutation ? `通用称谓：${signals.salutation}` : '',
    blocked.has('learned-paragraphs')?'':`常用段落约 ${signals.averageParagraphLength} 字`, Object.keys(signals.phraseCounts).length ? `通用措辞：${Object.keys(signals.phraseCounts).join('、')}` : ''].filter(Boolean).join('；');
  return { sourceType: 'style', sourceCollection: 'documentDrafts', sourceRecordId: document.id, sourceVersionId: version.id,
    sourceTitle: document.title, usedExcerpt, selectedBy: 'recommended', promptText: `【历史写法，仅参考结构与措辞】\n${usedExcerpt}` };
}

function buildDocumentContext({ database, accountId, template, fields, selectedReferences = [], profile = null, maxChars = 12_000 }) {
  const references = selectedReferences.map((reference) => reference.type === 'style' ? buildStyleReference(database, accountId, reference, profile) : reference.type === 'material' ? {sourceType:'material',sourceCollection:'localReference',sourceRecordId:String(reference.name||'参考资料'),sourceVersionId:null,sourceTitle:String(reference.name||'参考资料'),usedExcerpt:String(reference.text||'').slice(0,8000),selectedBy:'user',promptText:'【人工选择的参考文件：'+String(reference.name||'参考资料')+'】\n'+String(reference.text||'').slice(0,8000)} : reference.type === 'document'
    ? buildDocumentReference(database, accountId, reference)
    : buildBusinessReference(database, reference));
  const header = [
    `公文模板：${template.name}`,
    `章节顺序：${(template.sections || []).join('、')}`,
    `用户填写字段：${stableJson(fields)}`,
    profile ? `个人写作偏好（本次当前要求优先）：${stableJson(profile.memories ? {语气:profile.preferredTone,记忆:profile.memories.slice(0,40).map(item => ({来源:item.origin,要求:item.text}))} : profile)}`.slice(0, 3500) : '',
    '要求：只依据用户填写字段与下列已选来源拟写；不得杜撰主体、金额、期限或事实；合同必须提示人工核验。',
  ].filter(Boolean).join('\n');

  let remaining = Math.max(0, maxChars - header.length - 40);
  const included = [];
  const privateValues = writingPrivateValues(fields);
  const omitted = [];
  const ordered = [...references].sort((left, right) => (left.selectedBy === 'user' ? -1 : 1) - (right.selectedBy === 'user' ? -1 : 1));
  for (const reference of ordered) {
    if (reference.promptText.length <= remaining) {
      included.push(reference.promptText);
      for (const value of reference.privateValues || []) privateValues.add(value);
      remaining -= reference.promptText.length;
    } else {
      omitted.push({ sourceRecordId: reference.sourceRecordId, sourceTitle: reference.sourceTitle, reason: '上下文长度限制' });
    }
  }
  return {
    prompt: `${header}\n\n已选参考资料：\n${included.join('\n\n') || '无'}`,
    references: references.map(({ privateValues: _values, ...reference }) => reference),
    omitted, privateValues,
  };
}

module.exports = { ALLOWED_BUSINESS_COLLECTIONS, buildDocumentContext, stableJson };
