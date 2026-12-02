'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const XLSX = require('xlsx');
const { ContractFeeFileService } = require('../../src/main/contract-fee-file-service');
const { HistoricalDisbursementImport } = require('../../src/main/historical-disbursement-import');

test('checks folder originals and recurring payroll before permitting review and archival', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'historical-funds-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, '工资');
  await fs.mkdir(source);
  const filename = path.join(source, '01.xlsx');
  const workbook = XLSX.utils.book_new();
  const wages = date => [[date], ['姓名', '实发金额'], ['合成甲', '1,200.00'], ['合成乙', 80]];
  for (const [name, rows] of [
    ['一月', wages('2025年1月5日')], ['一月附件', wages('2025年1月5日')], ['二月', wages('2025年2月5日')],
    ['待核对', [['姓名', '实发金额'], ['合成甲', '1,2'], ['合计', 200]]],
    ['待对应', [['姓名', '银行卡号', '特殊列'], ['合成甲', '000123', 200]]],
  ]) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
  XLSX.writeFile(workbook, filename);
  const bytes = await fs.readFile(filename);
  await fs.copyFile(filename, path.join(source, '02.xlsx'));
  if (process.platform !== 'win32') await fs.symlink(filename, path.join(source, '快捷方式.xlsx'));
  await fs.writeFile(path.join(source, '~$暂存.xlsx'), 'ignored');
  const dialog = { showOpenDialog: async () => ({ filePaths: [directory] }) };
  const service = new HistoricalDisbursementImport({ dialog, files: new ContractFeeFileService({ userDataPath: path.join(directory, 'workspace') }) });
  const { files: [primary, copy, ...extra] } = await service.choose('folder', 'window-a');
  assert.equal(extra.length, 0);
  assert.equal(primary.categoryCode, 'salary');
  assert.equal(primary.rowCount, 8);
  assert.equal(primary.sheets[0].datesToConfirm, 1);
  assert.deepEqual(primary.sheets[0].duplicateWith, [{ sheetName: '一月附件', matched: 2, identical: true }]);
  assert.deepEqual(primary.sheets[2].duplicateWith, []);
  assert.equal(primary.sheets[3].invalidAmounts, 1);
  assert.equal(primary.sheets[3].totalsToReview, 1);
  assert.equal(primary.sheets[4].requiresMapping, true);
  assert.equal(copy.duplicateFile, primary.label);
  await assert.rejects(fs.stat(service.archiveDirectory), { code: 'ENOENT' });
  await assert.rejects(service.review('other-account', primary.id), /预检已失效/u);
  const review = await service.review('window-a', primary.id);
  assert.equal(review.sections[0].datePrecision, 'day');
  assert.equal(review.sections[0].rows.length, 2);

  dialog.showOpenDialog = async () => ({ canceled: true });
  assert.deepEqual(await service.choose('files', 'window-a'), { canceled: true });
  const id = await service.archive('window-a', primary.id);
  assert.equal(id, primary.originalId);
  assert.deepEqual(await fs.readFile(service.archivedPath(id)), bytes);
  assert.deepEqual(await fs.readFile(filename), bytes);
  assert.throws(() => service.archivedPath('../01.xlsx'), /没有已保存的原表/u);
  await fs.appendFile(filename, 'modified');
  await assert.rejects(service.review('window-a', primary.id), /原表已变化/u);
  await assert.rejects(service.archive('window-a', primary.id), /原表已变化/u);
});

test('keeps contract-fee sheets for different years distinct even when their payments are identical', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'historical-contract-years-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const filename = path.join(directory, '承包费.xlsx');
  const workbook = XLSX.utils.book_new();
  for (const year of ['2024年度', '2025年度', '2025年度汇总']) {
    const sheet = XLSX.utils.aoa_to_sheet([]);
    XLSX.utils.sheet_add_aoa(sheet, [['姓名', '实发金额'], ['合成甲', 100]], { origin: 'B3' });
    XLSX.utils.book_append_sheet(workbook, sheet, year);
  }
  XLSX.writeFile(workbook, filename);
  const service = new HistoricalDisbursementImport({
    dialog: { showOpenDialog: async () => ({ filePaths: [filename] }) },
    files: new ContractFeeFileService({ userDataPath: directory }),
  });
  const { files: [file] } = await service.choose('files', 'account');
  const [priorYear, currentYear] = file.sheets;
  assert.deepEqual(priorYear.duplicateWith, []);
  assert.deepEqual(currentYear.duplicateWith, [{ sheetName: '2025年度汇总', matched: 1, identical: true }]);
  const reviewed = await service.review('account', file.id);
  assert.deepEqual(reviewed.sheets[0].rawGrid[2], ['', '姓名', '实发金额']);
  assert.equal(reviewed.sheets[0].sections[0].rows[0].sourceRowNumber, 4);
});
