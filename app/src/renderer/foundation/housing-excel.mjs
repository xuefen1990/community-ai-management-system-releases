export const housingColumns = {
  site: ['小区', '小区名称', '项目名称'],
  building: ['楼栋', '楼栋名称', '楼号', '栋号', '幢号', '楼栋号', '栋'],
  unit: ['单元', '单元号', '单元名称'],
  roomNo: ['房号', '房屋号', '门牌号', '房间号', '室号', '房屋编号'],
  address: ['地址', '房屋地址', '坐落', '房屋坐落', '综合地址', '完整地址'],
  area: ['建筑面积（㎡）', '建筑面积', '建筑面积㎡', '建面', '房屋建筑面积'],
  ownerName: ['户主姓名', '业主姓名', '业主', '产权人', '户主', '房主', '产权人姓名', '客户名称', '业主名称', '房主姓名'],
  ownerPhone: ['手机号', '手机号码', '联系电话', '业主电话', '联系电话手机', '手机'],
  remarks: ['备注', '说明'],
};

export const feeColumns = {
  year: ['账单年度', '年度', '年份', '收费年度', '账单年份'],
  due: ['应缴金额', '应收物业费', '应缴', '应交金额', '应收金额'],
  paid: ['实缴金额', '实收物业费', '缴费金额', '实缴', '已缴金额', '实收金额'],
  owed: ['欠缴金额', '欠费', '欠缴', '欠费金额', '未缴金额'],
  date: ['缴费日期', '收款日期', '交费日期', '缴费时间'],
  receipt: ['收据编号', '凭证号', '流水号', '票据号', '收据号'],
  status: ['缴费状态', '是否缴纳', '状态', '是否已缴'],
};

const tidy = value => String(value ?? '').trim();
const label = value => tidy(value).normalize('NFKC').replace(/[\s()]/gu, '').toLowerCase();

export function isRegistryNumber(title) {
  return /^(?:户籍|居民|村民)?户(?:籍)?(?:号|编号|编码)/u.test(label(title));
}

export function canMapColumn(title, field) {
  const key = label(title);
  if (/^(?:序号|行号|流水序号|身份证(?:号|号码)?|证件号码|公民身份号码)$/u.test(key)) return false;
  return !['roomNo','address','unit','building'].includes(field) || !isRegistryNumber(key);
}

export function columnsFor(history) {
  return history ? {
    ...Object.fromEntries(Object.entries(housingColumns).filter(([key]) => !['area', 'ownerName', 'ownerPhone'].includes(key))),
    ...feeColumns,
  } : housingColumns;
}

export function inferMapping(headers, history) {
  const normalized = headers.map(label);
  return Object.fromEntries(Object.entries(columnsFor(history)).flatMap(([key, names]) => {
    const aliases = names.map(label);
    const matches = normalized.flatMap((value, index) => value && aliases.includes(value) ? [index] : []);
    return matches.length === 1 ? [[key, matches[0]]] : [];
  }));
}

export function guessHeader(grid, history) {
  let index = 0, score = 0;
  grid.slice(0, 30).forEach((row, i) => {
    const count = Object.keys(inferMapping(row, history)).length;
    if (count > score) { score = count; index = i; }
  });
  return index;
}

export function splitAddress(value) {
  const source = tidy(value).normalize('NFKC').replace(/\s+/gu, '');
  const parts = /([A-Z0-9一二三四五六七八九十]+)(号楼|栋|幢|楼)(?:([A-Z0-9一二三四五六七八九十]+)单元)?[-－]?([A-Z]?\d+[A-Z]?)室?$/iu.exec(source);
  if (parts && !(source.slice(0, parts.index).endsWith('第') && parts[2] === '楼')) {
    return { building: parts[1] + parts[2], unit: parts[3] ? parts[3] + '单元' : '', roomNo: parts[4] };
  }
  return {};
}

function prefixedRoom(value) {
  return /^(\d{1,4})[-－–—](\d{2,6}[A-Z]?)$/iu.exec(label(value));
}

export function suggestHousingLocation(grid, headerIndex, mapping, currentBuilding) {
  if (currentBuilding || mapping.building != null || mapping.roomNo == null) return false;
  const rooms = grid.slice(headerIndex + 1).map(row => tidy(row[mapping.roomNo])).filter(Boolean);
  const matching = rooms.filter(prefixedRoom);
  return matching.length >= 2 && matching.length / rooms.length >= 0.8;
}

export function mappedRows(grid, headerIndex, mapping, { splitBuildingPrefix = false, unspecifiedUnit = false } = {}) {
  return grid.slice(headerIndex + 1).flatMap((cells, index) => {
    const fromColumns = Object.fromEntries(Object.entries(mapping)
      .filter(([field, column]) => canMapColumn(grid[headerIndex]?.[column], field))
      .map(([field, column]) => [field, tidy(cells[column])]));
    if (!Object.values(fromColumns).some(Boolean) && !cells.some(value => tidy(value))) return [];
    const fromAddress = splitAddress(fromColumns.address);
    let locationConflict = '';
    for (const [field, value] of Object.entries(fromAddress)) {
      if (!fromColumns[field]) fromColumns[field] = value;
      else if (value) {
        const key = input => label(input).replace(/(?:号楼|栋|幢|楼|单元|室)$/u, '');
        if (key(value) !== key(fromColumns[field])) locationConflict = '独立字段与综合地址不一致，请核对原表或取消综合地址对应';
      }
    }
    if (splitBuildingPrefix && !fromColumns.building) {
      const parts = prefixedRoom(fromColumns.roomNo);
      if (parts) {
        fromColumns.address ||= fromColumns.roomNo;
        fromColumns.building = parts[1] + '栋';
        fromColumns.roomNo = parts[2];
      }
    }
    if (unspecifiedUnit && !fromColumns.unit) fromColumns.unit = '未标注单元';
    return [{ ...fromColumns, locationConflict, row: headerIndex + index + 2 }];
  });
}

export function housingTemplate(XLSX, singleBuilding) {
  const fields = singleBuilding ? ['unit', 'roomNo', 'area', 'ownerName', 'ownerPhone', 'remarks']
    : ['building', 'unit', 'roomNo', 'area', 'ownerName', 'ownerPhone', 'remarks'];
  const headers = fields.map(field => housingColumns[field][0]);
  const example = { building: '3栋', unit: '2单元', roomNo: '0502', area: 100, ownerName: '示例业主', ownerPhone: '13800000000', remarks: '' };
  const sheet = XLSX.utils.aoa_to_sheet([headers]);
  sheet['!cols'] = fields.map(field => ({ wch: ['area', 'ownerPhone'].includes(field) ? 22 : 18 }));
  for (const field of ['roomNo', 'ownerPhone']) {
    const column = XLSX.utils.encode_col(fields.indexOf(field));
    sheet['!cols'][fields.indexOf(field)].numFmt = '@';
    for (let row = 2; row <= 501; row++) sheet[column + row] = { t: 's', v: '', z: '@' };
  }
  sheet['!ref'] = 'A1:' + XLSX.utils.encode_col(fields.length - 1) + '501';
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '房屋数据');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['填写说明'], ['每行填写一套房屋，导入时选择小区' + (singleBuilding ? '及楼栋。' : '。')],
    ['房号和手机号按文本填写，保留前导零。户籍户号保留在居民档案里。'],
    ['无单元时可填“无单元”，或在导入时统一指定。建筑面积单位为平方米。'],
    [], headers, fields.map(field => example[field]),
  ]), '填写说明');
  return book;
}

export function readHousingWorkbook(XLSX, bytes, name) {
  const options = { cellDates: true, dateNF: 'yyyy-mm-dd' };
  if (!/\.csv$/iu.test(name)) return XLSX.read(bytes, { ...options, type: 'array' });
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { text = new TextDecoder('gb18030').decode(bytes); }
  return XLSX.read(text, { ...options, type: 'string', raw: true });
}

export function maskedAiColumns(headers, grid, headerIndex) {
  return headers.flatMap((title, index) => !canMapColumn(title, 'roomNo') ? [] : [{
    column: index,
    header: tidy(title).replace(/[0-9０-９]/gu, '■').replace(/[^\p{L}\p{N}■\s㎡（）()_-]/gu, '').slice(0, 24),
    patterns: [...new Set(grid.slice(headerIndex + 1, headerIndex + 4).map(row => {
      const value = tidy(row[index]);
      if (!value) return '空白';
      if (Object.keys(splitAddress(value)).length) return '楼栋单元房号组合';
      if (/^\d+(?:\.\d+)?$/u.test(value)) return value.length === 11 ? '11位数字' : '数字';
      return '文本';
    }))],
  }]);
}
