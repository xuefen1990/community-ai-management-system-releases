'use strict';
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FundsWorkbookModel=api;})(typeof window==='undefined'?globalThis:window,function(){
  const text=v=>String(v??'').trim(),copy=v=>structuredClone(v),list=v=>Array.isArray(v)?v:[];
  const id=()=>globalThis.crypto.randomUUID(),now=()=>new Date().toISOString();
  const categories=[['farmland','地力保护补贴','subsidy'],['straw','秸秆还田补贴','subsidy'],['rice','水稻补贴','subsidy'],['contract','承包费发放','contract'],['salary','工资发放','salary'],['labor','杂工发放','labor'],['custom','自定义款项','custom']];
  const fields=[['name','姓名','text',['户主姓名','收款人','居民姓名','工人姓名','人员姓名']],['idCard','身份证号','text',['身份证','身份证号码']],['registeredGroup','户籍所属组','text',['户籍组']],['residentialCommunity','居住小区','text',['现居小区']],['businessGroupName','本次业务归属','text',['居民组','村民组','组别','所属组']],['phone','联系电话','text',['手机号','手机号码']],['householdPopulation','来源家庭人口','number',['家庭人口','几口人']],['quantity','计发数量','number',['应享受补贴面积（亩）','应享受补贴面积','补贴依据面积（亩）','应补面积','计发面积','亩数','面积','工日','天数','计发人口','补贴面积（亩）','天数 / 工时','工时']],['unitPrice','计发标准','money',['补贴标准（元/亩）','补贴标准','单价','每亩标准','工价','工价（元/天或小时）']],['amount','应发金额','money',['补贴金额（元）','补贴金额','金额','发放金额','实发工资（元）','应付工钱（元）']],['bankCard','银行卡号','text',['一卡通号','卡号','银行账号']],['bankName','开户行','text',['开户银行']],['workDate','用工日期','date',['工作日期']],['workItem','用工事项','text',['工作内容','用工内容']],['handler','经办人','text',['负责人']],['payMonth','工资月份','text',['发放月份']],['position','岗位','text',['职务']],['basePay','基本工资','money',['基础工资']],['extraPay','增加项','money',['补发','津贴']],['deduction','扣减项','money',['扣款']],['signature','签字','text',['户主签字（章）']],['unitKey','明细标识','text',['地块编号','地块名称','用工日期']],['remark','备注','text',['说明']]].map(([key,label,type,aliases])=>({key,label,type,aliases:[label,...aliases]}));
  const known=new Map(fields.map(f=>[f.key,f])),badKeys=new Set(['__proto__','constructor','prototype','id','personId','paymentStatus','paidCents','sources','attempts']);
  function sectionGroup(cells){const values=list(cells).filter(v=>text(v));if(values.length!==1)return '';const heading=text(values[0]).replace(/\s/g,'');return (heading.match(/(?:社区|行政村|居委会|村)([^（）()]{1,12}组)(?:[（(]|$)/u)||heading.match(/^([^（）()]{1,12}组)(?:[（(].*)?$/u))?.[1]||'';}
  function nonDataRow(cells){const first=text(list(cells).find(v=>text(v)));return !first||!!sectionGroup(cells)||/^(合计|总计|小计|制表人?|审核人?|填表人?|负责人|说明|签字|备注)(?:[：:（(\s]|$)/u.test(first)||list(cells).some(v=>['姓名','户主姓名','身份证号','身份证号码'].includes(text(v)));}
  function infer(label){if(text(label).replace(/\s/g,'')==='序号')return '_sequence';const norm=v=>text(v).replace(/[\s（）()]/gu,'');return fields.find(f=>f.aliases.some(a=>norm(a)===norm(label)))?.key||'';}
  function decimal(value,scale=100){const s=text(value).replace(/[,，￥¥元亩\s]/gu,'');if(!/^\d+(?:\.\d+)?$/.test(s))throw Error('数量和金额必须填写非负数字');const [a,b='']=s.split('.'),digits=String(scale).length-1;const n=Number(BigInt(a)*BigInt(scale)+BigInt((b+'0'.repeat(digits)).slice(0,digits)));if(!Number.isSafeInteger(n))throw Error('数值过大');return n;}
  function cents(value){const s=text(value).replace(/[,，￥¥元\s]/gu,'');if(!s)return 0;const n=decimal(s,100);return n+(Number((s.split('.')[1]||'')[2]||0)>=5?1:0);}
  const money=c=>(Number(c||0)/100).toFixed(2);
  const blank=v=>v===undefined||v===null||typeof v==='string'&&['','无','暂无','未填写','未留电话','—','-','null','undefined'].includes(v.trim());
  const card=v=>text(v).replace(/\s/g,'').toUpperCase();
  function value(entry,key,sheet){if(key==='_sequence')return '';if(key==='amount')return money(entry.amountCents);if(key==='paidAmount')return money(paid(entry));return sheet&&Object.hasOwn(entry.localValues?.[sheet.id]||{},key)?entry.localValues[sheet.id][key]:entry.values?.[key]??'';}
  function column(v={}){const key=text(v.key)||'custom_'+id();if(badKeys.has(key)||key.length>100)throw Error('字段标识不正确');return {...copy(v),key,label:text(v.label)||known.get(key)?.label||'新字段',width:Math.max(1,Math.min(500,Number(v.width)||14)),visible:v.visible!==false,type:['number','money','date','text'].includes(v.type)?v.type:known.get(key)?.type||'text',source:v.source==='local'?'local':'shared'};}
  function sheet(v={}){const columns=list(v.columns).map(column);if(!columns.some(c=>c.visible))throw Error('工作表至少保留一个显示字段');if(columns.length>100||new Set(columns.map(c=>c.key)).size!==columns.length)throw Error('工作表字段过多或重复');return {...copy(v),id:text(v.id)||id(),name:text(v.name)||'新工作表',kind:['summary','reference'].includes(v.kind)?v.kind:'detail',columns,filter:{group:text(v.filter?.group),status:text(v.filter?.status),sourceSheetId:text(v.filter?.sourceSheetId)},layout:{fontFamily:['SimSun','SimHei','FangSong','KaiTi','sans-serif'].includes(v.layout?.fontFamily)?v.layout.fontFamily:'SimSun',alignment:['left','center','right'].includes(v.layout?.alignment)?v.layout.alignment:'auto',headerRepeat:v.layout?.headerRepeat==='first-page'?'first-page':'each-page',paper:v.layout?.paper==='A3'?'A3':'A4',orientation:v.layout?.orientation==='landscape'?'landscape':'portrait',fontSize:Math.max(7,Math.min(24,Number(v.layout?.fontSize)||10)),rowHeight:Math.max(5,Math.min(40,Number(v.layout?.rowHeight)||8)),margin:Math.max(5,Math.min(25,Number(v.layout?.margin)||10)),signature:text(v.layout?.signature),rowsPerPage:Math.max(1,Math.min(100,Number(v.layout?.rowsPerPage)||25)),footerRepeat:v.layout?.footerRepeat==='each-page'?'each-page':'group-end',groupBy:['businessGroupName','registeredGroup','residentialCommunity','sourceGroup'].includes(v.layout?.groupBy)?v.layout.groupBy:''}};}
  // Quantities remain decimal text; summing binary floats leaked tails into reports.
  function sumNumbers(values) {
    let total=0n;
    for(const value of values) {
      if(blank(value))continue;
      const raw=text(value).replace(/[,，￥¥元亩\s]/gu,'');
      if(!/^-?\d+(?:\.\d+)?$/.test(raw))return null;
      const negative=raw.startsWith('-');
      const [whole,fraction='']=(negative?raw.slice(1):raw).split('.');total+=(BigInt(whole)*1000000n+BigInt((fraction+'000000').slice(0,6)))*(negative?-1n:1n);
    }
    const negative=total<0n,absolute=negative?-total:total;
    const fraction=String(absolute%1000000n).padStart(6,'0').replace(/0+$/,'');
    return (negative?'-':'')+String(absolute/1000000n)+(fraction?'.'+fraction:'');
  }
  const printKeys=['headerRows','headerMerges','headerHeights','footerRows','footerMerges','footerHeights','rowHeights','footerManual','printPages','printTitle'];
  function printSheet(current,incoming) {
    const next=copy(current);
    next.layout=sheet({...current,layout:{...current.layout,...incoming.layout}}).layout;
    next.layout.footerRepeat=incoming.layout?.footerRepeat==='each-page'?'each-page':'group-end';
    for(const key of printKeys)if(Object.hasOwn(incoming,key))next[key]=copy(incoming[key]);
    next.columns=current.columns.map(c=>{const value=list(incoming.columns).find(x=>x.key===c.key);return value?column({...c,width:value.width,visible:value.visible}):c;});
    if(!next.columns.some(c=>c.visible))throw Error('至少保留一列');
    for(const key of ['headerRows','footerRows']) {
      if(list(next[key]).length>50)throw Error('表头或表尾最多50行');
      next[key]=list(next[key]).map(row=>list(row).slice(0,100).map(v=>String(v??'').slice(0,5000)));
    }
    for(const key of ['headerHeights','footerHeights'])next[key]=list(next[key]).map(n=>Math.max(4,Math.min(80,Number(n)||next.layout.rowHeight)));
    next.rowHeights=Object.fromEntries(Object.entries(next.rowHeights||{}).slice(0,50000).map(([key,value])=>[key,Math.max(4,Math.min(80,Number(value)||next.layout.rowHeight))]));
    if(Object.keys(next.printPages||{}).length>5000)throw Error('单页设置过多');
    return next;
  }
  function profile(category) {
    const subsidy=['farmland','straw','rice'].includes(category);
    const metadata=subsidy?{rosterName:'补贴名单',description:'按户填写本次补贴面积和标准，金额自动计算',standardLabel:'统一补贴标准',unit:'household',masterName:'补贴明细表',formula:{mode:'product'},columns:['_sequence','name','businessGroupName','quantity','unitPrice','amount','phone','signature'],labels:{name:'户主姓名',businessGroupName:'所属组',quantity:'补贴面积（亩）',unitPrice:'补贴标准（元/亩）',amount:'补贴金额（元）',signature:'户主签字（章）'}}
      :category==='labor'?{rosterName:'用工明细',description:'每次用工单独登记，可按天数或工时计算工钱',standardLabel:'统一工价',unit:'work',masterName:'杂工发放明细表',formula:{mode:'product'},columns:['_sequence','name','workDate','workItem','quantity','unitPrice','amount','handler','remark'],labels:{name:'工人姓名',quantity:'天数 / 工时',unitPrice:'工价（元/天或小时）',amount:'应付工钱（元）'}}
      :category==='salary'?{rosterName:'工资名单',description:'按月份登记基本工资、增加项和扣减项，自动计算实发工资',standardLabel:'统一工资标准',unit:'person',masterName:'工资明细表',formula:{mode:'sum',addFields:['basePay','extraPay'],subtractFields:['deduction']},columns:['_sequence','name','payMonth','position','basePay','extraPay','deduction','amount','signature'],labels:{name:'人员姓名',amount:'实发工资（元）'}}
      :{rosterName:'基础名单',description:'根据本次业务设置字段和计算规则，各表共用人员资料',standardLabel:'统一计发标准',unit:category==='contract'?'household':'person',masterName:'发放主表',formula:{mode:category==='contract'?'product':'manual'},columns:['_sequence','name','idCard','businessGroupName','quantity','unitPrice','amount','bankCard'],labels:{}};
    return {...metadata,columns:metadata.columns.map(key=>column({key,label:metadata.labels[key]||(key==='_sequence'?'序号':known.get(key)?.label)}))};
  }
  function rosterColumns(t) {
    if(Array.isArray(t.rosterColumns))return t.rosterColumns.map(c=>column({...c,source:'shared'}));
    const columns=profile(t.category).columns,keys=new Set(columns.map(c=>c.key));
    // Old projects keep their source sheets and original values. Only the missing roster presentation gets defaults.
    for(const sheet of list(t.sheets))for(const c of list(sheet.columns))if(c.source!=='local'&&!keys.has(c.key)&&!known.has(c.key)&&!['count','paidAmount'].includes(c.key)){columns.push(column(c));keys.add(c.key);}
    return columns;
  }
  function entryFields(t,{visibleOnly=false}={}) {
    const roster=rosterColumns(t),all=new Map();
    for(const c of roster)if(c.key!=='_sequence'&&(!visibleOnly||c.visible))all.set(c.key,c);
    const rosterKeys=new Set(roster.map(c=>c.key));
    for(const sheet of list(t.sheets))if(sheet.kind!=='reference')for(const c of list(sheet.columns))if(c.source!=='local'&&!['_sequence','count','paidAmount'].includes(c.key)&&!rosterKeys.has(c.key)&&(!visibleOnly||c.visible))all.set(c.key,column(c));
    return [...all.values()];
  }
  function formula(v={}) {
    const mode=['product','fixed','manual','sum'].includes(v.mode)?v.mode:'manual';
    const keys=values=>[...new Set(list(values).map(text).filter(Boolean))];
    const result={mode,quantity:text(v.quantity)||'quantity',price:text(v.price)||'unitPrice',amount:text(v.amount),addFields:keys(v.addFields),subtractFields:keys(v.subtractFields)};
    const used=mode==='product'?[result.quantity,result.price]:mode==='sum'?[...result.addFields,...result.subtractFields]:[];
    if(used.length>100)throw Error('计算字段超过100个');
    if(used.some(k=>badKeys.has(k)||k==='amount'||k.length>100)||mode==='product'&&result.quantity===result.price)throw Error('计算字段不正确，请选择不同的数量和标准字段');
    if(mode==='sum'&&(!result.addFields.length||result.addFields.some(k=>result.subtractFields.includes(k))))throw Error('加减计算至少选择一个增加项，且同一字段不能同时增加和扣减');
    return result;
  }
  function template(v={}) {
    const t={...copy(v),id:text(v.id)||id(),name:text(v.name)||'自定义模板',category:categories.some(c=>c[0]===v.category)?v.category:'custom',unit:['person','household','parcel','work'].includes(v.unit)?v.unit:'person',formula:formula(v.formula),sheets:list(v.sheets).map(sheet)};
    if(v.rosterColumns!==undefined){const columns=rosterColumns(t);if(!columns.length||columns.length>100||!columns.some(c=>c.visible)||new Set(columns.map(c=>c.key)).size!==columns.length)throw Error('名单字段需保留显示列，且不能重复或超过100个');if(!columns.some(c=>c.key==='name')||!columns.some(c=>c.key==='amount'))throw Error('请保留姓名和金额字段，可选择隐藏');t.rosterColumns=columns;t.rosterName=text(v.rosterName)||profile(t.category).rosterName;}
    return t;
  }
  function validateFormula(t) {
    const f=t.formula,fields=new Map(entryFields(t).map(c=>[c.key,c]));
    const used=f.mode==='product'?[f.quantity,f.price]:f.mode==='sum'?[...f.addFields,...f.subtractFields]:[];
    for(const key of used)if(!fields.has(key)||!['number','money'].includes(fields.get(key).type))throw Error('计算引用的字段已移除或格式不是数字/金额，请先调整计算规则');
  }
  function defaults(){const base=categories.map(([key,label])=>{const p=profile(key);return template({id:'workbook-'+key,name:label,category:key,unit:p.unit,rosterName:p.rosterName,rosterColumns:p.columns,formula:p.formula,sheets:[{id:'master',name:p.masterName,columns:p.columns,layout:{orientation:'landscape',signature:'制表人：　　　　　审核人：　　　　　单位（盖章）：'}},{id:'bank',name:'银行发放表',columns:['_sequence','name','idCard','businessGroupName','bankCard','bankName','amount'].map(key=>({key,label:p.labels[key]||(key==='_sequence'?'序号':known.get(key)?.label)})),layout:{orientation:'landscape'}}]});});const salary=base.find(t=>t.category==='salary');return [...base,...[['cadre','居组干部工资'],['cleaner','保洁员工资']].map(([key,name])=>template({...copy(salary),id:'workbook-'+key,name}))];}
  function create(v={},t=defaults()[0]){const snap=template(t);for(const s of snap.sheets)if(s.headerRows)s.headerRows=s.headerRows.map(row=>row.map(cell=>String(cell??'').replaceAll('{{year}}',text(v.year))));if(!/^20\d{2}$/.test(text(v.year)))throw Error('请填写四位业务年度');return {id:text(v.id)||id(),name:text(v.name)||`${v.year}年${snap.name}`,year:text(v.year),category:snap.category,unit:snap.unit,mode:v.mode==='historical'?'historical':'new',templateId:snap.id,template:snap,entries:[],imports:[],differences:[],snapshots:[],corrections:[],recycle:[],audit:[],revision:0,status:'draft',createdAt:now(),updatedAt:now()};}
  function recalc(entry,rule){const f=formula(rule),e=copy(entry);e.values||={};
    if(f.mode==='fixed')e.amountCents=cents(f.amount);
    else if(f.mode==='sum'){
      let total=0n;for(const key of f.addFields)total+=BigInt(cents(e.values[key]));for(const key of f.subtractFields)total-=BigInt(cents(e.values[key]));
      if([...f.addFields,...f.subtractFields].every(key=>blank(e.values[key]))&&!blank(e.values.amount))total=BigInt(cents(e.values.amount));
      if(total<0n)throw Error('扣减项不能超过增加项合计');if(total>BigInt(Number.MAX_SAFE_INTEGER))throw Error('计算金额过大');e.amountCents=Number(total);
    }else if(f.mode==='product'&&!blank(e.values[f.quantity])&&!blank(e.values[f.price])){const q=decimal(e.values[f.quantity],1000000),p=cents(e.values[f.price]);const result=(BigInt(q)*BigInt(p)+500000n)/1000000n;if(result>BigInt(Number.MAX_SAFE_INTEGER))throw Error('计算金额过大');e.amountCents=Number(result);}
    else e.amountCents=cents(e.values.amount);e.values.amount=money(e.amountCents);return e;
  }
  function paid(entry){return list(entry.attempts).reduce((sum,a)=>sum+(a.status==='paid'?Number(a.amountCents||0):a.status==='returned'?-Number(a.amountCents||0):0),0);}
  function paymentStatus(e){const n=paid(e);return n>=e.amountCents&&n>0?'paid':n>0?'partial':list(e.attempts).at(-1)?.status==='returned'?'returned':list(e.attempts).at(-1)?.status==='failed'?'failed':'pending';}
  function refresh(p){p.status=p.entries.length&&p.entries.every(e=>paid(e)>=e.amountCents&&e.amountCents>0)?'completed':p.entries.some(e=>paid(e)>0)?'partial':p.snapshots.length?'confirmed':'draft';p.updatedAt=now();return p;}
  function editable(p){if(p.deletedAt)throw Error('项目已移入回收站');if(p.snapshots.length)throw Error('已确认报送，请使用更正入口，原报送版本保留');}
  function normalizeDraft(current,input){editable(current);const p=copy(current);p.name=text(input.name)||p.name;p.template=template(input.template||p.template);p.unit=p.template.unit;validateFormula(p.template);if(p.template.sheets.length<1||p.template.sheets.length>30)throw Error('项目需保留1至30张工作表');if(new Set(p.template.sheets.map(s=>s.id)).size!==p.template.sheets.length)throw Error('工作表标识重复');
    if(list(input.entries).length>50000)throw Error('项目明细超过50000条');const old=new Map(p.entries.map(e=>[e.id,e]));p.entries=list(input.entries).map(e=>{const prior=old.get(e.id);const values={...prior?.values,...copy(e.values||{})};for(const k of Object.keys(values))if(badKeys.has(k))throw Error('资料字段不正确');return recalc({...(prior||{}),id:prior?.id||text(e.id)||id(),personId:prior&&text(prior.values.name)===text(values.name)&&card(prior.values.idCard)===card(values.idCard)?prior.personId||'':'',values,localValues:copy(e.localValues||prior?.localValues||{}),sources:copy(prior?.sources||[]),attempts:copy(prior?.attempts||[])},p.template.formula);});
    if(new Set(p.entries.map(e=>e.id)).size!==p.entries.length)throw Error('名单行标识重复');
    // Removing a row in the editor is a reversible operation with its complete prior data.
    const kept=new Set(p.entries.map(e=>e.id));for(const e of old.values())if(!kept.has(e.id))p.recycle.push({id:id(),kind:'entry',value:e,reason:'编辑名单移除',at:now()});return refresh(p);}
  function sameValue(key,a,b){if(['amount','unitPrice'].includes(key)){try{return cents(a)===cents(b);}catch{return text(a)===text(b);}}if(['quantity','householdPopulation'].includes(key)){try{return decimal(a,1000000)===decimal(b,1000000);}catch{return text(a)===text(b);}}if(key==='idCard')return card(a)===card(b);if(key==='bankCard'||key==='phone')return text(a).replace(/[\s-]/g,'')===text(b).replace(/[\s-]/g,'');return text(a)===text(b);}
  function importRows(current,book,{mappings={},primarySheet='',unit,rosterMode='primary'}={}){editable(current);const p=copy(current);if(p.imports.some(i=>i.fingerprint===book.fingerprint))return {project:p,duplicate:true,added:0,merged:0};if(unit)p.unit=p.template.unit=unit;
    const sheets=[...list(book.sheets)].sort((a,b)=>Number(b.name===primarySheet)-Number(a.name===primarySheet));let added=0,merged=0;const sameCard=new Map(),sameName=new Map();
    for(const e of p.entries){const key=card(e.values.idCard);if(key)sameCard.set(`${key}|${['parcel','work'].includes(p.unit)?text(e.values.unitKey):''}`,e);const name=text(e.values.name);if(!sameName.has(name))sameName.set(name,[]);sameName.get(name).push(e);}
    for(const s of sheets){const map=mappings[s.id]||s.mapping||{};for(const r of list(s.rows)){const values={};for(const [index,key]of Object.entries(map)){if(!key||badKeys.has(key))continue;values[key]=r.cells[Number(index)]??'';}if(blank(values.name))continue;
      if(p.unit==='work'&&blank(values.unitKey)&&!blank(values.workDate))values.unitKey=text(values.workDate)+'|'+text(values.workItem);
      const identity=card(values.idCard),unitKey=['parcel','work'].includes(p.unit)?text(values.unitKey):'';const rowKey=identity?`${identity}|${unitKey}`:'';let e=rowKey?sameCard.get(rowKey):null;
      // Missing-ID worksheet rows may enrich a uniquely identified object already in this project;
      // they never identify a resident by name alone. Ambiguous rows stay separate for review.
      if(!identity&&!unitKey){const matches=sameName.get(text(values.name))||[];if(matches.length===1&&!matches[0].sources.some(source=>source.sheetId===s.id&&source.fingerprint===book.fingerprint))e=matches[0];}
      if(e&&text(e.values.name)!==text(values.name)){p.differences.push({id:id(),kind:'identity',entryId:e.id,key:'name',oldValue:e.values.name,incoming:values.name,source:{fileName:book.fileName,fileRef:copy(book.fileRef||{}),fingerprint:book.fingerprint,sheet:s.name,sheetId:s.id,row:r.row,groupContext:r.groupContext||'',values:copy(values),at:now()},resolved:false});continue;}
      if(!e&&primarySheet&&s.name!==primarySheet&&rosterMode==='primary'){(p.unmatchedSources||=[]).push({id:id(),fileName:book.fileName,fileRef:book.fileRef,sheet:s.name,sheetId:s.id,row:r.row,groupContext:r.groupContext||'',fingerprint:book.fingerprint,values:copy(values),reason:'附表人员无法唯一对应主名单，请核实姓名/身份或明确新增'});continue;}
      if(!e){e={id:id(),personId:'',values:{},localValues:{},sources:[],attempts:[]};p.entries.push(e);if(rowKey)sameCard.set(rowKey,e);const name=text(values.name);if(!sameName.has(name))sameName.set(name,[]);sameName.get(name).push(e);added++;}else merged++;
      const source={fileName:book.fileName,fileRef:book.fileRef,sheet:s.name,sheetId:s.id,row:r.row,groupContext:r.groupContext||'',fingerprint:book.fingerprint,values:copy(values),at:now()};
      for(const [key,v] of Object.entries(values)){if(key==='_sequence'||blank(v))continue;if(blank(e.values[key]))e.values[key]=v;else if(!sameValue(key,e.values[key],v))p.differences.push({id:id(),kind:'field',entryId:e.id,key,oldValue:e.values[key],incoming:v,source:copy(source),resolved:false});}
      e.sources.push(source);
      Object.assign(e,recalc(e,p.template.formula));
    }}p.imports.push({id:id(),fingerprint:book.fingerprint,fileName:book.fileName,fileRef:book.fileRef,at:now(),added,merged,sheets:book.sheets.map(s=>({name:s.name,importedRows:s.rows.length,excludedRows:copy(s.excluded||[]),mapping:copy(s.mapping||{})}))});return {project:refresh(p),duplicate:false,added,merged};}
  function rowsFor(p,s){if(s.kind==='reference')return list(s.independentRows);let rows=p.entries.filter(e=>(!s.filter.sourceSheetId||e.sources.some(source=>source.sheetId===s.filter.sourceSheetId))&&(!s.filter.group||text(e.values.businessGroupName)===s.filter.group)&&(!s.filter.status||paymentStatus(e)===s.filter.status));if(s.kind!=='summary')return rows;
    const groups=new Map();for(const e of rows){const group=text(e.values.businessGroupName)||'未分组';if(!groups.has(group))groups.set(group,{id:group,values:{businessGroupName:group,name:group,quantity:0,householdPopulation:0,count:0},amountCents:0,attempts:[]});const sum=groups.get(group);sum.values.quantity+=Number(e.values.quantity||0);sum.values.householdPopulation+=Number(e.values.householdPopulation||0);sum.values.count++;sum.amountCents+=e.amountCents;}for(const sum of groups.values())for(const key of ['quantity','householdPopulation'])sum.values[key]=Number(sumNumbers(rows.filter(e=>(text(e.values.businessGroupName)||'未分组')===sum.id).map(e=>e.values[key]||0)));return [...groups.values()];}
  function controlResults(p,s){if(s.kind==='reference')return [];return list(s.controls).map((control,index)=>{const rows=rowsFor(p,s).filter(e=>!control.groupContext||e.sources.some(source=>source.sheetId===s.id&&source.groupContext===control.groupContext&&(!control.rowStart||source.row>=control.rowStart&&source.row<=control.row)));let quantityScaled=0;for(const e of rows){try{quantityScaled+=decimal(e.values.quantity||0,1000000);}catch{}}const amountCents=rows.reduce((sum,e)=>sum+e.amountCents,0),signature=JSON.stringify([s.filter,control.groupContext||'',rows.length,quantityScaled,amountCents]);const mismatch=control.amountCents!==undefined&&control.amountCents!==amountCents||control.quantityScaled!==undefined&&control.quantityScaled!==quantityScaled;return {sheetId:s.id,index,control,rows:rows.length,quantityScaled,amountCents,signature,mismatch,reviewed:s.controlReviews?.[index]?.signature===signature};});}
  function reviewControl(current,sheetId,index,reason){if(!text(reason))throw Error('请填写控制数核对说明');const p=copy(current),s=p.template.sheets.find(s=>s.id===sheetId);if(!s)throw Error('工作表不存在');const control=controlResults(p,s)[index];if(!control)throw Error('原表控制数不存在');(s.controlReviews||={})[index]={signature:control.signature,reason:text(reason),at:now()};return p;}
  function checks(p){const issues=[];const ids=new Set();for(const e of p.entries){if(!text(e.values.name))issues.push({entryId:e.id,message:'缺少姓名'});if(p.template.formula.mode==='product'&&(blank(e.values[p.template.formula.quantity])||blank(e.values[p.template.formula.price])))issues.push({entryId:e.id,message:'请填写本期计发数量和标准'});if(p.template.formula.mode==='sum'&&p.template.formula.addFields.every(key=>blank(e.values[key])))issues.push({entryId:e.id,message:'请填写本期工资或增加项'});if(!e.personId)issues.push({entryId:e.id,message:'尚未关联居民'});if(['parcel','work'].includes(p.unit)&&!text(e.values.unitKey))issues.push({entryId:e.id,message:'请填写地块或用工明细标识'});
      const unit=['parcel','work'].includes(p.unit)?text(e.values.unitKey):'';
      const keys=[['person',text(e.personId)],['id',card(e.values.idCard)]]
        .filter(([,value])=>value).map(pair=>JSON.stringify([...pair,unit]));
      if(keys.some(k=>ids.has(k)))issues.push({entryId:e.id,message:'同一对象/明细重复'});
      keys.forEach(k=>ids.add(k));
      if(!Number.isSafeInteger(e.amountCents)||e.amountCents<0)issues.push({entryId:e.id,message:'金额不正确'});if(paid(e)>e.amountCents)issues.push({entryId:e.id,message:'已付金额大于当前应发金额，请核对更正'});}
    for(const sheet of p.template.sheets)for(const control of controlResults(p,sheet))if(control.mismatch&&!control.reviewed)issues.push({message:`${sheet.name} ${control.control.groupContext||''}原表控制数与明细有差异`,control});for(const r of list(p.unmatchedSources).filter(r=>!r.resolved))issues.push({message:r.reason,unmatchedId:r.id});for(const d of p.differences.filter(d=>!d.resolved))issues.push({entryId:d.entryId,message:`来源差异：${known.get(d.key)?.label||d.key}`,differenceId:d.id});return {issues,count:p.entries.length,totalCents:p.entries.reduce((s,e)=>s+e.amountCents,0),paidCents:p.entries.reduce((s,e)=>s+paid(e),0),sheets:p.template.sheets.filter(s=>!s.deletedAt).map(s=>({id:s.id,name:s.name,count:rowsFor(p,s).length,totalCents:rowsFor(p,s).reduce((n,e)=>n+e.amountCents,0)}))};}
  function confirm(current){editable(current);const c=checks(current);if(!c.count||c.issues.length)throw Error(`请先完成名单核对：${c.issues.length?c.issues[0].message:'名单为空'}`);const p=copy(current);p.snapshots.push({id:id(),at:now(),template:copy(p.template),entries:copy(p.entries),totalCents:c.totalCents});return refresh(p);}
  // Preserve old operation signatures when the caller supplied no transaction reference.
  function resultsSignature(items){
    return JSON.stringify(items.map(item=>[item.entryId,item.status,
      item.status==='paid'||item.status==='returned'?cents(item.amount):0,text(item.date),text(item.reason),
      ...(item.originalPaymentId?[item.originalPaymentId]:[]),...(item.bankTransactionId?[{tx:item.bankTransactionId}]:[])]));
  }
  function refundablePayments(entry){
    const payments=[];
    for(const a of list(entry.attempts)){
      if(a.status==='paid')payments.push({...a,remainingCents:a.amountCents});
      if(a.status!=='returned')continue;
      const eligible=payments.filter(p=>p.remainingCents>0&&
        (a.originalPaymentId?p.id===a.originalPaymentId:true));
      // Older returns have no link. Only attribute them when the original is unambiguous.
      if(eligible.length!==1||eligible[0].remainingCents<a.amountCents)return [];
      eligible[0].remainingCents-=a.amountCents;
    }
    return payments.filter(p=>p.remainingCents>0);
  }
  function results(current,items,operationId){
    if(!current.snapshots.length)throw Error('请先确认报送名单');
    const prior=current.audit.find(a=>a.operationId===operationId);
    if(!operationId||!Array.isArray(items)||!items.length)throw Error('缺少结果登记编号或明细');
    const signature=resultsSignature(items);
    if(prior){
      if(prior.signature!==signature)throw Error('该登记编号已用于其他内容，请刷新查看已保存结果');
      return current;
    }
    const p=copy(current),entries=new Map(p.entries.map(e=>[e.id,e])),seen=new Set();
    for(const input of items){
      const e=entries.get(input.entryId);
      if(!e)throw Error('未找到本次结果对应人员');
      if(seen.has(e.id))throw Error('同一条明细本次不能重复登记');
      seen.add(e.id);
      const {status}=input,date=text(input.date),reason=text(input.reason);
      if(!['paid','failed','returned'].includes(status))throw Error('发放结果不正确');
      const amount=status==='failed'?0:cents(input.amount);
      if(date&&(!/^20\d{2}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))throw Error('发放日期格式不正确');
      let original;
      if(status==='returned'){
        if(!reason||!(amount>0)||amount>paid(e))throw Error('银行退回金额不能超过已发金额，且必须填写反馈说明');
        const available=refundablePayments(e);
        original=input.originalPaymentId?available.find(a=>a.id===input.originalPaymentId):available.length===1?available[0]:null;
        if(!original?.id)throw Error('请选择原成功流水，历史退回归属不明时请先核对原始记录');
        if(amount>original.remainingCents)throw Error('退回金额超过所选流水可退金额');
      }else if(status==='paid'&&(!(amount>0)||paid(e)+amount>e.amountCents)){
        throw Error('本次实付金额必须大于零且不超过剩余应发金额');
      }
      const account=original||e.values;
      e.attempts.push({id:id(),operationId,status,amountCents:amount,date,reason,
        ...(original?{originalPaymentId:original.id}:{}),
        ...(input.bankTransactionId?{bankTransactionId:text(input.bankTransactionId)}:{}),bankCard:text(account.bankCard),bankName:text(account.bankName),at:now()});
    }
    p.audit.push({id:id(),operationId,signature,action:'登记发放结果',at:now()});
    return refresh(p);
  }
  function correct(current,entryId,changes,reason){if(!text(reason))throw Error('请填写更正原因');const p=copy(current),e=p.entries.find(e=>e.id===entryId);if(!e)throw Error('人员明细不存在');const before=copy(e);for(const [k,v]of Object.entries(changes||{})){if(badKeys.has(k))throw Error('该字段不能从更正入口修改');e.values[k]=v;}Object.assign(e,recalc(e,p.template.formula));if(paid(e)>e.amountCents)throw Error('更正后应发金额小于已付金额，请先核实实际退款或冲正，原发放记录保留');p.corrections.push({id:id(),entryId,reason:text(reason),before,after:copy(e),at:now()});return refresh(p);}
  function resolveSource(current,sourceId,{choice,entryId,reason}={}){editable(current);if(!text(reason))throw Error('请填写附表核对说明');const p=copy(current),s=list(p.unmatchedSources).find(s=>s.id===sourceId);if(!s||s.resolved)throw Error('附表待核对行不存在');
    if(choice==='add'){const e=recalc({id:id(),personId:'',values:copy(s.values),sources:[copy(s)],attempts:[],localValues:{}},p.template.formula);p.entries.push(e);s.entryId=e.id;}
    else if(choice==='link'){const e=p.entries.find(e=>e.id===entryId);if(!e)throw Error('请选择主名单中对应人员');if(text(s.values.idCard)&&card(s.values.idCard)!==card(e.values.idCard))throw Error('身份证不同，请先核实原表');for(const [key,v]of Object.entries(s.values)){if(key==='name'||key==='_sequence'||blank(v))continue;if(blank(e.values[key]))e.values[key]=v;else if(!sameValue(key,e.values[key],v))p.differences.push({id:id(),entryId:e.id,key,oldValue:e.values[key],incoming:v,source:copy(s),resolved:false});}e.sources.push(copy(s));Object.assign(e,recalc(e,p.template.formula));s.entryId=e.id;}
    else if(choice!=='exclude')throw Error('请选择附表处理方式');s.resolved=true;s.choice=choice;s.reason=text(reason);s.at=now();return refresh(p);}
  function resolveDifference(current,differenceId,adopt){editable(current);const p=copy(current),d=p.differences.find(d=>d.id===differenceId);if(!d||d.resolved)throw Error('该差异已处理或不存在');if(d.kind==='identity'&&adopt)throw Error('身份差异请先核实原表，不能自动替换姓名');if(d.kind==='identity'&&!adopt){const e=p.entries.find(e=>e.id===d.entryId);if(d.source&&!e.sources.some(s=>s.fingerprint===d.source.fingerprint&&s.sheetId===d.source.sheetId&&s.row===d.source.row))e.sources.push(copy(d.source));}if(adopt){const e=p.entries.find(e=>e.id===d.entryId);e.values[d.key]=d.incoming;Object.assign(e,recalc(e,p.template.formula));}d.resolved=true;d.choice=adopt?'incoming':'original';d.resolvedAt=now();return p;}
  function reuse(current,year,people=[]){const p=create({year,name:`${year}年${current.template.name}`},current.template),peopleById=new Map(people.map(x=>[text(x.id),x]));p.template.formula.amount='';for(const s of p.template.sheets)if(s.headerRows)s.headerRows=s.headerRows.map(row=>row.map(v=>typeof v==='string'?v.replaceAll(current.year,String(year)):v));p.template.sourceYear=current.template.sourceYear||current.year;for(const s of p.template.sheets)if(s.kind==='reference')s.independentRows=s.independentRows.map(r=>({...r,values:Object.fromEntries(Object.keys(r.values).map(k=>[k,''])),amountCents:0}));const reset=new Set(['amount','unitPrice',p.template.formula.price,...list(p.template.formula.addFields),...list(p.template.formula.subtractFields),...entryFields(p.template).filter(c=>c.type==='money').map(c=>c.key)]);p.entries=current.entries.map(e=>{const next={...copy(e),id:id(),attempts:[],sources:copy(e.sources),amountCents:0,values:{...copy(e.values),amount:'',unitPrice:''}};for(const key of reset){if(Object.hasOwn(next.values,key))next.values[key]='';for(const local of Object.values(next.localValues||{}))if(Object.hasOwn(local,key))local[key]='';}return next;});p.changeReview=current.entries.map(e=>{const person=peopleById.get(e.personId);return {name:e.values.name,personId:e.personId,message:!person?'关联居民需重新核实':/死亡|注销|迁出/.test(text(person.registry_status||person.registryStatus))?'居民户籍状态有变化':text(person.phone)&&text(person.phone)!==text(e.values.phone)?'联系电话需核对':'请重新确认数量与年度标准'};});return p;}
  function recycle(current,kind,targetId,reason,restore=false,sheetId=''){if(!text(reason))throw Error('请填写操作原因');const p=copy(current);if(restore){const i=p.recycle.findIndex(r=>r.id===targetId);if(i<0)throw Error('回收记录不存在');const r=p.recycle.splice(i,1)[0];if(r.kind==='entry')p.entries.push(r.value);else if(r.kind==='sheet')p.template.sheets.push(r.value);else if(r.kind==='reference'){const s=p.template.sheets.find(s=>s.id===r.sheetId);if(!s)throw Error('请先恢复对应工作表');s.independentRows.push(r.value);}else delete p.deletedAt;p.audit.push({action:'恢复',reason,at:now()});return refresh(p);}if(kind==='project')p.deletedAt=now();else {editable(p);if(!['entry','sheet','reference'].includes(kind))throw Error('回收类型不正确');const s=kind==='reference'?p.template.sheets.find(s=>s.id===sheetId&&s.kind==='reference'):null;if(kind==='reference'&&!s)throw Error('独立附表不存在');const rows=kind==='sheet'?p.template.sheets:kind==='reference'?s.independentRows:p.entries;if(kind==='sheet'&&rows.length<=1)throw Error('至少保留一张工作表');const i=rows.findIndex(r=>r.id===targetId);if(i<0)throw Error('记录不存在');p.recycle.push({id:id(),kind,sheetId,value:rows.splice(i,1)[0],reason,at:now()});}p.audit.push({action:'移入回收站',reason,at:now()});return p;}
  return {categories,fields,profile,rosterColumns,entryFields,formula,validateFormula,sumNumbers,printSheet,printKeys,infer,sectionGroup,nonDataRow,blank,text,copy,list,id,now,money,cents,decimal,column,sheet,template,defaults,create,recalc,value,paid,paymentStatus,normalizeDraft,importRows,rowsFor,controlResults,reviewControl,checks,confirm,refundablePayments,results,correct,resolveSource,resolveDifference,reuse,recycle};
});
