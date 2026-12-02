'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {LanWorkspaceService}=require('../../src/main/lan-workspace-service');
const {RemoteDatabaseStore}=require('../../src/main/remote-database-store');
const S=require('../../src/main/foundation-certificate-service'),M=require('../../src/shared/certificate-management-model');
const now=()=>new Date('2026-11-15T10:00:00Z'),uuid=()=>require('node:crypto').randomUUID();
test('manual identity is checked without rejecting an unchanged historical archive card',()=>{
 const db={personnel:[{id:'p1',name:'合成档案',id_card:'legacy-card'}]};const t=S.mutateCertificateResource(db,'POST','/certificate-templates',{name:'合成',title:'证明',content:'合成正文'}, {now,uuid}).item;
 const issue=p=>S.mutateCertificateResource(db,'POST','/certificate-records',{...M.createCertificateDraft(t,{subjects:{person1:p}}),issue:true},{now,uuid});
 assert.throws(()=>issue({name:'合成临时',idCard:'123'}),/身份证号不正确/);assert(issue({id:'p1',name:'合成档案',idCard:'legacy-card'}).record);
});
test('restoring system defaults publishes a new version and retains all previous versions',()=>{
 const db={};const base=S.templateRows(db)[0];const published=S.mutateCertificateResource(db,'POST','/certificate-templates/'+base.id+'/publish',{changes:{title:'合成修改'}},{now,uuid}).item;
 S.mutateCertificateResource(db,'POST','/certificate-templates/restore-defaults',{}, {now,uuid});const restored=S.templateRows(db).find(t=>t.id===base.id);assert.equal(restored.currentVersion,published.currentVersion+1);assert.equal(restored.versions[1].title,'合成修改');assert.equal(restored.title,base.title);
});
test('authoritative shared host enforces certificate and resident permissions and serializes conflicting saves',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'certificate-host-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const profiles={owner:{id:'owner',mainAccountId:'owner',role:'main_account',isActive:true},viewer:{id:'viewer',mainAccountId:'owner',role:'member',isActive:true,permissions:{certificate:['view']}},editor:{id:'editor',mainAccountId:'owner',role:'member',isActive:true,permissions:{certificate:['view','create','update'],personnel:['view']}},other:{id:'other',mainAccountId:'elsewhere',role:'main_account',isActive:true}};
 const service=new LanWorkspaceService({userDataPath:root,port:0,mobilePort:0,miniProgramPort:0,host:'127.0.0.1',discovery:false,fetchImpl:async(url,options)=>({ok:true,status:200,json:async()=>url.endsWith('/entitlement')?{valid:true,plan:'permanent'}:{user:profiles[options.headers.Authorization.replace('Bearer ','')]}})});
 await service.initialize({ownerId:'owner',cloudBaseUrl:'https://synthetic.invalid',data:{personnel:[{id:'p',name:'合成居民'}]}});t.after(()=>service.stop());
 const call=async(token,method,p,body)=>{const r=await fetch('http://127.0.0.1:'+service.info().port+'/api/unit/workspace/business',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({method,path:'/api/v3'+p,body})});return {status:r.status,data:await r.json()};};
 assert.equal((await call('other','GET','/certificate-records')).status,403);
 const denied=await call('viewer','POST','/certificate-templates',{name:'无权限'});assert(denied.status===403||denied.data.ok===false);
 const hidden=await call('viewer','GET','/certificate-residents?keyword=合成');assert(hidden.status===403||hidden.data.ok===false);
 const made=await call('owner','POST','/certificate-templates',{name:'合成测试',title:'证明',content:'合成正文'});assert.equal(made.data.ok,true);const template=made.data.data.item;
 const draft=await call('owner','POST','/certificate-records',M.createCertificateDraft(template));assert(draft.data.ok);const row=draft.data.data.item;
 const edits=await Promise.all(['A','B'].map(value=>call('owner','PATCH','/certificate-records/'+row.id,{baseVersion:row.version,changes:{values:{purpose:value}}})));assert.equal(edits.filter(r=>r.data.ok===true).length,1);assert.equal(edits.filter(r=>r.data.ok===false).length,1);assert.equal((await service.readWorkspace()).data.certificateRecords.length,1);
});
test('remote certificate response from a replaced workspace is not accepted',async()=>{
 const store=Object.create(RemoteDatabaseStore.prototype);let workspace=0,cleared=false;store.getWorkspaceStatus=async()=>({hasSharedWorkspace:true,workspaceKey:String(workspace)});store.activateWorkspace=async()=>{};store.clearSnapshot=()=>{cleared=true;};store.authService={request:async()=>{workspace=1;return {ok:true};}};await assert.rejects(()=>store.requestCertificateBusiness({path:'/api/v3/certificate-records',method:'GET'}),/工作区已变化/);assert(cleared);
});
