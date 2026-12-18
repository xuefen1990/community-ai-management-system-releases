// Invoked only by disposable Chrome/Electron fixtures with synthetic data.
import { foundation } from '../../src/renderer/foundation/bootstrap.mjs';

const menus = [
  ['工作台', '/overview'], ['数据统计', '/statistics'], ['居民档案', '/personnel'],
  ['房屋管理', '/community-housing'], ['物业管理','/property-management'], ['党员管理', '/party'],
  ['诉求与巡查', '/visits'], ['地图与社区边界','/village-map'], ['公文拟写', '/drafting'], ['会议记录','/meetings'],
  ['证明管理', '/certificate-workspace'], ['电子档案柜', '/documents'], ['资金发放中心', '/funds'],
  ['财务收支', '/finance'], ['土地承包确权', '/land'], ['社区值班', '/village-duty'],
  ['工作事项', '/work'], ['自定义台账', '/custom-modules'], ['AI 操作记录', '/assistant-records'], ['系统设置', '/settings'],
];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (value, message) => { if (!value) throw new Error(message); };
const visible = element => {
  if (!element?.getClientRects().length || getComputedStyle(element).visibility === 'hidden') return false;
  const rect = element.getBoundingClientRect();
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent), bounds = parent.getBoundingClientRect();
    if (/(hidden|clip|auto|scroll)/.test(style.overflowY) && (y < bounds.top || y > bounds.bottom)) return false;
    if (/(hidden|clip|auto|scroll)/.test(style.overflowX) && (x < bounds.left || x > bounds.right)) return false;
  }
  return true;
};

export async function openGreenSkinRoute(route) {
  const label = menus.find(item => item[1] === route)?.[0];
  const button = [...document.querySelectorAll('.sidebar-menu .menu-item')].find(item => item.textContent.trim() === label);
  assert(button, `菜单缺失：${label}`);
  button.click();
  for (let i = 0; i < 120; i++) {
    if (foundation.router.currentRoute.value.path === route && document.querySelector('.app-main')?.innerText.trim()
      && !document.querySelector('.foundation-extension-error')) {
      await pause(160);
      if (!document.querySelector('.tab-loading-overlay') && !document.querySelector('.foundation-extension-error')) return;
    }
    await pause(50);
  }
  throw new Error(`页面未就绪：${route}`);
}

export async function checkGreenSkinLayout(width, height) {
  // Wait for transient save notifications from the preceding editor scenario.
  for (let i = 0; i < 60 && document.querySelector('.el-message'); i++) await pause(100);
  const sidebar = document.querySelector('.app-sidebar');
  const main = document.querySelector('.app-main');
  assert(document.body.classList.contains('community-green-skin'), '覆盖皮肤未加载');
  assert(getComputedStyle(sidebar).backgroundColor === 'rgb(255, 255, 255)', '侧栏应为白色');
  assert(document.querySelectorAll('#community-skin-titlebar').length === 0, '独立标题栏应已移除');
  assert(getComputedStyle(document.querySelector('.app-wrapper')).backgroundImage === 'none', '旧背景图在底部露出');
  assert(getComputedStyle(document.querySelector('.sidebar-header')).webkitAppRegion === 'drag', '品牌区域不能拖动窗口');
  assert([...document.querySelectorAll('.sidebar-menu .menu-item')].map(item => item.textContent.trim()).join('|') === menus.map(item => item[0]).join('|'), '社区预览菜单名称或顺序不正确');
  assert([...document.querySelectorAll('[data-skin-group-start]')].map(item => item.dataset.skinGroupStart).join('|') === '常用|居民服务|办公文书|资金土地|值班事项|智能与系统', '侧栏分类缺失或重复');
  const results = [];
  let residentPagination;
  for (const [label, route] of menus) {
    await openGreenSkinRoute(route);
    assert(!document.querySelector('.foundation-extension-error'), `${label} 扩展错误`);
    assert(Math.abs(main.getBoundingClientRect().top) <= 1, `${label} 内容没有上移到窗口顶部 top=${main.getBoundingClientRect().top} scrollY=${scrollY} body=${document.body.className}`);
    assert(document.documentElement.scrollWidth <= width + 1, `${label} 窗口横向溢出`);
    assert(main.scrollWidth <= main.clientWidth + 2, `${label} 主区域横向溢出：${main.scrollWidth}/${main.clientWidth}`);
    const active = document.querySelector('.sidebar-menu .menu-item.active');
    assert(active?.textContent.trim() === label, `${label} 选中项错误`);
    for (const button of document.querySelectorAll('.sidebar-menu .menu-item')) {
      const text = button.querySelector('.menu-item-label');
      assert(!text || text.scrollWidth <= text.clientWidth + 1, `${label} 菜单文字截断`);
    }
    const control = [...main.querySelectorAll('button')].find(button => visible(button) && !button.disabled
      && button.getBoundingClientRect().top >= main.getBoundingClientRect().top
      && button.getBoundingClientRect().bottom < height - 76);
    if (control) {
      const rect = control.getBoundingClientRect();
      const point = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      assert(point && (point === control || control.contains(point)), `${label} 按钮被覆盖：${control.textContent.trim()}`);
    }
    const launcher = document.querySelector('#aiCopilotToggleBtn');
    const rect = launcher.getBoundingClientRect();
    if (route === '/drafting') {
      assert(rect.width === 0 && main.querySelector('#tab-document-drafting:not(.hidden)'), '公文拟写应使用独立助手');
    } else {
      assert(rect.width > 0 && rect.height >= 32 && rect.height <= 42, `${label} AI 浮钮尺寸不正确`);
    }
    assert(rect.right <= width && rect.bottom <= height, 'AI 浮钮超出窗口');
    assert(Math.abs(main.getBoundingClientRect().bottom - height) <= 1, `${label} 内容区未延伸到窗口底边`);
    // Pagination wrappers can span the entire row, including empty padding.
    for (const target of main.querySelectorAll('button, input, select, textarea, .el-pagination > *, .pagination-info')) {
      if (!visible(target)) continue;
      const bounds = target.getBoundingClientRect();
      // A partially visible control may extend past an inner scroll viewport.
      // Only its painted portion can actually be covered by the launcher.
      const painted = { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom };
      for (let parent = target.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent), clip = parent.getBoundingClientRect();
        if (/(hidden|clip|auto|scroll)/.test(style.overflowX)) { painted.left = Math.max(painted.left, clip.left); painted.right = Math.min(painted.right, clip.right); }
        if (/(hidden|clip|auto|scroll)/.test(style.overflowY)) { painted.top = Math.max(painted.top, clip.top); painted.bottom = Math.min(painted.bottom, clip.bottom); }
      }
      const left = Math.max(rect.left, painted.left), right = Math.min(rect.right, painted.right);
      const top = Math.max(rect.top, painted.top), bottom = Math.min(rect.bottom, painted.bottom);
      const pager = main.querySelector('.pagination-bar');
      const pagerBounds = pager?.getBoundingClientRect();
      // Sticky pagination already covers rows underneath its own opaque strip.
      // Test actual footer controls, not those hidden behind the footer.
      if (pagerBounds && !pager.contains(target) && top >= pagerBounds.top && bottom <= pagerBounds.bottom) continue;
      if (right > left && bottom > top) {
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        assert(hit !== launcher && !launcher.contains(hit), `AI 浮钮遮挡操作：${label} ${target.textContent.trim()} viewport=${width}x${height} target=${JSON.stringify(bounds.toJSON())} footer=${JSON.stringify(main.querySelector(".pagination-bar")?.getBoundingClientRect().toJSON())}`);
      }
    }
    const footer = document.querySelector('.sidebar-footer');
    assert(footer.getBoundingClientRect().bottom <= height + 1, `侧栏底部操作超出窗口：${footer.getBoundingClientRect().bottom}/${height}`);
    if (route === '/overview') {
      const cards = [...document.querySelectorAll('.wb-compact-grid > .wb-stat-card')];
      assert(cards.length === 5, '首页应保留五类真实摘要');
      assert(document.querySelectorAll('.wb-quick-buttons-row button').length === 8, '首页高频入口丢失');
      for (const card of cards) assert(card.scrollWidth <= card.clientWidth + 1, '首页卡片内容横向截断');
      assert(main.innerText.includes('本月') && main.innerText.includes('1年'), '首页业务统计口径改变');
      const colors = cards.map(card => getComputedStyle(card, '::before').backgroundColor);
      assert(new Set(colors).size === 5, '首页五色顶边缺失');
    }
    if (route === '/personnel') {
      const body = main.querySelector('.el-table__body-wrapper');
      assert(body && body.getBoundingClientRect().height >= 150, '居民表格被摘要挤压，无法查看数据行');
      const pager = main.querySelector('.pagination-bar');
      const bounds = pager.getBoundingClientRect();
      const ancestors = [];
      for (let parent = pager.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        ancestors.push({className:parent.className,id:parent.id,rect:parent.getBoundingClientRect().toJSON(),overflowY:style.overflowY,flex:style.flex,minHeight:style.minHeight,scrollHeight:parent.scrollHeight,clientHeight:parent.clientHeight});
      }
      residentPagination = { viewport:{width,height}, footer:bounds.toJSON(), tableHeight:body.getBoundingClientRect().height, ancestors };
      assert(height - bounds.bottom >= -1 && height - bounds.bottom <= 6, `居民分页未贴近窗口底边 ${JSON.stringify(residentPagination)}`);
      for (const target of pager.querySelectorAll('button,input,.pagination-info')) {
        if (!visible(target) || target.disabled) continue;
        // Element Plus paints the combobox label over its readonly input;
        // the enclosing select wrapper is the actual clickable surface.
        const surface = target.closest('.el-select__wrapper') || target;
        const r = surface.getBoundingClientRect();
        assert(r.top >= bounds.top - 1 && r.bottom <= height + 1, `居民分页操作越界：${target.textContent.trim()}`);
        const hit = document.elementFromPoint(r.x + r.width / 2,r.y + r.height / 2);
        assert(hit === surface || surface.contains(hit), `居民分页操作被遮挡：${target.outerHTML} hit=${hit?.outerHTML}`);
      }
    }
    results.push({ label, route, mainWidth: main.clientWidth, mainScrollWidth: main.scrollWidth, clickableControl: control?.textContent.trim() });
  }
  for (const [, route] of [...menus].reverse()) await openGreenSkinRoute(route);
  assert(document.querySelectorAll('#community-skin-titlebar').length === 0, '切换后独立标题栏重新出现');
  return { width, height, pages: results, reverseNavigation: true, residentPagination };
}

export async function checkGreenSkinCompatibility() {
  await openGreenSkinRoute('/personnel');
  for (let i = 0; i < 100 && !document.querySelector('[data-testid^="accounts-person-"]'); i++) await pause(50);
  assert(document.querySelector('[data-testid^="accounts-person-"]'), '居民账户入口未载入');
  document.querySelector('[data-testid^="accounts-person-"]').click();
  for (let i = 0; i < 100 && !document.querySelector('[data-testid="person-form-dialog"]'); i++) await pause(50);
  const editor = document.querySelector('[data-testid="person-form-dialog"]');
  assert(visible(editor), '居民表单未打开');
  const input = editor.querySelector('input:not([type=hidden])');
  assert(visible(input), '居民表单输入不可见');
  input.focus();
  assert(document.activeElement === input, '居民表单不可聚焦');
  editor.querySelector('.el-dialog__headerbtn').click();
  await pause(200);
  assert(!visible(document.querySelector('[data-testid="person-form-dialog"]')), '居民表单无法关闭');
  const launcher = document.querySelector('#aiCopilotToggleBtn');
  launcher.click();
  await pause(200);
  assert(launcher.getAttribute('aria-expanded') === 'true', 'AI 助理不能打开');
  document.querySelector('#aiCopilotCloseBtn').click();
  assert(launcher.getAttribute('aria-expanded') === 'false', 'AI 助理不能关闭');
  await openGreenSkinRoute('/overview');
  const certificateQuickEntry = document.querySelector('[data-testid="quick-cert"]');
  assert(certificateQuickEntry, '工作台证明入口缺失');
  certificateQuickEntry.click();
  const { foundation } = await import(new URL('./bootstrap.mjs', location.href));
  for (let i = 0; i < 100 && foundation.router.currentRoute.value.path !== '/certificate-workspace'; i++) await pause(30);
  assert(foundation.router.currentRoute.value.path === '/certificate-workspace', '工作台证明入口未打开现行证明页面');
  for (let i = 0; i < 100 && !document.querySelector('[data-action="select-template"]'); i++) await pause(30);
  assert(visible(document.querySelector('[data-action="select-template"]')), '工作台证明入口未载入真实证明模板');
  await openGreenSkinRoute('/drafting');
  assert(visible(document.querySelector('#documentEditor')), 'A4 编辑器不可见');
  assert(visible(document.querySelector('#documentSignatureUnit')), '署名表单不可见');
  const className = document.body.className;
  document.body.classList.remove('light-theme');
  document.body.classList.add('dark-theme');
  await pause(50);
  assert(getComputedStyle(document.querySelector('.app-sidebar')).backgroundColor !== 'rgb(255, 255, 255)', '皮肤覆盖了深色主题');
  document.body.className = className;
  return { residentDialog: true, formFocus: true, aiOpenClose: true, workbenchCertificateEntry: true, a4Editor: true, darkThemePreserved: true };
}


export async function checkFeedbackDefaults() {
  await openGreenSkinRoute('/certificate-workspace');
  const settings = await window.api.businessRequest({ path: '/api/v3/system-settings' });
  const name = settings.data.items.find(row => row.key === 'village_name').value;
  const template = document.querySelector('[data-action="select-template"]');
  assert(template, '证明模板未载入');
  template.click();
  await pause(100);
  const signature = document.querySelector('[data-system-field="organizationName"]');
  assert(signature?.value === name, '证明署名没有使用系统设置中的原名称');
  assert(document.querySelector('[data-preview-organization]').textContent === name, '证明预览署名不一致');
  signature.value = '人工修改署名';
  signature.dispatchEvent(new Event('input', { bubbles: true }));
  assert(document.querySelector('[data-preview-organization]').textContent === '人工修改署名', '证明署名不能手动修改');
  await openGreenSkinRoute('/drafting');
  const reportSignature = document.querySelector('#documentSignatureUnit');
  for (let i = 0; i < 50 && reportSignature?.value !== name; i++) await pause(50);
  assert(reportSignature?.value === name, '公文默认署名没有使用系统设置中的原名称');
  const { createAiTokenStatus } = await import('../../src/renderer/foundation/ai-token-status.mjs');
  const creditStatus = createAiTokenStatus({ documentRef: document, api: { getAiQuota: async () => ({ quota: { billingUnit: 'credits', remainingCredits: 499.1235 } }) } });
  await creditStatus.record({ billingUnit: 'credits', chargedCredits: 2, actualTokens: 100 });
  const fields = [...document.querySelectorAll('[data-ai-token-used]')];
  assert(fields.length >= 2 && fields.every(field => field.textContent === '本次消耗 2 积分'), 'AI 对话窗口没有显示实际结算积分');
  assert([...document.querySelectorAll('[data-ai-token-remaining]')].every(field => field.textContent === '余量 499.1235 积分'), 'AI 积分余额不一致或丢失尾数');
  const renamed = '更名后的合成社区';
  const saved = await window.api.businessRequest({ method: 'PATCH', path: '/api/v3/system-settings', body: { changes: { village_name: renamed } } });
  assert(saved.ok, '隔离设置更名失败');
  await openGreenSkinRoute('/certificate-workspace');
  document.querySelector('[data-action="select-template"]').click();
  for (let i = 0; i < 80 && document.querySelector('[data-system-field="organizationName"]')?.value !== renamed; i++) await pause(25);
  assert(document.querySelector('[data-system-field="organizationName"]')?.value === renamed, '缓存的证明页面新建时仍使用旧村居名称');
  await openGreenSkinRoute('/drafting');
  document.querySelector('#documentNewDraftBtn').click();
  for (let i = 0; i < 80 && document.querySelector('#documentSignatureUnit')?.value !== renamed; i++) await pause(25);
  assert(document.querySelector('#documentSignatureUnit')?.value === renamed, '设置更名后新公文仍使用旧署名');
  return { certificateDefault: name, certificatePreview: true, manualSignature: true, draftingDefault: name, cachedPagesUseCurrentSetting: true, sharedCredits: true };


}
