'use strict';
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./funds-workbook-model'):root.FundsWorkbookModel);if(typeof module==='object'&&module.exports)module.exports=api;else root.FundsWorkbookReuse=api;})(typeof window==='undefined'?globalThis:window,function(M){
 const categoryName=key=>M.categories.find(c=>c[0]===key)?.[1]||'自定义款项';
 function category(key){if(!M.categories.some(c=>c[0]===key))throw Error('请选择业务类别');return key;}
 function seedEntry(entry,template,origin={}) {
  const values=M.copy(entry.values||{}),localValues=M.copy(entry.localValues||{}),moneyKeys=new Set(['amount','paidAmount','unitPrice',template.formula?.price]);
  for(const c of M.entryFields(template))if(c.type==='money')moneyKeys.add(c.key);
  for(const key of [...M.list(template.formula?.addFields),...M.list(template.formula?.subtractFields)])moneyKeys.add(key);
  for(const sheet of template.sheets)for(const c of sheet.columns)if(c.type==='money')moneyKeys.add(c.key);
  for(const key of moneyKeys)if(key){if(Object.hasOwn(values,key))values[key]='';for(const local of Object.values(localValues))if(Object.hasOwn(local,key))local[key]='';}
  return {id:entry.id,personId:entry.personId||'',values,localValues,sources:M.list(entry.sources).map(s=>({...M.copy(s),inherited:true})),amountCents:0,attempts:[],copiedFrom:{projectId:origin.projectId||entry.copiedFrom?.projectId||'',entryId:entry.id}};
 }
 function cleanTemplate(source,{year,sourceYear,category:kind=source.category,name=source.name}={}) {
  const t=M.template(source),oldCategory=categoryName(t.category);t.category=category(kind);t.name=M.text(name)||categoryName(kind);
  delete t.rosterSeed;delete t.sourceImports;
  const words=value=>{let s=String(value??'');if(sourceYear)s=s.replaceAll(String(sourceYear),'{{year}}');if(oldCategory!==categoryName(kind))s=s.replaceAll(oldCategory,categoryName(kind));return year?s.replaceAll('{{year}}',String(year)):s;};
  if(!source.typeDefinition)t.formula.amount='';
  for(const s of t.sheets){delete s.controls;delete s.controlReviews;s.filter.status='';s.layout.signature=words(s.layout.signature);if(s.printTitle!==undefined)s.printTitle=words(s.printTitle);
   const totalRows=M.copy(s.footerRows||[]),isOldTotal=(row,c,value)=>row?.some(v=>/合计|总计|小计/.test(String(v)))&&/^\d+(?:\.\d+)?$/.test(M.text(value))&&M.text(value)!==String(sourceYear)&&!['_sequence','phone','idCard','bankCard'].includes(s.columns.find((col,i)=>(col.sourceColumn??i)===Number(c))?.key);
   for(const key of ['headerRows','footerRows'])if(s[key])s[key]=s[key].map((row,r)=>row.map((value,c)=>{if(key==='footerRows'&&isOldTotal(row,c,value)){if(s.footerManual)delete s.footerManual[r+':'+c];return '';}return words(value);}));
   for(const o of Object.values(s.printPages||{})){for(const k of ['title','signature'])if(o[k]!==undefined)o[k]=words(o[k]);for(const k of ['headerCells','footerCells'])for(const [cell,value]of Object.entries(o[k]||{})){const [r,c]=cell.split(':');if(k==='footerCells'&&isOldTotal(totalRows[Number(r)],c,value)){delete o[k][cell];if(o.footerManual)delete o.footerManual[cell];}else o[k][cell]=words(value);}}
   if(s.kind==='reference')s.independentRows=M.list(s.independentRows).map(r=>({...M.copy(r),values:Object.fromEntries(Object.entries(r.values||{}).map(([key,v])=>[key,/^-?[\d,，]+(?:\.\d+)?$/.test(M.text(v))?'':words(v)])),amountCents:0,attempts:[]}));
  }
  return t;
 }
 function makeTemplate(project,{name,category:kind=project.category,includeRoster=true}={}) {
  const template=cleanTemplate(project.template,{sourceYear:project.year,category:kind,name:M.text(name)||project.template.name});template.id=M.id();template.builtIn=false;template.sourceYear=project.year;template.sourceProjectId=project.id;
  template.sourceImports=M.copy(project.imports||[]);template.rosterSeed=includeRoster?project.entries.map(e=>seedEntry(e,project.template,{projectId:project.id})):[];
  template.seededAt=M.now();return template;
 }
 function instantiate(input,source) {
  const t=cleanTemplate(source,{year:input.year,sourceYear:source.sourceYear,category:input.category||source.category,name:source.name}),p=M.create(input,t),ids=new Map();
  p.entries=(input.includeRoster===false?[]:M.list(source.rosterSeed)).map(e=>{const next=seedEntry(e,source,{projectId:source.sourceProjectId});next.id=M.id();ids.set(e.id,next.id);return next;});
  p.imports=M.copy(source.sourceImports||[]).map(i=>({...i,inherited:true}));
  for(const s of p.template.sheets){if(s.kind==='reference')for(const r of s.independentRows){const old=r.id;r.id=M.id();ids.set(old,r.id);}s.rowHeights=Object.fromEntries(Object.entries(s.rowHeights||{}).filter(([id])=>ids.has(id)).map(([id,h])=>[ids.get(id),h]));}
  if(source.typeDefinition&&p.template.formula.mode==='fixed')p.entries=p.entries.map(e=>M.recalc(e,p.template.formula));
  if(p.entries.length)p.changeReview=p.entries.map(e=>({name:e.values.name,personId:e.personId,message:'沿用常用名单和计发数量，请核对本次对象、面积与标准'}));
  return p;
 }
 function copyProject(project,{category:kind=project.category,year=project.year,name,includeRoster=true}={}) {
  if(project.deletedAt)throw Error('请先恢复原项目再复制');const t=makeTemplate(project,{category:kind,name:categoryName(kind),includeRoster});
  const p=instantiate({year,name:M.text(name)||`${year}年${categoryName(kind)}`,mode:'new',includeRoster},t);p.templateId=project.templateId;p.copiedFrom={projectId:project.id,revision:project.revision,year:project.year};return p;
 }
 function quantityFields(project){return [...new Map(M.entryFields(project.template).filter(c=>c.type==='number').map(c=>[c.key,{key:c.key,label:c.label}])).values()];}
 function applyStandard(current,{standard,scope='all',entryIds=[],quantityKey}={}) {
  if(current.deletedAt||current.snapshots.length)throw Error('请在未确认的草稿中统一填写标准；已报送项目请使用更正');
  if(M.blank(standard))throw Error('请填写本次补贴标准');const cents=M.cents(standard),quantity=quantityKey||current.template.formula.quantity||'quantity';
  if(!quantityFields(current).some(f=>f.key===quantity))throw Error('请选择本次计发数量或面积字段');if(!['all','blank','selected'].includes(scope))throw Error('应用范围不正确');
  const chosen=new Set(entryIds),p=M.copy(current),price=p.template.formula.price||'unitPrice';if(chosen.size!==entryIds.length||[...chosen].some(id=>!p.entries.some(e=>e.id===id)))throw Error('所选人员已变化，请重新预览');
  const targets=p.entries.filter(e=>scope==='all'||scope==='blank'&&M.blank(e.values[price])||scope==='selected'&&chosen.has(e.id));if(!targets.length)throw Error('没有需要应用标准的人员');
  // A project has one amount formula. Before switching it, preserve every existing row amount.
  const switching=p.template.formula.mode!=='product'||p.template.formula.quantity!==quantity;
  if(switching&&targets.length!==p.entries.length)throw Error('首次启用数量乘标准计算时，请先应用全部人员，之后可仅调整选中人员');
  p.template.formula={mode:'product',quantity,price,amount:''};
  for(const e of targets){if(M.blank(e.values[quantity]))throw Error(`${e.values.name||'名单人员'}缺少本次计发数量或面积`);M.decimal(e.values[quantity],1000000);e.values[price]=M.money(cents);for(const values of Object.values(e.localValues||{}))if(Object.hasOwn(values,price))values[price]=M.money(cents);Object.assign(e,M.recalc(e,p.template.formula));}
  p.standardUpdates||=[];p.standardUpdates.push({at:M.now(),scope,standard:M.money(cents),quantityKey:quantity,entryIds:targets.map(e=>e.id)});p.updatedAt=M.now();
  return {project:p,count:targets.length,totalCents:p.entries.reduce((sum,e)=>sum+e.amountCents,0),changedIds:targets.map(e=>e.id)};
 }
 return {categoryName,seedEntry,cleanTemplate,makeTemplate,instantiate,copyProject,quantityFields,applyStandard};
});
