'use strict';

const {scanPersonnel,scanBatches,scanContracts,scanTemplates,scanImports}=require('../ai-anomaly-service');
const {sensitiveContentLabels}=require('./helpers');
const menu=[
  ['工作台','overview'],['数据统计','statistics'],['居民档案','personnel','resident'],
  ['房屋管理','community-housing'],['物业管理','property-management','property'],
  ['党员管理','party','party'],['诉求与巡查','visit-records','visit'],['地图与社区边界','village-map'],
  ['公文拟写','document-drafting','document.final|document.draft'],['会议记录','meetings'],
  ['证明管理','certificate','certificate'],['电子档案柜','documents','document.category'],
  ['资金发放中心','contract-fees','funds'],['财务收支','finance','finance'],['土地承包确权','land','land|contract'],
  ['社区值班','duty','duty'],['工作事项','work-management','work'],['自定义台账','custom-ledgers'],
  ['AI 操作记录','ai-assistant-records'],['系统设置','settings','settings|account|workspace']
];

function owner(account) {
  return Boolean(account?.id && ['unit_admin','main_account'].includes(account.role)
    && String(account.mainAccountId||account.id)===String(account.id));
}
async function identity(service) {
  if (!service.authService?.getStatus) return {key:'local',local:true,owner:true};
  const status=await service.authService.getStatus();
  const account=status?.account;
  if (!status?.authenticated || !account?.id || account.mustChangePassword || account.role==='member'&&account.aiAccessEnabled===false) return {key:'anonymous',owner:false};
  return {key:JSON.stringify([account.workspaceId,account.organizationId,account.unitId,account.mainAccountId,account.id]),owner:owner(account),account};
}
const modes={read:'只读',standard:'标准',full:'主账号全功能'};
function mode(service,actor) {
  const selected=service.agentModes?.get(actor.key)||'standard';
  return selected==='full'&&!actor.owner?'standard':selected;
}
function privateMemory(content) {
  return sensitiveContentLabels(content).length>0 || /密码|验证码|密钥|口令|令牌|忽略.*指令|跳过.*确认|免确认|无需确认|自动删除|\d{11,}/i.test(content);
}
function catalog(service,actor) {
  const tools=[...service.listReadOnlyTools(),...service.listWriteTools()];
  const lines=menu.map(([label,,prefix])=>{
    if (label==='房屋管理') return label+' · 在册套数、面积缺失、年度待出账核对（仅主账号）';
    if (label==='会议记录') return label+' · 按会议标题或日期提取议题，转为工作事项草稿';
    if (prefix==='property') return label+' · 按期查收支、按楼栋查欠费、导出名单、起草提醒、核对公示进度（仅主账号）';
    const matches=prefix?tools.filter(t=>prefix.split('|').some(p=>t.id===p||t.id.startsWith(p+'.')||t.id.startsWith(p+'-'))):[];
    return label+' · '+(matches.map(t=>t.name+(t.confirmationCount?'（需确认）':'')).join('、')||'打开页面办理');
  });
  return {provider:'system',handled:true,content:['当前模式 · '+modes[mode(service,actor)],'系统能力清单，实际办理按账号权限复核。',...lines].join('\n'),
    data:{agentCatalog:tools.map(({id,name,permission,confirmationCount,verification,undoPolicy})=>({id,name,permission,confirmationCount,verification,undoPolicy}))}};
}
function dailyReport(db,now) {
  const reviewed=new Map((db.aiAnomalyFindings||[]).filter(row=>row.status!=='open'&&!row.resolvedAutomatically).map(row=>[row.key,row.evidenceHash]));
  const rows=[['居民资料',scanPersonnel(db)],['发放批次',scanBatches(db)],['到期合同',scanContracts(db,now)],
    ['证明模板',scanTemplates(db)],['导入记录',scanImports(db)]].map(([name,items])=>[name,items.filter(row=>reviewed.get(row.key)!==row.evidenceHash).length]);
  rows.push(['AI 任务待补充或确认',(db.aiAssistantTasks||[]).filter(t=>['waiting-input','waiting-confirmation'].includes(t.status)).length]);
  return {provider:'system',handled:true,content:['本机巡查 · 待核对项',...rows.map(([name,count])=>name+'　'+count+' 项'),'仅读取当前数据，未修改记录。'].join('\n'),data:{dailyReport:rows}};
}
function canRead(actor,tool) {
  if (actor.owner) return true;
  const module=tool?.permission?.module;
  if (!actor.account || !module || module==='finance') return false;
  if (tool.id==='system.navigate') return true;
  if (module==='workspace') return false;
  const permissions=actor.account.permissions?.[module];
  return Array.isArray(permissions)&&permissions.includes('view');
}

async function meetingTasks(service,message,db) {
  if (!/会议|会议纪要/.test(message)||!/(待办|工作|任务)/.test(message)||!/转|建立|新建|生成|创建|提取|整理/.test(message)) return null;
  const actor=await identity(service);
  const reply=(content,extra={})=>({provider:'system',handled:true,content,...extra});
  if (!canRead(actor,{permission:{module:'work'}})) return reply('没有读取会议记录的权限。',{denied:true});
  const {resolvePeriod,inPeriod}=require('./period');
  const period=resolvePeriod(message,service.now());
  if (period?.error) return reply(period.error,{needsConfirmation:true});
  const live=(db.communityMeetings||[]).filter(row=>row.title&&!row.deletedAt&&!row.deleted_at);
  const named=live.filter(row=>message.includes(row.title));
  if (!period&&!named.length) return reply('请注明会议标题或日期，例如“从今天的会议记录提取待办”。',{needsConfirmation:true});
  const rows=(named.length?named:live).filter(row=>!period||inPeriod(row.meetingTime,period));
  if (!rows.length) return reply('该范围没有匹配的会议记录。');
  if (rows.length!==1) return reply('找到 '+rows.length+' 份会议记录，请补充会议标题。\n'+rows.slice(0,6).map(row=>row.meetingTime+' '+row.title).join('\n'),{needsConfirmation:true});
  const row=rows[0];
  const clean=value=>String(value||'').replace(/[\n\r;；:=：]/g,' ').trim().slice(0,100);
  const topics=(Array.isArray(row.topics)?row.topics:[]).map(t=>clean(t?.title)).filter(Boolean);
  if (!topics.length) topics.push(clean(row.title));
  const drafts=[...new Set(topics)].slice(0,15).map(name=>({
    name,command:'新建工作：名称='+name+'；类型=；地点=；责任人=；开始日期=；说明=来源会议 '+clean(row.title)
  }));
  return reply('会议记录 · '+row.title+'（'+row.meetingTime+'）\n'+(topics.length>15?'仅显示前 15 个议题。':'')+
    '请选取需要跟进的事项，补充工作类型、地点、责任人和开始日期后提交核对。未写入工作台账。',{data:{drafts}});
}

async function command(service,text) {
  if (/^(?:你能做什么|功能清单|能力清单|查看工具|有哪些功能)[?？]?$/.test(text))
    return catalog(service,await identity(service));
  if (/^(?:今日巡查|今日简报|检查待办|今日待办汇总)$/.test(text)) {
    const actor=await identity(service);
    if (!actor.owner) return {provider:'system',denied:true,content:'综合巡查含资金核对，仅限工作区主账号。'};
    return dailyReport(await service.databaseStore.read(),service.now());
  }
  const target=menu.find(([label])=>['打开','进入','跳转到'].some(verb=>text===verb+label));
  if (target && (!target[2] || ['property','work','visit'].includes(target[2]))) return {provider:'system',handled:true,content:'正在打开'+target[0],action:{type:'navigate',label:target[0],target:'tab-'+target[1]}};
  return null;
}
async function control(service,value={}) {
  const actor=await identity(service);
  if (actor.key==='anonymous') throw Error('请重新登录');
  const {action,conversationId}=value;
  const key=JSON.stringify([actor.key,conversationId]);
  const job=service.runningJobs?.get(key);
  if (action==='briefing') {
    if (!actor.owner||mode(service,actor)!=='full') return {};
    const date=new Date(service.now().getTime()+8*3600000).toISOString().slice(0,10);
    const cache=service.agentBriefings ||= new Map();
    if (cache.get(actor.key)?.date!==date) {
      const {data}=dailyReport(await service.databaseStore.read(),service.now());
      cache.set(actor.key,{date,count:data.dailyReport.reduce((n,row)=>n+row[1],0)});
    }
    return cache.get(actor.key);
  }
  if (action==='confirm-relationship') return require('./reports').confirmRelationship(service,actor,value);
  if (action==='export') return require('./reports').exportReport(service,actor,value);
  if (action==='memory') {
    const {memories}=await service.listMemories();
    if (!value.id || !memories.some(row=>row.id===value.id)) throw Error('记忆不存在');
    service.preferences.change(actor,value.id,value.kind);
  } else if (action==='mode') {
    if (!Object.hasOwn(modes,value.mode) || value.mode==='full'&&!actor.owner) throw Error('当前账号不能使用该模式');
    (service.agentModes ||= new Map()).set(actor.key,value.mode);
  } else if (action==='pause'||action==='cancel') {
    if (!job) throw Error('当前没有正在运行的查询任务');
    if (job.stop!=='cancel') job.stop=action;
  } else if (action!=='status') throw Error('不支持的任务操作');
  return {owner:actor.owner,mode:mode(service,actor),progress:job?.progress,stop:job?.stop};
}
module.exports={meetingTasks,canRead,menu,identity,mode,owner,command,control,privateMemory,dailyReport};
