'use strict';
// Native Electron acceptance with a disposable 7,000-person workspace.
module.exports = async ({js, win, store, directory, fs, path, assert}) => {
  const routes = ['/overview','/statistics','/personnel','/party','/visits','/village-map','/drafting','/certificate-workspace','/documents','/funds','/finance','/land','/village-duty','/work','/custom-modules','/assistant-records','/settings'];
  const before = await store.read();
  const labels=['工作台','数据统计','居民档案','党员管理','民情记录','地图与村界','公文拟写','证明管理','电子档案柜','资金发放中心','财务收支','土地承包确权','村务值班','工作事项','自定义台账','AI 操作记录','系统设置'];
  await js(`window.__office={pause:ms=>new Promise(r=>setTimeout(r,ms)),open:async(route)=>{const{foundation}=await import(new URL('./bootstrap.mjs',location.href).href);const labels=${JSON.stringify(labels)};const routes=${JSON.stringify(routes)};const label=labels[routes.indexOf(route)];const button=[...document.querySelectorAll('.sidebar-menu .menu-item')].find(n=>n.getAttribute('aria-label')===label||n.textContent.trim()===label);if(!button)throw Error('Missing menu '+label);button.click();for(let i=0;i<500;i++){await __office.pause(25);const main=document.querySelector('.app-main');if(foundation.router.currentRoute.value.path===route&&document.querySelector('.sidebar-menu .menu-item.active')?.getAttribute('aria-label')===label&&main?.innerText.trim()&&!document.querySelector('.tab-loading-overlay,.foundation-extension-loading,.foundation-extension-error')){await __office.pause(600);return}}throw Error('Route timeout '+route)},layout:()=>{const main=document.querySelector('.app-main'),side=document.querySelector('.app-sidebar');const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};return{width:innerWidth,height:innerHeight,bodyWidth:document.documentElement.scrollWidth,mainWidth:main.clientWidth,mainScroll:main.scrollWidth,main:rect(main),sidebar:rect(side),menus:[...document.querySelectorAll('.sidebar-menu .menu-item')].map(e=>({text:e.getAttribute('aria-label')||e.textContent.trim(),overflow:e.querySelector('.menu-item-label')?e.querySelector('.menu-item-label').scrollWidth-e.querySelector('.menu-item-label').clientWidth:0})),text:main.innerText.slice(0,140),errors:[...document.querySelectorAll('.foundation-extension-error')].map(e=>e.textContent)}}};undefined;`);
  const checks=[];
  for (const [width,height,zoom] of (process.env.CIVIC_UI_QUICK==='1'?[]:[[1600,950,1],[1080,760,1],[1366,900,1.25]])) {
    win.setSize(width,height);win.webContents.setZoomFactor(zoom);
    for (const route of routes) {
      await js(`__office.open(${JSON.stringify(route)})`);
      console.log('layout',width,zoom,route);
      const data=await js('__office.layout()');
      assert.equal(data.errors.length,0,`${route}: page error`);
      assert(data.bodyWidth<=data.width+1,`${route}: document overflow ${data.bodyWidth}/${data.width}`);
      assert(data.mainScroll<=data.mainWidth+2,`${route}: main overflow ${data.mainScroll}/${data.mainWidth}`);
      assert(data.menus.length>=17,`${route}: menu missing`);
      assert(data.menus.every(menu=>menu.overflow<=1),`${route}: menu label truncated`);
      assert(data.main.bottom<=data.height+1,`${route}: main below window`);
      checks.push({route,width,height,zoom,...data});
      await fs.writeFile(path.join(directory,`ui-${route.slice(1)}-${width}-${zoom}.png`),(await win.webContents.capturePage()).toPNG());
    }
  }
  win.setSize(1600,950);win.webContents.setZoomFactor(1);await js(`__office.open('/overview')`);
  const workbench=await js(`(()=>({stats:document.querySelectorAll('.wb-compact-grid>.wb-stat-card').length,shortcuts:document.querySelectorAll('.wb-quick-buttons-row button').length,title:document.querySelector('.wb-section-block:has(.wb-quick-buttons-row)')?.getBoundingClientRect().top,metricValues:[...document.querySelectorAll('.wb-stat-value')].map(n=>n.textContent.trim())}))()`);
  assert.equal(workbench.stats,5);assert.equal(workbench.shortcuts,8);
  assert(workbench.title<650,'Shortcuts must remain near the top');
  // Theme and print isolation: our sheet must not override formal body fonts,
  // paper geometry or printing margins. Compare actual computed paper styles.
  await js(`__office.open('/drafting')`);
  const isolation=await js(`(()=>{const editor=document.querySelector('.document-editor');if(!editor)throw Error('Editor missing');const read=()=>{const s=getComputedStyle(editor);return{font:s.fontFamily,size:s.fontSize,padding:s.padding,width:s.width,lineHeight:s.lineHeight}};const enabled=read();const link=[...document.styleSheets].find(s=>s.href?.endsWith('/civic-office.css'));link.disabled=true;const disabled=read();link.disabled=false;return{enabled,disabled}})()`);
  assert.deepEqual(isolation.enabled,isolation.disabled,'Formal document body style changed by UI skin');
  await js(`(async()=>{document.body.classList.replace('light-theme','dark-theme');await __office.pause(220);})()`);
  const dark=await js(`(()=>({bg:getComputedStyle(document.querySelector('.app-sidebar')).backgroundColor,text:getComputedStyle(document.body).color}))()`);
  assert.notEqual(dark.bg,'rgb(255, 255, 255)','Dark sidebar must remain dark');
  const contrasts=await js(`(()=>{const luminance=rgb=>{const c=(rgb.match(/[0-9.]+/g)||[]).slice(0,3).map(v=>{v=Number(v)/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return .2126*c[0]+.7152*c[1]+.0722*c[2]};return [...document.querySelectorAll('.document-side-tabs button,.document-kind-switch button')].map(n=>{const s=getComputedStyle(n),a=luminance(s.color),b=luminance(s.backgroundColor);return{text:n.textContent,color:getComputedStyle(n).color,background:getComputedStyle(n).backgroundColor,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}})})()`);
  assert(contrasts.every(item=>item.ratio>=4.5),'Dark controls have insufficient contrast '+JSON.stringify(contrasts));
  await fs.writeFile(path.join(directory,'ui-dark.png'),(await win.webContents.capturePage()).toPNG());
  const after=await store.read();assert.deepEqual(after.personnel,before.personnel,'UI navigation changed residents');assert.deepEqual(after.financeRecords,before.financeRecords,'UI navigation changed financial records');
  return {routes:routes.length,viewports:checks.length?3:0,quickMode:process.env.CIVIC_UI_QUICK==='1',checks,workbench,paperIsolation:isolation,dark,contrasts,residentsUnchanged:true,financialRecordsUnchanged:true};
};
