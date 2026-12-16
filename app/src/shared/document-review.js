'use strict';
(function(root,build){
  const api=build();
  if(typeof module==='object' && module.exports) module.exports=api;
  else root.DocumentReview=api;
})(globalThis,()=>{
  const genres=['费用请示','工作报告','合同协议','通知公告','工作总结','会议纪要','情况说明','实施方案','物业公示','交流发言','验收单','询价单'];
  function classify(text) {
    if(/合同|协议/.test(text)&&!/(合同|协议).{0,14}(请示|报告|通知|说明|总结|纪要)/.test(text)) return 'contract';
    return 'report';
  }
  function clarify(text,kind) {
    const questions=[];
    if(kind==='contract'){
      if(!/甲方|乙方|双方|与.+签/.test(text)) questions.push('合同双方分别是谁');
      if(!/金额|元|单价|计价|价款/.test(text)) questions.push('金额或计价方式是什么');
      if(!/期限|有效期|至|个月|年内/.test(text)) questions.push('履行期限如何约定');
    }else if(/费用|经费|拨付|报销|维修款/.test(text)&&/申请|报告|请示|拨付/.test(text)){
      if(!/已完成|已完工|已实施|验收|尚未|拟实施|计划|预算|拟申请|已发生|已支付/.test(text)) questions.push('事项已完成，还是准备实施');
      if(!/物业承担|社区承担|村集体承担|由.{1,18}(支付|列支|承担)|资金来源/.test(text)) questions.push('费用由谁承担');
      if(!/报送|报给|街道办|人民政府|主送/.test(text)) questions.push('报送给哪个单位');
    }
    return questions;
  }
  const placeholder=/【[^】]*(?:待补|待填|待核|待确定|待确认|请补|请填)[^】]*】|(?:待补充|请补充|待填写|待核实|待确认)|_{3,}/;
  function review(content,kind,fields={},references=[]){
    const text=String(content||'').trim(),issues=[];
    const issue=(label,target,block=false)=>issues.push({label,target,block});
    if(!text) issue('请先填写正文','',true);
    const missing=text.match(placeholder);
    if(missing) issue('仍有未填写的内容',missing[0],true);
    const dates=text.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})日/g);
    for(const [full,y,m,d] of dates){
      const dt=new Date(+y,+m-1,+d);
      if(dt.getMonth()!==+m-1||dt.getDate()!==+d)issue('日期无效，请核对 '+full,full,true);
    }
    if(/(?:，，|。。|、、|的的|了了)/.test(text))issue('检查重复用字或标点',text.match(/，，|。。|、、|的的|了了/)[0]);
    if(kind==='contract'){
      for(const [label,pattern] of [['甲乙双方',/甲方[\s\S]*乙方|乙方[\s\S]*甲方/],['价款或计价方式',/元|价款|计价|费用|无偿/],['期限',/期限|有效期|起至|自.+至/],['付款方式',/付款|支付|结算/],['违约责任',/违约/],['争议解决',/争议|仲裁|诉讼/]]){
        if(!pattern.test(text))issue('请核对合同是否写明'+label,'');
      }
    }
    const totals=input=>[...input.matchAll(/(?:总金额|总价款|总计|合计|共计|合同金额|申请拨付金额)[：:为\s]*(?:人民币)?\s*([0-9,，]+(?:\.\d{1,2})?)\s*(万元|元)/g)].map(([raw,n,unit])=>({raw,cents:Math.round(Number(n.replace(/[,，]/g,''))*(unit==='万元'?1000000:100))}));
    const amounts=totals(text);
    const distinct=items=>new Set(items.map(item=>item.cents));
    if(distinct(amounts).size>1)issue('正文出现不同合计金额，请核实对应范围',amounts[0].raw);
    const sources=references.filter(r=>r.type==='material'&&r.mode!=='style').flatMap(r=>totals(String(r.text||'')));
    if(amounts.length && sources.length && distinct(sources).size===1 && distinct(amounts).size===1 && amounts[0].cents!==sources[0].cents)
      issue('正文与材料合计不同，请核对 '+sources[0].raw,amounts[0].raw);
    if(kind==='contract'&&fields.amount&&!placeholder.test(fields.amount)&&!text.includes(fields.amount))issue('请核对事项金额与正文是否一致','');
    return issues;
  }
  return {genres,classify,clarify,review};
});
