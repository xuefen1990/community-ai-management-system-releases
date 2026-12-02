import {toIpcData} from './ipc-data.mjs';
import {useDialogStore,usePersonnelStore} from './vendor/assets/foundation-runtime.mjs';
import {createResidentCollectionLoader} from './resident-collection-loader.mjs';
const residentCollections = createResidentCollectionLoader(path => requestReference(path), {
  checkRevisions: () => requestReference('/people/collection-revisions'),
});
let context=null,namespace='signed-out',epoch=0,mapHasKey=false;
export async function setReferenceContext(){const status=await window.api.getLocalAuthStatus();if(!status?.authenticated||!['trial','licensed'].includes(status.entitlement?.type))throw Error('请先登录有效账号');const a=status.account;const identity=JSON.stringify([a?.id,a?.mainAccountId,status.workspaceId]);if(identity!==namespace){epoch++;namespace=identity;}context={status,identity};return context;}
export function clearReferenceContext(){epoch++;namespace='signed-out';context=null;residentCollections.clear();}
export function readResidentCollections(options={}){
 if(!context?.status?.authenticated)throw Error('请先登录有效账号');
 const account=context.status.account;
 return residentCollections.read({...options,identity:JSON.stringify([context.identity,account?.role,account?.permissions||{}])});
}
export function referenceCan(action,module="personnel"){const a=context?.status?.account;if(!a||!context?.status?.authenticated)return false;return a.role!=='member'||(a.permissions?.[module]||[]).includes('view')&&(a.permissions?.[module]||[]).includes(action);}
export function referenceOwner(){const a=context?.status?.account;return a&&['main_account','unit_admin'].includes(a.role)&&String(a.mainAccountId||a.id)===String(a.id);}
export const referenceStorage={getItem(key){const stored=localStorage.getItem(`community300:${namespace}:${key}`);return stored??(/stats_expanded|sensitive_visible/.test(key)?localStorage.getItem(key):null);},setItem(key,value){localStorage.setItem(`community300:${namespace}:${key}`,String(value));},removeItem(key){localStorage.removeItem(`community300:${namespace}:${key}`);}};
export function readResidentPageSize(){const preferred=Number(referenceStorage.getItem('personnel-page-size')||usePersonnelStore().pageSize);return[10,15,20,30,50,100].includes(preferred)?preferred:15;}
export function writeResidentPageSize(value){referenceStorage.setItem('personnel-page-size',value);}
export async function requestReference(input,options={}){const args=typeof input==='string'?{path:input,...options}:input;const path=args.path.startsWith('/api/v3')?args.path:'/api/v3'+args.path;const request=toIpcData({...args,path});if(String(request.method||'GET').toUpperCase()!=='GET'&&context?.status?.account){const account=context.status.account;request.body={...request.body,workspaceContext:request.body?.workspaceContext||{accountId:String(account.id),ownerId:String(account.mainAccountId||account.id)}};}const result=await window.api.businessRequest(request);if(!result?.ok)throw Object.assign(Error(result?.error?.message||'业务操作失败'),{code:result?.error?.code});return result.data;}
export const referenceToast=Object.fromEntries(['success','error','warning','info'].map(type=>[type,value=>useDialogStore().notify({type,message:typeof value==='string'?value:value?.message||''})]));referenceToast.closeAll=()=>{};
export async function loadLeaflet(){mapHasKey=(await window.api.getMapServiceConfig()).hasApiKey;return(await import('./map-settings-panel.mjs')).loadMapLibrary();}
export const suggestedRoof=ring=>Object.assign(ring,{suggested:true});
export async function openReferenceScreen(){const api=await import('./map-statistics-api.mjs');return api.openStatisticsScreen(await api.loadStatistics());}
// Every provider uses the existing native bridge. No renderer credentials or
// localhost file servers, and no arbitrary network address is accepted.
export function bridgeTile(L,url,options={}){
 const type=String(url).includes('/ortho-tiles/')?'ortho':String(url).includes('T=cia_w')?'cia_w':String(url).includes('T=img_w')?'img_w':String(url).includes('google.com')?'google':String(url).includes('World_Transportation')?'transport':String(url).includes('World_Boundaries_and_Places')?'places':String(url).includes('World_Imagery')?'esri':null;
 if(!type)throw Error('地图图源不在支持列表');
 const Tile=L.GridLayer.extend({createTile(coords,done){if(['cia_w','img_w'].includes(type)&&!mapHasKey){const empty=document.createElement('div');empty.setAttribute('role','presentation');queueMicrotask(()=>{window.dispatchEvent(new CustomEvent('community-map-tile-error',{detail:{type}}));done(null,empty);});return empty;}const tile=document.createElement('img');tile.alt='';tile.setAttribute('role','presentation');const token=epoch;window.api.getVillageMapTile({type,x:coords.x,y:coords.y,z:coords.z}).then(bytes=>{if(token!==epoch||tile._removed)return;const object=URL.createObjectURL(new Blob([bytes]));tile._object=object;tile.onload=()=>{URL.revokeObjectURL(object);tile._object=null;if(!tile._removed&&token===epoch)done(null,tile);};tile.onerror=()=>{URL.revokeObjectURL(object);tile._object=null;done(Error('图源加载失败'),tile);};tile.src=object;}).catch(error=>{if(!tile._removed&&token===epoch)done(error,tile);});return tile;}});
 // Keep the displayed level while zooming; load the final level after the
 // transition instead of replacing images at each intermediate scale.
 const layer=new Tile({...options,maxZoom:23,updateWhenZooming:false,keepBuffer:3,attribution:({esri:'© Esri',google:'© Google',img_w:'© 天地图',cia_w:'© 天地图',transport:'© Esri',places:'© Esri',ortho:'本地航拍'})[type]});layer.on('tileunload',({tile})=>{tile._removed=true;if(tile._object)URL.revokeObjectURL(tile._object);});layer.on('tileerror',()=>{window.dispatchEvent(new CustomEvent('community-map-tile-error',{detail:{type}}));});return layer;
}
export function createMapSession(settings,onChange,getFeatures=()=>[]){
 let version=settings._mapBuildingsVersion,disposed=false,queue=Promise.resolve(),observer,host,errorPanel;
 const identity=namespace,knownIds=new Set(),account=context?.status?.account,workspaceContext={accountId:String(account?.id||''),ownerId:String(account?.mainAccountId||account?.id||'')};
 try{for(const feature of JSON.parse(settings.map_buildings_geojson||'{"features":[]}').features)knownIds.add(String(feature.id));}catch{}
 const fingerprint=value=>JSON.stringify(toIpcData(value));
 async function active(){
  if(disposed||identity!==namespace)throw Error('账号或页面已变化，请重新打开地图');
  await setReferenceContext();
  if(identity!==namespace)throw Error('账号已变化，请重新打开地图');
  if(!referenceCan('view')){onChange([]);throw Error('地图查看权限已被撤销');}
 }
 function accept(result){version=result.version;knownIds.clear();for(const feature of result.features)knownIds.add(String(feature.id));}
 function clearFailure(){errorPanel?.remove();errorPanel=null;}
 function showFailure(error){
  if(!host||disposed)return;clearFailure();errorPanel=document.createElement('div');errorPanel.className='reference300-save-failure';errorPanel.setAttribute('role','alert');
  const message=document.createElement('span');message.textContent='房屋标记尚未保存：'+error.message;errorPanel.append(message);
  const exportButton=document.createElement('button');exportButton.textContent='导出本页标记';exportButton.type='button';exportButton.onclick=()=>{
   const blob=new Blob([JSON.stringify({type:'FeatureCollection',features:toIpcData(getFeatures())},null,2)],{type:'application/geo+json'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='未保存的房屋标记.geojson';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };errorPanel.append(exportButton);
  const reload=document.createElement('button');reload.textContent='重新读取主电脑';reload.type='button';reload.onclick=async()=>{
   if(!await useDialogStore().confirm('重新读取将放弃本页尚未保存的房屋修改。建议先导出留存，是否继续？',{title:'核对房屋版本'}))return;
   try{await active();const current=await requestReference('/map-buildings');await active();accept(current);onChange(current.features);clearFailure();}catch(error){referenceToast.error(error.message);}
  };errorPanel.append(reload);host.append(errorPanel);
 }
 function enqueue(work){const next=queue.catch(()=>{}).then(work);queue=next;return next;}
 async function commit(geojson,{replace,viewport,originalFingerprint}){
  await active();
  try{
   const result=await requestReference({method:'POST',path:'/map-buildings/import',body:{workspaceContext,baseVersion:version,replace,confirm:replace?'替换房屋标记':undefined,geojson,viewport:referenceCan('update')?viewport:undefined}});
   await active();accept(result);
   // An earlier response must not erase another house being drawn meanwhile.
   if(originalFingerprint===fingerprint(getFeatures()))onChange(result.features);
   clearFailure();
   if(viewport&&referenceCan('update'))window.dispatchEvent(new CustomEvent('community-map-settings-changed',{detail:{map_center_coordinates:JSON.stringify(viewport.center),map_zoom_level:String(viewport.zoom)}}));
   return result;
  }catch(error){showFailure(error);throw error;}
 }
 return {
  can:referenceCan,
  canEdit:feature=>referenceCan('update')||referenceCan('create')&&!knownIds.has(String(feature?.id)),
  save(features,viewport){const payload=toIpcData(features),originalFingerprint=fingerprint(payload);return enqueue(()=>commit({type:'FeatureCollection',features:payload},{replace:true,viewport,originalFingerprint}));},
  importBuildings(geojson,{replace=false,viewport}){const originalFingerprint=fingerprint(getFeatures()),payload=toIpcData(geojson);return enqueue(()=>commit(payload,{replace,viewport,originalFingerprint}));},
  openScreen:openReferenceScreen,
  installControls(element){
   host=element;if(!host)return;
   const apply=()=>{for(const button of host.querySelectorAll('button')){const text=button.textContent.trim();const action=/清除全部|删除房屋/.test(text)?'delete':/画矩形|画多边形|智能识房|点标记|连续标记/.test(text)?'create':/保存大屏|重标(?:村委会|居委会)|修改绑定/.test(text)?'update':null;if(action&&!referenceCan(action))button.disabled=true;if(/图源配置|更换瓦片|选择瓦片|清除图源|清除失效/.test(text)&&!referenceOwner())button.disabled=true;}};
   apply();observer=new MutationObserver(apply);observer.observe(host,{childList:true,subtree:true});
  },
  dispose(){disposed=true;observer?.disconnect();clearFailure();},
 };
}

export async function referenceDirectory(){const result={landParcels:[],documents:[],visits:[]};await Promise.all([['landParcels','/land-parcels'],['documents','/documents?storageArea=archives'],['visits','/service-records']].map(async([key,path])=>{try{const data=await requestReference(path);result[key]=data.items||[];}catch(error){if(error.code!=='FORBIDDEN')throw error;}}));return result;}

export function hasRoofPixels(image){const data=image?.data;if(!data?.length)return false;let min=255,max=0,visible=0;for(let i=0;i<data.length;i+=16){if(data[i+3]>0){visible++;const value=(data[i]+data[i+1]+data[i+2])/3;min=Math.min(min,value);max=Math.max(max,value);}}return visible>20&&max-min>8;}
export function buildingContains(feature,person,lookup){const props=feature?.properties||{};const id=String(person.id||'');if(props.person_id){const primary=lookup.personIdMap?.get(String(props.person_id));return String(props.person_id)===id||(primary?.familyMembers||[]).some(member=>String(member.id)===id);}return !!person.idCard&&String(props.id_card||'')===String(person.idCard);}

export async function captureReferenceGuard(module="personnel"){const before=await setReferenceContext();return async()=>{const after=await setReferenceContext();if(before.identity!==after.identity||!referenceCan('view',module))throw Error('账号或查看权限已变化，请重新打开页面');};}

export function mapText(value){const span=document.createElement('span');span.textContent=String(value??'');return span;}
export function escapeMapDetails(value){if(typeof value==='string')return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));if(Array.isArray(value))return value.map(escapeMapDetails);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,escapeMapDetails(v)]));return value;}

export function boundPeopleCount(people=[],ids=new Set()){return people.filter(person=>person.id?ids?.has(String(person.id)):person.idCard&&ids?.has(String(person.idCard))).length;}
