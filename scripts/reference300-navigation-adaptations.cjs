'use strict';
function once(source, from, to) {
  if (source.split(from).length !== 2) throw Error('居民切换优化锚点变化：'+from.slice(0,80));
  return source.replace(from,to);
}
module.exports = function adaptResidentNavigation(name, source) {
  if (name === 'B2' && !source.includes('readResidentCollections(')) {
    source=once(source,'async function B2(){','async function B2(options={}){');
    source=once(source,'const[e,t,a,n,l,o]=await Promise.all([oa({path:`/people?limit=${Ho}`}),oa({path:`/households?limit=${Ho}`}),oa({path:`/village-groups?limit=${Ho}`}),oa({path:`/special-categories?limit=${Ho}`}),oa({path:`/household-link-groups?limit=${Ho}`}),oa({path:"/system-settings"})]),r=Sr(e)',
      'const bundle=await readResidentCollections(options);if(bundle.unchanged){await guard();return bundle;}const[e,t,a,n,l,o]=bundle.collections,r=Sr(e)');
  }
  if (name === 'Xr' && !source.includes('residentSnapshotLoad')) {
    source=once(source,'async function he({force:Me=!1,silent:lt=!1}={}){',
      'let residentSnapshotLoad=null;function he(options={}){if(residentSnapshotLoad)return options.force?residentSnapshotLoad.catch(()=>{}).then(()=>he(options)):residentSnapshotLoad;const pending=loadResidentSnapshot(options);residentSnapshotLoad=pending;pending.finally(()=>{if(residentSnapshotLoad===pending)residentSnapshotLoad=null}).catch(()=>{});return pending}async function loadResidentSnapshot({force:Me=!1,silent:lt=!1}={}){');
    source=once(source,'const dt=await B2();e.value=dt.people', 'const dt=await B2({allowUnchanged:v.value});if(dt.unchanged)return;e.value=dt.people');
  }
  return source;
};

module.exports.communityWording = source => source
  .replace(/村民(?=\s*[“”"]?一户一档)/gu, '居民')
  .replace('👥 居民“一户一档”档案库', '👥 居民档案');
