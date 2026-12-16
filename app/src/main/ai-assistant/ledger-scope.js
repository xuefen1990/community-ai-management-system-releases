'use strict';
const { readPropertyFinance } = require('../property-finance');
const { getPropertyFees } = require('../property-fees');
const reconciliation = require('../property-reconciliation');
const agent=require('./agent');
const { formatMoney } = require('./helpers');
const { resolvePeriod, inPeriod } = require('./period');

const fees = /欠费|欠缴|未缴|没交|未交|实缴|应缴|应收|实收|缴费|物业费|催缴/;
const housing=/在册房屋|房屋数量|几套房|多少套房|缺面积|缺少面积|未填面积|待出账|未出账|已出账|报修工单|报修情况|公共设施/;
const summary = /收入|支出|收支|结余|到账|对账|余额|流水|公示/;
const committee = /居委|村委|社区财务|村级|村务财务/;
const answer = (content, extra = {}) => ({ provider:'system', handled:true, content, ...extra });
const ask = content => answer(content, { needsConfirmation:true });
const sum = (rows,key) => {
  if (!rows.every(r=>Number.isSafeInteger(r[key]))) return null;
  const value=rows.reduce((n,r)=>n+r[key],0);
  return Number.isSafeInteger(value)?value:null;
};
const money = value => value===null?'数据不完整':formatMoney(value);

function buildingKey(name) {
  return String(name||'').trim().replace(/^第/,'').replace(/(?:号楼|号?栋|幢|#楼?)$/,'').replace(/^0+(?=\d)/,'');
}

function billAnswer(database, params, period, heading, message, building) {
  const atBuilding = row => !building || buildingKey(row.buildingName)===building;
  if (!period.annual) {
    if (!/实缴|实收|缴费明细/.test(message) || /欠|应缴|应收|没交|未交|未缴|催缴/.test(message))
      return ask('物业费按自然年出账。请指定年度查询欠费，或按月查询有缴费日期的实缴明细。');
    params.set('view','payments');
    const entries=getPropertyFees(database,params).payments.filter(r=>atBuilding(r)&&inPeriod(r.date,period));
    return answer(heading+' · 按缴费日期统计，跨账单年度，未计入无日期的历史汇总。实缴 '+money(sum(entries,'amountCents'))+'，共 '+entries.length+' 笔。');
  }
  const items=getPropertyFees(database,params).items.filter(atBuilding);
  if (!items.length) return answer(heading+' 尚无物业费账单。');
  const pending=items.filter(i=>i.status==='待核对'||!Number.isSafeInteger(i.owedCents));
  const strict=/未缴|没交|未交/.test(message) && !/未缴清|没交清|未交清/.test(message);
  const owing=items.filter(i=>i.status!=='待核对'&&Number.isSafeInteger(i.owedCents)&&i.owedCents>0&&(!strict||i.paidCents===0));
  const label = strict?'未缴（实缴为零）':'欠缴（含部分缴费）';
  const totals='应缴 '+money(sum(items,'dueCents'))+'，实缴 '+money(sum(items,'paidCents'))+'，欠缴 '+money(sum(items,'owedCents'));
  const result=[heading+' · 物业收费年度账单（含历史汇总）',totals+'，待核对 '+pending.length+' 张。'];
  result.push(label+' '+owing.length+' 张，合计 '+money(sum(owing,'owedCents'))+'，名单排除待核对账单。');
  const data={billCount:items.length,owingCount:owing.length,pending:pending.length};
  if (/按楼|各栋|分楼|分类|分组|表格|导出|名单|明细|通知|催缴/.test(message)) {
    const groups=new Map();
    for (const row of owing) {
      const name=row.buildingName || '未标楼栋';
      if (!groups.has(name)) groups.set(name,[]);
      groups.get(name).push(row);
    }
    for (const [name,rows] of [...groups].slice(0,20))
      result.push(name+' · '+rows.length+' 张 · '+money(sum(rows,'owedCents')));
    if (groups.size>20) result.push('仅展示前 20 栋，可下载完整列表。');
    if (owing.length) {
      data.propertyReport={heading,label,rows:owing.map(i=>[i.buildingName,i.unitName,i.roomNo,i.dueCents,i.paidCents,i.owedCents])};
      if (/催缴|通知/.test(message)) {
        data.propertyReport.draft=heading+'物业费缴费提醒\n尊敬的业主：\n请核对本年度物业费缴纳情况。如有欠费，请携带相关凭据至物业服务中心核对并办理缴费。已缴费的业主请忽略本提醒。感谢您的配合。';
        result.push('已拟好通知草稿，尚未发送。');
      }
    }
  }
  return answer(result.join('\n'),{data});
}

function remembered(service,key,message,sites) {
  const previous=service.ledgerScopes?.get(key);
  if (!previous || previous.expiry<Date.now() || message.length>48 ||
      !/(?:月|季度|半年|年|栋|号楼|幢|收入|支出|收支|缴|欠费|余额|没交|对账|公示|结余|导出|表格|通知|整小区)/.test(message) ||
      !/^(?:那|再|还|改成|换成|上个?月|本月|今年|去年|第?[一二三四\d]+季|\d+月|\d+(?:栋|号楼|幢)|支出|收入|欠费|未缴|实缴|按楼|导出|做个表|写.*通知|整小区)/.test(message)
      || /新增|修改|删除|登记|居民|村民|资金|补贴|会议|合同|导入|工资|任务|发放|设置/.test(message)) return message;
  if (committee.test(message) || /物业|小区/.test(message.replace('整小区','')) || sites.some(s=>message.includes(s.name))) return message;
  const site=sites.find(s=>s.id===previous.siteId);
  if (previous.siteId && !site) return message;
  const date=/今年|去年|本年|\d{4}年|上个?月|本月|今天|昨天/.test(message)?'':
    /月|季度|半年/.test(message)?previous.year+'年':previous.period;
  const building=/整小区|栋|幢|号楼/.test(message)?'':previous.building;
  const metric=fees.test(message)||summary.test(message)?'':previous.metric;
  return [site?site.name+'物业':'居委会财务',date,building,metric,message,'多少'].join(' ');
}

async function ledgerQuestion(service,database,input,conversationId='',pageContext=null) {
  const sites=(database.communitySites||[]).filter(s=>s.name&&!s.deletedAt&&!s.deleted_at);
  const session=service.authService?.session?.user;
  const mayFollow=conversationId && service.ledgerScopes?.size;
  if (!mayFollow && !housing.test(input) && !fees.test(input) && !summary.test(input)) return null;
  const actor=await agent.identity(service);
  const key=conversationId && JSON.stringify([actor.key,session?.id,conversationId]);
  let message=key?remembered(service,key,input.trim(),sites):input;
  if (pageContext && actor.owner && agent.mode(service,actor)==='full' &&
      /物业|本小区|这个小区/.test(input) && !committee.test(input) && !sites.some(site=>input.includes(site.name))) {
    const site=sites.find(s=>s.id===pageContext.siteId);
    if (site && !/[\u4e00-\u9fa5](?:小区|花园|雅苑|公寓|苑|园)/.test(input.replace(/本小区|这个小区/g,''))) {
      const year=/^(?:19|20)\d\d$/.test(pageContext.year)&&!/\d{4}|年|上个?月|本月|今天|昨天/.test(input)?pageContext.year+'年':'';
      message=site.name+' '+year+' '+input;
    }
  }
  const matches=sites.filter(s=>message.includes(s.name));
  const property=/物业|小区|业主缴|住户实缴/.test(message)||matches.length;
  if (!housing.test(message)&&!fees.test(message)&&!summary.test(message) || !property&&!/(多少|统计|明细|金额|合计|结余|总额|分类|汇总)/.test(message)) return null;
  if (!property && /发放|补贴|承包|合同|工资|土地|拟写|证明|新增|登记一笔|修改|清空/.test(message)) return null;
  if (!actor.owner) return answer('财务查询仅限当前工作区主账号使用。',{denied:true});
  const period=resolvePeriod(message,service.now());
  if (period?.error) return ask(period.error);
  const parts=[...message.matchAll(/(\d+)(?:号楼|号?栋|幢|#楼?)/g)];
  if (parts.length>1 || /[一二三四五六七八九十A-Za-z](栋|号楼|幢)|\d+单元|\d+室|房号|单户|门牌|按户|业主姓名|\d+-\d{3,4}(?!\d)|\d+到\d+栋/.test(message))
    return ask('请指定单个数字楼栋或查询整小区。单户、单元及多个楼栋请到物业管理筛选。');
  const building=parts.length?buildingKey(parts[0][1]):'';
  function finish(result,site) {
    if (!result || !period || result.needsConfirmation) return result;
    result.data={...result.data,scope:{source:site?site.name:'村居财务',period:period.label,building}};
    if (key) {
      const scopes=service.ledgerScopes ||= new Map();
      if (scopes.size>=50) scopes.delete(scopes.keys().next().value);
      scopes.set(key,{siteId:site?.id,year:period.year,period:period.annual?period.year+'年':
        period.start===period.end?period.start:period.start+'至'+period.end,
        metric:message.match(/未缴清|未缴|未交|没交|实缴|欠费|欠缴|收入|支出|结余|收支|对账/)?.[0]||(fees.test(message)?'物业费':'收支'),
        building:building?building+'栋':'',expiry:Date.now()+900000});
    }
    return result;
  }
  if (!property && housing.test(message)) return ask('请指定一个在册小区全名。');
  if (!property) {
    if (building) return ask('请注明需要查询的物业小区和年度。');
    if (!/财务|居委|村委|社区|村级|村务/.test(message)&&(database.propertyFinanceEntries?.length||database.propertyFeeBills?.length||sites.length))
      return ask('请说明查询居委会或村委会财务，还是指定小区的物业财务，并注明年度。');
    return finish(await service.aiToolRegistry.execute('finance.summary-query',{service,database,message}));
  }
  if (committee.test(message)||/删除|录入|新增|修改|清空|作废|登记一笔|停用|移除|注销|清除/.test(message))
    return ask('请分别在对应账本办理。物业查询不会修改任何记录。');
  if (housing.test(message)&&!fees.test(message)&&!summary.test(message)) {
    if (matches.length!==1) return ask('请指定一个在册小区全名。');
    const site=matches[0];
    const source=site.name+(building?' · '+building+'栋':'');
    if (/报修工单|报修情况|公共设施/.test(message)) {
      if (building||period) return ask('报修和设施概况支持查询小区当前状态，不能按时间或楼栋筛选。');
      const {repairs,facilities}=require('../property-operations').readOperations(database,new URLSearchParams({siteId:site.id}));
      const rows=[['报修工单',repairs.length],['未完成工单',repairs.filter(r=>r.status!=='已完成').length],
        ['公共设施',facilities.length],['检修中',facilities.filter(r=>r.condition==='检修中').length]];
      return answer(source+' · 当前物业服务概况\n'+rows.map(([key,n])=>key+' '+n).join('，'),{data:{summaryTable:rows}});
    }
    if (/出账/.test(message)&&!period?.annual) return ask('请明确一个完整的出账年度。');
    if (period&&!/出账/.test(message)) return ask('在册房屋只提供当前快照。查询年度出账情况请注明“待出账”或“已出账”。');
    const index=require('../housing-import').housingIndex(database,site.id);
    const byHouse=house=>index.byBuildingId.get(index.byUnit.get(house.unitId).buildingId).name;
    const houses=index.properties.filter(h=>!building||buildingKey(byHouse(h))===building);
    const missing=houses.filter(h=>!Number.isFinite(Number(h.area))||Number(h.area)<=0);
    const rows=[['在册房屋',houses.length],['建筑面积缺失或无效',missing.length]];
    if (period) {
      const billed=new Set((database.propertyFeeBills||[]).filter(b=>b.siteId===site.id&&b.year===period.year).map(b=>b.propertyId));
      const count=houses.filter(h=>billed.has(h.id)).length;
      rows.push([period.label+'已出账',count],[period.label+'待出账',houses.length-count]);
    }
    return answer(source+' · 当前在册房屋\n'+rows.map(([key,n])=>key+' '+n+' 套').join('，'),{data:{summaryTable:rows}});
  }
  if (!period) return ask('请指定账单年度或财务查询时段。');
  if (matches.length!==1) return ask('请指定一个在册小区全名及年度，例如“2026年甲小区物业收入是多少”。');
  const site=matches[0];
  const params=new URLSearchParams({siteId:site.id,year:period.year});
  const heading=[site.name,building?building+'栋':'',period.label].filter(Boolean).join(' · ');
  if (housing.test(message) && (fees.test(message)||summary.test(message))) return ask('请分别查询房屋、工单或收费，以免混淆统计范围。');
  if (fees.test(message)&&summary.test(message.replace(/缴费流水/g,'缴费明细'))&&!/三类公示/.test(message)) return ask('请区分住户实缴与物业财务入账。可以查询“物业费实缴”或“物业财务收入”。');
  if (/物业费|欠缴|未缴|实缴/.test(message)&&/按户|按房号/.test(message)) return ask('请指定小区或楼栋查询，单户请到物业管理核对。');
  if (fees.test(message)&&!/三类公示/.test(message)) return finish(billAnswer(database,params,period,heading,message,building),site);
  if (building||/按楼|分栋|各栋/.test(message)) return ask('物业财务流水没有可靠的楼栋归属，无法按楼栋统计。可按楼栋查询年度物业费。');
  if (/银行|到账|对账|流水|余额|公示/.test(message)) {
    if (period.start.slice(0,7)!==period.end.slice(0,7) || !period.start.endsWith('-01') || new Date(Date.parse(period.end+'T00:00Z')+86400000).getUTCDate()!==1)
      return ask('请指定整月查看对账与公示进度。请到物业财务 → 收支对账核对银行流水，入账金额不能代替银行到账金额。');
    params.set('month',period.start.slice(0,7));
    const queue=reconciliation.read(database,reconciliation.root+'/queue',params);
    const {drafts}=reconciliation.read(database,reconciliation.root+'/notices',params);
    const names={service:'物业服务费',public:'公共收益',agency:'代收代交费'};
    const lines=[heading+' · 公示草稿（未发布） · 待处理 '+queue.notices+' 类'];
    for (const d of drafts) {
      const status=d.openingCents===null?'期初待核对':'期末 '+money(d.closingCents);
      lines.push(names[d.ledger]+' · '+(d.rows.length?'收入 '+money(d.incomeCents)+'，支出 '+money(d.expenseCents):'尚无已核对流水')+'，'+status);
    }
    lines.push('本月待对账 '+(drafts[0]?.pendingCount??0)+' 笔。银行流水请到收支对账核对。本次未发布任何内容。');
    return finish(answer(lines.join('\n'),{data:{summaryTable:lines.map((line,index)=>[index===0?'范围':'核对项',line])}}),site);
  }
  const rows=readPropertyFinance(database,params).items.filter(r=>!r.voidedAt&&inPeriod(r.recordDate,period));
  const total=type=>sum(rows.filter(r=>r.recordType===type),'amountCents');
  const income=total('income'), expense=total('expense');
  if (income===null||expense===null||!Number.isSafeInteger(income-expense)) return ask('金额不完整或超过计算范围，请核对原始明细。');
  return finish(answer(heading+' · 物业财务收支明细（不含作废）\n收入 '+money(income)+'，支出 '+money(expense)+'，结余 '+money(income-expense)+'，共 '+rows.length+' 笔。',{data:{income,expense,count:rows.length}}),site);
}
module.exports={ledgerQuestion};
