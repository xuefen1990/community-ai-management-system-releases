'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Zip = require('pizzip');
const M = require('../../src/shared/certificate-management-model');
const S = require('../../src/main/foundation-certificate-service');
const { renderDocxBuffer, certificateText } = require('../../src/main/certificate-document-service');
const { parseCertificateDraftResponse } = require('../../src/main/ai-assistant/helpers');
const options = { now: () => new Date('2026-11-16T08:00:00Z'), uuid: () => 'synthetic-id' };

test('community wording changes narrative terms without breaking legacy placeholders or specific village names', () => {
  assert.equal(M.communityWording('我村、本村、贵村、该村、全村、村辖区、村民委员会、村委会、村民；{村民姓名}；桥南村；村庄规划'),
    '我居、本居、贵居、该居、全居、本居辖区、居民委员会、居委会、居民；{村民姓名}；桥南村；村庄规划');
  const old = { id: 'old', title: '本村情况证明', content: '我村村民{村民姓名}，地址{常住地址}，符合村庄规划。' };
  const before = structuredClone(old), normalized = M.normalizeCertificateTemplate(old);
  const output = M.renderCertificateContent(normalized.versions[0], { subjects: { person1: { name: '合成甲', address: '桥南村村民小组一号' } } });
  assert.equal(output.title, '本居情况证明');
  assert.equal(output.content, '我居居民合成甲，地址桥南村村民小组一号，符合村庄规划。');
  assert.deepEqual(output.missingVariables, []); assert.deepEqual(old, before);
});

test('old stored templates and unfinished drafts use community wording without rewriting issued historical snapshots', () => {
  const historical = { id: 'issued', status: '有效', templateId: 'old', templateVersion: 1,
    templateSnapshot: { title: '本村证明', content: '我村村民{村民姓名}', fields: [{ label: '村民姓名', key: 'person1.name', source: 'archive' }] },
    outputOverride: { title: '本村证明', content: '我村居民合成甲' }, outputSnapshot: { title: '本村证明', content: '我村居民合成甲' }, subjectSnapshots: { person1: { name: '合成甲' } } };
  const db = { certificateTemplates: [{ id: 'old', title: '本村证明', name: '本村证明', content: '我村居民{居民姓名}' }],
    certificateRecords: [historical, { id: 'unfinished', status: 'draft', outputOverride: { title: '本村证明', content: '我村居民合成乙' } }] };
  const before = structuredClone(db);
  assert.equal(S.templateRows(db).find(t => t.id === 'old').content, '我居居民{居民姓名}');
  const records = S.recordRows(db);
  assert.equal(records.find(r => r.id === 'unfinished').outputOverride.content, '我居居民合成乙');
  assert.equal(records.find(r => r.id === 'issued').outputSnapshot.content, '我村居民合成甲');
  assert.deepEqual(db, before);
  const copy = M.copyIssuedRecordToDraft(historical);
  assert.equal(copy.outputOverride.content, '我居居民合成甲');
  assert.equal(copy.templateSnapshot.content, '我居居民{村民姓名}');
  assert.equal(certificateText(historical).contentText.startsWith('我村居民合成甲'), true);
});

test('AI old draft restores and saves community wording with raw version conflict checks intact', () => {
  const db = { certificateAiDraft: { content: '我村居民在本村居住', subjects: { person1: { name: '合成甲', address: '桥南村' } } } };
  const before = structuredClone(db), box = S.readCertificateResource(db, '/certificate-ai-drafts', new URLSearchParams());
  const restored = S.readCertificateResource(db, '/certificate-ai-drafts/' + box.items[0].draftId, new URLSearchParams()).draft;
  assert.equal(restored.content, '我居居民在本居居住'); assert.deepEqual(db, before);
  const result = S.mutateCertificateResource(db, 'PUT', '/certificate-ai-draft', { ...restored, baseVersion: restored.version, content: '我村村民' }, options);
  assert.equal(result.draft.content, '我居居民'); assert.equal(result.draft.subjects.person1.address, '桥南村');
  assert.throws(() => S.mutateCertificateResource(db, 'PUT', '/certificate-ai-draft', { ...restored, baseVersion: restored.version }, options), /其他操作修改/);
});

test('new issue paths normalize template and manual AI content before storing output', () => {
  const db = {}, body = { templateId: 'tpl_residency', templateVersion: 1, aiReviewed: true, issue: true, operationUuid: 'wording-issue',
    outputOverride: { title: '本村情况证明', content: '我村居民在本村居住。' }, subjects: {}, values: {}, system: {} };
  const issued = S.mutateCertificateResource(db, 'POST', '/certificate-records', body, options).record;
  assert.equal(issued.outputSnapshot.title, '本居情况证明');
  assert.equal(issued.outputSnapshot.content, '我居居民在本居居住。'); assert.equal(issued.communityWordingVersion, 1);
  assert.equal(S.mutateCertificateResource(db, 'POST', '/certificate-records', body, options).duplicate, true);
  for (const template of S.templateRows({})) assert.doesNotMatch(template.content, /我村|本村|村辖区/);
});

test('AI response terminology is normalized while original resident facts are retained', () => {
  const result = parseCertificateDraftResponse(JSON.stringify({ reply: '本村证明已起草', title: '我村情况证明', content: '我村村民{村民姓名}，现居本村。',
    residents: [{ subjectKey: 'person1', name: '合成甲', address: '桥南村' }], questions: ['本村居住多久？'] }));
  assert.equal(result.title, '我居情况证明'); assert.equal(result.content, '我居居民{村民姓名}，现居本居。');
  assert.equal(result.reply, '本居证明已起草'); assert.deepEqual(result.questions, ['本居居住多久？']); assert.equal(result.residents[0].address, '桥南村');
});

test('new Word output changes terms across styled runs and headers/footers but historical output stays original', () => {
  const zip = new Zip(); zip.file('[Content_Types].xml', '<Types/>');
  zip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>兹证明我</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>村村民{村民姓名}，住址{常住地址}</w:t></w:r></w:p></w:body></w:document>');
  zip.file('word/header1.xml', '<w:hdr><w:p><w:r><w:t>本</w:t></w:r><w:r><w:t>村情况证明</w:t></w:r></w:p></w:hdr>');
  zip.file('word/footer1.xml', '<w:ftr><w:p><w:r><w:t>村民委</w:t></w:r><w:r><w:t>员会</w:t></w:r></w:p></w:ftr>');
  const buffer = zip.generate({ type: 'nodebuffer' }), record = { communityWordingVersion: 1,
    templateSnapshot: { fields: [{ key: 'person1.name', label: '村民姓名', source: 'archive' }, { key: 'person1.address', label: '常住地址', source: 'archive' }] },
    subjectSnapshots: { person1: { name: '合成甲', address: '桥南村村民小组' } } };
  const plain = xml => [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map(m => m[1]).join('');
  const output = new Zip(renderDocxBuffer(buffer, record));
  assert.equal(plain(output.file('word/document.xml').asText()), '兹证明我居居民合成甲，住址桥南村村民小组');
  assert.match(output.file('word/document.xml').asText(), /<w:b\/>/);
  assert.equal(plain(output.file('word/header1.xml').asText()), '本居情况证明');
  assert.equal(plain(output.file('word/footer1.xml').asText()), '居民委员会');
  delete record.communityWordingVersion;
  assert.equal(plain(new Zip(renderDocxBuffer(buffer, record)).file('word/document.xml').asText()), '兹证明我村村民合成甲，住址桥南村村民小组');
});
