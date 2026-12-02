'use strict';
const {revision,fail}=require('./foundation-data-model');
const M=require('../shared/certificate-management-model');
const values=v=>v&&typeof v==='object'?v:{};
function signature(v){return revision({templateId:v.templateId,templateVersion:v.templateVersion,subjects:values(v.subjects||v.subjectSnapshots),values:values(v.values||v.valueSnapshot),system:values(v.system),outputOverride:v.outputOverride||null,aiReviewed:v.aiReviewed===true});}
function replay(record,input){
 if(!record)return null;
 if((record.issueSignature||signature(record))!==signature(input))fail('VERSION_CONFLICT','本次开具内容已变化，请点击“开下一份”，不能覆盖上一份证明');
 return {item:record,record,duplicate:true};
}
function draft(input,template,now,mode){
 const next={...(mode==='village'?structuredClone(input):M.communityDraft(input)),status:'draft',templateName:template.name,updatedAt:now};
 next.templateSnapshot||=M.normalizeCertificateTemplate(template).versions.find(v=>v.versionNumber===next.templateVersion);
 next.personName=next.subjects?.person1?.name||'';next.idCard=next.subjects?.person1?.idCard||'';
 return next;
}
module.exports={signature,replay,draft};
