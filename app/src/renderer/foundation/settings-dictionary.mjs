import { createElementVNode as h, createVNode as component, ref, dictionaryPanel, useDialogStore } from './vendor/assets/foundation-runtime.mjs';
import { watchSettingsEdits } from './settings-edits.mjs';
import { workMode } from './work-mode-ui.mjs';

// Keep the other five dictionary editors intact. Use the same version checks
// as individual deletes and count successful requests only.
export const SettingsDictionary = { props:['readonly'], setup(props) {
  const dialogs = useDialogStore(), revision = ref(0), busy = ref(false), message = ref('');
  const label = () => workMode.value.mode === 'community' ? '居民小组' : '村民小组';
  watchSettingsEdits(()=>false,()=>busy.value);
  const clear = async () => {
    if (busy.value || props.readonly) return;
    busy.value=true;
    message.value='';
    try {
      const path='/api/v3/village-groups';
      const response=await window.api.businessRequest({path:path+'?checkUsage=1'});
      if(!response.ok) throw Error(response.error?.message || '读取小组失败');
      const groups=response.data.items;
      if(!groups.length){message.value='没有可清理的小组';return;}
      const removable=groups.filter(group=>group.inUse===false);
      if(!removable.length){message.value='没有可清理的小组，所有小组均有关联或需核对。';return;}
      if(!await dialogs.confirm({title:'清理未使用的小组',confirmText:'确认清理',
        message:`共 ${groups.length} 个${label()}，其中 ${groups.length-removable.length} 个关联人员、家庭或地块，将保留。准备删除其余 ${removable.length} 个小组。删除后无法撤销，确定继续吗？`}))return;
      let removed=0, used=groups.length-removable.length, failed=0;
      try {
        for(const group of removable){
          if(!group.id || group.version==null){failed++;continue;}
          const result=await window.api.businessRequest({path:path+'/'+encodeURIComponent(group.id),method:'DELETE',body:{baseVersion:group.version}});
          if(result.ok && result.data?.deleted) removed++;
          else if(result.error?.code==='GROUP_IN_USE') used++;
          else {failed++;if(result.error?.code==='FORBIDDEN') throw Error('没有删除小组的权限');}
        }
        message.value=`已删除 ${removed} 个，使用中保留 ${used} 个，未能删除 ${failed} 个。`;
      } finally {revision.value++;}
    } catch(error){message.value=error.message;}
    finally {busy.value=false;}
  };
  return ()=>h('div',{class:'cfg-dictionary'},[
    h('div',{class:'cfg-group-actions'},[
      h('span',{},label()+'用于人员登记与归类。小组名称修改后会同步更新。'),
      props.readonly?null:h('details',{},[
        h('summary',{},'更多操作'),
        h('button',{type:'button',class:'btn cfg-danger',disabled:busy.value,onClick:clear},busy.value?'处理中…':'批量清理未使用的小组'),
      ]),
    ]),
    message.value?h('p',{role:'status'},message.value):null,
    h('div',{inert:busy.value||undefined},[component(dictionaryPanel,{key:revision.value})]),
  ]);
}};
