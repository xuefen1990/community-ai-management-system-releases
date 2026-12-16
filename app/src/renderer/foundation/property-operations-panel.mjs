import { createVNode as h, ref, onMounted, router } from './vendor/assets/foundation-runtime.mjs';
import { referenceCan, requestReference } from './reference300-api.mjs';
import { button, label, select, input, table, pages, pageOf, statusTask } from './housing-controls.mjs';

const base = '/community-housing/property-operations';
const kinds = ['电梯', '水泵', '消防设施', '照明', '门禁', '其他'];
const conditions = ['在用', '检修中', '停用'];
const states = ['待派单', '处理中', '已完成'];
const choices = values => values.map(value => [value, value]);
const today = () => new Date().toLocaleDateString('sv-SE');

export async function readPhoto(file) {
  if (file.size > 2 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw Error('请选择不超过 2 MB 的 JPG、PNG 或 WebP 照片');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error('照片读取失败，请重新选择'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

export const PropertyOperationsPanel = {
  props: { siteId: String, facilitiesOnly: Boolean, repairId: String, sourceId: String, companies: Array },
  setup(props) {
    const task = statusTask(), facilities = ref([]), repairs = ref([]), draft = ref(null), detail = ref(null);
    const filter = ref(''), search = ref(''), page = ref(1);
    const canCreate = referenceCan('create'), canUpdate = referenceCan('update');
    const path = () => props.facilitiesOnly ? 'facility' : 'repair';
    const params = extra => new URLSearchParams({ siteId: props.siteId, ...extra });
    async function refresh() {
      const data = await requestReference(base + '?' + params({}));
      facilities.value = data.facilities; repairs.value = data.repairs;
    }
    async function show(id, type = path()) {
      const result = await requestReference(base + '?' + params({ [type + 'Id']: id }));
      detail.value = { ...result.item, type }; draft.value = null;
    }
    function begin(action, row = {}) {
      const type = detail.value?.type || path();
      draft.value = { action, type, requestId: crypto.randomUUID(), id: row.id, version: row.version,
        name: row.name || '', kind: row.kind || '电梯', condition: row.condition || '在用', code: row.code || '',
        contact: row.contact || '', nextDate: row.nextDate || '', location: row.location || '', title: '',
        company: row.company || '', handler: row.handler || '', facilityId: '', date: today(), note: '', photos: [] };
    }
    function newTicket(facility) {
      detail.value = null; begin('登记报修'); draft.value.type = 'repair';
      draft.value.facilityId = facility?.id || ''; draft.value.location = facility?.location || '';
    }
    async function save() {
      const d = draft.value;
      const { id } = await requestReference(base + '/' + d.type, { method: d.id ? 'PATCH' : 'POST', body: { ...d, siteId: props.siteId } });
      await refresh(); await show(id, d.type);
      task.notice.value = d.action + '已保存。';
    }
    onMounted(() => task.run(async () => {
      await refresh();
      if (props.facilitiesOnly) return;
      if (props.repairId) await show(props.repairId, 'repair');
      else if (props.sourceId) {
        const { record } = await requestReference('/service-records/' + encodeURIComponent(props.sourceId));
        if (record.propertyRepairId) { await show(record.propertyRepairId, 'repair'); return; }
        newTicket();
        Object.assign(draft.value, { sourceId: String(record.id), sourceVersion: record.version, title: record.content || '',
          location: record.propertyAddress || record.address || '' });
      }
    }));
    function clearLink() {
      if (!props.sourceId && !props.repairId) return;
      const query = { ...router.currentRoute.value.query };
      delete query.sourceId; delete query.repairId;
      void router.replace({ path: '/property-management', query });
    }
    function back() { detail.value = null; draft.value = null; clearLink(); }
    const textField = (name, key, type = 'text') => label(name, input(draft.value[key], value => { draft.value[key] = value; }, { type }));
    function chooseFacility(id) {
      draft.value.facilityId = id;
      const f = facilities.value.find(item => item.id === id);
      if (f) draft.value.location = f.location;
    }
    function form(d) {
      const facility = d.type === 'facility', creating = !d.id, maintenance = d.action === '登记维保';
      const assigning = !facility && (creating || ['派单', '改派'].includes(d.action));
      return h('section', { class: 'housing-bill-detail' }, [
        h('h3', {}, d.sourceId ? '从诉求或巡查转派物业' : d.action),
        h('div', { class: 'housing-form-row' }, [
          facility && !maintenance && [textField('设施名称', 'name'), textField('设施编号', 'code'),
            label('类别', select(d.kind, v => { d.kind = v; }, choices(kinds))),
            label('使用状态', select(d.condition, v => { d.condition = v; }, choices(conditions))),
            textField('所在位置', 'location'), textField('管护联系人', 'contact')],
          facility && maintenance && [textField('维保日期', 'date', 'date'), textField('维保人员或单位', 'handler')],
          facility && textField('下次维保日期', 'nextDate', 'date'),
          !facility && creating && [textField('报修内容', 'title'), label('关联设施', select(d.facilityId, chooseFacility,
            [['', '其他位置'], ...facilities.value.map(f => [f.id, f.name + ' · ' + f.location])])), textField('报修位置', 'location')],
          assigning && [label('负责单位', input(d.company, v => { d.company = v; }, { list: 'property-repair-companies',
            placeholder: creating ? '留空存为待派单' : '填写或选择单位' })),
            h('datalist', { id: 'property-repair-companies' }, [...new Set(props.companies.map(c => c.name))].map(name => h('option', { value: name }))),
            textField('经办人', 'handler')],
          d.action === '完成维修' && textField('完成日期', 'date', 'date'),
          (!facility || maintenance) && label(maintenance ? '维保内容' : '处理情况', h('textarea', {
            value: d.note, rows: 2, onInput: e => { d.note = e.target.value; } })),
          (!facility || maintenance) && label('现场照片（可选）', h('input', { type: 'file', multiple: true, accept: 'image/jpeg,image/png,image/webp',
            onChange: e => { const files = Array.from(e.target.files); void task.run(async () => {
              d.photos = [];
              if (files.length > 4) throw Error('每次最多选择四张照片');
              d.photos = await Promise.all(files.map(readPhoto));
            }); } })),
        ]),
        h('div', { class: 'housing-form-row' }, [
          button('保存', () => task.run(async () => { await save(); clearLink(); }), { primary: true }),
          button('取消', () => { draft.value = null; clearLink(); }),
        ]),
      ]);
    }
    function history(events) {
      return h('ol', { class: 'property-event-list' }, [...events].reverse().map(e => h('li', {}, [
        h('strong', {}, e.action), h('span', {}, ' · ' + (e.date || new Date(e.at).toLocaleString('zh-CN'))),
        e.company && h('span', {}, ' · ' + e.company), e.handler && h('span', {}, ' · ' + e.handler), e.note && h('p', {}, e.note),
        e.photos?.length > 0 && h('details', {}, [h('summary', {}, '现场照片（' + e.photos.length + '）'),
          ...e.photos.map((photo, i) => h('img', { src: photo, alt: '现场照片 ' + (i + 1), loading: 'lazy' }))]),
      ])));
    }
    function renderDetail(row) {
      const facility = row.type === 'facility', editable = canUpdate && (!row.sourceId || referenceCan('update', 'visit'));
      const related = facility ? repairs.value.filter(t => t.facilityId === row.id) : [];
      return h('section', { class: 'housing-bill-detail' }, [
        h('h3', {}, facility ? row.name : row.title),
        h('p', {}, [row.location, facility ? row.condition : row.status, row.facilityName, row.company, row.handler].filter(Boolean).join(' · ')),
        facility && h('p', {}, [row.kind, '编号 ' + (row.code || '—'), '联系人 ' + (row.contact || '—'), '下次维保 ' + (row.nextDate || '未安排')].join(' · ')),
        row.sourceId && h('p', {}, ['来源：诉求与巡查 ', referenceCan('view', 'visit') &&
          button('查看原诉求', () => router.push('/visits/' + encodeURIComponent(row.sourceId)))]),
        row.completed && h('p', {}, '完成日期 ' + row.completed),
        h('div', { class: 'housing-form-row' }, [
          button('返回列表', back), facility && canCreate && button('报修此设施', () => newTicket(row)),
          ...(editable ? (facility ? ['编辑档案', '登记维保'] : row.status === '待派单' ? ['派单'] :
            row.status === '处理中' ? ['登记进度', '改派', '完成维修'] : []).map(action => button(action, () => begin(action, row))) : []),
        ]),
        h('h4', {}, facility ? '维保与档案记录' : '处理记录'), history(row.events),
        facility && related.length > 0 && [h('h4', {}, '关联报修'), table(['报修内容', '进度', '负责单位'],
          related.map(t => [button(t.title, () => task.run(() => show(t.id, 'repair'))), t.status, t.company || '—']))],
      ]);
    }
    function list() {
      const f = props.facilitiesOnly, items = (f ? facilities.value : repairs.value).filter(row =>
        (!filter.value || filter.value === (f ? row.condition : row.status)) &&
        [row.title, row.name, row.code, row.kind, row.facilityName, row.location, row.company, row.handler].join(' ').includes(search.value.trim()));
      return [h('div', { class: 'housing-form-row' }, [
        label('搜索', input(search.value, value => { search.value = value; page.value = 1; }, { type: 'search', placeholder: f ? '名称、编号或位置' : '内容、地点或负责单位' })),
        label('状态', select(filter.value, v => { filter.value = v; page.value = 1; }, [['', '全部'], ...choices(f ? conditions : states)])),
        canCreate && button(f ? '新增设施' : '登记报修', () => f ? begin('新增设施') : newTicket(), { primary: true }),
        button('刷新', () => task.run(refresh)),
      ]), table(f ? ['设施名称','类别','编号','位置','状态','下次维保'] : ['报修内容','位置','负责单位','经办人','状态','完成日期'],
        pageOf(items, page.value).map(row => [button(row.name || row.title, () => task.run(() => show(row.id))),
          ...(f ? [row.kind,row.code,row.location,row.condition,row.nextDate] : [row.location,row.company,row.handler,row.status,row.completed]).map(v => v || '—')])),
        !items.length && h('p', {}, '当前范围暂无' + (f ? '设施' : '报修') + '记录。'), pages(items.length, page)];
    }
    return () => h('fieldset', { disabled: task.busy.value }, [
      draft.value ? form(draft.value) : detail.value ? renderDetail(detail.value) : list(),
      ...task.feedback(),
    ]);
  },
};
