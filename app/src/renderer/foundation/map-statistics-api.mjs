import {createElementVNode as h,createVNode as component,ref,computed,watch,nextTick,onMounted,onBeforeUnmount,useDialogStore,router} from './vendor/assets/foundation-runtime.mjs';
import {referenceAggregate,availableStatisticYears} from './vendor/statistics-297.mjs';
import {ReferenceHouseholdDialog} from './vendor/reference300.mjs';
import {BUILTIN_CATEGORIES} from './special-category-model.mjs';
import {readAllPages,financeSummary,statisticsDrilldownLayout,statisticsGroupHouseholds} from './map-statistics-model.mjs';
import '../../shared/finance-chart-groups.js';
export const categoryDefaults=BUILTIN_CATEGORIES.map(c=>({...c,id:'sc_'+c.code,tag:c.name}));
let currentRaw={},sessionEpoch=0,lastStatistics=null;
export async function statisticsIdentity(){
 const status=await window.api.getLocalAuthStatus(),account=status.account;
 if(!status.authenticated||!account||account.mustChangePassword||!['licensed','trial'].includes(status.entitlement?.type))throw Error('请先登录后查看统计');
 return JSON.stringify([account.id||account.phone,account.mainAccountId,account.role,account.permissions,status.mode,status.entitlement?.type]);
}
export const hasRecentStatistics=()=>Boolean(lastStatistics);
export const statisticsToast=Object.fromEntries(['success','warning','info','error'].map(type=>[type,value=>useDialogStore().notify({type,message:typeof value==='string'?value:value?.message||''})]));
export async function requestBusiness(input){const result=await window.api.businessRequest(input);if(!result?.ok){const error=Error(result?.error?.message||'业务数据读取失败');error.code=result?.error?.code;throw error;}return result.data;}
export async function saveStatisticsSettings(changes){const data=await requestBusiness({method:'PATCH',path:'/api/v3/system-settings',body:{changes:JSON.parse(JSON.stringify(changes))}});window.dispatchEvent(new CustomEvent('community-map-settings-changed',{detail:changes}));return data;}
const sources=[
 ['personnel','personnel','/people'],['households','personnel','/households'],['villageGroups','personnel','/village-groups'],['specialCategories','personnel','/special-categories'],['householdLinkGroups','personnel','/household-link-groups'],
 ['partyMembers','party','/party/members'],['partyDues','party','/party/dues'],['partyBranches','party','/party/branches'],['partyMeetings','party','/party/meetings'],
 ['serviceRecords','visit','/service-records'],['dutyPlans','work','/duty/plans'],['dutyPeople','work','/duty/people'],['financeRecords','finance','/finance-records'],['landParcels','land','/land-parcels'],
 ['documents','archive','/documents'],['certificateRecords','certificate','/certificate-records'],['operationLogs','workspace','/operation-logs'],['settings','settings','/system-settings'],
];
const labels={personnel:'居民档案',party:'党务管理',visit:'民情工单',work:'村务值班',finance:'财务收支',land:'土地承包',archive:'电子档案',certificate:'证明',workspace:'操作日志',settings:'系统设置'};
async function readStatisticsRevision(){
 try { return (await requestBusiness({path:'/api/v3/statistics/revision'})).revision; }
 catch { return null; }
}
export async function loadStatistics({force=false}={}){
 const epoch=sessionEpoch,identity=await statisticsIdentity(),day=new Date().toLocaleDateString('sv-SE');
 const startRevision=await readStatisticsRevision();
 const assertScope=async()=>{
  const latest=await statisticsIdentity();
  if(epoch!==sessionEpoch||latest!==identity)throw Error('账号已切换，请重新打开统计页');
 };
 const existing=lastStatistics;
 if(!force&&startRevision!=null&&existing?.revision===startRevision&&existing.identity===identity&&existing.day===day){
  await assertScope();
  currentRaw=existing.result._rawData;
  window.dispatchEvent(new Event('community-statistics-ready'));
  return existing.result;
 }
 const raw={_domainStatus:{},_loadErrors:[]};
 await Promise.all(sources.map(async([key,domain,path])=>{try{raw[key]=await readAllPages(requestBusiness,path);if(!raw._domainStatus[domain])raw._domainStatus[domain]='ready';}catch(error){raw[key]=[];raw._domainStatus[domain]=error.code==='FORBIDDEN'?'forbidden':'error';raw._loadErrors.push({domain:labels[domain],message:error.message});}}));
 // A failure in any part of a domain invalidates that domain's derived totals.
 for(const [key,domain]of sources)if(raw._domainStatus[domain]!=='ready')raw[key]=[];
 const endRevision=startRevision==null?null:await readStatisticsRevision();
 await assertScope();
 raw._identity=identity;currentRaw=Object.freeze(raw);
 const profile=aggregateStatistics(raw,new Date(),{selectedYear:'all'});
 // Statistics snapshots are replaced as a unit on reload. Keep thousands of read-only rows outside Vue tracking.
 const result=Object.freeze({...profile,_rawData:raw,availableYearOptions:availableStatisticYears(raw),hasBusinessData:true,businessRecordCount:sources.filter(([key])=>!['settings','operationLogs'].includes(key)).reduce((n,[key])=>n+(raw[key]?.length||0),0),loadErrors:raw._loadErrors});
 lastStatistics=startRevision!=null&&startRevision===endRevision&&!Object.values(raw._domainStatus).includes('error')
  ?{revision:startRevision,identity,day,result}:null;
 window.dispatchEvent(new Event('community-statistics-ready'));
 return result;
}
export function aggregateStatistics(raw,now=new Date(),options={}){
 const copy=JSON.parse(JSON.stringify(raw));
 // The reference aggregator annotates records in memory. Never pass authoritative DTOs through it.
 const year=options.selectedYear||'all',finance=financeSummary(raw.financeRecords||[],year);
 copy.financeRecords=finance.records;
 const profile=referenceAggregate(copy,now,options);
 Object.assign(profile,{incomeTotal:finance.incomeTotal,expenseTotal:finance.expenseTotal,balance:finance.balance,finCount:finance.records.length,financeRecords:finance.records});
 Object.assign(profile.financeData,{totalIncome:finance.incomeTotal,totalExpense:finance.expenseTotal,netBalance:finance.balance,totalCount:finance.records.length,incomeCount:finance.records.filter(r=>r.recordType==='income').length,expenseCount:finance.records.filter(r=>r.recordType==='expense').length,incomeCategories:finance.incomeCategories,expenseCategories:finance.expenseCategories});
 profile.selectedYear=year;profile._identity=raw._identity;profile.settings=raw.settings||[];profile._domainStatus=raw._domainStatus||{};profile.loadErrors=raw._loadErrors||[];
 return profile;
}
export function statisticsPeopleStore(){return {get people(){return currentRaw.personnel||[];},get households(){return currentRaw.households||[];},get villageGroups(){return currentRaw.villageGroups||[];},get groupNames(){return(currentRaw.villageGroups||[]).map(g=>g.name);},get specialCategories(){return currentRaw.specialCategories||[];},get householdLinkGroups(){return currentRaw.householdLinkGroups||[];},cadreSettings:{},sensitiveVisible:false,loaded:true,loading:false,async load(){return this;}};}
export const StatisticsDomainGate={props:['profile','domain'],setup(props,{slots}){return()=>props.profile._domainStatus[props.domain]==='ready'?slots.default?.():h('div',{role:'status',class:'statistics-domain-unavailable'},props.profile._domainStatus[props.domain]==='forbidden'?'当前账号没有该分区的查看权限。':'此分区的数据未能完整加载，请点击上方“刷新数据”重试。');}};
export const statisticsIdentityLabel=value=>{const text=String(value||'');return text.length>6?text.slice(0,3)+'********'+text.slice(-3):text;};
const StatisticsHouseholdLedger={...ReferenceHouseholdDialog,__scopeId:'data-v-3f389015'};
export const HouseholdStatisticsDetail={
 props:['profile','groupNames','villageGroups','cadreSettings','sensitiveVisible'],
 emits:['close','switchHousehold','locateLand','refresh'],
 setup(props,{emit}){
  const groupNames=computed(()=>new Map((props.villageGroups||[]).map(group=>[String(group.id),group.name])));
  async function openDocument(document){
   try {
    const result=await window.api.documentFileOperation({action:'open',documentId:document.id});
    if(!result?.success)throw Error(result?.error||'暂时无法打开电子档案');
   } catch(error) { statisticsToast.error(error.message); }
  }
  return ()=>component(StatisticsHouseholdLedger,{
   ...props,groupNames:groupNames.value,readOnly:true,sensitiveVisible:false,
   onClose:()=>emit('close'),
   onSwitchHousehold:row=>emit('switchHousehold',row),
   onLocateLand:parcel=>emit('locateLand',parcel),
   onRefresh:()=>emit('refresh'),onOpenDocument:openDocument,
  });
 },
};
export const LandStatisticsDetail={
 props:['land','personMap','documents'],emits:['close','refresh','openHousehold'],
 setup(props,{emit}){
  return ()=>{
   const parcel=props.land;
   const values={地块名称:parcel?.parcelName||parcel?.parcel_name,地块编号:parcel?.parcelCode||parcel?.parcel_code,
    面积:`${Number(parcel?.areaSquareMeterX100||0)/100} 亩`,承包截止:parcel?.contractEnd||parcel?.contract_end};
   return h('div',{class:'community-stat-detail-backdrop',onClick:event=>{if(event.target===event.currentTarget)emit('close');}},[
    h('section',{class:'community-stat-detail',role:'dialog','aria-modal':'true','aria-label':'地块档案'},[
     h('header',{},[h('h3',{},'地块档案'),h('button',{onClick:()=>emit('close')},'关闭')]),
     h('dl',{},Object.entries(values).flatMap(([key,value])=>[h('dt',{},key),h('dd',{},value||'未登记')])),
     h('p',{},'如需修改，请进入对应业务页面。'),
    ]),
   ]);
  };
 },
};
export const StatisticsGroupHouseholds = {
 props:['group'], emits:['back','openHousehold'],
 setup(props,{emit}){
  const area=ref(null),size=ref({width:0,height:0}),scale=ref(1);
  const isVisible=ref(true),dragging=ref(false);
  const households=computed(()=>statisticsGroupHouseholds(props.group.people));
  const layout=computed(()=>statisticsDrilldownLayout(size.value.width,size.value.height,households.value.length));
  const fitScale=computed(()=>{
   const {width,height}=layout.value;
   return width&&height&&size.value.width&&size.value.height?Math.min(1,size.value.width/width,size.value.height/height):1;
  });
  const scaleFloor=computed(()=>Math.min(.5,fitScale.value));
  let centered=false,resizeObserver,visibilityObserver,drag,resizeFrame=0;
  const centerGraph=()=>{
   const el=area.value;
   if(el)el.scrollTo({left:(el.scrollWidth-el.clientWidth)/2,top:(el.scrollHeight-el.clientHeight)/2,behavior:'instant'});
  };
  function zoomTo(value,event){
   const el=area.value,previous=scale.value,next=Math.min(1.65,Math.max(scaleFloor.value,value));
   if(!el||Math.abs(previous-next)<.0001)return;
   const bounds=el.getBoundingClientRect();
   const x=event?event.clientX-bounds.left:el.clientWidth/2,y=event?event.clientY-bounds.top:el.clientHeight/2;
   const anchorX=(el.scrollLeft+x-el.scrollWidth/2)/previous,anchorY=(el.scrollTop+y-el.scrollHeight/2)/previous;
   scale.value=next;
   nextTick(()=>el.scrollTo({left:el.scrollWidth/2+anchorX*next-x,top:el.scrollHeight/2+anchorY*next-y,behavior:'instant'}));
  }
  function wheel(event){
   if(!households.value.length||!event.deltaY)return;
   event.preventDefault();
   zoomTo(scale.value*(event.deltaY<0?1.12:1/1.12),event);
  }
  function beginDrag(event){
   if(event.button!==0||event.target.closest('button'))return;
   const el=event.currentTarget;
   if(el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight)return;
   drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:el.scrollLeft,top:el.scrollTop};
   el.setPointerCapture(event.pointerId);
   dragging.value=true;
  }
  function moveDrag(event){
   if(drag?.id!==event.pointerId)return;
   const el=event.currentTarget;
   el.scrollLeft=drag.left+drag.x-event.clientX;
   el.scrollTop=drag.top+drag.y-event.clientY;
  }
  function endDrag(event){
   if(drag?.id!==event.pointerId)return;
   drag=null;
   dragging.value=false;
  }
  onMounted(()=>{
   resizeObserver=new ResizeObserver(()=>{
    if(resizeFrame)return;
    resizeFrame=requestAnimationFrame(()=>{
     resizeFrame=0;
     const {clientWidth:width,clientHeight:height}=area.value;
     if(width!==size.value.width||height!==size.value.height)size.value={width,height};
    });
   });
   resizeObserver.observe(area.value);
   visibilityObserver=new IntersectionObserver(([entry])=>{isVisible.value=entry.isIntersecting;});
   visibilityObserver.observe(area.value);
   area.value.addEventListener('wheel',wheel,{passive:false});
  });
  onBeforeUnmount(()=>{
   resizeObserver?.disconnect();
   if(resizeFrame)cancelAnimationFrame(resizeFrame);
   visibilityObserver?.disconnect();
   area.value?.removeEventListener('wheel',wheel);
  });
  watch(layout,()=>{
   const {width,height}=size.value;
   if(centered||!width||!height) return;
   centerGraph();
   centered=true;
  },{flush:'post'});

  const renderNode=(node,position,center=false)=>h(node.onClick?'button':'div',{
   key:node.key,class:center?'statistics-drilldown-node is-center':'statistics-drilldown-node',
   style:{left:`calc(50% + ${position.x}px)`,top:`calc(50% + ${position.y}px)`},
   ...(node.onClick?{type:'button',onClick:node.onClick,'data-testid':node.testId,'aria-label':node.title}:{}),
   title:node.title,
  },[h('strong',{},node.name),h('span',{},node.subtitle)]);

  return ()=>{
   const all=households.value,title=props.group.name;
   const center={key:'center',name:title,subtitle:`${all.length}户`,title:`${title} · 共 ${all.length} 户`};
   const nodes=all.map(row=>{
    const name=row.headName||'户主未登记',number=row.householdNo||'户号未登记';
    return {key:row.key,name,subtitle:`${row.memberCount}人`,title:`${name} · ${number}，打开一户一档`,
     onClick:()=>emit('openHousehold',row),testId:'statistics-group-household'};
   });
   const {width,height,slots}=layout.value,zoom=scale.value;
   const surfaceWidth=Math.max(size.value.width,Math.ceil(width*zoom)),surfaceHeight=Math.max(size.value.height,Math.ceil(height*zoom));
   const scrollable=surfaceWidth>size.value.width||surfaceHeight>size.value.height;
   const flowStride=Math.max(1,Math.ceil(slots.length/24));
   return h('section',{class:'statistics-household-drilldown','aria-label':`${title}户情`,'data-testid':'statistics-group-households'},[
    h('header',{},[
     h('button',{type:'button',class:'btn btn-outline',onClick:()=>emit('back')},'← 返回总览'),
     h('h4',{},title),
     h('strong',{class:'statistics-drilldown-total'},`共 ${all.length} 户`),
     all.length?h('div',{class:'statistics-drilldown-zoom','aria-label':'图谱缩放'},[
      h('button',{type:'button',class:'btn btn-outline','aria-label':'缩小图谱',disabled:zoom<=scaleFloor.value,onClick:()=>zoomTo(zoom/1.25)},'−'),
      h('button',{type:'button',class:'btn btn-outline',title:'在画布中显示全部节点',onClick:()=>{scale.value=fitScale.value;nextTick(centerGraph);}},'适应'),
      h('button',{type:'button',class:'btn btn-outline','aria-label':'放大图谱',disabled:zoom>=1.65,onClick:()=>zoomTo(zoom*1.25)},'＋'),
     ]):null,
    ]),
    h('div',{class:`statistics-drilldown-area${scrollable?' is-pannable':''}${dragging.value?' is-dragging':''}`,ref:area,
     tabindex:scrollable?0:undefined,'aria-label':scrollable?'拖动或滚动查看图谱':undefined,
     onPointerdown:beginDrag,onPointermove:moveDrag,onPointerup:endDrag,onPointercancel:endDrag,onLostpointercapture:endDrag},[
     all.length?h('div',{class:'statistics-drilldown-surface',style:{width:`${surfaceWidth}px`,height:`${surfaceHeight}px`}},[
      h('div',{class:`statistics-drilldown-stage${nodes.length>40?' is-dense':''}${isVisible.value?'':' is-offscreen'}`,
       style:{width:`${width}px`,height:`${height}px`,transform:`translate(-50%, -50%) scale(${zoom})`}},[
       h('svg',{class:'statistics-drilldown-links','aria-hidden':'true'},[
        ...slots.map(({x,y},index)=>h('line',{key:index,x1:width/2,y1:height/2,x2:width/2+x,y2:height/2+y})),
        ...slots.filter((_,index)=>index%flowStride===0).map(({x,y},index)=>h('circle',{
         key:`flow-${index}`,class:'statistics-drilldown-flow',cx:width/2,cy:height/2,r:2.3,
         style:{'--flow-x':`${x}px`,'--flow-y':`${y}px`,animationDelay:`${-index*.39}s`},
        })),
       ]),
       renderNode(center,{x:0,y:0},true),
       ...slots.map((position,index)=>renderNode(nodes[index],position)),
      ]),
     ]):h('p',{class:'statistics-drilldown-empty'},'暂无在册住户'),
    ]),
   ]);
  };
 },
};
let screenOpener;
export function setStatisticsScreenOpener(opener){screenOpener=opener;}
export async function openStatisticsScreen(profile){if(!screenOpener)return;try{await screenOpener(profile);}catch(error){statisticsToast.error(error.message||'打开数据大屏失败');}}
export function clearStatisticsSession({discard=false}={}){sessionEpoch++;currentRaw={};if(discard)lastStatistics=null;}

// Use actual group identities, including an explicit unassigned bucket.
export function statisticsGraphGroups(profile={},people=[]) {
 const groups=new Map((profile.villageGroups||[]).filter(g=>g.name).map(g=>[String(g.name),{id:String(g.id||g.name),name:String(g.name)}]));
 for(const g of profile.groupList||[])if(g.name&&!groups.has(String(g.name)))groups.set(String(g.name),{id:String(g.id||g.name),name:String(g.name)});
 for(const person of people){if(person.registryStatus==='已注销')continue;const name=String(person.villageGroupName||person.village_group_name||person.villageGroup||person.village_group||'').trim();const id=String(person.villageGroupId||person.village_group_id||'');if(name){if(!groups.has(name))groups.set(name,{id:id||name,name});}else if(![...groups.values()].some(g=>g.id===id)&&!groups.has('未分组'))groups.set('未分组',{id:'unassigned',name:'未分组'});}
 return [...groups.values()];
}
