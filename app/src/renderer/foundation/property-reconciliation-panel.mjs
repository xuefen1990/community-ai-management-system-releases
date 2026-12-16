import { readPhoto } from './property-operations-panel.mjs';
import { printPropertyTable } from './property-print.mjs';
import { createVNode as h, onMounted, ref } from './vendor/assets/foundation-runtime.mjs';
import { requestReference } from './reference300-api.mjs';
import { button, input, label, modal, pageOf, pages, propertyPager, select, statusTask, table } from './housing-controls.mjs';
import { readHousingWorkbook } from './housing-excel.mjs';

const root = '/community-housing/property-finance/reconciliation';
const ledgers = [['service', '物业服务费'], ['public', '公共收益'], ['agency', '代收代交费']];
const sources = [['bill', '物业缴费单'], ['order', '缴费明细'], ['bank', '账户明细']];
const modes = [['pending','待对账流水'], ['bank', '账户流水'], ['bill', '应缴账单'], ['order', '缴费订单'], ['legacy', '原物业流水'], ['documents', '支出及退款凭据'], ['batches', '平台导入记录']];
const documentTypes = [['application', '支出申请'], ['refund', '退款申请'], ['revenue', '公共收益收款凭据']];
const resultTitles = { ready: '可写入', duplicate: '重复', conflict: '待核对', invalid: '资料有误' };
const moneyFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = cents => cents == null ? '—' : moneyFormat.format(cents / 100);
const amountText = cents => (cents / 100).toFixed(2);
const findLabel = (choices, value) => choices.find(([key]) => key === value)?.[1] || '—';
const direction = value => value === 'income' ? '收入' : '支出';
const call = (path, body) => requestReference(root + path, body ? { method: 'POST', body } : {});
const query = parameters => '?' + new URLSearchParams(parameters);
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const address = row => [row.building && (/楼$|栋$|幢$/u.test(row.building) ? row.building : row.building + '栋'),
  row.unit && (/单元$/u.test(row.unit) ? row.unit : row.unit + '单元'), row.roomNo].filter(Boolean).join(' / ');
const details = (title, children) => h('details', {}, [h('summary', {}, title), ...children]);

const PlatformImport = {
  props: { siteId: String, siteName: String },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const task = statusTask(), kind = ref('bill'), account = ref(''), sourceSite = ref(props.siteName);
    const sheets = ref([]), sheet = ref(''), filename = ref(''), page = ref(1), result = ref(null);
    let book, payload;
    function reset() { result.value = null; payload = null; }
    async function load(event) {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      reset(); filename.value = ''; sheet.value = ''; sheets.value = []; book = null;
      if (!/\.(xlsx|xls)$/iu.test(file.name) || file.size > 10 * 1024 * 1024) throw Error('请选择不超过 10 MB 的 Excel 文件');
      await window.communityLoadLedgerAssets();
      book = readHousingWorkbook(window.XLSX, await file.arrayBuffer(), file.name);
      sheets.value = book.SheetNames;
      sheet.value = sheets.value[0] || '';
      filename.value = file.name;
    }
    async function review() {
      reset(); page.value = 1;
      const selected = book?.Sheets[sheet.value];
      if (!selected) throw Error('请选择工作表');
      const xlsx = window.XLSX;
      const bounds = xlsx.utils.decode_range(selected['!ref'] || 'A1');
      if (bounds.e.r >= 20000 || bounds.e.c >= 128) throw Error('每份工作表最多 20000 行、128 列');
      const grid = xlsx.utils.sheet_to_json(selected, { header: 1, defval: '', raw: false, blankrows: true, dateNF: 'yyyy-mm-dd' });
      // Numeric identifier cells cannot preserve more than 15 significant digits in Excel.
      for (const key of Object.keys(selected)) {
        const cell = selected[key];
        if (cell.t !== 'n' || Math.abs(cell.v) < 1e15 || key.startsWith('!')) continue;
        const pos = xlsx.utils.decode_cell(key);
        const header = grid.slice(0, 40).map(row => row[pos.c]).find(value => /^(平台交易流水|下单编号|银行流水号)$/u.test(value));
        if (header && grid[pos.r]) grid[pos.r][pos.c] = '1e+99';
      }
      payload = { siteId: props.siteId, kind: kind.value, sheetName: sheet.value, fileName: filename.value,
        sourceSite: sourceSite.value, account: account.value, grid, requestId: crypto.randomUUID() };
      result.value = await call('/import-preview', payload);
    }
    async function commit() {
      const { batch } = await call('/import', { ...payload, version: result.value.version });
      reset();
      task.notice.value = '已保存 ' + batch.count + ' 条来源记录。';
      emit('saved', kind.value);
    }
    function field(name, target, control) {
      return label(name, control(target.value, value => { target.value = value; reset(); }));
    }
    return modal('导入智慧物业平台 Excel', () => { if (!task.busy.value) emit('close'); }, () => [
      h('fieldset', { disabled: task.busy.value }, [
        h('p', {}, '本地小区 · ' + props.siteName),
        h('div', { class: 'housing-form-row' }, [
          field('文件类型', kind, (value, change) => select(value, change, sources)),
          field('确认原表小区名称', sourceSite, input),
          kind.value === 'bank' && field('本方账户标识', account, (value, change) => input(value, change, { placeholder: '账户名称或尾号' })),
          label('选取 Excel', h('input', { type: 'file', accept: '.xls,.xlsx', onChange: event => task.run(() => load(event)) })),
          filename.value && field('工作表', sheet, (value, change) => select(value, change, sheets.value.map(name => [name, name]))),
        ]),
        filename.value && h('p', {}, filename.value),
        result.value && [
          h('p', { role: 'status' }, '可写入 ' + result.value.count + ' 条 · 原表明细 ' + result.value.items.length + ' 条'),
          table(['原表行', '房屋／流水号', '日期', '金额（元）', '核对结果'], pageOf(result.value.items, page.value).map(row => [
            row.sourceRow, row.statementNo || row.orderNo || address(row) || '—', row.recordDate || '—', money(row.amountCents ?? row.dueCents),
            resultTitles[row.status] + (row.message ? ' · ' + row.message : ''),
          ])),
          pages(result.value.items.length, page),
        ],
      ]),
      ...task.feedback(),
    ], () => [
      button('关闭', () => emit('close'), { disabled: task.busy.value }),
      button('预览核对', () => task.run(review), { disabled: task.busy.value || !filename.value }),
      button('确认导入资料', () => task.run(commit), { primary: true, disabled: task.busy.value || !result.value?.count }),
    ]);
  },
};

const Allocation = {
  props: { siteId: String, row: Object, cash: Boolean },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const task = statusTask(), row = props.row;
    const parts = ref(row.match?.parts.map(part => ({ ...part, fee: part.feeCents ? amountText(part.feeCents) : '', amount: amountText(part.amountCents) }))
      || [{ ledger: row.suggestedLedger || '', amount: amountText(row.amountCents), category: '', evidenceId: '' }]);
    const reason = ref(row.match?.reason || ''), legacyId = ref(row.match?.legacyId || '');
    const keyword = ref(''), choices = ref([]), billChoices = ref([]), legacyChoices = ref([]);
    const transfers = ref([]), transferId = ref('');
    async function search() {
      const parameters = { siteId: props.siteId, keyword: keyword.value, recordType: row.recordType };
      const [found, bills] = await Promise.all([
        call('/evidence' + query(parameters)), call('/evidence' + query({ ...parameters, kind: 'bill' })),
      ]);
      choices.value = found; billChoices.value = bills;
    }
    onMounted(() => task.run(async () => {
      if (row.match?.transferId) return;
      await search();
      if (!props.cash) {
        const params = query({ siteId: props.siteId, bankId: row.id });
        const [legacy, candidates] = await Promise.all([call('/legacy-candidates' + params), call('/transfer-candidates' + params)]);
        legacyChoices.value = legacy; transfers.value = candidates;
      }
    }));
    async function saveTransfer(undo) {
      await call('/transfer', { siteId: props.siteId, bankId: row.id, targetId: transferId.value, transferId: row.match?.transferId,
        version: row.match?.version, reason: reason.value, requestId: crypto.randomUUID(), undo });
      emit('saved');
    }
    async function save(undo) {
      await call('/allocate', {
        siteId: props.siteId, bankId: row.bankId || row.id, version: row.match?.version, parts: parts.value,
        reason: reason.value, legacyId: props.cash ? '' : legacyId.value, requestId: crypto.randomUUID(), undo,
      });
      emit('saved');
    }
    function options(list, current, prompt) {
      const output = [['', prompt], ...list.map(item => [item.id, item.title + ' · ¥' + money(item.amountCents)])];
      if (current && !output.some(([id]) => id === current)) output.push([current, '当前已关联记录']);
      return output;
    }
    return modal(props.cash ? '归类原物业流水' : '核对账户流水', () => { if (!task.busy.value) emit('close'); }, () => [
      h('fieldset', { disabled: task.busy.value }, [
        h('p', {}, [row.recordDate, direction(row.recordType), '¥' + money(row.amountCents), row.statementNo || row.reference || row.summary].filter(Boolean).join(' · ')),
        row.ledgerRule && h('p',{},'归账依据：' + row.ledgerRule.feeType + ' · ' + row.ledgerRule.start + ' 起 · ' + row.ledgerRule.reason),
        row.match?.transferId && h('p', {}, '已核对为账户内部划转，物业收支合计已抵销。'),
        !row.match && transfers.value.length > 0 && label('对应内部划转', select(transferId.value, value => { transferId.value = value; }, [
          ['', '按收支核对'], ...transfers.value.map(item => [item.id, [item.recordDate, item.account, item.statementNo].join(' · ')]),
        ])),
        !row.match?.transferId && !transferId.value && [
        !props.cash && label('对应已记物业流水', select(legacyId.value, value => { legacyId.value = value; },
          [['', '未找到或无需关联'], ...legacyChoices.value.map(item => [item.id, item.summary + ' · ' + (item.reference || '无凭证号')])])),
        h('div', { class: 'housing-form-row' }, [
          label('搜索凭据', input(keyword.value, value => { keyword.value = value; }, { placeholder: '单号、房号或摘要' })),
          button('查找', () => task.run(search)),
        ]),
        ...parts.value.map((part, position) => h('div', { class: 'housing-form-row' }, [
          label('账本', select(part.ledger, value => { part.ledger = value; }, [['', '请选择'], ...ledgers])),
          label('金额（元）', input(part.amount, value => { part.amount = value; }, { inputmode: 'decimal' })),
          !props.cash && row.recordType === 'income' && label('扣除手续费（元）', input(part.fee || '', value => { part.fee = value; }, { inputmode: 'decimal', placeholder:'0.00' })),
          label('公示分类', input(part.category, value => { part.category = value; }, { placeholder: '例如公共照明、公共广告' })),
          label('关联凭据', select(part.evidenceId, value => { part.evidenceId = value; }, options(choices.value, part.evidenceId, '选择订单或凭据'))),
          label('关联缴费单', select(part.billId || '', value => { part.billId = value; }, options(billChoices.value, part.billId, '选择房屋缴费单'))),
          parts.value.length > 1 && button('移除此项', () => parts.value.splice(position, 1)),
        ])),
        button('增加分账项', () => parts.value.push({ ledger: '', amount: '', category: '', evidenceId: '' })),
        ],
        label('核对依据或撤销说明', input(reason.value, value => { reason.value = value; }, { placeholder: '根据收据、原订单或实际付款记录填写' })),
      ]),
      ...task.feedback(),
    ], () => [
      button('关闭', () => emit('close'), { disabled: task.busy.value }),
      row.match && button('撤销对账', () => task.run(() => row.match.transferId ? saveTransfer(true) : save(true)), { disabled: task.busy.value, danger: true }),
      !row.match?.transferId && button(transferId.value ? '确认内部划转' : '确认对账',
        () => task.run(() => transferId.value ? saveTransfer(false) : save(false)), { primary: true, disabled: task.busy.value }),
    ]);
  },
};

const SourceDocument = {
  props: { siteId: String, documentType: String },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const task = statusTask();
    const values = ref({ type: props.documentType || 'application', ledger: 'service', title: '', amount: '', recordDate: today(), reference: '', note: '' });
    const orders = ref([]), orderKeyword = ref(''), requestId = crypto.randomUUID();
    const choice = (name, field, list) => label(name, select(values.value[field] || '', value => {
      values.value[field] = value;
      if (field === 'type') {
        values.value.ledger = value === 'revenue' ? 'public' : 'service';
        values.value.orderId = ''; values.value.feeType = '';
      }
    }, list));
    const field = (name, key, attrs) => label(name, input(values.value[key], value => { values.value[key] = value; }, attrs));
    async function search() {
      const records = await call('/evidence' + query({ siteId: props.siteId, recordType: 'income', keyword: orderKeyword.value }));
      orders.value = records.filter(row => row.kind === 'order').map(row => [row.id, row.title + ' · ¥' + money(row.amountCents)]);
    }
    return modal('登记物业收支凭据', () => emit('close'), () => [
      h('fieldset', { disabled: task.busy.value }, [
        h('div', { class: 'housing-form-row' }, [
          props.documentType ? h('strong', {}, findLabel(documentTypes, props.documentType)) : choice('凭据类型', 'type', documentTypes), values.value.type === 'revenue' ? h('strong', {}, '公共收益账本') : choice('所属账本', 'ledger', ledgers), field('凭据名称', 'title'),
          field('金额（元）', 'amount', { inputmode: 'decimal' }), field('申请或凭据日期', 'recordDate', { type: 'date' }),
          field('原单／凭证号', 'reference'), field('用途及备注', 'note'),
          field('物业公司', 'company'), values.value.type === 'revenue' ? choice('收益类别', 'feeType', [['','选择类别'], ...['广告','场地','公共区域停车','设施经营','临时摊位','其他'].map(c => [c,c])]) : field('费用项目', 'feeType'), values.value.type !== 'revenue' && field('申请转账日期', 'transferDate', {type:'date'}),
          label('办理凭据（最多四张）', h('input',{type:'file',accept:'image/jpeg,image/png,image/webp',multiple:true,onChange:e=>{
            const files=Array.from(e.target.files);void task.run(async()=>{
              values.value.photos=[];if(files.length>4) throw Error('每次最多四张凭据');
              values.value.photos=await Promise.all(files.map(readPhoto));
            });
          }})),
        ]),
        values.value.type === 'refund' && h('div', { class: 'housing-form-row' }, [
          label('搜索原订单', input(orderKeyword.value, value => { orderKeyword.value = value; })),
          button('查找订单', () => task.run(search)), choice('退款对应订单', 'orderId', [['', '选择原订单'], ...orders.value]),
        ]),
      ]),
      ...task.feedback(),
    ], () => [
      button('关闭', () => emit('close'), { disabled: task.busy.value }),
      button('保存凭据', () => task.run(async () => {
        await call('/documents', { ...values.value, siteId: props.siteId, requestId });
        emit('saved');
      }), { primary: true, disabled: task.busy.value }),
    ]);
  },
};

const DocumentReview = {
  props: { siteId: String, id: String }, emits: ['close','saved'],
  setup(props,{emit}) {
    const task=statusTask(), item=ref(null), note=ref('');
    onMounted(()=>task.run(async()=>{item.value=await call('/document'+query({siteId:props.siteId,id:props.id}));}));
    function decide(status){return task.run(async()=>{
      await call('/document-review',{siteId:props.siteId,id:props.id,version:item.value.version,status,note:note.value});
      emit('saved');
    });}
    return modal('物业收支凭据',()=>{if(!task.busy.value)emit('close');},()=>[
      item.value && [
        h('h3',{},item.value.title), table(['登记项目','内容'],[
          ['金额（元）',money(item.value.amountCents)],['账本',findLabel(ledgers,item.value.ledger)],
          ['状态',item.value.approval || '历史登记'],['物业公司',item.value.company],['费用项目',item.value.feeType],
          ['申请日期',item.value.recordDate],['申请转账日期',item.value.transferDate],['原凭证号',item.value.reference],['用途及备注',item.value.note],
          ...(item.value.review ? [['审核人',item.value.review.actor],['审核时间',item.value.review.at],['审核依据',item.value.review.note]] : []),
        ]), ...(item.value.photos||[]).map((src,i)=>h('img',{src,alt:'凭据 '+(i+1),style:'max-width:100%;max-height:320px'})),
        item.value.approval==='待审核' && label('审核依据',input(note.value,v=>{note.value=v;})),
      ], ...task.feedback(),
    ],()=>[button('关闭',()=>emit('close'),{disabled:task.busy.value}),item.value?.approval==='待审核'&&[
      button('驳回',()=>decide('已驳回'),{disabled:!note.value.trim()||task.busy.value,danger:true}),button('批准',()=>decide('已批准'),{disabled:!note.value.trim()||task.busy.value,primary:true})]]);
  },
};

const summaryHead = ['期初余额', '本期收入', '本期支出', '本期收支差额', '期末余额'];
const totalsOf = row => [row.openingCents, row.incomeCents, row.expenseCents, row.netCents, row.closingCents];
const noticeTitle = row => (row.start ? row.start + ' 至 ' + row.end : row.month) + ' ' + findLabel(ledgers, row.ledger) + '公示';

async function exportNotice(row,siteId) {
  await window.communityLoadLedgerAssets();
  const xlsx = window.XLSX, book = xlsx.utils.book_new();
  const yuan = value => value == null ? '' : value / 100;
  const sheet = xlsx.utils.aoa_to_sheet([
    [noticeTitle(row)], ['小区', row.siteName], ['公示版本', row.sequence], ['金额单位', '元'], [],
    summaryHead, totalsOf(row).map(yuan), [],
    ['分类', '收入', '支出'], ...row.groups.map(group => [group.category, yuan(group.incomeCents), yuan(group.expenseCents)]),
  ]);
  sheet['!cols'] = [{ wch: 33 }, ...Array.from({ length: 4 }, () => ({ wch: 19 }))];
  xlsx.utils.book_append_sheet(book, sheet, '公示');
  const fileName = noticeTitle(row) + '（本地格式）.xlsx';
  xlsx.writeFile(book,fileName);
  await call('/delivery',{siteId,noticeId:row.id,status:'已导出',reference:fileName,requestId:crypto.randomUUID()});
}

function printNotice(row) {
  printPropertyTable(noticeTitle(row), row.siteName + ' · 第 ' + row.sequence + ' 版 · 单位 元', [
    [summaryHead, totalsOf(row).map(money)], [['分类', '收入', '支出'], ...row.groups.map(group =>
      [group.category, money(group.incomeCents), money(group.expenseCents)])],
  ]);
}

export const PropertyNotices = {
  props: { siteId: String, year: String },
  setup(props) {
    const task = statusTask(), month = ref(props.year + today().slice(4, 7)), result = ref(null);
    const ledger = ref('service'), opening = ref(null), finalize = ref(null), selectedVersion = ref('');
    const customPeriod = ref(false), delivery = ref(null);
    const lookup = () => result.value?.drafts.find(item => item.ledger === ledger.value);
    async function refresh() {
      result.value = await call('/notices' + query({ siteId: props.siteId, month: month.value }));
      selectedVersion.value = '';
    }
    onMounted(() => task.run(refresh));
    async function submit(step, form) {
      const draft = lookup();
      const saved = await call(step, { ...form, siteId: props.siteId, month: draft.month, ledger: draft.ledger,
        version: draft.version, requestId: crypto.randomUUID() });
      opening.value = null; finalize.value = null;
      await refresh();
      if (step === '/finalize') selectedVersion.value = saved.id;
      task.notice.value = step === '/opening' ? '期初余额已登记。' : '公示已定稿，可导出或打印。';
    }
    function renderNotice(draft) {
      const history = result.value.notices.filter(row => row.ledger === ledger.value);
      const latest = history.at(-1);
      const stored = history.find(item => item.id === selectedVersion.value);
      const shown = stored || draft;
      return [
        h('div', { class: 'housing-form-row' }, [
          h('strong', {}, noticeTitle(shown) + ' · ' + result.value.siteName),
          label('查看版本', select(selectedVersion.value, value => { selectedVersion.value = value; opening.value = null; finalize.value = null; },
            [['', '当前草稿'], ...history.map(row => [row.id, '第 ' + row.sequence + ' 版'])])),
        ]),
        h('p', { role: 'status' }, stored ? '第 ' + stored.sequence + ' 版 · ' + stored.at.slice(0, 10)
          : (draft.openingCents == null ? '待补期初。' : '') + (draft.pendingCount ? '当月还有 ' + draft.pendingCount + ' 笔资金待核对。' : '')
          + (latest && latest.version !== draft.version ? ' 当前草稿与最近定稿有差异。' : '')),
        shown.accountsWithoutStatement > 0 && h('p',{},'本月有 ' + shown.accountsWithoutStatement + ' 个账户尚未登记银行对账单余额。'),
        !stored && draft.statements?.some(r => r.difference !== 0) && h('p', {class:'housing-error'}, '银行对账单存在差额，请在「账户余额核对」核实后定稿。'),
        table(summaryHead, [totalsOf(shown).map(money)]),
        table(['分类', '收入（元）', '支出（元）'], shown.groups.map(group => [group.category, money(group.incomeCents), money(group.expenseCents)])),
        details('追溯流水（内部核对）', [
          table(['日期', '流水／凭证号', '分类', '方向', '金额（元）', '原表行'], shown.rows.slice(0, 50).map(row => [
            row.recordDate, row.reference || '—', row.category, direction(row.recordType), money(row.amountCents), row.sourceRow || '—',
          ])),
          shown.rows.length > 50 && h('p', {}, '前 50 笔，共 ' + shown.rows.length + ' 笔。可在「收支对账」按日期或编号继续查询。'),
        ]),
        h('div', { class: 'housing-form-row' }, stored ? [
          button('下载公示 Excel', () => task.run(() => exportNotice(stored,props.siteId))),
          button('打印公示', () => task.run(() => printNotice(stored))),
          button('报送记录',()=>{delivery.value=stored.id;}),
        ] : [
          button('登记期初', () => { opening.value = { amount: draft.openingCents == null ? '' : amountText(draft.openingCents), reason: '' }; finalize.value = null; }),
          button(latest ? '复核并生成新版' : '复核并定稿', () => { finalize.value = { reason: '' }; opening.value = null; }, {
            primary: true, disabled: draft.pendingCount > 0 || draft.statements?.some(r => r.difference !== 0) || draft.openingCents === null || latest?.version === draft.version,
          }),
        ]),
        opening.value && h('div', { class: 'housing-form-row' }, [
          label('期初金额（元）', input(opening.value.amount, value => { opening.value.amount = value; }, { inputmode: 'decimal' })),
          label('期初凭据', input(opening.value.reason, value => { opening.value.reason = value; })),
          button('保存期初', () => task.run(() => submit('/opening', opening.value)), { primary: true }),
        ]),
        finalize.value && h('div', { class: 'housing-form-row' }, [
          label(latest ? '更正原因及复核说明' : '复核说明', input(finalize.value.reason, value => { finalize.value.reason = value; })),
          button('确认保存公示版本', () => task.run(() => submit('/finalize', finalize.value)), { primary: true }),
        ]),
      ];
    }
    return () => h('section', { class: 'property-section-card property-notices' }, [
      h('div', {class:'housing-form-row'}, [button('月度公示',()=>{customPeriod.value=false;},{primary:!customPeriod.value}),button('自定义期间',()=>{customPeriod.value=true;},{primary:customPeriod.value})]),
      delivery.value && h(PropertyDelivery,{siteId:props.siteId,noticeId:delivery.value,onClose:()=>{delivery.value=null;}}),
      customPeriod.value ? h(PropertyPeriodNotice,{siteId:props.siteId, year:props.year}) : h('fieldset', { disabled: task.busy.value }, [
        h('div', { class: 'housing-form-row' }, [
          label('公示月份', h('input', { type: 'month', value: month.value, onChange: event => {
            if (!event.target.value) return;
            month.value = event.target.value; opening.value = null; finalize.value = null; result.value = null; void task.run(refresh);
          } })),
          label('公示账本', select(ledger.value, value => { ledger.value = value; selectedVersion.value = ''; opening.value = null; finalize.value = null; }, ledgers)),
        ]),
        lookup() && renderNotice(lookup()),
      ]),
      ...task.feedback(),
    ]);
  },
};

export const PropertyReconciliation = {
  props: { siteId: String, siteName: String, year: String, documentType: String, initialKind: String },
  emits: ['changed'],
  setup(props, { emit }) {
    const task = statusTask(), mode = ref(props.documentType ? 'documents' : props.initialKind || 'bank'), data = ref(null), page = ref(1), keyword = ref(''), month = ref('');
    const applied = ref({keyword:'',month:''});
    const rulesOpen = ref(false);
    const importer = ref(false), selected = ref(null), document = ref(false), reviewing = ref('');
    async function refresh(requestedPage = page.value) {
      const filters = { keyword: keyword.value, month: month.value };
      data.value = await call(query({ siteId: props.siteId, year: props.year, kind: mode.value,
        documentType: props.documentType || '', ...filters, page: requestedPage }));
      page.value = data.value.page;
      applied.value = filters;
    }
    async function exportBank() {
      const records = await call('/bank-export'+query({siteId:props.siteId,year:props.year,...applied.value}));
      await window.communityLoadLedgerAssets();
      const x=window.XLSX, book=x.utils.book_new(), lines=[['本方账户','交易日期','交易时间','平台流水号','银行流水号','方向','金额（元）','自身金额（原表）','往来单位','用途','凭证号码','对账状态'],
        ...records.items.map(r=>[r.account,r.recordDate,r.transactionTime,r.statementNo,r.bankNo,direction(r.recordType),r.amountCents/100,r.ownAmount,r.counterparty,r.purpose,r.voucher,r.status])];
      x.utils.book_append_sheet(book,x.utils.aoa_to_sheet(lines),'账户明细');
      x.writeFile(book,props.siteName+'-'+props.year+'-物业账户明细.xlsx');
    }
    function switchMode(value) {
      if (!modes.some(([key]) => key === value)) return;
      if (mode.value !== value) {
        const bankViews = ['pending', 'bank'];
        if (!bankViews.includes(mode.value) || !bankViews.includes(value)) {
          keyword.value = ''; month.value = '';
        }
        mode.value = value; page.value = 1; data.value = null;
      }
      void task.run(refresh);
    }
    onMounted(() => task.run(refresh));
    function results(rows) {
      if (mode.value === 'bill') return table(['房屋', '账期', '应缴（元）', '原缴费状态', '已核对（元）', '房屋核对', '来源'], rows.map(row => [
        address(row), row.start + ' 至 ' + row.end,
        details(money(row.dueCents), [table(['服务费', '代收代缴', '车位', '人防车位'], [['service', 'agency', 'parking', 'defense'].map(key => money(row.fees[key]))])]),
        row.sourceStatus || '—', money(row.paid), row.propertyId ? '已对应' : '待核对', row.sourceFile + ' · ' + row.sourceRow + ' 行',
      ]));
      if (mode.value === 'order') return table(['订单号', '房屋', '缴费日期', '原状态', '交易金额（元）', '已核对（元）', '匹配房屋'], rows.map(row => [
        row.orderNo, address(row), row.paidAt || '—', row.sourceStatus || '—', money(row.amountCents), money(row.paid), row.propertyId ? '已对应' : '待核对',
      ]));
      if (mode.value === 'documents') return table(['凭据类型', '日期', '名称', '账本', '登记金额（元）', '实际已核对（元）', '尚余（元）', '审核状态', '办理'], rows.map(row => [
        findLabel(documentTypes, row.type), row.recordDate, row.title, findLabel(ledgers, row.ledger), money(row.amountCents), money(row.paid), money(row.amountCents-row.paid), row.approval || (row.type==='revenue'?'已登记':'历史登记'), button('查看凭据',()=>{reviewing.value=row.id;}),
      ]));
      if (mode.value === 'batches') return table(['文件', '工作表', '资料类型', '导入条数', '导入日期', '核对记录'], rows.map(row => [
        row.fileName, row.sheetName, findLabel(sources, row.kind), row.count, row.createdAt.slice(0, 10),
        row.issues.length ? details(row.issues.length + ' 条', [table(['原表行', '结果'], row.issues.slice(0, 50).map(issue => [issue.sourceRow, issue.message])),
          row.issues.length > 50 && h('p', {}, '显示前 50 条')]) : '—',
      ]));
      return table(['交易日期', '来源／凭证号', '用途／摘要', '方向', '交易金额（元）', '对账状态', '操作'], rows.map(row => [
        row.recordDate, [row.account, row.statementNo || row.reference, row.sourceRow ? '原表 ' + row.sourceRow + ' 行' : ''].filter(Boolean).join(' · '),
        row.kind === 'bank' ? details(row.purpose || row.transactionType || '查看流水', [
          h('p', {}, ['类型 ' + row.transactionType, '时间 ' + (row.transactionTime || '—'),
            '凭证 ' + (row.voucher || '—'), '自身金额（原表） ' + (row.ownAmount || '—')].join(' · ')),
        ]) : row.summary || '—', direction(row.recordType), money(row.amountCents),
        row.match?.transferId ? '账户内部划转' : row.match ? row.match.parts.map(part => findLabel(ledgers, part.ledger)).join('、')
          : row.linkedToBank ? '已关联账户流水' : h('span',{class:'property-pending'},'待核对'),
        !row.linkedToBank && button(row.match ? '查看／修改' : '核对', () => { selected.value = row; }),
      ]));
    }
    return () => h('section', { class: 'property-section-card property-reconciliation' }, [
      h('fieldset', { disabled: task.busy.value }, [
        h('div', { class: 'property-recon-actions' }, [
          !props.documentType && h('div', {class:'property-recon-views'}, [
            ...[['pending','待对账'],['bank','全部银行流水']].map(([key,title]) =>
              h('button',{type:'button','aria-pressed':mode.value===key,onClick:()=>switchMode(key)},title)),
            h('select', {value: ['pending','bank'].includes(mode.value) ? '' : mode.value, 'aria-label':'其他对账资料',
              onChange:event=>switchMode(event.target.value)}, [
              h('option',{value:'',disabled:true},'其他对账资料'),
              ...modes.slice(2).map(([key,title])=>h('option',{value:key},title)),
            ]),
          ]),
          !props.documentType && button('导入平台对账表', () => { importer.value = true; }, { primary: true }),
          props.documentType ? button('登记'+findLabel(documentTypes,props.documentType), () => { document.value = true; }, {primary:true})
            : h('details', {
                class: 'property-recon-more',
                onClick: event => {
                  if (event.target.closest('button')) event.currentTarget.open = false;
                },
                onFocusout: event => {
                  if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                },
                onKeydown: event => {
                  if (event.key === 'Escape') {
                    event.currentTarget.open = false;
                    event.currentTarget.querySelector('summary').focus();
                  }
                },
              }, [
                h('summary',{},'更多操作'),
                h('div',{},[
                  mode.value === 'bank' && button('归账规则',()=>{rulesOpen.value=true;}),
                  mode.value === 'bank' && button('导出筛选流水', () => task.run(exportBank), { disabled: !data.value?.total }),
                  button('登记收支凭据',()=>{document.value=true;}),
                ]),
              ]),
        ]),
        h('form', { class: 'housing-form-row', onSubmit: event => { event.preventDefault(); void task.run(() => refresh(1)); } }, [
          label('搜索', input(keyword.value, value => { keyword.value = value; }, { placeholder: '原始编号、房号或摘要' })),
          !['bill', 'batches'].includes(mode.value) && label('交易月份', select(month.value, value => { month.value = value; }, [
            ['', '全年'], ...Array.from({ length: 12 }, (_, index) => [String(index + 1).padStart(2, '0'), (index + 1) + ' 月']),
          ])),
          h('button', { type: 'submit', class: 'btn btn-outline' }, '查询'),
          data.value && propertyPager(data.value.total, page.value, value => task.run(() => refresh(value))),
        ]),
        data.value?.totals && h('p', { role: 'status' }, '银行流水（筛选范围） · 收入 ¥ ' + money(data.value.totals.incomeCents)
          + ' · 支出 ¥ ' + money(data.value.totals.expenseCents) + ' · 待核对 ' + data.value.totals.pending + ' 笔'),
        h('div', { key: mode.value + ':' + (data.value?.page || 1) }, [results(data.value?.items || [])]),
        data.value && !data.value.total && h('p', { class: 'property-empty' }, '当前范围没有匹配的记录。'),
      ]),
      ...task.feedback(),
      importer.value && h(PlatformImport, { siteId: props.siteId, siteName: props.siteName, onClose: () => { importer.value = false; }, onSaved: switchMode }),
      selected.value && h(Allocation, { siteId: props.siteId, row: selected.value, cash: mode.value === 'legacy' || selected.value.bankId?.startsWith('cash:'),
        onClose: () => { selected.value = null; }, onSaved: () => {
          selected.value = null; emit('changed'); void task.run(refresh);
        } }),
      rulesOpen.value && h(PropertyLedgerRules,{siteId:props.siteId,onClose:()=>{rulesOpen.value=false;void task.run(refresh);}}),
      reviewing.value && h(DocumentReview, {siteId:props.siteId,id:reviewing.value,onClose:()=>{reviewing.value='';},onSaved:()=>{reviewing.value='';void task.run(refresh);emit('changed');}}),
      document.value && h(SourceDocument, { siteId: props.siteId, documentType:props.documentType, onClose: () => { document.value = false; },
        onSaved: () => { document.value = false; switchMode('documents'); } }),
    ]);
  },
};

export const PropertyBankStatements = {
  props: { siteId: String, year: String },
  setup(props) {
    const task = statusTask(), month = ref(props.year + today().slice(4, 7));
    const accounts = ref([]), draft = ref(null);
    async function refresh() {
      const result = await call('/statements' + query({ siteId: props.siteId, month: month.value }));
      accounts.value = result.items;
    }
    function edit(row = {}) {
      draft.value = { account: row.account || '', opening: row.openingCents == null ? '' : amountText(row.openingCents),
        closing: row.closingCents == null ? '' : amountText(row.closingCents), reference: row.reference || '', version: row.version ?? null };
    }
    async function save() {
      await call('/statements', { ...draft.value, siteId: props.siteId, month: month.value });
      draft.value = null;
      await refresh();
      task.notice.value = '已核算账户余额';
    }
    function field(name, key, attrs) {
      return label(name, input(draft.value[key], value => { draft.value[key] = value; }, attrs));
    }
    onMounted(() => task.run(refresh));
    return () => h('section', { class: 'property-section-card' }, [
      h('fieldset', { disabled: task.busy.value }, [
        h('div', { class: 'housing-form-row' }, [
          label('对账月份', h('input', { type:'month', value:month.value, onChange:e => {
            if (!e.target.value) return;
            month.value=e.target.value; draft.value=null; accounts.value=[]; void task.run(refresh);
          }})),
          button('登记无流水账户', () => edit()),
        ]),
        table(['账户','流水笔数','本期收入','本期支出','银行期初','推算期末','银行期末','差额（元）','对账单依据','操作'],
          accounts.value.map(r => [r.account, r.count, ...[r.incomeCents,r.expenseCents,r.openingCents,r.expected,r.closingCents].map(money),
            r.difference == null ? '待录对账单' : h('span',{class:r.difference ? 'housing-error' : ''}, money(r.difference)), r.reference || '—', button('核对余额', () => edit(r))])),
        draft.value && h('div', {class:'housing-form-row'}, [
          field('账户标识','account',{disabled:draft.value.version !== null}), field('银行期初余额（元）','opening',{inputmode:'decimal'}),
          field('银行期末余额（元）','closing',{inputmode:'decimal'}), field('对账单日期或编号','reference'),
          button('保存核对', () => task.run(save), {primary:true}), button('取消', () => { draft.value=null; }),
        ]),
      ]),
      ...task.feedback(),
    ]);
  },
};

const PropertyPeriodNotice = {
  props: { siteId:String, year:String },
  setup(props) {
    const task = statusTask(), start = ref(props.year+'-01-01'), end = ref(props.year+'-12-31'), ledger = ref('service');
    const draft = ref(null), history = ref([]), reason = ref(''), delivery = ref(null);
    function reset() { delivery.value=null; draft.value=null; history.value=[]; reason.value=''; }
    const scope = () => ({siteId:props.siteId,start:start.value,end:end.value,ledger:ledger.value});
    async function load() {
      reset();
      history.value = (await call('/period-history'+query(scope()))).items;
      draft.value = await call('/period-preview'+query(scope()));
    }
    async function finalize() {
      await call('/period-finalize',{...scope(),version:draft.value.version,reason:reason.value});
      await load();
      task.notice.value='期间公示已定稿';
    }
    return () => h('section', {class:'property-section-card'}, [
      h('fieldset', {disabled:task.busy.value}, [
        h('div',{class:'housing-form-row'}, [
          label('起始日',input(start.value,v=>{start.value=v;reset();},{type:'date'})),
          label('截止日',input(end.value,v=>{end.value=v;reset();},{type:'date'})),
          label('账本',select(ledger.value,v=>{ledger.value=v;reset();},ledgers)),
          button('按月度定稿核算',()=>task.run(load),{primary:true}),
        ]),
        draft.value && [table(summaryHead,[totalsOf(draft.value).map(money)]),
          details('来源月报', [table(['月份','定稿版次'],draft.value.sources.map(s=>[s.month,s.sequence]))]),
          history.value.at(-1)?.version !== draft.value.version && h('div',{class:'housing-form-row'},[
            label('期间复核说明',input(reason.value,v=>{reason.value=v;})),button('保存期间公示',()=>task.run(finalize),{disabled:!reason.value.trim()}),
          ])],
        delivery.value && h(PropertyDelivery,{siteId:props.siteId,noticeId:delivery.value,onClose:()=>{delivery.value=null;}}),
        history.value.length > 0 && table(['版次','复核说明','定稿日期','公示件'],history.value.map(r=>[
          r.sequence,r.reason,r.at.slice(0,10),[button('下载公示 Excel',()=>task.run(()=>exportNotice(r,props.siteId))),button('打印公示',()=>printNotice(r)),button('报送记录',()=>{delivery.value=r.id;})],
        ])),
      ]),
      ...task.feedback(),
    ]);
  },
};

const PropertyLedgerRules = {
  props: {siteId:String}, emits:['close'],
  setup(props,{emit}) {
    const task = statusTask(), rows=ref([]), form=ref(null);
    const load = async () => { rows.value=(await call('/ledger-rules'+query({siteId:props.siteId}))).items; };
    onMounted(()=>task.run(load));
    const field=(title,key,attrs)=>label(title,input(form.value[key] || '',v=>{form.value[key]=v;},attrs));
    return modal('小区归账规则',()=>emit('close'),()=>[
      h('fieldset',{disabled:task.busy.value},[
        table(['原表交易类型','生效日','建议账本','归属依据','操作'],rows.value.map(r=>[
          r.feeType,r.start,findLabel(ledgers,r.ledger),r.reason,button('编辑',()=>{form.value={...r};}),
        ])),
        button('新增规则',()=>{form.value={feeType:'',start:today(),ledger:'',reason:''};}),
        form.value && h('div',{class:'housing-form-row'},[
          field('原表交易类型','feeType',{disabled:!!form.value.version,placeholder:'例如人防车位费'}),
          field('生效日期','start',{disabled:!!form.value.version,type:'date'}),
          label('归属账本',select(form.value.ledger,v=>{form.value.ledger=v;},[['','选择账本'],...ledgers])),
          field('合同条款或归属依据','reason'),
          button('保存规则',()=>task.run(async()=>{
            await call('/ledger-rules',{...form.value,siteId:props.siteId});form.value=null;await load();
          }),{primary:true}),
        ]),
      ]),...task.feedback(),
    ],()=>[button('关闭',()=>emit('close'),{disabled:task.busy.value})]);
  },
};

const PropertyDelivery = {
  props:{siteId:String,noticeId:String}, emits:['close'],
  setup(props,{emit}) {
    const task=statusTask(), data=ref(null), reference=ref('');
    const identity={siteId:props.siteId,noticeId:props.noticeId};
    const load=async()=>{data.value=await call('/delivery'+query(identity));};
    onMounted(()=>task.run(load));
    function save(status) {
      return task.run(async()=>{
        await call('/delivery',{...identity,status,reference:reference.value,version:data.value.version,requestId:crypto.randomUUID()});
        reference.value='';await load();
      });
    }
    return modal('公示报送记录',()=>emit('close'),()=>[
      data.value && [h('strong',{},data.value.state),
        table(['登记时间','经办人','状态','文件或回执依据'],data.value.events.map(r=>[r.at.slice(0,10),r.actor,r.status,r.reference])),
        ['已导出','已提交','被退回'].includes(data.value.state) && [
          label('实际提交依据或平台回执号',input(reference.value,v=>{reference.value=v;})),
          ...(data.value.state==='已提交' ? ['已接收','被退回'] : ['已提交']).map(s=>button('登记'+s,()=>save(s),{disabled:task.busy.value || !reference.value.trim()})),
        ]],
      ...task.feedback(),
    ],()=>[button('关闭',()=>emit('close'),{disabled:task.busy.value})]);
  },
};
