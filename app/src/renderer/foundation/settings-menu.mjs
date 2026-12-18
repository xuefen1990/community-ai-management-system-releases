import { createElementVNode as h, ref, onMounted, useAppStore, useDialogStore } from './vendor/assets/foundation-runtime.mjs';
import { menuGroupLabel, menuRows, menuConfigFromRows, moveMenuRow, sortMenuItems } from './menu-configuration.mjs';
import { modeLabel, workMode, workModes, reloadWorkMode, saveWorkMode } from './work-mode-ui.mjs';
import { watchSettingsEdits } from './settings-edits.mjs';

export function createMenuPanel(defaults) {
  return ({ modeOnly = false } = {}) => {
    const shell = useAppStore(), dialogs = useDialogStore();
    const rows = ref([]), baseline = ref([]), busy = ref(false), ready = ref(false), canSwitch = ref(false);
    const status = ref(''), failed = ref(false);
    let dragged = null;
    const snapshot = () => { baseline.value = rows.value.map(row => ({ ...row })); };
    const changed = () => rows.value.filter((row,i) => {
      const old = baseline.value[i];
      return !old || row.key !== old.key || row.visible !== old.visible || row.customAlias !== old.customAlias;
    }).length;
    watchSettingsEdits(changed, () => busy.value, () => run(()=>apply(false)));
    const run = async fn => {
      if (busy.value) return;
      busy.value = true; status.value = ''; failed.value = false;
      try { await fn(); } catch (error) {
        failed.value = true; status.value = error.message || '操作失败，请重试';
      } finally { busy.value = false; }
    };
    onMounted(() => run(async () => {
      const [auth, preferences, server] = await Promise.all([
        window.api.getLocalAuthStatus(), window.api.getAccountPreferences(), window.api.getRemoteServerConfig(), reloadWorkMode(),
      ]);
      const account = auth.account || {};
      canSwitch.value = ['main_account','unit_admin'].includes(account.role) && (account.mainAccountId || account.id) === account.id;
      const config = server.mode === 'standalone' && !preferences?.updatedAt ? shell.menuVisibilityConfig || {} : preferences?.menu || {};
      rows.value = menuRows(sortMenuItems(shell.allMenus, config, defaults), config);
      snapshot(); ready.value = true;
    }));
    const apply = async reset => {
      const config = reset ? {} : { ...shell.menuVisibilityConfig, ...menuConfigFromRows(rows.value) };
      await window.api.saveAccountPreferences({ menu: config });
      shell.allMenus.splice(0, shell.allMenus.length, ...sortMenuItems(shell.allMenus, config, defaults));
      if (reset) shell.resetMenuVisibilityConfig();
      else shell.setMenuVisibilityConfig(config);
      rows.value = menuRows(shell.allMenus, config);
      snapshot();
      status.value = reset ? '已恢复默认菜单' : '菜单已保存，左侧导航已同步';
    };
    const reset = () => run(async () => {
      if (await dialogs.confirm('将重置当前账号的菜单名称、顺序和可见性，未保存的菜单修改也会丢失。业务数据会保留。', '恢复默认菜单')) await apply(true);
    });
    const switchMode = mode => run(async () => {
      if (!canSwitch.value || !ready.value || workMode.value.configured && workMode.value.mode === mode) return;
      const effect = mode === 'community' ? '默认显示房屋和物业管理，隐藏土地承包确权' : '默认显示土地承包确权，隐藏房屋和物业管理';
      if (!await dialogs.confirm(`切换为${workModes[mode].label}？${effect}。工作区称呼和新开证明将同步调整，原有资料不变。手机在下次同步后生效。`, '切换工作模式')) return;
      await saveWorkMode(mode);
      for (const row of rows.value) {
        if (row.key === 'property-management') row.visible = mode === 'community';
        if (row.key === 'land' || row.key === 'community-housing') row.visible = row.key !== workModes[mode].defaultHiddenMenu;
      }
      try { await apply(false); } catch { snapshot(); throw Error('模式已切换，个人菜单同步失败。请重新打开软件并检查菜单。'); }
      location.reload();
    });
    const move = (key, order) => {
      rows.value = moveMenuRow(rows.value, key, order);
      status.value = '';
    };
    const notice = () => status.value && h('span', { role: failed.value ? 'alert' : 'status', class: failed.value ? 'is-error' : '' }, status.value);
    const action = (name, onClick, attrs={}) => h('button', { type:'button', class:'btn btn-outline', disabled:busy.value, onClick, ...attrs },name);
    const modes = () => h('section', { class:'cfg-section' }, [
      h('h3', {}, '工作区模式'),
      h('p', {}, '界面与新开证明使用对应称呼。已有姓名、地址、单位全称和历史文书保留原文。'),
      h('div', { class:'cfg-modes' }, Object.entries(workModes).map(([key,item]) =>
        action([h('strong',{},item.label + (workMode.value.mode === key ? ' · 当前' : '')),
          h('small',{},key === 'community' ? '居民档案 · 房屋管理 · 物业管理' : '村民档案 · 村务值班 · 土地承包确权')],
          () => switchMode(key), { disabled: busy.value || !canSwitch.value, 'aria-pressed':workMode.value.mode === key, 'data-testid':'work-mode-'+key }))),
      ready.value && !canSwitch.value ? h('p',{},'工作区模式由主账号管理。') : null, notice(),
    ]);
    const rowView = (row,index) => {
      const label = modeLabel(row.label);
      return h('div', { class:'cfg-row foundation-menu-card', key:row.key, 'data-testid':'menu-config-'+row.key,
        onDragover: e => e.preventDefault(), onDrop: e => { e.preventDefault(); if(dragged) move(dragged,index+1); dragged=null; } }, [
        h('span', {class:'cfg-handle',title:'拖动调整顺序',draggable:!busy.value,
          onDragstart:e=>{dragged=row.key;e.dataTransfer.setData('text/plain', row.key);},onDragend:()=>{dragged=null;}},'⠿'),
        h('label',{},[h('input',{ type:'checkbox',checked:row.visible,disabled:busy.value || row.key==='settings',
          onChange:e=>{row.visible=e.target.checked;status.value='';} }),label + (row.key==='settings'?'（常驻）':'')]),
        h('input',{type:'text',placeholder:label,value:row.customAlias,disabled:busy.value,'aria-label':label+'的左侧名称',onInput:e=>{row.customAlias=e.target.value;status.value='';}}),
        h('input',{type:'number',min:1,max:rows.value.length,step:1,value:index+1,disabled:busy.value,'aria-label':label+'的排序号',onChange:e=>{move(row.key,e.target.value);e.target.value=rows.value.find(v=>v.key===row.key).order;}}),
        action('↑',()=>move(row.key,index),{disabled:busy.value||!index,'aria-label':'上移'+label}),
        action('↓',()=>move(row.key,index+2),{disabled:busy.value||index===rows.value.length-1,'aria-label':'下移'+label}),
      ]);
    };
    return () => modeOnly ? modes() : h('section',{class:'cfg-menu','data-testid':'menu-settings-panel'},[
      h('h3',{},'个人菜单'), h('p',{},'勾选显示，拖动左侧手柄、调整序号或使用上下箭头排序。隐藏菜单会保留数据。'),
      h('div',{class:'cfg-menu-grid'},[
        h('div',{'data-testid':'menu-visibility-list'},rows.value.flatMap((row,index)=>{
          const group=menuGroupLabel(row.key);
          return group && (!index || menuGroupLabel(rows.value[index-1].key)!==group)
            ? [h('h4',{class:'cfg-group-title'},group),rowView(row,index)] : [rowView(row,index)];
        })),
        h('aside',{class:'cfg-preview'},[h('strong',{},'导航预览'),...rows.value.filter(r=>r.visible).map(row=>h('div',{},[
          h('small',{},menuGroupLabel(row.key)),row.customAlias.trim() || modeLabel(row.label)]))]),
      ]),
      h('footer',{class:'cfg-actions'},[notice() || h('span',{},changed() ? '已修改 '+changed()+' 项' : '已显示 '+rows.value.filter(r=>r.visible).length+' 项'),
        action('恢复默认菜单',reset,{disabled:!ready.value||busy.value,'data-testid':'reset-menu-settings'}),
        action('撤销',()=>{rows.value=baseline.value.map(row=>({...row}));status.value='';},{disabled:busy.value||!changed()}),
        action('保存菜单配置',()=>run(()=>apply(false)),{class:'btn btn-primary',disabled:busy.value||!changed(),'data-testid':'save-menu-settings'})]),
    ]);
  };
}
