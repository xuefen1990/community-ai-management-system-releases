'use strict';

const pad = n => String(n).padStart(2, '0');
const dayKey = (y,m,d) => [y,pad(m),pad(d)].join('-');
const lastDay = (y,m) => new Date(Date.UTC(y,m,0)).getUTCDate();
const invalid = { error:'请明确一个有效的起止日期、月份、季度或年度，暂未统计。' };

function resolvePeriod(message, now, defaultYear) {
  const s = message.normalize('NFKC').replace(/\s/g,'')
    .replace(/(十一|十二|[一二三四五六七八九十])月/g,(_,part)=>String(['','一','二','三','四','五','六','七','八','九','十','十一','十二'].indexOf(part))+'月');
  const local = new Date(now.getTime()+8*3600000);
  const todayYear=local.getUTCFullYear(), todayMonth=local.getUTCMonth()+1, todayDay=local.getUTCDate();
  const years = [...s.matchAll(/(?:19|20)\d{2}(?=年|[-/.]|\D|$)|去年|前年|今年|本年|明年/g)]
    .filter(m=>!/[0-9]/.test(s[m.index-1]||'') && !/^(?:室|栋|号楼|元)/.test(s.slice(m.index+4)))
    .map(m=>Number(m[0]) || todayYear+({去年:-1,前年:-2,明年:1}[m[0]]||0));
  let year = years[0] || Number(defaultYear);
  const range = (m1,m2,d1=1,d2=lastDay(year,m2),label) => {
    if (!(year && m1>=1 && m1<=m2 && m2<=12 && d1>=1 && d2>=1 && d1<=lastDay(year,m1) && d2<=lastDay(year,m2))) return invalid;
    const start = dayKey(year,m1,d1), end = dayKey(year,m2,d2);
    if (end<start) return invalid;
    return {year,start,end,label:label || (start===end?start:start+' 至 '+end),annual:m1===1&&m2===12&&d1===1&&d2===31};
  };
  if (years.some(y=>y!==year) || /周|星期|多月|最近|近\d|截至|以前|以来|之前|之后|同比|环比|上季|本季|近三|近两/.test(s)) return invalid;
  const relative = s.match(/上个?月|本月|这个?月|当月|今天|昨天|今日/g);
  if (relative) {
    if (relative.length!==1 || years.length || /\d月|季度/.test(s)) return invalid;
    const date = new Date(Date.UTC(todayYear,todayMonth-1-(relative[0][0]==='上'?1:0),relative[0].includes('月')?1:todayDay-(relative[0]==='昨天'?1:0)));
    year=date.getUTCFullYear();
    const m=date.getUTCMonth()+1;
    return relative[0].includes('月') ? range(m,m,1,undefined,year+' 年 '+m+' 月') : range(m,m,date.getUTCDate(),date.getUTCDate());
  }
  if (!year) return /月|季|半年/.test(s)?invalid:null;
  const dates = [...s.matchAll(/(?:\d{4}[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)|(\d{1,2})月(\d{1,2})(?:日|号(?!楼)))/g)];
  const quarters = s.match(/第?([一二三四1-4])季度|[上下]半年/g);
  const months = [...s.matchAll(/(\d{1,2})月|(?:19|20)\d{2}[-/.](\d{1,2})(?!\d)/g)];
  if (quarters) {
    if (quarters.length!==1 || months.length) return invalid;
    if (quarters[0].includes('半年')) return quarters[0][0]==='上'?range(1,6):range(7,12);
    const q=quarters[0].replace(/第|季度/g,'');
    const end=(Number(q)||'一二三四'.indexOf(q)+1)*3;
    return range(end-2,end);
  }
  if (/季度|[一二三四五六七八九十]月/.test(s)) return invalid;
  const span = matches => matches.length===2 && /^(?:至|到|[-~—])(?:\d{4}年)?$/.test(s.slice(matches[0].index+matches[0][0].length,matches[1].index));
  if (dates.length) {
    if (months.length!==dates.length || (dates.length>1 && !span(dates))) return invalid;
    const last=dates.at(-1);
    const first=dates[0];
    return range(+(first[1]||first[3]),+(last[1]||last[3]),+(first[2]||first[4]),+(last[2]||last[4]));
  }
  if (months.length) {
    if (months.length>1 && !span(months) || /\d月\d+(?![0-9栋幢室号])|月[至到~-]\d+日/.test(s)) return invalid;
    const from = +(months[0][1]||months[0][2]), last=months.at(-1);
    return range(from,+(last[1]||last[2]),1,undefined,months.length===1?year+' 年 '+from+' 月':undefined);
  }
  if (/月|季度|日(?!常)|半年/.test(s) || years.length>1) return invalid;
  return range(1,12,1,31,year+' 年');
}

function inPeriod(date,period) {
  const match=String(date).match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?!\d)/);
  if (!match) return false;
  const key=dayKey(+match[1],+match[2],+match[3]);
  return key>=period.start && key<=period.end && +match[3]>0 && +match[2]>0 && +match[3]<=lastDay(+match[1],+match[2]);
}
module.exports={resolvePeriod,inPeriod};
