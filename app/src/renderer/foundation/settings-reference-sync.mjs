import {
  settingsView, menuPanel, lanPanel,
  accountPanel, aiSettingsPanel, router,
  createElementVNode as h, createVNode as component, ref, onMounted,
  onBeforeUnmount, useDialogStore, useThemeStore,
} from './vendor/assets/foundation-runtime.mjs';
import { MobileConnectivityPanel, LanSharingPanel, BackupReferencePanel } from './settings-connectivity-panels.mjs';
import { SettingsLogs } from './settings-logs.mjs';
import { SettingsDictionary } from './settings-dictionary.mjs';
import { SpecialCategoryPanel } from './special-category-panel.mjs';
import { MapSettingsPanel } from './map-settings-panel.mjs';
import { AccessManagementPanel } from './settings-access-panel.mjs';

import { catalogFor, searchSettings } from './settings-catalog.mjs';
import { GeneralForm } from './settings-general.mjs';
import { mayLeaveSettings, hasSettingsEdits } from './settings-edits.mjs';
import { modeLabel, workMode } from './work-mode-ui.mjs';
const button = (label, action, options = {}) => h('button', {
  type: 'button', class: options.secondary ? 'btn btn-outline' : 'btn btn-primary',
  disabled: !!options.disabled, onClick: action, 'data-testid': options.testid,
}, label);
const status = (value, error = false) => value
  ? h('p', { class: `foundation-setting-message${error ? ' is-error' : ''}`, role: error ? 'alert' : 'status' }, value)
  : null;

async function readSettings() {
  const result = await window.api.businessRequest({ path: '/api/v3/system-settings' });
  if (!result?.ok) throw new Error(result?.error?.message || '读取设置失败');
  return Object.fromEntries((result.data?.items || []).map(item => [item.key, item.value]));
}

const UpdateSettingsCard = { setup() {
  const version = ref('读取中…'), checking = ref(false), message = ref(''), error = ref(false);
  let unsubscribe;
  onMounted(async () => {
    try { version.value = await window.api.getVersion(); }
    catch (cause) { version.value = '暂时无法读取'; message.value = cause.message; error.value = true; }
    unsubscribe = window.api.onAppUpdateStatus(event => {
      if (event.type !== 'error') error.value = false;
      if (event.type === 'available') message.value = `发现新版本 ${event.version}，请在更新窗口中继续。`;
      if (event.type === 'not-available') message.value = '当前已是最新版本。';
      if (event.type === 'installing') message.value = '正在安装更新，完成后将自动打开新版。';
      if (event.type === 'release-mismatch') message.value = '更新发布尚未同步完成，请稍后再试。';
      if (event.type === 'error') { message.value = event.message || '检查更新失败'; error.value = true; }
    });
  });
  onBeforeUnmount(() => unsubscribe?.());
  const check = async () => {
    checking.value = true; error.value = false; message.value = '正在检查新版本…';
    try {
      const result = await window.api.checkForAppUpdate();
      if (result.disabled) message.value = result.message || '当前为独立开发版，正式更新检查将在已安装应用中使用。';
      else if (!result.ok) throw new Error(result.error || '检查更新失败');
      else if (result.noPackage) message.value = result.message;
      else if (message.value === '正在检查新版本…') message.value = '检查已完成，正在等待更新结果。';
    } catch (cause) { message.value = cause.message || '检查更新失败'; error.value = true; }
    finally { checking.value = false; }
  };
  return () => h('section', { class: 'settings-card foundation-reference-card', 'data-testid': 'community-update-settings' }, [
    h('div', { class: 'card-header foundation-reference-card__head' }, [h('h3', {}, '系统版本与更新'), h('span', { class: 'foundation-reference-badge' }, `当前版本 v${version.value}`)]),
    h('div', { class: 'card-body' }, [
      h('p', {}, '发现新版本后，点击「立即更新」，软件会自动下载、安装并重新打开。'),
      h('div', { class: 'foundation-setting-actions' }, [button(checking.value ? '正在检查…' : error.value ? '重新检查' : '检查更新', check, { disabled: checking.value, testid: 'community-check-update' })]),
      status(message.value, error.value),
      error.value ? h('p',{},'请确认已连接主电脑，并检查主电脑是否导入了适合本机的更新包。') : null,
    ]),
  ]);
} };

const AppearanceSettingsCard = { setup() {
  const theme = useThemeStore();
  const fontLabel = { compact: '紧凑 90%', standard: '标准 100%', large: '关怀大字 115%' };
  return () => h('section', { class: 'settings-card foundation-reference-card', 'data-testid': 'community-appearance-settings' }, [
    h('div', { class: 'card-header' }, [h('h3', {}, '🎨 系统外观与显示偏好')]),
    h('div', { class: 'card-body' }, [
      h('p', {}, `当前主题：${theme.currentStyle?.name || '生态竹青'} · 界面文字：${fontLabel[theme.fontSizeMode] || '标准 100%'}`),
      h('p', {}, '可选择竹青、政务蓝、暖橙、党建红和深色主题，文字与按钮支持三档大小。'),
      h('div', { class: 'foundation-setting-actions' }, [button('调整主题和字号', () => theme.openCustomizer(), { testid: 'community-open-appearance' })]),
    ]),
  ]);
} };

export function installSettingsReferenceSync() {
  // The legacy settings panel below still exists for older routes. Mark the
  // reference settings shell so that it can avoid rendering its fallback LAN
  // connection card a second time.
  window.communitySettingsReferenceSync = true;
  // The imported foundation components remain intact. Replace only their
  // settings container; the existing AI panel and its setup are reused.
  settingsView.setup = () => {
    const dialogs = useDialogStore();
    const activeTab=ref('basic'), settings=ref({}), loading=ref(true), refreshing=ref(false), error=ref('');
    const member=ref(true), selectedCadre=ref(null), query=ref(''), updateKey=ref(0);
    const connectionOnly=()=>router.currentRoute.value.query.connect==='1';
    const groups=()=>catalogFor(member.value);
    const group=()=>groups().find(([,items])=>items.some(([id])=>id===activeTab.value)) || groups()[0];
    const results=()=>{
      const items=searchSettings(groups(),query.value);
      if(query.value.trim() && '银行卡'.includes(query.value.trim()) && window.CommunityWorkModeUi?.sectionVisible?.('personnel'))
        items.push({id:'personnel',label:'银行卡 · 前往居民档案',name:'业务入口'});
      return items;
    };
    let scrollPane, removeRouteHook, removeGuard;
    const routeTab=()=>{
      const requested=router.currentRoute.value.query.tab;
      const id=connectionOnly()?'lan':requested || 'basic';
      activeTab.value=groups().some(([,items])=>items.some(([key])=>key===id))?id:'basic';
      if (id!=='members') selectedCadre.value=null;
      query.value='';
      if (scrollPane) scrollPane.scrollTop=0;
    };
    const selectTab=async(id,cadre=null)=>{
      query.value='';
      if(id==='personnel')return router.push('/personnel');
      if(id===activeTab.value) return;
      if(id==='members')selectedCadre.value=cadre;
      await router.push({path:'/settings',query:{tab:id}});
    };
    const load=async()=>{
      error.value='';
      try {
        const [data,status]=await Promise.all([readSettings(),window.api.getLocalAuthStatus()]);
        settings.value=data;
        member.value=!['main_account','unit_admin','admin','platform_admin'].includes(status.account?.role);
        routeTab();updateKey.value++;
      } catch(cause){error.value=cause.message||'读取设置失败';}
      finally {loading.value=false;refreshing.value=false;}
    };
    const refresh=async()=>{
      if(refreshing.value || !await mayLeaveSettings(dialogs))return;
      refreshing.value=true; await load();
    };
    const persist=async changes=>{
      const result=await window.api.businessRequest({method:'PATCH',path:'/api/v3/system-settings',body:{changes}});
      if(!result?.ok) throw Error(result?.error?.message||'保存设置失败');
      settings.value={...settings.value,...changes};
      dialogs.notify({type:'success',message:'设置已保存'});
    };
    const protect=e=>{if(hasSettingsEdits()){e.preventDefault();e.returnValue='';}};
    onMounted(()=>{
      removeGuard=router.beforeEach((to,from)=>{
        if(from.path!=='/settings'||to.path==='/login'||to.query.connect==='1'||to.fullPath===from.fullPath)return true;
        return mayLeaveSettings(dialogs);
      });
      removeRouteHook=router.afterEach((to,from,failure)=>{
        if(failure||to.path!=='/settings')return;
        if(from.query.connect==='1'&&!connectionOnly()){loading.value=true;void load();}
        else routeTab();
      });
      window.addEventListener('beforeunload',protect);
      if(connectionOnly()){loading.value=false;routeTab();}else void load();
    });
    onBeforeUnmount(()=>{removeRouteHook?.();removeGuard?.();window.removeEventListener('beforeunload',protect);});
    const panel=()=>{
      if(connectionOnly()) return component(LanSharingPanel,{autoScan:true});
      switch(activeTab.value){
        case 'basic': case 'naming': return component(GeneralForm,{settings:settings.value,persist,readonly:member.value,naming:activeTab.value==='naming'});
        case 'mode': return component(menuPanel,{modeOnly:true});
        case 'appearance': return component(AppearanceSettingsCard);
        case 'menu': return component(menuPanel);
        case 'mobile': case 'cadres': case 'transfer': return component(MobileConnectivityPanel,{
          page:activeTab.value,onOpenAccess:cadre=>selectTab('members',cadre),onNavigate:selectTab,member:member.value});
        case 'lan': return h('div',{class:'foundation-reference-basic'},[component(LanSharingPanel,{onNavigate:selectTab}),component(lanPanel,{embedded:true})]);
        case 'account': return component(accountPanel,{embedded:true});
        case 'members': return component(AccessManagementPanel,{cadre:selectedCadre.value});
        case 'map': return h('div',{},[
          h('div',{class:'cfg-line'},[h('h3',{},'地图服务与大屏定位'),window.CommunityWorkModeUi?.sectionVisible?.('village-map')?button('前往边界管理',()=>router.push('/village-map'),{secondary:true}):null]),
          component(MapSettingsPanel,{settings:settings.value,readonly:member.value})]);
        case 'backup': return component(BackupReferencePanel);
        case 'updates': return h('div',{class:'foundation-reference-basic'},[component(UpdateSettingsCard),component(LanSharingPanel,{updatesOnly:true,onNavigate:selectTab})]);
        case 'dictionary': return component(SettingsDictionary,{readonly:member.value});
        case 'special': return component(SpecialCategoryPanel);
        case 'logs': return component(SettingsLogs);
        case 'ai-assistant': return component(aiSettingsPanel);
      }
    };
    const navigation=()=>h('div',{class:'cfg-navigation','data-testid':'settings-tabs-bar'},[
      h('nav',{id:'settingsTabbar','aria-label':'系统设置分类'},groups().map(([name,items])=>
        h('button',{type:'button','aria-pressed':group()[0]===name,onClick:()=>selectTab(items[0][0])},name))),
      group()[1].length>1?h('nav',{class:'cfg-subnav','aria-label':group()[0]},group()[1].map(([id,label])=>
        h('button',{type:'button','data-testid':'settings-tab-'+id,'data-settings-tab':id,'aria-pressed':id===activeTab.value,onClick:()=>selectTab(id)},modeLabel(label)))):null,
    ]);
    const search=()=>h('div',{class:'cfg-search',onFocusout:e=>{if(!e.currentTarget.contains(e.relatedTarget))query.value='';}},[
      h('input',{type:'search','aria-label':'搜索设置',placeholder:'搜索设置，如配对、更新、模型',value:query.value,
        onInput:e=>query.value=e.target.value,onKeydown:e=>{
          if(e.isComposing)return;
          if(e.key==='Escape')query.value='';
          if(e.key==='Enter'&&results().length)void selectTab(results()[0].id);
        }}),
      query.value.trim()?h('div',{class:'cfg-results'},results().length?results().map(item=>
        h('button',{type:'button',onMousedown:e=>e.preventDefault(),onClick:()=>selectTab(item.id)},[modeLabel(item.label),h('small',{},item.name)])):[h('p',{},'未找到相关设置，请换个关键词')]):null,
    ]);
    return ()=>h('div',{class:'settings-view tab-content community-settings-frame cfg','data-testid':'settings-view'},[
      h('div',{class:'premium-header-card','data-testid':'settings-header-card'},[
        h('div',{class:'header-top-row foundation-reference-header'},[
          h('h2',{},'系统设置'),
          connectionOnly()?null:h('span',{class:'cfg-scope'},[settings.value.village_name,workMode.value.mode==='community'?'社区居委会模式':'村委模式'].filter(Boolean).join(' · ')),
          connectionOnly()?null:search(),
          connectionOnly()?null:button(refreshing.value?'刷新中…':'刷新配置',refresh,{disabled:refreshing.value||loading.value,secondary:true,testid:'community-refresh-settings'}),
        ])]),
      loading.value||error.value?h('p',{role:'status'},error.value||'正在载入系统设置…'):
        h('div',{class:'settings-workspace settings-main-unified-card party-main-unified-card','data-testid':'settings-workspace'},[
          connectionOnly()?h('p',{role:'status'},'请先连接单位主电脑，再进入工作台。可以自动扫描，也可以输入主电脑 IP。'):navigation(),
          h('div',{class:'settings-content',ref:el=>{scrollPane=el;},'data-testid':'settings-subtab-pane'},[
            h('div',{class:'cfg-page',key:activeTab.value+'-'+updateKey.value},[panel()])]),
        ]),
    ]);
  };
}
