'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { amountToCents } = require('../shared/contract-fee-model');

const isWorkbook = name => !/^~\$/u.test(name) && /\.(xlsx|xls|csv)$/iu.test(name);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function listWorkbooks(directory) {
  const files = [];
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    if (item.name.startsWith('.')) continue;
    const filename = path.join(directory, item.name);
    if (item.isDirectory()) files.push(...await listWorkbooks(filename));
    else if (item.isFile() && isWorkbook(item.name)) files.push(filename);
  }
  return files;
}

async function readOriginal(filename) {
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.size > 30 * 1024 * 1024) throw Error('请选择不超过 30 MB 的普通表格文件');
  return fs.readFile(filename);
}

function asCents(value) {
  const text = String(value ?? '').trim();
  if (!/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)(?:\.\d{1,2})?$/u.test(text)) return null;
  try { return amountToCents(value); } catch { return null; }
}

function classify(filename) {
  if (/杂工|误工|务工补贴|临时用工/u.test(filename)) return 'casual_labor';
  if (/承包费|承包款|土地租金|流转金|流转费/u.test(filename)) return 'contract_fee';
  if (/公共服务.*(?:报酬|工资)/u.test(filename)) return 'public_service_salary';
  return /工资|薪资/u.test(filename) ? 'salary' : '';
}

function summarize(workbook, categoryCode) {
  const sheets = workbook.sheets.map(sheet => {
    const amounts = new Map();
    let invalidAmounts = 0, totalsToReview = 0;
    for (const section of sheet.sections || []) {
      let sum = 0, sectionInvalid = false;
      for (const row of section.rows) {
        const cents = asCents(row.amount);
        if (cents === null) { invalidAmounts++; sectionInvalid = true; continue; }
        sum += cents;
        const key = JSON.stringify([String(row.name).replace(/\s/gu, ''), cents, row.bankCard, row.workItem, row.quantity]);
        amounts.set(key, (amounts.get(key) || 0) + 1);
      }
      if (String(section.controlTotal ?? '').trim() && (sectionInvalid || asCents(section.controlTotal) !== sum)) totalsToReview++;
    }
    const rowCount = sheet.rows?.length || 0;
    const missingAmountColumn = (sheet.sections || []).some(section => section.fields.amount === undefined);
    return { sheetName: sheet.sheetName, rowCount, requiresMapping: !rowCount || Boolean(sheet.requiresMapping) || missingAmountColumn, invalidAmounts, totalsToReview,
      datesToConfirm: (sheet.sections || []).filter(part => part.rows.length).length,
      duplicateWith: [], amounts, headingDates: new Set((sheet.sections || []).map(part => part.date?.slice(0, 7)).filter(Boolean)),
      annualLabel: sheet.sheetName.match(/^\s*((?:19|20)\d{2})(?=\s*(?:年|$))/u)?.[1] };
  });
  for (let i = 0; i < sheets.length; i++) for (let j = 0; j < i; j++) {
    const a = sheets[i], b = sheets[j];
    if (!a.rowCount || !b.rowCount) continue;
    // Recurring payroll can reuse identical amounts and people across different pay periods.
    if (['salary', 'public_service_salary'].includes(categoryCode) && a.headingDates.size && b.headingDates.size && ![...a.headingDates].some(date => b.headingDates.has(date))) continue;
    if (categoryCode === 'contract_fee' && a.annualLabel && b.annualLabel && a.annualLabel !== b.annualLabel) continue;
    let matched = 0;
    for (const [key, count] of a.amounts) matched += Math.min(b.amounts.get(key) || 0, count);
    const identical = matched === a.rowCount && matched === b.rowCount;
    if (identical || (matched >= 2 && matched / Math.max(a.rowCount, b.rowCount) >= 0.85)) {
      a.duplicateWith.push({ sheetName: b.sheetName, matched, identical });
      b.duplicateWith.push({ sheetName: a.sheetName, matched, identical });
    }
  }
  return { rowCount: workbook.rows.length, sheets: sheets.map(({ amounts, headingDates, annualLabel, ...sheet }) => sheet) };
}

class HistoricalDisbursementImport {
  constructor({ dialog, files }) {
    this.dialog = dialog;
    this.files = files;
    this.sessions = new Map();
  }

  async choose(mode, context) {
    if (!['files', 'folder'].includes(mode)) throw Error('请选择表格文件或文件夹');
    if (this.sessions.get(context)?.scanning) throw Error('正在预检，请稍候');
    const session = { scanning: true, entries: new Map() };
    const previous = this.sessions.get(context);
    this.sessions.set(context, session);
    try {
      const folder = mode === 'folder';
      const chosen = await this.dialog.showOpenDialog({ title: folder ? '选择历史发放文件夹' : '选择历史发放表格',
        properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
        ...(folder ? {} : { filters: [{ name: '表格', extensions: ['xlsx', 'xls', 'csv'] }] }) });
      if (chosen.canceled || !chosen.filePaths?.length) {
        if (previous) this.sessions.set(context, previous);
        return { canceled: true };
      }
      const directory = folder ? chosen.filePaths[0] : '';
      const selected = folder ? await listWorkbooks(directory) : chosen.filePaths.filter(file => isWorkbook(path.basename(file)));
      const sameFiles = new Map(), results = [];
      for (const filename of [...new Set(selected)].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))) {
        const id = randomUUID(), label = directory ? path.relative(directory, filename) : path.basename(filename);
        const fileName = path.basename(filename);
        const categoryCode = classify(fileName) || classify(directory ? path.join(path.basename(directory), label) : path.basename(path.dirname(filename)));
        const item = { id, label, fileName, categoryCode };
        results.push(item);
        try {
          const bytes = await readOriginal(filename), hash = digest(bytes);
          if (sameFiles.has(hash)) { item.duplicateFile = sameFiles.get(hash); continue; }
          const workbook = this.files.readDisbursementExcel(filename, { bytes });
          Object.assign(item, summarize(workbook, item.categoryCode));
          item.originalId = `${hash}${path.extname(filename).toLowerCase()}`;
          sameFiles.set(hash, label);
          session.entries.set(id, { filename, hash, summary: item });
        } catch (error) { item.error = error.message; }
      }
      return { files: results };
    } catch (error) {
      if (this.sessions.get(context) === session && previous) this.sessions.set(context, previous);
      throw error;
    } finally { session.scanning = false; }
  }

  async original(context, id) {
    const entry = this.sessions.get(context)?.entries.get(id);
    if (!entry) throw Error('预检已失效，请重新选择文件');
    const bytes = await readOriginal(entry.filename);
    if (digest(bytes) !== entry.hash) throw Error('原表已变化，请重新预检后确认');
    return { entry, bytes };
  }

  async review(context, id) {
    const { entry, bytes } = await this.original(context, id);
    return { ...this.files.readDisbursementExcel(entry.filename, { bytes }), preflight: entry.summary };
  }

  get archiveDirectory() { return path.join(this.files.attachmentsDirectory, 'historical-disbursements'); }

  async archive(context, id) {
    const directory = this.archiveDirectory;
    const { entry, bytes } = await this.original(context, id);
    const name = `${entry.hash}${path.extname(entry.filename).toLowerCase()}`;
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, path.join(directory, name));
    } finally { await fs.rm(temporary, { force: true }); }
    return name;
  }

  archivedPath(name) {
    if (!/^[a-f0-9]{64}\.(?:xlsx|xls|csv)$/u.test(name || '')) throw Error('该批次没有已保存的原表');
    return path.join(this.archiveDirectory, name);
  }
}

module.exports = { HistoricalDisbursementImport };
