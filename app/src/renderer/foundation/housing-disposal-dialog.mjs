import { createVNode as h, onMounted, ref } from './vendor/assets/foundation-runtime.mjs';
import { button, input, label, modal, pageOf, pages, statusTask, table } from './housing-controls.mjs';
import { requestReference, referenceToast } from './reference300-api.mjs';

const root = '/community-housing/';
const request = (path, method, body) => requestReference(root + path, { method, body });

export const HousingDeleteDialog = {
  props: { ids: Array, acrossPages: Boolean },
  emits: ['close', 'saved'],
  setup(props, { emit }) {
    const task = statusTask(), review = ref(null), phrase = ref(''), page = ref(1);
    const close = () => { if (!task.busy.value) emit('close'); };
    function load() {
      return task.run(async () => {
        phrase.value = '';
        review.value = await request('delete-preview', 'POST', { ids: props.ids });
        page.value = 1;
      });
    }
    function submit() {
      return task.run(async () => {
        if (!review.value?.eligible.length || phrase.value !== '确认删除') return;
        try {
          const result = await request('batch-delete', 'POST', { ids: props.ids, confirmation: phrase.value, version: review.value.version });
          referenceToast.success(result.affectedCount + ' 套房屋已移入回收站');
          emit('saved');
        } catch (error) {
          review.value = null;
          phrase.value = '';
          throw error;
        }
      });
    }
    onMounted(load);
    return modal('批量删除房屋', close, () => {
      const data = review.value;
      return [data && h('div', { class: 'housing-disposal-summary' }, [
        h('strong', {}, (props.acrossPages ? '已跨页全选 ' : '已选择 ') + data.total + ' 套房屋'),
        h('p', {}, data.sites.join('、')),
        h('p', {}, '将移入回收站 ' + data.eligible.length + ' 套，可在“更多 → 房屋回收站”中恢复。'),
        data.blocked.length > 0 && h('details', {}, [
          h('summary', {}, '保留 ' + data.blocked.length + ' 套关联房屋（仅可停用）'),
          table(['房屋', '保留原因'], pageOf(data.blocked, page.value).map(row => [row.address, row.reason])),
          pages(data.blocked.length, page),
        ]),
      ]), data?.eligible.length > 0 && label('请手动输入“确认删除”', input(phrase.value, value => { phrase.value = value; }, {
        autocomplete: 'off', disabled: task.busy.value, onPaste: event => event.preventDefault(), onDrop: event => event.preventDefault(),
      })), ...task.feedback(), !data && !task.busy.value && button('重新核对', load)];
    }, () => [
      button('取消', close, { disabled: task.busy.value }),
      h('button', { type: 'button', class: 'btn housing-delete-submit', disabled: task.busy.value || !review.value?.eligible.length || phrase.value !== '确认删除', onClick: submit },
        '移入回收站' + (review.value ? '（' + review.value.eligible.length + ' 套）' : '')),
    ]);
  },
};

export const HousingRecycleDialog = {
  emits: ['close', 'restored'],
  setup(_, { emit }) {
    const task = statusTask(), items = ref([]), page = ref(1);
    const load = async () => {
      items.value = (await request('recycle-bin', 'GET')).items;
      page.value = Math.min(page.value, Math.max(1, Math.ceil(items.value.length / 50)));
    };
    function restore(id) {
      return task.run(async () => {
        await request('recycle-bin', 'PATCH', { id });
        emit('restored');
        await load();
        task.notice.value = '房屋已恢复';
      });
    }
    onMounted(() => task.run(load));
    const close = () => { if (!task.busy.value) emit('close'); };
    return modal('房屋回收站', close, () => [
      ...task.feedback(),
      items.value.length ? table(['房屋', '删除日期', '操作'], pageOf(items.value, page.value).map(row => [
        row.address, new Date(row.recycledAt).toLocaleDateString(), button('恢复', () => restore(row.id), { disabled: task.busy.value }),
      ])) : !task.busy.value && !task.error.value && h('p', {}, '回收站为空'),
      pages(items.value.length, page),
    ], () => [button('关闭', close)]);
  },
};
