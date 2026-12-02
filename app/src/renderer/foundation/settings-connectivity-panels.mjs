import { createElementVNode as h, createVNode as component, ref, onMounted, onBeforeUnmount, useDialogStore, useOverviewStore, router } from './vendor/assets/foundation-runtime.mjs';
import { createMobileInterop } from './mobile-interop.mjs';
import { applyResidentToCadre, createCadre, deleteCadre as removeCadreRecord, readCadreRoster, searchCadreResidents } from './mobile-cadre-roster.mjs';
import { loadScript } from './extensions.mjs';
import { autoConnectHost } from './workspace-connection.mjs';
import { MobileSyncReview } from './mobile-sync-review.mjs';

const action = (label, onClick, { secondary = false, disabled = false, testid } = {}) => h('button', {
  type: 'button', class: `btn ${secondary ? 'btn-outline' : 'btn-primary'}`,
  disabled, onClick, 'data-testid': testid,
}, label);
const notice = (text, error = false) => text ? h('p', {
  class: `foundation-setting-message${error ? ' is-error' : ''}`,
  role: error ? 'alert' : 'status',
}, text) : null;
const formatDate = value => value ? new Date(value).toLocaleString('zh-CN') : '—';
const formatSize = bytes => Number(bytes || 0) < 1024 * 1024
  ? `${Math.max(1, Math.round(Number(bytes || 0) / 1024))} KB`
  : `${(Number(bytes || 0) / 1024 / 1024).toFixed(1)} MB`;

async function copyText(value) {
  if (!value) throw new Error('当前没有可复制的地址');
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return; } catch { /* Use the selection fallback. */ }
  }
  const input = document.createElement('textarea');
  input.value = value; input.style.position = 'fixed'; input.style.opacity = '0';
  document.body.appendChild(input); input.select();
  const copied = document.execCommand('copy'); input.remove();
  if (!copied) throw new Error('无法自动复制，请选中地址手动复制');
}

const MobilePairingCard = { setup() {
  const available = ref(false), loading = ref(true), busy = ref(false);
  const eligible = ref(false), failed = ref(false), pair = ref(null), feedback = ref(null);
  let timer, disposed = false, workspaceId;

  const refresh = async () => {
    try {
      const [info, status] = await Promise.all([window.api.getLanShareInfo(), window.api.getLocalAuthStatus()]);
      if (disposed) return;
      const account = status?.account;
      eligible.value = ['main_account', 'unit_admin'].includes(account?.role)
        && Boolean(account?.id) && String(account.id) === String(info?.ownerId);
      workspaceId = info?.mobile?.workspaceId;
      available.value = eligible.value && Boolean(workspaceId);
      failed.value = false;
    } catch {
      if (disposed) return;
      available.value = false;
      failed.value = true;
    } finally { if (!disposed) loading.value = false; }
    if (pair.value && (!available.value || pair.value.expiresAt <= Date.now()
      || pair.value.data?.workspaceId !== workspaceId)) {
      pair.value = null;
      feedback.value = null;
    }
  };
  const createPair = async () => {
    if (!available.value || busy.value) return;
    busy.value = true;
    feedback.value = null;
    try {
      const next = await window.api.updateLanShareConfig({ action: 'mobile-pairing' });
      if (!disposed && available.value && next.data?.workspaceId === workspaceId) pair.value = next;
    } catch {
      if (!disposed) feedback.value = { text: '暂时无法生成配对码，请重试。', error: true };
    } finally { if (!disposed) busy.value = false; }
  };
  const copyComputerCode = async () => {
    if (!pair.value || pair.value.expiresAt <= Date.now()) {
      pair.value = null;
      feedback.value = { text: '配对码已过期，请重新生成。', error: true };
      return;
    }
    try {
      await copyText(pair.value?.payload);
      feedback.value = { text: '主电脑配对码已复制。' };
    } catch { feedback.value = { text: '复制失败，请重试。', error: true }; }
  };
  onMounted(() => { void refresh(); timer = setInterval(refresh, 10000); });
  onBeforeUnmount(() => { disposed = true; clearInterval(timer); });
  return () => h('section', { class: 'settings-card foundation-reference-card settings-pairing-card', 'data-testid': 'community-mobile-pairing' }, [
    h('div', { class: 'card-header foundation-connect-head' }, [
      h('div', {}, [h('h3', { tabindex: -1 }, '手机配对'), h('p', {}, '安卓应用和微信小程序使用同一配对二维码，有效期 5 分钟。')]),
      available.value ? action(busy.value ? '生成中…' : pair.value ? '刷新二维码' : '生成配对二维码', createPair, { disabled: busy.value, testid: 'mobile-pairing-create' }) : null,
      failed.value ? action('重试', refresh, { secondary: true }) : null,
    ]),
    h('div', { class: 'card-body foundation-connect-body' }, [
      pair.value ? h('div', { class: 'settings-pairing-preview', 'data-testid': 'mobile-pairing-code' }, [
        h('img', { src: pair.value.qrDataUrl, alt: '安卓应用与微信小程序五分钟配对二维码', width: 280, height: 280 }),
        h('div', {}, [
          h('p', {}, `有效至 ${new Date(pair.value.expiresAt).toLocaleTimeString('zh-CN')}`),
          h('p', {}, '手机扫码连接主电脑，同一局域网内同步'),
          pair.value.data?.accountMode === 'standalone' && pair.value.payload
            ? action('复制主电脑配对码', copyComputerCode, { secondary: true }) : null,
        ]),
      ]) : h('p', { role: 'status' }, loading.value ? '正在读取配对状态…'
        : failed.value ? '暂时无法读取配对状态。'
          : available.value ? '手机和主电脑连接同一局域网后，生成二维码并扫码配对。'
            : eligible.value ? '请先在主电脑启用共享，再生成配对二维码。'
              : '请在启用共享的主电脑上，用主账号生成配对二维码。'),
      notice(feedback.value?.text, feedback.value?.error),
    ]),
  ]);
} };

export const MobileConnectivityPanel = { props: { onOpenAccess: Function }, setup(props) {
  const interop = createMobileInterop(window.api);
  const session = ref(null), selectedIp = ref(''), overview = ref(null);
  const busy = ref(false), message = ref(''), error = ref(false), received = ref(0), now = ref(Date.now());
  const roster = ref([]), members = ref([]), auth = ref(null), filter = ref(''), accountLookupFailed = ref(false);
  const addOpen = ref(false), form = ref({ name: '', phone: '', idCard: '', position: '', duty: '', personId: '' });
  const personMatches = ref([]), searchTerm = ref(''), searching = ref(false), searchMessage = ref(''), searchError = ref(false), saving = ref(false);
  const dialogs = useDialogStore();
  const overviewStore = useOverviewStore();
  let unsubscribe, timer, qrHost, searchTimer, searchSerial = 0;
  const canManage = () => ['unit_admin', 'main_account', 'admin', 'platform_admin'].includes(auth.value?.account?.role);
  const canReadMembers = () => canManage() && auth.value?.authenticated && !auth.value?.developmentPreview;
  const visibleCadres = () => roster.value.filter(item => `${item.name} ${item.phone} ${item.position}`.toLocaleLowerCase().includes(filter.value.trim().toLocaleLowerCase()));
  const accountFor = cadre => members.value.find(member => member.phone === cadre.phone);
  const loadRosterAndAccounts = async () => {
    const [cadres, account] = await Promise.all([readCadreRoster(window.api), window.api.getLocalAuthStatus()]);
    roster.value = cadres; auth.value = account;
    members.value = []; accountLookupFailed.value = false;
    if (canReadMembers()) {
      try { members.value = (await window.api.listUnitMembers()).members || []; }
      catch { accountLookupFailed.value = true; }
    }
  };
  const searchPeople = keyword => {
    clearTimeout(searchTimer);
    const serial = ++searchSerial;
    personMatches.value = []; searchMessage.value = ''; searchError.value = false;
    if (!keyword.trim()) { searching.value = false; return; }
    searching.value = true;
    searchTimer = setTimeout(async () => {
      try {
        const matches = await searchCadreResidents(window.api, keyword);
        if (serial === searchSerial) {
          personMatches.value = matches;
          if (!matches.length) searchMessage.value = '居民库中没有匹配记录。可继续手动录入姓名和手机号。';
        }
      } catch (cause) {
        if (serial === searchSerial) { searchMessage.value = cause.message || '居民档案检索失败'; searchError.value = true; }
      }
      finally { if (serial === searchSerial) searching.value = false; }
    }, 250);
  };
  const addCadre = async () => {
    if (saving.value) return;
    saving.value = true; error.value = false; message.value = '';
    try {
      roster.value = await createCadre(window.api, form.value);
      overviewStore.invalidate(); await overviewStore.load().catch(() => {});
      addOpen.value = false; personMatches.value = []; message.value = '干部已加入摸底名册';
    } catch (cause) { error.value = true; message.value = cause.message || '保存干部失败'; }
    finally { saving.value = false; }
  };
  const deleteCadre = async cadre => {
    if (!await dialogs.confirm(`将 ${cadre.name} 移出摸底干部名册？此操作不会停用其子账号。`, '移出干部')) return;
    try { roster.value = await removeCadreRecord(window.api, cadre); overviewStore.invalidate(); await overviewStore.load().catch(() => {}); message.value = '已移出干部名册'; error.value = false; }
    catch (cause) { message.value = cause.message || '移出失败'; error.value = true; }
  };
  const addresses = () => session.value?.addresses || [];
  const primary = () => addresses().find(item => item.ip === selectedIp.value) || addresses()[0];
  const active = () => !!(primary() && session.value?.expiresAt > now.value);
  const drawQr = async () => {
    if (!qrHost || !active()) return;
    try {
      await loadScript('js/core/qrcode.min.js');
      if (!qrHost || !active()) return;
      qrHost.replaceChildren();
      new window.QRCode(qrHost, { text: primary().qrUrl, width: 150, height: 150, correctLevel: window.QRCode.CorrectLevel.M });
    } catch { /* The address remains copyable. */ }
  };
  const refresh = async () => {
    busy.value = true; message.value = ''; error.value = false;
    const [connection, counts, cadreData] = await Promise.allSettled([
      interop.getUploadSession(), window.api.businessRequest({ path: '/api/v3/dashboard/overview' }), loadRosterAndAccounts(),
    ]);
    if (connection.status === 'fulfilled') {
      session.value = connection.value;
      selectedIp.value = addresses()[0]?.ip || '';
      await Promise.resolve();
      void drawQr();
    } else {
      session.value = null; message.value = connection.reason?.message || '手机上传服务不可用'; error.value = true;
    }
    if (counts.status === 'fulfilled' && counts.value?.ok) overview.value = counts.value.data?.overview || null;
    if (cadreData.status === 'rejected') { message.value = cadreData.reason?.message || '干部名册读取失败'; error.value = true; }
    busy.value = false; now.value = Date.now();
  };
  const copyAddress = async () => {
    try { await copyText(primary()?.url); message.value = '手机上传地址已复制'; error.value = false; }
    catch (cause) { message.value = cause.message; error.value = true; }
  };
  onMounted(() => {
    void refresh();
    unsubscribe = interop.onFileReceived(() => { received.value += 1; message.value = '文件已传到电脑，请核对并归档'; error.value = false; });
    timer = setInterval(() => { now.value = Date.now(); }, 15000);
  });
  onBeforeUnmount(() => { unsubscribe?.(); clearInterval(timer); clearTimeout(searchTimer); });
  const metric = (label, value) => h('div', { class: 'foundation-connect-kpi' }, [h('strong', {}, value), h('span', {}, label)]);
  const rule = (title, description) => h('div', { class: 'foundation-connect-rule' }, [h('strong', {}, title), h('p', {}, description)]);
  return () => h('div', { class: 'settings-panel foundation-connect-page', 'data-testid': 'community-mobile-settings' }, [
    component(MobilePairingCard),
    component(MobileSyncReview),
    h('section', { class: 'settings-card foundation-reference-card' }, [
      h('div', { class: 'card-header foundation-connect-head' }, [
        h('div', {}, [h('h3', {}, '干部名册与文件上传')]),
        h('div', { class: 'foundation-connect-head-actions' }, [
          action('返回手机配对', () => document.querySelector('[data-testid="community-mobile-pairing"] h3')?.focus(), { secondary: true, testid: 'community-mobile-sync-entry' }),
          h('span', { class: `foundation-connect-status${active() ? ' is-running' : ''}` }, active() ? '● 手机上传服务运行中' : '● 手机上传服务未就绪'),
          action('复制局域网地址', copyAddress, { secondary: true, disabled: !active(), testid: 'community-mobile-copy' }),
          action(busy.value ? '刷新中…' : '刷新连接', refresh, { secondary: true, disabled: busy.value, testid: 'community-mobile-refresh' }),
        ]),
      ]),
      h('div', { class: 'card-body foundation-connect-body' }, [
        h('div', { class: 'foundation-connect-benchmark' }, [
          h('div', { class: 'foundation-connect-benchmark-main' }, [
            h('div', { class: 'foundation-connect-eyebrow' }, '当前电脑大盘权威底册基准'),
            h('div', { class: 'foundation-connect-metrics' }, [
              metric('在册人员', overview.value ? Number(overview.value.totalActivePeople || 0).toLocaleString('zh-CN') : '—'),
              metric('土地地块', overview.value ? Number(overview.value.totalLandCount || 0).toLocaleString('zh-CN') : '—'),
            ]),
          ]),
          h('div', { class: 'foundation-connect-benchmark-side' }, [
            h('div', { class: 'foundation-connect-eyebrow' }, '局域网连接与设备授权'),
            h('p', {}, `手机上传简短地址：${active() ? primary().url : '未就绪'}`),
            h('p', {}, `干部名册：${roster.value.length} 人 · ${!canReadMembers() ? '请登录主账号查看授权' : accountLookupFailed.value ? '子账号状态暂不可查' : `已开通子账号：${roster.value.filter(item => accountFor(item)).length} 人`}`),
          ]),
        ]),
        h('div', { class: 'foundation-connect-toolbar' }, [
          h('div', { class: 'foundation-connect-toolbar__search' }, [h('input', { type: 'search', value: filter.value, placeholder: '搜索干部姓名 / 电话 / 职务…', onInput: event => { filter.value = event.target.value; }, 'aria-label': '搜索摸底干部' }), h('span', {}, `共 ${roster.value.length} 位下乡摸底干部`)]),
          h('div', { class: 'foundation-connect-actions' }, [
            canManage() ? action('＋ 新增干部 / 从人员档案关联', () => { form.value = { name: '', phone: '', idCard: '', position: '', duty: '', personId: '' }; searchTerm.value = ''; personMatches.value = []; searchMessage.value = ''; searchError.value = false; addOpen.value = true; }, { testid: 'community-cadre-add' }) : null,
            action('刷新对账台', refresh, { secondary: true, disabled: busy.value }),
          ]),
        ]),
        h('div', { class: 'foundation-connect-table-wrap' }, [h('table', { class: 'foundation-connect-table' }, [
          h('thead', {}, [h('tr', {}, ['干部姓名', '联系电话', '账号授权', '协同操作'].map(label => h('th', {}, label)))]),
          h('tbody', {}, visibleCadres().length ? visibleCadres().map(cadre => h('tr', { key: cadre.id }, [
            h('td', {}, [h('strong', {}, cadre.name), h('small', {}, cadre.position || '摸底干部')]),
            h('td', {}, cadre.phone || '未填写'),
            h('td', {}, [h('span', { class: `foundation-connect-account-badge${accountFor(cadre) ? ' is-linked' : ''}` }, !canReadMembers() ? '请用主账号查看' : accountLookupFailed.value ? '账号状态暂不可查' : accountFor(cadre) ? '子账号已开通' : '未开通子账号')]),
            h('td', {}, [canManage() ? action(!canReadMembers() || accountLookupFailed.value || accountFor(cadre) ? '账号授权' : '开通子账号', () => props.onOpenAccess?.(cadre), { secondary: true }) : null,
              canManage() ? action('移出', () => { void deleteCadre(cadre); }, { secondary: true }) : null]),
          ])) : [h('tr', {}, [h('td', { colspan: 4, class: 'foundation-connect-empty' }, filter.value ? '没有符合搜索条件的干部。' : '暂无摸底干部，点击“新增干部”从人员档案关联或手动录入。')])]),
        ])]),
        h('div', { class: 'foundation-connect-rules' }, [
          rule('局域网文件传送', '手机与电脑连接同一局域网，上传链接只对当前账号有效，15 分钟后失效。'),
          rule('名册与授权', '这里管理干部名册和账号授权。已绑定设备、待处理修改及冲突请查看上方同步管理区。'),
        ]),
      ]),
    ]),
    h('section', { class: 'settings-card foundation-reference-card' }, [
      h('div', { class: 'card-header foundation-connect-head' }, [h('div', {}, [h('h3', {}, '手机扫码上传'), h('p', {}, '使用手机浏览器打开二维码或局域网地址，上传照片和文件。')])]),
      h('div', { class: 'card-body foundation-connect-body' }, [
        active() ? h('div', { class: 'foundation-mobile-connection' }, [
          h('div', { class: 'foundation-mobile-qr', role: 'img', 'aria-label': '手机上传地址二维码', ref: element => { qrHost = element; if (element) void drawQr(); } }),
          h('div', { class: 'foundation-mobile-connection__details' }, [
            addresses().length > 1 ? h('label', { class: 'foundation-setting-field' }, [h('span', {}, '选择电脑所在网络'), h('select', { value: selectedIp.value, onChange: event => { selectedIp.value = event.target.value; void drawQr(); } }, addresses().map(item => h('option', { value: item.ip }, item.ip)))]) : null,
            h('label', { class: 'foundation-setting-field' }, [h('span', {}, '手机上传简短地址'), h('input', { type: 'text', readonly: true, value: primary().url, 'data-testid': 'community-mobile-url', onFocus: event => event.target.select() })]),
            h('p', {}, `有效期至 ${new Date(session.value.expiresAt).toLocaleTimeString('zh-CN')} · 本次页面已接收 ${received.value} 个文件`),
          ]),
        ]) : h('p', {}, '连接尚未就绪，刷新连接后查看上传二维码。'),
        notice(message.value, error.value),
      ]),
    ]),
    addOpen.value ? h('div', { class: 'foundation-cadre-modal-backdrop', role: 'presentation', onClick: event => { if (event.target === event.currentTarget) addOpen.value = false; } }, [
      h('section', { class: 'foundation-cadre-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': (globalThis.CommunityWorkModeUi?.text("新增干部 / 从全村人员档案关联")??"新增干部 / 从全村人员档案关联") }, [
        h('header', {}, [h('h3', {}, (globalThis.CommunityWorkModeUi?.text("新增干部 / 从全村人员档案关联")??"新增干部 / 从全村人员档案关联")), action('关闭', () => { addOpen.value = false; }, { secondary: true })]),
        h('div', { class: 'foundation-cadre-modal__body' }, [
          h('label', {}, [h('span', {}, (globalThis.CommunityWorkModeUi?.text("姓名 / 全村档案关联 *")??"姓名 / 全村档案关联 *")), h('input', { type: 'search', value: searchTerm.value, placeholder: (globalThis.CommunityWorkModeUi?.text("输入姓名、手机号或身份证号检索居民…")??"输入姓名、手机号或身份证号检索居民…"), onInput: event => { const term = event.target.value; searchTerm.value = term; form.value = { ...form.value, name: /^\d{6,18}[Xx]?$/u.test(term.trim()) ? '' : term, phone: form.value.personId ? '' : form.value.phone, idCard: '', personId: '' }; searchPeople(term); }, 'data-testid': 'community-cadre-name', 'aria-controls': 'community-cadre-search-results' })]),
          searching.value ? h('small', { role: 'status' }, (globalThis.CommunityWorkModeUi?.text("正在搜索居民档案…")??"正在搜索居民档案…")) : null,
          personMatches.value.length ? h('div', { id: 'community-cadre-search-results', class: 'foundation-cadre-matches', role: 'listbox', 'aria-label': (globalThis.CommunityWorkModeUi?.text("居民档案匹配结果")??"居民档案匹配结果") }, personMatches.value.map(person => h('button', { type: 'button', role: 'option', onClick: () => { clearTimeout(searchTimer); searchSerial += 1; form.value = applyResidentToCadre(form.value, person); searchTerm.value = form.value.name; personMatches.value = []; searchMessage.value = ''; searching.value = false; } }, `${person.name} · ${person.phone || '无电话'} · ${person.idCard || person.id_card || '无身份证号'}`))) : null,
          !searching.value && searchMessage.value ? h('small', { class: searchError.value ? 'foundation-cadre-search-error' : '', role: searchError.value ? 'alert' : 'status' }, searchMessage.value) : null,
          form.value.personId ? h('small', { class: 'foundation-cadre-linked', role: 'status' }, (globalThis.CommunityWorkModeUi?.text("已关联居民档案；姓名、电话和身份证号已带入。")??"已关联居民档案；姓名、电话和身份证号已带入。")) : null,
          h('label', {}, [h('span', {}, '联系电话（手机号）'), h('input', { type: 'tel', value: form.value.phone, placeholder: '输入干部联系电话…', onInput: event => { form.value = { ...form.value, phone: event.target.value }; } })]),
          h('label', {}, [h('span', {}, (globalThis.CommunityWorkModeUi?.text("身份证号（从居民档案带入）")??"身份证号（从居民档案带入）")), h('input', { type: 'text', value: form.value.idCard, placeholder: (globalThis.CommunityWorkModeUi?.text("选中居民档案后自动带入")??"选中居民档案后自动带入"), readonly: true, 'data-testid': 'community-cadre-id-card' })]),
          h('label', {}, [h('span', {}, '职位 / 角色分工'), h('input', { type: 'text', value: form.value.position, placeholder: (globalThis.CommunityWorkModeUi?.text("如：村党支部书记 / 村委委员 / 网格员…")??"如：村党支部书记 / 村委委员 / 网格员…"), onInput: event => { form.value = { ...form.value, position: event.target.value }; } })]),
          h('label', {}, [h('span', {}, '负责内容（选填）'), h('input', { type: 'text', value: form.value.duty, placeholder: '如：走访摸底、党建综治、低保民政…', onInput: event => { form.value = { ...form.value, duty: event.target.value }; } })]),
          error.value ? notice(message.value, true) : null,
        ]),
        h('footer', {}, [action('取消', () => { addOpen.value = false; }, { secondary: true }), action(saving.value ? '保存中…' : '确认并加入摸底名册', addCadre, { disabled: saving.value, testid: 'community-cadre-save' })]),
      ]),
    ]) : null,
  ]);
} };

export const LanSharingPanel = { props: { autoScan: Boolean }, setup(props) {
  const info = ref(null), message = ref(''), error = ref(false), ip = ref(''), busy = ref(false), account = ref(null), hosts = ref([]), standalone = ref(false);
  const computerPair = ref(null), pairIp = ref('');
  const desktopReleases = ref([]), updateBusy = ref(false), updateMessage = ref(''), updateError = ref(false);
  let refreshTimer, expiryTimer, disposed = false;
  const canManage = () => ['unit_admin', 'main_account', 'admin', 'platform_admin'].includes(account.value?.role);
  const canPairComputer = () => standalone.value && info.value?.enabled && ['unit_admin', 'main_account'].includes(account.value?.role)
    && String(account.value.id) === String(info.value.ownerId);
  const manageDesktopUpdates = async (importPackage = false) => {
    if (!canPairComputer() || updateBusy.value) return;
    updateBusy.value = true; updateMessage.value = ''; updateError.value = false;
    try {
      const result = await window.api.updateLanShareConfig({ action: importPackage ? 'desktop-update-import' : 'desktop-updates' });
      if (disposed || !canPairComputer() || result.canceled) return;
      desktopReleases.value = result.releases;
      if (importPackage) updateMessage.value = '更新包已导入，成员电脑现在可以检查更新。';
    } catch (cause) { if (!disposed) { updateMessage.value = cause.message; updateError.value = true; } }
    finally { updateBusy.value = false; }
  };
  const copyIp = async address => { try { await copyText(address); message.value = `${address} 已复制`; error.value = false; } catch (cause) { message.value = cause.message; error.value = true; } };
  const refresh = async () => {
    try {
      const [currentInfo, status] = await Promise.all([window.api.getLanShareInfo(), window.api.getLocalAuthStatus()]);
      if (disposed) return;
      info.value = currentInfo;
      account.value = status?.account;
      standalone.value = status?.mode === 'standalone';
      if (!canPairComputer()) { computerPair.value = null; desktopReleases.value = []; }
      else if (!updateBusy.value && !desktopReleases.value.length && !updateMessage.value) void manageDesktopUpdates();
      if (!ip.value && info.value?.connection?.baseUrl) ip.value = new URL(info.value.connection.baseUrl).hostname;
    } catch { message.value = '暂时无法读取局域网共享状态。'; error.value = true; }
  };
  const generateComputerCode = async () => {
    if (!canPairComputer() || busy.value) return;
    busy.value = true; error.value = false; message.value = '';
    try {
      const result = await window.api.updateLanShareConfig({ action: 'desktop-pairing', ip: pairIp.value || info.value.ips?.[0] });
      if (disposed || !canPairComputer()) return;
      computerPair.value = result;
      clearTimeout(expiryTimer);
      expiryTimer = setTimeout(() => { computerPair.value = null; message.value = '电脑配对码已过期，请重新生成。'; }, Math.max(0, result.expiresAt - Date.now()));
    } catch (cause) { error.value = true; message.value = cause.message || '无法生成电脑配对码'; }
    finally { busy.value = false; }
  };
  const copyComputerCode = async () => {
    try {
      if (!(computerPair.value?.expiresAt > Date.now())) throw new Error('电脑配对码已过期，请重新生成');
      await copyText(computerPair.value.code);
      error.value = false; message.value = '电脑配对码已复制。';
    } catch (cause) { error.value = true; message.value = cause.message; }
  };
  const run = async (action, success) => {
    if (busy.value) return;
    busy.value = true; message.value = ''; error.value = false;
    try {
      await window.api.updateLanShareConfig({ action, ip: ip.value.trim() });
      message.value = success;
      await refresh();
      if (action === 'connect' || action === 'check' && props.autoScan && info.value?.connection?.status === 'online') {
        await router.replace('/overview');
        window.location.reload();
      }
    } catch (cause) { message.value = cause.message || '操作失败'; error.value = true; }
    finally { busy.value = false; }
  };
  const scan = async () => {
    if (busy.value) return;
    busy.value = true; error.value = false; message.value = ''; hosts.value = [];
    try {
      const result = await window.api.updateLanShareConfig({ action: 'scan' });
      hosts.value = result.hosts || [];
      const automatic = props.autoScan && autoConnectHost(hosts.value, info.value?.connection?.baseUrl);
      if (automatic) {
        message.value = `已找到属于当前账号的主电脑 ${automatic.ip}，正在连接…`;
        await window.api.updateLanShareConfig({ action: 'connect', ip: automatic.ip });
        await router.replace('/overview');
        window.location.reload();
        return;
      }
      message.value = hosts.value.length ? `发现 ${hosts.value.length} 台主电脑，请选择属于当前账号的设备。` : '未发现主电脑。请确认处于同一局域网，或在下方手动输入 IP。若本机从未启用共享，请由主账号先在本机设置。';
    } catch (cause) { message.value = cause.message || '扫描失败，请手动输入 IP'; error.value = true; }
    finally { busy.value = false; }
  };
  onMounted(async () => {
    await refresh();
    if (!disposed && props.autoScan && !info.value?.connection?.baseUrl) await scan();
    if (!disposed) refreshTimer = setInterval(refresh, 10000);
  });
  onBeforeUnmount(() => { disposed = true; clearInterval(refreshTimer); clearTimeout(expiryTimer); });
  return () => h('div', { class: 'settings-panel foundation-connect-page', 'data-testid': 'community-lan-settings' }, [
    h('section', { class: 'settings-card foundation-reference-card' }, [
      h('div', { class: 'card-header foundation-connect-head' }, [h('div', {}, [h('h3', {}, '局域网电脑共享'), !canManage() ? h('p', {}, '扫描或输入单位主电脑 IP，连接后即可使用主电脑上的业务数据。') : null]),
        h('span', { class: `foundation-connect-status${canManage() && info.value?.enabled || info.value?.connection?.status === 'online' ? ' is-running' : ''}` },
          account.value?.role === 'member' && info.value?.connection?.status === 'online' ? '● 主电脑在线'
            : canManage() && info.value?.enabled ? '● 共享服务运行中' : info.value?.connection?.status === 'local' ? '● 共享暂不可用'
            : info.value?.connection?.status === 'online' ? '● 主电脑在线'
              : info.value?.connection?.baseUrl ? '● 主电脑暂不可达' : canManage() ? '● 电脑共享未启用' : '● 尚未连接主电脑')]),
      h('div', { class: 'card-body foundation-connect-body' }, [
        h('div', { class: 'foundation-connect-benchmark foundation-lan-address' }, [
          h('div', {}, [h('div', { class: 'foundation-connect-eyebrow' }, canManage() ? '当前电脑 IP' : '主电脑局域网地址'),
            canManage() && info.value?.enabled && info.value?.ips?.length
              ? h('div', { class: 'foundation-lan-ip-list' }, info.value.ips.map(address =>
                info.value.ips.length === 1 ? h('strong', { key: address }, address)
                  : action(address, () => { void copyIp(address); }, { secondary: true })))
              : h('strong', {}, account.value?.role === 'member' && info.value?.connection?.baseUrl ? new URL(info.value.connection.baseUrl).hostname : canManage() ? '暂无可连接的局域网 IP' : '当前未提供电脑访问地址'),
            h('p', {}, info.value?.connection?.baseUrl && !canManage() && info.value?.connection?.status !== 'online'
              ? `${info.value.connection.reason || '无法连接主电脑'}。请确认主电脑开机、共享服务运行且处于同一局域网，或重新扫描。`
              : canManage() ? info.value?.sharingError || (info.value?.enabled
                ? standalone.value ? '业务资料保存在主电脑。其他电脑连接同一局域网后，可使用主电脑配对码登录。' : '其他电脑连接同一网络后，输入上方 IP 即可连接。'
                : '共享暂不可用，请检查本机网络或端口占用。')
                  : '请扫描同一局域网中的主电脑，或输入主电脑提供的 IP。')]),
          canManage() && (info.value?.ips?.length || 0) <= 1 ? action('复制 IP', () => { void copyIp(info.value?.ips?.[0]); }, { secondary: true, disabled: !info.value?.enabled || !info.value?.ips?.length }) : null,
        ]),
        !canManage() ? h('div', { class: 'foundation-connect-actions' }, [action(busy.value ? '扫描中…' : info.value?.connection?.baseUrl ? '重新扫描主电脑' : '扫描局域网主电脑', () => { void scan(); }, { secondary: true, disabled: busy.value, testid: 'community-lan-scan' })]) : null,
        hosts.value.length ? h('div', { class: 'foundation-lan-host-list', 'data-testid': 'community-lan-host-list' }, hosts.value.map(host =>
          h('div', { class: 'foundation-lan-host', key: host.ip }, [
            h('div', {}, [h('strong', {}, `${host.name} · ${host.ip}`), h('small', {}, host.matched ? '属于当前主账号 · 可连接' : host.reason || '无法连接')]),
            action('选择此电脑', () => { ip.value = host.ip; message.value = '已选中主电脑，请点击“连接并使用主电脑数据”。'; }, { secondary: true, disabled: !host.matched }),
          ]))) : null,
        !canManage() ? h('label', { class: 'foundation-setting-field' }, [h('span', {}, '手动输入主电脑 IP'),
          h('input', { type: 'text', inputmode: 'decimal', value: ip.value, placeholder: '例如 192.168.2.106',
            onInput: event => { ip.value = event.target.value; }, 'data-testid': 'community-lan-ip' })]) : null,
        !canManage() ? h('div', { class: 'foundation-connect-actions' }, [
          action(info.value?.connection?.baseUrl ? '重试连接' : '测试连接', () => { void run('check', '主电脑连接成功，账号归属已核对。'); }, { secondary: true, disabled: busy.value || !ip.value.trim() }),
          action('连接并使用主电脑数据', () => { void run('connect', '已连接主电脑'); }, { disabled: busy.value || !ip.value.trim(), testid: 'community-lan-connect' }),
        ]) : null,
        !canManage() && !standalone.value ? h('p', { class: 'foundation-lan-account-hint' }, '子账号首次连接这台主电脑时，需联网完成身份核对。') : null,
        canPairComputer() ? h('section', { class: 'foundation-computer-pairing', 'aria-label': '电脑配对' }, [
          h('h4', {}, '电脑配对'),
          h('p', { class: 'foundation-lan-account-hint' }, '两台电脑连入同一局域网。在另一台电脑的登录页选择「连接主电脑」，粘贴配对码后用成员账号登录。'),
          h('div', { class: 'foundation-connect-actions' }, [
            info.value.ips?.length > 1 ? h('select', { 'aria-label': '主电脑局域网地址', value: pairIp.value || info.value.ips[0],
              onChange: event => { pairIp.value = event.target.value; } }, info.value.ips.map(address => h('option', { value: address }, address))) : null,
            action(busy.value ? '处理中…' : computerPair.value ? '重新生成' : '生成电脑配对码', generateComputerCode, { disabled: busy.value, testid: 'desktop-pairing-create' }),
            computerPair.value ? action('复制配对码', copyComputerCode, { secondary: true }) : null,
          ]),
          computerPair.value ? h('p', {}, [h('code', { class: 'foundation-computer-code' }, computerPair.value.code), ` 有效至 ${new Date(computerPair.value.expiresAt).toLocaleTimeString('zh-CN')}`]) : null,
        ]) : null,
        canPairComputer() ? h('section', { class: 'foundation-computer-pairing', 'aria-label': '局域网更新' }, [
          h('h4', {}, '局域网更新'),
          h('p', { class: 'foundation-lan-account-hint' }, '选择更新清单。更新包与更新说明须与清单放在同一个文件夹。'),
          desktopReleases.value.length ? h('ul', {}, desktopReleases.value.map(item =>
            h('li', { key: item.platform }, `${item.platform === 'darwin-arm64' ? 'Mac ARM64' : 'Windows x64'} · ${item.version}`)))
            : h('p', { class: 'foundation-lan-account-hint' }, '当前还没有导入更新包。'),
          action(updateBusy.value ? '正在处理…' : '导入局域网更新包', () => { void manageDesktopUpdates(true); }, { disabled: updateBusy.value }),
          notice(updateMessage.value, updateError.value),
        ]) : null,
        notice(message.value, error.value),
      ]),
    ]),
  ]);
} };

export const BackupReferencePanel = { setup() {
  const directory = ref(''), rows = ref([]), busy = ref(false), message = ref(''), error = ref(false), remoteChild = ref(false);
  const dialogs = useDialogStore();
  const backupDir = () => `${directory.value}/foundation-backups`;
  const attachmentSummary = row => {
    const missing = row.manifest?.missingFiles?.length || 0;
    return `${row.manifest?.files?.length || 0} 个附件${missing ? ` · ${missing} 个附件缺失` : ''}`;
  };
  const run = async callback => {
    if (busy.value) return;
    busy.value = true; message.value = ''; error.value = false;
    try { await callback(); } catch (cause) { message.value = cause.message || '操作失败'; error.value = true; }
    finally { busy.value = false; }
  };
  const load = async () => {
    const [auth, lan] = await Promise.all([window.api.getLocalAuthStatus(), window.api.getLanShareInfo()]);
    remoteChild.value = Boolean(auth?.authenticated && lan?.connection?.baseUrl && !lan?.enabled);
    if (remoteChild.value) { directory.value = ''; rows.value = []; return; }
    const [path, listing] = await Promise.all([window.api.getDbDir(), window.api.listV3AutoBackups()]);
    directory.value = path; rows.value = listing?.backups || [];
  };
  const create = () => run(async () => {
    const result = await window.api.createV3Backup();
    if (!result?.success) throw new Error(result?.error || '备份失败');
    await load(); message.value = result.warning || `备份已完成，包含 ${result.filesCount || 0} 个附件。`;
  });
  const restore = row => run(async () => {
    if (!await dialogs.confirm(`恢复 ${formatDate(row.createdAt)} 的整库备份（${formatSize(row.sizeBytes)}，${attachmentSummary(row)}）。此后的业务修改会被替换，系统会先保存当前数据和附件。是否继续？`, '确认恢复整库')) return;
    const result = await window.api.restoreV3DbBackup({ relativePath: row.relativePath });
    if (!result?.success) throw new Error(result?.error || '恢复失败');
    message.value = result.warning || '恢复完成，正在重新载入页面。';
    setTimeout(() => location.reload(), 1000);
  });
  const openDirectory = value => run(async () => {
    const result = await window.api.openPath(value);
    if (result?.ok === false) throw new Error(result.error || '无法打开目录');
  });
  const copyDirectory = () => run(async () => { await copyText(directory.value); message.value = '数据目录已复制'; });
  const relocate = () => run(async () => {
    const result = await window.api.selectAndMigrateDataDir();
    if (result?.canceled) return;
    if (result?.ok !== true) throw new Error(result?.error || '搬迁失败');
    message.value = `已校验 ${result.files} 个文件，应用正在重启。原目录仍保留：${result.previous}${result.missingExternal?.length ? `；${result.missingExternal.length} 个历史附件原本已缺失` : ''}`;
  });
  onMounted(() => { void run(load); });
  return () => h('div', { class: 'settings-panel foundation-connect-page foundation-backup-page', 'data-testid': 'community-backup-panel' }, [
    h('section', { class: 'settings-card foundation-reference-card' }, [
      h('div', { class: 'card-header foundation-connect-head' }, [h('div', {}, [h('h3', {}, '🗄️ 本地数据备份与导出'), h('p', {}, remoteChild.value ? '业务数据保存在主电脑，请在主电脑上查看和备份。' : '查看本机数据位置，创建包含业务数据和关联附件的完整备份。')])]),
      h('div', { class: 'card-body foundation-connect-body' }, [
        remoteChild.value ? h('p', { class: 'foundation-backup-explain' }, '当前是连接主电脑的子电脑。本机不保存业务副本；完整备份和恢复请在主电脑操作。') : null,
        h('div', { class: 'foundation-backup-location' }, [
          h('span', {}, remoteChild.value ? '业务数据存储位置' : '当前数据存储位置'), h('strong', {}, remoteChild.value ? '单位主电脑' : directory.value || '读取中…'),
          action('复制路径', copyDirectory, { secondary: true, disabled: remoteChild.value || !directory.value }),
          remoteChild.value ? null : action(busy.value ? '搬迁中…' : '更改存储位置', relocate, { secondary: true, disabled: busy.value || !directory.value, testid: 'community-change-data-location' }),
        ]),
        remoteChild.value ? null : h('p', { class: 'foundation-backup-explain', role: 'status' }, rows.value.length
          ? `最近一次备份 ${formatDate(rows.value[0].createdAt)} · ${attachmentSummary(rows.value[0])}`
          : busy.value ? '正在读取备份记录…' : '尚无完整备份'),
        h('div', { class: 'foundation-connect-actions' }, [
          action('打开数据目录', () => openDirectory(directory.value), { secondary: true, disabled: remoteChild.value || busy.value || !directory.value }),
          action('打开备份目录', () => openDirectory(backupDir()), { secondary: true, disabled: remoteChild.value || busy.value || !directory.value }),
          action(busy.value ? '处理中…' : '立即完整备份', create, { disabled: remoteChild.value || busy.value, testid: 'community-backup-create' }),
        ]),
        notice(message.value, error.value),
      ]),
    ]),
    h('section', { class: 'settings-card foundation-reference-card' }, [
      h('div', { class: 'card-header foundation-connect-head' }, [h('div', {}, [h('h3', {}, '备份记录'), h('p', {}, '可打开备份目录，将备份另存到外部存储。')]), action('刷新备份列表', () => run(load), { secondary: true, disabled: remoteChild.value || busy.value })]),
      h('div', { class: 'card-body foundation-connect-body' }, [
        rows.value.length ? h('div', { class: 'foundation-backup-list' }, rows.value.map(row => h('article', { class: 'foundation-backup-record', key: row.relativePath }, [
          h('div', { class: 'foundation-backup-record-main' }, [h('div', {}, [h('span', { class: 'foundation-reference-badge' }, row.source === 'manual' ? '手动备份' : row.source === 'before-restore' ? '恢复前保护' : row.source === 'import' ? '导入前快照' : '其他快照'), h('strong', {}, formatDate(row.createdAt))]),
            h('p', {}, `${formatSize(row.sizeBytes)} · ${attachmentSummary(row)}`),
            h('code', {}, `${backupDir()}/${row.relativePath}`)]),
          action('恢复此备份', () => restore(row), { secondary: true, disabled: remoteChild.value || busy.value }),
        ]))) : h('p', { class: 'foundation-connect-empty' }, remoteChild.value ? '备份记录保存在主电脑，请到主电脑查看。' : busy.value ? '正在读取备份记录…' : '尚无完整备份，点击“立即完整备份”创建第一份。'),
      ]),
    ]),
  ]);
} };
