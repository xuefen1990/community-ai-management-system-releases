import {router,createElementVNode as h,createVNode as component,ref,watch,onMounted,onBeforeUnmount,useDialogStore} from './vendor/assets/foundation-runtime.mjs';
import {ReferenceResidentPage,ReferenceMapPage,ReferenceLandPage,useReferencePeopleStore} from './vendor/reference300.mjs';
import {installLandControls,readLandPeople} from './land300-api.mjs';
import {setReferenceContext,clearReferenceContext,requestReference,referenceCan,referenceOwner,readResidentPageSize} from './reference300-api.mjs';
function style(name){const href=new URL(name,import.meta.url).href;if([...document.querySelectorAll('link')].some(n=>n.href===href))return;const link=document.createElement('link');link.rel='stylesheet';link.href=href;document.head.appendChild(link);}
// Keep the live store's filters on a plain return. Never retain selected IDs,
// skip an explicit deep link, or skip validation of the data revisions.
const navigation = new WeakMap();
function rememberResidentFilters(store, identity) {
 if(navigation.has(store))return;
 const state={identity,filtered:false};
 navigation.set(store,state);
 const original=store.applyRouteQuery;
 store.applyRouteQuery=(query={})=>{
   const filtered=Object.keys(query||{}).length>0;
   const preserve=store.loaded && state.identity===store._communityIdentity && !filtered && !state.filtered;
   state.identity=store._communityIdentity;
   state.filtered=filtered;
   if(!preserve)return original(query);
 };
}
function page(kind){return{name:'CommunityReference300'+kind,setup(){
 const ready=ref(false),error=ref(''),settings=ref({}),tileError=ref(''),key=ref(0),keyDialog=ref(false),apiKey=ref(''),keySaving=ref(false);
 const permissionModule=kind==='Land'?'land':'personnel',can=action=>referenceCan(action,permissionModule);
 const store=useReferencePeopleStore();let landControls,disposed=false,identity='',guardTimer,guarding=false;
 // The imported list replaces the entire snapshot after every edit. Make
 // only its array shallow to avoid tracking every field in thousands of rows.
 // Older runtimes without a raw target use the ordinary reactive list.
 if(kind==='Resident')watch(()=>store.people,rows=>{
   const raw=rows?.__v_raw;
   if(identity && identity===store._communityIdentity && Array.isArray(raw) && raw.length>1000){
     store.people=Object.freeze(raw.slice());
   }
 },{flush:'sync'});
 function deny(message){if(disposed)return;ready.value=false;keyDialog.value=false;apiKey.value='';settings.value={};error.value=message;store.clearSelection();store.invalidate();for(const field of ['people','households','villageGroups','specialCategories','householdLinkGroups'])store[field]=[];}
 async function guard(){if(disposed||guarding)return;guarding=true;try{const current=await setReferenceContext();if(identity&&current.identity!==identity)deny('账号已切换，请重新打开页面');else if(!can('view'))deny('当前页面的查看权限已被撤销');}catch(e){deny(e.message);}finally{guarding=false;}}
 async function load(){try{const current=await setReferenceContext();identity=current.identity;if(store._communityIdentity!==identity){store.clearSelection();store.invalidate();store.resetFilters();for(const field of ['people','households','villageGroups','specialCategories','householdLinkGroups'])store[field]=[];store._communityIdentity=identity;}if(kind==='Land'){const context=await readLandPeople();store.villageGroups=context.groups;}if(kind==='Resident'){rememberResidentFilters(store,identity);store.pageSize=readResidentPageSize();}if(!can('view'))throw Error('当前账号没有此页面的查看权限');if(kind==='Map'){const [rows,buildings]=await Promise.all([requestReference('/system-settings'),requestReference('/map-buildings')]);if((await setReferenceContext()).identity!==identity)throw Error('账号已切换，请重新打开页面');settings.value={...Object.fromEntries((rows.items||rows||[]).map(r=>[r.key,r.value])),map_buildings_geojson:JSON.stringify(buildings),_mapBuildingsVersion:buildings.version};}if(!disposed){ready.value=true;key.value++;}}catch(cause){deny(cause.message);}}
 const refresh=event=>{if(!disposed&&kind==='Resident'&&!event?.detail?.refreshed)void store.load({force:true});};
 const tileFail=e=>{tileError.value=e.detail?.type==='ortho'?'航拍瓦片未找到，请检查图源目录和缩放范围。':e.detail?.type==='cia_w'?'文字图层暂不可用；天地图文字图层需要配置自己的地图密钥。':'在线底图暂不可用，请检查网络或地图密钥。';};
 const authLost=()=>deny('登录或授权状态已变化，请重新登录');
 onMounted(()=>{if(kind==='Land')landControls=installLandControls();style('vendor/reference300.css');style('reference300.css');window.addEventListener('community-resident-editor-closed',refresh);window.addEventListener('community-map-tile-error',tileFail);window.addEventListener('focus',guard);window.addEventListener('product-auth-required',authLost);guardTimer=setInterval(guard,15000);void load();});
 onBeforeUnmount(()=>{disposed=true;landControls?.();clearInterval(guardTimer);window.removeEventListener('focus',guard);window.removeEventListener('product-auth-required',authLost);window.removeEventListener('community-resident-editor-closed',refresh);window.removeEventListener('community-map-tile-error',tileFail);if(kind==='Resident')store.clearSelection();});
 async function saveKey(clear=false){keySaving.value=true;try{await window.api.saveMapServiceConfig({apiKey:apiKey.value,clear});apiKey.value='';keyDialog.value=false;tileError.value='';key.value++;}catch(e){error.value=e.message;}finally{keySaving.value=false;}}
 const button=(label,action,props={})=>h('button',{type:'button',onClick:action,...props},label);
 return()=>h('section',{class:'community-reference300 '+(kind==='Map'?'reference300-map':kind==='Land'?'reference300-land':'reference300-residents'),'data-testid':kind==='Map'?'reference300-map':kind==='Land'?'reference300-land':'reference300-residents'},[
  error.value?h('p',{role:'alert',class:'reference300-notice'},error.value):null,
  kind==='Map'&&ready.value&&referenceOwner()?button('地图密钥',()=>keyDialog.value=true,{class:'reference300-key-entry'}):null,
  tileError.value&&kind==='Map'?h('div',{role:'status',class:'reference300-tile-notice'},[h('span',{},tileError.value),referenceOwner()?button('配置地图密钥',()=>keyDialog.value=true):null,button('×',()=>tileError.value='',{'aria-label':'关闭图源提示'})]):null,
  ready.value?component(kind==='Map'?ReferenceMapPage:kind==='Land'?ReferenceLandPage:ReferenceResidentPage,{key:key.value,...(kind==='Map'?{settings:settings.value}:{})}):!error.value?h('p',{role:'status'},'正在读取本机资料…'):null,
  keyDialog.value?h('div',{class:'reference300-key-backdrop'},[h('form',{class:'reference300-key-dialog',role:'dialog','aria-modal':'true','aria-label':'本机地图密钥',onSubmit:event=>{event.preventDefault();void saveKey();}},[h('h3',{},'本机地图服务密钥'),h('p',{},'填写你自己的天地图服务密钥，用于寻村和天地图图层。密钥保存在本机安全存储。'),h('input',{type:'password',autocomplete:'new-password',value:apiKey.value,'aria-label':'天地图服务密钥',onInput:event=>apiKey.value=event.target.value}),h('div',{},[button('取消',()=>{keyDialog.value=false;apiKey.value='';}),button('清除密钥',()=>saveKey(true),{disabled:keySaving.value}),h('button',{type:'submit',disabled:keySaving.value||!apiKey.value.trim()},keySaving.value?'保存中…':'保存密钥')])])]):null,
 ]);
}};}
export const VillageMapPage=page('Map');
export const ResidentPage=page('Resident');
export const LandPage=page('Land');
export function installReference300(){
 window.addEventListener('funds-open-history',async event=>{try{await router.push('/funds');for(let i=0;i<120&&!document.querySelector('#cf-view');i++)await new Promise(r=>setTimeout(r,25));await window.ContractFeeWorkspace.openHistory(event.detail||{});}catch(error){useDialogStore().notify({type:'error',message:error.message});}});
 window.addEventListener('funds-open-project',async event=>{try{await router.push('/funds');for(let i=0;i<120&&!document.querySelector('#cf-view');i++)await new Promise(r=>setTimeout(r,25));await window.ContractFeeWorkspace.openWorkbook(event.detail.projectId);
 if(event.detail.draft)await window.FundsWorkbookUI.previewDraft(event.detail.draft);}catch(error){useDialogStore().notify({type:'error',message:error.message});}});
 window.addEventListener('funds-workbook-resident',async event=>{try{const result=await window.api.businessRequest({path:'/api/v3/people/editor?id='+encodeURIComponent(event.detail.personId)});if(!result.ok)throw Error(result.error.message);await router.push('/personnel');const store=useReferencePeopleStore();await store.load({force:true});store.filters.search=result.data.person.idCard||result.data.person.id_card||result.data.person.name;store.page=1;for(let i=0;i<120;i++){const element=document.querySelector('[data-testid="person-name-'+CSS.escape(event.detail.personId)+'"]');if(element){element.click();return;}await new Promise(r=>setTimeout(r,25));}throw Error('已打开居民页面，请按姓名查看档案');}catch(error){useDialogStore().notify({type:'error',message:error.message});}});
style('vendor/reference300.css');style('reference300.css');const old=router.getRoutes().find(r=>r.name==='personnel');router.addRoute({name:'personnel',path:'/personnel',component:ResidentPage,meta:{...old?.meta,requiresAuth:true,menuKey:'personnel',tabId:'tab-personnel'}});const land=router.getRoutes().find(r=>r.name==='land');router.addRoute({name:'land',path:'/land',component:LandPage,meta:{...land?.meta,requiresAuth:true,menuKey:'land',tabId:'tab-land'}});window.addEventListener('product-auth-required',clearReferenceContext);
 // The remembered hash can resolve before the dynamically installed pages.
 // Resolve it again only when its matched record is still the old one.
 void router.isReady().then(()=>{const current=router.currentRoute.value;if(!['/personnel','/village-map','/land'].includes(current.path))return;const next=router.resolve(current.fullPath);if(current.matched.at(-1)!==next.matched.at(-1))return router.replace(current.fullPath);});
}
