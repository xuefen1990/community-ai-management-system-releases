'use strict';

(function exposeDisbursementExcelParser(root) {
  const text = (value) => String(value ?? '').trim();
  const normalizeHeader = (value) => text(value).replace(/[\s_（）()\-:：]/gu, '').toLowerCase();
  const FIELDS = [
    ['name', '姓名', ['姓名', '户主姓名', '人员姓名', '收款人']], ['idCard', '身份证号', ['身份证号', '身份证', '证件号码']],
    ['groupName', '组别', ['组别', '居民组', '村民组', '村组', '小组']], ['bankCard', '银行卡号', ['银行卡号', '银行账号', '一卡通号', '卡号', '账号']],
    ['amount', '金额', ['金额', '实发金额', '发放金额', '应发金额']], ['unitPrice', '单价', ['单价', '月标准', '元月', '元/月', '月/元', '标准']],
    ['quantity', '数量', ['数量', '工日', '人口', '人数', '人口数', '人口数量', '补贴人口', '面积', '亩数', '面积亩', '承包面积亩', '补贴面积亩', '面积/人口', '人口/面积', '亩数/人口', '人口/亩数', '面积人口', '人口亩数']], ['months', '月份', ['月份', '合计月份', '月数']],
    ['role', '职务', ['职务', '岗位']], ['workDate', '用工日期', ['用工日期', '日期']], ['workItem', '用工事项', ['用工事项', '事项', '工作内容']],
    ['responsibilityArea', '负责区域', ['负责区域', '责任区域']], ['phone', '手机号', ['手机号', '电话', '联系电话']], ['remark', '备注', ['备注', '说明']],
  ].map(([key, label, aliases]) => ({ key, label, aliases }));
  const fieldFor = (header) => FIELDS.find((field) => field.aliases.some((alias) => normalizeHeader(alias) === normalizeHeader(header)))?.key || '';
  const compactLabel = value => text(value).replace(/\s/gu, '').replace(/（/gu, '(').replace(/）/gu, ')');
  // Keep labels anchored so names such as 审明 or 审批华 remain payable rows.
  const totalLabel = /^(?:(?:本页|本表|本次|本期|本组|应发|实发)?(?:合计|总计|小计|汇总)(?:金额)?|(?:应发|实发)?总(?:额|金额)|金额合计|(?:人民币|人民币金额|金额)\((?:大写|小写)\)|(?:人民币)?(?:大写金额|小写金额|金额大写|金额小写))(?:[：:].*)?$/u;
  const footerLabel = /^(?:(?:群众代表(?:签字|签名)?|制(?:表|单)人?|审批人?|审核人?|经办人?|复核人?|负责人|签字|签名|备注|说明)(?:[：:].*)?|(?:人民币|大写|小写)[：:].*)$/u;
  const headingLabel = /^(?:村\(居\)|编制单位|填报单位|制表单位|发放单位|制表日期|填表日期|制单日期|统计期间|日期|时间|单位)(?:[：:].*)?$/u;
  const tableTitle = /(?:发放(?:明细)?表|结算单|工资表|补贴表)(?:\([^)]*\))?$/u;
  const numericText = (value) => /^[-+]?\d{1,3}(?:[,，]\d{3})+(?:\.\d+)?$/u.test(value) ? value.replace(/[,，]/gu, '') : value;
  function detectedHeader(source = []) {
    const mapped = {};
    source.forEach((cell, column) => {
      const field = fieldFor(cell);
      if (!field) return;
      // “实发金额 / 月份 / 金额”同时出现时，末列金额才是本期合计。
      if (mapped[field] === undefined || (field === 'amount' && normalizeHeader(cell) === '金额')) mapped[field] = column;
    });
    return mapped.name !== undefined && Object.keys(mapped).length >= 2 ? mapped : null;
  }
  function sectionHeading(grid, headerIndex, previousHeaderIndex) {
    const start = Math.max(previousHeaderIndex + 1, headerIndex - 8);
    const lines = grid.slice(start, headerIndex).map((row) => (row || []).map(text).filter(Boolean).join(' '));
    const title = [...lines].reverse().find((line) => /(?:发放表|结算单|工资表|补贴表)/u.test(line) && !/^(?:合计|总计)/u.test(line)) || '';
    const dateText = [...lines].reverse().find((line) => /20\d{2}\s*[年/-]\s*\d{1,2}/u.test(line)) || '';
    const match = dateText.match(/(20\d{2})\s*[年/-]\s*(\d{1,2})(?:\s*[月/-]\s*(\d{1,2}))?/u);
    const date = match ? `${match[1]}-${match[2].padStart(2, '0')}-${(match[3] || '01').padStart(2, '0')}` : '';
    return { title, date, datePrecision: match?.[3] ? 'day' : match ? 'month' : '' };
  }
  function exclusionReason(source, fields) {
    const first = source.findIndex((cell) => text(cell));
    if (first < 0) return '空白行';
    const labels = [source[first], source[fields.name]].map(compactLabel);
    if (labels.some(label => /^金额[:：]/u.test(label) || totalLabel.test(label) || footerLabel.test(label))) return '合计、签字或说明行';
    if (labels.some(label => headingLabel.test(label) || tableTitle.test(label))) return '表格标题或表头说明';
    if (fieldFor(source[fields.name]) === 'name' && (!text(source[fields.amount]) || fieldFor(source[fields.amount]) === 'amount')) return '表头行';
    if (!text(source[fields.name])) return '缺少姓名，待核对';
    return '';
  }
  function parseDisbursementExcelGrid(grid, mapping) {
    if (!Array.isArray(grid) || !grid.length) throw new Error('表格内容为空');
    const headers = [];
    for (let index = 0; index < grid.length; index += 1) {
      const fields = detectedHeader(grid[index]);
      if (fields) headers.push({ index, fields });
    }
    if (mapping) {
      const index = Math.max(-1, Number(mapping.headerRowNumber || 0) - 1);
      if (mapping.fields?.name === undefined) throw new Error('请对应姓名列');
      const first = headers.findIndex((header) => header.index >= index);
      headers.splice(0, first < 0 ? headers.length : first);
      if (headers[0]?.index === index) headers[0] = { index, fields: mapping.fields };
      else headers.unshift({ index, fields: mapping.fields });
    }
    if (!headers.length) return { requiresMapping: true, columns: (grid.find((row) => row?.some((cell) => text(cell))) || []).map(text), sampleRows: grid.slice(0, 8), rawGrid: grid, rows: [], sections: [], excludedRows: [] };
    const rows = []; const excludedRows = []; const sections = [];
    headers.forEach(({ index: headerIndex, fields }, sectionIndex) => {
      const columns = (grid[headerIndex] || []).map(text);
      const heading = sectionHeading(grid, headerIndex, headers[sectionIndex - 1]?.index ?? -1);
      const section = { sectionIndex, headerRowNumber: headerIndex + 1, fields, columns, ...heading, rows: [], excludedRows: [], controlTotal: '' };
      const end = headers[sectionIndex + 1]?.index ?? grid.length;
      for (let index = headerIndex + 1; index < end; index += 1) {
        const source = grid[index] || [];
        const first = source.findIndex((cell) => text(cell));
        if (first >= 0 && /^(?:合计|总计)\s*$/u.test(text(source[first]))) section.controlTotal = numericText(text(source[fields.amount]));
        const reason = exclusionReason(source, fields);
        if (reason) { const excluded = { sourceRowNumber: index + 1, reason, values: source.slice() }; excludedRows.push(excluded); section.excludedRows.push(excluded); continue; }
        const row = { id: `disbursement-import-${sectionIndex + 1}-${index + 1}`, sectionIndex, sourceRowNumber: index + 1, rawData: {} };
        source.forEach((value, column) => {
          const label = columns[column] || `未命名列${column + 1}`;
          let key = label; let suffix = 2;
          while (Object.prototype.hasOwnProperty.call(row.rawData, key)) key = `${label}（${suffix++}）`;
          row.rawData[key] = text(value);
        });
        FIELDS.forEach((field) => {
          const value = fields[field.key] === undefined ? '' : text(source[fields[field.key]]);
          row[field.key] = ['amount', 'unitPrice', 'quantity', 'months'].includes(field.key) ? numericText(value) : value;
          if (!Object.prototype.hasOwnProperty.call(row.rawData, field.label)) row.rawData[field.label] = value;
        });
        row.bankCard = row.bankCard.replace(/[\s-]/gu, '');
        if (row.name) { section.rows.push(row); rows.push(row); }
      }
      sections.push(section);
    });
    if (!rows.length) throw new Error('表格中没有可导入的发放人员');
    const first = sections[0];
    return { requiresMapping: false, headerRowNumber: first.headerRowNumber, fields: first.fields, columns: first.columns, rows, sections, total: rows.length, rawGrid: grid, excludedRows };
  }
  const api = { FIELDS, normalizeHeader, parseDisbursementExcelGrid };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.DisbursementExcelParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
