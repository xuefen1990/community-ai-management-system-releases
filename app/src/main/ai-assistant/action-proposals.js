'use strict';
// Existing assistant methods grouped by responsibility; invoked with the same service instance.
const { dutySchedule } = require('../../shared/duty-schedule');
const { text, cents, financeAmountCents, financeVoucherNumber, formatMoney, yuanToCents, personId, personName, personGroup, certificateCode } = require('./helpers');

module.exports = {
phoneUpdateProposal(database, message) {
    const requested = text(message);
    // “停用成员：手机号=…”属于账号权限操作，不能误判为居民电话修改。
    if (/(?:停用|禁用)(?:单位)?成员/u.test(requested)) return null;
    const requestedPhone = requested.match(/(?:电话|手机(?:号)?).{0,12}?(?:改成|修改为|换成|更新为)\s*(1\d{10})/u)?.[1]
      || requested.match(/(?:电话|手机(?:号)?)\s*[=:：]\s*(1\d{10})/u)?.[1];
    if (!requestedPhone) return null;
    const resolved = this.resolveRecipient(database, message);
    if (resolved.kind === 'ambiguous') {
      const choices = resolved.candidates.map((candidate) => `${candidate.name}${candidate.groupName ? `（${candidate.groupName}）` : ''}`).join('、');
      return { content: `系统中有多位同名人员，请确认要修改哪一位：${choices}。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    if (resolved.kind !== 'resident') return { content: "我没有识别出要修改电话的居民。请补充姓名；如果有同名人员，请同时说明居民小组。", provider: 'system', handled: true, needsConfirmation: true };
    const person = (database.personnel || []).find((item) => personId(item) === resolved.recipient.id);
    const field = Object.prototype.hasOwnProperty.call(person || {}, 'phone') ? 'phone'
      : Object.prototype.hasOwnProperty.call(person || {}, 'mobile_phone') ? 'mobile_phone'
        : Object.prototype.hasOwnProperty.call(person || {}, 'mobilePhone') ? 'mobilePhone' : 'phone';
    const previousPhone = text(person?.[field]);
    if (previousPhone === requestedPhone) return { content: `${resolved.recipient.name}的手机号已经是 ${requestedPhone}，无需修改。`, provider: 'system', handled: true };
    const action = this.queueControlledAction({
      type: 'resident_phone_update',
      riskLevel: 'normal',
      personId: resolved.recipient.id,
      personName: resolved.recipient.name,
      groupName: resolved.recipient.groupName,
      field,
      fieldLabel: '手机号',
      valueKey: 'phone',
      before: { phone: previousPhone },
      after: { phone: requestedPhone },
      proposedAt: this.now().toISOString(),
    });
    return {
      content: this.actionPreview(action),
      provider: 'system', handled: true, needsConfirmation: true,
      action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after },
    };
  },

addressUpdateProposal(database, message) {
    const requestedAddress = text(message).match(/(?:地址|住址|现住址).{0,12}?(?:改成|修改为|换成|更新为)\s*(.+)$/u)?.[1]?.replace(/[。！!]+$/u, '').trim();
    if (!requestedAddress) return null;
    const resolved = this.resolveRecipient(database, message);
    if (resolved.kind === 'ambiguous') {
      const choices = resolved.candidates.map((candidate) => `${candidate.name}${candidate.groupName ? `（${candidate.groupName}）` : ''}`).join('、');
      return { content: `系统中有多位同名人员，请确认要修改哪一位：${choices}。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    if (resolved.kind !== 'resident') return { content: "我没有识别出要修改住址的居民。请补充姓名；如果有同名人员，请同时说明居民小组。", provider: 'system', handled: true, needsConfirmation: true };
    const person = (database.personnel || []).find((item) => personId(item) === resolved.recipient.id);
    const field = ['address', 'residence_address', 'residenceAddress', 'current_address'].find((key) => Object.prototype.hasOwnProperty.call(person || {}, key)) || 'address';
    const previousAddress = text(person?.[field]);
    if (previousAddress === requestedAddress) return { content: `${resolved.recipient.name}的住址已经是“${requestedAddress}”，无需修改。`, provider: 'system', handled: true };
    const action = this.queueControlledAction({
      type: 'resident_address_update', riskLevel: 'normal', personId: resolved.recipient.id, personName: resolved.recipient.name, groupName: resolved.recipient.groupName,
      field, fieldLabel: '住址', valueKey: 'address', before: { address: previousAddress }, after: { address: requestedAddress }, proposedAt: this.now().toISOString(),
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

groupUpdateProposal(database, message) {
    const requested = text(message);
    const targetGroup = requested.match(/(?:(?:村民|居民)小组|(?:村民|居民)组|小组|组别).{0,12}?(?:改成|修改为|换成|更新为|调整为|设为)\s*([^，。；;\s]{1,30})/u)?.[1]
      || requested.match(/(?:转到|调到|调整到)\s*([^，。；;\s]{1,30}组)/u)?.[1];
    if (!targetGroup) return null;
    const people = (database.personnel || []).map((person) => ({
      person, id: personId(person), name: personName(person), groupName: personGroup(person),
    })).filter((item) => item.name && requested.includes(item.name));
    const longestName = Math.max(0, ...people.map((item) => item.name.length));
    let candidates = people.filter((item) => item.name.length === longestName);
    const sourceGroup = requested.match(/从\s*([^，。；;\s转调]{1,30}组)\s*(?:转到|调到|调整到)/u)?.[1]
      || requested.match(/原(?:来)?(?:(?:村民|居民)小组|(?:村民|居民)组|小组|组别)?[：:\s]*([^，。；;\s]{1,30}组)/u)?.[1];
    if (sourceGroup) candidates = candidates.filter((item) => item.groupName === sourceGroup);
    if (!candidates.length) return { content: sourceGroup ? `未找到“${sourceGroup}”中的目标居民。请核对姓名和原居民组后重新说明。` : "我没有识别出要调整居民组的居民。请补充姓名。", provider: 'system', handled: true, needsConfirmation: true };
    if (candidates.length > 1) {
      const choices = candidates.map((item) => `${item.name}${item.groupName ? `（${item.groupName}）` : ''}`).join('、');
      return { content: `系统中有多位同名人员，请补充原居民组后再调整。示例：“把某位居民从一组转到二组”，请将姓名替换为档案中的真实姓名。候选：${choices}。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    const person = candidates[0];
    const field = ['village_group', 'villageGroup', 'group', 'group_name'].find((key) => Object.prototype.hasOwnProperty.call(person.person, key)) || 'village_group';
    const previousGroup = text(person.person[field]);
    if (previousGroup === targetGroup) return { content: `${person.name}当前已经在“${targetGroup}”，无需调整。`, provider: 'system', handled: true };
    const action = this.queueControlledAction({
      type: 'resident_group_update', riskLevel: 'normal', module: '居民一户一档', personId: person.id, personName: person.name, groupName: previousGroup,
      field, fieldLabel: "居民组", valueKey: 'group', before: { group: previousGroup }, after: { group: targetGroup }, proposedAt: this.now().toISOString(),
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

landParcelCreateProposal(database, message) {
    const requested = text(message);
    const body = requested.match(/(?:新建|新增|登记)(?:一块)?(?:地块|土地|确权记录)[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (matched) fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const name = fields.地块名称 || fields.名称 || '';
    const code = fields.地块编号 || fields.编号 || '';
    const landType = fields.地块类型 || fields.类型 || '';
    const areaInput = fields.面积 || fields.面积亩 || fields.亩数 || '';
    const contractorName = fields.承包人 || fields.使用人 || '';
    const groupName = fields.居民组 || fields.居民小组 || fields.村民组 || fields.村民小组 || fields.组别 || '';
    const area = Number(areaInput.replace(/[亩,，\s]/gu, ''));
    const missing = [];
    if (!name) missing.push('地块名称');
    if (!landType) missing.push('地块类型');
    if (!areaInput) missing.push('面积');
    if (!contractorName) missing.push('承包人/使用人');
    if (areaInput && (!Number.isFinite(area) || area <= 0)) missing.push('规范面积（正数，单位亩）');
    if (missing.length) return { content: `登记地块还缺少：${[...new Set(missing)].join('、')}。虚构示例：“新增地块：名称=示例地块；编号=DK-001；类型=水田；面积=12.5；承包人=示例居民甲；居民组=一组”。请改用真实资料补充，我不会自行补填。`, provider: 'system', handled: true, needsConfirmation: true };
    if (code && (database.landParcel || []).some((item) => text(item.parcel_code || item.parcelCode || item.code) === code)) return { content: `地块编号“${code}”已存在。请核对后重新提交，避免重复建档。`, provider: 'system', handled: true, needsConfirmation: true };
    const people = (database.personnel || []).map((person) => ({ id: personId(person), name: personName(person), groupName: personGroup(person) }))
      .filter((person) => person.name === contractorName);
    const matchingPeople = groupName ? people.filter((person) => person.groupName === groupName) : people;
    if (people.length && !matchingPeople.length) return { content: `未找到“${groupName}”中的承包人“${contractorName}”。请核对居民组；如该使用人不在居民档案中，请明确填写“承包人=集体”等名称。`, provider: 'system', handled: true, needsConfirmation: true };
    if (matchingPeople.length > 1) return { content: `系统中有多位承包人“${contractorName}”，请补充居民组后重新说明，我不会按同名人员自行关联。`, provider: 'system', handled: true, needsConfirmation: true };
    const contractor = matchingPeople[0] || null;
    const createdAt = this.now().toISOString();
    const record = {
      id: `ai-land-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      parcel_name: name, parcel_code: code, name, code, type: landType, land_type: landType,
      area, areaMu: area, contractor_name: contractorName, contractorName, contractorIds: contractor?.id ? [contractor.id] : [],
      village_group: groupName || contractor?.groupName || '', createdAt, updatedAt: createdAt, createdBy: 'AI 助理',
    };
    const action = this.queueControlledAction({
      type: 'land_parcel_create', riskLevel: 'normal', module: '土地承包确权', object: { id: record.id, name: record.parcel_name, code: record.parcel_code },
      summary: `将登记地块“${name}”${code ? `（${code}）` : ''}；类型：${landType}；面积：${area.toFixed(2)} 亩；承包人/使用人：${contractorName}`,
      before: {}, after: { record }, proposedAt: createdAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

visitCreateProposal(message) {
    const content = text(message).match(/(?:新增|登记|记录).{0,8}(?:民情|来访|走访).{0,4}[：:]\s*(.+)$/u)?.[1]?.replace(/[。！!]+$/u, '').trim();
    if (!content) return null;
    const visitorName = content.match(/^(.{1,12}?)(?:反映|来访|诉求)[：:，,\s]/u)?.[1] || '';
    const createdAt = this.now().toISOString();
    const record = {
      id: `ai-visit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      date: createdAt.slice(0, 10), type: 'visit', visitorName, category: '其他', content, responsiblePerson: '', status: '待处理', result: '', createdAt, updatedAt: createdAt,
    };
    const action = this.queueControlledAction({
      type: 'visit_record_create', riskLevel: 'normal', module: '民情记录', object: { id: record.id, name: visitorName || '未填写来访人' },
      summary: `将新增一条民情记录：${content}`, before: {}, after: { record }, proposedAt: createdAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

dutyScheduleProposal(database, message) {
    const requested = text(message);
    if (!/(安排|新增|添加|排班).{0,20}值班|值班.{0,20}(安排|新增|添加|排班)/u.test(requested)) return null;
    const date = this.resolveDutyDate(requested);
    if (!date) return { content: '请明确值班日期。虚构示例：“安排示例居民甲在 2026-09-02 值班”，请替换为真实人员和日期。日期不明确时，我不会自行猜测。', provider: 'system', handled: true, needsConfirmation: true };
    const resolved = this.resolveRecipient(database, requested);
    if (resolved.kind === 'ambiguous') {
      const choices = resolved.candidates.map((candidate) => `${candidate.name}${candidate.groupName ? `（${candidate.groupName}）` : ''}`).join('、');
      return { content: `系统中有多位同名人员，请确认要安排哪一位值班：${choices}。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    if (resolved.kind !== 'resident') return { content: "我没有识别出要安排值班的人员。请补充系统中已登记的姓名；如有同名人员，请同时说明居民小组。", provider: 'system', handled: true, needsConfirmation: true };
    const schedule = database.dutyFlexible?.schedule;
    const beforeNames = Array.isArray(schedule?.[date]) ? [...schedule[date]] : [];
    if ((dutySchedule(database)[date] || []).includes(resolved.recipient.name)) return { content: `${resolved.recipient.name}已经在 ${date} 的值班安排中，无需重复添加。`, provider: 'system', handled: true };
    const afterNames = [...beforeNames, resolved.recipient.name];
    const action = this.queueControlledAction({
      type: 'duty_schedule_add', riskLevel: 'normal', module: '村里值班', object: { id: `${date}:${resolved.recipient.id}`, name: resolved.recipient.name, groupName: resolved.recipient.groupName },
      summary: `将安排${resolved.recipient.name}${resolved.recipient.groupName ? `（${resolved.recipient.groupName}）` : ''}在 ${date} 值班`,
      before: { date, names: beforeNames }, after: { date, names: afterNames }, proposedAt: this.now().toISOString(),
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

workCreateProposal(message) {
    const requested = text(message);
    const body = requested.match(/(?:新建|新增|创建)(?:一项)?(?:工作事项|工作任务|工作)[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (!matched) continue;
      fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const value = {
      name: fields.工作名称 || fields.名称 || '',
      type: fields.工作类型 || fields.类型 || '',
      location: fields.工作地点 || fields.地点 || '',
      responsiblePerson: fields.责任人 || '',
      startDate: fields.开始日期 || '',
      plannedEndDate: fields.计划完成日期 || fields.计划结束日期 || '',
      participants: fields.参与人员 || '',
      description: fields.工作说明 || fields.说明 || '',
    };
    const required = [['name', '工作名称'], ['type', '工作类型'], ['location', '工作地点'], ['responsiblePerson', '责任人'], ['startDate', '开始日期']]
      .filter(([key]) => !value[key]).map(([, label]) => label);
    const types = ['环境卫生', '农田水利', '道路交通', '巡查检查', '物业服务', '矛盾纠纷', '其他'];
    if (value.type && !types.includes(value.type)) return { content: `工作类型“${value.type}”不在当前可选范围内。请从以下类型中选择：${types.join('、')}。`, provider: 'system', handled: true, needsConfirmation: true };
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value.startDate) || (value.plannedEndDate && !/^\d{4}-\d{2}-\d{2}$/u.test(value.plannedEndDate))) required.push('规范日期（YYYY-MM-DD）');
    if (value.plannedEndDate && value.startDate && value.plannedEndDate < value.startDate) return { content: '计划完成日期不能早于开始日期。请核对日期后重新说明。', provider: 'system', handled: true, needsConfirmation: true };
    if (required.length) return { content: `新建工作还缺少：${[...new Set(required)].join('、')}。请按“新建工作：名称=…；类型=…；地点=…；责任人=…；开始日期=YYYY-MM-DD”补充，我不会自行补填。`, provider: 'system', handled: true, needsConfirmation: true };
    const createdAt = this.now().toISOString();
    const record = { id: `ai-work-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...value, status: '未开始', createdAt, updatedAt: createdAt, createdBy: 'AI 助理' };
    const action = this.queueControlledAction({
      type: 'work_item_create', riskLevel: 'normal', module: '工作管理', object: { id: record.id, name: record.name },
      summary: `将新建工作“${record.name}”，类型：${record.type}；地点：${record.location}；责任人：${record.responsiblePerson}；开始日期：${record.startDate}`,
      before: {}, after: { record }, proposedAt: createdAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

workStatusUpdateProposal(database, message) {
    const requested = text(message);
    const body = requested.match(/(?:更新|修改|调整)工作状态[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (matched) fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const name = fields.名称 || fields.工作名称 || '';
    const number = fields.编号 || fields.工作编号 || '';
    const targetStatus = fields.状态 || fields.工作状态 || '';
    if ((!name && !number) || !targetStatus) return { content: '更新工作状态需要工作名称或唯一编号，以及状态。请按“更新工作状态：编号=GZ-001；状态=进行中”补充，我不会按相似名称或未知状态修改。', provider: 'system', handled: true, needsConfirmation: true };
    if (!['未开始', '进行中', '已完成', '已归档'].includes(targetStatus)) return { content: '工作状态只能是“未开始、进行中、已完成、已归档”。请核对后重新说明。', provider: 'system', handled: true, needsConfirmation: true };
    const works = (database.workItems || []).filter((item) => !item.deletedAt && (!name || text(item.name) === name) && (!number || text(item.number) === number));
    const reference = number ? `编号为“${number}”` : `名称为“${name}”`;
    if (!works.length) return { content: `未找到${reference}且未删除的工作事项。请核对后重新说明。`, provider: 'system', handled: true, needsConfirmation: true };
    if (works.length > 1) return { content: `找到 ${works.length} 项匹配工作。请补充唯一工作编号后再操作，避免误改。`, provider: 'system', handled: true, needsConfirmation: true };
    const work = works[0];
    const previousStatus = text(work.status) || '未开始';
    if (previousStatus === targetStatus) return { content: `工作“${name}”当前已经是“${targetStatus}”，无需修改。`, provider: 'system', handled: true };
    if (!['未开始', '进行中'].includes(previousStatus) || !['未开始', '进行中'].includes(targetStatus)) {
      return { content: `工作“${name}”当前为“${previousStatus}”。“已完成”需要先登记验收结论，“已归档”只能在完成后办理；请在工作管理页面补齐验收资料后再操作，AI 不会绕过该规则。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    const updatedAt = this.now().toISOString();
    const action = this.queueControlledAction({
      type: 'work_item_status_update', riskLevel: 'normal', module: '工作管理', object: { id: text(work.id), name: text(work.name), number: text(work.number) },
      field: 'status', fieldLabel: '工作状态', valueKey: 'status',
      summary: `将工作“${text(work.name)}”${text(work.number) ? `（${text(work.number)}）` : ''}的状态从“${previousStatus}”调整为“${targetStatus}”`,
      before: { status: previousStatus, updatedAt: text(work.updatedAt) }, after: { status: targetStatus, updatedAt }, proposedAt: updatedAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

certificateRecordDeleteProposal(database, message) {
    const requested = text(message);
    const body = requested.match(/(?:删除|移除)(?:证明(?:记录)?)[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (matched) fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const code = fields.编号 || fields.记录编号 || fields.证明编号 || '';
    if (!code) return { content: '删除证明记录必须提供唯一证明编号，例如“删除证明记录：编号=CERT-001”。为防止误删，我不会按姓名或证明类型删除。', provider: 'system', handled: true, needsConfirmation: true };
    const matches = (database.certificates || []).filter((item) => certificateCode(item) === code);
    if (!matches.length) return { content: `未找到编号为“${code}”的证明记录。请核对编号后重新说明。`, provider: 'system', handled: true, needsConfirmation: true };
    if (matches.length > 1) return { content: `编号“${code}”对应多条证明记录，台账数据异常。请先进入证明开具页面人工核对，AI 不会删除。`, provider: 'system', handled: true, needsConfirmation: true };
    const record = matches[0];
    const action = this.queueControlledAction({
      type: 'certificate_record_delete', riskLevel: 'high', module: '证明开具',
      object: { id: text(record.id) || code, name: code, personName: text(record.personName || record.name), templateName: text(record.templateName || record.templateTitle) },
      summary: `将删除证明记录“${code}”${text(record.personName || record.name) ? `，开具对象：${text(record.personName || record.name)}` : ''}。删除后可在“AI 助理记录”中手动恢复`,
      before: { record: structuredClone(record) }, after: { record: structuredClone(record) }, proposedAt: this.now().toISOString(),
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'high', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

draftArchiveProposal(database, message) {
    const requested = text(message);
    if (!/归档/u.test(requested) || !/(公文|草稿|文稿|文档)/u.test(requested)) return null;
    const documents = (database.documentDrafts || []).filter((item) => text(item.title) && requested.includes(text(item.title)));
    const longestTitle = Math.max(0, ...documents.map((item) => text(item.title).length));
    const candidates = documents.filter((item) => text(item.title).length === longestTitle);
    if (!candidates.length) return { content: '请说明要归档的公文标题，例如“归档公文《环境整治工作报告》”。标题不明确时，我不会自行归档。', provider: 'system', handled: true, needsConfirmation: true };
    if (candidates.length > 1) return { content: `找到多份同名公文，请补充能区分的标题或先进入公文拟写页面核对：${candidates.map((item) => `“${text(item.title)}”`).join('、')}。`, provider: 'system', handled: true, needsConfirmation: true };
    const document = candidates[0];
    if (document.archivedAt) return { content: `“${text(document.title)}”已经归档，无需重复操作。`, provider: 'system', handled: true };
    const archivedAt = this.now().toISOString();
    const action = this.queueControlledAction({
      type: 'document_draft_archive', riskLevel: 'normal', module: '公文拟写', object: { id: text(document.id), name: text(document.title) },
      summary: `将归档公文“${text(document.title)}”`,
      before: { archivedAt: text(document.archivedAt), updatedAt: text(document.updatedAt), currentVersionId: text(document.currentVersionId) },
      after: { archivedAt, updatedAt: archivedAt, currentVersionId: text(document.currentVersionId) }, proposedAt: archivedAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

partyStageUpdateProposal(database, message) {
    const requested = text(message);
    const stages = ['正式党员', '预备党员', '入党积极分子', '积极分子', '发展对象'];
    const targetStage = stages.find((stage) => new RegExp(`(?:改为|调整为|更新为|设为|转为|转成)\\s*${stage}`, 'u').test(requested));
    if (!targetStage) return null;
    const members = (database.partyMembers || []).map((item) => ({
      item,
      id: text(item.id || item.personId || item.person_id || item.idCard || item.id_card),
      name: text(item.name || item.member_name || item.person_name),
      groupName: text(item.village_group || item.villageGroup || item.group || item.group_name),
    })).filter((item) => item.name && requested.includes(item.name));
    const longestName = Math.max(0, ...members.map((item) => item.name.length));
    const candidates = members.filter((item) => item.name.length === longestName);
    const groupMatches = candidates.filter((item) => item.groupName && requested.includes(item.groupName));
    const matched = groupMatches.length ? groupMatches : candidates;
    if (!matched.length) return { content: "我没有识别出要调整党员阶段的姓名。请补充姓名；如有同名人员，请同时说明居民小组。", provider: 'system', handled: true, needsConfirmation: true };
    if (matched.length > 1) return { content: `系统中有多位同名党员，请确认要调整哪一位：${matched.map((item) => `${item.name}${item.groupName ? `（${item.groupName}）` : ''}`).join('、')}。`, provider: 'system', handled: true, needsConfirmation: true };
    const member = matched[0];
    const field = ['stage', 'party_stage', 'partyStage', 'developmentStage', 'development_stage'].find((key) => Object.prototype.hasOwnProperty.call(member.item, key)) || 'stage';
    const previousStage = text(member.item[field]);
    if (previousStage === targetStage) return { content: `${member.name}的党员阶段已经是“${targetStage}”，无需调整。`, provider: 'system', handled: true };
    const action = this.queueControlledAction({
      type: 'party_member_stage_update', riskLevel: 'normal', module: '党员管理', object: { id: member.id, name: member.name, groupName: member.groupName },
      field, fieldLabel: '党员阶段', valueKey: 'stage', before: { stage: previousStage }, after: { stage: targetStage }, proposedAt: this.now().toISOString(),
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

contractCreateProposal(database, message) {
    const requested = text(message);
    const body = requested.match(/(?:新建|新增|创建)(?:一份)?合同[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (matched) fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const value = {
      name: fields.合同名称 || fields.名称 || '', contractNumber: fields.合同编号 || fields.编号 || '',
      contractorName: fields.承包人 || fields.缴费方 || '', resourceType: fields.资源类型 || '',
      amount: fields.合同金额 || fields.金额 || '', startDate: fields.合同开始日期 || fields.开始日期 || '',
      endDate: fields.合同结束日期 || fields.结束日期 || '', notes: fields.备注 || fields.说明 || '',
    };
    const required = [['name', '合同名称'], ['contractorName', '承包人/缴费方'], ['resourceType', '资源类型'], ['amount', '合同金额'], ['startDate', '开始日期'], ['endDate', '结束日期']]
      .filter(([key]) => !value[key]).map(([, label]) => label);
    const amountCents = yuanToCents(value.amount);
    if (value.amount && amountCents === null) required.push('规范合同金额（元，最多两位小数）');
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value.startDate) || !/^\d{4}-\d{2}-\d{2}$/u.test(value.endDate)) required.push('规范日期（YYYY-MM-DD）');
    if (value.startDate && value.endDate && value.endDate < value.startDate) return { content: '合同结束日期不能早于开始日期。请核对后重新说明。', provider: 'system', handled: true, needsConfirmation: true };
    if (required.length) return { content: `新建合同还缺少：${[...new Set(required)].join('、')}。请按“新建合同：名称=…；承包人=…；资源类型=土地；金额=…；开始日期=YYYY-MM-DD；结束日期=YYYY-MM-DD”补充，我不会自行补填。`, provider: 'system', handled: true, needsConfirmation: true };
    if (value.contractNumber && (database.resourceContracts || []).some((item) => text(item.contractNumber) === value.contractNumber)) return { content: `合同编号“${value.contractNumber}”已存在。请核对编号后重新提交，避免重复建档。`, provider: 'system', handled: true, needsConfirmation: true };
    const createdAt = this.now().toISOString();
    const record = {
      id: `ai-contract-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: value.name, contractNumber: value.contractNumber, contractorName: value.contractorName, resourceType: value.resourceType,
      amountCents, startDate: value.startDate, endDate: value.endDate, landParcelIds: [], notes: value.notes, attachments: [], status: 'active', createdAt, updatedAt: createdAt,
    };
    const action = this.queueControlledAction({
      type: 'resource_contract_create', riskLevel: 'normal', module: '资金发放中心', object: { id: record.id, name: record.name },
      summary: `将新建合同“${record.name}”，承包人/缴费方：${record.contractorName}；合同金额：${formatMoney(record.amountCents)}；期限：${record.startDate} 至 ${record.endDate}`,
      before: {}, after: { record }, proposedAt: createdAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

contractReceiptCreateProposal(database, message) {
    const requested = text(message);
    const body = requested.match(/(?:登记|记录|新增)(?:承包人)?(?:缴费)?到账[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (matched) fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const contractReference = fields.合同 || fields.合同名称 || fields.合同编号 || '';
    const receivedDate = fields.到账日期 || fields.日期 || fields.实际到账日期 || '';
    const requestedAmount = fields.到账金额 || fields.金额 || '';
    if (!contractReference || !receivedDate) return { content: '登记到账还缺少合同和到账日期。请按“登记到账：合同=…；日期=YYYY-MM-DD”补充，我不会自行匹配合同或日期。', provider: 'system', handled: true, needsConfirmation: true };
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(receivedDate)) return { content: '到账日期必须为 YYYY-MM-DD 格式。请核对后重新说明。', provider: 'system', handled: true, needsConfirmation: true };
    const candidates = (database.resourceContracts || []).filter((item) => [text(item.name), text(item.contractNumber)].includes(contractReference));
    if (!candidates.length) return { content: `未找到名称或编号为“${contractReference}”的合同。请核对后重新说明，我不会按相似名称自行匹配。`, provider: 'system', handled: true, needsConfirmation: true };
    if (candidates.length > 1) return { content: `有多份合同匹配“${contractReference}”，请使用唯一合同编号重新说明。`, provider: 'system', handled: true, needsConfirmation: true };
    const contract = candidates[0];
    if ((database.contractFeeReceipts || []).some((item) => text(item.contractId) === text(contract.id))) return { content: `合同“${text(contract.name)}”已经登记过到账，不会重复创建。`, provider: 'system', handled: true };
    const amountCents = requestedAmount ? yuanToCents(requestedAmount) : cents(contract.amountCents);
    if (requestedAmount && amountCents === null) return { content: '到账金额格式不正确。请使用元并保留最多两位小数，或省略金额以使用合同应缴金额。', provider: 'system', handled: true, needsConfirmation: true };
    if (amountCents !== cents(contract.amountCents)) return { content: `该合同应缴金额为 ${formatMoney(contract.amountCents)}。系统不允许登记多缴或少缴，请核对后重新说明。`, provider: 'system', handled: true, needsConfirmation: true };
    const createdAt = this.now().toISOString();
    const receipt = { id: `ai-contract-receipt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, contractId: text(contract.id), amountCents, status: 'paid', receivedDate, createdAt };
    const action = this.queueControlledAction({
      type: 'contract_receipt_create', riskLevel: 'normal', module: '资金发放中心', object: { id: receipt.id, name: text(contract.name), contractId: text(contract.id) },
      summary: `将登记合同“${text(contract.name)}”承包人到账 ${formatMoney(amountCents)}，到账日期：${receivedDate}`,
      before: {}, after: { receipt }, proposedAt: createdAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

financeRecordCreateProposal(message) {
    const requested = text(message);
    const body = requested.match(/(?:新建|新增|登记)(?:财务)?(?:收支|收入|支出)[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (matched) fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const requestedType = fields.类型 || fields.收支类型 || '';
    const type = /^(收入|income)$/iu.test(requestedType) ? 'income' : /^(支出|expense)$/iu.test(requestedType) ? 'expense' : '';
    const category = fields.分类 || fields.类别 || '';
    const summary = fields.摘要 || fields.事由 || fields.说明 || '';
    const amount = fields.金额 || fields.收支金额 || '';
    const date = fields.日期 || fields.发生日期 || fields.入账日期 || '';
    const handler = fields.经办人 || fields.经手人 || '';
    const voucherNumber = fields.凭证号 || fields.凭证编号 || '';
    const missing = [];
    if (!type) missing.push('类型（收入或支出）');
    if (!category) missing.push('分类');
    if (!summary) missing.push('摘要/事由');
    if (!amount) missing.push('金额');
    if (!date) missing.push('日期');
    const amountCents = yuanToCents(amount);
    if (amount && amountCents === null) missing.push('规范金额（元，最多两位小数）');
    if (date && !/^\d{4}-\d{2}-\d{2}$/u.test(date)) missing.push('规范日期（YYYY-MM-DD）');
    if (missing.length) return { content: `登记财务收支还缺少：${[...new Set(missing)].join('、')}。虚构示例：“新增财务收支：类型=收入；分类=集体经营收入；摘要=示例场地租金；金额=1200.50；日期=2026-09-01；经办人=示例居民甲；凭证号=P-001”。请改用真实资料补充，我不会自行补填。`, provider: 'system', handled: true, needsConfirmation: true };
    const createdAt = this.now().toISOString();
    const record = {
      id: `ai-finance-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      date, type, category, summary, amount: amountCents / 100, amountCents, handler, voucherNumber,
      attachments: [], createdAt, updatedAt: createdAt, createdBy: 'AI 助理',
    };
    const typeLabel = type === 'income' ? '收入' : '支出';
    const action = this.queueControlledAction({
      type: 'finance_record_create', riskLevel: 'normal', module: '财务收支', object: { id: record.id, name: summary, type },
      summary: `将登记一笔财务${typeLabel}：${summary}；分类：${category}；金额：${formatMoney(amountCents)}；日期：${date}`,
      before: {}, after: { record }, proposedAt: createdAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

financeRecordUpdateProposal(database, message) {
    const requested = text(message);
    const body = requested.match(/(?:修改|更新|调整)(?:财务)?(?:收支|记录)[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (matched) fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const voucherNumber = fields.原凭证号 || fields.凭证号 || fields.凭证编号 || '';
    if (!voucherNumber) return { content: '修改财务收支必须提供当前唯一凭证号，例如“修改财务收支：凭证号=P-001；金额=1200.50”。为防止误改，我不会只按摘要、日期或金额定位。', provider: 'system', handled: true, needsConfirmation: true };
    const candidates = (database.finances || []).filter((item) => financeVoucherNumber(item) === voucherNumber);
    if (!candidates.length) return { content: `未找到凭证号为“${voucherNumber}”的财务记录。请核对凭证号后重新说明。`, provider: 'system', handled: true, needsConfirmation: true };
    if (candidates.length > 1) return { content: `凭证号“${voucherNumber}”匹配多笔财务记录，台账数据异常。请先进入财务收支页面人工核对，AI 不会修改。`, provider: 'system', handled: true, needsConfirmation: true };
    const beforeRecord = structuredClone(candidates[0]);
    const afterRecord = structuredClone(beforeRecord);
    const changes = [];
    const setValue = (label, key, value) => {
      if (!value || text(afterRecord[key]) === value) return;
      afterRecord[key] = value;
      changes.push(`${label}：“${text(beforeRecord[key]) || '未填写'}”→“${value}”`);
    };
    if (fields.分类 || fields.类别) setValue('分类', 'category', fields.分类 || fields.类别);
    if (fields.摘要 || fields.事由 || fields.说明) setValue('摘要', 'summary', fields.摘要 || fields.事由 || fields.说明);
    if (fields.经办人 || fields.经手人) setValue('经办人', 'handler', fields.经办人 || fields.经手人);
    if (fields.日期 || fields.发生日期 || fields.入账日期) {
      const date = fields.日期 || fields.发生日期 || fields.入账日期;
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return { content: '财务日期必须为 YYYY-MM-DD 格式。请核对后重新说明。', provider: 'system', handled: true, needsConfirmation: true };
      setValue('日期', 'date', date);
    }
    if (fields.新凭证号 || fields.新凭证编号) {
      const nextVoucher = fields.新凭证号 || fields.新凭证编号;
      if ((database.finances || []).some((item) => item !== candidates[0] && financeVoucherNumber(item) === nextVoucher)) return { content: `新凭证号“${nextVoucher}”已被其他财务记录使用。请换用未使用的凭证号。`, provider: 'system', handled: true, needsConfirmation: true };
      setValue('凭证号', 'voucherNumber', nextVoucher);
    }
    if (fields.金额 || fields.收支金额) {
      const amountCents = yuanToCents(fields.金额 || fields.收支金额);
      if (amountCents === null) return { content: '财务金额格式不正确。请使用元并保留最多两位小数。', provider: 'system', handled: true, needsConfirmation: true };
      if (financeAmountCents(beforeRecord) !== amountCents) {
        afterRecord.amountCents = amountCents;
        afterRecord.amount = amountCents / 100;
        changes.push(`金额：${formatMoney(financeAmountCents(beforeRecord))}→${formatMoney(amountCents)}`);
      }
    }
    if (!changes.length) return { content: `凭证号“${voucherNumber}”没有可执行的变更。可修改分类、摘要、金额、日期、经办人或新凭证号。`, provider: 'system', handled: true };
    const updatedAt = this.now().toISOString();
    afterRecord.updatedAt = updatedAt;
    const action = this.queueControlledAction({
      type: 'finance_record_update', riskLevel: 'normal', module: '财务收支', object: { id: text(beforeRecord.id) || voucherNumber, name: text(afterRecord.summary) || voucherNumber, voucherNumber },
      summary: `将修改财务记录“${voucherNumber}”：${changes.join('；')}`,
      before: { record: beforeRecord }, after: { record: afterRecord }, proposedAt: updatedAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

financeRecordsClearProposal(database, message) {
    const requested = text(message);
    if (!/(?:清空|清除)(?:全部)?(?:财务(?:收支)?台账|财务记录|收支台账)/u.test(requested)) return null;
    const beforeRecords = structuredClone(database.finances || []);
    if (!beforeRecords.length) return { content: '财务收支台账当前没有记录，无需清空。', provider: 'system', handled: true };
    const action = this.queueControlledAction({
      type: 'finance_records_clear', riskLevel: 'high', module: '财务收支', object: { id: 'finances', name: '财务收支台账', count: beforeRecords.length },
      summary: `将清空财务收支台账中的 ${beforeRecords.length} 笔记录。完整快照会保存在 AI 助理记录中，可手动撤销；确认期间如台账发生变化，系统将拒绝执行`,
      before: { records: beforeRecords }, after: { records: [] }, proposedAt: this.now().toISOString(),
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'high', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

villageNameUpdateProposal(database, message) {
    const requestedName = text(message).match(/(?:(?:社区|村居)名称|村名|村庄名称).{0,12}?(?:改成|修改为|设置为|换成)\s*(.+)$/u)?.[1]?.replace(/[。！!]+$/u, '').trim();
    if (!requestedName) return null;
    if (requestedName.length > 60) return { content: "村居名称不能超过 60 个字符。请精简后重新说明。", provider: 'system', handled: true, needsConfirmation: true };
    const previousName = text(database.settings?.villageName);
    if (previousName === requestedName) return { content: `村居名称已经是“${requestedName}”，无需修改。`, provider: 'system', handled: true };
    const action = this.queueControlledAction({
      type: 'settings_village_name_update', riskLevel: 'normal', module: '系统设置', object: { id: 'settings:villageName', name: "村居名称" },
      field: 'villageName', fieldLabel: "村居名称", valueKey: 'villageName', before: { villageName: previousName }, after: { villageName: requestedName }, proposedAt: this.now().toISOString(),
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'normal', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

workDeleteProposal(database, message) {
    const requested = text(message);
    const body = requested.match(/(?:删除|移除)(?:工作事项|工作任务|工作)[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const fields = {};
    for (const item of body.split(/[；;\n]/u)) {
      const matched = item.trim().match(/^([^=：:]+)[=：:]\s*(.+)$/u);
      if (matched) fields[text(matched[1]).replaceAll(' ', '')] = text(matched[2]);
    }
    const name = fields.名称 || fields.工作名称 || (!Object.keys(fields).length ? body.replace(/[。！!]+$/u, '').trim() : '');
    const number = fields.编号 || fields.工作编号 || '';
    if (!name && !number) return { content: '删除工作需要工作名称或唯一编号。推荐按“删除工作：编号=GZ-001”说明，避免误删。', provider: 'system', handled: true, needsConfirmation: true };
    const works = (database.workItems || []).filter((item) => !item.deletedAt && (!name || text(item.name) === name) && (!number || text(item.number) === number));
    const reference = number ? `编号为“${number}”` : `名称为“${name}”`;
    if (!works.length) return { content: `未找到${reference}且未删除的工作事项。请核对后重新说明，我不会按相似名称删除。`, provider: 'system', handled: true, needsConfirmation: true };
    if (works.length > 1) return { content: `找到 ${works.length} 项匹配工作。请补充唯一工作编号后再操作，避免误删。`, provider: 'system', handled: true, needsConfirmation: true };
    const beforeRecord = structuredClone(works[0]);
    const deletedAt = this.now().toISOString();
    const afterRecord = { ...structuredClone(beforeRecord), deletedAt, updatedAt: deletedAt };
    const action = this.queueControlledAction({
      type: 'work_item_soft_delete', riskLevel: 'high', module: '工作管理', object: { id: text(beforeRecord.id), name: text(beforeRecord.name), number: text(beforeRecord.number) },
      summary: `将删除工作“${text(beforeRecord.name)}”${text(beforeRecord.number) ? `（${text(beforeRecord.number)}）` : ''}，该工作会进入可恢复区`,
      before: { record: beforeRecord }, after: { record: afterRecord }, proposedAt: deletedAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'high', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  },

workBatchDeleteProposal(database, message) {
    const requested = text(message);
    const body = requested.match(/批量(?:删除|移除)(?:工作事项|工作任务|工作)[：:]\s*(.+)$/u)?.[1];
    if (!body) return null;
    const numberText = body.match(/(?:编号|工作编号)[=：:]\s*(.+)$/u)?.[1] || '';
    if (!numberText) return { content: '批量删除工作必须列出工作编号，例如“批量删除工作：编号=GZ-001、GZ-002”。我不会按名称批量删除。', provider: 'system', handled: true, needsConfirmation: true };
    const numbers = numberText.split(/[、,，\s]+/u).map(text).filter(Boolean);
    if (numbers.length < 2) return { content: '批量删除至少需要两个不同的工作编号；如只删除一项，请使用“删除工作：编号=GZ-001”。', provider: 'system', handled: true, needsConfirmation: true };
    if (new Set(numbers).size !== numbers.length) return { content: '批量删除的工作编号中有重复项。请去掉重复编号后重新说明。', provider: 'system', handled: true, needsConfirmation: true };
    const active = (database.workItems || []).filter((item) => !item.deletedAt);
    const byNumber = new Map(active.map((item) => [text(item.number), item]));
    const missing = numbers.filter((number) => !byNumber.has(number));
    if (missing.length) return { content: `未找到或已删除以下工作编号：${missing.join('、')}。为避免只删一部分，本批操作不会执行；请核对后重新说明。`, provider: 'system', handled: true, needsConfirmation: true };
    const deletedAt = this.now().toISOString();
    const beforeRecords = numbers.map((number) => structuredClone(byNumber.get(number)));
    const afterRecords = beforeRecords.map((record) => ({ ...structuredClone(record), deletedAt, updatedAt: deletedAt }));
    const action = this.queueControlledAction({
      type: 'work_items_soft_delete_batch', riskLevel: 'high', module: '工作管理', object: { id: numbers.join(','), name: `${numbers.length} 项工作`, numbers },
      summary: `将批量删除 ${numbers.length} 项工作（${numbers.join('、')}），全部移入可恢复区`,
      before: { records: beforeRecords }, after: { records: afterRecords }, proposedAt: deletedAt,
    });
    return { content: this.actionPreview(action), provider: 'system', handled: true, needsConfirmation: true, action: { type: 'confirm', riskLevel: 'high', confirmationsRequired: action.confirmationsRequired, before: action.before, after: action.after } };
  }
};
