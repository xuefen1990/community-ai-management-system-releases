'use strict';

const crypto = require('node:crypto');
const COMMON_PHRASES = ['现将有关情况报告如下', '在上级部门的指导下', '下一步', '特此报告', '请予审议', '以上请示'];

function cleanLines(contentText) {
  return String(contentText || '').split(/\n+/u).map((line) => line.trim()).filter(Boolean);
}

function extractWritingSignals(contentText) {
  const lines = cleanLines(contentText);
  const paragraphs = lines.filter((line) => !/^(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\d+[.、])/u.test(line));
  const salutation = lines.find((line) => /^(?:尊敬的|各位).{0,30}[：:]$/u.test(line)) || '';
  const sectionHeadings = lines.filter((line) => /^(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\d+[.、])/u.test(line)).slice(0, 12);
  const closing = [...lines].reverse().find((line) => /(?:特此报告|请予审议|以上请示|此致|敬礼)[。！]?$/u.test(line)) || '';
  const averageParagraphLength = paragraphs.length
    ? Math.round(paragraphs.reduce((total, line) => total + line.length, 0) / paragraphs.length)
    : 0;
  const phraseCounts = Object.fromEntries(COMMON_PHRASES.map((phrase) => [phrase, String(contentText || '').split(phrase).length - 1]).filter(([, count]) => count > 0));
  return { salutation, sectionHeadings, closing, averageParagraphLength, phraseCounts };
}

function kindOf(value) { return value === 'contract' ? 'contract' : 'report'; }
function text(value, limit = 500) { return String(value ?? '').trim().slice(0, limit); }
function mostWeighted(weights) { return Object.entries(weights || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || ''; }
function safeSignals(content) {
  const signals = extractWritingSignals(content);
  // Only structural features and a fixed generic vocabulary become memories.
  // Names, amounts, dates, subject-specific headings and arbitrary quotes do not.
  signals.salutation = /^(?:尊敬的)?(?:各位领导|各位同事|各位居民|各位代表)[：:]$/u.test(signals.salutation) ? signals.salutation : '';
  signals.closing = signals.closing.match(/(?:特此报告|请予审议|以上请示|此致|敬礼)[。！]?$/u)?.[0] || '';
  signals.sectionHeadings = [];
  signals.headingStyle = /^[一二三四五六七八九十]+、/mu.test(content) ? '中文序号分节' : /^\d+[.、]/mu.test(content) ? '数字序号分节' : '';
  return signals;
}

function explicitStyleRules(messages = [], documentKind = 'report') {
  const rules = new Map();
  for (const message of messages) {
    if (message.role !== 'user') continue;
    const value = text(message.content, 3000);
    if(documentKind==='contract'&&/(?:以后|今后).{0,5}报告/u.test(value)||documentKind==='report'&&/(?:以后|今后).{0,5}合同/u.test(value))continue;
    // A one-off edit never becomes a permanent instruction by itself.
    if (!/(?:以后|今后|记住|往后|每次都|一直都)/u.test(value)) continue;
    if (/(?:简洁|简短|精简|少写|不要太长)/u.test(value)) rules.set('explicit-length', '文字简洁，优先短篇，避免重复说明。');
    else if (/(?:详细|详尽|充分展开)/u.test(value)) rules.set('explicit-length', '在已知事实范围内充分说明，不为增加篇幅补造事实。');
    if (/(?:不要|避免|少用|不写).{0,8}(?:空话|套话|夸大|虚话)/u.test(value)) rules.set('explicit-empty', '避免空话套话和夸大表述，直接说明事项。');
    if (/(?:正式|严谨|规范)/u.test(value)) rules.set('explicit-tone', '语气正式、严谨，表达务实。');
    if (/(?:不要|不).{0,5}(?:分段|分节|小标题)/u.test(value)) rules.set('explicit-headings', '短文优先连贯叙述，不机械增加小标题。');
    else if (/(?:分条|分点|分节|小标题)/u.test(value)) rules.set('explicit-headings', '内容较多时分条分节，层次清楚。');
    if (documentKind==='contract'&&/(?:写明|明确|包含).{0,12}验收/u.test(value)) rules.set('explicit-acceptance', '合同明确验收要求；没有提供的标准保留待补充。');
    if (documentKind==='contract'&&/(?:写明|明确|包含).{0,12}付款/u.test(value)) rules.set('explicit-payment', '合同明确付款条件；没有提供的金额与节点保留待补充。');
  }
  return [...rules].map(([id, value]) => ({ id, text: value }));
}

function contribution({ documentId, versionId, contentText, aiContentText = '', messages = [], finalizedAt, documentKind = 'report' }) {
  const signals = safeSignals(contentText);
  const finalLength = String(contentText || '').replace(/\s/gu, '').length;
  const aiLength = String(aiContentText || '').replace(/\s/gu, '').length;
  return { documentId, versionId, finalizedAt, signals, weight: aiContentText && contentText !== aiContentText ? 3 : 1,
    shortened: aiLength > 60 && finalLength < aiLength * 0.7,
    removedPhrases: COMMON_PHRASES.filter(phrase => aiContentText.includes(phrase) && !String(contentText).includes(phrase)),
    explicitRules: explicitStyleRules(messages,documentKind) };
}

function rootProfile(database, userId, create = false) {
  database.writingProfiles ||= [];
  let root = database.writingProfiles.find(item => item.userId === userId);
  if (!root && create) { root = { userId, version: 2, byKind: {} }; database.writingProfiles.push(root); }
  if (root && !root.byKind) {
    root.byKind={};root.legacyPreferences={};
    if(root.preferredTone)root.legacyPreferences.preferredTone=root.preferredTone;
    for(const [key,weights] of [['preferredSalutation','salutationWeights'],['preferredClosing','closingWeights']])if(root[key]&&!root[weights]?.[root[key]])root.legacyPreferences[key]=root[key];
  }
  return root;
}
function bucketFor(root, kind) {
  if(root.byKind[kind]) return root.byKind[kind];
  const bucket={ contributions: {}, memoryOverrides: {}, excludedDocumentIds: [], learnFromFinals: true, autoReference: true };
  if(kind==='report'&&root.legacyPreferences){
    const legacy=root.legacyPreferences;
    if(legacy.preferredTone)bucket.preferredTone=text(legacy.preferredTone,60);
    for(const [key,label] of [['preferredSalutation','称谓'],['preferredClosing','结尾']])if(legacy[key])bucket.memoryOverrides['legacy-'+key]=`适用时使用${label}“${text(legacy[key])}”。`;
    delete root.legacyPreferences;
  }
  root.byKind[kind]=bucket;return bucket;
}
function permittedSource(document, userId, kind, bucket) {
  return document.ownerUserId === userId && kindOf(document.documentKind) === kind && document.status === 'final'
    && document.styleLearningAllowed !== false && document.isTest !== true && !bucket.excludedDocumentIds.includes(document.id);
}
function syncSources(database, root, kind) {
  const bucket = bucketFor(root, kind);
  const documents = database.documentDrafts || [], versions = database.documentVersions || [];
  const byId = new Map(documents.map(document => [document.id, document]));
  for (const id of Object.keys(bucket.contributions)) {
    const document = byId.get(id);
    if (document && !permittedSource(document, root.userId, kind, bucket)) delete bucket.contributions[id];
  }
  if (!bucket.learnFromFinals) return bucket;
  const sources = documents.filter(document => permittedSource(document, root.userId, kind, bucket))
    .sort((a, b) => String(b.finalizedAt || b.updatedAt).localeCompare(String(a.finalizedAt || a.updatedAt))).slice(0, 200);
  const retained=new Set(sources.map(document=>document.id)), known=new Map(documents.map(document=>[document.id,document]));
  for(const id of Object.keys(bucket.contributions))if(known.has(id)&&!retained.has(id))delete bucket.contributions[id];
  for (const document of sources) {
    const version = versions.find(item => item.id === document.currentVersionId && item.documentId === document.id);
    if (!text(version?.contentText)) continue;
    if (bucket.contributions[document.id]?.versionId === version.id) continue;
    const ai = versions.filter(item => item.documentId === document.id && item.changeOrigin === 'ai' && item.versionNumber <= version.versionNumber).sort((a, b) => b.versionNumber - a.versionNumber)[0];
    bucket.contributions[document.id] = contribution({ documentId: document.id, documentKind:document.documentKind, versionId: version.id, contentText: version.contentText,
      aiContentText: ai?.contentText || '', messages: (database.documentDraftMessages || []).filter(item => item.documentId === document.id), finalizedAt: document.finalizedAt });
  }
  return bucket;
}

function profileView(database, root, kind) {
  const bucket = syncSources(database, root, kind), sources = Object.values(bucket.contributions);
  const closingWeights = {}, salutationWeights = {}, phraseWeights = {}, headingWeights = {};
  let totalLength = 0;
  const explicit = new Map();
  for (const source of sources.sort((a, b) => String(a.finalizedAt).localeCompare(String(b.finalizedAt)))) {
    const { signals, weight = 1 } = source;
    if (signals.closing) closingWeights[signals.closing] = (closingWeights[signals.closing] || 0) + weight;
    if (signals.salutation) salutationWeights[signals.salutation] = (salutationWeights[signals.salutation] || 0) + weight;
    if (signals.headingStyle) headingWeights[signals.headingStyle] = (headingWeights[signals.headingStyle] || 0) + weight;
    for (const [phrase, count] of Object.entries(signals.phraseCounts || {})) phraseWeights[phrase] = (phraseWeights[phrase] || 0) + count * weight;
    totalLength += signals.averageParagraphLength;
    for (const rule of source.explicitRules || []) explicit.set(rule.id, rule);
  }
  let memories = [...explicit.values()].map(rule => ({ ...rule, origin: '明确要求' }));
  const add = (id, value, origin = '定稿习惯') => { if (value) memories.push({ id, text: value, origin }); };
  const closing = mostWeighted(closingWeights), salutation = mostWeighted(salutationWeights), heading = mostWeighted(headingWeights);
  add('learned-closing', closing ? `适用时使用结尾“${closing}”。` : '');
  add('learned-salutation', salutation ? `适用时使用称谓“${salutation}”。` : '');
  add('learned-headings', heading ? `较长材料可采用${heading}，短文无需机械分节。` : '');
  if (sources.length >= 2) add('learned-paragraphs', `常用段落长度约 ${Math.round(totalLength / sources.length)} 字，按实际内容调整。`);
  if (sources.filter(source => source.shortened).length >= 2) add('correction-length', '多次人工修改倾向缩短篇幅，优先简洁表达。', '多次修改');
  if (sources.filter(source => source.removedPhrases?.length).length >= 2) add('correction-phrases', '人工多次删减套话，减少惯用铺垫，直接说明事项。', '多次修改');
  for (const [id, value] of Object.entries(bucket.memoryOverrides)) {
    memories = memories.filter(memory => memory.id !== id);
    if (value) memories.push({ id, text: value, origin: '人工设置' });
  }
  memories.sort((a,b)=>({'人工设置':0,'明确要求':1,'多次修改':2,'定稿习惯':3}[a.origin]??4)-({'人工设置':0,'明确要求':1,'多次修改':2,'定稿习惯':3}[b.origin]??4));
  const allSources = (database.documentDrafts || []).filter(document => document.ownerUserId === root.userId && kindOf(document.documentKind) === kind && document.status === 'final')
    .map(document => ({ documentId: document.id, title: document.title, excluded: bucket.excludedDocumentIds.includes(document.id) || document.styleLearningAllowed === false || document.isTest === true,
      optedOut:document.styleLearningAllowed===false||document.isTest===true, learned: Boolean(bucket.contributions[document.id]), finalizedAt: document.finalizedAt }));
  return { userId: root.userId, documentKind: kind, finalizedCount: sources.length, sourceDocumentIds: sources.map(source => source.documentId),
    sourceFinalizationKeys: sources.map(source => `${source.documentId}:${source.versionId}`), preferredClosing: closing, preferredSalutation: salutation,
    preferredTone: bucket.preferredTone || '正式务实', commonPhrases: Object.keys(phraseWeights), preferredSectionHeadings: [],
    averageParagraphLength: sources.length ? Math.round(totalLength / sources.length) : 0, memories, sources: allSources,
    learnFromFinals: bucket.learnFromFinals, autoReference: bucket.autoReference, suppressedStyleSignals:Object.keys(bucket.memoryOverrides), manualEditCount: sources.filter(source => source.weight === 3).length,
    updatedAt: bucket.updatedAt || sources.at(-1)?.finalizedAt || null, version: root.version };
}

function getWritingMemory(database, userId, documentKind = 'report') {
  const root = rootProfile(database, userId, true);
  return profileView(database, root, kindOf(documentKind));
}

function updateProfileFromFinal(database, input) {
  const { userId, documentId, versionId = 'initial', contentText, finalizedAt, documentKind = 'report' } = input;
  if (!userId || !documentId) throw new Error('画像更新缺少管理员或公文编号');
  const root = rootProfile(database, userId, true), kind = kindOf(documentKind), bucket = bucketFor(root, kind);
  if (bucket.learnFromFinals && input.learnStyle !== false && !bucket.excludedDocumentIds.includes(documentId)) {
    bucket.contributions[documentId] = contribution({ ...input, versionId });
  } else delete bucket.contributions[documentId];
  bucket.updatedAt = finalizedAt;
  root.version = (root.version || 0) + 1;
  const view = profileView(database, root, kind);
  // Retain the old report projection for earlier readers, never mix contract data into it.
  if (kind === 'report') Object.assign(root, { finalizedCount: view.finalizedCount, sourceDocumentIds: view.sourceDocumentIds, sourceFinalizationKeys: view.sourceFinalizationKeys, preferredClosing: view.preferredClosing });
  return view;
}

async function currentAccount(getCurrentAccount) {
  const account = await getCurrentAccount();
  if (!account?.id) throw new Error('请先登录管理员账号');
  return account;
}

class WritingProfileService {
  constructor({ databaseStore, getCurrentAccount, now = () => new Date() }) { Object.assign(this, { databaseStore, getCurrentAccount, now }); }
  async get(options) {
    const account = await currentAccount(this.getCurrentAccount), database = await this.databaseStore.read();
    const root = rootProfile(database, account.id);
    if (!options && !root) return null;
    return getWritingMemory(database, account.id, options?.documentKind);
  }
  async save(changes = {}) {
    const account = await currentAccount(this.getCurrentAccount), kind = kindOf(changes.documentKind);
    const result = await this.databaseStore.update(database => {
      const root = rootProfile(database, account.id, true), bucket = bucketFor(root, kind), before = profileView(database, root, kind);
      for (const flag of ['learnFromFinals', 'autoReference']) if (typeof changes[flag] === 'boolean') bucket[flag] = changes[flag];
      if (changes.preferredTone !== undefined) bucket.preferredTone = text(changes.preferredTone, 60);
      for (const [key, label] of [['preferredSalutation', '称谓'], ['preferredClosing', '结尾']]) {
        if (changes[key] !== undefined) bucket.memoryOverrides[`manual-${key}`] = text(changes[key]) ? `适用时使用${label}“${text(changes[key])}”。` : null;
      }
      if (Array.isArray(changes.memories)) {
        if (changes.memories.length > 40) throw new Error('每类最多保存 40 条写作记忆');
        const incomingIds = new Set();
        for (const memory of changes.memories) {
          const id = text(memory.id, 100) || `manual-${crypto.randomUUID()}`, value = text(memory.text);
          if (!/^(?:manual|learned|explicit|correction|legacy)-[a-zA-Z0-9_-]+$/u.test(id)) throw new Error('写作记忆编号无效');
          incomingIds.add(id);
          if (value !== before.memories.find(item => item.id === id)?.text) bucket.memoryOverrides[id] = value || null;
        }
        for (const memory of before.memories) if (!incomingIds.has(memory.id)) bucket.memoryOverrides[memory.id] = null;
      }
      if (Array.isArray(changes.excludedDocumentIds)) {
        const owned = new Set((database.documentDrafts || []).filter(document => document.ownerUserId === account.id && kindOf(document.documentKind) === kind).map(document => document.id));
        if (changes.excludedDocumentIds.some(id => !owned.has(id))) throw new Error('无权修改其他账号或其他类型的学习来源');
        bucket.excludedDocumentIds = [...new Set(changes.excludedDocumentIds)];
      }
      bucket.updatedAt = this.now().toISOString();root.version = (root.version || 0) + 1;
      const view = profileView(database, root, kind);
      // Explicit fields remain readable by older preference panels.
      if (!changes.documentKind) for (const key of ['preferredTone', 'preferredSalutation', 'preferredClosing']) if (changes[key] !== undefined) { root[key] = changes[key]; view[key] = changes[key]; }
      return view;
    });
    return result.result;
  }
  async reset(options) {
    const account = await currentAccount(this.getCurrentAccount);
    await this.databaseStore.update(database => {
      if (!options?.documentKind) { database.writingProfiles = (database.writingProfiles || []).filter(profile => profile.userId !== account.id);return; }
      const kind = kindOf(options.documentKind), root = rootProfile(database, account.id, true);
      delete root.byKind[kind];
      const bucket = bucketFor(root, kind);
      bucket.excludedDocumentIds = (database.documentDrafts || []).filter(document => document.ownerUserId === account.id && kindOf(document.documentKind) === kind).map(document => document.id);
      bucket.updatedAt = this.now().toISOString();root.version = (root.version || 0) + 1;
    });
    return { ok: true };
  }
}

module.exports = { extractWritingSignals, explicitStyleRules, getWritingMemory, updateProfileFromFinal, WritingProfileService, safeSignals };
