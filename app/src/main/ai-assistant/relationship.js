'use strict';

const {personName, text, localDate} = require('./helpers');
const {canRead, identity} = require('./agent');
const topic = /亲属|家庭成员|的关系|关系如何|是否同户|家庭关系|关系.{0,3}证明|户主关系|同一?户|什么关系|有何关系|(?:两人|二人|之间|兄弟|姐妹|父子|母子|父女|母女).{0,6}关系|与户主/;
const correction = /^(?:把|将)?([^\s]+?)(?:改为|改成|换成)([^\s。！]+)[。！]?$/;
const continuation = s => !/查询|打开|工作|天气|你好|取消|谢谢|新建|删除|统计|物业|金额|发放|多少钱|缴费|导出表格/.test(s) &&
  (/^(?:[\u3400-\u9fff·]{2,8}|.{0,10}(?:证明|导出|word|docx|重新核对).{0,12})[。？]?$/i.test(s) || correction.test(s));
const certificate = /证明|word|docx|导出/i;
const reply = content => ({provider:'system',handled:true,needsConfirmation:true,content});
const readable = (actor,module) => canRead(actor,{permission:{module}});

function namesIn(db, input) {
  const pool = new Set((db.personnel || []).map(personName).filter(name => name && input.includes(name)));
  // A shorter name inside another name is not an independent match.
  const names = [];
  for (const name of [...pool].sort((a,b) => b.length-a.length)) {
    if (input.includes(name)) {
      names.push(name);
      input = input.split(name).join(' ');
    }
  }
  return names;
}

function draftFor(data, db, date) {
  const {left, right, relationship} = data || {};
  if (!relationship || !left?.householdId || left.householdId !== right?.householdId) return;
  const head = p => /^(户主|户主本人)$/.test(p.relationToHead);
  const kin = /^(?:子女|儿子|女儿|[长次幼独二三四五六七八九十]?[子女]|配偶|丈夫|妻子|父亲?|母亲?|兄弟|姐妹|兄妹或姐弟|哥哥|弟弟|姐姐|妹妹|孙子|孙女|外孙子?|外孙女|祖父|祖母|外祖父|外祖母)$/;
  if (!kin.test(relationship) || (head(left) && head(right))) return;
  const mode = require('../../shared/work-mode').fromDatabase(db);
  const source = mode==='village' ? '本村村民档案' : '本社区居民档案';
  const [owner,member] = head(right) ? [right,left] : [left,right];
  let conclusion, basis;
  if (head(owner)) {
    // The archived wording can be more specific than the query summary (子女).
    const term = ({儿子:'子',女儿:'女',夫:'配偶',妻:'配偶',妻子:'配偶',丈夫:'配偶'})[member.relationToHead] || member.relationToHead;
    conclusion = member.name+'系'+owner.name+'之'+term+'。';
    basis = owner.name+'与'+member.name+'登记在同一户，户主为'+owner.name+'。';
  } else {
    const relation = relationship==='兄妹或姐弟'?'兄弟姐妹':relationship;
    basis = left.name+'与'+right.name+'均登记为同一户主的子女。';
    conclusion = left.name+'与'+right.name+'系'+relation+'关系。';
  }
  const opening = '经核对'+source+'，';
  return {
    title:'亲属关系证明', date,
    unit:text(db.settings?.villageName ?? db.foundationSettings?.village_name),
    concise:opening+conclusion, detailed:opening+basis+conclusion,
    closing:'特此证明。'
  };
}

async function localRelationship(service, db, messages, directive) {
  const previous = (messages || []).filter(m => m.role==='user').slice(0,-1).slice(-4).map(m=>text(m.content));
  const last = previous.at(-1) || '';
  const start = previous.findLastIndex(s=>topic.test(s));
  const follow = start>=0 && previous.slice(start+1).every(continuation) && continuation(directive);
  if (!topic.test(directive) && !follow) return;
  if (/劳动关系|租赁关系|合同关系|人际关系|合作关系|借贷关系|关系图|关联关系|组织关系/.test(directive)) return;
  if (/证明历史|证明记录|开过|开具记录|查询历史|打开证明管理/.test(directive)) return;
  const actor = await identity(service);
  if (!readable(actor,'personnel')) return reply('当前账号无权查询居民档案。');
  let request = directive;
  const current = namesIn(db,directive);
  if (!follow && !current.length && /的关系|什么关系/.test(directive) &&
      !/居民|村民|家庭|亲属|证明|同户|两人|他们|二人/.test(directive) && !namesIn(db,last).length) return;
  let prior = follow ? previous[start] : last;
  if(follow) for(const part of previous.slice(start+1)){
    const edit=part.match(correction);
    prior=edit && prior.includes(edit[1]) ? prior.split(edit[1]).join(edit[2]) : prior+' '+part;
  }
  const before = namesIn(db,prior);
  const change = directive.match(correction);
  if (follow && change) {
    if(!prior.includes(change[1]) || !current.includes(change[2])) return reply('无法确认要更正的姓名。请同时写出两人的完整姓名。');
    request = prior.split(change[1]).join(change[2]);
  } else if (follow && current.length < 2) {
    if (!current.length && !topic.test(directive) && !certificate.test(directive) && !/重新核对|他们|二人|两人|[组村]$/.test(directive)) {
      return reply('没有匹配到补充的姓名。请同时写出两人的完整姓名，我会在本机重新核对。');
    }
    if (before.length===2 && current.length===1 && !before.includes(current[0]))
      return reply('要替换哪一位？请写“把原姓名改成新姓名”，或同时写出两人的完整姓名。');
    request = prior+' '+directive;
  } else if(follow && current.length===2 && !topic.test(directive)){
    request = directive+(certificate.test(prior)?' 关系证明':' 关系核对');
  } else if (!current.length && /他们|二人|两人|这两位/.test(directive) && before.length===2) {
    request = last+' '+directive;
  }
  const names = namesIn(db,request);
  if (names.length>2) return reply('匹配到多位居民，请明确本次要核对的两人姓名。');
  const result = service.answerResidentRelationshipQuestion(db,request+' 关系核对',names);
  if (!result || !certificate.test(request)) return result;
  if (!readable(actor,'certificate')) return reply('当前账号无权使用证明管理，未生成文档。');
  const draft = draftFor(result.data, db, localDate(service.now()));
  if (!draft) {
    result.needsConfirmation=true;
    result.content+='\n尚未生成 Word。请先核实两人姓名、户号及与户主关系。';
  } else {
    result.data.relationshipDraft=draft;
    result.needsConfirmation=true;
    result.content+='\n请先审阅证明，确认内容后再导出 Word。';
  }
  return result;
}
module.exports={localRelationship, draftFor, topic};
