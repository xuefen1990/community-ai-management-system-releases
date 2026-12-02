'use strict';
(function(root){
 function create({getSnapshot,getHost,request,delay=700}){
  let desired=null,last=null,running=false,timer=null,failedKey='',generation=0,page=1,fit='width';
  const query=s=>getHost()?.querySelector(s);
  const status=message=>{const n=query('[data-ai-preview-status]');if(n)n.textContent=message;};
  function counters(){const n=query('[data-ai-preview-pages]');if(n)n.textContent=last?`第 ${page} / ${last.pages} 页`:'A4 · 纵向';for(const [action,disabled]of [['ai-preview-prev',!last||page<=1],['ai-preview-next',!last||page>=last.pages]]){const b=query(`[data-action="${action}"]`);if(b)b.disabled=disabled;}}
  function display(){const box=query('[data-ai-pdf]');if(!box||!last)return;let frame=box.querySelector('iframe');if(!frame){box.textContent='';frame=document.createElement('iframe');frame.title='A4 真实分页打印预览';box.appendChild(frame);}const src=last.url+`#page=${page}&toolbar=0&navpanes=0&view=${fit==='page'?'Fit':'FitH'}`;if(frame.getAttribute('src')!==src)frame.setAttribute('src',src);counters();}
  function clear(){clearTimeout(timer);desired=null;failedKey='';generation++;if(last)URL.revokeObjectURL(last.url);last=null;page=1;const box=query('[data-ai-pdf]');if(box)box.innerHTML='<div class="cm-ai-blank-paper" aria-label="空白 A4 纸"><span>在左侧说明开具事项，生成后在这里预览</span></div>';status('等待生成正文');counters();}
  async function generate(){timer=null;if(running||!desired||desired.key===last?.key||desired.key===failedKey)return;const job=desired,token=generation;running=true;status(last?'正在更新预览…':'正在生成分页预览…');
   try{const result=await request(job.value);if(token!==generation||job.key!==desired?.key||getSnapshot()?.session!==job.session)return;const bytes=Uint8Array.from(atob(result.pdfBase64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),old=last;last={key:job.key,session:job.session,url,pages:Math.max(1,Number(result.pageCount)||1)};page=Math.min(page,last.pages);display();status('预览已更新');if(old)URL.revokeObjectURL(old.url);
   }catch(error){if(token===generation&&job.key===desired?.key){failedKey=job.key;status('预览更新失败：'+error.message);}}
   finally{running=false;if(desired&&desired.key!==last?.key&&desired.key!==failedKey){clearTimeout(timer);timer=setTimeout(generate,delay);}}
  }
  function sync(){const snapshot=getSnapshot();if(!snapshot){clearTimeout(timer);desired=null;generation++;return;}if(!snapshot.value.draft.outputOverride?.content?.trim()){if(last||desired)clear();else{status('等待生成正文');counters();}return;}
   if(last&&last.session!==snapshot.session)clear();const key=JSON.stringify(snapshot);desired={...snapshot,key};if(last?.key===key){display();status('预览已更新');return;}clearTimeout(timer);timer=setTimeout(generate,delay);
  }
  return {sync,reset:clear,move(delta){if(last){page=Math.max(1,Math.min(last.pages,page+delta));display();}},setFit(value){fit=value;display();},retry(){failedKey='';clearTimeout(timer);void generate();},dispose(){clear();}};
 }
 if(typeof module==='object'&&module.exports)module.exports={create};if(root)root.CertificateAiPreview={create};
})(typeof window!=='undefined'?window:globalThis);
