import { createVNode as h, onMounted, ref } from './vendor/assets/foundation-runtime.mjs';
import { requestReference, referenceOwner } from './reference300-api.mjs';
import { button, input, label, select, statusTask, table } from './housing-controls.mjs';
import { readHousingWorkbook } from './housing-excel.mjs';

const root = '/community-housing/property-directory';
const names = { owners: '业主查询', bindings: '业主认证', committees: '业委会', staff: '从业人员' };
const staffFields = [['name', '姓名'], ['role', '岗位'], ['badge', '工作证号'], ['phone', '联系电话'], ['status', '在职状态']];
const committeeFields = [['name', '业委会名称'], ['formed', '成立日期', 'date'], ['start', '任期开始', 'date'], ['end', '任期结束', 'date'],
  ['contact', '联系人'], ['phone', '联系电话'], ['memberNames', '成员及职务'], ['handover', '交接记录']];
export const PropertyDirectoryPanel = {
  props: { siteId: String, kind: String, companies: Array },
  setup(props) {
    const data = ref(null), page = ref(1), keyword = ref(''), draft = ref(null), action = ref(null), note = ref('');
    const imported = ref(null), company = ref(''), task = statusTask(), owner = referenceOwner();
    const query = (kind, q, p) => root + '?' + new URLSearchParams({ siteId: props.siteId, kind, q, page: p });
    async function load(){ data.value = await requestReference(query(props.kind, keyword.value, page.value)); page.value = data.value.page; }
    const homes = ref([]), homeSearch = ref('');
    async function lookup(){ homes.value = (await requestReference(query('owners', homeSearch.value, 1))).items; }
    function start(item = {}) {
      draft.value = { ...item };
      if (props.kind === 'bindings') { homeSearch.value = ''; void task.run(lookup); }
      action.value = null; imported.value = null; task.notice.value = '';
    }
    const field = ([key, title, type = 'text']) => label(title, input(draft.value[key] || '', v => { draft.value[key] = v; }, { type }));
    async function save(body, method) {
      const result = await requestReference(root + '/' + props.kind, { method, body: { ...body, siteId: props.siteId } });
      draft.value = null; action.value = null; imported.value = null;
      await load();
      task.notice.value = result.count == null ? '已保存' : '已登记 ' + result.count + ' 人，重复 ' + result.skipped + ' 人。';
    }
    const edit = row => button('编辑', () => start(row));
    function transition(row, status) {
      return button(status === '已绑定' ? '通过绑定' : status.replace(/^已/u, ''), () => {
        action.value = { id: row.id, version: row.version, status, name: row.name }; note.value = ''; draft.value = null; imported.value = null;
      });
    }
    const history = row => h('details', {}, [h('summary', {}, '办理记录'), ...(row.events || []).map(e =>
      h('div', {}, [h('p', {}, [e.at?.slice(0, 10), e.status, e.actor, e.note].filter(Boolean).join(' · ')), e.previous && table(['变更前字段','内容'], (props.kind === 'staff' ? staffFields : committeeFields).filter(([key]) => e.previous[key]).map(([key,title]) => [title,e.previous[key]]))]))]);
    async function staffFile(file) {
      imported.value = null;
      if (!file) return;
      await window.communityLoadLedgerAssets();
      const x = window.XLSX, book = readHousingWorkbook(x, await file.arrayBuffer(), file.name);
      const rows = x.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: '' });
      const headers = rows.shift()?.map(v => String(v).trim()) || [];
      if (!staffFields.slice(0, 3).every(([,name]) => headers.includes(name))) throw Error('请在首行提供姓名、岗位和工作证号');
      const list = rows.filter(r => r.some(cell => String(cell).trim())).map(r =>
        Object.fromEntries(staffFields.map(([key,title]) => [key, String(r[headers.indexOf(title)] || '').trim()])));
      if (!list.length) throw Error('没有可导入的人员');
      imported.value = list; draft.value = null; action.value = null;
    }
    async function template() {
      await window.communityLoadLedgerAssets();
      const x = window.XLSX, book = x.utils.book_new();
      x.utils.book_append_sheet(book, x.utils.aoa_to_sheet([staffFields.map(([,title]) => title)]), '从业人员');
      x.writeFile(book, '物业从业人员导入模板.xlsx');
    }
    const companyField = () => label('服务企业', select(company.value, v => { company.value = v; },
      [['', '选择本小区服务企业'], ...props.companies.map(c => [c.id, c.name + ' · ' + c.start])]));
    function form() {
      const d = draft.value;
      if (!d) return null;
      return h('section', { class: 'property-section-card' }, [
        h('h3', {}, (d.id ? '编辑' : '登记') + names[props.kind]),
        h('div', { class: 'housing-form-row' }, props.kind === 'bindings' ? [
          label('查找房屋', input(homeSearch.value, v => { homeSearch.value = v; })), button('查找', () => task.run(lookup)),
          label('绑定房屋', select(d.propertyId || '', v => { d.propertyId = v; }, [['', '选择房屋'], ...homes.value.map(r => [r.id, r.address + ' ' + (r.name || '')])])),
          ...[['name','实际绑定人'], ['identity','与房屋关系'], ['phone','联系方式'], ['source','申请来源']].map(field),
        ] : props.kind === 'staff' ? [d.id ? h('strong',{},d.companyName) : companyField(), ...staffFields.slice(0,4).map(field)] : committeeFields.map(field)),
        button('保存', () => task.run(() => save(props.kind === 'staff' ? (d.id ? { ...d, editDetails:true } : { companyId: company.value, rows: [d] }) : d, d.id ? 'PATCH' : 'POST')), { primary: true }),
        button('取消', () => { draft.value = null; }),
      ]);
    }
    function results(items) {
      if (props.kind === 'owners') return table(['区域 / 街道 / 社区','房屋','权属人','电话','楼层','建筑面积（㎡）'], items.map(r => [r.district, r.address, r.name, r.phone, r.floor, r.area]));
      if (props.kind === 'bindings') return table(['房屋','登记时权属人','实际绑定人','身份','申请来源','状态','办理'], items.map(r =>
        [r.address, r.ownerName, r.name, r.identity, r.source, r.status, [history(r), ...(owner ? (r.status === '待审核' ? ['已绑定','已驳回'] : r.status === '已绑定' ? ['已解绑'] : []).map(s => transition(r,s)) : [])]]));
      if (props.kind === 'staff') return table(['姓名','服务企业','岗位','工作证号','电话','在职状态','办理'], items.map(r =>
        [r.name,r.companyName,r.role,r.badge,r.phone,r.status,[history(r), owner && edit(r), owner && transition(r,r.status === '在职' ? '离职' : '在职')]]));
      return table(['业委会','成立日期','任期','成员及职务','联系人','交接记录','操作'], items.map(r =>
        [r.name,r.formed,r.start + ' 至 ' + (r.end || '任职中'),r.memberNames,[r.contact,r.phone].filter(Boolean).join(' '),r.handover,[history(r),owner && edit(r)]]));
    }
    onMounted(() => task.run(load));
    return () => h('section', { class: 'property-section-card' }, [h('fieldset', { disabled: task.busy.value }, [
      h('form', { class:'housing-form-row', onSubmit: e => { e.preventDefault(); page.value=1; void task.run(load); } }, [
        label('查询' + names[props.kind], input(keyword.value,v => {keyword.value=v;},{type:'search'})), h('button',{type:'submit',class:'btn btn-outline'},'查询'),
        owner && props.kind !== 'owners' && button(props.kind === 'bindings' ? '申请业主认证' : '新增' + names[props.kind], () => start(), {primary:true}),
        props.kind === 'staff' && owner && [button('下载导入模板', () => task.run(template)), label('导入人员表', h('input', {type:'file',accept:'.xls,.xlsx,.csv',onChange:e=>{const f=e.target.files[0];e.target.value='';void task.run(()=>staffFile(f));}}))],
      ]),
      form(),
      imported.value && h('div',{},[companyField(), h('p',{},'待核对 '+imported.value.length+' 人'),table(['姓名','岗位','工作证号'],imported.value.slice(0,10).map(r=>[r.name,r.role,r.badge])),
        button('确认导入',()=>task.run(()=>save({companyId:company.value,rows:imported.value},'POST')),{disabled:!company.value}),button('取消',()=>{imported.value=null;})]),
      action.value && h('div',{class:'housing-form-row'},[label(action.value.name+' · 办理依据',input(note.value,v=>{note.value=v;})),
        button('确认办理',()=>task.run(()=>save({...action.value,note:note.value},'PATCH')),{disabled:!note.value.trim()}),button('取消',()=>{action.value=null;})]),
      data.value && [results(data.value.items),h('div',{class:'housing-form-row'},[h('span',{},'共 '+data.value.total+' 条'),
        ...[[-1,'上一页'],[1,'下一页']].map(([step,name])=>button(name,()=>task.run(async()=>{page.value+=step;await load();}),
          {disabled:step<0?page.value<=1:page.value*50>=data.value.total}))])],
      ...task.feedback(),
    ])]);
  },
};
