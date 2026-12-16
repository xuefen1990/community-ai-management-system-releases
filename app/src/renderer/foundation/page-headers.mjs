// Shared, screen-only page chrome. Existing nodes, events and scrollable
// business panels remain owned by their pages; nothing is cloned or reparented.
export const pageHeaderPolicies = Object.freeze({
  '/overview': {title:'.content-header'},
  '/statistics': {title:'.cwt-header-card'},
  '/personnel': {title:'.header-top-row'},
  '/village-map': {title:'.map-unified-header-card'},
  '/property-management': {title:'.property-workspace > header',ownLayout:true},
  '/community-housing': {title:'.header-top-row'},
  '/party': {title:'.header-top-row'},
  '/visits': {title:'.header-top-row'},
  '/meetings': {title:'.header-top-row'},
  '/drafting': {title:'.document-drafting-header'},
  '/certificate-workspace': {title:'.cm-header',nav:'.cm-tabs'},
  '/documents': {title:'.doc-command-bar'},
  '/funds': {title:'.cf-header, .fw-header, .cf-subhead',nav:'.cf-nav, .cf-funds-nav, .fw-tabs'},
  '/finance': {title:'.fin-head, .fin-subhead',nav:'.fin-nav'},
  '/land': {title:'.header-top-row'},
  '/village-duty': {title:'.duty-compact-header-card'},
  '/work': {title:'.work-head'},
  '/custom-modules': {title:'.header-top-row'},
  '/assistant-records': {title:'.ai-operation-header',nav:'.ai-operation-filter-card'},
  '/settings': {title:'.foundation-reference-header',nav:'.settings-unified-tabs-bar',ownLayout:true},
});
export function installPageHeaders(document, router) {
  const view=document.defaultView;
  document.body.classList.add('community-fixed-page-headers');
  let queued=false,title=null,nav=null,frames=new Set(),accessBadge=null;
  const visible=node=>!!node?.getClientRects().length && node.getBoundingClientRect().width>0;
  const pick=(main,selector)=>selector ? [...main.querySelectorAll(selector)].find(visible) : null;
  const put=(node,name,value)=>{if(node.style.getPropertyValue(name)!==value)node.style.setProperty(name,value);};
  const adjusted=new WeakSet();
  function responsiveDefaults(main,route){
    if(route==='/community-housing' && view.innerWidth<1250){
      const tree=main.querySelector('.housing-workspace');
      const toggle=tree?.querySelector('[aria-label="收起小区与楼栋"]');
      if(toggle && !adjusted.has(tree)){adjusted.add(tree);toggle.click();}
    }
    if(route==='/personnel' && view.innerHeight<880){
      const card=main.querySelector('.personnel-header-card');
      if(card && !adjusted.has(card)){
        adjusted.add(card);
        [...card.querySelectorAll('button')].find(el=>el.textContent.includes('收起统计'))?.click();
      }
    }
    // Only adapt built-in labels. A registered site name, a file name or a
    // user's archived document can legitimately contain either terminology.
    if(route==='/village-map'&&globalThis.CommunityWorkModeUi?.mode==='community'){
      for(const span of main.querySelectorAll('.map-unified-header-card button span')){
        if(span.textContent.trim()==='寻村')span.textContent='查找社区';
      }
      for(const field of main.querySelectorAll('.map-unified-header-card input[placeholder]')){
        if(/寻村|村名/.test(field.placeholder))field.placeholder='输入社区名称';
      }
    }
    if(globalThis.CommunityWorkModeUi?.mode==='village'){
      if(route==='/community-housing'){
        const heading=main.querySelector('.housing-header-card .header-info h2');
        if(heading?.textContent==='社区房屋与场所管理')heading.textContent='村级房屋与场所管理';
      }
      if(route==='/documents')for(const el of main.querySelectorAll('.folder-card-subtitle')){
        const child=el.firstChild;
        if(child?.nodeType===3 && /^居民档案[:：]/.test(child.nodeValue))child.nodeValue=child.nodeValue.replace(/^居民档案/,'村民档案');
      }
      if(route==='/settings')for(const el of main.querySelectorAll('.template-content .template-title,.template-content .template-example')){
        for(const child of el.childNodes)if(child.nodeType===3 && /^(格式[一二三]：|效果预览：第一居民小组_张三_)/.test(child.nodeValue)){
          const value=globalThis.CommunityWorkModeUi.text(child.nodeValue);
          if(value!==child.nodeValue)child.nodeValue=value;
        }
      }
    }
    if(route==='/overview'||route==='/village-duty'){
      const words=globalThis.CommunityWorkModeUi;
      for(const label of main.querySelectorAll('.header-sub-tag,.wb-sub-title-left,.quick-action-label,.module-title')){
        for(const child of label.childNodes) if(child.nodeType===3 && words){
          const value=words.text(child.nodeValue);
          if(value!==child.nodeValue) child.nodeValue=value;
        }
      }
    }
    if(route==='/village-duty'){
      const clear=[...main.querySelectorAll('button')].find(el=>el.textContent.trim()==='清空当月');
      if(clear && !adjusted.has(clear)){
        adjusted.add(clear);
        clear.classList.add('cj-danger');
        clear.title='清空当月所有排班，请先核对月份';
      }
    }
  }
  const observer=new view.ResizeObserver(()=>schedule());
  function schedule(){if(queued)return;queued=true;view.requestAnimationFrame(()=>{queued=false;update();});}
  function update(){
    const main=document.querySelector('.app-main');
    if(!main)return;
    const route=router.currentRoute.value.path,policy=pageHeaderPolicies[route] || {title:'.content-header, .foundation-connect-head, header'};
    responsiveDefaults(main,route);
    const nextTitle=policy.ownLayout?null:pick(main,policy.title),nextNav=policy.ownLayout?null:pick(main,policy.nav);
    if(nextTitle!==title || nextNav!==nav){
      observer.disconnect();
      accessBadge?.remove(); accessBadge=null;
      title?.removeAttribute('data-page-sticky-title');nav?.removeAttribute('data-page-sticky-nav');
      for(const frame of frames){frame.removeAttribute('data-page-header-scroll');frame.style.removeProperty('--page-header-clearance');}frames=new Set();
      title=nextTitle;nav=nextNav;
      if(title){title.setAttribute('data-page-sticky-title',route);observer.observe(title);}
      if(nav){nav.setAttribute('data-page-sticky-nav',route);observer.observe(nav);}
    }
    if(!title)return;
    if(document.body.dataset.communityReadOnlyRoute===route){
      if(!accessBadge?.isConnected){
        accessBadge=document.createElement('span');
        accessBadge.className='community-module-read-only';
        accessBadge.textContent='仅可查看';
        title.append(accessBadge);
      }
    }else if(accessBadge){accessBadge.remove();accessBadge=null;}
    const height=Math.ceil(title.getBoundingClientRect().height),navHeight=nav?Math.ceil(nav.getBoundingClientRect().height):0;
    if(nav)put(nav,'--page-nav-offset',`${height+4}px`);
    for(let node=title.parentElement;node && node!==document.body;node=node.parentElement){
      if(/auto|scroll/.test(view.getComputedStyle(node).overflowY)){
        frames.add(node);node.setAttribute('data-page-header-scroll','');put(node,'--page-header-clearance',`${height+navHeight+16}px`);break;
      }
    }
  }
  const mutations=new view.MutationObserver(schedule);
  mutations.observe(document.getElementById('app'),{childList:true,subtree:true});
  const removeRoute=router.afterEach(schedule);
  view.addEventListener('resize',schedule);schedule();
  return()=>{mutations.disconnect();observer.disconnect();removeRoute();view.removeEventListener('resize',schedule);document.body.classList.remove('community-fixed-page-headers');accessBadge?.remove();title?.removeAttribute('data-page-sticky-title');nav?.removeAttribute('data-page-sticky-nav');for(const frame of frames){frame.removeAttribute('data-page-header-scroll');frame.style.removeProperty('--page-header-clearance');}};
}
