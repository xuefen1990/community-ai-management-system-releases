'use strict';

// Keep every character available for inspection without creating a screen-tall native dialog.
async function confirmMessages(messages, show) {
  let files=0;
  const sections=messages.map(({role,content})=>{
    const name=({system:'处理说明',assistant:'助理回复',user:'提问'})[role] || '消息';
    const parts=Array.isArray(content)?content:[content];
    const body=parts.map(part=>{
      if (typeof part==='string') return part;
      if (typeof part?.text==='string') return part.text;
      files++;
      return '【原始附件，内容未脱敏】';
    }).join('\n');
    return {name,body};
  });
  const pages=[];
  for (const {name,body} of sections) {
    let page='',lines=0;
    for (const ch of body) {
      if (page.length>=260 || lines>=8) { pages.push(name+'\n'+page);page='';lines=0; }
      page+=ch;
      if (ch==='\n' || ch==='\r') lines++;
    }
    if (page) pages.push(name+'\n'+page);
  }
  const latest=sections.filter(s=>s.name==='提问').at(-1)?.body || '';
  const total=sections.reduce((n,s)=>n+s.body.length,0);
  const summary=[sections.length+' 段文字，约 '+total+' 字，包含提问和处理所需的上下文。',
    files?'另有 '+files+' 个原始附件，内容未脱敏。':'',
    '提问预览\n'+latest.replace(/\s+/g,' ').slice(0,100)+(latest.length>100?'…':''),
    '可查看完整发送内容。取消后不会发送本次资料。'].filter(Boolean).join('\n\n');
  let index=-1;
  for (;;) {
    const preview=index>=0;
    const buttons=preview ? ['取消','返回概要',...(index>0?['上一页']:[]),...(index+1<pages.length?['下一页']:[])] :
      ['取消','确认发送',...(pages.length?['查看完整内容']:[])];
    const {response}=await show({type:'question',title:'在线处理确认',defaultId:0,cancelId:0,
      message:preview?'发送内容 · '+(index+1)+' / '+pages.length:'允许本次发送给在线 AI 吗？',
      detail:preview?pages[index]:summary,buttons});
    switch(buttons[response]) {
      case '确认发送': return true;
      case '查看完整内容': index=0; break;
      case '下一页': index++; break;
      case '上一页': index--; break;
      case '返回概要': index=-1; break;
      default: return false;
    }
  }
}
module.exports={confirmMessages};
