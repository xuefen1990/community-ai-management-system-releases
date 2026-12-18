import { createElementVNode as h, ref, onMounted, router } from './vendor/assets/foundation-runtime.mjs';
import { presentLog, matchesLog, csvCell, localDay } from './settings-log-model.mjs';

const headings=['操作时间','操作人','业务模块','操作动作','变更摘要'];
const cells=row=>[row.time,row.operator,row.domain,row.action,row.detail];
function download(rows) {
  const csv=[headings,...rows.map(cells)].map(row=>row.map(csvCell).join(',')).join('\r\n');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  link.download='操作日志-'+localDay(new Date())+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
export const SettingsLogs = {setup(){
  const data=ref([]),filter=ref({}),page=ref(1),busy=ref(false),error=ref(''),total=ref(0);
  const limit=20;
  const change=(key,value)=>{filter.value[key]=value;page.value=1;};
  const load=async()=>{
    if(busy.value)return;
    busy.value=true;error.value='';data.value=[];page.value=1;
    try{
      const result=await window.api.businessRequest({path:'/api/v3/audit-logs?includeSettings=1&limit=2000'});
      if(!result?.ok)throw Error(result?.error?.message||'读取操作日志失败');
      data.value=result.data.items.map(presentLog);
      total.value=result.data.total;
    }catch(err){error.value=err.message;}
    finally{busy.value=false;}
  };
  onMounted(load);
  const btn=(name,click,disabled=false,active=false)=>h('button',{type:'button',class:active?'btn btn-primary':'btn btn-outline',onClick:click,disabled},name);
  const field=(type,key,label)=>h('label',{},[label,h('input',{type,value:filter.value[key]||'',onInput:e=>change(key,e.target.value)})]);
  const select=(key,label)=>h('select',{'aria-label':label,value:filter.value[key]||'',onChange:e=>change(key,e.target.value)},[
    h('option',{value:''},'全部'+label),...[...new Set(data.value.map(row=>row[key]))].map(value=>h('option',{value},value))]);
  return ()=>{
    const f=filter.value,invalid=f.start&&f.end&&f.start>f.end;
    const rows=data.value.filter(row=>matchesLog(row,f)),pages=Math.max(1,Math.ceil(rows.length/limit));
    return h('section',{class:'cfg-section'},[
      h('div',{class:'cfg-line'},[h('h3',{},'操作日志'),
        window.CommunityWorkModeUi?.sectionVisible?.('ai-assistant-records')?btn('AI 操作记录',()=>router.push('/assistant-records')):null,
        btn(busy.value?'读取中…':'刷新日志',load,busy.value),btn('导出筛选结果',()=>download(rows),!rows.length)]),
      h('div',{class:'cfg-filter'},[['','全部'],['today','今日操作'],['changes','数据变更'],['exports','数据导出']].map(([id,label])=>
        btn(label,()=>change('quick',id),false,(f.quick||'')===id))),
      h('div',{class:'cfg-filter'},[
        field('date','start','开始日期'),field('date','end','结束日期'),field('search','keyword','关键词'),
        select('operator','操作人'),select('domain','业务模块'),select('action','操作动作'),
        h('label',{},[h('input',{type:'checkbox',checked:!!f.settings,onChange:e=>change('settings',e.target.checked)}),'仅看设置变更']),
        btn('重置筛选',()=>{filter.value={};page.value=1;})]),
      invalid||error.value?h('p',{role:'alert'},error.value||'结束日期不能早于开始日期'):null,
      total.value>data.value.length?h('p',{},'仅在最近 2000 条记录中筛选和导出。'):null,
      h('div',{class:'cfg-log-wrap'},[h('table',{},[
        h('thead',{},[h('tr',{},headings.map(name=>h('th',{},name)))]),
        h('tbody',{},rows.slice((page.value-1)*limit,page.value*limit).map(row=>h('tr',{},cells(row).map(value=>h('td',{},value))))),
      ])]),
      !busy.value&&!rows.length&&!error.value&&!invalid?h('p',{},'暂无符合条件的操作日志'):null,
      h('div',{class:'cfg-line'},[h('span',{},`共 ${rows.length} 条 · 第 ${page.value} / ${pages} 页`),btn('上一页',()=>page.value--,page.value<=1),btn('下一页',()=>page.value++,page.value>=pages)]),
    ]);
  };
}};
