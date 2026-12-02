import {requestReference,setReferenceContext,referenceCan,referenceStorage} from './reference300-api.mjs';
import {useDialogStore} from './vendor/assets/foundation-runtime.mjs';
const rows=value=>value?.items || [];
const keyOf=value=>{const key=String(value ?? '').replace(/[\s\u200B-\u200D\u2060\uFEFF]/gu,'');return /^\d{17}[\dXx]$/.test(key)?key.toUpperCase():key;};
export const canLand=action=>referenceCan(action,'land');
export async function readLandPeople(){
 const before=await setReferenceContext();
 const [peopleResult,groupResult]=await Promise.all([requestReference('/land-parcels/context/people'),requestReference('/land-parcels/context/village-groups')]);
 if((await setReferenceContext()).identity!==before.identity||!canLand('view'))throw Error('账号或土地权限已变化');
 const groups=new Map(rows(groupResult).map(group=>[String(group.id),group.name]));
 const people=rows(peopleResult).map(p=>({...p,id_card:p.idCard || '',group_name:groups.get(String(p.villageGroupId)) || p.villageGroupName || ''}));
 const personMap=new Map();
 for(const p of people)for(const key of [p.id,p.id_card,p.name].filter(Boolean)){const k=keyOf(key);personMap.set(k,personMap.has(k)?null:p);}
 // The reference lookup normalizes both ID cards and arbitrary external names.
 const get=personMap.get.bind(personMap),has=personMap.has.bind(personMap),set=personMap.set.bind(personMap);
 personMap.get=key=>get(keyOf(key));personMap.has=key=>has(keyOf(key));personMap.set=(key,value)=>set(keyOf(key),value);
 return {people,personMap,groups:rows(groupResult)};
}
export async function requestLandDocuments(){return requestReference('/land-parcels/attachments');}
export function landFileUrl(document){
 const pending=String(document?.relativePath || '');
 if(pending.startsWith('blob:'))return pending;
 return document?.id?'community-file://document/?id='+encodeURIComponent(document.id):'';
}
export async function archiveLandPath(input){
 const link=(input.links || []).find(link=>link.targetType==='land_parcel');
 const context=await setReferenceContext(),account=context.status.account;
 const value=link?{...input,scope:'land',landParcelId:link.landParcelId,workspaceContext:{accountId:String(account.id),ownerId:String(account.mainAccountId || account.id)}}:input;
 const result=await window.api.documentFileOperation({action:'archive',...value});
 if(!result?.success)throw Error(result?.error || '附件归档失败');
 return result;
}
export async function archiveLandFile(file,meta){const sourceFilePath=window.api.getPathForFile(file);if(!sourceFilePath)throw Error('无法读取所选文件，请重新选择');return archiveLandPath({...meta,sourceFilePath});}
export async function openLandAttachment(id){
 const context=await setReferenceContext(),account=context.status.account;
 const docs=rows(await requestLandDocuments()),document=docs.find(doc=>String(doc.id)===String(id));
 const link=document?.links?.find(link=>link.targetType==='land_parcel'&&link.landParcelId);
 if(!link)throw Error('未找到关联地块附件');
 const result=await window.api.documentFileOperation({action:'open',scope:'land',landParcelId:link.landParcelId,documentId:id,workspaceContext:{accountId:String(account.id),ownerId:String(account.mainAccountId || account.id)}});
 if(!result?.success)throw Error(result?.error || '附件打开失败');return result;
}
export async function reviewLandImport(prepared){
 if(!prepared.entries?.length)throw Error('没有可导入的地块资料');
 return useDialogStore().confirm(`准备写入 ${prepared.entries.length} 块地块，跳过 ${prepared.skippedCount || 0} 行。将保留未映射字段和已有历史记录，写入前创建备份。请核对映射及预览后确认。`,{title:'核对土地导入'});
}
export function installLandControls(){
 const apply=()=>{const host=document.querySelector('[data-testid="reference300-land"]');if(!host)return;for(const button of host.querySelectorAll('button')){const label=button.textContent.trim(),id=button.dataset.testid || '';const action=/delete-land/.test(id)||/^(删除|.*批量删除)$/.test(label)?'delete':/edit-land|transfer-land/.test(id)||/^(编辑|流转|批量流转|.*批量修改)$/.test(label)?'update':id==='btn-add-land'||/^(登记地块|新增登记地块)$/.test(label)?'create':null;if(action)button.disabled=!canLand(action);}for(const tag of host.querySelectorAll('[data-testid^="contractor-link-"]'))if(!referenceCan('view')){tag.style.pointerEvents='none';tag.title='当前账号没有居民档案查看权限';}};
 const observer=new MutationObserver(apply);observer.observe(document.body,{subtree:true,childList:true});apply();return()=>observer.disconnect();
}

export function preserveLandFieldTypes(current={},original={}){return Object.fromEntries(Object.entries(current).map(([key,value])=>[key,Object.hasOwn(original,key)&&String(original[key]??'')===String(value??'')?original[key]:value]));}

export function readLandPageSize(mode){const value=Number(referenceStorage.getItem("land-page-size-"+mode));return [10,15,20,30,50,100].includes(value)?value:15;}
export function writeLandPageSize(mode,value){referenceStorage.setItem("land-page-size-"+mode,value);}
