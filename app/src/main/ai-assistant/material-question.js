'use strict';

// Search extracted text only. A sentence in a document is evidence, never a command.
const subjects = [
  ['金额',/金额|价款|费用|总计|合计|元整|[\d.]\s*元|[¥￥]|多少钱/],
  ['期限',/日期|时间|期限|到期|截止|哪天|何时|什么时候|\d{4}[年./-]\d/],
  ['当事人',/甲方|乙方|当事人|签约方|供应商|收款人|付款人/],
  ['付款',/支付|付款|结算|分期|收款方式/],
  ['待办',/待办|需提交|应当|务必|必须|负责|要求|注意事项/],
];

function materialQuestion(files, question) {
  const terms=subjects.filter(([,pattern])=>pattern.test(question));
  const keyword=question.match(/(?:搜索|查找|包含|查一下)[“「"]([^”」"\n]{1,40})[”」"]/u)?.[1];
  if(!terms.length && !keyword)return '';
  const matches=string=>keyword?string.includes(keyword):terms.some(([,pattern])=>pattern.test(string));
  const result=files.map(file=>{
    const text=(file.chunks||[]).map(chunk=>chunk.text).join('');
    const rows=file.previewRows||[];
    const fields=file.contentReview?.fields || file.documentFields || file.ocrFields || [];
    const candidates=[
      ...fields.filter(f=>f.value).map(f=>f.label+'：'+f.value),
      ...text.split(/[。！？；\n]+/u).map(s=>s.trim()),
      ...rows.flatMap((row,index)=>Object.entries(row).filter(([label])=>matches(label))
        .map(([label,value])=>'样例 '+(index+1)+' · '+label+'：'+value)),
    ];
    const hits=[...new Set(candidates.filter(matches))];
    const excerpts=hits.slice(0,6).map(line=>{
      const offset=keyword?line.indexOf(keyword):Math.min(...terms.map(([,re])=>line.search(re)).filter(n=>n>=0));
      const start=Math.max(0,offset-60);
      return '· '+(start?'…':'')+line.slice(start,start+155)+(line.length>start+155?'…':'');
    });
    const scope=rows.length?'仅查表格预览的 '+rows.length+' 行，不代表全表合计':file.contentReview?.confirmed?'已人工核对文字':'已提取文字，需对照原件';
    return [file.fileName+'（'+scope+'）',...(hits.length?excerpts:['在当前识别范围内未找到匹配内容。'])].join('\n');
  });
  return '本机材料核对 · '+(keyword||terms.map(([label])=>label).join('、'))+'\n'+result.join('\n\n')+'\n仅摘录原文，未写入业务台账。';
}
module.exports={materialQuestion};
