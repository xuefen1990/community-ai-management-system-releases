'use strict';
module.exports=async({js,win,directory,store,fs,path,assert,aiCalls,certificateCalls,previewCalls})=>{
 await js(`(async()=>{
 const pause=__certPause,node=s=>{const n=document.querySelector(s);if(!n)throw Error('Missing '+s);return n},wait=async(f,m)=>{for(let i=0;i<500;i++){if(f())return;await pause(30)}throw Error('Timeout '+m)};
 await wait(()=>document.querySelector('[data-cm-template]')?.options.length>1&&!document.querySelector('.cm-loading'),'templates');
 node('[data-action="mode-ai"]').click();await wait(()=>document.querySelector('[data-ai-input]'),'AI composer');
 window.__retryPrompt='给合成临时甲拟写测试居住证明';window.__retrySession=node('[data-ai-session]').dataset.aiSession;
 const input=node('[data-ai-input]');input.value=__retryPrompt;input.dispatchEvent(new Event('input',{bubbles:true}));node('[data-action="ai-send"]').click();
 await wait(()=>document.querySelector('.cm-ai-error'),'failed model response');
 if(!node('.cm-ai-error').textContent.includes('没有返回可用正文')||/Error invoking|draft-certificate-with-ai|Error:/.test(node('.cm-ai-error').textContent))throw Error('Technical IPC error was exposed');
 if(node('[data-ai-input]').value!==__retryPrompt)throw Error('Failed input lost');
 if(!node('.cm-ai-actions').textContent.includes('已保留本次对话和输入内容'))throw Error('Draft preservation status absent');
 if(!node('[data-action="ai-issue-single"]').disabled||document.querySelector('[data-ai-pdf] iframe'))throw Error('Failure exposed an issuable proof');
 await CertificateManagementUI.flush();await pause(900);
 })()`);
 assert.equal(aiCalls.length,1,'Failure must not automatically retry a model call');
 const sessionId=await js(`__retrySession`),drafts=(await store.read()).certificateAiDrafts;
 const saved=drafts.find(d=>d.draftId===sessionId||d.id===sessionId);
 assert(saved,'Failed session must be saved');assert.equal(saved.input,'给合成临时甲拟写测试居住证明');assert.equal(saved.messages.filter(m=>m.role==='user').length,1);
 await fs.writeFile(path.join(directory,'ai-error-preserved.png'),(await win.webContents.capturePage()).toPNG());
 await js(`(async()=>{const pause=__certPause;document.querySelector('[data-action="ai-send"]').click();for(let i=0;i<500;i++){if(document.querySelector('[data-ai-pdf] iframe')&&document.querySelector('[data-ai-preview-status]').textContent==='预览已更新')break;await pause(30)}if(!document.querySelector('[data-ai-pdf] iframe'))throw Error('Manual retry did not produce PDF');if(document.querySelector('.cm-ai-error'))throw Error('Stale error after success');if(document.querySelectorAll('.cm-ai-message.is-user').length!==1)throw Error('Retry duplicated user bubble');await CertificateManagementUI.flush();})()`);
 assert.equal(aiCalls.length,2,'Only the explicit retry may make a second model call');assert.equal(aiCalls[1].messages.filter(m=>m.role==='user').length,1);assert.equal(certificateCalls.length,0);assert(previewCalls.length>0);
 await fs.writeFile(path.join(directory,'ai-manual-retry-preview.png'),(await win.webContents.capturePage()).toPNG());
 return {cleanChineseError:true,inputAndDraftPreserved:true,noAutomaticRetry:true,explicitRetryRecovers:true,noDuplicateUserMessage:true,realA4PreviewAfterRetry:true};
};
