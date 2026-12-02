'use strict';
module.exports=async({js,win,directory,fs,path,assert,workspaceCalls})=>{
 await js(`(async()=>{for(let i=0;i<500;i++){if(document.querySelector('[data-cm-template]')?.options.length>1&&!document.querySelector('.cm-loading'))return;await __certPause(25)}throw Error('Templates not ready')})()`);
 const before=workspaceCalls.length;
 const result=await js(`(async()=>{
 const node=s=>{const n=document.querySelector(s);if(!n)throw Error('Missing '+s);return n},pause=__certPause,wait=async(f,m)=>{for(let i=0;i<500;i++){if(f())return;await pause(25)}throw Error('Timeout '+m)},search=value=>{const n=node('[data-template-search]');n.focus();n.value=value;n.dispatchEvent(new Event('input',{bubbles:true}));},options=()=>[...document.querySelectorAll('[data-template-suggestions] [role="option"]')];
 const original=node('[data-template-search]');search('关');if(node('[data-template-search]')!==original)throw Error('Typing rebuilt search input');if(node('[data-template-suggestions]').hidden)throw Error('Suggestions did not open');if(!options().some(n=>n.textContent.includes('亲属关系')))throw Error('Single Chinese character did not match');if(node('[data-cm-template]').value)throw Error('Typing must not automatically select a template');
 const candidateId=options()[0].dataset.id;
 original.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));original.value='guan';original.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));original.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));if(node('[data-cm-template]').value)throw Error('IME confirmation selected a template');if(node('[data-template-search]')!==original)throw Error('IME input lost DOM identity');original.value='关';original.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'关'}));
 original.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));if(original.getAttribute('aria-activedescendant')!=='cm-template-option-0')throw Error('Keyboard highlight absent');
 window.__searchExpectedId=candidateId;window.__searchNoNetwork=true;
 return {singleCharacterSuggestions:true,searchInputStable:true,imeProtected:true};})()`);
 assert.equal(workspaceCalls.length,before,'Typing and suggestion keyboard navigation must use already loaded templates');
 await fs.writeFile(path.join(directory,'proof-template-live-search.png'),(await win.webContents.capturePage()).toPNG());
 await js(`(async()=>{
 const node=s=>{const n=document.querySelector(s);if(!n)throw Error('Missing '+s);return n},pause=__certPause,wait=async(f,m)=>{for(let i=0;i<500;i++){if(f())return;await pause(25)}throw Error('Timeout '+m)},search=value=>{const n=node('[data-template-search]');n.focus();n.value=value;n.dispatchEvent(new Event('input',{bubbles:true}));},key=k=>node('[data-template-search]').dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true}));
 key('Enter');await wait(()=>node('[data-cm-template]').value===__searchExpectedId&&!document.querySelector('[data-cm-busy]'),'keyboard selection');if(!document.querySelector('[data-proof-body]'))throw Error('Selected proof did not open');
 const field=node('[data-field="manual.relationship"]');field.value='合成关系';field.dispatchEvent(new Event('input',{bubbles:true}));const body=node('[data-proof-body]');search('不会存在的证明名称');if(!node('[data-template-suggestions]').textContent.includes('没有找到'))throw Error('No-results message absent');if(node('[data-proof-body]')!==body||node('[data-field="manual.relationship"]').value!=='合成关系')throw Error('Search disturbed existing proof values');
 search('');if(document.querySelectorAll('[data-template-suggestions] [role="option"]').length<6)throw Error('Clearing query should restore all active templates');key('Escape');if(!node('[data-template-suggestions]').hidden)throw Error('Escape did not dismiss suggestions');
 search('关');node('[data-template-suggestions] button').click();await wait(()=>!document.querySelector('[data-cm-busy]'),'repeat selection');if(node('[data-field="manual.relationship"]').value!=='合成关系')throw Error('Reselecting current proof reset values');
 search('常住户籍');if(!node('[data-template-suggestions]').textContent.includes('户籍常住人口证明'))throw Error('Proof title search absent');key('Escape');
 search('土地');const outside=node('[data-proof-body]');outside.focus();node('[data-template-search]').dispatchEvent(new FocusEvent('focusout',{bubbles:true,relatedTarget:outside}));if(!node('[data-template-suggestions]').hidden)throw Error('Moving focus outside did not dismiss');
 search('关');key('ArrowUp');if(!node('[data-template-search]').getAttribute('aria-activedescendant'))throw Error('Up arrow missing');key('Escape');
 })()`);
 return {...result,keyboardSelectsProof:true,mouseSelectionPreservesValues:true,noResultsAndClear:true,searchByTitle:true,escapeAndBlurDismiss:true,localSearchWithoutRequests:true};
};
