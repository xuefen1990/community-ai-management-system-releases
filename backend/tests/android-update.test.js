'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {createHash}=require('node:crypto');
test('Android APK update metadata, install numbers, permissions and resumable download',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'village-apk-updates-'));
 const port=await new Promise(resolve=>{const s=net.createServer().listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
 const base=`http://127.0.0.1:${port}`;
 const child=spawn(process.execPath,['src/index.js'],{cwd:path.join(__dirname,'..'),env:{...process.env,NODE_ENV:'test',PORT:String(port),DB_PATH:path.join(dir,'db.json'),UPDATE_FILES_DIR:path.join(dir,'updates'),JWT_SECRET:'synthetic-update-test',ADMIN_PHONE:'13800000000',ADMIN_PASSWORD:'synthetic-admin-old'},stdio:'ignore'});
 t.after(async()=>{child.kill();await new Promise(r=>child.once('exit',r));await fs.rm(dir,{recursive:true,force:true});});
 for(let i=0;i<80;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{} await new Promise(r=>setTimeout(r,50));}
 async function post(route,body,token){return fetch(base+route,{method:route==='/api/auth/password'?'PUT':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});}
 let auth=await(await post('/api/auth/login',{phone:'13800000000',password:'synthetic-admin-old'})).json();
 assert.equal((await post('/api/auth/password',{oldPassword:'synthetic-admin-old',newPassword:'synthetic-admin-new'},auth.token)).status,200);
 auth=await(await post('/api/auth/login',{phone:'13800000000',password:'synthetic-admin-new'})).json();
 const payload=Buffer.from('PK synthetic APK service fixture, verified client-side before installation');
 const metadata={version:'1.3.9',versionCode:'6',applicationId:'cn.xuefeng.village',minSdkVersion:'26',certificateSha256:'b'.repeat(64),platform:'android',packageType:'apk',channel:'stable'};
 async function publish(overrides={},token=auth.token){const form=new FormData();for(const [k,v]of Object.entries({...metadata,...overrides}))form.set(k,v);form.set('file',new Blob([payload]),'village-1.3.9.apk');return fetch(base+'/api/update/publish',{method:'POST',headers:token?{Authorization:`Bearer ${token}`}:{},body:form});}
 assert.equal((await publish({},null)).status,401);
 assert.equal((await publish({versionCode:''})).status,400);
 assert.equal((await publish({certificateSha256:'invalid'})).status,400);
 assert.equal((await publish({platform:'darwin-arm64'})).status,400);
 assert.equal((await publish({packageType:'zip'})).status,400);
 const response=await publish();assert.equal(response.status,201);const v=(await response.json()).version;assert.equal(v.versionCode,6);
 let result=await(await fetch(base+'/api/update/check?platform=android&version=1.3.8&versionCode=5')).json();
 assert.equal(result.hasUpdate,true);assert.equal(result.packageType,'apk');assert.equal(result.applicationId,metadata.applicationId);assert.equal(result.fileHash,createHash('sha256').update(payload).digest('hex'));
 const download=base+result.downloadUrl;assert.deepEqual(Buffer.from(await(await fetch(download)).arrayBuffer()),payload);
 const partial=await fetch(download,{headers:{Range:'bytes=3-'}});assert.equal(partial.status,206);assert.equal(partial.headers.get('content-range'),`bytes 3-${payload.length-1}/${payload.length}`);assert.deepEqual(Buffer.from(await partial.arrayBuffer()),payload.subarray(3));
 result=await(await fetch(base+'/api/update/check?platform=android&version=0.0.1&versionCode=6')).json();assert.equal(result.hasUpdate,false);
 result=await(await fetch(base+'/api/update/check?platform=android&version=9.0.0&versionCode=5')).json();assert.equal(result.hasUpdate,true,'Android install number is authoritative');
 assert.equal((await fetch(base+'/api/update/check?platform=android&versionCode=bad')).status,400);
 assert.equal((await publish({version:'1.4.0'})).status,409,'Same install number cannot be registered twice');
 const next=await publish({version:'1.3.10',versionCode:'7'});assert.equal(next.status,201);
 result=await(await fetch(base+'/api/update/check?platform=android&versionCode=6')).json();assert.equal(result.versionCode,7);
 assert.equal((await fetch(base+'/api/update/electron/latest-mac.yml')).status,404);
 const admin=await fetch(base+'/admin/');assert.match(await admin.text(),/安卓 APK/);
});
