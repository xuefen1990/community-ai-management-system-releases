import { createElementVNode as h, ref, onMounted, onBeforeUnmount, useAuthStore } from './vendor/assets/foundation-runtime.mjs';
import { loadScript } from './extensions.mjs';

export const AccessManagementPanel = { props: { cadre: Object }, setup(props) {
  const state = ref('loading');
  const auth = useAuthStore();
  let host, disposed = false;
  const load = async () => {
    state.value = 'loading';
    try {
      const status = await window.api.getLocalAuthStatus();
      if (disposed) return;
      if (status?.developmentPreview) { state.value = 'preview'; return; }
      if (!status?.authenticated) { state.value = 'login'; return; }
      if (!['unit_admin', 'main_account', 'admin', 'platform_admin'].includes(status.account?.role)) { state.value = 'restricted'; return; }
      await loadScript('js/unit-member-management-ui.js');
      if (disposed) return;
      state.value = 'ready';
      await window.unitMemberManagement.open(status, { mount: host, prefill: props.cadre || null });
    } catch { if (!disposed) state.value = 'error'; }
  };
  onMounted(load);
  onBeforeUnmount(() => {
    disposed = true;
    if (host?.querySelector('#unitMemberManagementPage')) window.unitMemberManagement?.close();
  });
  const notice = () => {
    const messages = {
      loading: '正在读取成员与权限…',
      preview: '当前为开发预览。请使用主账号登录后管理成员和权限。',
      login: '请先登录主账号，再管理成员和权限。',
      restricted: '只有主账号可以新增成员和分配权限。',
      error: '暂时无法读取成员与权限，请重试。',
    };
    if (state.value === 'ready') return null;
    return h('div', { class: 'foundation-settings-panel' }, [
      h('h3', {}, '成员与权限'),
      h('p', { role: state.value === 'error' ? 'alert' : 'status' }, messages[state.value]),
      state.value === 'preview' || state.value === 'login' ? h('button', { type: 'button', class: 'btn btn-outline', onClick: async () => {
        try { await auth.logout(); } catch { state.value = 'error'; }
      } }, state.value === 'preview' ? '退出预览并登录' : '返回登录') : null,
      state.value === 'error' ? h('button', { type: 'button', class: 'btn btn-outline', onClick: load }, '重试') : null,
    ]);
  };
  return () => h('section', { class: 'foundation-access-section', 'data-testid': 'community-access-management' }, [
    notice(),
    h('div', { class: 'foundation-access-host', ref: element => { host = element; } }),
  ]);
} };
