import { menuGroupLabel } from './menu-configuration.mjs';
import { modeLabel } from './work-mode-ui.mjs';

// Search delegates to the destination page, preserving its own permissions and filters.
const lookups = {
  personnel:'input[placeholder^="搜索姓名"]',
  'community-housing':'.housing-toolbar .search-input input',
  finance:'.fin-search-box input',
  'work-management':'.work-filters input[data-filter="keyword"]',
  'visit-records':'[data-testid="search-visit-input"] input,input[data-testid="search-visit-input"]',
  land:'[data-testid="search-land-input"] input,input[data-testid="search-land-input"]',
  'property-management':'.property-workspace input[type=search]',
  party:'[data-testid="search-party-input"] input,input[data-testid="search-party-input"]',
  'certificate-management':'certificate',
};
function node(tag, text='', className='') {
  const el=document.createElement(tag);el.className=className;el.textContent=text;return el;
}
function button(text,action,title=text) {
  const b=node('button',text);b.type='button';b.title=title;b.setAttribute('aria-label',title);b.onclick=action;return b;
}
export function installQuickNavigation({shell,router,auth}) {
  const dialog=node('dialog','','cj-search');
  dialog.setAttribute('aria-label','快速办理');
  const field=node('input');field.type='search';field.placeholder='搜索菜单，或输入姓名、房号、摘要后选择办理入口';
  field.setAttribute('aria-label','搜索菜单和业务');field.autocomplete='off';
  const header=node('header'),results=node('div','','cj-results');
  header.append(field,button('×',()=>dialog.close(),'关闭搜索'));
  dialog.append(header,results);document.body.append(dialog);
  let scope='',prefs={},pending=0,hideTimer,owner=false,searchTimer;
  const list=()=>[...document.querySelectorAll('.sidebar-menu .menu-item')].map((el,i)=>{
    const menu=shell.allowedMenus[i];
    return menu && {key:menu.key,label:modeLabel(el.textContent.trim()),group:menuGroupLabel(menu.key),el};
  }).filter(Boolean);
  const write=()=>{ if(scope) localStorage.setItem(scope,JSON.stringify(prefs)); };
  async function identify(){
    const result=await window.api.getLocalAuthStatus().catch(()=>null);
    const a=result?.account;
    owner=Boolean(result?.authenticated&&a?.id&&['main_account','unit_admin'].includes(a.role)&&String(a.mainAccountId||a.id)===String(a.id));
    const next=result?.authenticated && a?.id ? 'cj.nav.'+JSON.stringify([a.mainAccountId,a.id]) : '';
    if(next===scope)return;
    scope=next;
    try {prefs=JSON.parse(localStorage.getItem(scope))||{};} catch {prefs={};}
    refresh();
  }
  function cancel(){pending++;owner=false;dialog.close();scope='';prefs={};field.value='';results.replaceChildren();}
  auth.$onAction(({name,after})=>{if(name==='logout')cancel();if(name==='login')after(identify);},true);
  window.addEventListener('product-auth-required',cancel);
  const narrow=matchMedia('(max-width:1130px)');
  let manual=null;
  function fit(){
    const side=document.body.dataset.side;
    const small=manual??(side==='2'||(side==='0'&&narrow.matches));
    document.body.classList.toggle('cj-slim',small);
    const b=document.querySelector('.cj-nav button:last-child');
    if(b){b.textContent=small?'»':'«';b.title=small?'展开侧边栏':'收起侧边栏';b.setAttribute('aria-label',b.title);}
  }
  narrow.addEventListener('change',()=>{manual=null;fit();});
  new MutationObserver(()=>{manual=null;fit();}).observe(document.body,{attributes:true,attributeFilter:['data-side']});
  function refresh(){
    const items=list();
    for(const item of items){
      item.el.title=item.label;
      item.el.classList.toggle('cj-folded',!!prefs.hidden?.includes(item.group) && !item.el.classList.contains('active'));
    }
    const quick=document.querySelector('.cj-pinned');
    if(!quick)return;
    const signature=JSON.stringify([prefs.pins,items.map(i=>[i.key,i.label])]);
    if(quick.dataset.items===signature)return;
    quick.dataset.items=signature;
    quick.replaceChildren(...(prefs.pins||[]).map(k=>items.find(m=>m.key===k)).filter(Boolean)
      .map(m=>button('★ '+m.label,()=>go(m.key))));
  }
  function feedback(message){
    let box=document.querySelector('.cj-feedback');
    if(!box){box=node('div','','cj-feedback');box.setAttribute('role','status');document.body.append(box);}
    box.textContent=message;clearTimeout(hideTimer);hideTimer=setTimeout(()=>box.remove(),4500);
  }
  window.addEventListener('community-find-room',event=>{
    if(!list().some(m=>m.key==='community-housing'))return feedback('当前账号无房屋管理入口。');
    void go('community-housing',String(event.detail||''));
  });
  async function go(key,q=''){
    const item=list().find(m=>m.key===key);
    if(!item)return;
    const ticket=++pending;
    dialog.close();
    item.el.click();
    if(!q)return;
    let opened=false;
    for(let i=0;i<60;i++){
      await new Promise(r=>setTimeout(r,50));
      if(ticket!==pending)return;
      if(!item.el.classList.contains('active')){if(opened)return;continue;}
      opened=true;
      if(key==='certificate-management'){
        if(window.CertificateManagementUI?.openRecords){window.CertificateManagementUI.openRecords(q);return;}
        continue;
      }
      if(key==='property-management'){
        const bills=[...document.querySelectorAll('.property-navigation button')].find(b=>b.textContent==='收费管理');
        if(bills && bills.getAttribute('aria-pressed')!=='true')bills.click();
      }
      const input=document.querySelector('.app-main '+lookups[key]);
      if(!input?.offsetWidth)continue;
      input.value=q;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));input.focus();return;
    }
    feedback('请在目标页面选择查询范围后搜索。');
  }
  function render(){
    clearTimeout(searchTimer);
    const items=list(),q=field.value.trim();
    results.replaceChildren();
    const group=(name,entries,search=false)=>{
      if(!entries.length)return;
      const grid=node('div','','cj-grid');
      results.append(node('h3',name),grid);
      for(const item of entries){
        const row=node('div'),pinned=prefs.pins?.includes(item.key);
        row.append(button(item.label,()=>go(item.key,search?q:'')));
        if(!search)row.append(button(pinned?'★':'☆',()=>{
          const pins=prefs.pins||[];
          prefs.pins=pinned?pins.filter(k=>k!==item.key):[item.key,...pins].slice(0,5);
          write();render();refresh();
        },(pinned?'取消固定':'固定到常用')+item.label));
        grid.append(row);
      }
    };
    const byKey=keys=>(keys||[]).map(k=>items.find(m=>m.key===k)).filter(Boolean);
    if(!q){
      group('我的常用',byKey(prefs.pins));
      group('最近使用',byKey(prefs.recent));
    }
    group(q?'菜单匹配':'全部入口 · 点击星号固定，最多五项',items.filter(m=>m.label.includes(q)));
    if(q){
      const grid=node('div','','cj-grid'),account=scope;
      if(owner&&q.length>=2&&q.length<=64){
        const summary=node('h3','正在核对本机匹配数量…');
        results.append(summary,grid);
        searchTimer=setTimeout(async()=>{
          const result=await window.api.businessRequest({path:'/api/v3/dashboard/owner-search?q='+encodeURIComponent(q)}).catch(()=>null);
          if(!dialog.open||!grid.isConnected||!owner||scope!==account)return;
          if(!result?.ok){summary.textContent='跨业务查询暂不可用，可直接选择下方入口';return;}
          const labels={personnel:'姓名','community-housing':'房号或业主',finance:'摘要','work-management':'关键词'};
          for(const m of items){
            const count=result.data[m.key];
            if(!count)continue;
            const hit=button(m.label+' · '+labels[m.key]+' '+count+' 条',()=>go(m.key,q));
            if(m.key==='community-housing'&&/^\d/.test(q)) grid.prepend(hit);
            else grid.append(hit);
          }
          summary.textContent=grid.childElementCount?'本机匹配 · 打开后按页面搜索范围和筛选条件显示':'姓名、房号、收支摘要和工作事项未找到匹配';
        },310);
      }
      group('在以下业务内查询 · 使用页面当前范围',items.filter(m=>lookups[m.key]),true);
    }
    else{
      const groups=node('div','','cj-grid');
      results.append(node('h3','侧栏分组'),groups);
      for(const label of new Set(items.map(m=>m.group).filter(Boolean))){
        const hidden=prefs.hidden||[],folded=hidden.includes(label);
        groups.append(button((folded?'展开 ':'收起 ')+label,()=>{
          prefs.hidden=folded?hidden.filter(g=>g!==label):[...hidden,label];write();render();refresh();
        }));
      }
    }
  }
  function open(){if(!list().length||document.querySelector('dialog[open]'))return;field.value='';render();dialog.showModal();field.focus();}
  dialog.onclose=()=>{clearTimeout(searchTimer);field.value='';results.replaceChildren();};
  field.oninput=render;
  field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)results.querySelector('button')?.click();};
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='k'){e.preventDefault();e.stopImmediatePropagation();open();}
  },true);
  function attach(){
    const menu=document.querySelector('.sidebar-menu');
    if(!menu)return;
    if(!menu.parentNode.querySelector('.cj-nav')){
      const bar=node('div','','cj-nav'), find=button('快速办理',open,'快速办理 · Ctrl/⌘ Shift K');
      bar.append(find,button('«',()=>{manual=!document.body.classList.contains('cj-slim');fit();}));
      menu.before(bar,node('div','','cj-pinned'));
      fit();void identify();
    }
    refresh();
  }
  new MutationObserver(rows=>{if(rows.some(r=>!r.target.closest?.('.app-main,.cj-nav,.cj-pinned')))attach();})
    .observe(document.querySelector('#app'),{subtree:true,childList:true});
  router.afterEach((_to,_from,failure)=>{if(!failure)requestAnimationFrame(()=>{
    const item=list().find(m=>m.el.classList.contains('active'));
    if(item){prefs.recent=[item.key,...(prefs.recent||[]).filter(k=>k!==item.key)].slice(0,5);write();}
    attach();
  });});
  attach();
}
