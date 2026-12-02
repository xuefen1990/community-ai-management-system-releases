// Shared, testable contracts for the editor, statistics and full-screen display.
export function mapConfiguration(settings={}) {
  let center=settings.map_center_coordinates;
  try { if(typeof center==='string')center=JSON.parse(center); } catch { center=null; }
  if(!Array.isArray(center)||center.length!==2||center.some(v=>v===null||v===''||!Number.isFinite(Number(v)))||Math.abs(Number(center[0]))>90||Math.abs(Number(center[1]))>180)center=null;
  const zoom=Number(settings.map_zoom_level);
  return {center:center?.map(Number)||null,zoom:Number.isFinite(zoom)&&zoom>=3&&zoom<=23?zoom:15,villageName:String(settings.village_name||settings.villageName||'').trim()};
}
export function mapChanges(center,zoom) {
  const config=mapConfiguration({map_center_coordinates:center,map_zoom_level:zoom});
  if(!config.center)throw Error('请先在地图上标记有效的村委会位置');
  // Deliberately do not include village name or boundary: preserve both.
  return {map_center_coordinates:JSON.stringify(config.center.map(n=>Number(n.toFixed(6)))),map_zoom_level:String(config.zoom)};
}
export async function readAllPages(request,path,{pageSize=10000}={}) {
  const items=[];let offset=0,expected=null,revision;
  for(;;){const result=await request({path:`/api/v3${path}?limit=${pageSize}&offset=${offset}`});
    if(!Array.isArray(result?.items))throw Error('业务数据返回格式不正确');
    if(expected===null){expected=Number(result.total??result.items.length);revision=result.revision;}
    else if(expected!==Number(result.total??expected)||revision!=null&&result.revision!==revision)throw Error('统计期间资料已变动，请刷新后重试');
    items.push(...result.items);offset+=result.items.length;
    if(offset>=expected)break;
    if(!result.items.length)throw Error('业务数据读取不完整，请刷新重试');
  }
  return items;
}

export function statisticsGroupGraph(profile, groups, selection) {
  const counts = new Map((profile.groupList || []).map(group => [group.name, group.households]));
  const visible = selection.length ? groups.filter(group => selection.includes(group.name)) : groups;
  const hub = { id:'hub_root', type:'hub', x:0, y:0, radius:28, color:'#059669',
    title:'全居网格', line1:'全居', line2:'在籍户', desc:`全居在籍 ${profile.totalLegalHouseholds ?? profile.householdCount ?? 0} 户` };
  const innerCount = visible.length > 11 ? Math.ceil(visible.length / 3) : 0;
  const nodes = visible.map((group, index) => {
    const inner = index < innerCount;
    const count = Number(counts.get(group.name) || 0);
    const angle = visible.length === 1 ? 0 : Math.PI * 2 * (inner ? index / innerCount : (index - innerCount + 0.5) / (visible.length - innerCount)) - Math.PI / 2;
    const rx = inner ? 112 : visible.length > 11 ? 248 : 160;
    return { id:`g_${group.id}`, type:'group', groupName:group.name, x:Math.cos(angle) * rx, y:Math.sin(angle) * (inner ? 63 : 104),
      radius:22, color:'#10b981', title:group.name, line1:group.name.length > 4 ? `${group.name.slice(0,3)}…` : group.name,
      line2:`${count}户`, desc:`在籍 ${count} 户` };
  });
  const flowStride = Math.max(1,Math.ceil(nodes.length/8));
  return { nodes:[hub, ...nodes], links:nodes.map((node,index) => ({ source:hub.id, target:node.id, color:'#10b981', width:1.6,
    particles:selection.length!==1&&index%flowStride===0?[{progress:(index*.17)%1,speed:.007}]:[],
  })) };
}

const householdNumber = person => String(person.householdNo || person.household_no || '').trim();
const householdId = person => String(person.householdId || person.household_id || '').trim();
const normalizedHouseholdKey = value => value.replace(/^0+/, '') || value;

export function statisticsGroupHouseholds(people = []) {
  const households = new Map();
  for (const person of people) {
    const householdNo = householdNumber(person);
    // Use the same household key as the group total in the statistics rollup.
    const key = normalizedHouseholdKey(householdNo || householdId(person) || String(person.id || '').trim());
    if (!key) continue;
    const row = households.get(key) || { key, householdNo, householdId:householdId(person), personId:person.id, headName:'', memberCount:0 };
    row.memberCount++;
    if (person.isHouseholdHead || ['户主','本人'].includes(person.relationToHead || person.relation_to_head)) {
      row.headName = person.name;
      row.personId = person.id;
      row.householdId = householdId(person) || row.householdId;
    }
    households.set(key, row);
  }
  return [...households.values()].sort((a,b)=>a.householdNo.localeCompare(b.householdNo,'zh-CN',{numeric:true}));
}

export function statisticsDrilldownSlots(width, height, limit = 14) {
  const outerX = Math.max(0, width / 2 - 32), ry = Math.max(0, height / 2 - 30);
  for (let count = Math.min(limit, 14); count > 0; count--) {
    const rx = count <= 2 ? Math.min(110, outerX) : outerX;
    for (const phase of [0, Math.PI / 2, Math.PI / count]) {
      const slots = Array.from({ length:count }, (_, index) => {
        const angle = phase + index * 2 * Math.PI / count;
        return { x:rx * Math.cos(angle), y:ry * Math.sin(angle) };
      });
      // Leave space between the 44 px circles and the slightly larger center node.
      if (slots.every(({x,y}, index) => Math.hypot(x,y) >= 60 &&
        slots.slice(0,index).every(slot => Math.hypot(x-slot.x,y-slot.y) >= 53))) return slots;
    }
  }
  return [];
}

export function statisticsDrilldownLayout(width, height, count) {
  if (count <= 14) {
    const slots = statisticsDrilldownSlots(width, height, count);
    if (slots.length === count) return {width,height,slots};
  }

  // Space the circles on hexagonal rings so large groups keep the same node size.
  const directions = [[-1,1],[-1,0],[0,-1],[1,-1],[1,0],[0,1]];
  const spacing = 62;
  const slots = [];
  let maxX = 0, maxY = 0;
  for (let radius = 1; slots.length < count; radius++) {
    const ring = [];
    let q = radius, r = 0;
    for (const [dq,dr] of directions) {
      for (let step = 0; step < radius; step++) {
        ring.push({x:spacing*(q+r/2),y:spacing*Math.sqrt(3)/2*r});
        q += dq;
        r += dr;
      }
    }
    const visible = Math.min(count-slots.length,ring.length);
    for (let index = 0; index < visible; index++) {
      const slot = ring[Math.floor(index*ring.length/visible)];
      maxX = Math.max(maxX,Math.abs(slot.x));
      maxY = Math.max(maxY,Math.abs(slot.y));
      slots.push(slot);
    }
  }
  return {width:Math.max(width,maxX*2+64),height:Math.max(height,maxY*2+60),slots};
}

export function escapeStatisticsText(value) {
  const entities = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, character => entities[character]);
}

export function financeSummary(records,year='all',groups=globalThis.CommunityFinanceChartGroups) {
  const rows=records.filter(row=>{
    const date=String(row.recordDate||row.record_date||row.date||''),type=row.recordType||row.type;
    const d=new Date(`${date}T12:00:00`);
    return /^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(d.getTime())&&d.toLocaleDateString('sv-SE')===date&&['income','expense'].includes(type)&&(year==='all'||date.startsWith(`${year}-`));
  }).map(row=>({...row,recordDate:row.recordDate||row.record_date||row.date,recordType:row.recordType||row.type,amountCents:Number.isSafeInteger(row.amountCents)?row.amountCents:Math.round(Number(row.amount||0)*100)})).filter(row=>Number.isSafeInteger(row.amountCents)&&row.amountCents>=0);
  const total=type=>rows.filter(r=>r.recordType===type).reduce((n,r)=>n+r.amountCents,0);
  const income=total('income'),expense=total('expense');
  if(![income,expense,income-expense].every(Number.isSafeInteger))throw Error('累计金额超出可计算范围');
  const categories=type=>{if(groups){const report=groups.statisticsReport({financeRecords:rows});return groups.chartCategories(report,{type,mode:'auto'}).parts.map(r=>({name:r.category,value:r.amountCents/100,count:r.count,percent:(type==='income'?income:expense)>0?r.amountCents/(type==='income'?income:expense)*100:0}));}const amounts=new Map();for(const r of rows.filter(r=>r.recordType===type)){const k=r.category||'未分类';amounts.set(k,(amounts.get(k)||0)+r.amountCents);}return [...amounts].map(([name,amount])=>({name,value:amount/100}));};
  return {records:rows,incomeTotal:income/100,expenseTotal:expense/100,balance:(income-expense)/100,incomeCategories:categories('income'),expenseCategories:categories('expense')};
}
