'use strict';
(function(root){
 const M=root.FundsWorkbookModel,P=root.FundsWorkbookPrint,R=root.FundsWorkbookReuse,E=P.esc;
 let navParent='',navBusiness='',typeEditor=null;
 const labels={reviewed:'已核对',prepared:'待打印',printed:'已打印',exported:'已导出',draft:'草稿',confirmed:'已确认报送',partial:'部分发放',completed:'已发放',pending:'待发放',paid:'已发放',failed:'失败',returned:'银行退回',person:'按人',household:'按户',parcel:'按地块',work:'按用工明细'};
 let optionsCanFinance=false,host,api,notify,context,project,catalog,tab='roster',page=1,size=20,query='',timer,serial=0,busy=false,starting=false,modalData,saveQueue=Promise.resolve(),dirty=false;let preview,legacyRows=[],openLegacy;const acceptedRevisions=new Map();
 const button=(action,label,extra='')=>`<button type="button" data-fwb="${action}" ${extra}>${label}</button>`;
 const field=(label,input)=>`<label><span>${E(label)}</span>${input}</label>`;
 const input=(name,value='',attrs='')=>`<input name="${E(name)}" value="${E(value)}" ${attrs}>`;
 const options=(items,current)=>items.map(([value,label])=>`<option value="${E(value)}"${String(current)===String(value)?' selected':''}>${E(label)}</option>`).join('');
 const badge=(status)=>`<span class="fwb-status ${status}">${E(labels[status]||status)}</span>`;
 const action=(name)=>`data-fwb="${name}"`;
 function live(){return host?.isConnected;}
 async function request(path='',body,method){const result=await api.businessRequest({path:'/api/v3/funds-workbooks'+path,method:method||(body?'PATCH':'GET'),...(body?{body:{...body,workspaceContext:context}}:{})});if(!result?.ok)throw Error(result?.error?.message||'办理未完成');root.FundsResidentLinking?.receive(result.data?.residentLinks);return result.data;}
 async function write(name,extra={}){if(typeEditor){if(name!=='layout')throw Error('当前为模板设计，请保存默认模板后再办理发放');project.template.sheets=project.template.sheets.map(s=>{const incoming=extra.sheets.find(v=>v.id===s.id);return incoming?M.printSheet(s,incoming):s;});mark();return {project};}if(!project)throw Error('请先打开年度项目');const result=await request('',{id:project.id,baseRevision:project.revision,action:name,...extra},['create','reuse','copy','template'].includes(name)?'POST':'PATCH');if(result.project){project=result.project;acceptedRevisions.set(project.id,project.revision);}return result;}
 function report(error){notify?.(error.message||String(error),'error');const target=host?.querySelector('.fwb-modal [data-fwb-error]')||host?.querySelector('[data-fwb-error]');if(target)target.textContent=error.message||String(error);}
 async function open(id,{forImport=false}={}){await flush();const ticket=++serial;const result=await request('?id='+encodeURIComponent(id));if(ticket!==serial||!live())return false;if(forImport)checkImportTarget(result.project);project=result.project;acceptedRevisions.set(project.id,project.revision);tab='roster';page=1;dirty=false;closeModal();renderProject();return true;}
 async function home(){await flush();if(typeEditor&&dirty){modal('模板尚未保存','<p>保存后，新建发放将使用此默认模板。也可以放弃本次调整。</p>',button('type-save','保存默认模板','class="primary"')+button('type-discard','放弃并返回'));return;}typeEditor=null;project=null;const ticket=++serial,data=await request();if(ticket!==serial||!live())return;catalog=data;renderHome();}
 function modal(title,html,footer='',{compact=false}={}){closeModal();const node=document.createElement('div');node.className='fwb-modal-backdrop';node.innerHTML=`<section class="fwb-modal${compact?' fwb-modal-compact':''}" role="dialog" aria-modal="true" aria-label="${E(title)}"><header><h3>${E(title)}</h3>${button('close-modal','×','aria-label="关闭窗口"')}</header><div class="fwb-modal-content">${html}<p data-fwb-error class="fwb-error" role="alert"></p></div><footer>${button('close-modal','取消')}${footer}</footer></section>`;host.appendChild(node);node.querySelector('input,select,button')?.focus();}
 function closeModal(){host?.querySelector('.fwb-modal-backdrop')?.remove();modalData=null;}
 function dismissModal(){
  const showDraft=modalData?.newProject&&project;
  closeModal();
  if(showDraft)renderProject();
 }
 function values(selector='form'){const form=host.querySelector('.fwb-modal '+selector);return Object.fromEntries(new FormData(form).entries());}
 function pager(count){const pages=Math.max(1,Math.ceil(count/size));page=Math.min(page,pages);return `<footer class="fwb-pager"><span>共 ${count} 条 · 第 ${page}/${pages} 页</span>${button('prev','上一页',page<=1?'disabled':'')}${button('next','下一页',page>=pages?'disabled':'')}<label>每页<select data-fwb-size>${options([[10,'10条'],[20,'20条'],[50,'50条']],size)}</select></label><label>跳至<input data-fwb-jump type="number" min="1" max="${pages}" value="${page}" aria-label="跳转页码"></label>${button('jump','跳转')}</footer>`;}
 function legacyActions(p){if(p.legacyType!=='farmland')return '';return `<details class="fwb-more"><summary>更多 ▾</summary><div>${[['farmland-attachments','主表与附件'],['farmland-export','导出原台账 Excel'],['farmland-audit','操作记录']].map(([kind,label])=>button('legacy-open',label,`data-id="${E(p.id)}" data-kind="${kind}"`)).join('')}</div></details>`;}
 const parentDefaults=[['subsidy','补贴','地力保护、秸秆还田、水稻等补贴'],['salary','工资','居组干部、保洁员等工资'],['contract','承包费','按地块、按组查看分配方案'],['labor','杂工','按用工明细、天数或工时办理'],['custom','自定义款项','其他款项和自定义模板']];
 const navRows=(rows,kind)=>rows.map((row,i)=>{const setting=catalog.navigation?.[kind]?.find(r=>r.key===row[0]);return {...{key:row[0],name:row[1],description:row[2],order:1000+i},...setting};}).sort((a,b)=>a.order-b.order);
 const parentFor=category=>M.categories.find(c=>c[0]===category)?.[2]||'custom';
 const businessRows=()=>[...M.categories.filter(c=>c[2]==='subsidy'&&catalog.templates.some(t=>t.id==='workbook-'+c[0])).map(c=>[c[0],c[1],'subsidy']),...catalog.templates.filter(t=>t.category!=='contract'&&!['workbook-farmland','workbook-straw','workbook-rice'].includes(t.id)).map(t=>['template:'+t.id,t.id==='workbook-salary'&&t.name==='工资发放'?'其他／原工资记录':t.name,parentFor(t.category)])];
 function navigationDialog(){const rows=(items,kind)=>navRows(items,kind).map(r=>`<div data-nav-row data-nav-kind="${kind}" data-nav-key="${E(r.key)}"><input data-nav-name aria-label="入口名称" maxlength="40" value="${E(r.name)}">${button('navigation-up','↑','aria-label="上移"')}${button('navigation-down','↓','aria-label="下移"')}</div>`).join('');modal('入口名称与排序',`<p>调整显示名称和顺序，已有模板与发放记录仍按原业务关联。</p><h4>首页分类</h4><div class="fwb-navigation-settings">${rows(parentDefaults,'parents')}</div><h4>具体业务</h4><div class="fwb-navigation-settings">${rows(businessRows(),'businesses')}</div>`,button('navigation-save','保存设置','class="primary"'));}
 const typeOptions=()=>M.categories.filter(c=>c[0]!=='contract').map(c=>[c[0],c[1]]);
 const defaultTypeCategory=()=>navParent==='subsidy'?'farmland':['salary','labor','custom'].includes(navParent)?navParent:'salary';
 function typeTools(id){return `<details class="fwb-more fwb-type-more"><summary>更多</summary><div>${button('type-edit','编辑默认模板',`data-id="${E(id)}"`)}${button('type-copy','复制类型',`data-id="${E(id)}"`)}${button('type-rename','重命名',`data-id="${E(id)}"`)}${button('navigation-settings','调整顺序')}${button('type-status','停用类型',`data-id="${E(id)}"`)}</div></details>`;}
 function newTypeDialog(sourceId=''){
  const choices=catalog.templates.filter(t=>t.category!=='contract'),source=choices.find(t=>t.id===sourceId)||choices.find(t=>parentFor(t.category)===navParent)||choices[0];
  modal('新建发放类型',`<form class="fwb-form fwb-form-grid">${field('类型名称',input('name',sourceId?(source?.name||'发放类型')+'副本':'','maxlength="40" placeholder="例如：党小组长工资、防火补贴" required'))}${field('归入类别',`<select name="category">${options(typeOptions(),sourceId?source?.category:defaultTypeCategory())}</select>`)}${field('建立方式',`<select name="buildMode">${options([['copy','复制已有类型，再调整'],['blank','从空白模板开始']],'copy')}</select>`)}${field('复制来源',`<select name="sourceTemplateId">${options(choices.map(t=>[t.id,t.name]),source?.id)}</select>`)}<label class="fwb-wide"><input type="checkbox" name="includeRoster" checked> 来源有常用名单时一并保留；原金额、付款结果不会带入</label><p class="fwb-wide">下一步配置字段、计算方式和打印格式。保存类型不会生成空的年度项目。</p></form>`,button('type-design','下一步：设计默认模板','class="primary"'));
 }
 async function editType(id,settings={}){
  const data=id?await request('?templateId='+encodeURIComponent(id)):null,source=data?.template;
  const name=M.text(settings.name||source?.name);if(!name||name.length>40)throw Error('请填写1至40字的类型名称');
  const creating=Boolean(settings.creating),category=settings.category||source?.category||defaultTypeCategory();
  const columns=['_sequence','name','businessGroupName','amount','bankCard','signature'].map(key=>M.column({key,label:key==='_sequence'?'序号':M.fields.find(f=>f.key===key)?.label}));
  const template=source?R.cleanTemplate(source,{name,category}):M.template({name,category,unit:'person',rosterName:'发放名单',rosterColumns:columns,formula:{mode:'manual'},sheets:[{id:'master',name:'发放明细表',columns,layout:{paper:'A4',orientation:'portrait',signature:'经办人：'}}]});
  template.id=creating?'type-'+M.id():source.id;template.typeDefinition=true;
  typeEditor={id:template.id,creating,revision:creating?'':data.templateRevision,sourceId:creating?source?.id:'',sourceRevision:creating?data?.templateRevision:'',includeRoster:settings.includeRoster!==false,seed:M.copy(source?.rosterSeed||[])};
  project=M.create({year:String(new Date().getFullYear()),name},template);project.entries=typeEditor.includeRoster?typeEditor.seed.map(e=>R.seedEntry(e,source||template)):[];
  closeModal();dirty=creating;tab='preview';query='';page=1;renderProject();
 }
 async function saveType(){
  if(!typeEditor)return;await flush();const template=M.template({...project.template,name:project.name});M.validateFormula(template);
  const draft={action:typeEditor.creating?'type-create':'type-save',id:typeEditor.id,templateRevision:typeEditor.revision,template,includeRoster:typeEditor.includeRoster,sourceTemplateId:typeEditor.sourceId,sourceTemplateRevision:typeEditor.sourceRevision};
  const signature=JSON.stringify(draft);if(typeEditor.saveSignature!==signature){typeEditor.operationId=M.id();typeEditor.saveSignature=signature;}
  const result=await request('',{...draft,operationId:typeEditor.operationId},typeEditor.creating?'POST':'PATCH');
  typeEditor.creating=false;typeEditor.revision=result.templateRevision;dirty=false;closeModal();notify('本类型默认模板已保存；以后新建时自动沿用，已有项目保持原记录');
  const next=await request();catalog=next;navParent=parentFor(template.category);navBusiness='';renderProject();
 }
 function typeBasic(){modal('类型名称与分类',`<form class="fwb-form fwb-form-grid">${field('类型名称',input('name',project.name,'maxlength="40" required'))}${field('归入类别',`<select name="category">${options(typeOptions(),project.category)}</select>`)}${field('每行代表',`<select name="unit">${options([['person','一个人'],['household','一户'],['parcel','一块土地'],['work','一条用工明细']],project.unit)}</select>`)}</form>`,button('type-basic-save','应用到设计','class="primary"'));}
 function renderTypeEditor(){
  const sheet=selectedSheet();project.previewSheetId=sheet.id;
  host.innerHTML=`<div class="fwb-project fwb-type-editor"><div class="fwb-project-head"><div>${button('home','← 返回发放类型')}<h3>${E(project.name)} · 默认模板设计</h3><p>只配置本类型的默认字段与格式，不创建年度项目，不登记发放。<span data-fwb-save-state>${dirty?'模板有未保存修改':'默认模板已保存'}</span></p></div><div class="fwb-actions">${button('type-basic','名称与分类')}${button('type-save','保存为本类型默认模板','class="primary"')}${button('type-discard','放弃修改并返回')}</div></div><div class="fwb-type-toolbar">${button('roster-fields','人员与计算字段')}${button('formula','计算方式')}${button('fields','打印列与工作表')}${button('layout','纸张、字体与行高')}${button('add-sheet','＋ 工作表')}<span>表头、底部、列宽可直接在下方纸张中编辑；以后新建发放自动沿用。</span></div><div class="fwb-content"></div><p class="fwb-error" data-fwb-error></p></div>`;
  tab='preview';renderContent();
 }
 async function typeAction(name,node){
  if(name==='type-new'||name==='type-copy')return newTypeDialog(name==='type-copy'?node.dataset.id:'');
  if(name==='type-design'){const v=values();return editType(v.buildMode==='copy'?v.sourceTemplateId:'',{creating:true,name:v.name,category:v.category,includeRoster:v.includeRoster==='on'});}
  if(name==='type-edit')return editType(node.dataset.id);
  if(name==='type-save')return saveType();
  if(name==='type-discard'){typeEditor=null;project=null;preview=null;dirty=false;return home();}
  if(name==='type-basic')return typeBasic();
  if(name==='type-basic-save'){const v=values();if(!M.text(v.name)||v.name.length>40)throw Error('请填写1至40字的类型名称');project.name=M.text(v.name);project.category=project.template.category=v.category;project.unit=project.template.unit=v.unit;mark();closeModal();renderProject();return;}
  if(name==='type-inactive'){const rows=(catalog.inactiveTemplates||[]).filter(t=>parentFor(t.category)===navParent);modal('已停用的发放类型',rows.map(t=>`<div class="fwb-inactive-row"><strong>${E(t.name)}</strong>${button('type-status','恢复使用',`data-id="${E(t.id)}" data-active="true"`)}</div>`).join('')||'<p>暂无停用类型</p>');return;}
  const t=[...catalog.templates,...catalog.inactiveTemplates||[]].find(t=>t.id===node.dataset.id);
  if(name==='type-rename'){if(!t)throw Error('类型已变化，请刷新');modal('重命名发放类型',`<form class="fwb-form">${field('类型名称',input('name',t.name,'maxlength="40" required'))}<p>已有年度项目和已发记录保留当时名称。</p></form>`,button('type-rename-save','保存名称','class="primary"'));modalData={id:t.id,revision:t.templateRevision};return;}
  if(name==='type-rename-save'){const v=values();await request('',{action:'type-rename',id:modalData.id,templateRevision:modalData.revision,name:v.name,operationId:M.id()});closeModal();return home();}
  if(name==='type-status'){if(!t)throw Error('类型已变化，请刷新');const active=node.dataset.active==='true';modal(active?'恢复发放类型':'停用发放类型',`<p><strong>${E(t.name)}</strong></p><p>${active?'恢复后可继续按此模板新建发放。':'停用后从新建入口隐藏；已有项目、名单和发放历史继续保留。'}</p>`,button('type-status-save',active?'确认恢复':'确认停用','class="primary"'));modalData={id:t.id,revision:t.templateRevision,active};return;}
  if(name==='type-status-save'){await request('',{action:'type-status',id:modalData.id,templateRevision:modalData.revision,active:modalData.active,operationId:M.id()});closeModal();return home();}
 }
 let dashboardYear='',dashboardFocus='';
 function dashboard(projects){
   const years=[...new Set([String(new Date().getFullYear()),...projects.map(p=>String(p.year))])].sort().reverse();
   if(!years.includes(dashboardYear))dashboardYear=String(new Date().getFullYear());
   const annual=projects.filter(p=>String(p.year)===dashboardYear)
     .sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
   const sum=key=>annual.reduce((total,p)=>total+p[key],0);
   const yuan=cents=>(cents/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
   const confirmed=annual.filter(p=>p.confirmed);
   const due=confirmed.reduce((sum,p)=>sum+p.totalCents,0),paid=confirmed.reduce((sum,p)=>sum+p.paidCents,0);
   const drafts=annual.length-confirmed.length;
   const external=confirmed.filter(p=>p.externalPayment);
   const groups=[
     ['all','已确认应发','¥'+yuan(due),p=>p.confirmed],
     ['paid','净实发','¥'+yuan(paid),p=>p.paidCents>0],
     ['pending','待发余额','¥'+yuan(due-paid),p=>p.confirmed&&p.totalCents>p.paidCents],
     ['exception','失败 / 退回待补',sum('exceptions')+' 条',p=>p.exceptions>0],
     ['account','草稿 '+drafts+' 个','缺卡 '+sum('missingCards')+' 条',p=>!p.confirmed],
   ];
   const filter=groups.find(([key])=>key===dashboardFocus);
   const rate=due?Math.min(100,Math.round(100*paid/due)):0;
   const line=(p,hint)=>`<button type="button" data-fwb="open" data-id="${E(p.id)}" class="fwb-queue-row">
     <span><strong>${E(p.name)}</strong><small>${E(hint)}</small></span><span>${E(labels[p.status]||p.status)} ›</span></button>`;
   const recent=filter?annual.filter(filter[3]):annual.slice(0,5);
   const jobs=annual.filter(p=>p.status!=='completed').sort((a,b)=>b.exceptions-a.exceptions||b.unlinked-a.unlinked);
   return {
     head:`<section class="fwb-dashboard" aria-label="年度项目概览">
       <div class="fwb-dash-heading"><label><select aria-label="发放项目年度" data-fwb-year>${options(years.map(y=>[y,y+' 年']),dashboardYear)}</select></label>
       <span>已确认 ${confirmed.length} 个 · 金额不含草稿、历史补录和原台账</span>
       ${external.length?'<span>其中上级直发 '+external.length+' 个 · 净实发 ¥'+yuan(external.reduce((sum,p)=>sum+p.paidCents,0))+'</span>':''}
       <span>发放进度 ${due?rate+'%':'—'}</span><progress value="${rate}" max="100" aria-label="按金额计算发放进度"></progress></div>
       <div class="fwb-stat-grid">${groups.map(([key,title,value])=>`<button data-fwb="focus-projects" data-focus="${key}" aria-pressed="${key===dashboardFocus}"><span>${title}</span><strong>${value}</strong></button>`).join('')}</div></section>`,
     body:`<div class="fwb-queues"><section><h4>${filter?filter[1]+' · 相关项目':'最近办理'} ${filter?button('focus-projects','返回最近办理','data-focus=""'):''}</h4>
       <div>${recent.map(p=>line(p,`${p.count} 条 · 已发 ¥${yuan(p.paidCents)} / 应发 ¥${yuan(p.totalCents)}`)).join('')||'<p>当前范围没有项目</p>'}</div></section>
       <section><h4>待办项目 · ${jobs.length}</h4><div>${jobs.map(p=>line(p,p.exceptions?`${p.exceptions} 条失败或退回，待核对补发`:p.unlinked?`${p.unlinked} 条未关联档案`:p.missingCards?`${p.missingCards} 条缺少银行卡`:p.status==='draft'?(p.count?'核对名单与金额':'添加发放人员'):`待发 ¥${yuan(p.totalCents-p.paidCents)}`)).join('')||'<p>本年度没有待办理项目</p>'}</div></section></div>`
   };
 }
 function renderHome(){if(!live())return;
 const dash=navParent?null:dashboard(catalog.projects.filter(p=>!p.deletedAt&&p.mode!=='historical'));
 const parents=navRows(parentDefaults,'parents').map(r=>[r.key,r.name,r.description]);
 const title=parents.find(p=>p[0]===navParent)?.[1]||'年度项目';
 const allProjects=[...catalog.projects.filter(p=>!p.deletedAt),...legacyRows];
 const infer=p=>p.category||(p.legacyType==='farmland'?'farmland':p.legacyType==='contract'?'contract':/补贴/.test(p.name)?'farmland':/工资/.test(p.name)?'salary':'custom');
 const filtered=allProjects.filter(p=>navParent==='all'||(!!navBusiness&&(navBusiness.startsWith('template:')?(p.templateId===navBusiness.slice(9)||navBusiness==='template:workbook-salary'&&infer(p)==='salary'&&!catalog.templates.some(t=>t.category==='salary'&&t.id!=='workbook-salary'&&t.id===p.templateId)):infer(p)===navBusiness)));
 const shown=filtered.filter(p=>(p.name+' '+p.year).toLowerCase().includes(query.trim().toLowerCase()));page=Math.min(page,Math.max(1,Math.ceil(shown.length/size)));
 const card=(name,description,control)=>`<article class="fwb-template"><h4>${E(name)}</h4><p>${E(description)}</p>${control}</article>`;
 let cards='';
 if(!navParent)cards=parents.map(([key,name,description])=>card(name,description,button(key==='contract'?'new':'nav-parent','进入'+E(name),key==='contract'?'data-id="workbook-contract"':`data-parent="${key}"`))).join('');
 else if(navParent!=='all'&&!navBusiness){
  cards=navRows(businessRows().filter(r=>r[2]===navParent),'businesses').map(r=>card(r.name,'查看本业务年度项目与模板',button('nav-business','进入办理',`data-business="${E(r.key)}"`)+typeTools(r.key.startsWith('template:')?r.key.slice(9):'workbook-'+r.key))).join('');
 }
 else if(navBusiness)cards=catalog.templates.filter(t=>navBusiness.startsWith('template:')?t.id===navBusiness.slice(9):t.category===navBusiness).map(t=>card(t.name,t.rosterCount?`常用名单 ${t.rosterCount} 户／人`:'可上传原表或自行建表',button('new','＋ 新建年度项目',`data-id="${E(t.id)}"`))).join('');
 host.innerHTML=`<div class="fwb-home"><div class="fwb-project-head"><div>${navParent?button('nav-parent','← '+(navBusiness?title:'资金发放首页'),`data-parent="${navBusiness?navParent:''}"`):''}<h3>${E(navBusiness?catalog.navigation?.businesses?.find(r=>r.key===navBusiness)?.name||catalog.templates.find(t=>'template:'+t.id===navBusiness)?.name||M.categories.find(c=>c[0]===navBusiness)?.[1]||title:title)}</h3><p>${!navParent?'先选择款项类型，再进入具体业务。':navParent==='all'?'跨业务查询原项目和发放历史':'本业务独立保存人员、计算方式和打印模板。'}</p></div><div class="fwb-actions">${navParent&&navParent!=='all'?button('type-new','＋ 新建发放类型','class="primary"')+button('type-inactive','已停用类型'):''}${navBusiness?button('type-edit','编辑默认模板',`data-id="${E(navBusiness.startsWith('template:')?navBusiness.slice(9):'workbook-'+navBusiness)}"`):''}${button('navigation-settings','入口设置')}${button('nav-all','全部记录')}${button('projects-recycle','项目回收站')}${button('legacy-open','原台账回收站','data-kind="recycle"')}</div></div>${dash?.head||''}<div class="fwb-template-grid">${cards}</div>${dash?.body||''}${navBusiness||navParent==='all'?`<section class="fwb-panel"><header><h3>项目与记录</h3><div class="fwb-actions"><input data-fwb-search value="${E(query)}" placeholder="项目名称或年度">${button('search','查询')}</div></header><div class="fwb-scroll"><table><thead><tr><th>项目／年度</th><th>明细</th><th>应发／已发（元）</th><th>状态</th><th>操作</th></tr></thead><tbody>${shown.slice((page-1)*size,page*size).map(p=>`<tr><td><strong>${E(p.name)}</strong><small>${E(p.period||p.year+'年')} · ${E(p.sourceLabel||'年度项目')}</small></td><td>${p.count}</td><td>${M.money(p.totalCents)} / ${p.paidCents===null?'未登记':M.money(p.paidCents)}</td><td>${badge(p.status)}</td><td>${button(p.legacyType?'legacy-open':'open',p.legacyType?'继续办理':'打开项目',`data-id="${E(p.id)}" data-kind="${E(p.legacyType||'')}"`)}${!p.legacyType?button('catalog-copy','复制为新项目',`data-id="${E(p.id)}"`):''}${button('catalog-delete','删除',`data-id="${E(p.id)}" data-kind="${E(p.legacyType||'')}" class="danger"`)}${legacyActions(p)}</td></tr>`).join('')||'<tr><td colspan="5" class="fwb-empty">本业务暂无项目，可选择模板新建。</td></tr>'}</tbody></table></div>${pager(shown.length)}</section>`:''}</div>`;
 }
 async function flush(){if(typeEditor){clearTimeout(timer);if(preview)await preview.flush();return;}if(host?.querySelector('[data-fwb-invalid]'))throw Error('请先修正标出的数字，再保存或切换页面');clearTimeout(timer);if(dirty&&project){const snapshot=M.copy(project),target=project.id;dirty=false;saveQueue=saveQueue.catch(()=>{}).then(async()=>{const saved=await request('',{id:target,baseRevision:acceptedRevisions.get(target)??snapshot.revision,action:'save',project:snapshot});acceptedRevisions.set(target,saved.project.revision);if(project?.id===target){project.revision=saved.project.revision;project.updatedAt=saved.project.updatedAt;const label=host?.querySelector('[data-fwb-save-state]');if(label)label.textContent='草稿已保存';}}).catch(error=>{dirty=true;report(error);throw error;});await saveQueue;}else await saveQueue;if(preview)await preview.flush();}
 function mark(){dirty=true;clearTimeout(timer);if(typeEditor){const label=host.querySelector('[data-fwb-save-state]');if(label)label.textContent='模板有未保存修改';return;}const label=host.querySelector('[data-fwb-save-state]');if(label)label.textContent='正在保存草稿…';timer=setTimeout(()=>flush().catch(()=>{}),1400);}
 const categoryProfile=()=>({...M.profile(project.category),...(project.template.typeDefinition?{description:'按本类型字段与计算方式办理，各期名单和发放结果独立保存'}:{})});
 const rosterName=()=>project.template.rosterName||categoryProfile().rosterName;
 const selectedSheet=()=>project.template.sheets.find(s=>s.id===tab||tab==='preview'&&s.id===project.previewSheetId)||project.template.sheets[0];
 function filtered(rows){const q=query.toLowerCase();return q?rows.filter(e=>JSON.stringify(e.values).toLowerCase().includes(q)):rows;}
 function primaryProjectAction(locked) {
  if (project.deletedAt) return '';
  if (project.status==='completed') return button('tab','查看发放记录','data-tab="history" class="primary"');
  return locked ? button('results','登记发放结果','class="primary"') : button('check','核对名单','class="primary"');
 }
 function projectSteps(p){
   const current=p.status==='completed'?4:p.snapshots.length?3:p.entries.length?2:1;
   return `<ol class="fwb-steps" aria-label="项目办理进度">${['建立项目','准备名单','核对与报送','登记实际结果','完成发放'].map((name,i)=>
     `<li ${i===current?'aria-current="step"':''} class="${i<=current?'reached':''}">${i<current?'✓':i+1} ${name}</li>`).join('')}</ol>`;
 }
 function renderProject(){if(!live()||!project)return;if(typeEditor)return renderTypeEditor();const summary=M.checks(project),locked=project.snapshots.length>0||!!project.deletedAt;host.innerHTML=`<div class="fwb-project">${project.deletedAt?'<p class="fwb-hint">该项目已移入回收站，原资料和居民已发记录保留。请从项目回收站恢复后继续办理。</p>':''}<div class="fwb-project-head"><div>${button('home','← 年度项目')}<h3>${E(project.name)}</h3><p>${E(project.period||project.year+'年')} · ${E(labels[project.unit])} · ${project.mode==='historical'?'历史已发资料（结果需明确登记）':'本期办理'} ${badge(project.status)} ${project.snapshots.at(-1)?.externalPayment?'上级直发 · 不关联本级支出':''} <span data-fwb-save-state>已保存</span></p></div><div class="fwb-actions">${button('save','保存草稿',locked?'disabled':'')}${button('import','导入整套 Excel',locked?'disabled':'')}${button('residents','居民关联 / 批量建档')}${project.category==='salary'?button('formula','工资计算设置',locked?'disabled':''):button('standard',E(categoryProfile().standardLabel),locked?'disabled':'')}${primaryProjectAction(locked)}${!project.deletedAt?button('delivery','发放材料'):''}${locked&&!project.deletedAt&&project.snapshots.at(-1)?.paymentChannel!=='offline'?button('receipt','导入银行回单'):''}${project.snapshots.length&&!project.deletedAt&&!project.snapshots.at(-1).externalPayment&&summary.paidCents>0&&optionsCanFinance?button('finance','核对财务流水'):''}<details class="fwb-more"><summary>更多 ▾</summary><div>${button('copy-project','复制为新项目')}${button('reuse','沿用下一年')}${button('as-template','保存为新模板')}${project.status==='completed'&&!project.deletedAt?button('results','更正发放结果'):''}${button('recycle-project','移入回收站')}</div></details></div></div>${projectSteps(project)}<div class="fwb-summary"><span>明细 <b>${summary.count}</b></span><span>应发 <b>¥${M.money(summary.totalCents)}</b></span><span>已发 <b>¥${M.money(summary.paidCents)}</b></span><span>待核对 <b>${summary.issues.length}</b></span><span>待发明细 <b>${project.entries.filter(entry=>entry.amountCents>0&&M.paid(entry)<entry.amountCents).length}</b></span><span>${project.lastPrint?.at?'最近打印 '+E(project.lastPrint.sheetName||'')+' · '+E(project.lastPrint.at.slice(0,10)):'暂无打印记录'}</span><span>报送版本 <b>${project.snapshots.length}</b></span></div><nav class="fwb-tabs">${[['roster',rosterName()],...project.template.sheets.map(s=>[s.id,s.name]),['history','来源与更正'],['preview','打印预览']].map(([key,label])=>button('tab',E(label),`data-tab="${E(key)}" class="${tab===key?'active':''}"`)).join('')}${button('add-sheet','＋ 工作表',locked?'disabled':'')}</nav><div class="fwb-content"></div><p class="fwb-error" data-fwb-error></p></div>`;renderContent();}
 function typePreviewProject(){if(project.entries.length)return project;const e={id:'type-preview-sample',values:{name:'示例人员（仅预览）',businessGroupName:'示例组',quantity:'1',unitPrice:'100',basePay:'100',extraPay:'0',deduction:'0',payMonth:'示例月份',bankCard:'示例账号'},amountCents:10000,attempts:[],sources:[]};try{Object.assign(e,M.recalc(e,project.template.formula));}catch{}return {...project,entries:[e]};}
 function renderContent(){preview=null;const target=host.querySelector('.fwb-content');if(!target)return;
 if(tab==='history'){const attempts=project.entries.flatMap(e=>e.attempts.map(a=>({...a,name:e.values.name}))).sort((a,b)=>b.at.localeCompare(a.at));page=Math.min(page,Math.max(1,Math.ceil(attempts.length/size)));target.innerHTML=`<section class="fwb-panel"><header><h3>原始资料与报送版本</h3>${button('recycle-bin','工作表 / 明细回收站')}</header>${project.imports.map(i=>`<p>${E(i.fileName)} · 新增${i.added}条 / 跨表关联${i.merged}条 ${button('source','打开原件',`data-ref="${E(i.fileRef?.id)}"`)}</p>`).join('')||'<p class="fwb-empty">暂无文件来源</p>'}${project.snapshots.map((s,i)=>`<p>第${i+1}次报送 · ${E(s.at)} · ${s.entries.length}条 · ¥${M.money(s.totalCents)} ${button('snapshot','查看原报送',`data-id="${E(s.id)}"`)}</p>`).join('')}<h4>实际发放与银行反馈</h4><div class="fwb-scroll"><table><thead><tr><th>姓名</th><th>结果</th><th>金额</th><th>实际日期</th><th>原账号 / 说明</th></tr></thead><tbody>${attempts.slice((page-1)*size,page*size).map(a=>`<tr><td>${E(a.name)}</td><td>${badge(a.status)}</td><td>${M.money(a.amountCents)}</td><td>${E(a.date||'未记录日期')}</td><td>${E(a.bankCard)} ${E(a.reason)}</td></tr>`).join('')||'<tr><td colspan="5" class="fwb-empty">暂未登记实际结果</td></tr>'}</tbody></table></div>${pager(attempts.length)}<h4>更正记录</h4>${project.corrections.map(c=>`<p>${E(c.at)} · ${E(c.reason)} ${c.before?.values?E(c.before.values.name):'打印版式'} ${c.before?.values?`（原账号 ${E(c.before.values.bankCard)} → ${E(c.after.values.bankCard)}）`:''}</p>`).join('')||'<p>暂无更正</p>'}${project.changeReview?`<h4>跨年变化核对</h4>${project.changeReview.map(c=>`<p>${E(c.name)}：${E(c.message)}</p>`).join('')}`:''}</section>`;return;}
 if(tab==='preview'){const sheet=selectedSheet();target.innerHTML=`<div class="fwb-preview-tools"><label>工作表<select data-fwb-preview-sheet>${options(project.template.sheets.map(s=>[s.id,s.name]),sheet.id)}</select></label>${button('layout','纸张与分页')}${typeEditor?'':button('export-xlsx','导出整套 Excel')+button('export-pdf','导出整套 PDF')+button('print','直接打印本表')}<span>所有列占一页宽，人员向下自动分页</span></div><div data-fwb-print-editor></div>`;preview=root.FundsWorkbookPreview.mount(target.querySelector('[data-fwb-print-editor]'),{project:typeEditor?typePreviewProject():project,sheet,onError:report,onSave:async next=>{await saveQueue;await write('layout',{sheets:project.template.sheets.map(s=>s.id===next.id?next:s),reason:'编辑打印表头、表尾与版式'});return project.template.sheets.find(s=>s.id===next.id);}});return;}
 const isRoster=tab==='roster',s=isRoster?null:selectedSheet(),rows=filtered(isRoster?project.entries:M.rowsFor(project,s)),cols=isRoster?M.rosterColumns(project.template).filter(c=>c.visible):s.columns.filter(c=>c.visible!==false);page=Math.min(page,Math.max(1,Math.ceil(rows.length/size)));const visible=rows.slice((page-1)*size,page*size);
 target.innerHTML=`<section class="fwb-panel"><header><div><h3>${E(isRoster?rosterName():s.name)}</h3><p>${E(isRoster?categoryProfile().description:'本表字段引用统一资料，专用字段单独保存')}</p></div><div class="fwb-actions"><input data-fwb-search value="${E(query)}" placeholder="姓名、身份证或分组">${button('search','查询')}${s?.kind==='summary'?'':button('add-entry',s?.kind==='reference'?'＋ 空白行':'＋ 人员 / 明细',project.snapshots.length?'disabled':'')}${!isRoster?button('fields','工作表与字段设置',project.snapshots.length?'disabled':'')+button('layout','打印版式'):''}${isRoster?button('roster-fields','字段设置',project.snapshots.length?'disabled':'')+button('formula','计算规则',project.snapshots.length?'disabled':''):button('remove-sheet','回收工作表',project.snapshots.length?'disabled':'')}</div></header><div class="fwb-scroll"><table><thead><tr>${cols.map(c=>`<th>${E(c.label)}</th>`).join('')}<th>关联 / 操作</th></tr></thead><tbody>${visible.map((e,i)=>`<tr>${cols.map(c=>`<td class="${c.key==='amount'?'fwb-money':''}">${c.key==='_sequence'?(page-1)*size+i+1:!project.snapshots.length&&s?.kind!=='summary'&&!(c.key==='amount'&&project.template.formula.mode!=='manual')?`<input class="fwb-cell" data-fwb-cell data-entry="${E(e.id)}" data-key="${E(c.key)}" value="${E(M.value(e,c.key,s))}" ${c.type==='date'?'type="date"':['money','number'].includes(c.type)?'inputmode="decimal"':''} aria-label="${E(c.label)}">`:E(M.value(e,c.key,s))}</td>`).join('')}<td>${s?.kind==='summary'?'按组汇总':s?.kind==='reference'?`独立附表 ${!project.snapshots.length?button('remove-reference','移除行',`data-id="${E(e.id)}"`):''}`:`${badge(M.paymentStatus(e))} ${e.personId?button('resident','居民档案',`data-person="${E(e.personId)}"`):'<span class="fwb-unlinked">待关联</span>'}${button('edit-entry',project.snapshots.length?'更正':'编辑',`data-id="${E(e.id)}"`)}${!project.snapshots.length?button('remove-entry','移除',`data-id="${E(e.id)}"`):''}`}</td></tr>`).join('')||`<tr><td colspan="${cols.length+1}" class="fwb-empty">暂无符合条件的记录</td></tr>`}</tbody></table></div>${pager(rows.length)}</section>`;}
 function importTargetDialog(){
  const drafts=catalog.projects.filter(p=>!p.deletedAt&&p.status==='draft');
  const draftsField=drafts.length?`<div class="fwb-import-target-row">
    ${field('已有年度项目',`<select name="projectId">${options([['','选择已有草稿'],...drafts.map(p=>[p.id,`${p.name} · ${p.year}年`])],'')}</select>`)}
    ${button('import-existing','选取 Excel')}
  </div>`:'<p class="fwb-import-target-empty">暂无可导入的年度项目草稿。</p>';
  const templates=catalog.templates.map(t=>[t.id,t.name]);
  modal('导入整套 Excel',`<form class="fwb-form fwb-import-targets">
    ${draftsField}
    <div class="fwb-import-target-row">
      ${field('新建年度项目',`<select name="templateId">${options([['','选择业务模板'],...templates],'')}</select>`)}
      ${button('import-new','新建并导入','class="primary"')}
    </div>
  </form>`,'',{compact:true});
 }
 function salaryPeriodField(){
   const periods=[['year','全年'],...[1,2,3,4].map(q=>['Q'+q,'第'+q+'季度']),
     ...Array.from({length:12},(_,i)=>[String(i+1),(i+1)+' 月'])];
   return field('工资期间',`<select name="salaryPeriod">${options(periods,'year')}</select>`);
 }
 function newDialog(templateId,forImport=false){const t=catalog.templates.find(t=>t.id===templateId);modal(forImport?'新建年度项目并导入 Excel':'新建年度项目',`<form class="fwb-form">${field('模板',`<p>${E(t.name)}</p>`)}${t.rosterCount?`<label><input name="includeRoster" type="checkbox"${forImport?'':' checked'}> 带入常用名单和面积（${t.rosterCount}条）</label><p>新项目清空原标准和发放结果，核对后统一填写本期标准。</p>`:''}${field('业务年度',input('year',new Date().getFullYear(),'type="number" min="2000" max="2099" required'))}${field('项目名称',input('name',`${new Date().getFullYear()}年${t.name}`))}${t.category==='salary'?salaryPeriodField():''}${field('资料性质',`<select name="mode">${options([['new','本期新办理'],['historical','已发放历史资料']], 'new')}</select>`)}${field('一行代表',`<select name="unit">${options([['person','一个人'],['household','一户'],['parcel','一块土地'],['work','一条用工明细']],t.unit)}</select>`)}</form>`,button(forImport?'import-for-new':'create',forImport?'选取 Excel':'建立项目','class="primary"'),{compact:forImport});modalData={templateId};}
 async function createProject(settings){
  const ticket=serial;
  const result=await request('',{action:'create',...settings},'POST');
  if(ticket!==serial||!live())return false;
  project=result.project;
  acceptedRevisions.set(project.id,project.revision);
  tab='roster';page=1;query='';
  return true;
 }
 function entryDialog(entryId){const e=project.entries.find(e=>e.id===entryId),all=new Map(M.entryFields(project.template,{visibleOnly:true}).map(f=>[f.key,f]));const editing=project.snapshots.length>0;
 modal(editing?'更正名单资料（原报送保留）':e?'编辑名单资料':'添加人员 / 明细',`<form class="fwb-form fwb-form-grid">${[...all.values()].map(f=>field(f.label,input(f.key,e?.values?.[f.key]??'',(f.type==='date'?'type="date"':['number','money'].includes(f.type)?'inputmode="decimal"':'')+(f.key==='amount'&&project.template.formula.mode!=='manual'?' readonly placeholder="按计算规则自动生成"':'')))).join('')}${!editing&&e?field('名单行序号',input('_entryOrder',project.entries.findIndex(x=>x.id===e.id)+1,'type="number" min="1"')):''}${editing?field('更正原因（必填）','<textarea name="_reason" required></textarea>'):''}<p class="fwb-wide">按当前模板填写，金额按计算规则生成。需要其他内容时，可在名单页的“字段设置”中添加。</p>${e?field('人工关联居民（姓名或身份证查询）',`${input('_residentQuery',e.values.name)}${button('find-resident','查询居民')}<select name="_personId"><option value="">保持现有状态</option></select>${input('_linkReason','','placeholder="关联依据或核对说明"')}`):''}</form>`,button('save-entry',editing?'保存更正':'保存资料','class="primary"'));modalData={entryId};}
 function copyDialog(){modal('复制为新项目',`<form class="fwb-form" data-copy-form><p>从“${E(project.name)}”带入工作表、字段、打印版式和常用名单；新项目独立保存，原项目不动。</p>${field('业务类别',`<select name="category">${options(M.categories.map(c=>[c[0],c[1]]),project.category)}</select>`)}${field('年度',input('year',project.year,'type="number" min="2000" max="2099"'))}${field('新项目名称',input('name',project.name+'（副本）'))}<div data-salary-period ${project.category==='salary'?'':'hidden'}>${salaryPeriodField()}</div><label><input name="includeRoster" type="checkbox" checked> 带入人员名单和面积（${project.entries.length}条）</label><p>清空旧标准、金额、已发结果和报送版本，作为新草稿。独立附表保留文字，原数值结果清空后需核对。</p></form>`,button('confirm-copy','复制并打开新项目','class="primary"'));}
 function collectStandard(){for(const n of host.querySelectorAll('[data-standard-entry]'))n.checked?modalData.selection.add(n.value):modalData.selection.delete(n.value);}
 function standardInput(){const v=values();return {standard:v.standard,scope:v.scope,quantityKey:v.quantityKey,entryIds:[...modalData.selection]};}
 function renderStandard(){const v=values(),q=modalData.query||'',rows=project.entries.filter(e=>!q||[e.values.name,e.values.idCard,e.values.businessGroupName].some(value=>M.text(value).includes(q)));modalData.pages=Math.max(1,Math.ceil(rows.length/20));modalData.page=Math.min(modalData.page,modalData.pages);const next=new Map((modalData.preview?.project.entries||[]).map(e=>[e.id,e])),price=project.template.formula.price||'unitPrice';
 host.querySelector('[data-standard-body]').innerHTML=rows.slice((modalData.page-1)*20,modalData.page*20).map(e=>`<tr><td><input data-standard-entry type="checkbox" value="${E(e.id)}"${modalData.selection.has(e.id)?' checked':''}></td><td>${E(e.values.name)}</td><td>${E(e.values[v.quantityKey])}</td><td>${E(e.values[price]||'未填写')}</td><td>${E(next.get(e.id)?.values[price]||'—')}</td><td>${next.has(e.id)?M.money(next.get(e.id).amountCents):'—'}</td></tr>`).join('')||'<tr><td colspan="6">暂无符合条件的人员</td></tr>';
 host.querySelector('[data-standard-page]').textContent=`共${rows.length}条 · 第${modalData.page}/${modalData.pages}页 · 已勾选${modalData.selection.size}人`;host.querySelector('[data-standard-summary]').textContent=modalData.preview?`本次应用${modalData.preview.count}条，新应发合计 ¥${M.money(modalData.preview.totalCents)}；保存后仍需核对确认`:'填写标准后点“预览计算”，再确认保存';host.querySelector('[data-fwb="apply-standard"]').disabled=!modalData.preview;
 }
 function standardDialog(){if(project.snapshots.length)throw Error('已确认报送请使用更正');modal(categoryProfile().standardLabel,`<form class="fwb-form fwb-form-grid" data-standard-form>${field(categoryProfile().standardLabel+'（元/计发单位）',input('standard','','inputmode="decimal" placeholder="例如：100"'))}${field('计发面积 / 数量字段',`<select name="quantityKey">${options(R.quantityFields(project).map(f=>[f.key,f.label]),project.template.formula.quantity||'quantity')}</select>`)}${field('应用范围',`<select name="scope">${options([['all','全部人员（替换原标准）'],['blank','只填写空白标准'],['selected','仅勾选人员']], 'all')}</select>`)}<p class="fwb-wide">数量和人员资料保留，金额按“数量 × 标准”计算。个别人可在名单编辑中单独调整标准。首次切换计算方式需先应用全部人员。</p></form><div class="fwb-actions"><input data-standard-query placeholder="姓名、身份证或业务归属">${button('standard-search','查询')}${button('standard-select-page','勾选本页')}${button('standard-clear-selection','清空勾选')}</div><p data-standard-summary></p><div class="fwb-scroll"><table><thead><tr><th>勾选</th><th>姓名</th><th>面积 / 数量</th><th>原标准</th><th>新标准</th><th>新金额</th></tr></thead><tbody data-standard-body></tbody></table></div><div class="fwb-pager"><span data-standard-page></span>${button('standard-prev','上一页')}${button('standard-next','下一页')}</div>`,button('preview-standard','预览计算')+button('apply-standard','确认应用标准','class="primary" disabled'));modalData={selection:new Set(),page:1,pages:1,query:'',preview:null};renderStandard();}
 function invalidateStandard(){if(!host.querySelector('[data-standard-form]')||!modalData)return;modalData.preview=null;host.querySelector('[data-fwb="apply-standard"]').disabled=true;host.querySelector('[data-standard-summary]').textContent='设置或勾选已变化，请重新预览计算';}
 function collectResidents(){for(const input of host.querySelectorAll('[data-fwb-new-person]')){if(input.checked)modalData.selection.add(input.value);else modalData.selection.delete(input.value);}}
 function renderResidents(){const rows=modalData.plan.filter(r=>r.status!=='merge'||r.bankBlock||r.differences?.length&&!r.reviewed),pages=Math.max(1,Math.ceil(rows.length/20));modalData.page=Math.min(modalData.page,pages);modalData.pages=pages;host.querySelector('[data-fwb-resident-body]').innerHTML=rows.slice((modalData.page-1)*20,modalData.page*20).map(r=>`<tr><td>${r.status==='create'?`<input type="checkbox" data-fwb-new-person value="${E(r.entryId)}" ${modalData.selection.has(r.entryId)?'checked':''}>`:''}</td><td>${E(r.name)}</td><td>${E(r.status==='merge'?'已关联，资料差异保留原值':r.reason)}</td><td>${r.accountIssue?`<p class="fwb-error">${E(r.accountIssue)}</p>`:''}
   ${r.differences?.length?E(r.differences.map(d=>d.key==='bankCard'?`卡尾号：档案 ${d.existing.slice(-4)} / 本表 ${d.incoming.slice(-4)}`:`${d.label}：档案 ${d.existing} / 本表 ${d.incoming}`).join('；')):''}
   ${r.accountIssue&&r.suggestedCard&&!project.snapshots.length?button('adopt-account','采用档案卡 · '+E(r.suggestedCard.slice(-4)),`data-entry-id="${E(r.entryId)}"`):''}
   ${r.status==='merge'&&(!r.bankBlock||!/^未填写|已停用/.test(r.bankBlock))?button('resident-review','保留本表并说明',`data-entry-id="${E(r.entryId)}"`):''}${r.values?E([r.values.registeredGroup,r.values.residentialCommunity,r.values.businessGroupName,r.values.phone,r.values.householdPopulation,r.values.quantity].filter(v=>v!==undefined).join(' · ')):''}</td></tr>`).join('')||'<tr><td colspan="4" class="fwb-empty">已有居民均已关联，暂无待处理人员</td></tr>';host.querySelector('[data-fwb-resident-count]').textContent=`待处理${rows.length}条 · 第${modalData.page}/${pages}页 · 已选新增${modalData.selection.size}条`;}
 async function residentsDialog(){await flush();const data=await request('/residents-preview?id='+encodeURIComponent(project.id));modal('居民关联与待新增名单',`<p class="fwb-hint">已有唯一有效身份证且同名者自动关联；只补空白。已关联${data.plan.filter(r=>r.status==='merge').length}条。未建档人员可全选后确认录入，家庭人口数不会生成未知家属。</p><label><input type="checkbox" data-fwb-select-all> 全选全部可新增人员</label><div class="fwb-scroll"><table><thead><tr><th>选择</th><th>姓名</th><th>处理结果</th><th>已知资料 / 差异核对</th></tr></thead><tbody data-fwb-resident-body></tbody></table></div><div class="fwb-pager"><span data-fwb-resident-count></span>${button('resident-prev','上一页')}${button('resident-next','下一页')}<input data-fwb-resident-page type="number" min="1" value="1" aria-label="${(globalThis.CommunityWorkModeUi?.text("居民核对跳转页码")??"居民核对跳转页码")}">${button('resident-jump','跳转')}</div>`,button('sync-residents','确认补充 / 新增','class="primary"'));modalData={...data,page:1,pages:1,selection:new Set()};renderResidents();}
 function sheetDialog(){const s=M.copy(selectedSheet());modal('工作表与字段设置',`<form class="fwb-form">${field('工作表名称',input('name',s.name))}${field('工作表顺序',input('_sheetOrder',project.template.sheets.findIndex(x=>x.id===s.id)+1,'type="number" min="1" max="30"'))}${field('表格类型',`<select name="kind">${options([['detail','人员/明细表'],['summary','按业务归属汇总表'],['reference','独立附表（保留原表单元格）']],s.kind)}</select>`)}${field('人员来源范围',`<select name="sourceSheetId">${options([['','全部基础名单'],...project.template.sheets.map(s=>[s.id,s.name])],s.filter.sourceSheetId)}</select>`)}${field('只显示业务归属（留空显示全部）',input('group',s.filter.group))}<details><summary>上级表头文字</summary><div class="fwb-form-grid">${(s.headerRows||[]).flatMap((row,r)=>row.map((value,c)=>M.text(value)?field(`第${r+1}行 · 第${c+1}列`,`<input data-fwb-head-row="${r}" data-fwb-head-col="${c}" value="${E(String(value).replaceAll('{{group}}','〔自动组别〕'))}">`):'')).join('')}</div></details><div class="fwb-column-editor"></div>${button('add-column','＋ 字段')}<p>列名、宽度、顺序可修改。选择“本表专用”时，值仅在这张表中使用。</p></form>`,button('save-fields','应用字段设置','class="primary"'));modalData={sheet:s};renderColumns();}
 function rosterDialog(){const columns=M.rosterColumns(project.template);const master=project.template.sheets.find(s=>s.id==='master'&&!s.sourceFileRef&&!s.headerRows?.length);modal('名单字段设置',`<form class="fwb-form">${field('名单页名称',input('name',rosterName()))}<div class="fwb-column-editor"></div>${button('add-column','＋ 字段')}${master?'<label><input name="syncMaster" type="checkbox" checked> 同时更新发放明细表字段</label>':''}<p>新增内容可在名单和录入窗口填写。隐藏或移除字段只改变显示，已填写的资料保留。姓名和金额字段可隐藏；用于计算的字段需先调整计算规则。</p></form>`,button('save-roster-fields','应用字段设置','class="primary"'));modalData={roster:true,sheet:{columns},masterId:master?.id};renderColumns();}
 function fieldChoices(template=project.template){return [...new Map([...M.fields,...M.entryFields(template)].map(c=>[c.key,[c.key,c.label]])).values()];}
 function renderColumns(){const target=host.querySelector('.fwb-column-editor');target.innerHTML=`<div class="fwb-scroll"><table><thead><tr><th>字段来源</th><th>列名</th><th>列宽</th><th>格式</th><th>用途</th><th>显示 / 排序</th></tr></thead><tbody>${modalData.sheet.columns.map((c,i)=>`<tr data-column="${i}"><td><select data-col="key">${options([['_sequence','连续序号'],...fieldChoices(),['count','汇总条数'],...(!fieldChoices().some(f=>f[0]===c.key)&&c.key!=='_sequence'&&c.key!=='count'?[[c.key,'自定义字段']]:[])],c.key)}</select></td><td><input data-col="label" value="${E(c.label)}" aria-label="第${i+1}列名称"></td><td><input data-col="width" type="number" min="3" max="80" value="${c.width}"></td><td><select data-col="type">${options([['text','文字'],['number','数字'],['money','金额'],['date','日期']],c.type)}</select></td><td><select data-col="source"${modalData.roster?' disabled':''}>${options([['shared','各表共用'],['local','本表专用']],modalData.roster?'shared':c.source)}</select></td><td><input data-col="visible" type="checkbox" aria-label="显示${E(c.label)}"${c.visible?' checked':''}>${button('column-up','↑',`data-index="${i}" aria-label="上移${E(c.label)}"`)}${button('column-down','↓',`data-index="${i}" aria-label="下移${E(c.label)}"`)}${button('column-remove','移除',`data-index="${i}"`)}</td></tr>`).join('')}</tbody></table></div>`;}
 function formulaDialog(){const f=project.template.formula,numeric=M.entryFields(project.template).filter(c=>['number','money'].includes(c.type)&&c.key!=='amount');modal(typeEditor?'本类型默认计算规则':'本项目计算规则',`<form class="fwb-form">${field('计算方式',`<select name="mode">${options([['manual','按原表金额 / 手填'],['product','数量 × 标准'],['fixed','每条固定金额'],['sum','增加项合计 − 扣减项合计']],f.mode)}</select>`)}<div data-formula-mode="product">${field('数量字段',`<select name="quantity">${options(numeric.map(c=>[c.key,c.label]),f.quantity)}</select>`)}${field('标准字段',`<select name="price">${options(numeric.map(c=>[c.key,c.label]),f.price)}</select>`)}</div><div data-formula-mode="fixed">${field('固定金额（元）',input('amount',f.amount,'inputmode="decimal"'))}</div><div data-formula-mode="sum"><p>选择各字段作为增加项或扣减项，空白按0计算。</p>${numeric.map(c=>field(c.label,`<select data-formula-term="${E(c.key)}">${options([['','不参与'],['add','增加'],['subtract','扣减']],M.list(f.addFields).includes(c.key)?'add':M.list(f.subtractFields).includes(c.key)?'subtract':'')}</select>`)).join('')}</div></form>`,button('save-formula','应用计算','class="primary"'));toggleFormula();}
 function toggleFormula(){const mode=host.querySelector('.fwb-modal [name="mode"]')?.value;for(const node of host.querySelectorAll('[data-formula-mode]'))node.hidden=node.dataset.formulaMode!==mode;}
 function collectColumns(){for(const row of host.querySelectorAll('[data-column]'))for(const input of row.querySelectorAll('[data-col]'))modalData.sheet.columns[Number(row.dataset.column)][input.dataset.col]=input.type==='checkbox'?input.checked:input.value;}
 function layoutDialog(){const s=M.copy(selectedSheet());modal('纸张与版式 · 宽度一页，长度自动分页',`<form class="fwb-form fwb-form-grid">${field('工作表',`<p>${E(s.name)}</p>`)}${field('纸张',`<select name="paper">${options([['A4','A4'],['A3','A3']],s.layout.paper)}</select>`)}${field('方向',`<select name="orientation">${options([['portrait','纵向纸张'],['landscape','横向纸张']],s.layout.orientation)}</select>`)}${field('字体',`<select name="fontFamily">${options([['SimSun','宋体'],['SimHei','黑体'],['FangSong','仿宋'],['KaiTi','楷体'],['sans-serif','系统字体']],s.layout.fontFamily||'SimSun')}</select>`)}${field('文字对齐',`<select name="alignment">${options([['auto','自动：金额靠右、文字居中'],['left','靠左'],['center','居中'],['right','靠右']],s.layout.alignment||'auto')}</select>`)}${field('标题与顶部说明',`<select name="headerRepeat">${options([['each-page','每页显示'],['first-page','仅各组首页显示，列名每页保留']],s.layout.headerRepeat||'each-page')}</select>`)}${field('底部说明与签字',`<select name="footerRepeat">${options([['group-end','各组末页'],['each-page','每一页']],s.layout.footerRepeat||'group-end')}</select>`)}${field('字号（磅）',input('fontSize',s.layout.fontSize,'type="number" min="7" max="24"'))}${field('行高（毫米）',input('rowHeight',s.layout.rowHeight,'type="number" min="5" max="40"'))}${field('页边距（毫米）',input('margin',s.layout.margin,'type="number" min="5" max="25"'))}${field('分组分页',`<select name="groupBy">${options([['','连续分页'],['businessGroupName','按本次业务归属起页'],['registeredGroup','按户籍组起页'],['residentialCommunity','按居住小区起页'],['sourceGroup','按原表分段组别起页']],s.layout.groupBy)}</select>`)}${field('每页最多条数',input('rowsPerPage',s.layout.rowsPerPage,'type="number" min="1" max="100"'))}${field('底部签字 / 说明',`<textarea name="signature">${E(s.layout.signature)}</textarea>`)}</form>`,button('save-layout','应用并预览','class="primary"'));modalData={sheet:s};}
 function checkImportTarget(target){
  if(!target||target.deletedAt)throw Error('请选择可用的年度项目草稿');
  if(target.snapshots.length)throw Error('已确认的报送版本请使用更正入口，原件保留');
 }
 async function importDialog(newProject){
  if(!newProject)checkImportTarget(project);
  const template=project?.template||catalog.templates.find(t=>t.id===newProject.templateId);
  const ticket=serial,activeModal=host.querySelector('.fwb-modal');
  await flush();
  if(ticket!==serial||!live())return;
  const result=await api.selectFundsWorkbook();
  if(ticket!==serial||!live()||activeModal!==host.querySelector('.fwb-modal'))return;
  if(!result.ok){if(!result.canceled)throw Error(result.error);return;}
  const book=result.workbook;
  const best=[...book.sheets].sort((a,b)=>Number(Object.values(b.mapping).includes('idCard'))-Number(Object.values(a.mapping).includes('idCard'))||b.rows.length-a.rows.length)[0];modal('导入整套工作簿 · 核对字段',`<form class="fwb-form">${field('姓名、金额等主要依据表',`<select name="primary">${options(book.sheets.map(s=>[s.name,s.name]),best?.name)}</select>`)}<label><input name="sourceLayout" type="checkbox" checked> 采用原工作簿的工作表、表头和列顺序</label><p>组别默认映射为本次业务归属；户籍组、居住小区请分别选择。原表所有行保留在原件中。</p>${book.sheets.map(s=>`<details class="fwb-import-sheet" open data-sheet="${E(s.id)}"><summary>${E(s.name)} · ${s.rows.length}条可识别 / ${s.excluded.length}条待排除</summary><label><input data-include type="checkbox"${s.rows.length?' checked':''}> 导入本表人员</label>${field('表头所在行',`<input data-header type="number" min="1" max="${s.grid.length}" value="${s.headerRow}">`)}<div class="fwb-map-grid">${s.definition.columns.map((c,i)=>field(c.label,`<select data-map="${i}">${options([['','保留为本表原始字段'],['_sequence','连续序号'],...fieldChoices(template)],s.mapping[i]||'')}</select>`)).join('')}</div></details>`).join('')}</form>`,button('confirm-import','确认整套导入','class="primary"'));
  modalData={book,newProject,template};
 }
 function remapBook(source,template){const book=M.copy(source),fields=M.entryFields(template);for(const node of host.querySelectorAll('[data-sheet]')){const s=book.sheets.find(s=>s.id===node.dataset.sheet);s.mapping={};node.querySelectorAll('[data-map]').forEach(select=>{s.mapping[select.dataset.map]=select.value||`custom_${s.id}_${select.dataset.map}`;});const header=Math.max(0,Number(node.querySelector('[data-header]').value)-1),nameCol=Object.keys(s.mapping).find(k=>s.mapping[k]==='name');let sectionGroup='';for(const row of s.grid.slice(0,header+1))sectionGroup=M.sectionGroup(row)||sectionGroup;s.rows=node.querySelector('[data-include]').checked?s.grid.slice(header+1).flatMap((cells,i)=>{sectionGroup=M.sectionGroup(cells)||sectionGroup;const name=M.text(cells[nameCol]),first=M.text(cells.find(v=>M.text(v)));return !name||M.nonDataRow(cells)?[]:[{row:header+i+2,cells,groupContext:sectionGroup}];}):[];s.definition.kind=s.rows.length?'detail':'reference';s.definition.filter.sourceSheetId=s.rows.length?s.id:'';s.definition.columns=s.definition.columns.map((c,i)=>({...c,key:s.mapping[i]||c.key,type:fields.find(f=>f.key===s.mapping[i])?.type||M.fields.find(f=>f.key===s.mapping[i])?.type||c.type}));s.definition.headerRows=s.grid.slice(0,header+1).map(row=>row.map(v=>s.definition.sourceFirstGroup&&typeof v==='string'?P.variables(v,{},{sourceFirstGroup:s.definition.sourceFirstGroup,name:s.name},'{{group}}',true):v));s.definition.sourceHeaderRow=header;s.definition.sourceBodyEnd=s.definition.kind==='reference'?s.grid.length:s.rows.at(-1)?.row||header+1;s.definition.independentRows=s.definition.kind==='reference'?s.grid.slice(header+1).map((cells,i)=>({id:'reference-'+s.id+'-'+i,values:Object.fromEntries(s.definition.columns.map((c,j)=>[c.key,cells[j]??''])),amountCents:0,attempts:[],sources:[],sourceRow:header+1+i})):[];s.definition.headerMerges=(s.definition.sourceMerges||s.definition.headerMerges).filter(m=>m.e.r<=header);}return book;}
 async function checkDialog(){await flush();const c=M.checks(project);
 const {plan:rows,review}=project.snapshots.length?{plan:[]} : await request('/residents-preview?id='+encodeURIComponent(project.id));
 const compare=review?.comparison&&['farmland','rice','straw','contract'].includes(project.category);
 const reviewHtml=review?`
   ${review.matches.length?`<section class="fwb-hint"><strong>与同年度已报送项目重合 ${review.matches.length} 条</strong>
    <details><summary>核对名单及原项目</summary>${review.matches.map(m=>`<p>${E(m.name)} · ${E(m.project)} · 应发 ¥${M.money(m.amountCents)}</p>`).join('')}</details>
    <input data-match-reason placeholder="填写分批发放或其他核实依据" aria-label="重复核对说明"></section>`:''}
   ${compare?`<details><summary>与《${E(review.comparison)}》对比 · ${review.changes.length} 条变化</summary>${review.changes.map(m=>`<p>${E(m.name)} · ${E(m.detail)}</p>`).join('')}</details>`:
     review.multiple?'上年度存在多个项目，未自动选取对比基准。':''}`:'';
 const blocked=rows.filter(r=>r.bankBlock);
 modal('核对与确认报送',`${reviewHtml}${project.snapshots.length?'':`
   <div class="fwb-account-review">
    <label>办理方式 <select data-payment-channel><option value="bank">银行代发</option><option value="offline">非银行发放 / 历史补录</option></select></label>
    <label><input type="checkbox" data-external-payment> 上级直发（不关联本级财务支出）</label>
    <input data-payment-note hidden placeholder="填写实际发放方式或历史来源" aria-label="发放方式说明">
    ${blocked.length?`<p class="fwb-error">银行代发有 ${blocked.length} 条账户待处理 · ${E(blocked.slice(0,3).map(r=>r.name+' '+r.bankBlock).join('、'))}</p>${button('residents','核对档案及银行卡')}`:'<span class="fwb-good">未发现待处理的账户差异</span>'}
   </div>`}<p>人员 ${c.count} 条 · 应发 ¥${M.money(c.totalCents)} · 已发 ¥${M.money(c.paidCents)}</p><table><thead><tr><th>工作表</th><th>本表明细数</th><th>本表应发</th></tr></thead><tbody>${c.sheets.map(s=>`<tr><td>${E(s.name)}</td><td>${s.count}</td><td>${M.money(s.totalCents)}</td></tr>`).join('')}</tbody></table><p>各表可有不同人员范围，合计按各自范围计算。报送只冻结资料版本，不代表已发放。</p><div class="fwb-scroll">${(project.unmatchedSources||[]).filter(r=>!r.resolved).map(r=>`<div class="fwb-difference"><strong>附表待核对：${E(r.values.name)}</strong><p>${E(r.sheet)} 第${r.row}行 · ${E(r.reason)}</p>${button('review-source','核对对应人员',`data-id="${E(r.id)}"`)}</div>`).join('')}${project.differences.filter(d=>!d.resolved).map(d=>`<div class="fwb-difference"><strong>${E(project.entries.find(e=>e.id===d.entryId)?.values.name)} · ${E(M.fields.find(f=>f.key===d.key)?.label||d.key)}</strong><p>当前：${E(d.oldValue)}；来源：${E(d.incoming)}（${E(d.source.sheet)}第${d.source.row}行）</p>${button('keep-difference','保留当前',`data-id="${E(d.id)}"`)}${button('adopt-difference','采用来源',`data-id="${E(d.id)}"${d.kind==='identity'?' disabled':''}`)}</div>`).join('')}${c.issues.filter(i=>i.control).map(i=>`<div class="fwb-difference"><strong>${E(i.message)}</strong><p>原表金额：${i.control.control.amountCents===undefined?'未列出':M.money(i.control.control.amountCents)}；当前明细：${M.money(i.control.amountCents)}。原表计发数量：${i.control.control.quantityScaled===undefined?'未列出':i.control.control.quantityScaled/1000000}；当前数量：${i.control.quantityScaled/1000000}</p>${button('review-control','填写核对说明',`data-sheet-id="${E(i.control.sheetId)}" data-index="${i.control.index}"`)}</div>`).join('')}${c.issues.filter(i=>!i.differenceId&&!i.control&&!i.unmatchedId).slice(0,100).map(i=>`<p class="fwb-error">${E(project.entries.find(e=>e.id===i.entryId)?.values.name)}：${E(i.message)}</p>`).join('')||(!c.issues.length?'<p class="fwb-good">当前名单核对通过</p>':'')}</div>`,button('confirm','确认并保留报送版本',c.issues.length||project.snapshots.length||blocked.length?'disabled':'class="primary"'));modalData={matchSignature:review?.signature,blocked:blocked.length,locked:Boolean(c.issues.length||project.snapshots.length)};}
 function collectResults(){
  for(const row of host.querySelectorAll('[data-result-row]')){
    const status=row.querySelector('[data-result-status]').value;
    modalData.draft[row.dataset.resultRow]={entryId:row.dataset.resultRow,status,
      amount:row.querySelector('[data-result-amount]').value,date:row.querySelector('[data-result-date]').value,
      reason:row.querySelector('[data-result-reason]').value,
      ...(status==='returned'?{originalPaymentId:row.querySelector('[data-return-original]')?.value||''}:{})};
  }
  invalidateResultReview();
 }
 function invalidateResultReview(){
   const review=host.querySelector('[data-result-review]');
   if(review){review.hidden=true;review.textContent='';}
   const save=host.querySelector('[data-fwb="save-results"]');
   if(save)save.hidden=false;
 }
 function resultScope(){
   const q=modalData.query.trim().toLowerCase();
   return project.entries.filter(e=>!q||[e.values.name,e.values.idCard,e.values.businessGroupName].some(v=>M.text(v).toLowerCase().includes(q)));
 }
 function resultItems(){return Object.values(modalData.draft).filter(d=>d.status);}
 function renderResultRows(){
   const rows=resultScope();
   modalData.pages=Math.max(1,Math.ceil(rows.length/20));
   modalData.page=Math.min(modalData.page,modalData.pages);
   const visible=rows.slice((modalData.page-1)*20,modalData.page*20);
   host.querySelector('[data-fwb-result-body]').innerHTML=visible.map(e=>{
     const d=modalData.draft[e.id]||{status:'',amount:M.money(e.amountCents-M.paid(e)),date:'',reason:''};
     const payments=M.refundablePayments(e);
     const choices=payments.map((a,i)=>[a.id,`第${i+1}笔 · ${a.date||'日期未记'} · ${a.bankCard?'尾号'+a.bankCard.slice(-4):'未留卡号'} · 可退 ¥${M.money(a.remainingCents)}`]);
     if(choices.length!==1)choices.unshift(['',choices.length?'请选择原成功流水':'无可明确归属的流水']);
     return `<tr data-result-row="${E(e.id)}"><td>${E(e.values.name)}<small>待发 ${M.money(e.amountCents-M.paid(e))} · 已发 ${M.money(M.paid(e))}</small></td>
       <td><select data-result-status>${options([['','本次不登记'],['paid','成功/部分成功'],['failed','失败'],['returned','银行退回']],d.status)}</select>
       <div data-return-options ${d.status==='returned'?'':'hidden'}><select aria-label="原成功流水" data-return-original>${options(choices,d.originalPaymentId||'')}</select></div></td>
       <td><input data-result-amount value="${E(d.amount)}" inputmode="decimal"></td><td><input data-result-date type="date" value="${E(d.date)}"></td>
       <td><input data-result-reason value="${E(d.reason)}"></td></tr>`;
   }).join('');
   host.querySelector('[data-fwb-result-count]').textContent=`筛选范围 ${rows.length} 条 · 第 ${modalData.page}/${modalData.pages} 页 · 共选 ${resultItems().length} 条`;
 }
 function reviewResults(){
   collectResults();
   const items=resultItems();
   if(!items.length)throw Error('请选择至少一条实际结果');
   M.results(project,items,modalData.operationId);
   const scoped=new Set(resultScope().map(e=>e.id));
   const outside=items.filter(d=>!scoped.has(d.entryId)).length;
   const summary=(type,label)=>{
     const rows=items.filter(d=>d.status===type);
     return label+rows.length+' 笔'+(type==='failed'?'':' ¥'+M.money(rows.reduce((n,d)=>n+M.cents(d.amount),0)));
   };
   modalData.review=JSON.stringify(items);
   const review=host.querySelector('[data-result-review]');
   review.hidden=false;
   review.innerHTML=`<strong>将登记 ${items.length} 条</strong> · ${summary('paid','成功 ')} · ${summary('returned','退回 ')} · ${summary('failed','失败 ')}
     ${outside?`<strong class="fwb-error">含筛选范围外 ${outside} 条</strong>`:''}
     ${button('submit-results','确认登记','class="primary"')}`;
   host.querySelector('[data-fwb="save-results"]').hidden=true;
   review.scrollIntoView({block:'nearest'});
 }
 function resultsDialog(){modal('登记实际发放结果',`<p>仅登记本次实际结果；历史日期未知可留空。银行退回会保留原成功记录，恢复待补发余款。</p><div class="fwb-actions">${button('all-results-paid','选中筛选内未登记的待发余款')}${button('clear-results','本次全部不登记')}<input type="date" data-fwb-uniform-date>${button('uniform-result-date','筛选内统一日期')}<input data-fwb-result-search placeholder="姓名、身份证、业务归属">${button('search-results','查询')}</div><div class="fwb-scroll"><table><thead><tr><th>姓名 / 余款</th><th>本次结果</th><th>实付 / 退回金额</th><th>日期（可空）</th><th>原因 / 说明</th></tr></thead><tbody data-fwb-result-body></tbody></table></div><div class="fwb-pager"><span data-fwb-result-count></span>${button('result-prev','上一页')}${button('result-next','下一页')}<input type="number" min="1" data-fwb-result-page value="1" aria-label="结果跳转页码">${button('result-jump','跳转')}</div>`,'<div data-result-review role="status" hidden></div>'+button('save-results','核对登记结果','class="primary"'));modalData={operationId:M.id(),draft:{},page:1,pages:1,query:''};renderResultRows();}

 function deliveryDialog(kind='summary'){
   const D=root.FundsDelivery;
   const available=Object.entries(D.labels).filter(([k])=>!['bank','retry','feedback'].includes(k)||project.snapshots.length&&project.snapshots.at(-1).paymentChannel!=='offline');
   const {title,headers,rows}=D.material(project,kind,true);
   const sensitive=['bank','feedback','retry'].includes(kind);
   modal('发放材料 · '+E(project.name),`<div class="fwb-actions">${available.map(([k,v])=>button('delivery-preview',v,`data-kind="${k}" aria-pressed="${k===kind}" class="${k===kind?'primary':''}"`)).join('')}</div>
    <p class="fwb-hint">${sensitive?'预览仅显示尾号。导出的内部清单含完整卡号，须按银行要求核对格式。':kind==='public'?'仅列脱敏姓名和金额，请核实公示范围。':'内部使用，请核对后导出。'} 共 ${rows.length} 条。</p>
    <div class="fwb-scroll"><table><thead><tr>${headers.map(h=>`<th>${E(h)}</th>`).join('')}</tr></thead><tbody data-material-body></tbody></table></div>
    <div class="fwb-pager">${button('material-prev','上一页')}<span data-material-page></span>${button('material-next','下一页')}</div>`,
    (project.snapshots.length&&['sign','public'].includes(kind)?button('deliver','导出 PDF','data-pdf="true"'):'')+
    button('deliver',kind==='archive'?'导出归档包':'导出 Excel',rows.length?'class="primary"':'disabled'));
   modalData={kind,rows,page:1};
   renderMaterial();
 }
 async function previewDraft({projectId,revision,year,standard=''}){
   const original=project;
   if(!original||original.id!==projectId||original.revision!==revision)throw Error('原项目有变化，请重新向助理发起预览');
   const preview=await request('/residents-preview?'+new URLSearchParams({id:projectId,draftYear:year,standard}));
   if(!live()||project!==original||preview.revision!==revision)throw Error('项目已变化，请重新预览');
   const rows=preview.rows.map(r=>[r.name,r.group,r.quantity,M.money(r.before),standard?M.money(r.after):'待填',r.note]);
   const total=preview.rows.reduce((sum,r)=>sum+r.after,0);
   modal('核对 '+E(year)+' 年发放草稿',`<p>来源 · ${E(project.name)}　共 ${rows.length} 条 · ${standard?'标准 '+E(standard)+' 元，预计应发 '+M.money(total)+' 元':'标准和金额待填'}</p>
     <p class="fwb-hint">沿用整份名单及计发数量。实发和报送记录清空，收款账户需重新核对。建立草稿不会修改居民档案或登记付款。</p>
     <div class="fwb-scroll"><table><thead><tr><th>姓名</th><th>业务组</th><th>原数量</th><th>原应发</th><th>新应发</th><th>核对事项</th></tr></thead><tbody data-material-body></tbody></table></div>
     <div class="fwb-pager">${button('material-prev','上一页')}<span data-material-page></span>${button('material-next','下一页')}</div>`,
     button('confirm-ai-reuse','确认建立草稿','class="primary"'));
   modalData={projectId,revision,rows,page:1,year,standard,draftSignature:preview.signature};
   renderMaterial();
 }
 function renderMaterial(){
   const {page,rows}=modalData;
   host.querySelector('[data-material-body]').innerHTML=rows.slice((page-1)*30,page*30).map(row=>`<tr>${row.map(v=>`<td>${E(v)}</td>`).join('')}</tr>`).join('');
   host.querySelector('[data-material-page]').textContent=`第 ${page} / ${Math.max(1,Math.ceil(rows.length/30))} 页`;
   host.querySelector('[data-fwb="material-prev"]').disabled=page===1;
   host.querySelector('[data-fwb="material-next"]').disabled=page*30>=rows.length;
 }
 function receiptDialog(book,sheetIndex=0,mapping=null,expanded=false){
   const sheet=book.sheets[sheetIndex];
   let preview;
   try{
     mapping=mapping||root.FundsDelivery.receiptMapping(sheet.grid);
     preview=root.FundsDelivery.receiptPreview(project,sheet.grid,mapping);
   }
   catch(error){preview={rows:[],items:[],error:error.message};}
   const {items,rows}=preview;
   const header=sheet.grid[mapping?.index]||[];
   const choices=[[-1,'不使用'],...Array.from(header,(v,i)=>[i,(i+1)+' · '+(v||'未命名')])];
   const fields=root.FundsDelivery.fields.map((label,i)=>field(label+(i>=2&&i<=7?' *':''),
     '<select data-receipt-column>'+options(choices,mapping?.columns[i])+'</select>')).join('');
   const form=header.length?`<details class="fwb-receipt-map" ${expanded||preview.error?'open':''}>
     <summary>表头与字段对应 · 第 ${mapping.index+1} 行</summary>
     <label>表头行 <input type="number" min="1" max="${sheet.grid.length}" data-receipt-header value="${mapping.index+1}"></label>
     <div class="fwb-form">${fields}</div>${button('receipt-apply','按当前对应重新核对')}</details>`:'';

   const total=type=>M.money(items.filter(item=>item.status===type).reduce((sum,r)=>sum+M.cents(r.amount),0));
   modal('核对银行回单',`<p>${E(book.fileName)} · ${E(project.name)} <select aria-label="回单工作表" data-receipt-sheet>${options(book.sheets.map((s,i)=>[i,s.name]),sheetIndex)}</select></p>
     ${form}<p class="fwb-hint">可登记 ${items.length} 条 · 成功 ¥${total('paid')} · 退回 ¥${total('returned')} · 失败 ${items.filter(r=>r.status==='failed').length} 条</p>
     <p class="fwb-error">${preview.error?E(preview.error):rows.length!==items.length?`有 ${rows.length-items.length} 条需核对，请修正后重新导入。整张表尚未登记。`:'请核对项目、流水号和金额。确认后将更新本项目和档案记录。'}</p>
     <div class="fwb-scroll"><table><thead><tr>${['原表行','姓名','流水号','金额','结果','核对'].map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody data-material-body></tbody></table></div>
     <div class="fwb-pager">${button('material-prev','上一页')}<span data-material-page></span>${button('material-next','下一页')}</div>`,
     button('delivery-preview','回单填写模板','data-kind="feedback"')+button('submit-receipt','确认登记 '+items.length+' 条',items.length&&items.length===rows.length?'class="primary"':'disabled'));
   modalData={book,sheetIndex,mapping,items,operationId:M.id(),page:1,rows:rows.map(r=>[r.line,r.name,r.tx,r.amount,r.statusText,r.issue||'通过'])};
   renderMaterial();
 }
 async function handle(name,node){if(name.startsWith('type-'))return typeAction(name,node);if(typeEditor&&!['home','close-modal','roster-fields','save-roster-fields','fields','save-fields','add-column','layout','save-layout','formula','save-formula','add-sheet','create-sheet'].includes(name)&&!name.startsWith('column-'))throw Error('当前是默认模板设计，请保存后再新建当期发放');if(name==='navigation-settings')return navigationDialog();if(name==='navigation-up'||name==='navigation-down'){const row=node.closest('[data-nav-row]'),other=name==='navigation-up'?row.previousElementSibling:row.nextElementSibling;if(other)name==='navigation-up'?row.parentNode.insertBefore(row,other):row.parentNode.insertBefore(other,row);return;}if(name==='navigation-save'){const navigation={parents:[],businesses:[]};for(const row of host.querySelectorAll('[data-nav-row]'))navigation[row.dataset.navKind].push({key:row.dataset.navKey,name:row.querySelector('[data-nav-name]').value});const result=await request('',{action:'navigation',navigation,navigationRevision:catalog.navigationRevision});catalog.navigation=result.navigation;catalog.navigationRevision=result.navigationRevision;closeModal();renderHome();notify('入口设置已保存');return;}if(name==='nav-parent'){navParent=node.dataset.parent||'';navBusiness='';query='';page=1;return renderHome();}if(name==='nav-business'){navBusiness=node.dataset.business;query='';page=1;return renderHome();}if(name==='nav-all'){navParent='all';navBusiness='';page=1;return renderHome();}if(name==='close-modal')return dismissModal();if(name==='home')return home();if(name==='new'){if(node.dataset.id==='workbook-contract')return root.ContractFeeWorkspace.openContract();return newDialog(node.dataset.id);}if(name==='focus-projects'){dashboardFocus=node.dataset.focus;renderHome();host.querySelector('.fwb-queues')?.scrollIntoView({block:'nearest'});return;}
 if(name==='open')return open(node.dataset.id);if(name==='legacy-open'){await flush();return openLegacy?.(node.dataset.kind,node.dataset.id);}
 if(name==='catalog-copy'){await open(node.dataset.id);return copyDialog();}if(name==='copy-project'){await flush();return copyDialog();}
 if(name==='confirm-copy'){const v=values();await write('copy',{...v,includeRoster:v.includeRoster==='on'});dirty=false;closeModal();tab='roster';page=1;renderProject();notify('已复制为新草稿；原标准和发放结果未带入，原项目保留');return;}
 if(name==='catalog-delete'){if(node.dataset.kind)return openLegacy?.('delete-'+node.dataset.kind,node.dataset.id);const p=catalog.projects.find(p=>p.id===node.dataset.id);if(!p||p.deletedAt)throw Error('项目已变化，请刷新');modal('删除年度项目',`<p><strong>${E(p.name)}</strong> · ${p.count}条 · 应发 ¥${M.money(p.totalCents)}</p><p>${(globalThis.CommunityWorkModeUi?.text("确认后从当前列表隐藏，可从项目回收站恢复。原报送版本、居民档案、已发历史和财务流水保留。")??"确认后从当前列表隐藏，可从项目回收站恢复。原报送版本、居民档案、已发历史和财务流水保留。")}</p><form class="fwb-form">${field('删除原因',`<textarea name="reason" required>${p.count?'清理不需要的项目':'清理空白草稿'}</textarea>`)}</form>`,button('confirm-catalog-delete','确认删除','class="danger"'));modalData={id:p.id,revision:p.revision};return;}
 if(name==='confirm-catalog-delete'){const v=values(),target=modalData;await request('',{id:target.id,baseRevision:target.revision,action:'recycle',kind:'project',targetId:target.id,reason:v.reason});closeModal();notify('项目已移入回收站，可恢复');return home();}
 if(name==='standard'){await flush();return standardDialog();}
 if(name==='preview-standard'){collectStandard();modalData.preview=R.applyStandard(project,standardInput());renderStandard();return;}
 if(name==='apply-standard'){collectStandard();if(!modalData.preview)throw Error('请先预览计算');await write('standard',standardInput());closeModal();renderProject();notify('本期标准与金额已更新，各表按新金额汇总');return;}
 if(['standard-prev','standard-next','standard-search'].includes(name)){collectStandard();if(name==='standard-search'){modalData.query=host.querySelector('[data-standard-query]').value;modalData.page=1;}else modalData.page=name==='standard-prev'?Math.max(1,modalData.page-1):Math.min(modalData.pages,modalData.page+1);renderStandard();return;}
 if(name==='standard-select-page'){for(const n of host.querySelectorAll('[data-standard-entry]')){n.checked=true;modalData.selection.add(n.value);}invalidateStandard();renderStandard();return;}
 if(name==='standard-clear-selection'){modalData.selection.clear();invalidateStandard();renderStandard();return;}
 if(name==='import-existing'){
  const {projectId}=values();
  if(!projectId)throw Error('请先选择已有年度项目');
  if(await open(projectId,{forImport:true}))await importDialog();
  return;
 }
 if(name==='import-new'){
  const {templateId}=values();
  if(!catalog.templates.some(t=>t.id===templateId))throw Error('请先选择业务模板');
  if(templateId==='workbook-contract')return root.ContractFeeWorkspace.openContract(true);
  return newDialog(templateId,true);
 }
 if(name==='create'||name==='import-for-new'){
  const v=values(),settings={...v,templateId:modalData.templateId,includeRoster:v.includeRoster==='on'};
  if(!/^20\d{2}$/.test(v.year))throw Error('请填写四位业务年度');
  if(name==='import-for-new')return importDialog(settings);
  if(!await createProject(settings))return;
  project.template.unit=project.unit=v.unit;dirty=true;closeModal();await flush();renderProject();return;
 }
 if(name==='tab'){await flush();tab=node.dataset.tab;page=1;query='';renderProject();return;}if(name==='search'){query=host.querySelector('[data-fwb-search]')?.value||'';page=1;return project?renderContent():renderHome();}if(['prev','next','jump'].includes(name)){page=name==='prev'?Math.max(1,page-1):name==='next'?page+1:Math.max(1,Number(host.querySelector('[data-fwb-jump]').value)||1);return project?renderContent():renderHome();}
 if(name==='save'){await flush();notify('草稿已保存');return;}if(name==='add-entry'){const s=selectedSheet();if(tab!=='roster'&&s.kind==='reference'){s.independentRows||=[];s.independentRows.push({id:M.id(),values:Object.fromEntries(s.columns.map(c=>[c.key,''])),amountCents:0,attempts:[],sources:[]});mark();await flush();renderContent();return;}return entryDialog('');}if(name==='edit-entry')return entryDialog(node.dataset.id);
 if(name==='find-resident'){const query=values()._residentQuery,result=await api.businessRequest({path:'/api/v3/people?keyword='+encodeURIComponent(query)+'&limit=30'});if(!result.ok)throw Error(result.error.message);host.querySelector('select[name="_personId"]').innerHTML='<option value="">选择居民</option>'+options(result.data.items.map(p=>[p.id,`${p.name} · ${p.idCard} · ${p.villageGroupName}`]),'');return;}
 if(name==='save-entry'){const v=values(),entryId=modalData.entryId,reason=v._reason,entryOrder=Number(v._entryOrder),personId=v._personId,linkReason=v._linkReason;for(const key of Object.keys(v))if(key.startsWith('_'))delete v[key];if(!project.snapshots.length)M.recalc({values:{...project.entries.find(e=>e.id===entryId)?.values,...v}},project.template.formula);if(project.snapshots.length){await write('correct',{entryId,changes:v,reason});}else{const old=project.entries.find(e=>e.id===entryId);if(old){old.values={...old.values,...v};const i=project.entries.indexOf(old);project.entries.splice(i,1);project.entries.splice(Math.min(project.entries.length,Math.max(0,entryOrder-1||0)),0,old);}else {const id=M.id();if(project.unit==='work'&&!M.text(v.unitKey))v.unitKey=id;project.entries.push({id,personId:'',values:v,sources:[],attempts:[],localValues:{}});}project.entries=project.entries.map(e=>M.recalc(e,project.template.formula));mark();await flush();}if(personId)await write('link',{entryId,personId,reason:linkReason});closeModal();renderProject();return;}
 if(name==='roster-fields')return rosterDialog();if(name==='fields')return sheetDialog();if(name==='add-column'){collectColumns();modalData.sheet.columns.push(M.column({label:'新字段',source:modalData.roster?'shared':'local'}));renderColumns();return;}if(name.startsWith('column-')){collectColumns();const columns=modalData.sheet.columns,i=Number(node.dataset.index);if(name==='column-remove'){if(modalData.roster&&['name','amount'].includes(columns[i].key))throw Error('姓名和金额字段可隐藏，请保留字段以便核对');columns.splice(i,1);}else {const j=name==='column-up'?i-1:i+1;if(j>=0&&j<columns.length)[columns[i],columns[j]]=[columns[j],columns[i]];}renderColumns();return;}
 if(name==='save-roster-fields'){collectColumns();const v=values(),next=M.template({...project.template,rosterName:v.name,rosterColumns:modalData.sheet.columns});if(v.syncMaster==='on'&&modalData.masterId){const master=next.sheets.find(s=>s.id===modalData.masterId);master.columns=M.copy(next.rosterColumns);}M.validateFormula(next);project.template=next;mark();await flush();tab='roster';closeModal();renderProject();return;}
 if(name==='save-fields'){collectColumns();for(const input of host.querySelectorAll('[data-fwb-head-row]'))modalData.sheet.headerRows[Number(input.dataset.fwbHeadRow)][Number(input.dataset.fwbHeadCol)]=input.value.replaceAll('〔自动组别〕','{{group}}');const v=values(),next=M.sheet({...modalData.sheet,name:v.name,kind:v.kind,filter:{...modalData.sheet.filter,group:v.group,sourceSheetId:v.sourceSheetId}});const sheets=project.template.sheets.filter(s=>s.id!==next.id);sheets.splice(Math.min(sheets.length,Math.max(0,Number(v._sheetOrder)-1||0)),0,next);const template=M.template({...project.template,sheets});M.validateFormula(template);project.template=template;mark();await flush();tab=next.id;closeModal();renderProject();return;}
 if(name==='add-sheet'){modal('添加工作表',`<form class="fwb-form">${field('工作表名称',input('name','新工作表'))}</form>`,button('create-sheet','添加','class="primary"'));return;}if(name==='create-sheet'){const s=M.sheet({name:values().name,columns:[{key:'name',label:'姓名'},{key:'amount',label:'应发金额'}]});project.template.sheets.push(s);tab=s.id;mark();await flush();closeModal();if(typeEditor)project.previewSheetId=s.id;renderProject();return;}
 if(name==='layout'){await flush();return layoutDialog();}if(name==='save-layout'){const v=values(),s=M.sheet({...modalData.sheet,layout:{...modalData.sheet.layout,...v}}),sheets=project.template.sheets.map(old=>old.id===s.id?s:old);await write('layout',{sheets,reason:'调整打印版式，保留原报送版本'});project.previewSheetId=s.id;tab='preview';closeModal();renderProject();return;}
 if(name==='formula')return formulaDialog();if(name==='save-formula'){const v=values(),terms=[...host.querySelectorAll('[data-formula-term]')];const template=M.template({...project.template,formula:{...v,addFields:terms.filter(n=>n.value==='add').map(n=>n.dataset.formulaTerm),subtractFields:terms.filter(n=>n.value==='subtract').map(n=>n.dataset.formulaTerm)}});M.validateFormula(template);const entries=project.entries.map(e=>M.recalc(e,template.formula));project.template=template;project.entries=entries;mark();await flush();closeModal();renderProject();return;}
 if(name==='import')return importDialog();
 if(name==='confirm-import'){
  const draft=modalData,v=values();
  const book=remapBook(draft.book,draft.template);
  const mappings=Object.fromEntries(book.sheets.map(s=>[s.id,s.mapping]));
  for(const sheet of book.sheets){delete sheet.grid;sheet.rows=sheet.rows.map(row=>({row:row.row,groupContext:row.groupContext}));}
  if(draft.newProject&&!project&&!await createProject(draft.newProject))return;
  await write('import',{workbook:book,options:{mappings,primarySheet:v.primary,useSourceLayout:v.sourceLayout==='on',unit:draft.newProject?.unit||project.unit}});
  closeModal();tab='roster';renderProject();
  notify((globalThis.CommunityWorkModeUi?.text("整套表已导入并关联已有居民；新增人员可在居民核对中批量确认")??"整套表已导入并关联已有居民；新增人员可在居民核对中批量确认"));
  return;
 }
 if(name==='adopt-account'){
   const r=modalData.plan.find(row=>row.entryId===node.dataset.entryId);
   modal('核对收款账户',`<p>${E(r.name)} · 本项目草稿将改用 ${E(r.suggestedBank)} 尾号 ${E(r.suggestedCard.slice(-4))}。已报送名单和历史流水保持原样。</p>`,button('apply-account','确认采用','class="primary"'),{compact:true});
   modalData=r;return;
 }
 if(name==='apply-account'){
   await write('resident-review',{entryId:modalData.entryId,signature:modalData.signature,adoptAccount:true});
   closeModal();renderProject();return residentsDialog();
 }
 if(name==='resident-review'){const signature=modalData.plan.find(r=>r.entryId===node.dataset.entryId).signature;modal('保留居民原资料，记录核对依据',`<form class="fwb-form">${field('核对说明','<textarea name="reason" required></textarea>')}<p>${(globalThis.CommunityWorkModeUi?.text("居民现值与本次业务资料分别保留，不直接覆盖银行卡或其他已有资料。")??"居民现值与本次业务资料分别保留，不直接覆盖银行卡或其他已有资料。")}</p></form>`,button('save-resident-review','保存核对说明','class="primary"'));modalData={entryId:node.dataset.entryId,signature};return;}if(name==='save-resident-review'){await write('resident-review',{entryId:modalData.entryId,signature:modalData.signature,reason:values().reason});closeModal();return residentsDialog();}
 if(['resident-prev','resident-next','resident-jump'].includes(name)){collectResidents();modalData.page=name==='resident-prev'?Math.max(1,modalData.page-1):name==='resident-next'?Math.min(modalData.pages,modalData.page+1):Math.max(1,Number(host.querySelector('[data-fwb-resident-page]').value)||1);renderResidents();return;}if(name==='residents')return residentsDialog();if(name==='sync-residents'){collectResidents();const ids=[...modalData.selection];await write('sync-residents',{createIds:ids,peopleRevision:modalData.peopleRevision});closeModal();renderProject();return;}
 if(name==='check')return checkDialog();
 if(name==='review-control'){modal('原表控制数差异核对',`<form class="fwb-form">${field('核对说明','<textarea name="reason" required></textarea>')}<p>只记录核对依据，不自动改金额；原表和原控制数保留。后续明细总数变化会重新提示。</p></form>`,button('save-control-review','保存核对说明','class="primary"'));modalData={sheetId:node.dataset.sheetId,index:Number(node.dataset.index)};return;}if(name==='save-control-review'){await write('control-review',{...modalData,reason:values().reason});closeModal();return checkDialog();}
 if(name==='review-source'){const source=project.unmatchedSources.find(r=>r.id===node.dataset.id);modal('附表人员对应核对',`<form class="fwb-form"><p>${E(source.values.name)} · ${E(source.sheet)}第${source.row}行</p>${field('处理方式',`<select name="choice">${options([['link','对应已有主名单人员'],['add','明确作为新增业务明细'],['exclude','不纳入本次名单，保留原件']], 'link')}</select>`)}${field('主名单对应人员',`<select name="entryId">${options(project.entries.map(e=>[e.id,`${e.values.name} · ${e.values.businessGroupName||''} · ${e.values.idCard||''}`]),'')}</select>`)}${field('核对说明','<textarea name="reason" required></textarea>')}</form>`,button('save-source-review','保存核对','class="primary"'));modalData={sourceId:source.id};return;}
 if(name==='save-source-review'){await write('source-review',{sourceId:modalData.sourceId,...values()});closeModal();return checkDialog();}
if(name==='keep-difference'||name==='adopt-difference'){await write('difference',{differenceId:node.dataset.id,adopt:name==='adopt-difference'});return checkDialog();}if(name==='confirm'){await write('confirm',{matchSignature:modalData.matchSignature,matchReason:host.querySelector('[data-match-reason]')?.value,externalPayment:host.querySelector('[data-external-payment]').checked,paymentChannel:host.querySelector('[data-payment-channel]').value,reason:host.querySelector('[data-payment-note]').value});closeModal();renderProject();return;}
 if(['result-prev','result-next','result-jump','search-results'].includes(name)){collectResults();if(name==='search-results'){modalData.query=host.querySelector('[data-fwb-result-search]').value;modalData.page=1;}else modalData.page=name==='result-prev'?Math.max(1,modalData.page-1):name==='result-next'?Math.min(modalData.pages,modalData.page+1):Math.max(1,Number(host.querySelector('[data-fwb-result-page]').value)||1);renderResultRows();return;}
 if(name==='all-results-paid'){collectResults();modalData.query=host.querySelector('[data-fwb-result-search]').value;for(const e of resultScope())if(!modalData.draft[e.id]?.status&&M.paid(e)<e.amountCents)modalData.draft[e.id]={entryId:e.id,status:'paid',amount:M.money(e.amountCents-M.paid(e)),date:modalData.draft[e.id]?.date||'',reason:modalData.draft[e.id]?.reason||''};renderResultRows();return;}
 if(name==='clear-results'){modalData.draft={};renderResultRows();return;}
 if(name==='uniform-result-date'){collectResults();const date=host.querySelector('[data-fwb-uniform-date]').value;modalData.query=host.querySelector('[data-fwb-result-search]').value;for(const e of resultScope()){modalData.draft[e.id]||={entryId:e.id,status:'',amount:M.money(e.amountCents-M.paid(e)),reason:''};modalData.draft[e.id].date=date;}renderResultRows();return;}
 if(name==='results'){await flush();return resultsDialog();}
 if(name==='delivery'||name==='delivery-preview'){await flush();return deliveryDialog(node.dataset.kind);}
 if(name==='material-prev'||name==='material-next'){modalData.page+=name==='material-prev'?-1:1;return renderMaterial();}
 if(name==='deliver'){
   const result=await api.exportFundsWorkbook({id:project.id,baseRevision:project.revision,format:'material',material:modalData.kind,materialPdf:node.dataset.pdf==='true'});
   if(result.ok){closeModal();notify('发放材料已导出');}else if(!result.canceled)throw Error(result.error||'导出失败');
   return;
 }
 if(name==='finance'){
   await root.FundsFinanceUI.open({collection:'fundsWorkbookProjects',batchId:project.id});return;
 }
 if(name==='receipt'){
   await flush();const result=await api.selectFundsWorkbook();
   if(result.canceled)return;
   if(!result.ok)throw Error(result.error);
   return receiptDialog(result.workbook);
 }
 if(name==='receipt-apply'){
   const {book,sheetIndex,mapping}=modalData;
   const columns=[...host.querySelectorAll('[data-receipt-column]')].map(node=>Number(node.value));
   return receiptDialog(book,sheetIndex,{index:mapping.index,columns});
 }
 if(name==='submit-receipt'){
   if(!modalData.items.length||modalData.items.length!==modalData.rows.length)throw Error('请先核对回单');
   await write('results',{items:modalData.items,operationId:modalData.operationId,receiptName:modalData.book.fileName});
   closeModal();renderProject();notify('回单登记完成');return;
 }
 if(name==='save-results')return reviewResults();
 if(name==='submit-results'){
   const review=modalData.review;
   collectResults();
   const items=resultItems();
   if(!items.length||JSON.stringify(items)!==review)return reviewResults();
   await write('results',{items,operationId:modalData.operationId});
   closeModal();renderProject();return;
 }

 if(name==='confirm-ai-reuse'){
   const {year,standard,draftSignature,projectId,revision}=modalData;
   if(!draftSignature||project.id!==projectId||project.revision!==revision)throw Error('项目已变化，请重新预览');
   await write('reuse',{year,standard,draftSignature});
   closeModal();tab='roster';page=1;query='';renderProject();notify('已建立年度草稿，请核对档案与计发依据');return;
 }
 if(name==='reuse'){modal('沿用下一年',`<form class="fwb-form">${field('新业务年度',input('year',Number(project.year)+1,'type="number"'))}<p>沿用名单和版式，清空年度标准、实付结果及报送状态，生成变化核对清单。</p></form>`,button('confirm-reuse','建立新年度','class="primary"'));return;}if(name==='confirm-reuse'){await write('reuse',{year:values().year});closeModal();tab='roster';renderProject();return;}
 if(name==='as-template'){await flush();modal('保存为新模板',`<form class="fwb-form">${field('模板名称',input('name',project.template.name))}${field('归入业务类别',`<select name="category">${options(M.categories.map(c=>[c[0],c[1]]),project.category)}</select>`)}<label><input type="checkbox" name="includeRoster" checked> 保存常用人员名单、面积和本表专用资料（${project.entries.length}条）</label><p>新模板独立保存。以后新建时带入名单和版式，重新填写本期标准；旧金额、付款结果和报送状态不会带入。</p></form>`,button('save-template','保存新模板','class="primary"'));return;}if(name==='save-template'){const v=values();await write('template',{name:v.name,category:v.category,includeRoster:v.includeRoster==='on'});closeModal();notify('新模板已保存，今后可在对应业务类别下直接使用');return;}
 if(name==='source'){const result=await api.openFundsWorkbookSource({projectId:project.id,fileRef:node.dataset.ref});if(!result.ok)throw Error(result.error);return;}
 if(name==='snapshot'){const s=project.snapshots.find(s=>s.id===node.dataset.id);modal('原报送版本',`<p>${E(s.at)} · ${s.entries.length}条 · ¥${M.money(s.totalCents)}</p><iframe class="fwb-preview" title="原报送预览" sandbox="allow-same-origin"></iframe>`);host.querySelector('.fwb-modal iframe').srcdoc=P.html({...project,entries:s.entries,template:s.template}).html;return;}
 if(name==='resident'){root.dispatchEvent(new CustomEvent('funds-workbook-resident',{detail:{personId:node.dataset.person}}));return;}
 if(['export-xlsx','export-pdf','print'].includes(name)){
  await flush();
  const target=project, printing=name==='print';
  const result=await api.exportFundsWorkbook({id:target.id,baseRevision:target.revision,format:name==='export-xlsx'?'xlsx':name==='export-pdf'?'pdf':'print',
    sheetIds:printing?[selectedSheet().id]:undefined});
  if(!result.ok&&!result.canceled)throw Error(result.error);
  if(result.ok&&result.printRecord&&project===target){
   Object.assign(project,result.printRecord);
   acceptedRevisions.set(project.id,project.revision);
   renderProject();
  }
  if(result.ok)notify(result.warning||(printing?'打印已提交':'导出已完成'),result.warning?'warning':'success');
  return;
 }
 if(['remove-entry','remove-reference','remove-sheet','recycle-project'].includes(name)){modal('移入回收站',`<form class="fwb-form">${field('原因','<textarea name="reason" required></textarea>')}<p>${(globalThis.CommunityWorkModeUi?.text("可恢复，居民已有发放历史保留。")??"可恢复，居民已有发放历史保留。")}</p></form>`,button('confirm-recycle','确认移入'));modalData={kind:name==='remove-entry'?'entry':name==='remove-reference'?'reference':name==='remove-sheet'?'sheet':'project',sheetId:tab,targetId:node.dataset.id||tab};return;}
 if(name==='confirm-recycle'){const v=values(),kind=modalData.kind;await flush();await write('recycle',{...modalData,reason:v.reason});closeModal();if(kind==='project')await home();else {tab='roster';renderProject();}return;}
 if(name==='recycle-bin'){modal('明细与工作表回收站',project.recycle.map(r=>`<p>${E(r.value.name||r.value.values?.name)} · ${E(r.reason)} ${button('restore-item','恢复',`data-id="${E(r.id)}"`)}</p>`).join('')||'<p>回收站为空</p>');return;}if(name==='restore-item'){await write('restore',{targetId:node.dataset.id,reason:'从回收站恢复'});closeModal();renderProject();return;}
 if(name==='projects-recycle'){modal('年度项目回收站',catalog.projects.filter(p=>p.deletedAt).map(p=>`<p>${E(p.name)} ${button('restore-project','恢复',`data-id="${E(p.id)}"`)}</p>`).join('')||'<p>回收站为空</p>');return;}if(name==='restore-project'){const p=catalog.projects.find(p=>p.id===node.dataset.id);await request('',{id:p.id,baseRevision:p.revision,action:'restore-project',reason:'恢复年度项目'});closeModal();return home();}
 }
 async function mount(target,options={}){optionsCanFinance=options.canFinance===true;clearTimeout(timer);serial++;host=target;api=options.api||root.api;notify=options.notify||(()=>{});project=null;preview=null;legacyRows=options.legacyRows||[];openLegacy=options.openLegacy;dirty=false;saveQueue=Promise.resolve();query='';page=1;const status=await api.getLocalAuthStatus(),account=status?.account;if(!status.authenticated)throw Error('请先登录');context={accountId:account.id,ownerId:account.mainAccountId||account.id};
 host.classList.add('fwb-root');
 host.addEventListener('input',event=>{
   if(event.target.closest('[data-result-row]')||event.target.matches('[data-fwb-result-search]'))invalidateResultReview();
   if(event.target.matches('[data-result-status]')){
     event.target.closest('td').querySelector('[data-return-options]').hidden=event.target.value!=='returned';
     collectResults();
     host.querySelector('[data-fwb-result-count]').textContent=`筛选范围 ${resultScope().length} 条 · 第 ${modalData.page}/${modalData.pages} 页 · 共选 ${resultItems().length} 条`;
   }
   if(event.target.closest('[data-standard-form]'))invalidateStandard();});
 host.addEventListener('change',event=>{
   if(event.target.matches('[data-copy-form] [name="category"]'))host.querySelector('[data-salary-period]').hidden=event.target.value!=='salary';
   if(event.target.matches('[data-receipt-header],[data-receipt-column]')){
     host.querySelector('[data-fwb="submit-receipt"]').disabled=true;
     modalData.items=[];
     if(event.target.matches('[data-receipt-header]')){
       const {book,sheetIndex}=modalData,grid=book.sheets[sheetIndex].grid;
       const index=Number(event.target.value)-1;
       if(!grid[index])return report(Error('请输入有效表头行'));
       return receiptDialog(book,sheetIndex,root.FundsDelivery.receiptMapping(grid,index),true);
     }
     host.querySelector('.fwb-modal .fwb-error').textContent='对应列已更改，请重新核对后再登记。';
     return;
   }
   if(event.target.matches('[data-receipt-sheet]'))return receiptDialog(modalData.book,Number(event.target.value));
   if(event.target.matches('[data-fwb-year]')){dashboardYear=event.target.value;dashboardFocus='';renderHome();return;}
   if(event.target.matches('[data-payment-channel]')){
     const bank=event.target.value==='bank';
     host.querySelector('[data-payment-note]').hidden=bank;
     host.querySelector('[data-fwb="confirm"]').disabled=modalData.locked||Boolean(bank&&modalData.blocked);
     return;
   }
   if(event.target.matches('.fwb-modal [name="mode"]'))toggleFormula();if(event.target.matches('[data-col="key"]')){const row=event.target.closest('[data-column]'),key=event.target.value,c=M.entryFields(project.template).find(c=>c.key===key)||M.fields.find(c=>c.key===key);if(c){row.querySelector('[data-col="label"]').value=c.label;row.querySelector('[data-col="type"]').value=c.type;}}if(event.target.matches('[data-standard-entry]')){collectStandard();invalidateStandard();}if(event.target.closest('[data-standard-form]'))invalidateStandard();if(event.target.closest('[data-copy-form]')&&['category','year'].includes(event.target.name)){const form=event.target.closest('form');form.elements.name.value=form.elements.year.value+'年'+R.categoryName(form.elements.category.value);}});
 host.addEventListener('input',event=>{const cell=event.target;if(!cell.matches('[data-fwb-cell]')||project?.snapshots.length)return;const sourceSheet=project.template.sheets.find(s=>s.id===tab),e=sourceSheet?.kind==='reference'?sourceSheet.independentRows.find(e=>e.id===cell.dataset.entry):project.entries.find(e=>e.id===cell.dataset.entry);if(!e)return;const key=cell.dataset.key,column=sourceSheet?.columns.find(c=>c.key===key),next=M.copy(e);if(column?.source==='local'){next.localValues||={};next.localValues[sourceSheet.id]||={};next.localValues[sourceSheet.id][key]=cell.value;}else {next.values[key]=cell.value;if(key==='name'||key==='idCard')next.personId='';}try{if(sourceSheet?.kind!=='reference')Object.assign(next,M.recalc(next,project.template.formula));else if(key==='amount')next.amountCents=M.cents(cell.value);Object.assign(e,next);delete cell.dataset.fwbInvalid;cell.removeAttribute('aria-invalid');const amount=cell.closest('tr')?.querySelector('.fwb-money');if(amount&&!amount.contains(cell))amount.textContent=M.money(e.amountCents);const totals=host.querySelectorAll('.fwb-summary b');if(totals[1])totals[1].textContent='¥'+M.money(project.entries.reduce((n,e)=>n+e.amountCents,0));mark();}catch(error){cell.dataset.fwbInvalid='true';cell.setAttribute('aria-invalid','true');report(error);}});host.addEventListener('click',async event=>{const node=event.target.closest('[data-fwb]');if(!node||node.disabled||busy)return;event.preventDefault();busy=true;host.setAttribute('aria-busy','true');node.disabled=true;const outputButtons=['export-xlsx','export-pdf','print'].includes(node.dataset.fwb)?[...host.querySelectorAll('[data-fwb="export-xlsx"],[data-fwb="export-pdf"],[data-fwb="print"]')]:[];outputButtons.forEach(n=>n.disabled=true);const status=host.querySelector('[data-fwb-save-state]');if(status&&['export-xlsx','export-pdf','print','confirm-import'].includes(node.dataset.fwb))status.textContent='正在处理，请稍候…';try{await handle(node.dataset.fwb,node);}catch(error){report(error);}finally{busy=false;host?.setAttribute('aria-busy','false');const status=host?.querySelector('[data-fwb-save-state]');if(status&&!dirty)status.textContent=typeEditor?'默认模板已保存':'已保存';outputButtons.forEach(n=>{if(n.isConnected)n.disabled=false;});if(node.isConnected)node.disabled=false;}});host.addEventListener('keydown',event=>{if(event.key==='Escape'&&!busy)dismissModal();});host.addEventListener('change',async event=>{if(event.target.matches('[data-result-status]')){const row=event.target.closest('[data-result-row]'),entry=project.entries.find(e=>e.id===row.dataset.resultRow);if(event.target.value==='returned')row.querySelector('[data-result-amount]').value=M.money(M.paid(entry));collectResults();}
 if(event.target.matches('[data-fwb-size]')){size=Number(event.target.value);page=1;project?renderContent():renderHome();}if(event.target.matches('[data-fwb-select-all]')){modalData.selection=new Set(event.target.checked?modalData.plan.filter(r=>r.status==='create').map(r=>r.entryId):[]);renderResidents();}if(event.target.matches('[data-fwb-preview-sheet]')){try{await flush();project.previewSheetId=event.target.value;renderContent();}catch(error){report(error);}}});if(options.projectId)await open(options.projectId);else await home();}
 root.addEventListener?.('product-auth-required',()=>{clearTimeout(timer);serial++;typeEditor=null;project=null;preview=null;modalData=null;catalog=null;dirty=false;acceptedRevisions.clear();if(live())host.textContent='请重新登录后查看年度项目';});
 root.FundsWorkbookUI={mount,previewDraft,async flush(){await flush();if(typeEditor&&dirty)throw Error('默认模板尚未保存，请先保存或放弃本次修改');},open,async resume(options={}){if(typeEditor)return;await flush();legacyRows=options.legacyRows||legacyRows;if(!project)return home();const id=project.id,ticket=++serial,result=await request('?id='+encodeURIComponent(id));if(ticket!==serial||!live()||project?.id!==id)return;if(result.project.revision!==project.revision){project=result.project;acceptedRevisions.set(id,project.revision);renderProject();}},async start(importMode=false){
  if(starting||busy)return;
  starting=true;
  try{
   if(importMode&&project&&!typeEditor&&!project.deletedAt&&!project.snapshots.length)return await importDialog();
   await home();
   if(!live()||!catalog)return;
   if(importMode)return importTargetDialog();
   host.querySelector('.fwb-template-grid')?.scrollIntoView({block:'nearest',behavior:'smooth'});
   notify('选择业务模板新建年度项目');
  }finally{starting=false;}
 }};
})(window);
