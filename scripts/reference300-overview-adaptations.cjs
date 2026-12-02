'use strict';
// Apply from the pinned generator, never by editing its emitted bundle.
module.exports=function adaptLandOverview(source){
 const replacements=[
 ['T=Qd(h.reduce((z,Q)=>z+Gl(Q.areaSquareMeterX100)/100,0))','T=Qd(h.filter(z=>z.areaUnit!=="㎡").reduce((z,Q)=>z+Gl(Q.areaSquareMeterX100)/100,0)),landSquareArea=Qd(h.filter(z=>z.areaUnit==="㎡").reduce((z,Q)=>z+Gl(Q.areaSquareMeterX100)/100,0))'],
 ['landAreaMu:T,expiringLandCount','landAreaMu:T,landAreaSqm:landSquareArea,expiringLandCount'],
 ['area:p.value.landAreaMu||0,expiring:','area:p.value.landAreaMu||0,areaLabel:String(p.value.landAreaMu||0)+" 亩"+(p.value.landAreaSqm?" / "+p.value.landAreaSqm+" ㎡":""),expiring:'],
 ['L(u(t).landStats.area)+" 亩"','L(u(t).landStats.areaLabel||u(t).landStats.area+" 亩")'],
 ];
 for(const [before,after] of replacements){if(source.includes(after))continue;if(source.split(before).length!==2)throw Error('土地首页摘要适配锚点变化：'+before);source=source.replace(before,after);}return source;
};
