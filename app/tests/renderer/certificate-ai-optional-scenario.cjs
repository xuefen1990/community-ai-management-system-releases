'use strict';
module.exports=async({js,win,directory,store,fs,path,assert,previewCalls})=>{
 const before=await store.read(),people=JSON.stringify(before.personnel);
 await js(`(async()=>{
 const pause=__certPause,node=s=>{const n=document.querySelector(s);if(!n)throw Error('Missing '+s);return n},wait=async(f,m)=>{for(let i=0;i<600;i++){if(f())return;await pause(30)}throw Error('Timeout '+m)},click=async s=>{await wait(()=>!document.querySelector('[data-cm-busy]'),'prior action');node(s).click();await pause(70)};
 const data=await api.businessRequest({method:'PUT',path:'/api/v3/certificate-ai-draft',body:{draftId:'optional-hints-test',title:'合成选填验证证明',content:'兹证明我居居民{居民姓名}，身份证号{身份证号}，家庭总人口{家庭人口数}人。已知情况用于合成测试。',subjects:{person1:{name:'合成选填甲',temporary:true,source:'manual'}},manualValues:{},messages:[],needsMoreInfo:true,questions:['身份证号可补充','小组可补充','家庭人口可补充','专项身份可补充','其他信息可补充']}});if(!data.ok)throw Error(JSON.stringify(data));
 await click('[data-action="ai-drafts"]');await wait(()=>document.querySelector('[data-action="ai-resume"][data-id="optional-hints-test"]'),'draft listing');await click('[data-action="ai-resume"][data-id="optional-hints-test"]');await wait(()=>document.querySelector('[data-ai-session]')?.dataset.aiSession==='optional-hints-test','optional draft');await wait(()=>!document.querySelector('[data-cm-busy]'),'restored');
 if(!node('.cm-ai-questions').textContent.includes('未填写也可开具'))throw Error('Optional wording absent');if(node('[data-action="ai-issue-single"]').disabled)throw Error('Supplemental questions still block issue');
 await wait(()=>document.querySelector('[data-ai-pdf] iframe')&&node('[data-ai-preview-status]').textContent==='预览已更新','optional preview');
 window.__issueOptional=async()=>{await click('[data-action="ai-issue-single"]');await wait(()=>document.querySelector('.cm-completed'),'optional issue completed');};
 })()`);
 const preview=previewCalls.at(-1).draft.outputOverride.content;assert(preview.includes('合成选填甲'));assert(preview.includes('________'));assert(!preview.includes('{'));
 await js('__certPause(1200)');
 await fs.writeFile(path.join(directory,'ai-optional-before-issue.png'),(await win.webContents.capturePage()).toPNG());
 await js('__issueOptional()');
 const after=await store.read(),record=after.certificateRecords.find(r=>r.outputSnapshot?.title==='合成选填验证证明');
 assert(record);assert.equal(record.status,'有效');assert.equal(record.outputSnapshot.content,preview);assert(!record.outputSnapshot.content.includes('{'));assert.equal(JSON.stringify(after.personnel),people);
 await fs.writeFile(path.join(directory,'ai-optional-issued.png'),(await win.webContents.capturePage()).toPNG());
 return {optionalHintsDoNotBlockIssue:true,missingFieldsPrintBlank:true,optionalIssueSaved:true,noExtraConfirmation:true};
};
