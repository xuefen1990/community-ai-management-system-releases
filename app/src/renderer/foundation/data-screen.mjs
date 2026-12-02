import {createElementVNode as element,ref,computed,onMounted,onBeforeUnmount} from './vendor/assets/foundation-runtime.mjs';
import {createVillageMap} from './map-settings-panel.mjs';
import {requestBusiness} from './map-statistics-api.mjs';
import {screenData,screenScale,screenDateKey} from './data-screen-model.mjs';
const h=(tag,props,children)=>element(tag,props,children&&typeof children==='object'&&!Array.isArray(children)?[children]:children);
const colors=['#15d6f6','#05dfad','#a88aff','#ffb94d','#ff648e','#5ba5ff'];
const number=(value,digits=0)=>value==null?'—':Number(value).toLocaleString('zh-CN',{minimumFractionDigits:digits,maximumFractionDigits:digits});
const clockLabel=date=>`${new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(date)} ${['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][date.getDay()]}`;
export const DataScreen={props:['profile'],emits:['close'],setup(props,{emit}){
 const root=ref(null),canvas=ref(null),scale=ref(1),full=ref(false),mapError=ref(''),calendar=ref(new Date()),clock=ref(clockLabel(new Date()));
 const data=computed(()=>screenData(props.profile,calendar.value));let handle,disposed=false,observer,timer;
 const unavailable=domain=>props.profile?._domainStatus?.[domain]==='forbidden'?'当前账号无查看权限':'数据未完整加载';
 const empty=(message,icon='◇')=>h('div',{class:'community-screen-empty',role:'status'},[h('span',{'aria-hidden':'true'},icon),h('p',{},message)]);
 const gate=(domain,content)=>data.value.ready(domain)?content:empty(unavailable(domain),'—');
 const panel=(title,content,{badge='',className='',domain=''}={})=>h('section',{class:`community-screen-panel ${className}`},[
  h('header',{class:'community-panel-heading'},[h('h2',{},title),badge?h('span',{class:'community-panel-badge'},badge):null]),
  h('div',{class:'community-panel-body'},domain?gate(domain,content):content),
 ]);
 const fullscreenChanged=()=>{full.value=!!document.fullscreenElement;};
 const fit=()=>{if(!disposed&&root.value)scale.value=screenScale(root.value.clientWidth,root.value.clientHeight);};
 async function fullscreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else await root.value?.requestFullscreen();}catch{mapError.value='当前窗口无法进入全屏，可使用应用窗口的最大化按钮。';}}
 async function close(){if(document.fullscreenElement)await document.exitFullscreen().catch(()=>{});emit('close');}
 onMounted(async()=>{
  document.body.classList.add('community-data-screen-active');document.addEventListener('fullscreenchange',fullscreenChanged);fit();observer=new ResizeObserver(fit);observer.observe(root.value);
  timer=setInterval(()=>{const now=new Date();clock.value=clockLabel(now);if(screenDateKey(now)!==screenDateKey(calendar.value))calendar.value=now;},1000);
  try{await new Promise(resolve=>requestAnimationFrame(resolve));if(disposed)return;const result=await requestBusiness({path:'/api/v3/system-settings'});if(disposed)return;const settings=Object.fromEntries(result.items.map(r=>[r.key,r.value]));if(props.profile?._domainStatus?.personnel!=='ready'){mapError.value='当前账号没有地图查看权限';return;}const bridge=await import('./reference300-api.mjs');await bridge.setReferenceContext();const provider=bridge.referenceStorage.getItem('cwt_map_layer_provider')||'esri';const map=await createVillageMap(canvas.value,settings,{readOnly:true,tileProvider:provider,onTileError:message=>{if(!disposed)mapError.value=message;}});if(disposed){map.destroy();return;}handle=map;if(provider==='tianditu'&&!map.service.hasApiKey)mapError.value='尚未配置天地图密钥，请在地图与村界页面配置。';const buildings=await requestBusiness({path:'/api/v3/map-buildings'});if(disposed)return;const {mapLookup,mapBuildingDetails,mapBuildingStyle}=await import('./vendor/reference300.mjs');const raw=props.profile._rawData||{},lookup=mapLookup(raw.personnel||[],raw.households||[],raw.villageGroups||[]);const L=window.L;const layer=L.geoJSON(buildings,{style:feature=>mapBuildingStyle(mapBuildingDetails(feature,lookup),[]),pointToLayer:(feature,latlng)=>L.circleMarker(latlng,{radius:5,...mapBuildingStyle(mapBuildingDetails(feature,lookup),[])}),onEachFeature:(feature,part)=>{const info=mapBuildingDetails(feature,lookup),label=document.createElement('span');label.textContent=`${info.buildingId} · ${info.displayName}`;part.bindTooltip(label);}}).addTo(map.map);map.map._communityBuildings=layer;}
  catch(error){if(!disposed)mapError.value=error.message;}
 });
 onBeforeUnmount(()=>{disposed=true;clearInterval(timer);document.removeEventListener('fullscreenchange',fullscreenChanged);observer?.disconnect();handle?.destroy();document.body.classList.remove('community-data-screen-active');});
 function population(){return panel('人口动态与流动注销',[
  h('div',{class:'community-population-dynamics'},data.value.dynamics.map(item=>h('div',{class:`community-dynamic tone-${item.tone}`},[h('span',{},item.label),h('strong',{},[number(item.value),h('small',{},' 人')]),h('small',{},item.hint)]))),
  h('p',{class:'community-screen-note'},(globalThis.CommunityWorkModeUi?.text("人口变动与居民档案保持一致")??"人口变动与居民档案保持一致")),
 ],{className:'community-population-panel',domain:'personnel'});}
 function ages(){
  const d=data.value,p=props.profile||{},max=Math.max(1,...d.ageRows.flatMap(r=>[r.male,r.female])),total=Number(p.total||0);
  return panel('年龄结构与性别分布',[
   h('div',{class:'community-age-legend'},[h('span',{class:'male'},`■ 男 ${number(p.maleCount||0)}`),h('span',{class:'female'},`■ 女 ${number(p.femaleCount||0)}`)]),
   h('div',{class:'community-age-pyramid'},d.ageRows.map(row=>h('div',{class:'community-age-row'},[
    h('span',{class:'male-count'},`${number(row.male)}人`),h('div',{class:'community-age-bar male'},h('i',{style:{width:`${row.male/max*100}%`}})),h('span',{class:'age-label'},row.label),h('div',{class:'community-age-bar female'},h('i',{style:{width:`${row.female/max*100}%`}})),h('span',{class:'female-count'},`${number(row.female)}人`),
   ]))),
   h('div',{class:'community-age-summary'},d.ageSummary.map(row=>h('div',{class:`tone-${row.tone}`},[h('span',{},row.label),h('strong',{},`${number(row.count)}人`),h('small',{},`${total?(row.count/total*100).toFixed(1):'0.0'}%`)]))),
   h('div',{class:'community-birthday-heading'},[h('strong',{},'本月高龄老人生日关怀提醒'),h('span',{},'当月需关注人员')]),
   h('div',{class:'community-birthday-grid'},d.birthdays.map((row,i)=>h('div',{},[h('span',{class:`birthday-age birthday-${i}`},`${row.age}岁`),h('div',{},[h('strong',{},number(row.count)),h('small',{},`人本月满${row.age}岁`)])]))),
  ],{className:'community-age-panel',domain:'personnel'});
 }
 function groups(){const max=Math.max(1,...data.value.groups.map(g=>g.population));return panel('居民小组网格人口分布',data.value.groups.length?h('ol',{class:'community-group-list'},data.value.groups.map((g,i)=>h('li',{key:g.id},[h('div',{},[h('span',{},[h('b',{},String(i+1)),g.name]),h('span',{},[h('strong',{},number(g.households)),'户 · ',h('strong',{},number(g.population)),'人'])]),h('div',{class:'community-group-track'},h('i',{style:{width:`${g.population/max*100}%`}}))]))):empty('暂无居民小组记录'),{badge:data.value.ready('personnel')?`共 ${data.value.groups.length} 个组`:'',className:'community-groups-panel',domain:'personnel'});}
 function duty(){const d=data.value.duty;return panel('值班干部与应急联络',d.rows.length?h('div',{class:'community-duty-list'},d.rows.map((person,i)=>h('article',{key:person.id},[
  h('span',{class:`community-duty-avatar avatar-${i%4}`},person.name.slice(0,1)),h('div',{class:'community-duty-person'},[h('strong',{},[person.name,person.role?h('small',{},`（${person.role}）`):null]),h('p',{},person.responsibility||person.shift)]),h('div',{class:'community-duty-contact'},[h('span',{class:person.assigned?'assigned':'unassigned'},person.shift),h('span',{},person.phone||'未登记电话')]),
 ]))):empty('暂无值班人员名册','◷'),{badge:data.value.ready('work')?`今日 ${d.todayCount} 人 · 名册 ${d.rosterCount} 人`:'',className:'community-duty-panel',domain:'work'});}
 function logs(){return panel('每日工作日志与民情走访',data.value.logs.length?h('ol',{class:'community-screen-log-list'},data.value.logs.map(row=>h('li',{key:row.id},[h('div',{},[h('span',{class:'community-log-kind'},row.kind),h('time',{},row.date||'日期未登记')]),h('strong',{},row.title),h('p',{},row.content||'暂无内容摘要'),h('small',{},[row.cadre,row.status].filter(Boolean).join(' · '))]))):empty('暂无民情走访与工作记录','▤'),{className:'community-logs-panel',domain:'visit'});}
 function special(){const d=data.value;return panel('全村专项人员分类底册',d.special.length?h('div',{class:'community-special-grid'},d.special.map((item,i)=>h('div',{key:item.id,style:{'--tag-color':colors[i%colors.length]}},[h('strong',{},item.name),h('span',{},`${number(item.households)}户`),h('b',{},[number(item.count),h('small',{},'人')])]))):empty('暂无专项标签人员'),{badge:d.ready('personnel')?`${d.special.length} 类 · ${number(d.specialPeopleTimes)} 人次`:'',className:'community-special-panel',domain:'personnel'});}
 function land(){
  const d=data.value,l=d.land,total=d.landTypes.reduce((n,r)=>n+r.value,0);let angle=0;
  const stops=d.landTypes.map((r,i)=>{const start=angle;angle+=r.value/total*360;return `${colors[i%colors.length]} ${start}deg ${angle}deg`;});
  const stats=[['承包耕地（农用）',l.agriArea,'亩',`共 ${number(l.agriParcelsCount||0)} 块宗地`],['宅基地与建设',l.constructionArea,'㎡',`折合 ${number(l.constructionAreaMu||0,2)} 亩`],['总宗地／户均耕地',l.totalParcelsCount,'块',`户均 ${number(l.avgHouseholdArea||0,2)} 亩`]];
  return panel('土地承包确权与利用资产',[
   h('div',{class:'community-land-content'},gate('land',[
    h('div',{class:'community-land-metrics'},stats.map(([label,v,unit,hint],i)=>h('div',{class:`tone-${['green','purple','cyan'][i]}`},[h('span',{},label),h('strong',{},[number(v||0,i<2?2:0),h('small',{},unit)]),h('small',{},hint)]))),
    h('div',{class:'community-land-chart'},[h('div',{class:'community-land-donut',role:'img','aria-label':total?'宗地面积分类占比':'暂无登记宗地',style:{background:total?`conic-gradient(${stops.join(',')})`:'#253f5c'}},h('span',{},[h('strong',{},number(l.totalParcelsCount||0)),h('small',{},'宗地')])),h('ul',{},d.landTypes.length?d.landTypes.map((r,i)=>h('li',{},[h('i',{style:{background:colors[i%colors.length]}}),h('span',{},r.name),h('strong',{},`${(r.value/total*100).toFixed(1)}%`)])):h('li',{},'暂无登记宗地'))]),
   ])),
   h('div',{class:'community-screen-finance','aria-label':'财务汇总'},[['收入',d.finance.income],['支出',d.finance.expense],['结余',d.finance.balance]].map(([label,v])=>h('div',{},[h('small',{},label),h('strong',{},d.ready('finance')?number(v,2):unavailable('finance')),h('small',{},d.ready('finance')?'元':'')]))),
  ],{className:'community-assets-panel'});
 }
 return()=>h('div',{ref:root,class:'community-data-screen',role:'dialog','aria-modal':'true','aria-label':'村情数据大屏','data-testid':'statistics-big-screen'},[
  h('div',{class:'community-screen-scale',style:{'--screen-scale':scale.value}},[
   h('header',{class:'community-screen-header'},[h('div',{class:'community-screen-village'},[h('i',{}),data.value.villageName]),h('div',{class:'community-screen-title'},[h('h1',{},`${data.value.villageName}数字乡村全景指挥中心`),h('p',{},'SMART VILLAGE PANORAMIC GOVERNANCE COCKPIT')]),h('div',{class:'community-screen-actions'},[h('time',{},clock.value),h('span',{class:'community-screen-period'},`统计年度：${props.profile?.selectedYear&&props.profile.selectedYear!=='all'?props.profile.selectedYear:'全部历史'}`),h('div',{},[h('button',{type:'button',onClick:fullscreen},full.value?'退出全屏':'全屏展示'),h('button',{type:'button',onClick:close},'返回')])])]),
   h('div',{class:'community-screen-dashboard'},[
    h('aside',{class:'community-screen-left'},[population(),ages(),groups()]),
    h('main',{class:'community-screen-center'},[
     h('div',{class:'community-screen-kpis'},data.value.metrics.map(item=>h('div',{class:`tone-${item.tone}`,title:item.hint},[h('span',{},item.label),h('strong',{},[number(item.value),h('small',{},item.unit)]),h('small',{},item.hint)]))),
     h('section',{class:'community-screen-map','aria-label':(globalThis.CommunityWorkModeUi?.text("本村地图")??"本村地图")},[h('div',{ref:canvas,class:'community-screen-map-canvas'}),h('div',{class:'community-screen-map-legend'},[h('span',{},[h('i',{}),(globalThis.CommunityWorkModeUi?.text("村委会／党群服务中心")??"村委会／党群服务中心")])]),mapError.value?h('p',{class:'community-screen-map-status',role:'status'},mapError.value):null]),
     special(),
    ]),
    h('aside',{class:'community-screen-right'},[duty(),logs(),land()]),
   ]),
  ]),
 ]);
}};
