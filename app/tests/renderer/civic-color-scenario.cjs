'use strict';
module.exports = async context => {
  const {js,win,store,directory,fs,path,assert}=context;
  const base=await require('./civic-office-scenario.cjs')(context);
  await js(`window.__colorAudit=(()=>{
    const parse=s=>{const a=(s.match(/[\\d.]+/g)||[]).map(Number);return a.length>=3?[a[0],a[1],a[2],a[3]??1]:[0,0,0,0]},blend=(a,b)=>[0,1,2].map(i=>a[i]*a[3]+b[i]*(1-a[3])).concat(1);
    const lum=a=>{const s=a.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return s[0]*.2126+s[1]*.7152+s[2]*.0722};
    function backgrounds(n){let a=[255,255,255,1],chain=[];for(let p=n;p;p=p.parentElement)chain.unshift(p);let choices=[a];for(const p of chain){const s=getComputedStyle(p),b=parse(s.backgroundColor);choices=choices.map(c=>blend(b,c));const stops=s.backgroundImage.match(/rgba?\\([^)]*\\)/g);if(stops?.length)choices=choices.flatMap(c=>stops.map(t=>blend(parse(t),c))).slice(0,32)}return choices}
    const visible=n=>{const r=n.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&getComputedStyle(n).visibility!=='hidden'};
    function contrast(n){const s=getComputedStyle(n),fg=parse(s.color),candidates=backgrounds(n),ratio=Math.min(...candidates.map(b=>{const f=lum(blend(fg,b)),g=lum(b);return (Math.max(f,g)+.05)/(Math.min(f,g)+.05)}));return{text:n.textContent.trim().slice(0,80),class:n.className,color:s.color,background:s.backgroundColor,image:s.backgroundImage,parent:n.parentElement?.className,parentBg:n.parentElement&&getComputedStyle(n.parentElement).backgroundColor,primary:getComputedStyle(n).getPropertyValue('--primary'),ratio}}
    function scan(){const metrics=[...document.querySelectorAll('.wb-stat-label,.wb-stat-value,.community-overview-balance strong,.kpi-card .kpi-title,.kpi-card .kpi-num,.kpi-card .kpi-unit,.kpi-card .kpi-formula')].filter(visible).map(contrast);const buttons=[];for(const b of document.querySelectorAll('.app-main button.btn-primary,.app-main button.primary:not(.stat-card,.kpi-card),.app-main button.el-button--primary:not(.is-plain,.is-link,.is-text)')){if(!visible(b)||b.disabled)continue;const leaves=[...b.querySelectorAll('span')].filter(n=>visible(n)&&n.textContent.trim()&&!n.querySelector('span'));buttons.push(...(leaves.length?leaves:[b]).map(contrast))}return{metrics,buttons,semanticCards:[...document.querySelectorAll('.kpi-card.primary')].filter(visible).map(n=>({class:n.className,bg:getComputedStyle(n).backgroundColor,image:getComputedStyle(n).backgroundImage})),layout:{viewport:innerWidth,body:document.documentElement.scrollWidth,main:document.querySelector('.app-main').scrollWidth,client:document.querySelector('.app-main').clientWidth}}}
    return{scan,contrast};})();undefined;`);
  const assistant=await js(`(async()=>{
    const button=document.querySelector('#aiCopilotToggleBtn');if(!button)throw Error('AI launcher missing');
    const read=()=>({visible:getComputedStyle(button).visibility!=='hidden'&&button.getBoundingClientRect().width>0,open:button.getAttribute('aria-expanded')==='true',count:document.querySelectorAll('#aiCopilotToggleBtn').length});
    const initial=read();button.click();await __office.pause(250);const opened=read();document.querySelector('#aiCopilotCloseBtn').click();
    const overlay=document.createElement('div');overlay.className='el-overlay';overlay.style.display='none';overlay.innerHTML='<div class="el-overlay-dialog" aria-modal="true" style="display:flex"></div>';document.body.append(overlay);
    const closedOverlay=read();overlay.style.display='block';const activeOverlay=read();overlay.remove();
    return{initial,opened,closedOverlay,activeOverlay,restored:read()};})()`);
  assert(assistant.initial.visible&&assistant.initial.count===1,'Launcher must be visible once');assert(assistant.opened.open,'Launcher must open original drawer');assert(assistant.closedOverlay.visible,'Closed modal must not hide launcher');assert(!assistant.activeOverlay.visible,'Active modal must retain launcher avoidance');assert(assistant.restored.visible&&!assistant.restored.open);
  const report=[];
  for(const theme of ['light','dark']){
    await js(`(async()=>{document.body.classList.remove('light-theme','dark-theme');document.body.classList.add('${theme}-theme');await __office.pause(250)})()`);
    for(const route of ['/overview','/statistics','/personnel','/funds','/drafting','/certificate-workspace']){
      console.log('color-route',theme,route);
      await js(`__office.open(${JSON.stringify(route)})`);
      if(route==='/statistics')await js(`(async()=>{[...document.querySelectorAll('.app-main button')].find(n=>n.textContent.trim()==='居民档案')?.click();await __office.pause(350)})()`);
      const result=await js('__colorAudit.scan()');
      for(const item of result.metrics.concat(result.buttons))assert(item.ratio>=4.5,`${theme} ${route}: low contrast ${JSON.stringify(item)}`);
      if(route==='/overview'){
        const cards=await js(`(()=>[...document.querySelectorAll('.wb-compact-grid>.wb-stat-card')].map(n=>({bg:getComputedStyle(n).backgroundColor,line:getComputedStyle(n,'::before').backgroundColor,shown:getComputedStyle(n,'::before').display,radius:getComputedStyle(n).borderRadius,value:n.querySelector('.wb-stat-value')&&getComputedStyle(n.querySelector('.wb-stat-value')).color})))()`);
        assert.equal(new Set(cards.map(n=>n.line)).size,5,'Five metric colors must remain distinct');assert(cards.every(n=>n.shown!=='none'&&n.radius!=='0px'),'Independent metric frames missing');
        assert.equal(new Set(cards.filter(n=>n.value).map(n=>n.value)).size,4,'Metric numbers must retain distinct semantic colors');
        result.cards=cards;
      }
      if(route==='/statistics'){
        assert(result.semanticCards.length,'Statistics primary card not exercised');
        assert(result.semanticCards.every(c=>c.image!=='none'),'Statistics cards must retain their tinted surface, not a solid button fill');
        const tabs=['居民档案','党务管理','民情走访与工单','村务值班排班','财务收支','土地承包'];
        result.tabs=[];
        for(const label of tabs){
          const found=await js(`(async()=>{const n=[...document.querySelectorAll('.app-main button')].find(n=>n.textContent.trim()===${JSON.stringify(label)});if(!n)return false;n.click();await __office.pause(350);return true})()`);
          assert(found,'Statistics section missing '+label);const tab=await js('__colorAudit.scan()');
          for(const item of tab.metrics.concat(tab.buttons))assert(item.ratio>=4.5,`${theme} statistics ${label}: ${JSON.stringify(item)}`);
          result.tabs.push({label,...tab});
          if(theme==='light')await fs.writeFile(path.join(directory,`color-statistics-${tabs.indexOf(label)}.png`),(await win.webContents.capturePage()).toPNG());
        }
      }
      report.push({theme,route,...result});
      await fs.writeFile(path.join(directory,`color-${theme}-${route.slice(1)}.png`),(await win.webContents.capturePage()).toPNG());
    }
  }
  await js(`(async()=>{document.body.classList.replace('dark-theme','light-theme');await __office.open('/overview')})()`);
  for(const [width,height,zoom]of [[1080,760,1],[1366,900,1.25]]){
    win.setSize(width,height);win.webContents.setZoomFactor(zoom);await js('__office.pause(250)');
    const small=await js('__colorAudit.scan()');assert(small.layout.body<=small.layout.viewport+1);assert(small.layout.main<=small.layout.client+2);
    await fs.writeFile(path.join(directory,`color-overview-${width}-${zoom}.png`),(await win.webContents.capturePage()).toPNG());
  }
  const after=await store.read();assert.equal(after.personnel.length,7000);
  return{assistant,reports:report,paperIsolation:base.paperIsolation,smallWindows:true,syntheticDataOnly:true};
};
