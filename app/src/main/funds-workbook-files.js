'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const XLSX=require('xlsx'),Zip=require('pizzip'),M=require('../shared/funds-workbook-model'),Print=require('../shared/funds-workbook-print');
const {revision}=require('./foundation-data-model');
const safe=v=>String(v||'年度发放表').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').slice(0,90);
const xml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function parseWorkbook(bytes,fileName){
 const fingerprint=crypto.createHash('sha256').update(bytes).digest('hex');
 const wb=XLSX.read(bytes,{type:'buffer',cellStyles:true,cellDates:false});let total=0;
 const sheets=wb.SheetNames.map((name,index)=>{
  const ws=wb.Sheets[name],grid=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:false}),sheetId=`source-${fingerprint.slice(0,12)}-${index}`;
  if(grid.length>50000)throw Error('单个工作表超过50000行，请拆分后导入');
  const header=grid.findIndex(row=>row.some(v=>M.infer(v)==='name')&&row.filter(v=>M.infer(v)).length>=2),firstHeader=Math.max(0,header),seed=grid[firstHeader]||[];
  const nameColumn=seed.findIndex(v=>M.infer(v)==='name');
  const firstPerson=header<0?-1:grid.findIndex((row,r)=>r>header&&M.text(row[nameColumn])&&!M.nonDataRow(row));
  const rowIndex=firstPerson>header?firstPerson-1:firstHeader;
  const meaningfulWidth=grid.reduce((max,row)=>Math.max(max,row.reduce((last,v,c)=>M.text(v)?c+1:last,0)),1);
  const mergeWidth=(ws['!merges']||[]).filter(m=>m.s.r>=firstHeader&&m.e.r<=rowIndex).reduce((n,m)=>Math.max(n,m.e.c+1),1);
  const width=Math.max(meaningfulWidth,mergeWidth);if(width>100)throw Error('工作表有效列超过100列，请清理格式空列');
  const headers=Array.from({length:width},(_,c)=>grid.slice(firstHeader,rowIndex+1).map(row=>M.text(row[c])).filter(Boolean).at(-1)||'');
  const mapping={},used=new Set();
  for(let c=0;c<width;c++){const key=grid.slice(firstHeader,rowIndex+1).map(row=>M.infer(row[c])).find(k=>k&&!used.has(k));mapping[c]=key||`custom_${fingerprint.slice(0,8)}_${index}_${c}`;used.add(mapping[c]);}
  const rows=[],excluded=[],controls=[];let groupContext='',rowStart=rowIndex+2;
  for(const cells of grid.slice(0,rowIndex+1))groupContext=M.sectionGroup(cells)||groupContext;const firstGroup=groupContext;
  for(let r=rowIndex+1;r<grid.length;r++){
   const cells=grid[r],group=M.sectionGroup(cells);if(group){groupContext=group;rowStart=r+2;}
   const first=M.text(cells.find(v=>M.text(v)));
   if(/^(合计|总计|小计)/.test(first)){const control={groupContext,row:r+1,rowStart};for(const [column,key]of Object.entries(mapping)){try{if(key==='amount'&&!M.blank(cells[column]))control.amountCents=M.cents(cells[column]);if(key==='quantity'&&!M.blank(cells[column]))control.quantityScaled=M.decimal(cells[column],1000000);}catch{}}if(control.amountCents!==undefined||control.quantityScaled!==undefined){controls.push(control);rowStart=r+2;}}
   if(M.nonDataRow(cells)){excluded.push({row:r+1,reason:'空白、汇总、表头或说明行'});continue;}
   if(nameColumn<0||!M.text(cells[nameColumn])){excluded.push({row:r+1,reason:'未识别到人员姓名，请检查字段对应'});continue;}
   rows.push({row:r+1,cells,groupContext});
  }
  total+=rows.length;
  const columns=Array.from({length:width},(_,c)=>{const cells=rows.map(r=>r.cells[c]).filter(v=>!M.blank(v)),numeric=cells.length>0&&M.sumNumbers(cells)!==null,label=headers[c]||(cells.length&&!numeric?'备注':`字段${c+1}`);return M.column({key:mapping[c],label,sourceLabel:label,type:M.fields.find(f=>f.key===mapping[c])?.type||(numeric?'number':'text'),visible:!!headers[c]||cells.length>0||!rows.length,width:Number(ws['!cols']?.[c]?.wch)||14,sourceColumn:c});});
  const independentRows=grid.slice(rowIndex+1).map((cells,i)=>({id:`reference-${sheetId}-${i}`,sourceRow:rowIndex+1+i,values:Object.fromEntries(columns.map((c,j)=>[c.key,cells[j]??''])),amountCents:(()=>{try{return Object.values(mapping).includes('amount')?M.cents(cells[Number(Object.keys(mapping).find(k=>mapping[k]==='amount'))]||0):0;}catch{return 0;}})(),attempts:[],sources:[]}));
  const tail=rows.length?grid.slice(rows.at(-1).row):[],headerRows=grid.slice(0,rowIndex+1).map(row=>row.slice(0,width).map(v=>firstGroup&&typeof v==='string'?Print.variables(v,{},{sourceFirstGroup:firstGroup,name},'{{group}}',true):v));
  for(const c of columns)if(!headers[c.sourceColumn]&&rows.some(r=>!M.blank(r.cells[c.sourceColumn]))){headerRows[firstHeader][c.sourceColumn]=c.label;}
  const headerMerges=(ws['!merges']||[]).filter(m=>m.e.r<=rowIndex).map(m=>structuredClone(m));
  for(let r=0;r<firstHeader;r++)if(headerRows[r].filter(v=>M.text(v)).length===1){const m=headerMerges.find(m=>m.s.r===r&&m.e.r===r&&m.s.c===0);if(m)m.e.c=width-1;}
  return {id:sheetId,name,grid,mapping,headerRow:rowIndex+1,rows,excluded,definition:M.sheet({id:sheetId,name,kind:rows.length?'detail':'reference',independentRows:rows.length?[]:independentRows,sourceMerges:ws['!merges']||[],filter:{sourceSheetId:rows.length?sheetId:''},columns,headerRows,sourceFirstGroup:firstGroup,footerRows:tail,footerMerges:(ws['!merges']||[]).filter(m=>rows.length&&m.s.r>=rows.at(-1).row).map(m=>({s:{r:m.s.r-rows.at(-1).row,c:m.s.c},e:{r:m.e.r-rows.at(-1).row,c:m.e.c}})),headerMerges,controls,sourceSheetName:name,sourceHeaderRow:rowIndex,sourceBodyEnd:rows.length?rows.at(-1).row:grid.length,layout:{orientation:width>7?'landscape':'portrait',rowHeight:8,fontSize:10,groupBy:firstGroup?'sourceGroup':'',signature:tail.some(row=>row.some(v=>M.text(v)))||!rows.length?'':'制表人：　　　　　审核人：　　　　　单位（盖章）：'}})};
 });
 return {fileName,fingerprint,sheets,total};
}
function cellXml(row,col,value,style,numeric=false){const ref=XLSX.utils.encode_cell({r:row,c:col}),attr=style===undefined?'':` s="${style}"`;if(numeric&&!M.blank(value)&&Number.isFinite(Number(value)))return `<c r="${ref}"${attr}><v>${Number(value)}</v></c>`;return `<c r="${ref}"${attr} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;}
function printableSheetXml(original,project,sheet,pageDescriptors){
 const cols=sheet.columns.filter(c=>c.visible!==false),styles=new Map();
 for(const r of original.matchAll(/<row\b[^>]*\br="(\d+)"[^>]*>[\s\S]*?<\/row>/g)){const map=[];for(const c of r[0].matchAll(/<c\b([^>]*)/g)){const ref=/\br="([A-Z]+)\d+"/.exec(c[1])?.[1];if(ref)map[XLSX.utils.decode_col(ref)]=/\bs="(\d+)"/.exec(c[1])?.[1]||'0';}styles.set(Number(r[1])-1,map);}
 const sample=styles.get((sheet.sourceHeaderRow||0)+1)||[],rows=[],merges=[],breaks=[],allRows=Print.plan(project,sheet).rows,byId=new Map(allRows.map(e=>[e.id,e]));let position=0,sequence=0;
 const groups=new Map(Print.groups(project,sheet).map(g=>[g.name,g.rows])),groupPages=new Map();
 const planned=pageDescriptors||Print.plan(project,sheet).pages.map((page,index,pages)=>({group:page.group,key:Print.pageKey(page.group,pages.slice(0,index).filter(p=>p.group===page.group).length),rowIds:page.rows.map(e=>e.id),groupLast:page.groupLast}));
 const append=(values,styleRow=[],types=[],height=sheet.layout.rowHeight)=>{rows.push(`<row r="${position+1}" ht="${height*72/25.4}" customHeight="1">${cols.map((c,i)=>cellXml(position,i,values[i]??'',styleRow[c.sourceColumn??i]||'0',types[i])).join('')}</row>`);position++;};
 const appendGrid=(grid,styleAt,types=[],heights={})=>{const start=position;grid.rows.forEach((values,i)=>append(values,styles.get(styleAt+i)||sample,types,Number(heights[i]||sheet.layout.rowHeight)));for(const m of grid.merges)if(m.s.r<grid.rows.length&&m.e.r>=m.s.r)merges.push({s:{r:start+m.s.r,c:m.s.c},e:{r:start+m.e.r,c:m.e.c}});};
 for(const page of planned){
  if(position)breaks.push(position);const gi=groupPages.get(page.group)||0;groupPages.set(page.group,gi+1);const continuation=gi>0&&sheet.layout.headerRepeat==='first-page',parts=Print.pageParts(project,sheet,{name:page.group,rows:groups.get(page.group)||[]},page.key);if(!continuation){append([parts.title],sample,[],10);merges.push({s:{r:position-1,c:0},e:{r:position-1,c:cols.length-1}});}const head=continuation?Print.continuationHeaders(sheet,page.group,page.key,project):Print.headers(sheet,page.group,page.key,project),override=sheet.printPages?.[page.key]||{},pageRows=page.rowIds.map(id=>byId.get(id)).filter(Boolean);
  appendGrid(head,0,[],head.heights);
  const referencePositions=new Map();
  for(const e of pageRows){if(Number.isInteger(e.sourceRow))referencePositions.set(e.sourceRow,position);append(cols.map(c=>c.key==='_sequence'?sequence+1:M.value(e,c.key,sheet)),sheet.kind==='reference'?styles.get(e.sourceRow)||sample:sample,cols.map(c=>c.type==='money'||c.type==='number'),Number(sheet.rowHeights?.[e.id]||sheet.layout.rowHeight));sequence++;}
  if(sheet.kind==='reference')for(const m of sheet.sourceMerges||[]){const rs=[...referencePositions].filter(([r])=>r>=m.s.r&&r<=m.e.r).map(([,i])=>i),cs=cols.map((c,i)=>({c:c.sourceColumn??i,i})).filter(({c})=>c>=m.s.c&&c<=m.e.c).map(({i})=>i);if(rs.length&&cs.length)merges.push({s:{r:Math.min(...rs),c:Math.min(...cs)},e:{r:Math.max(...rs),c:Math.max(...cs)}});}
  if(page.groupLast||sheet.layout.footerRepeat==='each-page'){
   const groupRows=groups.get(page.group)||pageRows,foot=Print.footerRows(project,sheet,groupRows,page.key,page.group);
   if(foot.length)appendGrid(Print.projectGrid(sheet,foot,sheet.footerMerges||[]),sheet.sourceBodyEnd||0,cols.map(c=>c.type==='money'||c.type==='number'),{...sheet.footerHeights,...override.footerHeights});
   else if(sheet.kind!=='reference'){append([`共 ${groupRows.length} 条　应发合计：${M.money(groupRows.reduce((sum,e)=>sum+e.amountCents,0))} 元`],sample);merges.push({s:{r:position-1,c:0},e:{r:position-1,c:cols.length-1}});}
   const signature=Print.variables(override.signature??sheet.layout.signature,project,sheet,page.group);
   if(signature){append([signature],sample,[],12);merges.push({s:{r:position-1,c:0},e:{r:position-1,c:cols.length-1}});}
  }
 }
 const margin=(sheet.layout.margin/25.4).toFixed(4),views=original.match(/<sheetViews\b[\s\S]*?<\/sheetViews>/)?.[0]||'';
 return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${XLSX.utils.encode_cell({r:Math.max(0,position-1),c:cols.length-1})}"/>${views}<cols>${cols.map((c,i)=>`<col min="${i+1}" max="${i+1}" width="${Math.max(0.5,(Print.plan(project,sheet).widths[i]*96/25.4-5)/7).toFixed(3)}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData>${merges.length?`<mergeCells count="${merges.length}">${merges.map(m=>`<mergeCell ref="${XLSX.utils.encode_range(m)}"/>`).join('')}</mergeCells>`:''}<pageMargins left="${margin}" right="${margin}" top="${margin}" bottom="${margin}" header="0.15" footer="0.15"/><pageSetup paperSize="${sheet.layout.paper==='A3'?8:9}" orientation="${sheet.layout.orientation}" fitToWidth="1" fitToHeight="0"/>${breaks.length?`<rowBreaks count="${breaks.length}" manualBreakCount="${breaks.length}">${breaks.map(r=>`<brk id="${r}" max="16383" man="1"/>`).join('')}</rowBreaks>`:''}<headerFooter><oddFooter>&amp;C第 &amp;P / &amp;N 页</oddFooter></headerFooter></worksheet>`;
}
function formatBodyStyles(zip,sheets){let styles=zip.file('xl/styles.xml').asText();const fonts=/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(styles),xfs=/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);if(!fonts||!xfs)return;const fontRows=[...fonts[1].matchAll(/<font(?:\s[^>]*)?>[\s\S]*?<\/font>/g)].map(m=>m[0]),xfRows=[...xfs[1].matchAll(/<xf\b[^>]*(?:\/>|>[\s\S]*?<\/xf>)/g)].map(m=>m[0]),cache=new Map();
 for(const [i,sheet]of sheets.entries()){const file=`xl/worksheets/sheet${i+1}.xml`,cols=sheet.columns.filter(c=>c.visible!==false);const fontId=fontRows.length;fontRows.push(`<font><sz val="${sheet.layout.fontSize}"/><name val="${({SimSun:'宋体',SimHei:'黑体',FangSong:'仿宋',KaiTi:'楷体','sans-serif':'Arial'})[sheet.layout.fontFamily]||'宋体'}"/><charset val="134"/></font>`);
  const xmlValue=zip.file(file).asText().replace(/<c\b([^>]*?)>/g,(whole,attributes)=>{const r=/\br="([A-Z]+)(\d+)"/.exec(attributes);if(!r||false)return whole;const col=XLSX.utils.decode_col(r[1]),styleId=Number(/\bs="(\d+)"/.exec(attributes)?.[1]||0),money=cols[col]?.type==='money',key=`${styleId}|${fontId}|${money}`;if(!cache.has(key)){let xf=xfRows[styleId]||xfRows[0];xf=xf.replace(/fontId="\d+"/,`fontId="${fontId}"`).replace(/applyFont="[01]"/,'');if(money)xf=xf.replace(/numFmtId="\d+"/,'numFmtId="2"');xf=xf.replace('<xf ','<xf applyFont="1" ');if(xf.includes('<alignment'))xf=xf.replace(/<alignment\b[^>]*\/?\s*>/,`<alignment horizontal="${sheet.layout.alignment&&sheet.layout.alignment!=='auto'?sheet.layout.alignment:money?'right':'center'}" vertical="center" wrapText="1"/>`);else xf=xf.replace(/\/>$/,`><alignment horizontal="${sheet.layout.alignment&&sheet.layout.alignment!=='auto'?sheet.layout.alignment:money?'right':'center'}" vertical="center" wrapText="1"/></xf>`);cache.set(key,xfRows.length);xfRows.push(xf);}const next=attributes.replace(/\bs="\d+"/,'');return `<c${next} s="${cache.get(key)}">`;});zip.file(file,xmlValue);
 }
 styles=styles.replace(fonts[0],`<fonts count="${fontRows.length}">${fontRows.join('')}</fonts>`).replace(xfs[0],`<cellXfs count="${xfRows.length}">${xfRows.join('')}</cellXfs>`);zip.file('xl/styles.xml',styles);
}

class FundsWorkbookFiles{
 constructor({userDataPath,dialog,store,BrowserWindow,authorize=async()=>{}}){Object.assign(this,{dialog,store,BrowserWindow,authorize});this.userDataPath=userDataPath;}
 get directory(){return path.join(this.store?.dataDirectory||this.userDataPath,'funds-workbook-sources');}
 async sourcePath(project,refId){
  if(!/^([a-f0-9]{64})\.(xlsx|xls)$/.test(refId||''))throw Error('原表来源不正确');
  const ref=project.imports?.find(i=>i.fileRef?.id===refId)?.fileRef;if(!ref)throw Error('原表来源不存在');
  const base=await fs.realpath(this.store?.dataDirectory||this.userDataPath);
  for(const candidate of [path.join(this.directory,refId),ref.filePath].filter(Boolean)){
   try{const resolved=await fs.realpath(candidate);if(!resolved.startsWith(base+path.sep))continue;const bytes=await fs.readFile(resolved);if(crypto.createHash('sha256').update(bytes).digest('hex')!==refId.split('.')[0])continue;return resolved;}catch(error){if(!['ENOENT','ENOTDIR'].includes(error.code))throw error;}
  }
  throw Error('原表文件缺失或摘要不符，请从完整备份恢复后重试');
 }
 async select(){const result=await this.dialog.showOpenDialog({title:'选择发放工作簿或银行回单',properties:['openFile'],filters:[{name:'Excel 工作簿',extensions:['xlsx','xls']}]});if(result.canceled)return {ok:false,canceled:true};return {ok:true,workbook:await this.read(result.filePaths[0])};}
 async read(file){const bytes=await fs.readFile(file);if(bytes.length>25*1024*1024)throw Error('原表超过25MB，请先拆分');const book=parseWorkbook(bytes,path.basename(file));await fs.mkdir(this.directory,{recursive:true});const extension=path.extname(file).toLowerCase();if(!['.xlsx','.xls'].includes(extension))throw Error('请选择Excel工作簿');const ref=book.fingerprint+extension;await fs.writeFile(path.join(this.directory,ref),bytes,{flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e;});book.fileRef={id:ref,fileName:book.fileName};book.sheets.forEach(s=>s.definition.sourceFileRef=ref);return book;}
 async recordPrinted(project, sheet, root, workspace) {
  await this.authorize();
  if (root !== this.directory) throw Error('工作区已切换');
  if (workspace && (await this.store.getWorkspaceStatus()).workspaceKey !== workspace.workspaceKey) throw Error('工作区已切换');
  const body = { action:'record-print', id:project.id, baseRevision:project.revision, sheetId:sheet.id };
  if (workspace?.authenticated) body.workspaceContext = { accountId:workspace.accountId, ownerId:workspace.ownerId };
  const forwarded = await this.store.requestFundsWorkbookBusiness?.({ path:'/api/v3/funds-workbooks', method:'PATCH', body });
  if (forwarded) {
   if (!forwarded.ok) throw Error(forwarded.error?.message || '打印记录未保存');
   return forwarded.data.printRecord;
  }
  const { recordWorkbookPrint } = require('./funds-workbook-service');
  const saved = await this.store.update(async db => {
   if (root !== this.directory) throw Error('工作区已切换');
   if (workspace && (await this.store.getWorkspaceStatus()).workspaceKey !== workspace.workspaceKey) throw Error('工作区已切换');
   return recordWorkbookPrint(db, body, new Date().toISOString(), crypto.randomUUID());
  });
  return saved.result;
 }
 async deliver(db,p,kind,root,pdf=false){
  const D=require('../shared/funds-delivery');
  if(!Object.hasOwn(D.labels,kind))throw Error('未知材料');
  const check=database=>{
    const current=database.fundsWorkbookProjects?.find(row=>row.id===p.id);
    if(root!==this.directory||!current||current.deletedAt||current.revision!==p.revision)throw Error('项目已变化，请重新预览');
    if(['bank','feedback','retry'].includes(kind)){
      const plan=require('./funds-workbook-service').peoplePlan(current,database);
      const pending=new Set(current.entries.filter(e=>e.amountCents>M.paid(e)).map(e=>e.id));
      if(plan.some(r=>pending.has(r.entryId)&&(r.status!=='merge'||r.bankBlock)))throw Error('待发人员账户存在差异，请先核对档案及银行卡');
    }
  };
  check(db);
  const build=key=>{
    const sheet=D.material(p,key);
    const ws=XLSX.utils.aoa_to_sheet([sheet.headers,...sheet.rows]);
    ws['!cols']=sheet.headers.map(h=>({wch:h.includes('编号')?40:h.includes('号')?24:18}));
    const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,ws,sheet.title);
    return XLSX.write(book,{bookType:'xlsx',type:'buffer'});
  };
  if(pdf&&(!['sign','public'].includes(kind)||!p.snapshots.length))throw Error('请先完成报送确认，再输出公示或签领 PDF');
  const archive=kind==='archive',extension=archive?'zip':pdf?'pdf':'xlsx';
  const title=D.labels[kind];
  const target=await this.dialog.showSaveDialog({title:'导出'+title,defaultPath:(kind==='public'?p.year+'年资金发放':safe(p.name))+'-'+title+'.'+extension,filters:[{name:title,extensions:[extension]}]});
  if(target.canceled)return {ok:false,canceled:true};
  await this.authorize();check(await this.store.read());
  let output;
  if(archive){
    const zip=new Zip();
    for(const k of D.archiveKinds)zip.file(D.labels[k]+'.xlsx',build(k));
    zip.file('归档说明.txt',[p.name,p.id,'项目版本 '+p.revision,'报送版本 '+p.snapshots.length,
      ...p.imports.map(i=>'来源 '+i.fileName),...p.audit.map(a=>a.at+' '+a.action+(a.receiptName?' '+a.receiptName:''))].join('\n'));
    output=zip.generate({type:'nodebuffer',compression:'DEFLATE'});
  }else if(pdf){
    output=await require('./funds-material-pdf').renderMaterialPdf(this.BrowserWindow,p,kind);
    await this.authorize();check(await this.store.read());
  }else output=build(kind);
  await fs.writeFile(target.filePath,output,{mode:0o600});
  return {ok:true,file:{path:target.filePath}};
 }
 async export({id,baseRevision,sheetIds,format='xlsx',printerName,material,materialPdf}){
  const root=this.directory,workspace=format==='print'?await this.store.getWorkspaceStatus?.():null;
  const db=await this.store.read(),p=db.fundsWorkbookProjects?.find(p=>p.id===id);
  if(!p||p.deletedAt||p.revision!==baseRevision)throw Error('项目已变化，请刷新后导出');
  if(format==='material')return this.deliver(db,p,material,root,materialPdf===true);
  const sheets=p.template.sheets.filter(s=>!s.deletedAt&&(!sheetIds?.length||sheetIds.includes(s.id)));
  if(!sheets.length)throw Error('请选择工作表');if(format==='xlsx')return this.excel(p,sheets);
  if(!['pdf','print'].includes(format))throw Error('输出格式不正确');
  if(format==='print'&&sheets.length!==1)throw Error('直接打印请先选择一张工作表');
  const target=format==='pdf'?await this.dialog.showSaveDialog({title:'导出 PDF',defaultPath:safe(p.name)+'.pdf',filters:[{name:'PDF',extensions:['pdf']}]}):null;
  if(target?.canceled)return {ok:false,canceled:true};
  const win=new this.BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
  try{
   const prepared=[];const temporary=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'community-funds-print-'));win.__fundsTemporary=temporary;let fileIndex=0;const loadHtml=async html=>{const file=path.join(temporary,String(fileIndex++)+'.html');await fs.writeFile(file,html,{mode:0o600});await win.loadFile(file);};for(const sheet of sheets){const rendered=Print.html(p,[sheet]),[width,height]=Print.dimensions(sheet);win.setContentSize(Math.ceil(width*96/25.4),Math.ceil(height*96/25.4));
    await loadHtml(rendered.html);await win.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');
    const actual=await win.webContents.executeJavaScript('('+Print.fit.toString()+')(document)');
    prepared.push({sheet,html:'<!doctype html>'+await win.webContents.executeJavaScript('document.documentElement.outerHTML'),count:actual.pageCount});
   }
   const pageCount=prepared.reduce((n,s)=>n+s.count,0);let offset=0;const {PDFDocument}=require('pdf-lib'),merged=await PDFDocument.create();
   for(const item of prepared){const options={pageSize:item.sheet.layout.paper,landscape:item.sheet.layout.orientation==='landscape',printBackground:true,preferCSSPageSize:true,margins:{top:0,bottom:0,left:0,right:0}};
    const [width,height]=Print.dimensions(item.sheet);win.setContentSize(Math.ceil(width*96/25.4),Math.ceil(height*96/25.4));await loadHtml(item.html);await win.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');
    await win.webContents.executeJavaScript(`document.querySelectorAll('.fwp-page footer').forEach((f,i)=>f.textContent='第 '+(i+1+${offset})+' / ${pageCount} 页')`);
    await this.authorize();if(root!==this.directory||workspace&&(await this.store.getWorkspaceStatus()).workspaceKey!==workspace.workspaceKey)throw Error('工作区已切换，已停止输出');
    if(format==='print'){
     await new Promise((resolve,reject)=>win.webContents.print({silent:false,deviceName:printerName||undefined,pageSize:options.pageSize,landscape:options.landscape,printBackground:true,margins:{marginType:'none'}},(success,reason)=>success?resolve():reject(Error(reason||'打印取消'))));
     try { return { ok:true,pageCount,printRecord:await this.recordPrinted(p,item.sheet,root,workspace) }; }
     catch { return { ok:true,pageCount,warning:'打印已提交，但打印记录未保存。请刷新项目核对。' }; }
    }
    const part=await PDFDocument.load(await win.webContents.printToPDF(options));if(part.getPageCount()!==item.count)throw Error(`${item.sheet.name}：预览${item.count}页、实际${part.getPageCount()}页，请检查纸张排版`);for(const page of await merged.copyPages(part,part.getPageIndices()))merged.addPage(page);offset+=item.count;
   }
   await this.authorize();if(root!==this.directory)throw Error('工作区已切换，已停止导出');await fs.writeFile(target.filePath,await merged.save());return {ok:true,file:{path:target.filePath},pageCount:merged.getPageCount()};
  }finally{win.destroy();if(win.__fundsTemporary)await fs.rm(win.__fundsTemporary,{recursive:true,force:true});}
 }
 async pageDescriptors(p,sheets){
  if(!this.BrowserWindow)return new Map();
  const temporary=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'community-funds-xlsx-')),win=new this.BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}}),result=new Map();
  try{for(const [i,s]of sheets.entries()){const file=path.join(temporary,i+'.html'),[w,h]=Print.dimensions(s);await fs.writeFile(file,Print.html(p,[s]).html,{mode:0o600});win.setContentSize(Math.ceil(w*96/25.4),Math.ceil(h*96/25.4));await win.loadFile(file);await win.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');const fitted=await win.webContents.executeJavaScript('('+Print.fit.toString()+')(document)');result.set(s.id,fitted.pages);}return result;}finally{win.destroy();await fs.rm(temporary,{recursive:true,force:true});}
 }
 async excel(p,sheets){const root=this.directory,descriptors=await this.pageDescriptors(p,sheets);await this.authorize();if(root!==this.directory)throw Error('工作区已切换，已停止导出');const wb=XLSX.utils.book_new(),used=new Set();for(const s of sheets){let name=s.name.replace(/[\\/?*\[\]:]/g,'').slice(0,26)||'工作表';const base=name;let n=1;while(used.has(name))name=base+(n++);used.add(name);XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([s.columns.filter(c=>c.visible!==false).map(c=>c.label)]),name);}const zip=new Zip(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}));
 for(const [i,s]of sheets.entries()){const file=`xl/worksheets/sheet${i+1}.xml`;let original=zip.file(file).asText();if(s.sourceFileRef&&/^[a-f0-9]{64}\.xlsx$/.test(s.sourceFileRef)){const sourceBytes=await fs.readFile(await this.sourcePath(p,s.sourceFileRef)),source=new Zip(sourceBytes);const sourceIndex=s.sourceSheetName?XLSX.read(sourceBytes,{type:'buffer',bookSheets:true}).SheetNames.indexOf(s.sourceSheetName):-1;
 // A fresh workbook gets its own shared-string table; convert original string cells to inline text.
 if(sourceIndex>=0){original=source.file(`xl/worksheets/sheet${sourceIndex+1}.xml`).asText();const shared=source.file('xl/sharedStrings.xml')?.asText()||'',strings=[...shared.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m=>[...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t=>t[1]).join(''));original=original.replace(/<c\b([^>]*?)t="s"([^>]*)>\s*<v>(\d+)<\/v>\s*<\/c>/g,(_m,a,b,v)=>`<c${a}t="inlineStr"${b}><is><t>${strings[Number(v)]||''}</t></is></c>`);if(source.file('xl/styles.xml'))zip.file('xl/styles.xml',source.file('xl/styles.xml').asText());}}
 const xmlOut=printableSheetXml(original,p,s,descriptors.get(s.id));zip.file(file,xmlOut);}
 formatBodyStyles(zip,sheets);
 // Each planned page already contains its own (possibly overridden) header.
 const workbookXml=zip.file('xl/workbook.xml').asText().replace(/<definedNames>[\s\S]*?<\/definedNames>/,'');zip.file('xl/workbook.xml',workbookXml);
 const target=await this.dialog.showSaveDialog({title:'导出整套 Excel',defaultPath:safe(p.name)+'.xlsx',filters:[{name:'Excel 工作簿',extensions:['xlsx']}]});if(target.canceled)return {ok:false,canceled:true};await this.authorize();if(root!==this.directory)throw Error('工作区已切换，已停止导出');await fs.writeFile(target.filePath,zip.generate({type:'nodebuffer',compression:'DEFLATE'}));return {ok:true,file:{path:target.filePath},sheets:sheets.length};}
}
module.exports={FundsWorkbookFiles,parseWorkbook,printableSheetXml};
