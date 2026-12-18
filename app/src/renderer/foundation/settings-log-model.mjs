const domains = {settings:'系统设置', personnel:'人员档案', finance:'财务', land:'土地', work:'工作事项', party:'党员管理', archive:'电子档案', funds:'资金发放'};
const clean=value=>typeof value==='string'||typeof value==='number'
  ? String(value).replace(/(?:api[_ -]?key|token|password|密钥|密码)\s*[:：=].*/gi,'[已隐藏]').replace(/\d{11,}[Xx]?/g,'[已隐藏]').slice(0,160) : '';
export const localDay = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
export function presentLog(row) {
  const date=new Date(row.createdAt || row.occurredAt || row.time);
  const day=Number.isFinite(date.getTime())?localDay(date):'';
  const operator=clean(row.operator || row.actor?.userId || row.userId);
  const action=clean(row.action) || '操作';
  const settings=row.domain==='settings' || row.source==='settings-center';
  // Legacy payloads can include entire records. Only display known, safe fields.
  const detail=row.source==='settings-center' && ['单位名称','单位水印','归档命名','工作模式','大屏中心位置','地图缩放级别'].includes(action)
    ? (clean(row.before)||'未设置')+' → '+(clean(row.after)||'未设置') : '—';
  return { day, time:day?day+' '+date.toTimeString().slice(0,8):'—', operator:operator||'—',
    domain:settings?'系统设置':Object.hasOwn(domains,row.domain)?domains[row.domain]:clean(row.domain)||'其他',action,detail,settings };
}
export function matchesLog(row, filter) {
  if (filter.settings && !row.settings) return false;
  if (filter.start && row.day<filter.start || filter.end && (!row.day || row.day>filter.end))return false;
  if (['operator','domain','action'].some(key=>filter[key] && filter[key]!==row[key]))return false;
  if (filter.quick==='today' && row.day!==localDay(new Date())) return false;
  if (filter.quick==='exports' && !/导出|export/i.test(row.action))return false;
  if (filter.quick==='changes' && !row.settings && !/增|删|改|更新|保存|导入|update|create|delete|import/i.test(row.action)) return false;
  return [row.operator,row.domain,row.action,row.detail].join(' ').toLowerCase().includes((filter.keyword||'').trim().toLowerCase());
}
export const csvCell=value=>'"'+String(value).replace(/^([\s]*[=+@-])/,"'$1").replace(/"/g,'""')+'"';
