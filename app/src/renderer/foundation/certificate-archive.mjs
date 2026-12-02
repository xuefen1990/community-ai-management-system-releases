import { createElementVNode as h, createVNode, ref, watch, onBeforeUnmount } from './vendor/assets/foundation-runtime.mjs';

export async function readDesktopBusiness(path) {
  const result = await window.api.businessRequest({ path: `/api/v3${path}` });
  if (!result?.ok) throw new Error(result?.error?.message || '暂时无法读取主电脑资料');
  return result.data;
}

export const ArchivedCertificate = {
  props: { record: { type: Object, required: true }, personId: String, mayShowOriginal: Boolean },
  setup(props) {
    const original = ref(null), error = ref(''), loading = ref(false);
    let active = true;
    onBeforeUnmount(() => { active = false; });
    async function toggle(event) {
      if (!event.currentTarget.open || !props.mayShowOriginal || original.value || loading.value) return;
      error.value = ''; loading.value = true;
      const query = props.personId ? `?personId=${encodeURIComponent(props.personId)}` : '';
      try {
        const result = await readDesktopBusiness(`/certificate-archive/${encodeURIComponent(props.record.id)}${query}`);
        if (active) original.value = result.item;
      } catch (cause) { if (active) error.value = cause.message; }
      finally { if (active) loading.value = false; }
    }
    return () => h('article', { class: 'resident-certificate-record' }, [
      h('strong', {}, props.record.templateName),
      h('p', {}, [props.record.internalRecordNo, String(props.record.issuedAt || '').slice(0, 10), props.record.status].filter(Boolean).join(' · ')),
      props.mayShowOriginal ? h('details', { onToggle: toggle }, [
        h('summary', {}, '查看证明原件'),
        loading.value ? h('p', { role: 'status' }, '正在读取原件…') : null,
        error.value ? h('p', { role: 'alert' }, error.value) : null,
        original.value ? h('section', {}, [h('h4', {}, original.value.title),
          h('p', { class: 'community-certificate-original' }, original.value.content || '该历史证明未保存正文。')]) : null,
      ]) : null,
    ]);
  },
};

export const CertificateArchivePage = {
  setup() {
    const items = ref([]), total = ref(0), keyword = ref(''), offset = ref(0), loading = ref(false), error = ref('');
    let request = 0, appliedKeyword = '';
    const limit = 20;
    async function load() {
      const active = ++request;
      items.value = []; error.value = ''; loading.value = true;
      try {
        const params = new URLSearchParams({ keyword: appliedKeyword, offset: String(offset.value), limit: String(limit) });
        const data = await readDesktopBusiness(`/certificate-archive?${params}`);
        if (active === request) { items.value = data.items; total.value = data.total; }
      } catch (cause) { if (active === request) { error.value = cause.message; total.value = 0; } }
      finally { if (active === request) loading.value = false; }
    }
    function search(event) {
      event.preventDefault(); appliedKeyword = keyword.value.trim();
      if (offset.value === 0) void load(); else offset.value = 0;
    }
    watch(offset, load);
    void load();
    onBeforeUnmount(() => { request++; });
    return () => h('main', { class: 'community-member-overview', 'data-testid': 'desktop-certificate-archive' }, [
      h('header', {}, [h('h1', {}, '归档证明')]),
      h('form', { class: 'foundation-connect-actions', onSubmit: search }, [
        h('input', { type: 'search', maxlength: 100, value: keyword.value, placeholder: '按名称、编号或姓名查询',
          'aria-label': '查询归档证明', onInput: event => { keyword.value = event.target.value; } }),
        h('button', { type: 'submit', class: 'btn btn-primary', disabled: loading.value }, '查询'),
      ]),
      loading.value ? h('p', { role: 'status' }, '正在读取归档证明…') : null,
      error.value ? h('p', { role: 'alert' }, error.value) : null,
      ...items.value.map(record => createVNode(ArchivedCertificate, { key: record.id, record, mayShowOriginal: true })),
      !loading.value && !error.value && !items.value.length ? h('p', {}, '暂无匹配的归档证明。') : null,
      total.value > limit ? h('footer', { class: 'foundation-connect-actions' }, [
        h('button', { class: 'btn btn-outline', disabled: offset.value === 0 || loading.value, onClick: () => { offset.value -= limit; } }, '上一页'),
        h('span', {}, `共 ${total.value} 条`),
        h('button', { class: 'btn btn-outline', disabled: offset.value + limit >= total.value || loading.value, onClick: () => { offset.value += limit; } }, '下一页'),
      ]) : null,
    ]);
  },
};
