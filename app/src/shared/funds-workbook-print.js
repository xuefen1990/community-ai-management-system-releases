'use strict';
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./funds-workbook-model'):root.FundsWorkbookModel);if(typeof module==='object'&&module.exports)module.exports=api;else root.FundsWorkbookPrint=api;})(typeof window==='undefined'?globalThis:window,function(M){
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const pageKey=(group,index)=>encodeURIComponent(group)+':'+index;
 function dimensions(s){const base=s.layout.paper==='A3'?[297,420]:[210,297];return s.layout.orientation==='landscape'?base.reverse():base;}
 function variables(value,project,sheet,group='',legacyGroup=false) {
  let result=String(value??'');
  const original=sheet.sourceFirstGroup||(sheet.headerRows||[]).map(M.sectionGroup).find(Boolean);
  if(legacyGroup&&original&&group)result=result.replace(new RegExp([...original].map(c=>c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s*'),'g'),'{{group}}');
  for(const [key,v]of Object.entries({group:group||original||'',year:project?.year||'',project:project?.name||'',sheet:sheet.name}))result=result.replaceAll('{{'+key+'}}',v);
  return result;
 }
 function baseHeaders(sheet) {
  if(sheet.headerRows?.length){const rows=M.copy(sheet.headerRows),merges=M.copy(sheet.headerMerges||[]),start=rows.findIndex(row=>row.filter(v=>M.text(v)).length>1),max=Math.max(...sheet.columns.map((c,i)=>c.sourceColumn??i));
   for(let r=0;r<(start<0?0:start);r++){const merge=merges.find(m=>m.s.r===r&&m.e.r===r&&m.s.c===0);if(merge)merge.e.c=max;}
   if(start>=0)for(const [i,c]of sheet.columns.entries()){const column=c.sourceColumn??i;if(!rows.slice(start).some(row=>M.text(row[column]))&&!merges.some(m=>m.s.r<=rows.length-1&&m.e.r>=start&&column>=m.s.c&&column<=m.e.c)){rows[start][column]=/^字段\d+$/.test(c.label)?'备注':c.label;merges.push({s:{r:start,c:column},e:{r:rows.length-1,c:column}});}}
   return {rows,merges};} 
  return {rows:[sheet.columns.map(c=>c.label)],merges:[]};
 }
 function overrideRows(rows,cells={}) {const result=M.copy(rows);for(const [key,value]of Object.entries(cells)){const [r,c]=key.split(':').map(Number);if(Number.isInteger(r)&&r>=0&&r<result.length&&Number.isInteger(c)&&c>=0&&c<100)result[r][c]=value;}return result;}
 // Keep the original merged geometry when a column is hidden or reordered.
 function projectGrid(sheet,rows,merges=[]) {
  const columns=sheet.columns.filter(c=>c.visible!==false),indices=columns.map(c=>c.sourceColumn??sheet.columns.indexOf(c));
  const nextMerges=[];
  for(const merge of merges){const included=indices.map((c,i)=>c>=merge.s.c&&c<=merge.e.c?i:-1).filter(i=>i>=0);if(!included.length)continue;
   // A reordered non-contiguous merge is split into contiguous runs.
   const runs=[];for(const c of included){const run=runs.at(-1);if(run&&run.at(-1)+1===c)run.push(c);else runs.push([c]);}
   for(const run of runs)nextMerges.push({s:{r:merge.s.r,c:run[0]},e:{r:Math.min(rows.length-1,merge.e.r),c:run.at(-1)},origin:{r:merge.s.r,c:merge.s.c}});
  }
  const origins=rows.map((row,r)=>indices.map(c=>({r,c}))),grid=rows.map(row=>indices.map(c=>row[c]??''));
  for(const merge of nextMerges){if(!grid[merge.s.r])continue;grid[merge.s.r][merge.s.c]=rows[merge.origin.r]?.[merge.origin.c]??'';origins[merge.s.r][merge.s.c]=merge.origin;}
  return {rows:grid,merges:nextMerges,origins};
 }
 function headers(sheet,group='',key='',project={}) {
  const base=baseHeaders(sheet),override=sheet.printPages?.[key]||{},rows=overrideRows(base.rows,override.headerCells).map((row,r)=>row.map((v,c)=>variables(v,project,sheet,group,!Object.hasOwn(override.headerCells||{},r+':'+c))));
  return {...projectGrid(sheet,rows,base.merges),heights:{...sheet.headerHeights,...override.headerHeights}};
 }
 function continuationHeaders(sheet,group='',key='',project={}) {
  const h=headers(sheet,group,key,project),base=baseHeaders(sheet).rows;
  const found=base.findIndex(row=>row.filter(v=>M.text(v)).length>1),start=found<0?Math.max(0,base.length-1):found;
  return {...h,rows:h.rows.slice(start),origins:h.origins.slice(start),merges:h.merges.filter(m=>m.e.r>=start).map(m=>({...m,s:{r:Math.max(0,m.s.r-start),c:m.s.c},e:{r:m.e.r-start,c:m.e.c}})),heights:Object.fromEntries(Object.entries(h.heights).filter(([r])=>Number(r)>=start).map(([r,v])=>[Number(r)-start,v]))};
 }
 function footerRows(project,sheet,rows,key='',group='') {
  const override=sheet.printPages?.[key]||{},manual={...sheet.footerManual,...override.footerManual};
  const result=(sheet.footerRows||[]).map((row,r)=>{
   if(!row.some(v=>/合计|总计|小计/.test(String(v))))return row;
   return row.map((v,c)=>{
    if(manual[r+':'+c])return v;
    const column=sheet.columns.find((column,i)=>(column.sourceColumn??i)===c);
    if(!column||['_sequence','unitPrice','phone','idCard','bankCard'].includes(column.key))return v;
    const values=rows.map(e=>M.value(e,column.key,sheet));
    if(column.key==='amount')return M.money(rows.reduce((sum,e)=>sum+e.amountCents,0));
    // Unknown source numeric columns (e.g. ownership acreage) need their own group totals too.
    if(['number','money'].includes(column.type)||!M.blank(v)&&values.some(x=>!M.blank(x))&&M.sumNumbers(values)!==null){const total=M.sumNumbers(values);return total===null?v:column.type==='money'?Number(total).toFixed(2):total;}
    return v;
   });
  });
  return overrideRows(result,override.footerCells).map(row=>row.map(v=>variables(v,project,sheet,group)));
 }
 function groups(project,sheet){const rows=M.rowsFor(project,sheet);if(!sheet.layout.groupBy)return [{name:'',rows}];const out=new Map();for(const e of rows){const key=sheet.layout.groupBy==='sourceGroup'?(e.sources||[]).find(source=>source.sheetId===sheet.id)?.groupContext||'未分组':M.text(e.values?.[sheet.layout.groupBy])||'未分组';if(!out.has(key))out.set(key,[]);out.get(key).push(e);}return [...out].map(([name,rows])=>({name,rows}));}
 function mergeGrid(grid,merges,width,{zone='',origins,heights={},entries=[]}={}) {
  return grid.map((row,r)=>`<tr data-zone="${zone}" data-row="${r}"${entries[r]?` data-entry-id="${esc(entries[r].id)}"`:''}${heights[r]?` style="height:${Number(heights[r])}mm"`:''}>`+Array.from({length:width},(_,c)=>{
   const merge=merges.find(m=>r>=m.s.r&&r<=m.e.r&&c>=m.s.c&&c<=m.e.c);if(merge&&(merge.s.r!==r||merge.s.c!==c))return '';
   const origin=origins?.[r]?.[c]||{r,c};
   return `<td data-zone="${zone}" data-r="${origin.r}" data-c="${origin.c}"${merge?` colspan="${merge.e.c-merge.s.c+1}" rowspan="${merge.e.r-merge.s.r+1}"`:''}>${esc(row[c]??'')}</td>`;
  }).join('')+'</tr>').join('');
 }
 function plan(project,sheet){const columns=sheet.columns.filter(c=>c.visible!==false);if(!columns.length)throw Error('至少选择一列');const [w,h]=dimensions(sheet),usableWidth=w-0.5-sheet.layout.margin*2,usableHeight=h-0.5-sheet.layout.margin*2;
  const headRows=sheet.headerRows?.length||1,headHeight=Array.from({length:headRows},(_,i)=>Number(sheet.headerHeights?.[i]||sheet.layout.rowHeight)).reduce((a,b)=>a+b,0)+15;
  const capacity=Math.max(1,Math.min(sheet.layout.rowsPerPage,Math.floor((usableHeight-headHeight-30)/sheet.layout.rowHeight)));
  const rows=M.rowsFor(project,sheet),pages=[];let first=0;
  for(const group of groups(project,sheet)){let offset=0;do{const selected=[];let height=0;while(offset+selected.length<group.rows.length&&selected.length<capacity){const e=group.rows[offset+selected.length],nextHeight=Number(sheet.rowHeights?.[e.id]||sheet.layout.rowHeight);if(selected.length&&height+nextHeight>usableHeight-headHeight-30)break;selected.push(e);height+=nextHeight;}pages.push({first:first+offset,rows:selected,group:group.name,groupRows:group.rows,groupLast:offset+selected.length>=group.rows.length});offset+=Math.max(1,selected.length);}while(offset<group.rows.length);first+=group.rows.length;}
  if(!pages.length)pages.push({first:0,rows:[],group:'',groupRows:[],groupLast:true});
  const sum=columns.reduce((n,c)=>n+Number(c.width),0);return {sheet,columns,pages,paperWidth:w,paperHeight:h,usableWidth,usableHeight,widths:columns.map(c=>usableWidth*Number(c.width)/sum),capacity,rows};
 }
 function pageParts(project,sheet,group,key='') {
  const h=headers(sheet,group.name,key,project),continued=continuationHeaders(sheet,group.name,key,project),o=sheet.printPages?.[key]||{};
  const foot=projectGrid(sheet,footerRows(project,sheet,group.rows,key,group.name),sheet.footerMerges||[]);
  const defaultFoot=`<tr data-zone="footer" data-row="0"><td data-zone="footer" data-r="0" data-c="0" colspan="${sheet.columns.filter(c=>c.visible!==false).length}">共 ${group.rows.length} 条　应发合计：${M.money(group.rows.reduce((n,e)=>n+e.amountCents,0))} 元</td></tr>`;
  return {continuedHeader:mergeGrid(continued.rows,continued.merges,continued.rows[0]?.length||1,{zone:'header',origins:continued.origins,heights:continued.heights}),header:mergeGrid(h.rows,h.merges,h.rows[0]?.length||sheet.columns.filter(c=>c.visible!==false).length,{zone:'header',origins:h.origins,heights:h.heights}),footer:foot.rows.length?mergeGrid(foot.rows,foot.merges,foot.rows[0]?.length||1,{zone:'footer',origins:foot.origins,heights:{...sheet.footerHeights,...o.footerHeights}}):sheet.kind==='reference'?'':defaultFoot,title:variables(o.title??sheet.printTitle??'{{project}} · {{sheet}}'+(group.name?' · {{group}}':''),project,sheet,group.name),signature:variables(o.signature??sheet.layout.signature,project,sheet,group.name)};
 }
 function html(project,sheets=project.template.sheets){const plans=sheets.filter(s=>!s.deletedAt).map(s=>plan(project,s));let configIndex=0;const configs=[],pages=[];
  for(const p of plans){const s=p.sheet,l=s.layout,configIds=new Map();for(const group of groups(project,s)){
    const id=String(configIndex++),base=pageParts(project,s,group),overrides={};for(const key of Object.keys(s.printPages||{}))if(key.startsWith(encodeURIComponent(group.name)+':'))overrides[key]=pageParts(project,s,group,key);
    configs.push(`<template data-fwp-config="${id}" data-value="${esc(JSON.stringify({base,overrides,footerRepeat:l.footerRepeat||'group-end',headerRepeat:l.headerRepeat||'each-page'}))}"></template>`);configIds.set(group.name,id);
   }
   const groupIndices=new Map();
   for(const page of p.pages){const gi=groupIndices.get(page.group)||0;groupIndices.set(page.group,gi+1);const key=pageKey(page.group,gi),group={name:page.group,rows:page.groupRows},parts=pageParts(project,s,group,key);
    let body=page.rows.map((e,r)=>`<tr data-zone="body" data-entry-id="${esc(e.id)}" style="height:${Number(s.rowHeights?.[e.id]||l.rowHeight)}mm">${p.columns.map(c=>`<td style="text-align:${l.alignment&&l.alignment!=='auto'?l.alignment:c.type==='money'?'right':'center'}">${esc(c.key==='_sequence'?page.first+r+1:M.value(e,c.key,s))}</td>`).join('')}</tr>`).join('');
    if(s.kind==='reference'){const positions=new Map(page.rows.filter(e=>Number.isInteger(e.sourceRow)).map((e,i)=>[e.sourceRow,i])),columns=new Map(p.columns.map((c,i)=>[c.sourceColumn??i,i]));const merges=(s.sourceMerges||[]).flatMap(m=>{const rs=[...positions].filter(([r])=>r>=m.s.r&&r<=m.e.r).map(([,i])=>i),cs=[...columns].filter(([c])=>c>=m.s.c&&c<=m.e.c).map(([,i])=>i);return rs.length&&cs.length?[{s:{r:Math.min(...rs),c:Math.min(...cs)},e:{r:Math.max(...rs),c:Math.max(...cs)}}]:[];});body=mergeGrid(page.rows.map(e=>p.columns.map(c=>M.value(e,c.key,s))),merges,p.columns.length,{zone:'body',entries:page.rows,heights:page.rows.map(e=>s.rowHeights?.[e.id]||l.rowHeight)});}
    const footer=page.groupLast||l.footerRepeat==='each-page';
    pages.push(`<section data-sheet-id="${esc(s.id)}" data-group="${esc(page.group)}" data-config-id="${configIds.get(page.group)}" data-page-key="${esc(key)}" class="fwp-page" style="width:${p.paperWidth-0.5}mm;height:${p.paperHeight-0.5}mm;padding:${l.margin}mm;font-size:${l.fontSize}pt;font-family:${({SimSun:'SimSun,Songti SC,serif',SimHei:'SimHei,Heiti SC,sans-serif',FangSong:'FangSong,STFangsong,serif',KaiTi:'KaiTi,STKaiti,serif','sans-serif':'sans-serif'})[l.fontFamily]||'SimSun,Songti SC,serif'};--row-height:${l.rowHeight}mm;page:${l.paper}-${l.orientation}"><header><h2 data-zone="title"${l.headerRepeat==='first-page'&&gi>0?' hidden':''}>${esc(parts.title)}</h2></header><table style="text-align:${l.alignment==='auto'?'center':l.alignment||'center'}"><colgroup>${p.widths.map((w,i)=>`<col data-column="${esc(p.columns[i].key)}" style="width:${w.toFixed(3)}mm">`).join('')}</colgroup><thead>${l.headerRepeat==='first-page'&&gi>0?parts.continuedHeader:parts.header}</thead><tbody>${body}</tbody>${footer?`<tfoot>${parts.footer}</tfoot>`:''}</table>${footer&&parts.signature?`<div class="fwp-signature" data-zone="signature">${esc(parts.signature)}</div>`:''}<footer></footer></section>`);
   }
  }
  const rules=[...new Set(plans.map(p=>`@page ${p.sheet.layout.paper}-${p.sheet.layout.orientation}{size:${p.sheet.layout.paper} ${p.sheet.layout.orientation};margin:0}`))].join('');
  return {html:`<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>${rules}*{box-sizing:border-box}body{margin:0;background:#e9eef0;font-family:SimSun,'Songti SC',serif}.fwp-page{position:relative;background:white;overflow:visible;break-after:page;margin:12px auto}h2{font-size:1.2em;text-align:center;white-space:pre-wrap;margin:0 0 4mm;min-height:1em}table{font:inherit;border-collapse:collapse;table-layout:fixed;width:100%}td,th{border:0.2mm solid #222;padding:1mm;overflow-wrap:anywhere;word-break:break-word;white-space:pre-wrap;line-height:1.2}tr{height:var(--row-height)}thead{display:table-header-group;font-weight:bold}tfoot{display:table-row-group}tbody tr{break-inside:avoid}footer{position:absolute;bottom:3mm;left:0;width:100%;text-align:center;font-size:8pt}.fwp-signature{margin-top:3mm;white-space:pre-wrap;line-height:1.8}.fwp-page:last-child{break-after:auto}@media print{body{background:white}.fwp-page{margin:0}.fwp-edit-ui{display:none!important}[contenteditable]{outline:none!important;box-shadow:none!important}}</style></head><body>${configs.join('')}${pages.join('')}</body></html>`,pageCount:pages.length,plans};
 }
 // Self-contained: also executed in a sandboxed print window via function source.
 function fit(document){
  const sections=[...document.querySelectorAll('.fwp-page')],configs=new Map([...document.querySelectorAll('[data-fwp-config]')].map(n=>[n.dataset.fwpConfig,JSON.parse(n.dataset.value)]));let created=0;
  function decorate(section,index){const same=sections.filter(s=>s.dataset.configId===section.dataset.configId),gi=same.indexOf(section),key=encodeURIComponent(section.dataset.group)+':'+gi,config=configs.get(section.dataset.configId);section.dataset.pageKey=key;
   if(!config)return;const p=config.overrides[key]||config.base;section.querySelector('h2').textContent=p.title;const continuation=gi>0&&config.headerRepeat==='first-page';section.querySelector('h2').hidden=continuation;section.querySelector('thead').innerHTML=continuation?p.continuedHeader:p.header;
   const show=same.at(-1)===section||config.footerRepeat==='each-page';let foot=section.querySelector('tfoot');if(show){if(!foot){foot=document.createElement('tfoot');section.querySelector('table').appendChild(foot);}foot.innerHTML=p.footer;}else foot?.remove();
   let signature=section.querySelector('.fwp-signature');if(show&&p.signature){if(!signature){signature=document.createElement('div');signature.className='fwp-signature';signature.dataset.zone='signature';section.querySelector('table').after(signature);}signature.textContent=p.signature;}else signature?.remove();
   section.querySelector('footer').textContent=`第 ${index+1} / ${sections.length} 页`;
  }
  for(let index=0;index<sections.length;index++){
   const section=sections[index],body=section.querySelector('tbody');if(!body)continue;decorate(section,index);
   const fits=()=>{const last=section.querySelector('.fwp-signature')||section.querySelector('table');return last.getBoundingClientRect().bottom<=section.querySelector('footer').getBoundingClientRect().top-30;};
   while(!fits()&&body.rows.length>1){let next=sections[index+1];if(!next||next.dataset.configId!==section.dataset.configId){next=section.cloneNode(true);next.querySelector('tbody').innerHTML='';section.after(next);sections.splice(index+1,0,next);created++;}
    next.querySelector('tbody').prepend(body.rows[body.rows.length-1]);decorate(section,index);decorate(next,index+1);
   }
   if(!fits())throw Error('单行内容或表头超过纸张高度，请增加纸张或调整字号/行高');if(created>5000)throw Error('打印页数过多，请缩小输出范围');
  }
  sections.forEach((s,i)=>decorate(s,i));return {pageCount:sections.length,pages:sections.map(s=>({group:s.dataset.group,key:s.dataset.pageKey,rowIds:[...s.querySelector('tbody').rows].map(r=>r.dataset.entryId),groupLast:sections.filter(n=>n.dataset.configId===s.dataset.configId).at(-1)===s}))};
 }
 return {esc,dimensions,variables,pageKey,baseHeaders,projectGrid,mergeGrid,headers,continuationHeaders,groups,footerRows,pageParts,plan,html,fit};
});
