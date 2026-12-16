'use strict';

const agent=require('./agent');
const {categories}=require('../../shared/funds-workbook-model');

// The chat can propose a source only. The funds editor re-reads it and owns confirmation.
module.exports=async function fundsDraft(service,message){
  const q=message.replace(/\s/g,'');
  if(!/(沿用|复制|复用|新建|建立|生成|套用|照搬|按.*做)/.test(q) ||
    !/(上年|去年|20\d{2}年)/.test(q) || !/(补贴|承包费|工资|杂工|自定义款项)/.test(q))return null;
  if(/统计|查询|汇总|多少|公示|报表|导出|分析|对比|清单|有没有/.test(q)&&!/(草稿|新项目|新年度|沿用|复用)/.test(q))return null;
  const reply=content=>({provider:'system',content});
  const actor=await agent.identity(service);
  if(!actor.owner||agent.mode(service,actor)==='read')return reply('请使用有办理权限的主账号，在非只读模式下预览发放草稿。');
  if(/删除|转账|打款|直接发放|已发放|换卡|改卡|剔除|排除|只要|除去|增加人员|不要|别生成|停发|[季度]|\d+月/.test(q.replace(/年度/g,'')))
    return reply('目前可沿用整份年度名单。涉及调整人员、期间或付款的要求，请在资金发放中心逐项核对。本次未执行。');
  const year=service.now().getFullYear();
  const years=[...q.matchAll(/(20\d{2})年/g)].map(m=>Number(m[1]));
  const from=/去年|上年/.test(q)?year-1:years[0];
  const target=years.find(v=>v!==from)||(/明年/.test(q)?year+1:/今年|本年/.test(q)?year:from+1);
  if(!from||target<=from||years.length>2||target>2099)return reply('请注明原项目和要建立的较新年度。');
  const kinds=categories.filter(([,label])=>q.includes(label.replace(/补贴|发放/g,'')));
  if(kinds.length>1||q.includes('补贴')&&kinds.some(([,label])=>!label.includes('补贴')))return reply('每次只能核对一个项目，请指定一种业务和原项目名称。');
  const kind=kinds[0]?.[0];
  const candidates=(await service.databaseStore.read()).fundsWorkbookProjects?.filter(p=>
    Number(p.year)===from&&!p.deletedAt&&!p.recycleInfo&&!p.isTest&&p.snapshots?.length&&p.entries?.length&&
    (kind?p.category===kind:['farmland','rice','straw','subsidy'].includes(p.category)))||[];
  const named=candidates.filter(p=>p.name&&q.includes(p.name));
  const options=named.length?named:candidates;
  if(options.length!==1)return reply(options.length?
    '找到多个已确认项目，请在指令中写明原项目全名。'+options.slice(0,6).map(p=>p.name).join('、'):
    from+' 年没有匹配的已确认年度项目，请核实年份、业务类型或打开原项目查看。');
  const p=options[0];
  const standard=q.match(/(?:每亩|标准)(?:调整为|改为|设为|为|按|是|[:：])?(\d+(?:\.\d{1,2})?)元/)?.[1]||'';
  if((/元|标准|单价|每亩/.test(q)&&!standard)||standard&&(!['farmland','straw','rice'].includes(p.category)||!Number(standard)||q.match(/元/g)?.length!==1))
    return reply('请明确一种补贴和统一标准，例如“沿用去年地力保护补贴，每亩120元”。其他计发方式可在草稿中填写。');
  return {...reply('已找到「'+p.name+'」共 '+p.entries.length+' 条。可预览 '+target+' 年整份名单，'+
    (standard?'统一标准 '+standard+' 元。':'金额和标准清空后待填。')+'请在预览中核对，尚未写入。'),
    data:{fundsDraft:{projectId:p.id,revision:p.revision,year:target,standard}}};
};
