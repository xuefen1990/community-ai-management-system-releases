'use strict';

const {createHash, randomUUID} = require('node:crypto');
const {personName, personGroup, personIdentityCard, text} = require('./helpers');
const {identity, canRead} = require('./agent');
const {mutateDomain} = require('../foundation-domains');
const {dutyPlans} = require('../foundation-duty');

const targets = {
  cadre: {list: 'dutyCadres', title: '干部名册（值班及摸底共用）'},
  public_post: {list: 'dutyPublicPosts', title: '公益岗 / 护林员名册'},
};
const targetPattern = /(?:(?:社区|居委会|村委会|村委|村|居)?(?:两委|组)?|摸底|值班)干部|公益性?岗(?:位)?|护林员/;
const rosterTopic = /干部|公益性?岗|护林员|名册核对|人员档案核对/;
const adding = /添加|新增|增加|加入|加到|加进|加上|加至|纳入|列入|编入|放入|放进|放到|录入|登记|补充到|补入|补进|列为|作为|导入|转入|加为|加个|加一下|(?:名单|名册)(?:里|中)?加/;
const lookup = /(?:查|找|调取|调出|核对|匹配|检索|提取|搜索)[\s\S]*(?:居民|村民|人员|档案)|(?:居民|村民|人员)?档案[\s\S]*(?:查|找|调取|调出|核对|匹配|检索|提取|搜索)/;
const negative = /不(?:要|用|必|能|加|再|需)|别(?:把|将|加|写|录|动)|取消|暂缓|仅查|只查|先查查就好|怎么|如何|是否|有没有|能否.*[？?]$/;
const countPattern = /(?:等|共|一共|这)?(\d+|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九两])(?:个人|人|位|名)(?!员)/;
const reply = content => ({provider:'system', handled:true, content});
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const list = rows => Array.isArray(rows) ? rows : [];
const display = ({name,group}) => name + (group ? '（'+group+'）' : '');
const groupKey = group => group.replace(/^第?([一二三四五六七八九十两\d]+)组$/, (_,n)=>number(n)+'组');
function number(value) {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value);
  const digit = c => c==='两'?2:'零一二三四五六七八九'.indexOf(c);
  if (!value.includes('十')) return digit(value);
  const [t,u] = value.split('十');
  return (t?digit(t):1)*10 + (u?digit(u):0);
}

// Remove instruction phrases at word boundaries. Keep unmatched names for
// clarification, even if all other residents have exact archive matches.
function parseNames(input) {
  const cleaned = input.replace(/(?:是否已?经?|有没有|在不在|是不是|哪些人?|谁)(?:已|已经)?(?:在|属于|加入|登记|列入)?|(?:先)?(?:帮我)?(?:看看|看下|看一下)|(?:的)?(?:成员|情况)|还没在|不在|未加入|里面有|[吗呢](?=[？?。！]?$)/g,' ')
    .replace(/["“”‘’]/g,'').replace(countPattern,' ')
    .replace(/(?:刚才|上面|上述|以上|这)(?:的|些)?(?:几个人|几位|几个|人员|人)?(?=\s|加入|添加|录入|放入)|(?:的)?(?:居民|村民|人员)?档案调出来|(?:请|帮我)?(?:把|将)?(?:刚刚|刚才)(?:找到|查到|查询到|匹配到)的(?:人员|人)?/g,' ')
    .replace(new RegExp('(?:社区|村务)?(?:值班(?:人员)?[的里中]?)?(?:'+targetPattern.source+')(?:人员)?(?:花名册|名单|名册|库)?(?:里面|当中|之中|中|里|上)?','g'),' ')
    .replace(/(?:把|将)?[他她](?=加|录入|放入|列入|纳入|登记)/g,' ')
    .replace(/(?:在|从|到|去)?(?:本机|系统)?(?:居民|村民|人员|人口)(?:的)?(?:档案|信息库|资料库|一户一档)(?:里面|当中|中|里)?/g,' ')
    .replace(/(?:然后|之后|接着|再|并且|并|最后|先)?(?:批量|一起|全部|都|直接|分别)?(?:添加|新增|增加|加入|加到|加进|加上|加至|纳入|列入|编入|放入|放进|放到|录入|登记|补充到|补入|补进|列为|作为|导入|转入|加为|加个|加)(?:一下)?(?:到|至|为|进|入)?/g,' ')
    .replace(/(?:先|再|分别)?(?:查询|查找|查出|查一下|查一查|查查|查(?=看|档案|资料|信息)|找出|找到|找|调取|调出|获取|核对|匹配|检索|提取|搜索|调出来|调)(?:下|一下)?(?:他们|她们|这几个人|这些人)?(?:的)?(?:基本|相关|个人|人员|档案)?(?:数据|信息|资料|档案)?(?:出来)?/g,' ')
    .replace(/(?:的)?(?:档案|个人信息|基本资料|信息|数据)(?:调出来|查出来)?/g,' ')
    .replace(/(?:以下|下列|下面|这|上述|上面)(?:几个|几名|几位|些)?(?:人员|人|名字|姓名)|他们|她们|名单如下|姓名如下|人员如下|等人|等几个人/g,' ')
    .replace(/(?:麻烦你|请你|麻烦|请|能不能|帮忙|帮我|给我|我想|需要|我要|可以|然后|之后|接着|并且|最后|批量|一起|全部|分别)/g,' ');
  const tokens = cleaned.split(/[\s,，、。；;：:！!？?\/]+|以及|还有|(?<=\p{Script=Han}{2})[和与及](?=\p{Script=Han}{2})/u);
  const entries = [];
  for (let token of tokens) {
    token=token.replace(/^[把将在从往给再先并都到的去]+/,'').replace(/(?:的|再|等|并|都|吧|了)$/,'');
    if (!token || /^(?:一下|几个|至|人|到|后|一并|中|里|和|及|与|也|下|个|还|一同|同样|内|向|出来|呢|名单|名册|里面|人员|姓名|数据|一下子)$/.test(token)) continue;
    const grouped = token.match(/^(.+?)[（(](.+?)[）)]$/) || token.match(/^(.+?)(?:是|选)(.{1,10}组)(?:的)?$/);
    const prefix = token.match(/^(第?[一二三四五六七八九十\d]+组)(.+)$/);
    entries.push(grouped ? {name:grouped[1],group:grouped[2]} : prefix ? {name:prefix[2],group:prefix[1]} : {name:token,group:''});
  }
  return entries;
}

function resident(person) {
  return {
    personId:text(person.id || person.personId), name:personName(person),
    phone:text(person.phone || person.mobile || person.phone_number || person.phoneNumber),
    idCard:personIdentityCard(person).toUpperCase(),
  };
}
function resolve(db, entries, kind) {
  const byName = new Map();
  for (const row of list(db.personnel)) {
    if (row.deletedAt || row.deleted_at || row.isDeleted || row.is_deleted || row.deleted === true) continue;
    const key = personName(row);
    if (!byName.has(key)) byName.set(key,[]);
    byName.get(key).push(row);
  }
  const existing = kind ? list(db[targets[kind].list]) : [];
  const ready=[], issues=[], skipped=[], ambiguous=[];
  const seen = new Set();
  for (const entry of entries) {
    const matches = (byName.get(entry.name)||[]).filter(p=>!entry.group || groupKey(personGroup(p))===groupKey(entry.group));
    if (!matches.length) { issues.push('未查到 '+display(entry)); continue; }
    if (matches.length>1) {
      ambiguous.push(entry.name);
      issues.push(entry.name+' 有重名，请补充组别（'+[...new Set(matches.map(p=>personGroup(p)||'未填组别'))].join('、')+'）。同组重名请到档案中核实');
      continue;
    }
    const row = matches[0], data=resident(row), group=personGroup(row);
    if (!data.personId || data.name.length>50 || data.idCard.length>32 || (kind && data.phone && !/^1\d{10}$/.test(data.phone))) {
      issues.push(entry.name+' 的档案编号、姓名或联系方式需人工核对'); continue;
    }
    if (seen.has(data.personId)) { skipped.push(entry.name+' 重复提及'); continue; }
    seen.add(data.personId);
    if (existing.some(p=>text(p.personId || p.person_id)===data.personId)) { skipped.push(entry.name+' 已在名册'); continue; }
    if (kind && [...existing,...ready.map(r=>r.data)].some(p=>personName(p)===data.name ||
      (data.idCard && personIdentityCard(p).toUpperCase()===data.idCard) || (data.phone && text(p.phone)===data.phone))) {
      issues.push(entry.name+' 与名册或本批其他人同名、同证件或同手机号，请人工核实'); continue;
    }
    ready.push({data, group, ref:{name:data.name, group:entry.group, hash:digest([data,group])}});
  }
  return {ready,issues,skipped,ambiguous};
}

function permissions(actor,operation='create') {
  return ['personnel','work'].every(module=>canRead(actor,{permission:{module}}))
    && (actor.owner || actor.account.permissions.work.includes(operation));
}

function followUp(context, input) {
  const choice = input.match(/^(?:选|是|就选)?(.{1,10}组)(?:的)?[。！]?$/);
  const correction = input.match(/^(?:把|将)?(.+?)(?:改为|改成|换成|写错了是)([^。！]+)[。！]?$/);
  if (correction && context.entries.some(e=>e.name===correction[1])) {
    return context.entries.flatMap(e=>e.name===correction[1]?parseNames(correction[2]):[e]);
  }
  if (choice && context.ambiguous.length===1 && !choice[1].includes('是')) {
    return context.entries.map(e=>e.name===context.ambiguous[0]?{...e,group:choice[1]}:e);
  }
  const entries = parseNames(input);
  if (entries.length===1 && entries[0].group && context.ambiguous.includes(entries[0].name))
    return context.entries.map(e=>e.name===entries[0].name?entries[0]:e);
  if (!context.entries.length && /^[\p{Script=Han}、，,。；;\s（）()0-9·]+$/u.test(input)) return entries;
  return null;
}

// Only names explicitly supplied by this user in this conversation can carry
// over. Never turn a model response or a search result into a write request.
async function plan(service, input, conversationId) {
  const target = input.match(targetPattern)?.[0];
  const check = Boolean(target && /在不在|是否在|是否已|有没有|是不是|哪些人?.*在|谁.*在|(?:核对|看看|查询|查下|查一下|查查).*名(?:单|册)|名单.*[吗？?]/.test(input)
    && !/再(?:把|将|添加|加入)|然后|请加入|帮我把|新增|添加至|添加到/.test(input));
  const add = adding.test(input);
  const search = lookup.test(input);
  if (!target && !search && !service.rosterContexts?.size && !(add && /档案/.test(input) && /名单|名册/.test(input))) return null;
  const actor = await identity(service).catch(()=>null);
  if (!actor) return reply('无法核对当前账号，请重新登录。');
  const contexts = service.rosterContexts ||= new Map();
  for (const [id,state] of contexts) if (state.expires<=Date.now()) contexts.delete(id);
  const key=JSON.stringify([actor.key,conversationId]);
  const prior=contexts.get(key);
  contexts.delete(key);
  let kind = target ? (target.includes('干部')?'cadre':'public_post') : '';
  let entries, expected=number(input.match(countPattern)?.[1]);
  if (prior && /^(取消|不用了|算了|不加了|放弃)$/.test(input)) return reply('已取消名册核对，未修改数据。');
  if (!kind && !prior?.checkOnly && add && /名单|名册|花名册/.test(input) && (search || /档案|他们|她们/.test(input)) &&
      !/发放|工资|补贴|资金|工作事项|会议记录|合同/.test(input)) {
    return reply('还不能确定要写入哪个名册。当前可从人员档案加入干部名册、公益岗或护林员名册，请注明目标和姓名。未修改数据。');
  }
  let checkOnly=check;
  if (prior?.checkOnly && /^(?:把|将)?(?:他们|她们|没在的|不在的|未加入的|没加入的)?(?:都)?(?:加进去|加上|添加|加入|加入名册|加入名单)[。！]?$/.test(input)) {
    entries=prior.entries;
    kind=prior.kind;
    expected=prior.expected;
  } else if (kind && (add || check)) {
    if ((!check && negative.test(input)) || /移除|删除|剔除|排除|除了|只要|不要|不含|不包括|先别|暂不/.test(input))
      return reply('未修改名册。如需办理，请只列出要加入的姓名和目标名册。');
    if (/工资|薪酬|发钱|发放|补贴|报酬|授权|权限|任命|排班|账号/.test(input) ||
        (/干部/.test(input) && /公益性?岗|护林员/.test(input)))
      return reply('请单独指定干部名册或公益岗 / 护林员名册。工资、排班和账号需分别办理，本次未修改。');
    entries=parseNames(input);
    if (!entries.length && prior && /[他她](?!们)/.test(input) && prior.entries.length!==1)
      return reply('上次查询涉及多人，请明确要加入的姓名和目标名册。未写入。');
    if (!entries.length && prior && (!prior.kind || /他们|她们|这(?:些|几|两|三|四|五|六|七|八|九|十|\d)|上面|刚才|以上/.test(input))) {
      entries=prior.entries;
      expected ||= prior.expected;
    }
  } else if (prior && !target && !search && !/新建|查询|帮我|打开|导出|统计|证明|安排|删除|修改|天气|如何|为什么/.test(input)) {
    entries=followUp(prior,input);
    if (!entries) {
      if (prior.kind && /^(确认|确认执行|继续|好的|可以)$/.test(input)) {
        contexts.set(key,prior);
        return reply('名册还未核对完整，请先补充姓名或组别。未写入。');
      }
      return null;
    }
    kind=prior.kind;
    checkOnly=prior.checkOnly;
    expected=prior.expected;
  } else if (!target && search && !/证明|电话|联系方式|手机|住址|地址|家庭|户号|年龄|身份证|修改|更新|删除|统计|多少|所有|全部|导出|党员|关系|名单|[？?]/.test(input)) {
    entries=parseNames(input);
    if (!entries.length || entries.some(e=>!/^[\p{Script=Han}·]{2,8}$/u.test(e.name))) return null;
    // Keep single-person profile questions on the existing detailed lookup.
    if (entries.length===1 && !/档案调出来|调出.*档案|调取.*档案/.test(input)) return null;
  } else return null;

  if (!canRead(actor,{permission:{module:'personnel'}})) return reply('当前账号没有查看人员档案的权限，未查询或写入。');
  if (checkOnly && !canRead(actor,{permission:{module:'work'}})) return reply('当前账号没有查看名册的权限。');
  if (kind && !checkOnly) {
    const decision=await service.authorizeControlledAction({type:'duty_roster_add',actorKey:actor.key});
    if (!decision.allowed) return reply(decision.reason+'。未查询或写入。');
  }
  const title=kind?targets[kind].title:'人员档案';
  const remember = ambiguous => {
    if (contexts.size>=20) contexts.delete(contexts.keys().next().value);
    contexts.set(key,{kind,entries,ambiguous,expected,checkOnly,expires:Date.now()+10*60*1000});
  };
  if (!entries.length) {
    remember([]);
    if (checkOnly) return reply('请列出要在'+title+'中核对的姓名，用顿号分隔。');
    return reply('要加入'+title+'的是哪几位？请用顿号分隔姓名，重名可写成“姓名（组别）”。');
  }
  if (entries.length>100 || entries.some(e=>!/^([\p{Script=Han}·]{2,20})$/u.test(e.name))) {
    return reply('未能完整识别姓名，请用顿号分隔并注明目标名册，每次最多核对 100 人。未写入。');
  }
  let db;
  try { db=await service.databaseStore.read(); }
  catch { return reply('暂时无法读取本机人员档案，未修改名册，请稍后重试。'); }
  const {ready,issues,skipped,ambiguous}=resolve(db,entries,kind);
  const names=ready.map(r=>display({name:r.data.name,group:r.group})).join('、');
  const notes=skipped.length?'\n已跳过 '+skipped.join('，'):'';
  if (expected && expected!==new Set(entries.map(display)).size) {
    return reply('提到 '+expected+' 人，识别到 '+[...new Set(entries.map(display))].join('、')+'。人数不一致，请重新列出完整姓名和目标名册。未写入。');
  }
  if (checkOnly && !issues.length) {
    remember([]);
    return reply(['名册核对 · '+title, names?'尚未加入 '+names:'', ...skipped,
      names?'本次仅查询。需要加入时，可回复“把没在的加进去”。':'本次仅查询，未写入。'].filter(Boolean).join('\n'));
  }
  if (issues.length || !kind) {
    remember(ambiguous);
    return reply([kind?'名册核对 · '+title:'人员档案核对',names?'已匹配 '+names:'',...issues,notes,
      issues.length?'本次未写入。可回复“姓名是二组的”或“把原姓名改为正确姓名”。':'可继续说“把他们加入干部名册”或“加入公益岗名单”。'].filter(Boolean).join('\n'));
  }
  if (!ready.length) return reply(title+'没有需要新增的人员。'+notes);
  const missing=ready.filter(r=>!r.data.phone || !r.data.idCard).map(r=>r.data.name);
  const summary=['将 '+ready.length+' 人加入'+title,names,notes.trim(),
    '从人员档案带入姓名、手机号、身份证号并关联原档案。'+(missing.length?'资料不全的字段留空（'+missing.join('、')+'）。':''),
    '不改原档案，不排班、不发放工资、不开通账号'].filter(Boolean).join('\n');
  const action=service.queueControlledAction({type:'duty_roster_add', actorKey:actor.key,
    module:'值班人员管理',object:{name:title+' · '+names},summary,
    before:{},after:{kind,people:ready.map(r=>r.ref)}});
  return service.finalizeControlledProposal({
    ...reply(summary+'。\n可以回复“去掉某人”或“再加上某人”。核对后请确认，取消则不写入。'), needsConfirmation:true,
    action:{type:'confirm',riskLevel:action.riskLevel,rosterCount:ready.length,proposalId:action.id},
  },{conversationId,originalRequest:'从人员档案加入'+title+' · '+names});
}

// A change to the proposed list invalidates the previous confirmation.
// Re-run the same archive checks, including on people kept in the proposal.
async function revise(service,input,conversationId) {
  const action=service.pendingAction;
  if (action?.type!=='duty_roster_add') return null;
  if (/^(不要了|不用了|先不加|不加了|取消任务|不加入|先不添加)[。！]?$/.test(input)) return service.cancelPendingAction();
  const change=input.replace(/[。！]$/,'').match(/^(?:请|帮我)?(?:再加上|再加|再添加|去掉|去除|不要|不加|只加|(?:把|将)?.+?(?:改成|改为|换成))(.+)$/);
  if (!change) return null;
  const decision=await service.authorizeControlledAction(action);
  if (!decision.allowed) return service.cancelPendingAction();
  const {people,kind}=action.after;
  const prefix=change[0].slice(0,-change[1].length);
  const replace=prefix.match(/^(?:请|帮我)?(?:把|将)?(.+?)(?:改成|改为|换成)$/);
  const original=people.map(({name,group})=>({name,group}));
  const extra=parseNames(change[1]);
  const cancel=await service.cancelPendingAction();
  let entries;
  if (replace && original.some(p=>p.name===replace[1])) {
    entries=original.flatMap(p=>p.name===replace[1]?extra:[p]);
  } else if (!replace && /再加|再添加/.test(prefix)) {
    entries=[...original,...extra];
  } else if (!replace && extra.every(e=>original.some(p=>p.name===e.name))) {
    entries=original.filter(p=>extra.some(e=>p.name===e.name)===prefix.includes('只加'));
  }
  if (!entries?.length || !extra.length || extra.some(e=>!/^[\p{Script=Han}·]{2,20}$/u.test(e.name)))
    return {...cancel,content:'原确认已取消，未写入。请重新列出要加入的姓名和目标名册。'};
  return plan(service,'把'+entries.map(display).join('、')+'加入'+(kind==='cadre'?'干部名册':'公益岗名册'),conversationId);
}

function apply(db, action, now) {
  const {kind,people}=action.after;
  if (!Object.hasOwn(targets,kind) || !people?.length) throw Error('名册任务不完整，请重新发起');
  const {ready,issues}=resolve(db,people,kind);
  if (issues.length || ready.length!==people.length || ready.some((r,i)=>r.ref.hash!==people[i].hash))
    throw Error('档案或名册已变化，本批未写入，请重新核对');
  const target=targets[kind];
  action.after.created=ready.map(({data})=>{
    const {item}=mutateDomain(db,'POST','/duty/people',{
      ...data,personType:kind,position:'',responsibility:'',
    },{now,uuid:randomUUID});
    return {id:item.id,hash:digest(db[target.list].find(row=>row.id===item.id))};
  });
  return '将'+people.map(p=>p.name).join('、')+(people.length>1?'共 '+people.length+' 人':'')+'加入'+target.title;
}

function verify(db, after) {
  if (!Object.hasOwn(targets,after.kind) || !after.created?.length || after.created.length!==after.people.length) return false;
  const rows=list(db[targets[after.kind].list]);
  return after.created.every(item=>rows.some(row=>row.id===item.id && digest(row)===item.hash));
}
function undo(db, after) {
  if (!verify(db,after)) throw Error('名册记录已变化，不能自动撤销');
  const key=targets[after.kind].list;
  const ids=new Set(after.created.map(item=>item.id));
  const rows=db[key].filter(row=>ids.has(row.id));
  const names=new Set(rows.map(r=>r.name));
  const assigned=dutyPlans(db).some(p=>p.days.some(day=>list(day.assignments).some(a=>
    ids.has(a.personId) || names.has(a.nameSnapshot || a.name))));
  if (assigned) throw Error('本批人员已有值班安排，请先人工核对，不能自动撤销');
  db[key]=db[key].filter(row=>!ids.has(row.id));
}
module.exports={plan,revise,apply,verify,undo,permissions,rosterTopic};
