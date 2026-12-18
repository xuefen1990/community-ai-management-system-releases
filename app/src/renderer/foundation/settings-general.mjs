import { createElementVNode as h, ref, useAppStore } from './vendor/assets/foundation-runtime.mjs';
import { watchSettingsEdits } from './settings-edits.mjs';
import { modeLabel, workMode } from './work-mode-ui.mjs';

const templates = [
  ['name_category','居民姓名 + 文件类型','张三_身份证.jpg'],
  ['name_idcard_category','居民姓名 + 身份证号 + 文件类型','张三_110***********0011_身份证.jpg'],
  ['group_name_category','小组名称 + 居民姓名 + 文件类型','第一居民小组_张三_身份证.jpg'],
  ['landcode_landname_category','地块编号 + 地块名称 + 文件类型','LP-001_水稻田_土地承包合同.pdf'],
  ['keep_original','保留原始文件名','IMG_20260626.jpg'],
];
export const GeneralForm = { props:['settings','naming','persist','readonly'], setup(props) {
  const shell = useAppStore(), village = workMode.value.mode === 'village';
  const read = () => props.naming ? { naming_template:props.settings.naming_template || 'name_category' }
    : { village_name:props.settings.village_name || '', watermark_enabled:!!props.settings.watermark_enabled };
  const draft = ref(read()), busy=ref(false), error=ref('');
  const dirty = () => JSON.stringify(read()) !== JSON.stringify(draft.value);
  watchSettingsEdits(dirty,()=>busy.value,()=>save());
  const save = async () => {
    if (busy.value || props.readonly || !dirty()) return;
    busy.value=true; error.value='';
    try {
      const changes={...draft.value};
      if (!props.naming && !(changes.village_name=changes.village_name.trim())) throw Error('请填写单位名称');
      await props.persist(changes);
      if (!props.naming) {
        shell.setVillageName(changes.village_name);
        shell.setWatermarkEnabled(changes.watermark_enabled);
      }
      draft.value=changes;
    } catch (cause) { error.value=cause.message; }
    finally { busy.value=false; }
  };
  return () => h('section',{class:'cfg-section cfg-form'},[
    h('h3',{},props.naming?'归档文件自动命名':'单位信息与水印'),
    h('p',{},props.readonly?'工作区设置由主账号管理。':props.naming?'应用于今后归档的文件，现有文件名保持不变。':'单位名称用于工作区标识和水印。请填写完整名称。'),
    h('fieldset',{disabled:props.readonly||busy.value},props.naming?[
      h('label',{},['命名规则',h('select',{value:draft.value.naming_template,onChange:e=>draft.value.naming_template=e.target.value},
        templates.map(([key,label])=>h('option',{value:key},modeLabel(label))))]),
      h('p',{class:'cfg-sample'},'示例　'+modeLabel(templates.find(item=>item[0]===draft.value.naming_template)?.[2] || '未选择')),
      draft.value.naming_template==='name_idcard_category' ? h('p',{class:'cfg-warning'},'示例已脱敏。实际文件名含完整身份证号，请谨慎分享。') : null,
    ]:[
      h('label',{},[village?'村庄名称':'社区名称',h('input',{type:'text',id:'inputVillageName','data-testid':'input-village-name',value:draft.value.village_name,onInput:e=>draft.value.village_name=e.target.value})]),
      h('label',{class:'cfg-check'},[h('input',{type:'checkbox','data-testid':'checkbox-watermark',checked:draft.value.watermark_enabled,onChange:e=>draft.value.watermark_enabled=e.target.checked}),'在界面背景显示单位水印']),
    ]),
    error.value?h('p',{role:'alert'},error.value):null,
    props.readonly?null:h('footer',{class:'cfg-actions'},[
      h('span',{},dirty()?'有未保存的修改':'当前配置'),
      h('button',{class:'btn btn-outline',disabled:!dirty()||busy.value,onClick:()=>{draft.value=read();error.value='';}},'撤销'),
      h('button',{class:'btn btn-primary',disabled:!dirty()||busy.value,onClick:save,'data-testid':props.naming?'btn-save-naming':'btn-save-village-name'},busy.value?'保存中…':'保存设置'),
    ]),
  ]);
}};
