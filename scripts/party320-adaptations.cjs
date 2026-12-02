'use strict';
const acorn = require('../app/node_modules/acorn');
function once(source, from, to, label) {
  if (source.split(from).length !== 2) throw Error('3.2.0 迁入位置变化：' + label);
  return source.replace(from, to);
}
function replaceSetup(source, name, replacement) {
  const prefix = 'const ';
  const ast = acorn.parse(prefix + source + ';', { ecmaVersion: 'latest', sourceType: 'module' });
  const setup = ast.body[0].declarations[0].init.properties.find(p => p.key?.name === 'setup');
  const node = setup?.value.body.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === name);
  if (!node) throw Error('3.2.0 方法位置变化：' + name);
  return source.slice(0, node.start - prefix.length) + replacement + source.slice(node.end - prefix.length);
}
function adaptNode(name, source) {
  if (name === 'dit') {
    source = replaceSetup(source, 'he', `function he(member){if(!member)return null;const people=o.people.length>0?o.people:(a.people||[]),card=String(member.id_card||'').trim().toUpperCase();if(card)return people.find(person=>String(person.idCard||person.id_card||'').trim().toUpperCase()===card)||null;const id=member.personId||member.person_id;if(id){const direct=people.find(person=>person.id===id);if(direct)return direct;}const matches=people.filter(person=>member.name&&person.name===member.name);return matches.length===1?matches[0]:null;}`);
    source = replaceSetup(source, 'Se', `async function Se(){const members=(a.members||[]).filter(row=>b.value.includes(row.id||row.id_card)&&row.member_type==='流动党员');if(!members.length){l.notify({type:'warning',message:'请选择可移除的流动党员档案'});return;}if(!await l.confirm({title:'批量移除流动党员',message:'移除所选 '+members.length+' 名流动党员记录？居民档案保留。',tone:'danger'}))return;try{await removePartyMembers(members);pe();n('refresh');l.notify({type:'success',message:'已移除所选流动党员记录'});}catch(error){l.notify({type:'error',message:error.message||'移除失败，原记录已保留'});}}`);
    source = replaceSetup(source, 'qe', `async function qe(){f.value=false;const members=(a.members||[]).filter(row=>row.member_type==='流动党员');if(!members.length){l.notify({type:'info',message:'暂无可移除的流动党员记录'});return;}if(!await l.confirm({title:'清理流动党员',message:'移除 '+members.length+' 名流动党员记录？本居党员、居民档案及未关联历史记录保留。',tone:'danger'}))return;try{await removePartyMembers(members);n('refresh');l.notify({type:'success',message:'流动党员记录已移除'});}catch(error){l.notify({type:'error',message:error.message||'移除失败，原记录已保留'});}}`);
    source = source.replaceAll('清空流动党员与无效记录', '清理流动党员');
  }
  if (name === 'Dit') source = once(source, 'd.value={name:O.name,id_card:O.idCard||O.id_card,', 'd.value={name:O.name,residentVersion:O.version,id_card:O.idCard||O.id_card,', '发展档案居民版本');
  if (name === 'eut') source = replaceSetup(source, 'k', `async function k(member){const stages=['申请人','积极分子','发展对象','预备党员','正式党员'];const index=stages.findIndex(stage=>stage===member.stage);if(index<0||index>=stages.length-1)return;const stage=stages[index+1],today=new Date().toISOString().slice(0,10);try{await savePartyMember({member,form:{stage,memberType:member.member_type,joinDate:stage==='正式党员'?today:member.join_date||'',phone:member.phone},branches:a.branches});n('refresh');l.notify({type:'success',message:'已将 '+member.name+' 推进至'+stage+'，并同步居民党内资料'});}catch(error){l.notify({type:'error',message:error.message||'推进阶段失败，原资料已保留'});}}`);
  if (name === 'Aut') source = replaceSetup(source, 'M', `async function M(){o.value=true;try{let rows=g.value==='免缴'?m.value.filter(row=>!row.disabled):m.value.filter(row=>row.paid&&!row.disabled);if(!rows.length&&['全额已交','已交纳'].includes(g.value))rows=m.value.filter(row=>!row.disabled);await savePartyDuesBatch({year:Number(a.year),entries:[{member:a.member,previous:a.existingDues,status:g.value,paidAt:v.value||'',standardCents:Math.round(Number(i.value||0)*100),months:rows.map(row=>({month:row.month,amountCents:g.value==='免缴'?0:Math.round(Number(row.amount||0)*100)}))}]});l.notify({type:'success',message:'党费登记已保存'});n('refresh');n('close');}catch(error){l.notify({type:'error',message:error.message||'保存失败，已保留本次填写'});}finally{o.value=false;}}`);
  if (name === 'Act') {
    source = replaceSetup(source, 'Re', `async function Re(){if(!M.value.length){l.notify({type:'warning',message:'请选择收缴月份'});return;}H.value=true;try{const year=Number(r.value||o);const entries=j.value.map(member=>{const previous=(a.dues||[]).find(row=>String(row.year)===String(year)&&(row.member_id===member.id||member.id_card&&row.id_card===member.id_card));const eligible=_S(member,year),selected=M.value.filter(month=>eligible.includes(month)),standard=Math.round(Number(I.value||member.dues_standard||10)*100);const months=(previous?.paid_months||[]).filter(month=>!selected.includes(month)).map(month=>({month,amountCents:Math.round(Number(previous.monthly_amounts?.[month]??previous.monthly_amount??0)*100)})).concat(selected.map(month=>({month,amountCents:F.value&&previous?.paid_months?.includes(month)?Math.round(Number(previous.monthly_amounts?.[month]??previous.monthly_amount??0)*100):standard})));return{member,previous,months,paidAt:O.value||'',status:'已缴'};});await savePartyDuesBatch({year,entries});P.value=false;n('refresh');l.notify({type:'success',message:'已完成批量党费登记'});}catch(error){l.notify({type:'error',message:error.message||'整批保存失败，原记录已保留'});}finally{H.value=false;}}`);
    source = replaceSetup(source, 'fe', `function fe(){const year=r.value,rows=[['序号','党员姓名','党员类型','身份证号','所属党支部','入党时间','年度','月缴标准','年度应缴','已缴月份','状态','登记日期']];te.value.forEach((row,index)=>{const member=row.member,due=row.dues;rows.push([index+1,member.displayName||member.name||'',member.member_type||'',member.id_card||'',member.branch||'',member.join_date||'',year,due.monthly_amount||member.dues_standard||0,(member.dues_standard||0)*(row.eligibleMonths?.length??12),(due.paid_months||[]).join('、'),due.status||'',due.paid_date||'']);});exportPartyDues(rows,'党费收缴台账_'+year+'年度.xlsx');l.notify({type:'success',message:'已导出党费台账 Excel'});}`);
  }
  if (name === 'tft') source = replaceSetup(source, 'D', `async function D(){if(!p.value.title.trim()){l.notify({type:'warning',message:'请填写会议主题'});return;}o.value=true;try{await savePartyMeeting({meeting:a.meeting,form:p.value,present:g.value,absent:v.value,branches:a.branches});n('refresh');n('close');l.notify({type:'success',message:'会议考勤已保存'});}catch(error){l.notify({type:'error',message:error.message||'会议保存失败，填写内容已保留'});}finally{o.value=false;}}`);
  return source;
}
function adaptRoster(source) {
  source = once(source, '  const memberMap = new Map();', `  const memberMap = new Map();
  const byCard=new Map(),byId=new Map(),byName=new Map();
  const cardKey=value=>String(value||'').trim().toUpperCase();
  for(const person of personnelList){const card=cardKey(person.idCard||person.id_card);if(card&&!byCard.has(card))byCard.set(card,person);if(person.id)byId.set(String(person.id),person);const name=String(person.name||'').trim();if(name){const matches=byName.get(name)||[];matches.push(person);byName.set(name,matches);}}
  const findPerson=(member,card,name)=>{if(card)return byCard.get(cardKey(card));const direct=byId.get(String(member.personId||member.person_id||member.id||''));if(direct)return direct;const matches=byName.get(String(name||'').trim())||[];return matches.length===1?matches[0]:undefined;};`, '名册索引');
  source = once(source, "personnelList.find(p => (idCard && (p.idCard || p.id_card) === idCard) || (p.name === (m.name || m.nameSnapshot) && (m.name || m.nameSnapshot)))", "findPerson(m,idCard,m.name||m.nameSnapshot)", '明确记录居民匹配');
  source = once(source, 'const key = idCard || m.id;', 'const linked = findPerson(m,idCard,m.name||m.nameSnapshot);\n    const key = cardKey(idCard) || linked?.id || m.id;', '无证关联去重');
  source = once(source, 'const key = idCard || p.id;', 'const key = cardKey(idCard) || p.id;', '证件索引统一');
  source = once(source, "member_type: isLocal ? '本村党员' : '流动党员',", "member_type: isLocal ? '本村党员' : (mType==='非本村户籍党员'?'非本村户籍党员':'流动党员'),", '保留非本居户籍身份');
  source = once(source, 'is_mobile_party: isLegacyMobileMemberType(mType),', 'is_mobile_party: parseMobilePartyFlag(m.party_info||m.partyInfo||m) ?? isLegacyMobileMemberType(mType),', '流动身份独立保留');
  source = once(source, "        ? isLegacyMobileMemberType(existing?.member_type)", "        ? (existing?.is_mobile_party ?? isLegacyMobileMemberType(existing?.member_type))", '关联居民不覆盖流动标志');
  source = once(source, 'if (isLocal && !linkedPerson && !isRecordDev) {\n      return;\n    }', '/* Unlinked historical members remain visible for later association. */', '保留未关联历史党员');
  source = once(source, 'if (!isOfficialOrProbation && !isDevCandidate) {\n        return;\n      }', '/* Explicit party records remain authoritative when resident tags are incomplete. */', '保留标签不全记录');
  source = once(source, "const person = m.id_card\n      ? personnelList.find(p => (p.idCard || p.id_card) === m.id_card)\n      : personnelList.find(p => p.id === m.id || (m.name && p.name === m.name));", "const person = findPerson(m,m.id_card,m.name);", '补全索引');
  source = once(source, '      id: m.id,\n      person_id:', '      id: m.id,\n      residentVersion:linkedPerson?.version,\n      resident_link_state:linkedPerson?\'linked\':\'pending\',\n      person_id:', '关联状态');
  source = once(source, '          id: `party_auto_${p.id || idCard}`,', '          id: `party_auto_${p.id || idCard}`,\n          residentVersion:p.version,\n          resident_link_state:\'linked\',', '合成记录版本');
  source = once(source, '          branch: branchName,', "          branch: branchName,\n          branchId:String(branchIdByName.get(branchName)||'').startsWith('auto_branch_')?'':(branchIdByName.get(branchName)||''),", '居民来源支部标识');
  source = source.replaceAll('本村党员的数据源必须来自一户一档村民库！若一户一档已清空或删除此人，则孤立的本村党员记录不应展示', '显式党员记录继续保留；居民关联缺失时标为待关联');
  return source;
}
module.exports = { adaptNode, adaptRoster };
