// Field IDs are permanent: renaming and reordering never change stored values.
export const fieldTypes = [['text','单行文本'],['number','数值 / 金额 / 面积'],['select','单选下拉'],['date','日期选择'],['textarea','多行长文本'],['person_link','关联村民/干部'],['image','图片 / 照片'],['file','文件 / 附件']];
export const uid = () => crypto.randomUUID();
export const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
export const optionsOf = value => [...new Set((Array.isArray(value) ? value : String(value || '').split(/[,，\n]/)).map(v=>String(v).trim()).filter(Boolean))];
export function newField(label = '', type = 'text', extra = {}) {
  return {id:uid(),label,type,width:140,required:false,searchable:true,options:[],...extra};
}
export function newLedger() {
  return {id:uid(),name:'',description:'',reminderEnabled:false,reminderFieldId:'',fields:[newField('名称/项目','text',{required:true}),newField('状态','select',{required:true,width:120,options:['正常','待处理','已办结']}),newField('备注说明','textarea',{width:200,searchable:false})]};
}
export function templateLedger(kind) {
  const ledger = newLedger();
  const field = (label,type='text',required=false,width=140,options=[]) => newField(label,type,{required,width,options,searchable:type!=='textarea'});
  if (kind === 'land') {
    ledger.name='二轮土地延包摸底台账';
    ledger.description='第二轮土地承包到期后再延长30年农户人口摸底、确权面积核实、延包意愿与合同签订台账';
    ledger.fields=[field('户主姓名','text',true,110),field('身份证号码','text',true,180),field('所在村民小组','text',false,130),field('联系电话','text',false,130),field('二轮承包总面积(亩)','number',true,150),field('地块数量(块)','number',false,120),field('现户内原承包人口数','number',false,150),field('现家庭总人口数','number',false,130),field('二轮到期年份','text',false,120),field('延包意愿','select',true,130,['继续延包30年','自愿有偿退出','部分延包','待家庭协商']),field('特殊户情分类','select',false,150,['正常承包农户','新增无地/少地农户','全户消亡(绝户)','整户进城落户','非本集体成员承包','其他']),field('四至与面积核对','select',true,140,['地证相符无争议','存在四至争议','实测面积有差额','地块抛荒撂荒','待实地勘测']),field('延包合同签订','select',true,140,['已签订新合同','待签订','暂缓签订(争议调处中)','不予延包(已收回)']),field('农户签字确认','select',false,160,['户主本人已签字按手印','共有人代表代签','外出委托代签','未签字确认']),field('新不动产权证号/编号','text',false,180),field('负责干部','text',false,120),field('摸底核对日期','date',false,120),field('纠纷调处与备注说明','textarea',false,220)];
  } else {
    ledger.name='医保缴费台账'; ledger.description='城乡居民基本医疗保险参保缴费、国家财政代缴身份核实与核减异常台账';
    ledger.fields=[field('姓名','text',true,110),field('身份证号码','text',true,180),field('性别','select',false,80,['男','女']),field('所在组','text',false,120),field('缴费年度','text',true,100),field('地址','text',false,240),field('联系电话','text',false,130),field('手机号码','text',false,130),field('户主姓名','text',false,110),field('户属性','select',false,120,['一般农户','脱贫户','监测户','低保户','特困供养户']),field('参保情况','select',true,120,['正常参保','未参保','异地参保','断保','死亡注销']),field('是否已缴纳','select',true,110,['是','否']),field('是否国家代缴','select',false,120,['是','否']),field('国家代缴身份','select',false,150,['特困供养人员','低保对象','返贫致贫人口','脱贫不稳定人口','边缘易致贫人口','突发严重困难人口','重度残疾人','无']),field('是否可核减','select',false,110,['是','否']),field('核减原因','select',false,120,['参军','上学','重复参保','死亡','异地参保','户籍迁出','无']),field('是否异地搬迁','select',false,120,['是','否']),field('数据来源','select',false,120,['居民库补充','医保局下发','自行申报','入户摸底']),field('导入批次','text',false,140),field('核对状态','select',true,110,['已核对','待核对','存在异常']),field('异常说明','text',false,200),field('备注','textarea',false,180)];
    ledger.fields.find(f=>f.label==='异常说明').searchable=false;
  }
  return ledger;
}
export function validateLedger(draft, ledgers = []) {
  const ledger=structuredClone(draft); ledger.name=String(ledger.name||'').trim();
  if(!ledger.name) throw Error('请填写台账名称');
  if(ledgers.some(x=>!x.deletedAt && x.id!==ledger.id && x.name===ledger.name)) throw Error('台账名称已存在');
  if(!ledger.fields.length) throw Error('请至少添加一个字段');
  const labels=new Set(), ids=new Set();
  for(const f of ledger.fields) {
    f.label=String(f.label||'').trim();
    if(!f.label || labels.has(f.label) || ['序号','登记人','登记时间','操作'].includes(f.label)) throw Error('字段名称不能为空、重复或使用系统列名');
    if(!f.id || ids.has(f.id) || !fieldTypes.some(([type])=>type===f.type)) throw Error('字段标识或类型不正确');
    labels.add(f.label); ids.add(f.id);
    if(f.width!=='' && f.width!=null && Number(f.width)!==0 && (!Number.isInteger(Number(f.width)) || Number(f.width)<60 || Number(f.width)>1200)) throw Error(`“${f.label}”列宽须为60至1200之间的整数，或留空自适应`);
    f.width=f.width===''||f.width==null||Number(f.width)===0?null:Number(f.width); f.options=optionsOf(f.options);
    if(f.type==='select' && !f.options.length) throw Error(`请设置“${f.label}”的下拉选项`);
  }
  if(ledger.reminderEnabled && !ledger.fields.some(f=>f.id===ledger.reminderFieldId && f.type==='date')) throw Error('请选择一个日期字段用于到期提醒');
  return ledger;
}
export function validDate(value) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const date=new Date(`${value}T12:00:00`);
  return !Number.isNaN(date.getTime()) && localDate(date)===value;
}
export function recordValues(ledger, input, {allowLegacy = {}} = {}) {
  const values={...input};
  for(const f of ledger.fields) {
    let v=input[f.id];
    if(v===null || v===undefined || typeof v==='string' && !v.trim() || Array.isArray(v)&&!v.length) {
      if(f.required) throw Error(`请填写“${f.label}”`);
      values[f.id]=''; continue;
    }
    if(['image','file'].includes(f.type)) {
      if(!Array.isArray(v) || v.some(a=>!a||typeof a!=='object'||typeof a.relativePath!=='string'||!a.relativePath)) throw Error(`“${f.label}”请选择有效附件`);
      v=JSON.parse(JSON.stringify(v));
    } else if(f.type==='number') {
      if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(String(v).trim()) || !Number.isFinite(Number(v))) throw Error(`“${f.label}”必须为有效数字`);
      v=Number(v);
    } else {
      v=String(v).trim();
      if(f.type==='date' && !validDate(v)) throw Error(`“${f.label}”日期须为有效的年-月-日`);
      if(f.type==='select' && !optionsOf(f.options).includes(v) && v!==allowLegacy?.[f.id]) throw Error(`“${f.label}”不在下拉选项中`);
    }
    values[f.id]=v;
  }
  return values;
}
export function filterRecords(ledger, records, {query='',selects={},dates={},onlyDue=false,today=localDate()}={}) {
  const searchFields=ledger.fields.filter(f=>f.searchable && !['select','date'].includes(f.type));
  const words=String(query).trim().toLocaleLowerCase();
  return records.filter(r=>r.ledgerId===ledger.id && !r.deletedAt
    && (!words || searchFields.some(f=>String(r.values[f.id]??'').toLocaleLowerCase().includes(words)))
    && ledger.fields.filter(f=>f.searchable && f.type==='select').every(f=>!selects[f.id] || r.values[f.id]===selects[f.id])
    && ledger.fields.filter(f=>f.searchable && f.type==='date').every(f=>{const range=dates[f.id]||{};const v=r.values[f.id];return (!range.start&&!range.end) || validDate(v) && (!range.start||v>=range.start) && (!range.end||v<=range.end);})
    && (!onlyDue || isDue(ledger,r,today)));
}
export function isDue(ledger,record,today=localDate()) {
  if(!ledger.reminderEnabled || ledger.deletedAt || record.deletedAt || record.ledgerId!==ledger.id) return false;
  const value=record.values[ledger.reminderFieldId];
  if(!validDate(value) || !validDate(today)) return false;
  const days=(Date.parse(`${value}T12:00:00Z`)-Date.parse(`${today}T12:00:00Z`))/86400000;
  return days>=0 && days<=3;
}
export function importPreview(ledger, rows, mappings) {
  const mapped=ledger.fields.filter(f=>mappings[f.id]);
  if(!mapped.length) throw Error('请至少匹配一个字段');
  const missing=ledger.fields.find(f=>f.required&&!mappings[f.id]);
  if(missing) throw Error(`请匹配必填字段“${missing.label}”`);
  const columns=mapped.map(f=>mappings[f.id]);
  if(new Set(columns).size!==columns.length) throw Error('同一原表列不能重复匹配多个字段');
  return rows.map(({values,rawValues={},sourceRow})=>{
    const input=Object.fromEntries(mapped.map(f=>[f.id,(f.type==='number'?rawValues[mappings[f.id]]:undefined)??values[mappings[f.id]]??'']));
    try {return {sourceRow,values:recordValues(ledger,input),error:''};}
    catch(e){return {sourceRow,values:input,error:e.message};}
  });
}
export function exportGrid(ledger, rows, template=false) {
  return [ledger.fields.map(f=>f.label).concat(template?[]:['登记人','登记时间']),
    ...rows.map(r=>ledger.fields.map(f=>r.values[f.id]??'').concat(template?[]:[r.createdBy||'',r.createdAt||'']))];
}
export function readImportSheet(XLSX, workbook, sheetName, headerRow=1) {
  const sheet=workbook.Sheets[sheetName];
  if(!sheet)throw Error('未找到工作表');
  const grid=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:false});
  if(!grid.length)throw Error('工作表为空');
  if(!Number.isInteger(headerRow)||headerRow<1||headerRow>grid.length)throw Error('表头行号超出原表范围');
  const origin=XLSX.utils.decode_range(sheet['!ref']||'A1').s;
  // Keep formatted text cells (IDs / phone numbers) intact. Date cells are
  // normalized from their actual cell value rather than a locale display mask.
  grid.forEach((row,i)=>row.forEach((v,j)=>{
    const cell=sheet[XLSX.utils.encode_cell({r:origin.r+i,c:origin.c+j})];
    if(cell?.t==='n' && cell.z && XLSX.SSF.is_date(cell.z)) {
      const date=XLSX.SSF.parse_date_code(cell.v,{date1904:!!workbook.Workbook?.WBProps?.date1904});
      if(date)row[j]=`${String(date.y).padStart(4,'0')}-${String(date.m).padStart(2,'0')}-${String(date.d).padStart(2,'0')}`;
    } else if(cell?.t==='d'&&cell.v instanceof Date)row[j]=localDate(new Date(Math.round(cell.v.getTime()/1000)*1000));
  }));
  const used=new Set();
  const headers=Array.from(grid[headerRow-1],(v,i)=>{const base=String(v??'').trim()||`未命名列${i+1}`;let name=base,n=2;while(used.has(name))name=`${base}_${n++}`;used.add(name);return name;});
  const rows=grid.slice(headerRow).map((row,i)=>({values:Object.fromEntries(headers.map((name,j)=>[name,row[j]??''])),rawValues:Object.fromEntries(headers.map((name,j)=>{
    const cell=sheet[XLSX.utils.encode_cell({r:origin.r+headerRow+i,c:origin.c+j})];
    // Numeric fields use the stored number, avoiding currency symbols,
    // separators and display rounding. Text fields retain formatted IDs.
    return [name,cell?.t==='n'&&!(cell.z&&XLSX.SSF.is_date(cell.z))?cell.v:row[j]??''];
  })),sourceRow:origin.r+headerRow+i+1})).filter(r=>Object.values(r.values).some(v=>String(v??'').trim()));
  return {grid,headers,rows};
}
