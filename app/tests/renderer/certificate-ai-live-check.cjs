'use strict';
// Explicit opt-in only. Uses fictional facts and an empty business store. Never
// writes AI configuration, application drafts, residents, or credentials.
const {app,safeStorage}=require('electron'),fs=require('node:fs/promises'),path=require('node:path');
const directory=process.env.CERTIFICATE_TEST_DIR,profile=process.env.CERTIFICATE_AI_PROFILE;
if(!directory?.startsWith('/tmp/community-certificate-ai-')||!profile||process.env.CERTIFICATE_LIVE_AI!=='1')throw Error('Explicit isolated live AI test required');
app.setPath('userData',path.join(directory,'user-data'));const timeout=setTimeout(()=>app.exit(2),180000);
app.whenReady().then(async()=>{try{
 await fs.mkdir(directory,{recursive:true});const {AiSettingsStore}=require('../../src/main/ai-settings-store'),{AiRouter}=require('../../src/main/ai-router'),{OpenAiCompatibleClient}=require('../../src/main/openai-compatible-client'),{AiAssistantService}=require('../../src/main/ai-assistant-service'),C=require('../../src/shared/certificate-conversation');
 console.log('LIVE_AI_STAGE: reading saved secure provider configuration');const settings=new AiSettingsStore({userDataPath:profile,safeStorage}),credentials=await settings.getOnlineCredentials();if(!credentials.apiKey||!credentials.baseUrl||!credentials.model){console.log('LIVE_AI_UNAVAILABLE: No usable saved provider configuration');return;}
 const router=new AiRouter({settingsStore:settings,localRuntime:null,onlineClient:new OpenAiCompatibleClient({timeoutMs:75000})}),service=new AiAssistantService({databaseStore:{read:async()=>({})},aiRouter:router});
 const messages=[{role:'user',content:'以下均为软件验收的虚构资料，不是实际开具。请为示例居民甲拟写家庭困难情况证明，用于申请临时救助。住址为合成社区示例组，家庭3人，因本人长期治疗支出较大、收入减少导致生活困难。未提供的身份证号不要编造；本次不要求身份证号。署名为合成社区，日期2026年11月15日。'}];
 const first=await service.draftCertificateWithAi({messages,templates:[],context:{system:{organizationName:'合成社区',issuedDate:'2026-11-15'}}});
 let draft=C.merge({messages,subjects:{},manualValues:{},system:{organizationName:'合成社区',issuedDate:'2026-11-15'}},first,messages[0].content);
 messages.push({role:'assistant',content:first.reply},{role:'user',content:'只把用途改为申请临时生活救助，其余姓名、家庭3人和治疗支出的情况保持不变。'});
 const second=await service.draftCertificateWithAi({messages,templates:[],context:C.context(draft)});draft=C.merge(draft,second,messages.filter(m=>m.role==='user').map(m=>m.content).join('\n'));
 const result={actualProvider:true,calls:2,noAutomaticRetry:true,model:second.model,first,second,retainsName:draft.subjects.person1?.name==='示例居民甲',retainsFamily:JSON.stringify(draft).includes('3'),noInventedId:!/[0-9]{17}[0-9Xx]/.test(draft.content),issues:C.issues(draft)};
 await fs.writeFile(path.join(directory,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({directory,calls:2,retainsName:result.retainsName,noInventedId:result.noInventedId,needsMoreInfo:second.needsMoreInfo}));
 }catch(error){await fs.writeFile(path.join(directory,'failure.txt'),error.message);console.error(error.message);process.exitCode=1;}finally{clearTimeout(timeout);app.exit(process.exitCode||0);}});
