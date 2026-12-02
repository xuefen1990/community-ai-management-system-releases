'use strict';
(function(root){
 const defaults={titleFont:'songti',titleSize:22,titleBold:false,bodyFont:'fangsong',bodySize:16,lineSpacing:28,firstLineChars:2,signatureGapLines:3,margins:{top:28,right:24,bottom:28,left:24}};
 function normalize(v={}){const n=(x,d,a,b)=>Number.isFinite(Number(x))?Math.max(a,Math.min(b,Number(x))):d,font=(v,d)=>['songti','fangsong','heiti','kaiti'].includes(v)?v:d;return {paper:'A4',titleFont:font(v.titleFont,defaults.titleFont),bodyFont:font(v.bodyFont,defaults.bodyFont),titleBold:v.titleBold===true,titleSize:n(v.titleSize,22,9,42),bodySize:n(v.bodySize,16,9,32),lineSpacing:n(v.lineSpacing,28,12,60),firstLineChars:n(v.firstLineChars,2,0,4),signatureGapLines:n(v.signatureGapLines,3,0,8),margins:Object.fromEntries(Object.entries(defaults.margins).map(([k,d])=>[k,n(v.margins?.[k],d,10,50)]))};}
 const api={defaults,normalize};if(typeof module==='object'&&module.exports)module.exports=api;if(root)root.CertificateLayout=api;
})(typeof window!=='undefined'?window:globalThis);
