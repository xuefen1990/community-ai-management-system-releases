import { createElementVNode as h, createVNode, ref, onMounted, onBeforeUnmount, useOverviewStore } from './vendor/assets/foundation-runtime.mjs';
import { CertificateArchivePage, readDesktopBusiness } from './certificate-archive.mjs';

const permissionForSource = {
  '/people': 'personnel', '/village-groups': 'personnel', '/special-categories': 'personnel',
  '/land-parcels': 'land', '/service-records': 'visit', '/duty/plans': 'work', '/duty/people': 'work',
};
const extraMetrics = [
  ['party', '党员', '人', 'party', '/party'], ['duty', '村务值班计划', '份', 'work', '/village-duty'],
  ['work', '工作事项', '项', 'work', '/work'], ['funds', '资金发放项目', '项', 'funds', '/funds'],
];
const shortcutPermissions = {
  'quick-add-person': ['personnel', 'create'], 'quick-supplement-person': ['personnel', 'update'],
  'quick-add-land': ['land', 'create'], 'quick-add-finance': ['finance', 'create'],
  'quick-add-visit': ['visit', 'create'], 'quick-add-work': ['visit', 'create'],
  'quick-cert': ['certificate', 'view'], 'quick-duty': ['work', 'view'],
};
const has = (account, module, action = 'view') => account?.permissions?.[module]?.includes('view') && account.permissions[module].includes(action);
const canSearchCertificates = account => account && (account.role !== 'member' || has(account, 'archive') || has(account, 'certificate'));
const state = ref({ ready: false, member: false, account: null, summary: null });

export const memberWorkbench = {
  get current() { return state.value; },
  allows(module, action = 'view') {
    return state.value.ready && (!state.value.member || (module !== 'finance' && Boolean(has(state.value.account, module, action))));
  },
};

function summaryForWorkbench({ counts }) {
  return { overview: { totalActivePeople: counts.residents, totalHouseholds: counts.households,
    totalLandCount: counts.land, totalDocs: counts.documents, monthCertCount: counts.certificates } };
}

export function installMemberWorkbench(router) {
  const overview = useOverviewStore();
  let generation = 0;
  const clear = () => {
    generation++;
    state.value = { ready: false, member: state.value.member, account: null, summary: null };
    overview.data = null;
    overview.invalidate();
  };
  window.addEventListener('product-auth-required', clear);

  window.communityLoadWorkbench = async (paths, read) => {
    const ticket = ++generation;
    const status = await window.api.getLocalAuthStatus?.();
    if (ticket !== generation) throw new Error('账号已切换，请重新加载工作台');
    const account = status?.account;
    const member = status?.mode === 'standalone' && account?.role === 'member';
    if (status?.authenticated === false) { clear(); throw new Error('请先登录账号'); }
    if (!member) {
      const rows = await Promise.all(paths.map(read));
      if (ticket !== generation) throw new Error('账号已切换，请重新加载工作台');
      state.value = { ready: true, member: false, account: null, summary: null };
      return rows;
    }
    if (state.value.account?.id !== account.id || state.value.account?.mainAccountId !== account.mainAccountId) {
      state.value = { ready: true, member: true, account, summary: null };
      overview.data = null;
    } else {
      state.value = { ...state.value, account };
    }

    const aggregate = readDesktopBusiness('/dashboard/member-overview');
    const permitted = path => {
      const module = permissionForSource[path.split('?')[0]];
      return module && has(account, module);
    };
    const [summary, rows] = await Promise.all([aggregate, Promise.all(paths.map(path =>
      path === '/dashboard/overview' ? aggregate.then(summaryForWorkbench) : permitted(path) ? read(path) : { items: [] }))]);
    if (ticket !== generation) throw new Error('账号已切换，请重新加载工作台');
    state.value = { ready: true, member: true, account, summary };
    return rows;
  };
  window.communityWorkbenchCan = (module, action) => memberWorkbench.allows(module, action);
  window.communityWorkbenchVisitCount = () => state.value.summary?.counts.visits ?? 0;
  window.communityWorkbenchDutyCount = () => state.value.summary?.counts.duty ?? 0;
  window.communityWorkbenchQuickActions = actions => actions.filter(action => {
    const permission = shortcutPermissions[action.testId];
    return state.value.ready && (!state.value.member || permission && memberWorkbench.allows(...permission));
  });
  window.communityWorkbenchArchiveTarget = () => {
    if (!state.value.ready) return '';
    if (!state.value.member || memberWorkbench.allows('archive')) return '/documents';
    if (canSearchCertificates(state.value.account)) return '/certificate-archive';
    return memberWorkbench.allows('personnel') ? '/personnel' : '';
  };
  window.communityWorkbenchMemberDetails = {
    setup() {
      let timer, unsubscribe;
      const refresh = () => { if (state.value.member && !overview.loading) void overview.refresh().catch(() => {}); };
      onMounted(() => {
        timer = setInterval(refresh, 60000);
        window.addEventListener('focus', refresh);
        unsubscribe = window.api.onUnitWorkspaceChanged?.(refresh);
      });
      onBeforeUnmount(() => { clearInterval(timer); unsubscribe?.(); window.removeEventListener('focus', refresh); });
      return () => state.value.summary ? h('div', { class: 'community-member-workbench-totals' }, extraMetrics.map(([key, label, unit, module, route]) => {
        const allowed = memberWorkbench.allows(module);
        return h(allowed ? 'button' : 'span', { key, class: ['community-member-workbench-total', allowed && 'btn btn-outline'],
          type: allowed ? 'button' : undefined, onClick: allowed ? () => router.push(route) : undefined }, [
          h('span', {}, globalThis.CommunityWorkModeUi?.text(label) ?? label), h('strong', {}, `${state.value.summary.counts[key]} ${unit}`),
        ]);
      })) : null;
    },
  };

  router.addRoute({ path: '/certificate-archive', name: 'desktop-certificate-archive', meta: { requiresAuth: true },
    beforeEnter: async () => {
      const status = await window.api.getLocalAuthStatus();
      return status?.authenticated && status.mode === 'standalone' && canSearchCertificates(status.account) ? true : '/overview';
    }, component: CertificateArchivePage });
  const documents = router.getRoutes().find(route => route.name === 'documents');
  const original = documents?.components?.default;
  if (!original) return;
  const replacement = { setup() {
    const status = ref(null), error = ref('');
    let mounted = true;
    onMounted(async () => {
      try { const result = await window.api.getLocalAuthStatus(); if (mounted) status.value = result; }
      catch (cause) { if (mounted) error.value = cause.message; }
    });
    onBeforeUnmount(() => { mounted = false; });
    return () => {
      if (error.value) return h('p', { role: 'alert' }, error.value);
      if (!status.value) return h('p', { role: 'status' }, '正在加载…');
      if (status.value.mode === 'standalone' && canSearchCertificates(status.value.account)) return h('div', { class: 'community-documents-archive' }, [
        h('button', { type: 'button', class: 'btn btn-outline', onClick: () => router.push('/certificate-archive') }, '查询归档证明'),
        createVNode(original),
      ]);
      return createVNode(original);
    };
  } };
  router.addRoute({ path: documents.path, name: documents.name, meta: documents.meta, component: replacement });
  void router.isReady().then(() => {
    const current = router.currentRoute.value;
    if (current.path === documents.path && current.matched.at(-1)?.components?.default !== replacement) return router.replace(current.fullPath);
  });
}
