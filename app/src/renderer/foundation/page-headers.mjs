// Shared, screen-only page chrome. Existing nodes, events and scrollable
// business panels remain owned by their pages; nothing is cloned or reparented.
export const pageHeaderPolicies = Object.freeze({
  '/overview': {title:'.content-header'},
  '/statistics': {title:'.cwt-header-card'},
  '/personnel': {title:'.header-top-row'},
  '/village-map': {title:'.map-unified-header-card'},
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
  const observer=new view.ResizeObserver(()=>schedule());
  function schedule(){if(queued)return;queued=true;view.requestAnimationFrame(()=>{queued=false;update();});}
  function update(){
    const main=document.querySelector('.app-main');
    if(!main)return;
    const route=router.currentRoute.value.path,policy=pageHeaderPolicies[route] || {title:'.content-header, .foundation-connect-head, header'};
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
