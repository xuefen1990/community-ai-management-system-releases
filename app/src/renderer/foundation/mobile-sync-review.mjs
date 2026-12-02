import { createElementVNode as h, ref, onMounted, onBeforeUnmount, useDialogStore } from './vendor/assets/foundation-runtime.mjs';
const text = value => value == null || value === '' ? '未填写' : typeof value === 'boolean' ? value ? '是' : '否' : String(value);
export const MobileSyncReview = { setup() {
  const items = ref([]), devices = ref([]), message = ref(''), busy = ref(false), selected = ref({}), enabled = ref(false);
  const dialogs = useDialogStore(); let timer;
  const api = value => window.api.updateLanShareConfig(value);
  const load = async () => {
    if (busy.value) return;
    try {
      const status = await window.api.getLocalAuthStatus(), user = status.account;
      enabled.value = ['main_account','unit_admin'].includes(user?.role) && String(user?.id) === String(user?.mainAccountId || user?.id);
      if (!enabled.value) { items.value = []; devices.value = []; return; }
      const [conflicts, paired] = await Promise.all([api({ action: 'mobile-conflicts' }), api({ action: 'mobile-devices' })]);
      items.value = conflicts.items; devices.value = paired.devices;
    } catch (e) { items.value = []; devices.value = []; message.value = e.message || '同步待处理暂不可用'; }
  };
  const resolve = async (entry, choice) => {
    busy.value = true; message.value = '';
    try {
      await api({ action: 'mobile-resolve', userId: entry.userId, operationId: entry.operation.operationId, currentVersion: entry.current?.version || null,
        choice, phoneFields: Object.keys(entry.operation.changes).filter(key => selected.value[entry.operation.operationId + ':' + key]) });
      message.value = '处理结果已保存，手机重连后自动取得确认。';
    } catch (e) { message.value = e.message || '保存失败，请刷新后重新核对'; }
    finally { busy.value = false; await load(); }
  };
  const revoke = async device => {
    if (!await dialogs.confirm('解除绑定后，这台手机下次连接将停止同步并锁定资料；已离线的手机需等重连后才能获知。是否解除？', '解除手机绑定')) return;
    busy.value = true;
    try { await api({ action: 'mobile-unpair', deviceId: device.id }); message.value = '已解除绑定。'; }
    catch (e) { message.value = e.message; }
    finally { busy.value = false; await load(); }
  };
  onMounted(() => { void load(); timer = setInterval(load, 15000); });
  onBeforeUnmount(() => clearInterval(timer));
  const button = (label, fn, secondary = false) => h('button', { class: secondary ? 'btn btn-outline' : 'btn btn-primary', disabled: busy.value, onClick: fn }, label);
  return () => enabled.value ? h('section', { class: 'settings-card foundation-reference-card', 'data-testid': 'mobile-sync-review' }, [
    h('div', { class: 'card-header foundation-connect-head' }, [h('h3', {}, `手机同步待处理 · ${items.value.length} 条`), button('刷新', load, true)]),
    h('div', { class: 'card-body foundation-connect-body' }, [
      h('p', {}, '无冲突资料自动保存；以下原稿保留在手机和主电脑，确认后手机会自动获取处理结果。'),
      message.value ? h('p', { role: 'status', class: 'foundation-setting-message' }, message.value) : null,
      ...items.value.map(entry => h('article', { key: entry.operation.operationId, style: { border: '1px solid #cfdae2', borderRadius: '12px', padding: '16px', marginBottom: '14px' } }, [
        h('strong', {}, `${entry.label} · ${entry.current?.values?.name || entry.operation.changes.name || entry.current?.values?.summary || entry.operation.changes.summary || '待核对记录'}`),
        h('p', {}, entry.receipt.error),
        h('div', { style: { overflowX: 'auto' } }, [h('table', { class: 'foundation-connect-table', style: { minWidth: '600px' } }, [
          h('thead', {}, [h('tr', {}, ['资料项目', '修改前', '电脑当前', '手机修改', '采用手机'].map(v => h('th', {}, v)))]),
          h('tbody', {}, Object.entries(entry.operation.changes).map(([key, value]) => h('tr', { key }, [
            h('td', {}, entry.fields.find(f => f.key === key)?.label || '历史字段'), h('td', {}, text(entry.operation.baseValues[key])),
            h('td', {}, entry.current ? text(entry.current.values[key]) : '电脑已无此记录'), h('td', {}, text(value)),
            h('td', {}, [h('input', { type: 'checkbox', 'aria-label': '采用手机' + (entry.fields.find(f => f.key === key)?.label || '字段'), checked: !!selected.value[entry.operation.operationId + ':' + key], disabled: entry.receipt.status === 'blocked', onChange: e => { selected.value = { ...selected.value, [entry.operation.operationId + ':' + key]: e.target.checked }; } })]),
          ]))),
        ])]),
        h('div', { class: 'foundation-connect-actions', style: { marginTop: '12px' } }, [button('保留电脑内容', () => resolve(entry, 'computer'), true),
          entry.receipt.status === 'conflict' ? button('采用手机修改', () => resolve(entry, 'phone')) : null,
          entry.receipt.status === 'conflict' ? button('保存勾选字段', () => resolve(entry, 'fields'), true) : null]),
      ])),
      !items.value.length ? h('p', {}, '暂无需要处理的同步修改。') : null,
      h('h4', {}, '已配对手机'),
      ...devices.value.map(device => h('div', { key: device.id, class: 'foundation-connect-actions' }, [
        h('span', {}, `${device.userName || '已配对手机'}${device.phone ? ' · ' + device.phone : ''} · ${device.pairedAt ? new Date(device.pairedAt).toLocaleString('zh-CN') : '历史设备'} · ${device.revoked ? '已解除' : '已绑定'}`),
        device.revoked ? null : button('解除绑定', () => revoke(device), true),
      ])),
    ]),
  ]) : null;
} };
