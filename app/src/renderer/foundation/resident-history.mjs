import {createElementVNode as h,createVNode,ref,watch,nextTick,onMounted,onBeforeUnmount} from './vendor/assets/foundation-runtime.mjs';
import {loadResidentProfileAssets} from './resident-editor.mjs';
import {captureReferenceGuard} from './reference300-api.mjs';
import { ArchivedCertificate } from './certificate-archive.mjs';

const tabs=[['basic','基本信息'],['accounts','收款账户与扩展资料'],['participation','业务参与记录'],['payments','费用发放记录'],['certificates','证明开具记录'],['operations','操作记录'],['sources','来源与更正记录']];
const maskedName=value=>{const name=String(value||'');return name?name[0]+'*'.repeat(Math.max(1,name.length-1)):'未填写';};

export const ResidentHistoryPanel={
 name:'CommunityResidentHistoryPanel',
 props:{person:Object,sensitiveVisible:Boolean,allowEdit:Boolean},
 emits:['edit'],
 setup(props,{emit}){
  const active=ref('basic'),root=ref(null),content=ref(null),loading=ref(false),error=ref('');
  let reader=null,snapshot=null,sequence=0,disposed=false,certificateOffset=0;const certificateRows=ref([]),certificateTotal=ref(0),archiveOnly=ref(false),certificateCanExport=ref(false);
  const clear=()=>{sequence++;reader?.dispose();reader=null;snapshot=null;certificateRows.value=[];certificateTotal.value=0;loading.value=false;if(content.value)content.value.textContent='';};
  const toggleOriginal=()=>root.value?.parentElement?.classList.toggle('reference-history-visible',active.value!=='basic');
  function render(){
   if(!reader||!content.value||active.value==='basic')return;
   reader.render(content.value,active.value);
   if(!props.sensitiveVisible){
    const walker=document.createTreeWalker(content.value,NodeFilter.SHOW_TEXT);let text;
    while((text=walker.nextNode()))text.textContent=text.textContent.replace(/\b\d{11,19}[Xx]?\b/g,value=>value.slice(0,4)+' **** '+value.slice(-4));
   }
  }
  function createReader(){
   reader?.dispose();if(!snapshot)return;
   const person=structuredClone(snapshot.person);
   if(!props.sensitiveVisible){person.name=maskedName(person.name);for(const account of person.bankAccounts||[])if(account.accountName)account.accountName=maskedName(account.accountName);}
   reader=window.createResidentProfileReader(person,snapshot.customFields,()=>render(),{sensitiveVisible:props.sensitiveVisible});render();
  }
  async function load(){
   clear();error.value='';if(active.value==='basic'||!props.person?.id)return;
   if(active.value==='certificates'){
    const current=sequence,personId=String(props.person.id);loading.value=true;
    try {
     const status=await window.api.getLocalAuthStatus();
     if(disposed||current!==sequence)return;
     archiveOnly.value=status?.mode==='standalone'&&status.account?.role==='member'&&!status.account.permissions?.certificate?.includes('view');
     certificateCanExport.value=status?.account?.role!=='member'||Boolean(status.account.permissions?.certificate?.includes('export'));
     const resource=archiveOnly.value?'certificate-archive':'certificate-records';
     const r=await window.api.businessRequest({path:`/api/v3/${resource}?personId=${encodeURIComponent(personId)}&limit=20&offset=${certificateOffset}`});
     if(disposed||current!==sequence)return;
     if(!r.ok)throw Error(r.error?.message||'证明记录读取失败');
     certificateRows.value=r.data.items;certificateTotal.value=r.data.total;
    }catch(e){if(current===sequence)error.value=e.message;}finally{if(current===sequence)loading.value=false;}
    return;
   }
   const current=sequence,id=String(props.person.id);loading.value=true;
   try{
    const guard=await captureReferenceGuard();
    const [result]=await Promise.all([window.api.businessRequest({path:'/api/v3/people/editor?id='+encodeURIComponent(id)}),loadResidentProfileAssets()]);
    await guard();if(disposed||current!==sequence||String(props.person?.id)!==id)return;
    if(!result?.ok)throw Error(result?.error?.message||'居民资料读取失败');
    snapshot=result.data;await nextTick();if(disposed||current!==sequence)return;createReader();
   }catch(cause){if(!disposed&&current===sequence)error.value=cause.message;}
   finally{if(!disposed&&current===sequence)loading.value=false;}
  }
  async function select(key){active.value=key;toggleOriginal();if(content.value)content.value.textContent='';if(key==='basic')return;if(key==='certificates'){certificateOffset=0;await load();return;}if(!snapshot)await load();else{await nextTick();render();}}
  watch(()=>[props.person?.id,props.person?.version],()=>{certificateOffset=0;void load();});
  watch(()=>props.sensitiveVisible,()=>{if(active.value!=='certificates')createReader();});
  async function certificateOutput(row,format){try{if(!props.sensitiveVisible)throw Error('请先显示敏感资料再操作证明原件');const r=format==='print'?await window.api.printCertificateDocument({recordId:row.id}):await window.api.exportCertificateDocument({recordId:row.id,format});if(!r.ok&&!r.canceled)throw Error(r.error?.message||r.error||'输出失败');}catch(e){error.value=e.message;}}
  function certificatePanel(){return h('section',{class:'resident-certificate-history'},[
   h('p',{},'正式开具后自动关联；重打不增加记录，作废保留原件。'),
   ...certificateRows.value.map(row=>archiveOnly.value?createVNode(ArchivedCertificate,{key:row.id,record:row,personId:String(props.person.id),mayShowOriginal:Boolean(props.sensitiveVisible)}):h('article',{class:'resident-certificate-record',key:row.id},[
    h('strong',{},row.templateName||'历史证明'),h('span',{},' · '+String(row.issuedAt||row.createdAt||'').slice(0,10)+' · '+(row.status||'有效')),h('p',{},(row.internalRecordNo||'')+' · 经办人：'+(row.operatorName||'未登记')),
    props.sensitiveVisible?h('details',{},[h('summary',{},'查看证明原文'),h('h3',{},row.outputSnapshot?.title||row.templateName||'证明'),h('p',{style:'white-space:pre-wrap'},row.outputSnapshot?.content||row.content||'原文未登记'),h('p',{},row.system?.organizationName||''),h('p',{},row.system?.issuedDate||'')]):h('p',{},'显示敏感资料后可查看原文和输出'),
    ...(props.sensitiveVisible&&certificateCanExport.value?['print','docx','pdf'].map(format=>h('button',{type:'button',onClick:()=>certificateOutput(row,format)},format==='print'?'重新打印':format==='docx'?'导出 Word':'导出 PDF')):[]),
   ])),!loading.value&&!certificateRows.value.length?h('p',{},'暂无正式开具记录；临时人员需准确匹配档案后关联。'):null,
   h('footer',{},[h('span',{},'共 '+certificateTotal.value+' 条'),h('button',{disabled:certificateOffset===0||loading.value,onClick:()=>{certificateOffset=Math.max(0,certificateOffset-20);void load();}},'上一页'),h('button',{disabled:certificateOffset+20>=certificateTotal.value||loading.value,onClick:()=>{certificateOffset+=20;void load();}},'下一页')])]);}
  const refresh=()=>{if(active.value!=='basic')void load();};
  onMounted(()=>{toggleOriginal();window.addEventListener('community-resident-editor-closed',refresh);window.addEventListener('product-auth-required',clear);});
  onBeforeUnmount(()=>{disposed=true;clear();root.value?.parentElement?.classList.remove('reference-history-visible');window.removeEventListener('community-resident-editor-closed',refresh);window.removeEventListener('product-auth-required',clear);});
  return()=>h('section',{ref:root,class:'reference-resident-history','data-testid':'resident-history-panel'},[
   h('div',{role:'tablist','aria-label':(globalThis.CommunityWorkModeUi?.text("居民资料分类")??"居民资料分类"),class:'reference-resident-history-tabs'},tabs.map(([key,label])=>h('button',{type:'button',role:'tab','aria-selected':active.value===key,'data-resident-history-tab':key,class:active.value===key?'active':'',onClick:()=>select(key)},label))),
   active.value==='basic'?h('div',{class:'resident-location-summary','data-testid':'resident-location-summary'},[h('strong',{},'户籍与居住归属'),h('span',{},'户籍所属组：'+(props.person?.registeredGroup||'未登记')),h('span',{},'居住小区：'+(props.person?.residentialCommunity||'未登记')),h('span',{},'资金来源组：'+(props.person?.fundsSourceGroups||[]).join('、')),h('small',{},'原有村组保留，业务归属不自动改写户籍组。')]):null,
   active.value!=='basic'?h('div',{class:'reference-resident-history-detail',role:'tabpanel'},[
    h('header',{},[h('strong',{},(props.sensitiveVisible?props.person?.name:maskedName(props.person?.name))+' · '+tabs.find(([key])=>key===active.value)?.[1]),props.allowEdit?h('button',{type:'button','data-testid':'edit-resident-history',onClick:()=>emit('edit',props.person)},(globalThis.CommunityWorkModeUi?.text("编辑居民资料")??"编辑居民资料")):null]),
    loading.value?h('p',{role:'status'},(globalThis.CommunityWorkModeUi?.text("正在读取居民资料…")??"正在读取居民资料…")):null,
    error.value?h('div',{role:'alert'},[h('p',{},error.value),h('button',{type:'button',onClick:load},'重新读取')]):null,
    active.value==='certificates'?certificatePanel():h('div',{ref:content,class:'resident-editor-extras resident-profile-body','data-testid':'resident-history-content'}),
   ]):null,
  ]);
 }
};
