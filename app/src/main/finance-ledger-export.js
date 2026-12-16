'use strict';

const { mkdtemp, writeFile, rename, rm } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const path = require('node:path');
const XLSX = require('xlsx');
const { exportColumns } = require('../shared/finance-workspace-presentation');
const { validDate } = require('../shared/finance-default-period');
const { dateOf, typeOf, cents } = require('./finance-ledger-analysis');

const balanceLabels = {
  matched: '核对一致', mismatch: '余额不一致，待审核', 'order-review': '交易顺序待审核',
  'invalid-source': '原表余额格式异常', 'no-source': '无原表余额', unavailable: '暂无法核对',
};
const monetaryFields = new Set(['amount', 'balance', 'sourceBalance']);
const pdfWidths = { date: 10, type: 5, category: 12, summary: 29, amount: 11, balance: 11, counterparty: 14, voucher: 8 };
const pdfColumns = Object.entries(pdfWidths).map(([key, width]) => ({ ...exportColumns.find(column => column.key === key), width }));
const yuan = value => Number.isSafeInteger(value) ? value / 100 : '';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/gu, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function selectLedgerExportRows(records, options = {}) {
  const { scope, ids, startDate, endDate } = options || {};
  if (scope === undefined) {
    const selected = new Set(Array.isArray(ids) ? ids.map(String) : []);
    return Array.isArray(ids) ? records.filter(row => selected.has(String(row.id))) : records;
  }
  if (scope === 'filtered') {
    if (!Array.isArray(ids)) throw new Error('请重新选择当前筛选结果');
    const indexed = new Map(records.map(row => [String(row.id), row]));
    const requested = [...new Set(ids.map(String))];
    if (requested.some(id => !indexed.has(id))) throw new Error('台账已更新，请刷新筛选结果后重新导出');
    return requested.map(id => indexed.get(id));
  }
  if (scope === 'range') {
    if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) throw new Error('请选择有效的起止日期');
    records = records.filter(row => {
      const date = dateOf(row);
      return validDate(date) && date >= startDate && date <= endDate;
    });
  } else if (scope !== 'all') throw new Error('导出范围无效');
  return [...records].sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || (b.dayPosition || 0) - (a.dayPosition || 0));
}

function exportValues(row) {
  const type = typeOf(row);
  return {
    date: dateOf(row), type: ({ income: '收入', expense: '支出' })[type] || type || '',
    category: row.category, summary: row.summary, amount: yuan(cents(row)), balance: yuan(row.calculatedBalanceCents),
    sourceBalance: yuan(row.sourceBalanceCents), balanceStatus: balanceLabels[row.balanceStatus] || '', handler: row.handler,
    counterparty: row.counterparty, account: String(row.counterpartyAccount ?? ''), time: row.transactionTime,
    info: row.transactionInfo, serial: String(row.bankTransactionNo ?? ''), voucher: String(row.voucherNo || row.voucherNumber || ''),
    remarks: row.remarks, attachment: row.attachmentNote, source: row.importBatchId || row.source === 'excel' ? 'Excel 导入' : '手工或历史登记',
    sourceFile: row.sourceFileName, sourceSheet: row.sourceSheetName, sourceRow: row.sourceRowNumber,
  };
}

function excelColumns(fields) {
  if (fields === undefined) return exportColumns;
  if (!Array.isArray(fields) || !fields.length) throw new Error('请至少选择一个 Excel 字段');
  const selected = new Set(fields);
  const columns = exportColumns.filter(column => selected.has(column.key));
  if (selected.size !== columns.length) throw new Error('Excel 字段已变化，请重新选择');
  return columns;
}

function excelBytes(records, columns) {
  const book = XLSX.utils.book_new();
  const maxRecords = 1_048_575;
  for (let offset = 0; offset < Math.max(1, records.length); offset += maxRecords) {
    const rows = records.slice(offset, offset + maxRecords).map(exportValues);
    const sheet = XLSX.utils.aoa_to_sheet([columns.map(col => col.label), ...rows.map(row => columns.map(col => row[col.key] ?? ''))]);
    sheet['!cols'] = columns.map(col => ({ wch: col.width }));
    sheet['!autofilter'] = { ref: sheet['!ref'] };
    columns.forEach(({ key }, column) => {
      if (!monetaryFields.has(key)) return;
      for (let row = 1; row <= rows.length; row++) {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
        if (cell?.t === 'n') cell.z = '0.00';
      }
    });
    XLSX.utils.book_append_sheet(book, sheet, offset ? `财务收支 ${offset / maxRecords + 1}` : '财务收支');
  }
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

function pdfHtml(records, options) {
  const period = options.scope === 'range' ? `${options.startDate} 至 ${options.endDate}` : options.scope === 'filtered' ? '当前筛选结果' : '全部收支';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>财务收支台账</title><style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #171717; font: 10pt/1.35 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif; }
    h1 { font-size: 17pt; margin: 0 0 2mm; text-align: center; }
    p { margin: 0 0 4mm; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th, td { border: .25mm solid #787878; padding: 1.5mm; vertical-align: top; overflow-wrap: anywhere; white-space: pre-wrap; }
    th { background: #eee; text-align: center; }
    td.money { text-align: right; font-variant-numeric: tabular-nums; }
  </style></head><body><h1>财务收支台账</h1><p>${escapeHtml(period)} · 共 ${records.length} 笔 · 金额单位：元</p>
    <table><colgroup>${pdfColumns.map(col => `<col style="width:${col.width}%">`).join('')}</colgroup>
    <thead><tr>${pdfColumns.map(col => `<th scope="col">${col.label}</th>`).join('')}</tr></thead><tbody>
    ${records.map(row => {
      const values = exportValues(row);
      return `<tr>${pdfColumns.map(({ key }) => monetaryFields.has(key)
        ? `<td class="money">${typeof values[key] === 'number' ? values[key].toFixed(2) : ''}</td>`
        : `<td>${escapeHtml(values[key])}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></body></html>`;
}

async function withLedgerPrintWindow(BrowserWindow, html, useWindow) {
  if (!BrowserWindow) throw new Error('当前环境无法生成或打印 PDF');
  const directory = await mkdtemp(path.join(tmpdir(), 'community-finance-export-'));
  let window;
  try {
    const file = path.join(directory, 'ledger.html');
    await writeFile(file, html, { mode: 0o600 });
    window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
    await window.loadFile(file);
    await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    return await useWindow(window.webContents);
  } finally {
    if (window && !window.isDestroyed()) window.destroy();
    await rm(directory, { recursive: true, force: true });
  }
}

async function exportFinanceLedger({ dialog, BrowserWindow }, records, options = {}, authorize = async () => {}) {
  options ||= {};
  const { format = 'xlsx', print = false } = options;
  if (!['xlsx', 'pdf'].includes(format) || (print && format !== 'pdf')) throw new Error('请选择有效的导出格式');
  if (!records.length && options.scope) throw new Error('所选范围内没有可导出的收支记录');
  const columns = format === 'xlsx' ? excelColumns(options.fields) : null;
  if (print) return withLedgerPrintWindow(BrowserWindow, pdfHtml(records, options), async contents => {
    await authorize();
    // The native dialog measures custom margins in CSS pixels. 38 px is 10 mm.
    const margin = 38;
    const margins = { marginType: 'custom', top: margin, right: margin, bottom: margin, left: margin };
    return new Promise((resolve, reject) => {
      contents.print({ silent: false, pageSize: 'A4', landscape: true, printBackground: true, margins }, (success, reason) => {
        if (success) resolve({ canceled: false, printed: true });
        else if (/cancel/iu.test(reason || '')) resolve({ canceled: true });
        else reject(new Error(`打印未完成${reason ? `：${reason}` : ''}`));
      });
    });
  });
  const choice = await dialog.showSaveDialog({ title: '导出财务收支', defaultPath: `财务收支.${format}`,
    filters: [{ name: format === 'pdf' ? 'PDF 文档' : 'Excel 表格', extensions: [format] }] });
  if (choice.canceled || !choice.filePath) return { canceled: true };
  await authorize();
  const bytes = format === 'pdf' ? await withLedgerPrintWindow(BrowserWindow, pdfHtml(records, options), contents =>
    contents.printToPDF({ pageSize: 'A4', landscape: true, preferCSSPageSize: true, printBackground: true })) : excelBytes(records, columns);
  const temporary = path.join(path.dirname(choice.filePath), `.finance-export-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
    await authorize();
    await rename(temporary, choice.filePath);
  } finally {
    await rm(temporary, { force: true });
  }
  return { canceled: false, filePath: choice.filePath };
}

module.exports = { exportFinanceLedger, selectLedgerExportRows };
