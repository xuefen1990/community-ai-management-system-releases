'use strict';
const acorn = require('../app/node_modules/acorn');
function once(text, from, to) { if (text.split(from).length !== 2) throw Error('3.0.0 适配锚点变化: ' + from.slice(0,100)); return text.replace(from,to); }
function replaceFunction(text,name,replacement) {
 const parsed=acorn.parse('const '+text+';',{ecmaVersion:'latest',sourceType:'module'}),found=[];
 function walk(n){if(!n||typeof n!=='object')return;if(n.type==='FunctionDeclaration'&&n.id?.name===name)found.push(n);for(const v of Object.values(n))if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')walk(v);}
 walk(parsed);if(found.length!==1)throw Error('3.0.0 函数适配锚点变化: '+name);const n=found[0];return text.slice(0,n.start-6)+replacement+text.slice(n.end-6);
}
function removeHouseholdDelete(name,text){
 if(name==='D0t'&&text.includes('onDeletePerson:Ve,')){
  text=once(text,'onDeletePerson:Ve,','');
  text=replaceFunction(text,'Ve','');
 }
 if(name==='Ije'&&text.includes('member-card-delete')){
  text=once(text,'"edit-person","delete-person","add-person"','"edit-person","add-person"');
  text=once(text,',e.allowEditPerson?(y(),ue(u(xe),{key:0,class:"member-card-delete",link:"",type:"danger",size:"small",title:"删除此家庭成员","data-testid":`household-delete-person-${Fe.id}`,onClick:Nt(lt=>X.$emit("delete-person",Fe),["stop"])},{default:T(()=>[...q[48]||(q[48]=[B("删除",-1)])]),_:1},8,["data-testid","onClick"])):se("",!0)','');
 }
 return text;
}
function refreshHouseholdMembers(name,text){
 if(name==='hmt')return once(text,'onRefresh:a[12]||(a[12]=n=>t.$emit("refresh"))',
  'onRefresh:a[12]||(a[12]=n=>t.$emit("refresh",n))');
 if(name!=='D0t')return text;
 return once(text,'async function Ie(){try{const Ue=await Er();',
  'async function Ie(change){try{const [Ue]=await Promise.all([Er(),change?.membersChanged?n.load({force:!0,silent:!0}):null]);');
}
function allowReadOnlyHousehold(text){
 text=once(text,'sensitiveVisible:{type:Boolean,default:!1},allowLocateLand',
  'sensitiveVisible:{type:Boolean,default:!1},readOnly:{type:Boolean,default:!1},allowLocateLand');
 text=once(text,'s("button",{type:"button",class:"household-member-add-button","data-testid":"add-household-member",onClick:()=>foundationHouseholdMember?.open()},"＋ 添加家庭成员")',
  'e.readOnly?se("",!0):s("button",{type:"button",class:"household-member-add-button","data-testid":"add-household-member",onClick:()=>foundationHouseholdMember?.open()},"＋ 添加家庭成员")');
 return once(text,'onComplete:b},null,8,["record"])',
  'readOnly:e.readOnly,onComplete:e.readOnly?void 0:b},null,8,["record","readOnly","onComplete"])');
}
module.exports=function adapt(name,text){
 text=removeHouseholdDelete(name,text);
 text=refreshHouseholdMembers(name,text);
 if(name==='Xr'){
  text=once(text,'cc("personnel",','cc("community-personnel-300",');
  text=once(text,'x=z(15)','x=z(readResidentPageSize())');
  text=once(text,'function oe(){','ft(x,value=>writeResidentPageSize(value));function oe(){');
 }
 if(name==='D0t'){
  text=once(text,'function i(){r.value=!r.value;','let manualStats=false;function responsiveStats(){if(!manualStats)r.value=window.innerHeight>=760&&localStorage.getItem(GI)!=="false"}ia(()=>{responsiveStats();window.addEventListener("resize",responsiveStats)});Ol(()=>window.removeEventListener("resize",responsiveStats));function i(){manualStats=true;r.value=!r.value;');
  text=once(text,'async function Le(Ue){','const foundationAuditEditor=async id=>{await n.load({force:!0});const person=n.people.find(row=>String(row.id)===String(id));if(!person)throw Error("居民档案已不存在");await Le(person)};window.communityResidentEditorOpen=foundationAuditEditor;Ol(()=>{if(window.communityResidentEditorOpen===foundationAuditEditor)delete window.communityResidentEditorOpen});async function Le(Ue){');
 }
 if(name==='hMe'){
  text=once(text,'function je(ut){','function je(ut){if(foundationEditor?.sectionMode){foundationEditor.selectSection(ut);return}');
  text=once(text,'function Dt(){','function Dt(){if(foundationEditor?.sectionMode)return;');
  text=once(text,'if(ut){Object.assign(S,ut);return}','if(ut){je("sec_basic");Object.assign(S,ut);return}');
  text=once(text,'setup(e,{emit:t}){const a=e,n=t,l=','setup(e,{emit:t}){let foundationEditor=null;const a=e,n=(event,payload)=>foundationEditor?foundationEditor.handle(event,payload):t(event,payload),l=');
  text=once(text,'w.specialCustomInfo=Ht,n("save",axe(w,a.person))}return(ut,ye)=>','w.specialCustomInfo=Ht,n("save",axe(w,a.person))}foundationEditor=window.communityCreateResidentEditor?.({person:a.person,form:w,active:P,scroll:D,navigate:je,emit:t});return(ut,ye)=>');
  text=once(text,'"data-testid":"person-form-scroll-region",onScroll:Dt},[s("div",EAe','"data-testid":"person-form-scroll-region",onScroll:Dt},[s("div",{id:"foundation-resident-extra-root",class:"resident-editor-extras"}),s("div",EAe');
  text=text.replace('teleported:!0,class:"person-form-el-dialog"','teleported:!0,"before-close":()=>n("close"),class:"person-form-el-dialog"');
  text=text.replaceAll('disabled:!!e.person','disabled:!!e.person&&!foundationEditor?.identityEditing.value');
  text=once(text,'s("span",{id:"idCardHint",','s("button",{type:"button",onClick:()=>foundationEditor?.beginIdentityCorrection(),id:"idCardHint",');
  text=text.replace('A(et.value),3)', 'A(e.person?foundationEditor?.identityEditing.value?"正在更正身份证号":"更正身份证号":et.value),3)');
  text=once(text,'...Xe.value.map(ut=>"subform_"+ut.key)]);','...Xe.value.map(ut=>"subform_"+ut.key),...(a.person?["sec_accounts","sec_custom","sec_payments","sec_operations","sec_sources"]:[])]);');
  text=text.replaceAll('loading:e.saving,disabled:e.saving','loading:e.saving||foundationEditor?.saving.value,disabled:e.saving||foundationEditor?.saving.value');
 }
 if(name==='Ije'){
  // Keep our household add-member transaction and complete-dataset lookup.
  text=once(text,'setup(e,{emit:t}){var pe,J;','setup(e,{emit:t}){let foundationHouseholdMember=null;var pe,J;');
  const marker='return('; const at=text.lastIndexOf(marker); // install during setup, before render closure
  if(at<0)throw Error('家庭画像渲染入口变化');
  text=once(text,'Fe=>X.$emit("add-person",e.profile)','Fe=>foundationHouseholdMember?.open()');
  // Actual insertion is anchored to the final setup return rather than nested returns.
  const parsed=acorn.parse('const '+text+';',{ecmaVersion:'latest'});const setup=parsed.body[0].declarations[0].init.properties.find(p=>p.key.name==='setup').value;
  const ret=setup.body.body.findLast(n=>n.type==='ReturnStatement');if(!ret)throw Error('家庭画像 setup 返回缺失');
  text=text.slice(0,ret.start-6)+'foundationHouseholdMember=window.communityCreateHouseholdMemberRegistration?.({getProfile:()=>a.profile,selected:S,emit:l,dialogs:r});Ra(()=>foundationHouseholdMember?.dispose());'+text.slice(ret.start-6);
  text=once(text,'s("aside",NUe,[s("div",PUe,','s("aside",NUe,[s("div",{class:"household-member-list-header"},[s("strong",null,"家庭成员"),s("button",{type:"button",class:"household-member-add-button","data-testid":"add-household-member",onClick:()=>foundationHouseholdMember?.open()},"＋ 添加家庭成员")]),s("div",PUe,');
  text=once(text,'s("div",IUe,[s("aside",','s("div",IUe,[s("div",{id:"foundation-household-member-root",class:"foundation-household-member-root"}),s("aside",');
  text=once(text,'s("div",zUe,[s("div",HUe,','s("div",zUe,[C(ResidentHistoryPanel,{person:S.value,sensitiveVisible:a.sensitiveVisible,allowEdit:a.allowEditPerson,onEdit:person=>l("edit-person",person)},null,8,["person","sensitiveVisible","allowEdit"]),s("div",HUe,');
  text=allowReadOnlyHousehold(text);
 }
 if(name==='B2'){
  text=once(text,'async function B2(){','async function B2(){const guard=await captureReferenceGuard();');
  text=once(text,'return{people:r.map','await guard();return{people:r.map');
 }
 if(name==='YWt')text=once(text,'c&&n.set(c,b)','c&&n.set(c,n.has(c)?null:b)');
 if(name==='hKt'){
  text=once(text,'d=H(()=>a.boundIdCards?a.boundIdCards.size:0)','d=H(()=>boundPeopleCount(a.allPeople,a.boundIdCards))');
  text=once(text,'String(D.idCard||D.id_card||"").trim();return E&&!P.has(E)','String(D.id||D.idCard||D.id_card||"").trim();return E&&!P.has(E)');
 }
 if(name==='Q_') text=once(text,'l&&t&&t.has(l)?r=t.get(l):o&&a&&a.has(o)&&(r=a.get(o))','o&&a?r=a.get(o)||null:l&&t&&t.has(l)&&(r=t.get(l))');
 if(name==='tYt'){
  const boundStart=text.indexOf('const V=H('),boundEnd=text.indexOf(',O=H(',boundStart);if(boundStart<0||boundEnd<0)throw Error('整户地图绑定索引变化');
  text=text.slice(0,boundStart)+'const V=H(()=>{const ids=new Set;for(const feature of v.value){const info=Q_(feature,E.value);for(const member of info.familyMembers||[]){member.id&&ids.add(String(member.id));member.idCard&&ids.add(String(member.idCard))}const primary=info.livePerson;if(primary){ids.add(String(primary.id));primary.idCard&&ids.add(String(primary.idCard))}}return ids})'+text.slice(boundEnd);
  text=text.replaceAll('A(V.value.size)','A(boundPeopleCount(S.value,V.value))');
  text=text.replaceAll('String(Ne.idCard||Ne.id_card||"")','String(Ne.id||Ne.idCard||Ne.id_card||"")').replace('isBound:jt.has(Na)','isBound:sa.id?jt.has(String(sa.id)):jt.has(Na)');
  text=once(text,'const a=e,n=t,l=Ms()','const a=e,n=t,mapSession=createMapSession(a.settings,features=>{v.value=features;wt()},()=>v.value),l=Ms()');
  // No reference service keys, global paths or localhost HTTP fallbacks.
  text=text.replace(/const ce=\[[^\]]+\]\[0\]/,'const ce=""');
  text=text.replaceAll('map_boundary_coords:"[]",','');
  text=text.replaceAll('Je.tileLayer(', 'bridgeTile(Je,').replaceAll('window.L.tileLayer(', 'bridgeTile(window.L,');
  text=once(text,'maxZoom:20,zoomControl:!1,attributionControl:!1','maxZoom:23,zoomSnap:.25,zoomDelta:1,wheelPxPerZoomLevel:240,wheelDebounceTime:120,zoomAnimation:!0,fadeAnimation:!0,markerZoomAnimation:!0,zoomControl:!1,attributionControl:!0');
  text=once(text,'Yt>=3&&Yt<=20&&(c.value=Yt)','Yt>=3&&Yt<=23&&(c.value=Yt)');
  const save='async function go(message=""){Z();j.value="saving";try{await mapSession.save(v.value,{center:d.value,zoom:c.value});R.value=!1;j.value="saved";W.value=new Date().toLocaleTimeString();message&&Vt.success(message)}catch(error){R.value=!0;j.value="dirty";Vt.error(error.message)}}';
  text=replaceFunction(text,'go',save);
  text=replaceFunction(text,'de','async function de(){if(R.value)await go()}');
  text=replaceFunction(text,'Ye','async function Ye(){if(!d.value){Vt.warning("请先标记村委会位置");return}await go("已保存大屏视角") }');
  text=once(text,'C(u(xe),{type:"primary",onClick:kt},{default:T(()=>[...Ne[78]||(Ne[78]=[B("加载到地图",-1)])]),_:1})','C(u(xe),{type:"danger",onClick:()=>kt(true),"data-testid":"replace-map-buildings"},{default:T(()=>[B("替换全部标记")]),_:1}),C(u(xe),{type:"primary",onClick:()=>kt(false)},{default:T(()=>[B("合并导入")]),_:1})');
  text=once(text,'default:T(()=>[C(u(At),{modelValue:M.value,','default:T(()=>[s("input",{type:"file",accept:".geojson,.json","aria-label":"选择 GeoJSON 文件",onChange:async event=>{const file=event.target.files?.[0];if(!file)return;if(file.size>20*1024*1024){Vt.error("GeoJSON 文件不能超过20MB");return}M.value=await file.text()}}),C(u(At),{modelValue:M.value,');
  text=replaceFunction(text,'kt','async function kt(replace=false){try{const json=JSON.parse(M.value.trim());const features=json.type==="FeatureCollection"?json.features:json.type==="Feature"?[json]:null;if(!Array.isArray(features)||!features.length)throw Error("请选择包含房屋标记的 GeoJSON");await Ql.confirm(replace?`将替换现有 ${v.value.length} 栋房屋标记，居民档案不会删除。是否继续？`:`导入 ${features.length} 栋房屋标记，相同编号将更新。是否继续？`,replace?"确认替换房屋标记":"确认导入房屋标记");await mapSession.importBuildings({type:"FeatureCollection",features},{replace,viewport:{center:d.value,zoom:c.value}});I.value=!1;Vt.success("房屋标记已导入")}catch(error){if(error!=="cancel"&&error!=="close")Vt.error(error.message||"导入失败")}}');
  text=replaceFunction(text,'Oe','async function Oe(){try{at.value=await window.api.getOrthoTilesConfig()}catch(error){Vt.warning(error.message)}}');
  text=replaceFunction(text,'rt','async function rt(){try{const result=await window.api.selectOrthoTilesDir();if(result?.canceled)return;at.value=result;gt("ortho",{silent:!0});await It();}catch(error){Vt.error(error.message)}}');
  text=replaceFunction(text,'ct','async function ct(){try{await window.api.clearOrthoTilesConfig();at.value=await window.api.getOrthoTilesConfig();if(be.value==="ortho")gt("esri",{silent:!0})}catch(error){Vt.error(error.message)}}');
  text=replaceFunction(text,'vu','async function vu(value){return(await window.api.searchVillageMap(value)).map(row=>({name:row.name,location:`${row.center[1]},${row.center[0]}`}))}');
  text=replaceFunction(text,'Qr','async function Qr(options={}){try{r.value=!0;const found=await window.api.searchVillageMap(o.value);if(!found.length){if(!options.autoInit)Vt.warning("未找到村庄，请手动定位");return}d.value=found[0].center;ee?.setView(d.value,15);Qe();if(!options.autoInit)ie()}catch(error){if(!options.autoInit)Vt.warning(error.message)}finally{r.value=!1}}');
  text=once(text,'k.value=HWt(Je.specialCategories||[]),wt()','k.value=HWt(Je.specialCategories||[]),await window.communityRefreshSpecialCategories?.(),wt()');
  text=replaceFunction(text,'st','async function st(){await mapSession.openScreen()}');
  // The original callback fetched Leaflet from a CDN. Only use our bundled copy.
  const begin=text.indexOf('return ia(()=>{'),end=text.indexOf('),Ra(()=>{',begin);
  if(begin<0||end<0)throw Error('地图挂载回调变化');
  text=text.slice(0,begin)+'return ia(async()=>{window.addEventListener("resize",Kt);window.addEventListener("click",fa);window.addEventListener("keydown",je,!0);document.addEventListener("keydown",je,!0);await loadLeaflet();await Va();await Oe();await St();mapSession.installControls(document.getElementById("settingsMapContainer")?.closest(".community-reference300"))})'+text.slice(end+1);
  text=text.replace('draggable:!0}).addTo(ee)','draggable:mapSession.can("update")}).addTo(ee)');
  text=once(text,'Ra(()=>{qe(),Z(),','Ra(()=>{if(R.value)void go().finally(()=>mapSession.dispose());else mapSession.dispose();qe(),Z(),');
  // Avoid falsely claiming the fallback rectangle is a detected roof.
  text=once(text,'Vt.success("已自动识别房屋边界！可点击顶部【确认成房】秒级绑定村民")','Vt.info(Ne.suggested?"未识别出清晰轮廓，已生成辅助框，请调整并人工确认":"已生成候选房屋轮廓，请核对后确认成房")');
  text=text.replaceAll(',Vt.success("房屋与村民绑定信息已更新")','').replaceAll(',Vt.success("房屋要素已删除")','').replaceAll(',Vt.success(`已清空全部 ${Je} 间房屋标记`)','').replaceAll(',Vt.info("已解除该房屋的村民绑定")','');
  text=text.replaceAll('AI自动识别并绑定','生成候选轮廓并人工确认');
  text=once(text,'const jt=Q_(Je,E.value),$t=Je.properties||{},','const jt=escapeMapDetails(Q_(Je,E.value)),$t=escapeMapDetails(Je.properties||{}),');
  text=text.replace('Si.bindTooltip(qf,','Si.bindTooltip(mapText(qf),').replace('bs.bindTooltip(sv,','bs.bindTooltip(mapText(sv),');
  text=text.replaceAll('(ie(),el(jt))','(R.value=true,el(jt))');
  // Guard event handlers as well as the visible controls.
  text=replaceFunction(text,'nv','function nv(person){if(!person)return;const feature=v.value.find(feature=>buildingContains(feature,person,E.value));if(feature){_c(feature);Vt.success(`已定位至村民【${person.name}】所在家庭的房屋`)}else if(mapSession.can("create")){Ql.confirm(`该居民所在家庭尚未标记房屋，是否现在标记？`,"查人找房").then(()=>Kf(person)).catch(()=>{})}else Vt.info("该居民所在家庭尚未标记房屋") }');
  text=once(text,'function Gt(Je,Ne=null){','function Gt(Je,Ne=null){if(!mapSession.can("create")){Vt.warning("当前账号没有新增房屋权限");return}');
  text=once(text,'function el(Je){','function el(Je){if(!mapSession.canEdit(Je)){Vt.warning("当前账号没有修改房屋权限");return}');
  text=once(text,'async function Vl(Je){','async function Vl(Je){if(!mapSession.can("delete"))return;');
  text=once(text,'async function Ci(){','async function Ci(){if(!mapSession.can("delete"))return;');
  // Do not discard unknown GeoJSON properties during the import preview.
  text=text.replace('properties:{building_id:((sa=$t.properties)', 'properties:{...$t.properties,building_id:((sa=$t.properties)');
 }
 if(name==='yKt'){text=once(text,'return kKt(e,t)','return suggestedRoof(kKt(e,t))');text=once(text,'if(i&&i.imageData){','if(i&&i.imageData&&hasRoofPixels(i.imageData)){');}
 if(name==='v8')return 'async function v8(){return readLandPeople()}';
 if(name==='Mu')return 'async function Mu(){return requestLandDocuments()}';
 if(name==='Gc')return 'function Gc(e){return landFileUrl(e)}';
 if(name==='x0')return 'async function x0(id){return openLandAttachment(id)}';
 if(name==='gU')return 'async function gU(){const response=await oa({path:"/dictionaries?category=land_type"});const entries=response.items||[];return entries.length?entries:["水田","旱地","林地","宅基地","集体建设用地"].map((label,index)=>({id:"land-default-"+index,label,category:"land_type",metadata:{unit:/宅基|建设/.test(label)?"㎡":"亩"}}))}';
 if(name==='d3')return 'async function d3(){return oa({path:"/land-parcels/context/village-groups"})}';
 if(name==='wU'){
  text=once(text,'Array.isArray(e.contractor_id_cards)?a=e.contractor_id_cards.flatMap(n=>Ud(n)):','Array.isArray(e.holders)&&e.holders.length?a=e.holders.map(h=>h.personId||h.holderIdCardSnapshot||h.holderNameSnapshot).filter(Boolean):Array.isArray(e.contractor_id_cards)?a=e.contractor_id_cards.flatMap(n=>Ud(n)):');
 }
 if(name==='xU')text=once(text,'customFields:e.custom_fields||{}','customFields:preserveLandFieldTypes(e.custom_fields||{},t?.custom_fields||{})');
 if(name==='RRe')text=text.replace('const J=pe.id_card||pe.name||pe.id','const J=pe.id||pe.id_card||pe.name');
 if(name==='r3t'){
  text=text.replaceAll('window.api.readExcelColumns','window.api.readFoundationExcelColumns');
  text=once(text,'{type:"array",cellDates:!1,cellNF:!0,raw:!0}','{type:"array",cellDates:!1,cellNF:!0,raw:!0,codepage:/\\.csv$/i.test(U.name)?65001:void 0}');
  text=once(text,'if(ee.entries.length&&typeof','if(!await reviewLandImport(ee))return;if(ee.entries.length&&typeof');
  text=once(text,'await window.api.createV3ImportSnapshot(U)','await window.api.createV3ImportSnapshot({id:U,domain:"land"})');
  text=once(text,'console.warn("创建导入快照失败:",ne)','throw new Error("导入前备份失败，未写入资料："+ne.message)');
  text=once(text,'console.warn("记录导入历史日志失败:",de)','l.notify({type:"warning",message:"导入历史登记失败，导入前备份已保留："+de.message})');
 }
 if(name==='R$t'){
  text=once(text,'r=H(()=>a.contractorGroups.reduce((b,_)=>b+(_.parcelCount||0),0)),i=H(()=>a.contractorGroups.reduce((_,x)=>_+(x.totalMuArea||0),0).toFixed(2))','landUnique=H(()=>[...new Map(a.contractorGroups.flatMap(group=>group.parcels||[]).map(parcel=>[parcel.id||parcel.parcel_code,parcel])).values()]),r=H(()=>landUnique.value.length),i=H(()=>landUnique.value.filter(parcel=>or(parcel.parcel_type,a.landTypeDicts)!=="㎡").reduce((sum,parcel)=>sum+Number(parcel.area||0),0).toFixed(2)),landSquareArea=H(()=>landUnique.value.filter(parcel=>or(parcel.parcel_type,a.landTypeDicts)==="㎡").reduce((sum,parcel)=>sum+Number(parcel.area||0),0).toFixed(2))');
  text=once(text,'_[7]||(_[7]=s("span",{class:"capsule-unit"},"亩",-1))','s("span",{class:"capsule-unit"},Number(landSquareArea.value)?"亩 + "+landSquareArea.value+" ㎡":"亩")');
 }
 if(name==='ELe')text=once(text,'area:n.toFixed(2)','area:o.toFixed(2)');
 if(name==='nSt')text=text.replaceAll('确权总面积','耕林确权面积').replaceAll('全村所有在册地块确权面积汇总','按亩统计的在册耕林面积，建设用地另列平方米');
 if(name==='lWe')text=once(text,'A(E.endedAt?"已结束":u(jd)(E))','A(E.action==="register"?"登记流转":E.action==="amend"?"变更流转":E.endedAt?"已结束":u(jd)(E))');
 if(name==='MU'){
  text=once(text,'const a=z([])','const landGuard=captureReferenceGuard("land"),a=z([])');
  text=once(text,'try{const v=await d2e','try{await(await landGuard)();const v=await d2e');
  text=once(text,'l.value=!1,t==null','await(await landGuard)();l.value=!1,t==null');
 }
 if(name==='PWe'){
  text=once(text,'const a=e,n=t,l=Da()','const landGuard=captureReferenceGuard("land"),a=e,n=t,l=Da()');
  text=once(text,'try{for(const Z of W){','try{for(const Z of W){await(await landGuard)();');
  text=once(text,'A(G||"—")','A(G===false?"否":G===true?"是":G??"—")');
 }
 if(name==='WLe'){
  text=once(text,'const a=e,n=z([])','const landGuard=captureReferenceGuard("land"),a=e,n=z([])');
  text=once(text,'for(const w of[...l.value]){','for(const w of[...l.value]){await(await landGuard)();');
 }
 if(name==='N3t'){
  text=once(text,'w=z(15)','w=z(readLandPageSize("parcel"))');
  text=once(text,'V=z(15)','V=z(readLandPageSize("contractor"))');
  text=once(text,'function X(){','ft(w,value=>writeLandPageSize("parcel",value));ft(V,value=>writeLandPageSize("contractor",value));function X(){');
  text=once(text,'const t=Da(),a=Xr()','const landGuard=captureReferenceGuard("land"),t=Da(),a=Xr()');
  text=once(text,'i.value=Qe,O.value=','await(await landGuard)();i.value=Qe,O.value=');
  text=once(text,'async function dt(Ct,Qe){var wt,Et;try{','async function dt(Ct,Qe){var wt,Et;try{await(await landGuard)();');
  text=replaceFunction(text,'$e','async function $e(patch){try{await(await landGuard)();if(!canLand("update"))return;const selected=P.value?we.value:i.value.parcels.filter(p=>S.value.includes(p.parcel_code));const mapping={parcel_type:"parcelType",contract_start:"contractStart",contract_end:"contractEnd",remarks:"remarks"};const fields=Object.fromEntries(Object.entries(patch).filter(([key])=>mapping[key]).map(([key,value])=>[mapping[key],value]));await oa({path:"/land-parcels/batch-patch",method:"POST",body:{operationUuid:crypto.randomUUID(),selection:{mode:"manual",items:selected.map(p=>({id:p.id,baseVersion:p.version}))},patch:{fields}}});await fe({silent:true});ee.value=false;Ce();t.notify({type:"success",message:`已批量修改 ${selected.length} 块地块`})}catch(error){t.notify({type:"error",message:error.message})}}');

  text=text.replace('!a.loaded&&!a.loading&&await a.load','referenceCan("view")&&!a.loaded&&!a.loading&&await a.load');
  text=once(text,'ie.value=!1,de.value=null,await fe({silent:!0})','await fe({silent:!0}),ie.value=!1,de.value=null');
  text=text.replaceAll('此操作不可逆！','删除后保留恢复记录，附件与居民档案不会删除。');
  text=once(text,'function at(){','function at(){if(!canLand("create"))return;');
  text=once(text,'function Ze(Ct){','function Ze(Ct){if(!canLand("update"))return;');
  text=once(text,'async function Pe(Ct){','async function Pe(Ct){if(!canLand("delete"))return;');
  text=once(text,'async function nt(){','async function nt(){if(!canLand("delete"))return;');
  text=text.replaceAll('{Ce(),G.value=1;}', '{Ce(),k.value=1,G.value=1;}');
 }
 return require('./reference300-navigation-adaptations.cjs')(name,text);
};
module.exports.once=once;

module.exports.removeHouseholdDelete=removeHouseholdDelete;
module.exports.refreshHouseholdMembers=refreshHouseholdMembers;
module.exports.allowReadOnlyHousehold=allowReadOnlyHousehold;
