'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { parseFarmlandSubsidyWorkbook } = require('../../src/shared/farmland-subsidy-excel-parser');

test('uses the payment list as the master data and tags village cadres from attachment 1-4', () => {
  const result = parseFarmlandSubsidyWorkbook({
    '附件1-4': [['村干部清册'], ['序号', '户主姓名', '补贴金额（元）'], [1, '李四', 120]],
    '地力补贴兑付清册': [['2026年兑付清册'], ['序号', '户主姓名', '身份证号', '开户行', '一卡通号', '村', '村民组', '应享受补贴面积（亩）', '补贴标准（元/亩）', '补贴金额（元）', '备注'], [1, '张三', '320000199001010011', '农商行', '62220001', '陆庄', '东一组', 2, 120, 240, ''], [2, '李四', '320000199001010022', '农商行', '62220002', '陆庄', '东一组', 1, 120, 120, '']],
  });
  assert.equal(result.records.length, 2);
  assert.equal(result.records[0].category, 'household');
  assert.equal(result.records[1].category, 'village_cadre');
});

test('recognizes phone aliases and enriches the payment list from a uniquely matched attachment', () => {
  const result = parseFarmlandSubsidyWorkbook({
    '附件1-1': [['分户清册'], ['序号', '户主姓名', '村民组', '联系电话\n手机号', '补贴金额（元）'], [1, '张三', '东一组', '138 0000 0000', 240]],
    '地力补贴兑付清册': [['兑付清册'], ['序号', '户主姓名', '身份证号', '开户行', '一卡通号', '村', '村民组', '应享受补贴面积（亩）', '补贴标准（元/亩）', '补贴金额（元）'], [1, '张三', '320000199001010011', '农商行', '62220001', '陆庄', '东一组', 2, 120, 240]],
  });
  assert.equal(result.records[0].phone, '13800000000');
  assert.deepEqual(result.warnings, []);
});

test('carries section group headings and skips repeated headers when completing attachment contacts', () => {
  const main = ['序号', '户主姓名', '身份证号', '村民组', '补贴金额（元）'];
  const header = ['序号', '户主姓名', '联系电话', '补贴金额（元）'];
  const result = parseFarmlandSubsidyWorkbook({
    '地力补贴兑付清册': [main, [1, '合成同名', 'id-a', '东一组', 120], [2, '合成同名', 'id-b', '东二组', 240]],
    '附件1-1': [['合成社区 东一 组（盖章）'], header, [1, '合成同名', '13800000001', 120], header, ['合计', '', '', 120], ['合成社区东二组（盖章）'], header, [1, '合成同名', '13800000002', 240]],
  });
  assert.deepEqual(result.records.map(record => [record.groupName, record.phone]), [['东一组', '13800000001'], ['东二组', '13800000002']]);
  assert.deepEqual(result.warnings, []);
});

test('an attachment with an explicit different ID cannot fall back to same name and group', () => {
  const result = parseFarmlandSubsidyWorkbook({
    '地力补贴兑付清册': [['户主姓名', '身份证号', '村民组', '补贴金额'], ['合成甲', 'id-master', '一组', 120]],
    '附件1-1': [['户主姓名', '身份证号', '村民组', '联系电话'], ['合成甲', 'different-id', '一组', '13800000001']],
  });
  assert.equal(result.records[0].phone, ''); assert.equal(result.warnings.length, 1);
});

test('explicit location columns stay independent and a phone placeholder can be completed from an attachment', () => {
  const result = parseFarmlandSubsidyWorkbook({
    '地力补贴兑付清册': [['姓名', '身份证号', '户籍所属组', '居住小区', '本次业务归属', '联系电话', '补贴金额'], ['合成甲', 'id-master', '东一组', '运河雅居', '东一组', '无', 120]],
    '附件1-1': [['姓名', '身份证号', '联系电话'], ['合成甲', 'id-master', '138 0000-0000']],
  });
  assert.equal(result.groupMappingRequired, false);
  assert.deepEqual([result.records[0].registeredGroup, result.records[0].residentialCommunity, result.records[0].businessGroupName], ['东一组', '运河雅居', '东一组']);
  assert.equal(result.records[0].phone, '13800000000');
  assert.deepEqual(result.warnings, []);
});
