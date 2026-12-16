import { installAiTokenStatus } from './ai-token-status.mjs';

export function installFloatingAssistant({ auth, loadScript, loadStyle }) {
  let mounted=false, assistantHost=null, assistantAllowed=true;
  let ownerKey='',authRevision=0;
  function clearSession(){
    assistantAllowed=false;
    if(assistantHost){
      assistantHost.hidden=true;
      assistantHost.classList.remove('is-open','is-expanded');
      window.CommunityAiUi?.resetAssistant?.();
    }
    ownerKey='';
  }
  async function mount() {
    const revision=++authRevision;
    if(!auth.canEnterApp)return clearSession();
    const status=await window.api.getLocalAuthStatus().catch(()=>null);
    if(revision!==authRevision)return;
    const account=status?.account;
    const allowed=Boolean(account && (account.role!=='member'||account.aiAccessEnabled!==false));
    if(!allowed)return clearSession();
    const key=JSON.stringify([account.workspaceId,account.organizationId,account.unitId,account.mainAccountId,account.id,account.role,account.permissions]);
    if(ownerKey && key!==ownerKey)clearSession();
    ownerKey=key;
    assistantAllowed=allowed;
    if(assistantHost)assistantHost.hidden=!allowed;
    if(!allowed||mounted)return;
    mounted=true;
    const tokenStatus=installAiTokenStatus();
    loadStyle('foundation/assistant-extension.css');
    window.communityFoundationFloating=true;
    const host=document.createElement('div');host.className='foundation-floating-assistant foundation-assistant';
    host.innerHTML=`<button id="aiCopilotToggleBtn" class="foundation-ai-launcher" aria-label="打开 AI 助理，可拖动" aria-expanded="false"><span aria-hidden="true">✦</span><span class="ai-btn-text">AI 助理</span></button>
      <div class="foundation-assistant-backdrop" aria-hidden="true"></div>
      <section id="aiCopilotDrawer" class="foundation-assistant-panel" role="dialog" aria-label="AI 助理" aria-hidden="true"><header class="ai-drawer-header"><div class="ai-assistant-header-main"><div class="ai-assistant-title-row"><h3>AI 助理</h3><span id="aiDrawerModelStatus">村居业务助手</span></div><div class="ai-assistant-header-actions" aria-label="AI 助理功能"></div></div><button type="button" id="aiCopilotExpandBtn" class="ai-assistant-expand-button" aria-label="放大 AI 助理" aria-pressed="false" title="放大 AI 助理">放大</button><button type="button" id="aiCopilotCloseBtn" aria-label="收起 AI 助理">×</button></header>
      <aside class="assistant-history" aria-label="对话与工具">
        <button type="button" data-workspace-new>＋ 新建对话</button>
        <h4>最近对话</h4><div data-chat-history></div>
        <h4>常用工具</h4><div data-chat-tools></div>
      </aside>
      <aside class="assistant-inspector" aria-label="对话详情">
        <h4>办理进度</h4><div data-chat-progress></div>
        <h4>当前材料</h4><div data-chat-files></div>
        <h4>预览与下载</h4><div data-chat-outputs></div>
      </aside>
      <div id="aiDesktopChatContainer" class="foundation-assistant-chat" aria-live="polite"></div>
      <footer class="ai-drawer-footer"><div class="ai-assistant-shortcuts" aria-label="常用功能"></div><div class="foundation-assistant-composer"><textarea id="aiDesktopInputText" aria-label="发送给 AI 助理" rows="1"></textarea><button id="aiDesktopSendBtn" class="btn btn-primary">发送</button></div><div class="ai-composer-meta"><small>Enter 发送 · Shift + Enter 换行</small><span class="ai-token-status-line" data-ai-token-status aria-live="polite"><span data-ai-token-used>本次消耗 — Token</span><span aria-hidden="true">·</span><span data-ai-token-remaining>余量读取中</span></span></div></footer>
      <button type="button" class="assistant-resize" title="向左上拖动调整大小，双击还原" aria-label="调整窗口大小，可用方向键调整"></button></section>`;
    document.body.appendChild(host);assistantHost=host;tokenStatus?.sync();
    // Quota is informational: a slow network must not delay the launcher.
    void Promise.resolve().then(()=>tokenStatus?.refresh()).catch(()=>{});
    const button=host.querySelector('#aiCopilotToggleBtn'),panel=host.querySelector('#aiCopilotDrawer'),expandButton=host.querySelector('#aiCopilotExpandBtn'),backdrop=host.querySelector('.foundation-assistant-backdrop');
    let open=false,expanded=false,position=null,panelPosition=null,suppressClick=false;
    const clamp=(v,min,max)=>Math.max(min,Math.min(Math.max(min,max),v));
    const resize=panel.querySelector('.assistant-resize');
    const sizeKey='community.assistant.window-size';
    function setSize(width,height) {
      panel.style.setProperty('--chat-width',clamp(width,400,760)+'px');
      panel.style.setProperty('--chat-height',clamp(height,440,1000)+'px');
    }
    try {
      const size=JSON.parse(localStorage.getItem(sizeKey));
      if(Number.isFinite(size?.width)&&Number.isFinite(size?.height)) setSize(size.width,size.height);
    } catch { /* Use defaults when preferences are unavailable. */ }
    let origin;
    function resizeBy(dx,dy,rect) {
      setSize(Math.min(rect.right-12,rect.width-dx),Math.min(rect.bottom-12,rect.height-dy));
      panelPosition={x:rect.right-panel.offsetWidth,y:rect.bottom-panel.offsetHeight};
      place();
    }
    function saveSize(){
      origin=null;
      try {localStorage.setItem(sizeKey,JSON.stringify({width:panel.offsetWidth,height:panel.offsetHeight}));} catch {}
    }
    resize.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;
      origin={rect:panel.getBoundingClientRect(),x:e.clientX,y:e.clientY};
      resize.setPointerCapture(e.pointerId);
    });
    resize.addEventListener('pointermove',e=>{if(origin)resizeBy(e.clientX-origin.x,e.clientY-origin.y,origin.rect);});
    resize.addEventListener('lostpointercapture',saveSize);
    resize.addEventListener('dblclick',()=>{setSize(480,680);panelPosition=null;place();saveSize();});
    resize.addEventListener('keydown',e=>{
      if(!e.key.startsWith('Arrow'))return;
      e.preventDefault();
      resizeBy(({ArrowLeft:-20,ArrowRight:20})[e.key]||0,({ArrowUp:-20,ArrowDown:20})[e.key]||0,panel.getBoundingClientRect());
      saveSize();
    });
    function place() {
      const br=button.getBoundingClientRect();
      if(position){position.x=clamp(position.x,12,innerWidth-br.width-12);position.y=clamp(position.y,12,innerHeight-br.height-12);button.style.left=`${position.x}px`;button.style.top=`${position.y}px`;button.style.right='auto';button.style.bottom='auto';}
      if(expanded){const width=panel.offsetWidth,height=panel.offsetHeight;panel.style.left=`${Math.max(12,(innerWidth-width)/2)}px`;panel.style.top=`${Math.max(12,(innerHeight-height)/2)}px`;panel.style.right='auto';panel.style.bottom='auto';return;}
      panel.style.right='auto';panel.style.bottom='auto';
      const r=button.getBoundingClientRect(),width=panel.offsetWidth,height=panel.offsetHeight;
      const x=clamp(panelPosition?.x??r.right-width,12,innerWidth-width-12),y=clamp(panelPosition?.y??r.top-height-12,12,innerHeight-height-12);
      panel.style.left=`${x}px`;panel.style.top=`${y}px`;
    }
    function setExpanded(next){expanded=next;panel.classList.remove('show-history');host.classList.toggle('is-expanded',expanded);expandButton.textContent=expanded?'缩小':'放大';expandButton.setAttribute('aria-label',expanded?'缩小 AI 助理':'放大 AI 助理');expandButton.setAttribute('aria-pressed',String(expanded));expandButton.title=expanded?'缩小 AI 助理':'放大 AI 助理';place();}
    function toggle(next=!open) {if(!assistantAllowed&&next)return;open=next;if(!open)setExpanded(false);else place();host.classList.toggle('is-open',open);panel.setAttribute('aria-hidden',String(!open));panel.inert=!open;button.setAttribute('aria-expanded',String(open));if(open){window.CommunityAiUi?.restoreAssistantConversation?.();host.querySelector('textarea').focus();}}
    panel.inert=true;
    panel.addEventListener('assistant-reset',()=>toggle(false));
    window.communityOpenAssistant=()=>toggle(true);
    window.toggleDesktopAiDrawer=()=>toggle();
    function drag(handle,target,onMove) {
      let start;
      handle.addEventListener('pointerdown',event=>{if(event.button!==0||handle!==button&&(expanded||event.target.closest('button')))return;const r=target.getBoundingClientRect();start={x:event.clientX,y:event.clientY,left:r.left,top:r.top,moved:false};handle.setPointerCapture(event.pointerId);});
      handle.addEventListener('pointermove',event=>{if(!start)return;const dx=event.clientX-start.x,dy=event.clientY-start.y;if(!start.moved&&Math.hypot(dx,dy)<5)return;start.moved=true;onMove({x:start.left+dx,y:start.top+dy});place();});
      const end=()=>{if(start?.moved&&handle===button)suppressClick=true;start=null;};handle.addEventListener('pointerup',end);handle.addEventListener('pointercancel',end);
    }
    drag(button,button,value=>{position=value;panelPosition=null;});
    drag(panel.querySelector('header'),panel,value=>{panelPosition=value;});
    button.addEventListener('click',()=>{if(suppressClick){suppressClick=false;return;}toggle();});
    expandButton.addEventListener('click',()=>setExpanded(!expanded));
    backdrop.addEventListener('click',()=>setExpanded(false));
    host.querySelector('#aiCopilotCloseBtn').addEventListener('click',()=>toggle(false));
    document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();toggle();}else if(event.key==='Escape'&&open&&!event.defaultPrevented){event.preventDefault();
      if(panel.classList.contains('show-history')){panel.classList.remove('show-history');return;}
      if(expanded)setExpanded(false);else toggle(false);}});
    window.addEventListener('resize',place);
    try {await loadScript('js/ai-settings-ui.js');await window.CommunityAiUi.mountAssistant();}catch(error){host.querySelector('#aiDesktopChatContainer').textContent='AI 助理载入失败，请重新打开软件：'+error.message;}
    place();
  }
  auth.$subscribe(()=>{void mount();},{detached:true});void mount();
}
