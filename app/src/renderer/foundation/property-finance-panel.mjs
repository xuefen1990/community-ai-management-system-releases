import { createVNode as h, onMounted, ref } from './vendor/assets/foundation-runtime.mjs';
import { requestReference } from './reference300-api.mjs';
import { button, input, label, modal, pageOf, pages, select, statusTask, table } from './housing-controls.mjs';
import { readHousingWorkbook } from './housing-excel.mjs';
import { PropertyNotices, PropertyReconciliation, PropertyBankStatements } from './property-reconciliation-panel.mjs';

const root = '/community-housing/property-finance';
const request = (path, method, body) => requestReference(root + path, { method, body });
const types = [['income', '收入'], ['expense', '支出']];
const typeName = type => types.find(([key]) => key === type)?.[1] || '—';
export const propertyMoney = cents => cents == null ? '—' : (cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const columns = ['日期', '摘要', '科目', '收入金额', '支出金额', '对方单位', '凭证号', '备注'];
const bySite = (siteId, extra) => root + '?' + new URLSearchParams({ siteId, ...extra });

export async function exportWorkbook(rows, sheet, fileName, headers = columns) {
  await window.communityLoadLedgerAssets();
  const xlsx = window.XLSX;
  const book = xlsx.utils.book_new();
  const data = xlsx.utils.aoa_to_sheet([headers, ...rows]);
  data['!cols'] = headers.map((title, index) => ({ wch: index === 1 ? 32 : Math.max(14, title.length * 2 + 4) }));
  xlsx.utils.book_append_sheet(book, data, sheet);
  xlsx.writeFile(book, fileName + '.xlsx');
}

export function propertyFinanceSummary(siteId, year) {
  return requestReference(bySite(siteId, { year, view: 'summary' }));
}

function financeTotals(summary) {
  return h('div', { class: 'property-finance-totals' }, [
    ['收入合计', summary.incomeCents], ['支出合计', summary.expenseCents], ['收支净额', summary.netCents],
  ].map(([title, amount], index) => h('div', { class: 'property-finance-total', 'data-kind': ['income', 'expense', 'net'][index] }, [
    h('span', {}, title), h('strong', {}, propertyMoney(amount)), h('small', {}, '元'),
  ])));
}

export function propertyFinanceTrend(summary) {
  const max = Math.max(1, ...summary.months.flatMap(month => [month.incomeCents, month.expenseCents]));
  return h('div', {}, [
    h('div', { class: 'property-finance-legend' }, [h('span', {}, '收入'), h('span', {}, '支出')]),
    h('div', { class: 'property-finance-trend', role: 'group', 'aria-label': '按月统计物业收支' }, summary.months.map(month => {
      const text = Number(month.month) + '月 · 收入 ' + propertyMoney(month.incomeCents) + ' 元 · 支出 ' + propertyMoney(month.expenseCents) + ' 元';
      return h('div', { class: 'property-finance-month', title: text, 'aria-label': text }, [
        h('div', { class: 'property-finance-bars', 'aria-hidden': 'true' }, [
          h('i', { style: { height: (month.incomeCents / max * 100) + '%' } }),
          h('i', { style: { height: (month.expenseCents / max * 100) + '%' } }),
        ]),
        h('small', {}, Number(month.month) + '月'),
      ]);
    })),
  ]);
}

const FinanceImport = {
  props: { siteId: String, siteName: String },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const task = statusTask(), fileName = ref(''), sheet = ref(''), sheets = ref([]), preview = ref(null), page = ref(1);
    let workbook, payload;
    async function review(name) {
      sheet.value = name; preview.value = null; page.value = 1;
      const grid = window.XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '', raw: false, blankrows: true, dateNF: 'yyyy-mm-dd' });
      payload = { siteId: props.siteId, sheetName: name, fileName: fileName.value, batchId: crypto.randomUUID(), grid };
      preview.value = await request('/import-preview', 'POST', payload);
    }
    async function choose(file) {
      if (!file) return;
      if (!/\.(xlsx|xls|csv)$/iu.test(file.name) || file.size > 10 * 1024 * 1024) throw Error('请选择不超过 10 MB 的 Excel 或 CSV 文件');
      preview.value = null; workbook = null; fileName.value = ''; sheets.value = [];
      await window.communityLoadLedgerAssets();
      workbook = readHousingWorkbook(window.XLSX, await file.arrayBuffer(), file.name);
      fileName.value = file.name; sheets.value = workbook.SheetNames;
      const name = sheets.value.find(value => !/^(说明|填写说明|示例)$/u.test(value)) || sheets.value[0];
      if (!name) throw Error('文件里没有可选工作表');
      await review(name);
    }
    async function commit() {
      const { batch } = await request('/import', 'POST', { ...payload, version: preview.value.version });
      preview.value = null;
      task.notice.value = '已导入 ' + batch.count + ' 笔物业收支，所属年度 ' + batch.years.join('、') + '。';
      emit('saved');
    }
    const titles = { ready: '可导入', review: '待核对', duplicate: '重复跳过', ignored: '跳过' };
    return modal('导入物业收支 Excel', () => { if (!task.busy.value) emit('close'); }, () => [
      h('fieldset', { disabled: task.busy.value }, [
        h('p', {}, '入账小区：' + props.siteName),
        h('p', {}, '支持收入、支出分列，或「收支类型 + 金额」。住户按房号的物业费账单请从「收费管理」导入。'),
        label('选择收支表格', h('input', { type: 'file', accept: '.xlsx,.xls,.csv', onChange: e => {
          const file = e.target.files[0]; e.target.value = ''; void task.run(() => choose(file));
        } })),
        fileName.value && h('div', { class: 'housing-form-row' }, [
          h('span', {}, fileName.value),
          label('工作表', select(sheet.value, name => task.run(() => review(name)), sheets.value.map(name => [name, name]))),
          button('重新核对', () => task.run(() => review(sheet.value))),
        ]),
        preview.value && h('section', {}, [
          h('h3', {}, '入账预览'),
          h('p', { role: 'status' }, '可写入 ' + preview.value.count + ' 笔 · 收入 ' + propertyMoney(preview.value.incomeCents) +
            ' 元 · 支出 ' + propertyMoney(preview.value.expenseCents) + ' 元 · 跳过或待核对 ' + (preview.value.items.length - preview.value.count) + ' 行'),
          table(['原表行', '日期', '摘要', '方向', '金额（元）', '处理结果'], pageOf(preview.value.items, page.value).map(item => [
            item.sourceRow, item.recordDate || '—', item.summary || '—', typeName(item.recordType), propertyMoney(item.amountCents),
            titles[item.status] + (item.message ? ' · ' + item.message : ''),
          ])), pages(preview.value.items.length, page),
          h('p', {}, '请核对日期、方向和金额。待核对的行可修正原表后再导入。'),
        ]),
      ]),
      ...task.feedback(),
    ], () => [
      button('关闭', () => emit('close'), { disabled: task.busy.value }),
      button('确认写入收支', () => task.run(commit), { primary: true, disabled: task.busy.value || !preview.value?.count }),
    ]);
  },
};

export const PropertyFinancePanel = {
  props: { siteId: String, siteName: String, year: String, initialMode: String, onHistory: Function },
  emits: ['modeChange'],
  setup(props, { emit }) {
    const task = statusTask(), data = ref(null), mode = ref(props.initialMode === 'pending' ? 'reconciliation' : props.initialMode || 'ledger'), importing = ref(false);
    const filter = ref(''), month = ref(''), keyword = ref(''), showVoided = ref(false), page = ref(1), draft = ref(null);
    async function refresh() {
      data.value = await requestReference(bySite(props.siteId, { year: props.year }));
      page.value = 1;
    }
    function visit(key) {
      if (key !== mode.value) emit('modeChange', key);
      mode.value = key;
      if (!data.value && ['ledger','trend','imports'].includes(key)) void task.run(refresh);
    }
    onMounted(() => visit(mode.value));
    function filtered() {
      const query = keyword.value.trim().toLocaleLowerCase();
      return (data.value?.items || []).filter(row => (showVoided.value ? row.voidedAt : !row.voidedAt) &&
        (!filter.value || row.recordType === filter.value) && (!month.value || row.recordDate.slice(5, 7) === month.value) &&
        (!query || [row.summary, row.category, row.counterparty, row.reference, row.remarks].join(' ').toLocaleLowerCase().includes(query)));
    }
    function begin(row, voiding = false) {
      draft.value = { ...row, voiding, reason: '', requestId: crypto.randomUUID(), amount: row ? (row.amountCents / 100).toFixed(2) : '',
        recordDate: row?.recordDate || (props.year === String(new Date().getFullYear()) ? new Date().toLocaleDateString('sv-SE') : ''),
        recordType: row?.recordType || 'income' };
      delete draft.value.amountCents;
    }
    async function save() {
      const { voiding, ...entry } = draft.value;
      await request('', entry.id ? 'PATCH' : 'POST', { ...entry, siteId: props.siteId, void: voiding });
      draft.value = null;
      await refresh();
      if (!voiding && !entry.recordDate.startsWith(props.year + '-')) {
        task.notice.value = '已保存，请切换到 ' + entry.recordDate.slice(0, 4) + ' 年查看。';
      } else task.notice.value = voiding ? '已作废，原流水仍可查询。' : '物业流水已保存。';
    }
    function financeForm(d) {
      const field = (title, key, opts) => label(title, input(d[key] ?? '', value => { d[key] = value; }, opts));
      return h('section', { class: 'property-section-card' }, [
        h('h3', {}, d.voiding ? '作废物业流水' : d.id ? '编辑物业流水' : '新增物业流水'),
        d.voiding && h('p', {}, d.recordDate + ' · ' + d.summary + ' · ' + d.amount + ' 元'),
        h('div', { class: 'housing-form-row' }, d.voiding ? [field('作废原因', 'reason')] : [
          field('交易日期', 'recordDate', { type: 'date' }), label('收支类型', select(d.recordType, value => { d.recordType = value; }, types)),
          field('金额（元）', 'amount', { inputmode: 'decimal' }), field('摘要', 'summary'), field('科目', 'category'),
          field('往来单位', 'counterparty'), field('凭证号', 'reference'), field('备注', 'remarks'),
        ]),
        button(d.voiding ? '确认作废' : '保存流水', () => task.run(save), { primary: !d.voiding, danger: d.voiding }), ' ',
        button('取消', () => { draft.value = null; }),
      ]);
    }
    function ledger() {
      const rows = filtered();
      const set = state => value => { state.value = value; page.value = 1; };
      const shown = pageOf(rows, page.value);
      return [
        h('div', { class: 'housing-form-row' }, [
          label('月份', select(month.value, set(month), [['', '全年'], ...data.value.summary.months.map(({ month }) => [month, Number(month) + '月'])])),
          label('收支类型', select(filter.value, set(filter), [['', '全部'], ...types])),
          label('搜索流水', input(keyword.value, set(keyword), { type: 'search', placeholder: '摘要、科目或凭证号' })),
          label('状态', select(showVoided.value ? 'voided' : 'active', value => set(showVoided)(value === 'voided'), [['active', '已入账'], ['voided', '已作废']])),
          button('导出当前明细', () => task.run(() => exportWorkbook(rows.map(row => [
            row.recordDate, row.summary, row.category, row.recordType === 'income' ? row.amountCents / 100 : '',
            row.recordType === 'expense' ? row.amountCents / 100 : '', row.counterparty, row.reference, row.remarks,
            row.voidedAt ? '已作废' : '已入账', row.voidReason || '',
          ]), '物业收支', '物业收支-' + props.year, [...columns, '状态', '作废原因'])), { disabled: !rows.length }),
        ]),
        table(['日期', '摘要 / 科目', '收入（元）', '支出（元）', '往来单位 / 凭证', '来源', '操作'], shown.map(row => [
          row.recordDate, [h('strong', {}, row.summary), h('div', {}, row.category), row.remarks && h('small', {}, row.remarks)],
          row.recordType === 'income' ? propertyMoney(row.amountCents) : '—', row.recordType === 'expense' ? propertyMoney(row.amountCents) : '—',
          [row.counterparty, row.reference].filter(Boolean).join(' · ') || '—',
          row.sourceFile ? h('span', { title: row.sourceFile + ' · ' + row.sourceSheet + ' · 第 ' + row.sourceRow + ' 行' }, 'Excel 导入') : '手工登记',
          row.reconciled ? '已核对 · ' + row.reference : row.voidedAt ? '已作废 · ' + row.voidReason
            : [button('编辑', () => begin(row)), ' ', button('作废', () => begin(row, true), { danger: true })],
        ])),
        !rows.length && h('p', { class: 'property-empty' }, '当前范围暂无物业收支记录。'),
        pages(rows.length, page),
      ];
    }
    return () => h('section', { class: 'property-finance-panel' }, [
        h('nav', { class: 'property-navigation', 'aria-label': '物业财务视图' },
          [['ledger', '收支明细'], ['reconciliation', '收支对账'], ['statements','账户余额核对'], ['applications', '支出申请'], ['notices', '三类公示'], ['trend', '月度统计'], ['imports', '导入记录']].map(([key, title]) =>
            h('button', { type: 'button', 'aria-pressed': mode.value === key, onClick: () => { visit(key); } }, title))),
      mode.value === 'ledger' && h('div', { class: 'property-section-bar' }, [
        h('div', {}, [h('h3', {}, '物业财务收支'), h('p', {}, '本小区独立收支台账。住户缴费流水在收费管理中核对。')]),
        h('div', { class: 'housing-workbench-tools' }, [
          button('导入住户物业费账单', props.onHistory),
          button('下载收支模板', () => task.run(() => exportWorkbook([], '物业收支', '物业收支导入模板')), { disabled: task.busy.value }),
          button('导入收支 Excel', () => { importing.value = true; }, { disabled: task.busy.value }),
          button('新增流水', () => { mode.value = 'ledger'; begin(); }, { primary: true, disabled: task.busy.value }),
        ]),
      ]),
      h('fieldset', { disabled: task.busy.value }, [
        data.value && ['ledger','trend'].includes(mode.value) && financeTotals(data.value.summary),
        mode.value === 'ledger' && draft.value && financeForm(draft.value),
        mode.value === 'reconciliation' && h(PropertyReconciliation, { initialKind:props.initialMode === 'pending' ? 'pending' : 'bank', siteId: props.siteId, siteName: props.siteName, year: props.year,
          onChanged: () => { data.value = null; } }),
        mode.value === 'statements' && h(PropertyBankStatements,{ key:props.siteId + props.year, siteId:props.siteId,year:props.year }),
        mode.value === 'applications' && h(PropertyReconciliation, { key:'applications', siteId:props.siteId,siteName:props.siteName,year:props.year,documentType:'application'}),
        mode.value === 'notices' && h(PropertyNotices, { siteId: props.siteId, year: props.year }),
        data.value && (mode.value === 'ledger' ? ledger() : mode.value === 'trend' ? propertyFinanceTrend(data.value.summary) : mode.value === 'imports' && [
          table(['文件', '工作表', '导入时间', '写入笔数', '跳过行数'], data.value.imports.map(batch => [
            batch.fileName, batch.sheetName, new Date(batch.createdAt).toLocaleString('zh-CN'), batch.count, batch.skipped,
          ])),
          !data.value.imports.length && h('p', { class: 'property-empty' }, '本小区暂无收支导入记录。'),
        ]),
        ...task.feedback(),
      ]),
      importing.value && h(FinanceImport, { siteId: props.siteId, siteName: props.siteName,
        onClose: () => { importing.value = false; }, onSaved: () => task.run(refresh) }),
    ]);
  },
};
