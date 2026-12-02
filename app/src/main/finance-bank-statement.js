'use strict';
// Explicit bank-export framing only. Unknown rows remain in the review queue.
const normalized = value => String(value ?? '').normalize('NFKC').replace(/\s/gu, '');
function bankHeader(headers) {
  const names = headers.map(normalized);
  return ['交易日期','收入','支出','余额','对方账号','对方户名'].every(name => names.includes(name));
}
function bankMetadataReason(cells, headers, beforeHeader = false) {
  if (!bankHeader(headers)) return '';
  const values = cells.map(normalized).filter(Boolean);
  if (!values.length) return '';
  if (values.length === 1 && /^(?:活期|定期)?账户明细查询$/u.test(values[0])) return '银行报表标题';
  if (beforeHeader && values.length === 1 && /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/u.test(values[0])) return '银行报表打印日期';
  const labels = /^(开始日期|结束日期|户名|账号|币种|总笔数|总金额|借方总金额|借方总笔数|贷方总金额|贷方总笔数)[:：]$/u;
  // Pairs must start with explicit labels. A dated transaction, even with a
  // summary containing “合计” or an account-looking value, cannot match.
  if (values.length < 2 || values.length % 2 || !values.every((v,i) => i % 2 ? !labels.test(v) : labels.test(v))) return '';
  return values.some(v => /^(总|借方总|贷方总)/u.test(v)) ? '银行报表汇总信息' : '银行报表账户与查询条件';
}
module.exports = { bankHeader, bankMetadataReason };
