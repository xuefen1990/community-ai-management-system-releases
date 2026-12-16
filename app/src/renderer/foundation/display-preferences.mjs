// Store only presentation choices. Keep the original theme picker and reset flow.
const key = 'cj.display.v1';
const media = matchMedia('(prefers-color-scheme: dark)');
const choices = {
  mode:['外观',['主题默认','跟随系统','浅色','深色']],
  density:['界面密度',['标准','紧凑','宽松']],
  rows:['表格行高',['标准','紧凑','舒适']],
  side:['侧边栏',['自动','展开','收起']],
  zoom:['显示比例',['使用上方字号','90%','100%','115%','130%']],
};
const read = name => { try { return JSON.parse(localStorage.getItem(name)) || {}; } catch { return {}; } };
let prefs = read(key);
function apply() {
  const body = document.body, theme = read('cwt_theme_preferences_v2');
  const dark = [theme.currentStyleId === 'deep-dark',media.matches,false,true][prefs.mode || 0];
  body.classList.toggle('dark-theme', dark);
  body.classList.toggle('light-theme', !dark);
  document.documentElement.classList.toggle('dark',dark);
  body.dataset.palette = theme.currentStyleId || 'eco-green';
  for (const name of ['density','rows','side']) body.dataset[name] = prefs[name] || 0;
  const original = {compact:.92,standard:1,large:1.15}[theme.fontSizeMode] || 1;
  const zoom = [original,.9,1,1.15,1.3][prefs.zoom || 0] || original;
  window.api.setZoomFactor(zoom);
  document.documentElement.style.setProperty('--cwt-font-scale',String(zoom));
}
function fill(panel) {
  const section = document.createElement('div');
  section.className = 'cj-display';
  for (const [name,[label,options]] of Object.entries(choices)) {
    const field = document.createElement('label'), select = document.createElement('select');
    select.name = name;
    options.forEach((text,i)=>select.add(new Option(text,String(i))));
    select.value = prefs[name] || 0;
    select.onchange = () => {prefs[name]=select.selectedIndex; save();};
    field.append(label,select);
    section.append(field);
  }
  panel.append(section);
}
function save() {
  localStorage.setItem(key, JSON.stringify(prefs));
  apply();
  document.querySelectorAll('.cj-display select').forEach(el=>{el.value=prefs[el.name]||0;});
}
export function installDisplayPreferences() {
  apply();
  media.addEventListener('change',()=>{if(prefs.mode===1) apply();});
  let pending = false;
  const check = () => {
    pending=false;
    const panel=document.querySelector('.theme-customizer-dialog .el-dialog__body');
    if (panel && !panel.querySelector('.cj-display')) fill(panel);
  };
  new MutationObserver(records=>{
    if (!pending && records.some(r=>r.addedNodes.length && (r.target===document.body || r.target.closest?.('.el-overlay')))) {
      pending=true;requestAnimationFrame(check);
    }
  }).observe(document.body,{childList:true,subtree:true});
  document.addEventListener('click',e=>{
    if (e.target.closest('[data-testid="sidebar-theme-customizer"]')) setTimeout(check,180);
    if (!e.target.closest('.theme-customizer-dialog') || e.target.closest('.cj-display')) return;
    const reset=e.target.closest('[data-testid="btn-reset-theme-defaults"]');
    const font=e.target.closest('.el-segmented');
    const palette=e.target.closest('.customizer-section') && !font;
    if(reset) prefs={};
    else if(font) prefs.zoom=0;
    else if(palette) prefs.mode=0;
    requestAnimationFrame(save);
  },true);
}
