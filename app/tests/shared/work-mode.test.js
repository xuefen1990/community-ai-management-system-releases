'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const WorkMode = require('../../src/shared/work-mode');
const certificates = require('../../src/shared/certificate-management-model');
const cases = require('../../../shared/mobile/work-mode-cases.json');

test('work-mode wording conforms to the common desktop and mobile cases', () => {
  for (const row of cases) assert.equal(WorkMode.wording(row.source, row.mode), row.expected);
  assert.equal(WorkMode.fromDatabase({ foundationSettings: { work_mode: 'village' } }), 'village');
  assert.equal(WorkMode.wording('{居民姓名}是本居居民', 'village'), '{居民姓名}是本村村民');
});

test('certificate mode changes literal wording before interpolation and leaves stored addresses untouched', () => {
  const template = { title: '居民居住情况证明', content: '{居民姓名}是本居居民，住在{常住地址}。', fields: [
    { key:'person1.name', label:'居民姓名', source:'archive', subjectKey:'person1' },
    { key:'person1.address', label:'常住地址', source:'archive', subjectKey:'person1' },
  ] };
  const draft = { subjects: { person1: { name:'李某', address:'幸福社区居民委员会旁' } } };
  const issued = certificates.createIssuedRecord(draft, template, { mode:'village' });
  assert.equal(issued.outputSnapshot.title, '村民居住情况证明');
  assert.equal(issued.outputSnapshot.content, '李某是本村村民，住在幸福社区居民委员会旁。');
  assert.equal(issued.workMode, 'village');
  assert.equal(certificates.createIssuedRecord(draft, template, { mode:'community' }).outputSnapshot.title, '居民居住情况证明');
});
