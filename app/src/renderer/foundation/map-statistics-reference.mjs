import {router,createElementVNode as h,createVNode as component,ref,onMounted,onBeforeUnmount} from './vendor/assets/foundation-runtime.mjs';
import {ReferenceStatisticsView} from './vendor/statistics-297.mjs';
import {loadStatistics,requestBusiness,setStatisticsScreenOpener,clearStatisticsSession,statisticsIdentity,hasRecentStatistics} from './map-statistics-api.mjs';
import {DataScreen} from './data-screen.mjs';
import {loadScript} from './extensions.mjs';
let pendingProfile=null;
function style(file){const href=new URL(file,import.meta.url).href;if(![...document.querySelectorAll('link[rel="stylesheet"]')].some(l=>l.href===href)){const link=document.createElement('link');link.rel='stylesheet';link.href=href;document.head.appendChild(link);}}
export async function loadStatisticsAssets(){style('vendor/statistics-297.css');style('map-statistics.css');style('data-screen.css');await loadScript('foundation/vendor/echarts.min.js');window.ensureEchartsReady=()=>Promise.resolve(window.echarts);}
const StatisticsPage={name:'CommunityStatisticsPage',setup(){const ready=ref(false),error=ref(''),screen=ref(null),ordinaryVisited=ref(false),summary=ref(null);let disposed=false,detailsReady=false,removeRouteHook;
 async function quickSummary(){
   try {
     const account=(await window.api.getLocalAuthStatus())?.account;
     if (!account || account.role==='member' && !account.permissions?.personnel?.includes('view')) return;
     const result=await requestBusiness({path:'/api/v3/dashboard/overview'});
     const current=(await window.api.getLocalAuthStatus())?.account;
     if (!disposed && !detailsReady && result?.overview && current?.id===account.id
       && current?.mainAccountId===account.mainAccountId
       && (current.role!=='member' || current.permissions?.personnel?.includes('view'))) summary.value=result.overview;
   } catch { /* The full statistics view handles authorization and load errors. */ }
 }
 const hideSummary=()=>{detailsReady=true;summary.value=null;};
 async function open(){try{await loadStatisticsAssets();const identity=await statisticsIdentity();const profile=pendingProfile?._identity===identity?pendingProfile:await loadStatistics();pendingProfile=null;if(!disposed)screen.value=profile;}catch(cause){if(!disposed)error.value=cause.message;}}
 const routeChanged=()=>{if(router.currentRoute.value.query.screen==='1')void open();else{ordinaryVisited.value=true;screen.value=null;}};
 onMounted(async()=>{removeRouteHook=router.afterEach(routeChanged);window.addEventListener('community-statistics-ready',hideSummary);if(router.currentRoute.value.query.screen!=='1'&&!hasRecentStatistics())void quickSummary();try{await loadStatisticsAssets();if(!disposed){ready.value=true;routeChanged();}}catch(cause){if(!disposed)error.value=cause.message;}});
 onBeforeUnmount(()=>{disposed=true;removeRouteHook?.();window.removeEventListener('community-statistics-ready',hideSummary);clearStatisticsSession();});
 const close=()=>{screen.value=null;void router.replace({path:'/statistics',query:{}});};
 return()=>h('div',{class:'community-statistics-reference','data-testid':'community-statistics-reference'},[
   error.value?h('p',{role:'alert'},error.value):null,
   summary.value ? h('div',{class:'community-statistics-quick-summary',role:'region','aria-label':(globalThis.CommunityWorkModeUi?.text("居民统计速览")??"居民统计速览")},[
     h('span',{},[(globalThis.CommunityWorkModeUi?.text("在册居民 ")??"在册居民 "),h('strong',{},Number(summary.value.totalActivePeople).toLocaleString('zh-CN')),' 人']),
     h('span',{},['在册户数 ',h('strong',{},Number(summary.value.totalHouseholds).toLocaleString('zh-CN')),' 户']),
     h('span',{role:'status'},'正在加载分类统计和图表…'),
   ]) : null,
   ready.value?(ordinaryVisited.value?component(ReferenceStatisticsView):null):h('p',{role:'status'},'正在加载统计组件…'),
   screen.value?component(DataScreen,{profile:screen.value,onClose:close}):null,
 ]);
}};
export function installMapStatisticsReference(){
 style('map-statistics.css');style('data-screen.css');
 window.addEventListener('product-auth-required',()=>{pendingProfile=null;clearStatisticsSession({discard:true});});
 setStatisticsScreenOpener(async profile=>{
   pendingProfile=profile||null;
   if(router.currentRoute.value.path==='/statistics'&&router.currentRoute.value.query.screen==='1')await router.replace({path:'/statistics',query:{}});
   await router.push({path:'/statistics',query:{screen:'1'}});
 });
 const existing=router.getRoutes().find(r=>r.name==='statistics');
 router.addRoute({name:'statistics',path:'/statistics',component:StatisticsPage,meta:{...existing?.meta,menuKey:'statistics',tabId:'tab-statistics',requiresAuth:true}});
 // The shell can resolve a remembered hash while the replacement mounts.
 void router.isReady().then(()=>{
   const route=router.currentRoute.value;
   if(route.path==='/statistics'&&route.matched.at(-1)?.components?.default!==StatisticsPage)return router.replace(route.fullPath);
 });
}
