'use strict';
const {esc}=require('../shared/funds-workbook-print');
const {material}=require('../shared/funds-delivery');
const {PDFDocument}=require('pdf-lib');

function printable(project,kind){
  if(!['sign','public'].includes(kind)||!project.snapshots.length)throw Error('仅已确认的签领表和公示表可导出 PDF');
  const {headers,rows,title}=material(project,kind);
  if(!rows.length)throw Error('没有可导出的记录');
  const sign=kind==='sign',widths=sign?[7,15,14,15,15,18,16]:[12,30,29,29];
  const count=Math.ceil(rows.length/20);
  const pages=Array.from({length:count},(_,i)=>{
    const page=rows.slice(i*20,i*20+20);
    const label=sign?project.name:project.year+' 年'+(require('../shared/funds-workbook-model').categories.find(c=>c[0]===project.category)?.[1]||'资金发放');
    const table=page.map(row=>'<tr>'+row.map((v,col)=>{
      const amount=col===(sign?3:2)||!sign&&col===3;
      return '<td'+(amount?' class="amount"':'')+'>'+(amount?v.toFixed(2):esc(v))+'</td>';
    }).join('')+'</tr>').join('');
    const total=col=>(page.reduce((s,row)=>s+Math.round(row[col]*100),0)/100).toFixed(2);
    return `<section><h1>${esc(label)} · ${title}</h1>
      <header><span>共 ${rows.length} 条　金额单位：元</span><span>第 ${i+1} / ${count} 页</span></header>
      <table><colgroup>${widths.map(w=>'<col style="width:'+w+'%">').join('')}</colgroup>
      <thead><tr>${headers.map(h=>'<th>'+esc(h)+'</th>').join('')}</tr></thead><tbody>${table}</tbody></table>
      <p>本页应发合计　${total(sign?3:2)} 元${sign?'':'　　　本页净实发　'+total(3)+' 元'}</p>
      ${sign?'<footer>经办人：　　　　　　　　　复核人：　　　　　　　　　日期：</footer>':''}</section>`;
  }).join('');
  return {count,html:`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <style>@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;color:#1a2833;font:10pt "PingFang SC","Microsoft YaHei",sans-serif}
    section{padding:14mm;width:210mm;break-after:page}section:last-child{break-after:auto}
    h1{font-size:17pt;text-align:center;margin:0 0 5mm;overflow-wrap:anywhere}header{display:flex;justify-content:space-between;margin-bottom:3mm}
    table{width:100%;border-collapse:collapse;table-layout:fixed;text-align:center}th,td{border:1px solid #63727a;height:10mm;padding:1mm;overflow-wrap:anywhere}
    th{background:#e9f2ef}td.amount{text-align:right;font-variant-numeric:tabular-nums;padding-right:2mm}p{text-align:right;font-weight:bold}footer{margin-top:7mm}</style><body>${pages}</body></html>`};
}
async function renderMaterialPdf(BrowserWindow,project,kind){
  const {count,html}=printable(project,kind);
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  try{
    await win.loadURL('about:blank');
    await win.webContents.executeJavaScript('document.open();document.write('+JSON.stringify(html)+');document.close();document.fonts.ready.then(()=>true)');
    const bytes=await win.webContents.printToPDF({printBackground:true,preferCSSPageSize:true,pageSize:'A4',margins:{top:0,bottom:0,left:0,right:0}});
    if((await PDFDocument.load(bytes)).getPageCount()!==count)throw Error('内容超出预期页数，请缩短过长字段或改用 Excel');
    return bytes;
  }finally{win.destroy();}
}
module.exports={printable,renderMaterialPdf};
