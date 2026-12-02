'use strict';
// Read-time associations: never rewrite a resident or an issued proof to build history.
const {buildPersonnelView,fail}=require('./foundation-data-model');
const Identity=require('../shared/chinese-identity-card');
const card=v=>String(v||'').replace(/\s/g,'').toUpperCase();
function index(database){const people=buildPersonnelView(database).people,byId=new Map(people.map(p=>[String(p.id),p])),byCard=new Map();for(const p of people){const key=card(p.idCard);if(!key)continue;const rows=byCard.get(key)||[];rows.push(p);byCard.set(key,rows);}return {people,byId,byCard};}
function subjects(record){const entries=Object.entries(record.subjectSnapshots||record.subjects||{}).filter(([,v])=>v&&typeof v==='object');return entries.length?entries:[['person1',{id:record.personId||record.residentId,name:record.personName||record.residentName,idCard:record.idCard||record.id_card}]];}
function linkedPeople(record,idx){return [...new Set(subjects(record).flatMap(([,p])=>{if(p.id&&idx.byId.has(String(p.id)))return [String(p.id)];const rows=idx.byCard.get(card(p.idCard))||[];return rows.length===1?[String(rows[0].id)]:[];}))];}
function validateSubjects(database,record){const idx=index(database);for(const [,p]of subjects(record)){const original=p.id?idx.byId.get(String(p.id)):null;if(p.id&&!original)fail('NOT_FOUND','所选居民已不存在，请重新选择或改为手动人员');if(card(p.idCard)&&card(p.idCard)!==card(original?.idCard)&&!Identity.validate(p.idCard).valid)fail('INVALID_INPUT','本次手动填写的身份证号不正确，请核对');if(!p.id)continue;const matches=idx.byCard.get(card(p.idCard))||[];if(matches.some(other=>String(other.id)!==String(p.id)))fail('IDENTITY_CONFLICT','本次身份证号属于其他居民，请核对人员，不会覆盖居民档案');}}
module.exports={index,subjects,linkedPeople,validateSubjects};
