'use strict';
// Existing assistant methods grouped by responsibility; invoked with the same service instance.
const { dutySchedule } = require('../../shared/duty-schedule');
const { text, yearFrom, financeAmountCents, financeRecordDate, formatMoney, personId, personName, personGroup, personIdentityCard, personHouseholdId, personRelationToHead, relationDescription, certificateCode, localDate, isResidentOverviewRequest, sanitizeFactValue, relationChildGender, isAllYearsPaymentRequest } = require('./helpers');

module.exports = {
answerDutyQuestion(database, message) {
    const requested = text(message);
    if (!/值班/u.test(requested) || !/(谁|哪些|人员|名单|轮到|值班表|安排|多少|几(?:个|人))/u.test(requested)) return null;
    if (/(安排|新增|添加|排班).{0,20}值班|值班.{0,20}(安排|新增|添加|排班)/u.test(requested)) return null;
    const date = this.resolveDutyDate(requested);
    if (!date) return { content: '请明确要查询哪一天的值班安排，例如“今天谁值班？”或“2026-09-02 谁值班？”。日期不明确时，我不会自行猜测。', provider: 'system', handled: true, needsConfirmation: true };
    const names = dutySchedule(database)[date];
    const dutyNames = Array.isArray(names) ? names : [];
    const evidence = this.buildRecordEvidence({
      title: `${date} 值班安排核对`, scope: '村里值班页面中该日期的当日排班台账',
      metricLabel: '已安排值班人员', metricValue: `${dutyNames.length} 人`,
      summary: [{ name: '排班日期', value: date }],
      records: dutyNames.map((name) => this.navigationEvidenceRecord({
        title: name, meta: date, value: '已安排值班', target: 'tab-duty', label: '村里值班', source: '当日排班台账', recordSource: { kind: 'duty', date },
      })),
      emptyMessage: `${date} 暂未安排值班人员。`,
    });
    if (!dutyNames.length) return { content: `${date} 暂未安排值班人员。查询范围：村里值班页面的当日排班台账。`, provider: 'system', handled: true, data: { date, names: [], queryEvidence: evidence } };
    if (/(多少|几(?:个|人))/u.test(requested)) return { content: `${date} 共安排 ${dutyNames.length} 名值班人员：${dutyNames.join('、')}。查询范围：村里值班页面的当日排班台账。`, provider: 'system', handled: true, data: { date, names: [...dutyNames], queryEvidence: evidence } };
    return { content: `${date} 的值班人员是：${dutyNames.join('、')}。查询范围：村里值班页面的当日排班台账。`, provider: 'system', handled: true, data: { date, names: [...dutyNames], queryEvidence: evidence } };
  },

answerContractExpiryQuestion(database, message) {
    const requested = text(message);
    if (!/(合同.{0,12}到期|到期.{0,12}合同)/u.test(requested)) return null;
    const today = localDate(this.now());
    const explicitYear = requested.match(/(?:19|20)\d{2}\s*(?=年)/u)?.[0].trim();
    const futureDays = Number(requested.match(/(?:未来|近|接下来)\s*(\d{1,3})\s*天/u)?.[1] || 0);
    const expiredOnly = /已到期/u.test(requested);
    let scope = '';
    let matched;
    if (explicitYear || /(今年|本年|本年度)/u.test(requested)) {
      const year = explicitYear || String(this.currentYear());
      scope = `${year} 年合同期满`;
      matched = (database.resourceContracts || []).filter((item) => text(item.endDate).startsWith(`${year}-`));
    } else if (futureDays > 0) {
      const end = localDate(new Date(this.now().getTime() + futureDays * 24 * 60 * 60 * 1000));
      scope = `从 ${today} 起未来 ${futureDays} 天内期满`;
      matched = (database.resourceContracts || []).filter((item) => text(item.endDate) >= today && text(item.endDate) <= end);
    } else if (expiredOnly) {
      scope = `截至 ${today} 已期满`;
      matched = (database.resourceContracts || []).filter((item) => text(item.endDate) && text(item.endDate) < today);
    } else {
      return { content: '请说明合同到期的时间范围，例如“2026 年有哪些到期合同？”、“未来 90 天有哪些到期合同？”或“已到期合同有哪些？”。范围不明确时，我不会自行猜测。', provider: 'system', handled: true, needsConfirmation: true };
    }
    const contracts = matched.sort((left, right) => text(left.endDate).localeCompare(text(right.endDate)) || text(left.name).localeCompare(text(right.name), 'zh-CN'));
    const evidenceRecords = contracts.map((item) => this.navigationEvidenceRecord({
      title: text(item.name) || '未命名合同',
      meta: [text(item.contractNumber), `结束日期 ${text(item.endDate) || '未填写'}`].filter(Boolean).join(' · '),
      value: text(item.endDate) || '未填写', target: 'tab-contract-fees', label: '资金发放中心', source: '合同发放台账', recordSource: { kind: 'contract', id: item.id },
    }));
    const evidence = this.buildRecordEvidence({
      title: `${scope}合同核对`, scope: '资源合同台账中的合同结束日期', metricLabel: '符合条件的合同', metricValue: `${contracts.length} 份`, records: evidenceRecords,
      emptyMessage: `未查到${scope}的资源合同。`,
    });
    if (!contracts.length) return { content: `未查到${scope}的资源合同。查询范围：资源合同台账中的合同结束日期。`, provider: 'system', handled: true, data: { contracts: [], queryEvidence: evidence } };
    const list = contracts.map((item) => `“${text(item.name) || '未命名合同'}”${text(item.contractNumber) ? `（${text(item.contractNumber)}）` : ''}，结束日期 ${text(item.endDate)}`).join('；');
    return { content: `查到 ${contracts.length} 份${scope}的资源合同：${list}。查询范围：资源合同台账中的合同结束日期。`, provider: 'system', handled: true, data: { contracts, queryEvidence: evidence } };
  },

answerContractReceiptQuestion(database, message) {
    const requested = text(message);
    if (/(?:登记|记录|新增)(?:承包人)?(?:缴费)?到账[：:]/u.test(requested)) return null;
    if (!/(合同|承包人)/u.test(requested) || !/(到账|缴费|收款|已缴|未缴)/u.test(requested)) return null;
    const contracts = (database.resourceContracts || []).filter((item) => {
      const name = text(item.name);
      const contractor = text(item.contractorName);
      return (name && requested.includes(name)) || (contractor && requested.includes(contractor));
    });
    const longestMatch = Math.max(0, ...contracts.map((item) => Math.max(text(item.name).length, text(item.contractorName).length)));
    const candidates = contracts.filter((item) => Math.max(text(item.name).length, text(item.contractorName).length) === longestMatch);
    if (!candidates.length) return { content: '请补充要查询的真实合同名称或承包人名称。虚构示例：“示例鱼塘承包合同是否到账？”。对象不明确时，我不会自行匹配。', provider: 'system', handled: true, needsConfirmation: true };
    if (candidates.length > 1) return { content: `查到多份可能的合同，请补充合同名称：${candidates.map((item) => `“${text(item.name) || '未命名合同'}”`).join('、')}。`, provider: 'system', handled: true, needsConfirmation: true };
    const contract = candidates[0];
    const receipt = (database.contractFeeReceipts || []).find((item) => text(item.contractId) === text(contract.id));
    const contractName = `“${text(contract.name) || '未命名合同'}”`;
    const evidence = this.buildRecordEvidence({
      title: `${contractName}到账核对`, scope: '资金发放中心的承包人缴费到账台账', metricLabel: '已登记到账', metricValue: receipt ? formatMoney(receipt.amountCents) : '暂无记录',
      summary: [{ name: '合同应缴金额', value: formatMoney(contract.amountCents) }],
      records: receipt ? [this.navigationEvidenceRecord({ title: text(contract.name) || '未命名合同', meta: `到账日期 ${text(receipt.receivedDate) || '未填写'}`, value: formatMoney(receipt.amountCents), target: 'tab-contract-fees', label: '资金发放中心', source: '承包人缴费到账台账', recordSource: { kind: 'contract', id: contract.id } })] : [],
      emptyMessage: '尚未登记承包人缴费到账记录；这不等同于认定对方未缴。',
    });
    if (!receipt) return { content: `${contractName}尚未登记承包人缴费到账记录。查询范围：资金发放中心的承包人缴费到账台账；这不等同于认定对方未缴。`, provider: 'system', handled: true, data: { contract, receipt: null, queryEvidence: evidence } };
    return {
      content: `${contractName}已登记到账 ${formatMoney(receipt.amountCents)}，到账日期 ${text(receipt.receivedDate) || '未填写'}。合同应缴金额为 ${formatMoney(contract.amountCents)}。查询范围：资金发放中心的承包人缴费到账台账。`,
      provider: 'system', handled: true, data: { contract, receipt, queryEvidence: evidence },
    };
  },

answerPartyMemberQuestion(database, message) {
    const requested = text(message);
    if (!/党员/u.test(requested) || !/(是不是|是否是|党员吗|党员阶段|党员类型|党内职务|担任什么)/u.test(requested)) return null;
    const members = (database.partyMembers || []).map((item) => ({
      id: text(item?.id || item?.personId || item?.person_id || item?.id_card),
      name: text(item?.name || item?.member_name || item?.displayName),
      groupName: text(item?.village_group || item?.villageGroup || item?.group || item?.group_name),
      stage: text(item?.stage || item?.party_stage),
      duty: text(item?.duty || item?.party_duty),
    })).filter((item) => item.name && requested.includes(item.name));
    const longest = Math.max(0, ...members.map((item) => item.name.length));
    const candidates = members.filter((item) => item.name.length === longest);
    const groupMatches = candidates.filter((item) => item.groupName && requested.includes(item.groupName));
    const matched = groupMatches.length ? groupMatches : candidates;
    if (!matched.length) return { content: "我没有识别出要查询的党员姓名。请补充姓名；如果有同名人员，请同时说明居民小组。", provider: 'system', handled: true, needsConfirmation: true };
    if (matched.length > 1) return { content: `系统中有多位同名党员，请确认要查询哪一位：${matched.map((item) => `${item.name}${item.groupName ? `（${item.groupName}）` : ''}`).join('、')}。`, provider: 'system', handled: true, needsConfirmation: true };
    const member = matched[0];
    const details = [member.stage && `党员阶段：${member.stage}`, member.duty && `党内职务：${member.duty}`].filter(Boolean);
    const evidence = this.buildRecordEvidence({
      title: `“${member.name}”党员档案核对`, scope: "党员管理台账中与该姓名和居民小组匹配的党员记录",
      metricLabel: '党员档案状态', metricValue: member.stage || '阶段未登记',
      summary: [{ name: '党内职务', value: member.duty || '未登记' }, { name: "居民小组", value: member.groupName || '未登记' }],
      records: [this.navigationEvidenceRecord({
        title: member.name, meta: member.groupName || "居民小组未登记", value: member.stage || '党员阶段未登记',
        target: 'tab-party', label: '党员管理', source: '党员管理台账', filters: { query: member.name },
      })],
      emptyMessage: `党员管理台账中未查到“${member.name}”的记录。`,
    });
    return { content: `“${member.name}”已登记在党员档案中。${details.length ? details.join('；') : '党员阶段和党内职务暂未填写。'} 查询范围：党员管理台账。`, provider: 'system', handled: true, data: { member, queryEvidence: evidence } };
  },

answerResidentOverview(database, message) {
    const requested = text(message);
    if (!isResidentOverviewRequest(requested)) return null;
    const resolved = this.resolveRecipient(database, requested);
    if (resolved.kind === 'ambiguous') {
      const choices = resolved.candidates.map(candidate => `${candidate.name}${candidate.groupName ? `（${candidate.groupName}）` : ''}`).join('、');
      return { content: `系统中有多位同名居民，请补充居民小组后再查询：${choices}。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    if (resolved.kind !== 'resident') {
      return { content: "请告诉我要查询哪位居民；如果有同名人员，请同时说明居民小组。", provider: 'system', handled: true, needsConfirmation: true };
    }
    const person = (database.personnel || []).find(item => personId(item) === resolved.recipient.id)
      || (database.personnel || []).find(item => personName(item) === resolved.recipient.name && personGroup(item) === resolved.recipient.groupName);
    const fields = [
      ['姓名', personName(person)],
      ["居民小组", personGroup(person)],
      ['户号', personHouseholdId(person)],
      ['与户主关系', personRelationToHead(person)],
      ['性别', text(person?.gender || person?.sex)],
      ['出生日期', text(person?.birth_date || person?.birthDate || person?.birthday)],
      ['户籍状态', text(person?.household_status || person?.householdStatus || person?.status)],
    ].filter(([, value]) => value);
    const label = `${resolved.recipient.name}${resolved.recipient.groupName ? `（${resolved.recipient.groupName}）` : ''}`;
    const evidence = this.buildRecordEvidence({
      title: `${label}居民基本情况`,
      scope: '本机居民一户一档中的当前登记资料',
      metricLabel: '档案状态',
      metricValue: '已找到 1 条',
      summary: fields.slice(1).map(([name, value]) => ({ name, value })),
      records: [this.navigationEvidenceRecord({
        title: resolved.recipient.name,
        meta: [personGroup(person), personHouseholdId(person) && `户号：${personHouseholdId(person)}`].filter(Boolean).join(' · '),
        value: personRelationToHead(person) ? `与户主关系：${personRelationToHead(person)}` : '与户主关系未登记',
        target: 'tab-personnel', label: '居民一户一档', source: '居民档案', filters: { query: resolved.recipient.name },
      })],
    });
    return {
      content: `已在本机居民档案中找到“${label}”：${fields.map(([name, value]) => `${name}：${value}`).join('；')}。`,
      provider: 'system', handled: true, data: { resident: sanitizeFactValue(person), queryEvidence: evidence },
    };
  },

answerIdentityCardQuestion(database, message) {
    const requested = text(message);
    if (!/(身份证(?:号码|号)?|证件号码|身份号码|居民身份证)/u.test(requested)) return null;
    const resolved = this.resolveRecipient(database, requested);
    if (resolved.kind === 'ambiguous') {
      const choices = resolved.candidates.map((candidate) => `${candidate.name}${candidate.groupName ? `（${candidate.groupName}）` : ''}`).join('、');
      return { content: `系统中有多位同名居民，请补充居民小组后再查询身份证号码：${choices}。我不会自行猜测。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    if (resolved.kind !== 'resident') {
      return { content: "请提供要查询的居民姓名；如有同名人员，请同时说明居民小组。我会仅在本机居民档案中核对，不会交给在线 AI。", provider: 'system', handled: true, needsConfirmation: true };
    }
    const person = (database.personnel || []).find((item) => personId(item) === resolved.recipient.id)
      || (database.personnel || []).find((item) => personName(item) === resolved.recipient.name && personGroup(item) === resolved.recipient.groupName);
    const identityCard = personIdentityCard(person);
    const personLabel = `“${resolved.recipient.name}”${resolved.recipient.groupName ? `（${resolved.recipient.groupName}）` : ''}`;
    const evidence = this.buildRecordEvidence({
      title: `${personLabel}居民档案核对`, scope: '本机居民一户一档中与该居民精确匹配的档案记录',
      metricLabel: '身份证号码', metricValue: identityCard || '未登记',
      summary: [{ name: "居民小组", value: resolved.recipient.groupName || '未登记' }],
      records: [this.navigationEvidenceRecord({
        title: resolved.recipient.name, meta: resolved.recipient.groupName || "居民小组未登记", value: identityCard || '身份证号码未登记',
        target: 'tab-personnel', label: '居民一户一档', source: '居民档案', filters: { query: resolved.recipient.name },
      })],
      emptyMessage: `${personLabel}的居民档案尚未登记身份证号码。`,
    });
    if (!identityCard) return { content: `${personLabel}的居民档案尚未登记身份证号码。查询范围：本机居民一户一档。`, provider: 'system', handled: true, data: { person: resolved.recipient, identityCard: '', queryEvidence: evidence } };
    return { content: `${personLabel}的身份证号码是：${identityCard}。查询范围：本机居民一户一档，未发送给在线 AI。`, provider: 'system', handled: true, data: { person: resolved.recipient, identityCard, queryEvidence: evidence } };
  },

answerResidentRelationshipQuestion(database, message, matchedNames) {
    const requested = text(message);
    if (!/(?:什么|有何|是否|是不是|能否确认).{0,8}(?:关系|关联)|(?:关系|关联|同户|同一户|亲属|家庭成员|户主关系)/u.test(requested)) return null;
    const residents = (database.personnel || []).map((person) => ({
      id: personId(person), name: personName(person), groupName: personGroup(person),
      householdId: personHouseholdId(person), relationToHead: personRelationToHead(person),
    })).filter((item) => item.name);
    const names = matchedNames || [...new Set(residents.filter((item) => requested.includes(item.name)).map((item) => item.name))]
      .sort((left, right) => right.length - left.length);
    if (!names.length) return { content: "请同时说明要核对的居民姓名。虚构示例：“示例居民甲和示例居民乙是什么关系？”，实际查询时请换成档案中的真实姓名。我会只按本机居民档案中的户号和户主关系核对，不会猜测。", provider: 'system', handled: true, needsConfirmation: true };

    const resolveNamedResident = (name) => {
      const candidates = residents.filter((item) => item.name === name);
      const grouped = candidates.filter((item) => item.groupName && requested.includes(item.groupName));
      const matched = grouped.length === 1 ? grouped : candidates;
      return matched.length === 1 ? { kind: 'resident', resident: matched[0] } : { kind: 'ambiguous', candidates: matched };
    };

    if (names.length === 1) {
      const result = resolveNamedResident(names[0]);
      if (result.kind === 'ambiguous') return { content: `系统中有多位“${names[0]}”，请补充居民组后再查询户主关系：${result.candidates.map((item) => `${item.name}${item.groupName ? `（${item.groupName}）` : ''}`).join('、')}。`, provider: 'system', handled: true, needsConfirmation: true };
      const resident = result.resident;
      if (!/(户主关系|与户主|家庭成员|同户)/u.test(requested)) return { content: `请再说明另一位居民的真实姓名，例如“${resident.name}和另一位居民是什么关系？”。我会根据本机户号和与户主关系核对，不会推测。`, provider: 'system', handled: true, needsConfirmation: true };
      if (!resident.relationToHead) return { content: `“${resident.name}”的居民档案尚未登记“与户主关系”，暂时无法核实家庭关系。查询范围：本机居民一户一档。`, provider: 'system', handled: true, data: { resident } };
      return { content: `“${resident.name}”${resident.groupName ? `（${resident.groupName}）` : ''}在居民档案中的与户主关系为“${resident.relationToHead}”。查询范围：本机居民一户一档。`, provider: 'system', handled: true, data: { resident } };
    }

    const [firstName, secondName] = names.slice(0, 2);
    const first = resolveNamedResident(firstName);
    const second = resolveNamedResident(secondName);
    const ambiguous = [first, second].find((item) => item.kind === 'ambiguous');
    if (ambiguous) {
      const candidateNames = ambiguous.candidates.map((item) => `${item.name}${item.groupName ? `（${item.groupName}）` : ''}`).join('、');
      return { content: `关系查询中存在同名居民，请补充居民组后再核对：${candidateNames}。我不会自行选择同名人员。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    const left = first.resident;
    const right = second.resident;
    const labels = `“${left.name}”${left.groupName ? `（${left.groupName}）` : ''}、“${right.name}”${right.groupName ? `（${right.groupName}）` : ''}`;
    const relationshipEvidence = (conclusion, summary = []) => this.buildRecordEvidence({
      title: '居民家庭关系核对',
      scope: '本机居民一户一档中两位居民的户号与户主关系字段',
      metricLabel: '档案关系结论',
      metricValue: conclusion,
      summary,
      records: [left, right].map((resident) => this.navigationEvidenceRecord({
        title: resident.name,
        meta: [resident.groupName, resident.householdId ? `已登记户号` : '户号未登记'].filter(Boolean).join(' · '),
        value: resident.relationToHead ? `与户主关系：${resident.relationToHead}` : '与户主关系未登记',
        target: 'tab-personnel', label: '居民一户一档', source: '居民档案', filters: { query: resident.name },
      })),
    });
    if (!left.householdId || !right.householdId) {
      const evidence = relationshipEvidence('无法确认', [{ name: '户号核对', value: '至少一人未登记' }]);
      return { content: `${labels}的居民档案至少有一人未登记户号，无法依据台账确认两人的家庭关系。我不会按姓名、年龄或常识猜测。查询范围：本机居民一户一档。`, provider: 'system', handled: true, data: { left, right, queryEvidence: evidence } };
    }
    if (left.householdId !== right.householdId) {
      const evidence = relationshipEvidence('无法确认', [{ name: '户号核对', value: '不同户号' }]);
      return { content: `${labels}登记在不同户号下，当前居民档案不能确认二人存在直接家庭关系。我不会推测。查询范围：本机居民一户一档。`, provider: 'system', handled: true, data: { left, right, queryEvidence: evidence } };
    }
    const shared = `两人登记为同一户`;
    const sameHouseholdSummary = [{ name: '户号核对', value: '同一户' }];
    const leftHead = /^(?:户主|户主本人)$/u.test(left.relationToHead);
    const rightHead = /^(?:户主|户主本人)$/u.test(right.relationToHead);
    if (leftHead && !rightHead && right.relationToHead) {
      const relationship = relationDescription(right.relationToHead);
      const evidence = relationshipEvidence(`${right.name}是${left.name}的${relationship}`, sameHouseholdSummary);
      return { content: `${shared}。档案标注：${left.name}为户主；${right.name}与户主关系为“${right.relationToHead}”。因此可直接确认：${right.name}是${left.name}的${relationship}。查询范围：本机居民一户一档，未发送给在线 AI。`, provider: 'system', handled: true, data: { left, right, relationship, queryEvidence: evidence } };
    }
    if (rightHead && !leftHead && left.relationToHead) {
      const relationship = relationDescription(left.relationToHead);
      const evidence = relationshipEvidence(`${left.name}是${right.name}的${relationship}`, sameHouseholdSummary);
      return { content: `${shared}。档案标注：${right.name}为户主；${left.name}与户主关系为“${left.relationToHead}”。因此可直接确认：${left.name}是${right.name}的${relationship}。查询范围：本机居民一户一档，未发送给在线 AI。`, provider: 'system', handled: true, data: { left, right, relationship, queryEvidence: evidence } };
    }
    const leftGender = relationChildGender(left.relationToHead);
    const rightGender = relationChildGender(right.relationToHead);
    if (leftGender && rightGender) {
      const relationship = leftGender === 'male' && rightGender === 'male' ? '兄弟'
        : leftGender === 'female' && rightGender === 'female' ? '姐妹' : '兄妹或姐弟';
      const evidence = relationshipEvidence(relationship, sameHouseholdSummary);
      return {
        content: `${shared}。档案标注：${left.name}与户主关系为“${left.relationToHead}”，${right.name}与户主关系为“${right.relationToHead}”。二人均为同一户主的子女，因此可确认二人是${relationship}关系。查询依据：本机居民一户一档。`,
        provider: 'system', handled: true, data: { left, right, relationship, queryEvidence: evidence },
      };
    }
    const leftDetail = left.relationToHead ? `${left.name}与户主关系为“${left.relationToHead}”` : `${left.name}未填写与户主关系`;
    const rightDetail = right.relationToHead ? `${right.name}与户主关系为“${right.relationToHead}”` : `${right.name}未填写与户主关系`;
    const evidence = relationshipEvidence('无法确认', sameHouseholdSummary);
    return { content: `${shared}；${leftDetail}，${rightDetail}。档案没有登记二人之间的直接关系，无法仅依据这些字段确认亲属称谓，我不会猜测。查询范围：本机居民一户一档。`, provider: 'system', handled: true, data: { left, right, queryEvidence: evidence } };
  },

answerLandAreaQuestion(database, message) {
    const requested = text(message);
    if (/^(?:新建|新增|登记)(?:一块)?(?:地块|土地|确权记录)[：:]/u.test(requested)) return null;
    if (!/(土地|地块|确权)/u.test(requested) || !/(总面积|面积.{0,8}(多少|几)|多少.{0,8}面积|几亩)/u.test(requested)) return null;
    const parcels = database.landParcel?.length ? database.landParcel : (database.lands || []);
    const totalArea = parcels.reduce((sum, parcel) => {
      const value = Number(String(parcel?.area ?? parcel?.areaMu ?? parcel?.acreage ?? 0).replace(/[亩,，\s]/gu, ''));
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0);
    const areaOf = (parcel) => {
      const value = Number(String(parcel?.area ?? parcel?.areaMu ?? parcel?.acreage ?? 0).replace(/[亩,，\s]/gu, ''));
      return Number.isFinite(value) ? value : 0;
    };
    const evidence = this.buildRecordEvidence({
      title: '土地确权面积核对', scope: '土地承包确权台账中的全部地块记录', metricLabel: '确权面积合计', metricValue: `${totalArea.toFixed(2)} 亩`,
      summary: [{ name: '已登记地块', value: `${parcels.length} 块` }],
      records: parcels.map((parcel) => this.navigationEvidenceRecord({
        title: text(parcel.parcel_name || parcel.land_name || parcel.name || parcel.parcel_code || parcel.code || parcel.id) || '未命名地块',
        meta: text(parcel.parcel_code || parcel.code), value: `${areaOf(parcel).toFixed(2)} 亩`, target: 'tab-land', label: '土地承包确权', source: '土地确权台账', filters: { query: text(parcel.parcel_name || parcel.land_name || parcel.name || parcel.parcel_code || parcel.code || parcel.id) },
      })),
      emptyMessage: '土地确权台账中暂未登记地块，因此无法统计总面积。',
    });
    if (!parcels.length) return { content: '土地确权台账中暂未登记地块，因此无法统计总面积。', provider: 'system', handled: true, data: { count: 0, totalArea: 0, queryEvidence: evidence } };
    return { content: `当前土地确权台账共登记 ${parcels.length} 块地块，面积合计 ${totalArea.toFixed(2)} 亩。统计范围：土地承包确权台账中的全部地块记录。`, provider: 'system', handled: true, data: { count: parcels.length, totalArea, queryEvidence: evidence } };
  },

answerLandContractorQuestion(database, message) {
    const requested = text(message);
    if (/^(?:新建|新增|登记)(?:一块)?(?:地块|土地|确权记录)[：:]/u.test(requested)) return null;
    if (!/(承包|地块|土地|田地)/u.test(requested) || !/(哪些|哪几|多少|几块|几亩|面积)/u.test(requested)) return null;
    const resolved = this.resolveRecipient(database, requested);
    if (resolved.kind === 'ambiguous') {
      const choices = resolved.candidates.map((candidate) => `${candidate.name}${candidate.groupName ? `（${candidate.groupName}）` : ''}`).join('、');
      return { content: `系统中有多位同名人员，请确认要查询哪一位承包人：${choices}。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    if (resolved.kind !== 'resident') return null;
    const person = (database.personnel || []).find((item) => personId(item) === resolved.recipient.id);
    const identifiers = new Set([text(person?.id_card), text(person?.idCard), text(person?.identityCard), text(person?.id)].filter(Boolean));
    if (!identifiers.size) return { content: `“${resolved.recipient.name}”的居民档案未登记可用于土地关联的身份证号，暂时无法核对其承包地块。`, provider: 'system', handled: true, needsConfirmation: true };
    const parcels = database.landParcel?.length ? database.landParcel : (database.lands || []);
    const matches = parcels.filter((parcel) => {
      const contractorIds = Array.isArray(parcel?.contractorIds) ? parcel.contractorIds : (parcel?.contractorId ? [parcel.contractorId] : []);
      return contractorIds.some((id) => identifiers.has(text(id)));
    });
    const areaOf = (parcel) => {
      const value = Number(String(parcel?.area ?? parcel?.areaMu ?? parcel?.acreage ?? 0).replace(/[亩,，\s]/gu, ''));
      return Number.isFinite(value) ? value : 0;
    };
    const evidence = this.buildRecordEvidence({
      title: `“${resolved.recipient.name}”承包地核对`, scope: '土地承包确权台账中承包人关联的地块；未关联地块不计入', metricLabel: '关联面积合计', metricValue: `${matches.reduce((sum, parcel) => sum + areaOf(parcel), 0).toFixed(2)} 亩`,
      summary: [{ name: '关联地块', value: `${matches.length} 块` }],
      records: matches.map((parcel) => this.navigationEvidenceRecord({
        title: text(parcel.parcel_name || parcel.land_name || parcel.name || parcel.parcel_code || parcel.code || parcel.id) || '未命名地块',
        meta: text(parcel.parcel_code || parcel.code), value: `${areaOf(parcel).toFixed(2)} 亩`, target: 'tab-land', label: '土地承包确权', source: '土地确权台账', filters: { query: text(parcel.parcel_name || parcel.land_name || parcel.name || parcel.parcel_code || parcel.code || parcel.id) },
      })),
      emptyMessage: `土地确权台账中未查到关联“${resolved.recipient.name}”的地块。`,
    });
    if (!matches.length) return { content: `土地确权台账中未查到关联“${resolved.recipient.name}”的地块。查询依据：台账承包人关联的身份证标识；未关联地块不会被计入。`, provider: 'system', handled: true, data: { person: resolved.recipient, parcels: [], queryEvidence: evidence } };
    const totalArea = matches.reduce((sum, parcel) => sum + areaOf(parcel), 0);
    const list = matches.slice(0, 10).map((parcel) => `“${text(parcel.parcel_name || parcel.land_name || parcel.name || parcel.parcel_code || parcel.code || parcel.id) || '未命名地块'}”${areaOf(parcel) ? `（${areaOf(parcel).toFixed(2)} 亩）` : ''}`).join('、');
    const more = matches.length > 10 ? `；其余 ${matches.length - 10} 块请进入土地承包确权查看。` : '。';
    return { content: `“${resolved.recipient.name}”关联 ${matches.length} 块承包地，面积合计 ${totalArea.toFixed(2)} 亩：${list}${more} 查询范围：土地承包确权台账中承包人关联的地块。`, provider: 'system', handled: true, data: { person: resolved.recipient, parcels: matches, totalArea, queryEvidence: evidence } };
  },

answerWorkStatusQuestion(database, message) {
    const requested = text(message);
    if (!/(工作事项|工作任务|工作管理|工作)/u.test(requested)) return null;
    const status = ['未开始', '进行中', '已完成', '已归档'].find((item) => requested.includes(item));
    if (!status || !/(哪些|哪几|多少|几项|有|查看|列出)/u.test(requested)) return null;
    const works = (database.workItems || []).filter((item) => !item.deletedAt && text(item.status) === status)
      .sort((left, right) => text(left.updatedAt).localeCompare(text(right.updatedAt)));
    const evidence = this.buildRecordEvidence({
      title: `“${status}”工作事项核对`, scope: '工作管理台账中状态为该值、且未进入可恢复区的工作事项',
      metricLabel: '符合条件的工作', metricValue: `${works.length} 项`,
      summary: [{ name: '已排除', value: '回收状态工作' }],
      records: works.map((item) => this.navigationEvidenceRecord({
        title: text(item.name) || '未命名工作',
        meta: [text(item.number), text(item.responsiblePerson) && `责任人：${text(item.responsiblePerson)}`].filter(Boolean).join(' · '),
        value: text(item.status) || '未填写状态', target: 'tab-work-management', label: '工作管理', source: '工作管理台账',
        recordSource: { kind: 'work', id: text(item.id) },
      })),
      emptyMessage: `当前没有状态为“${status}”的工作事项。`,
    });
    if (!works.length) return { content: `当前没有状态为“${status}”的工作事项。查询范围：工作管理台账，已排除回收状态的工作。`, provider: 'system', handled: true, data: { status, works: [], queryEvidence: evidence } };
    const list = works.slice(0, 10).map((item) => `“${text(item.name) || '未命名工作'}”${text(item.number) ? `（${text(item.number)}）` : ''}${text(item.responsiblePerson) ? `，责任人：${text(item.responsiblePerson)}` : ''}`).join('；');
    const more = works.length > 10 ? `；其余 ${works.length - 10} 项请进入工作管理查看。` : '。';
    return { content: `当前共有 ${works.length} 项“${status}”工作：${list}${more} 查询范围：工作管理台账，已排除回收状态的工作。`, provider: 'system', handled: true, data: { status, works, queryEvidence: evidence } };
  },

answerFinalDocumentQuestion(database, message) {
    const requested = text(message);
    if (!/(公文|草稿|文档)/u.test(requested) || !/(定稿|已定稿|final)/iu.test(requested)) return null;
    const documents = (database.documentDrafts || []).filter((item) => text(item.status) === 'final' && !item.archivedAt)
      .sort((left, right) => text(right.updatedAt).localeCompare(text(left.updatedAt)));
    const evidence = this.buildRecordEvidence({
      title: '已定稿公文核对', scope: '公文拟写台账中状态为“定稿”、且未归档的公文记录',
      metricLabel: '符合条件的公文', metricValue: `${documents.length} 份`,
      summary: [{ name: '已排除', value: '归档记录' }],
      records: documents.map((item) => this.navigationEvidenceRecord({
        title: text(item.title) || '未命名公文', meta: [text(item.documentKind), text(item.updatedAt) && `更新于 ${text(item.updatedAt).slice(0, 10)}`].filter(Boolean).join(' · '),
        value: '已定稿', target: 'tab-document-drafting', label: '公文拟写', source: '公文拟写台账', recordSource: { kind: 'document', id: text(item.id) },
      })),
      emptyMessage: '当前没有未归档的已定稿公文。',
    });
    if (!documents.length) return { content: '当前没有未归档的已定稿公文。查询范围：公文拟写台账，已排除归档记录。', provider: 'system', handled: true, data: { documents: [], queryEvidence: evidence } };
    const list = documents.slice(0, 10).map((item) => `“${text(item.title) || '未命名公文'}”${text(item.documentKind) ? `（${text(item.documentKind)}）` : ''}`).join('；');
    const more = documents.length > 10 ? `；其余 ${documents.length - 10} 份请进入公文拟写查看。` : '。';
    return { content: `当前有 ${documents.length} 份未归档的已定稿公文：${list}${more} 查询范围：公文拟写台账，已排除归档记录。`, provider: 'system', handled: true, data: { documents, queryEvidence: evidence } };
  },

answerCertificateQuestion(database, message) {
    const requested = text(message);
    if (!/证明/u.test(requested) || /^(?:删除|移除|新增|开具)(?:证明(?:记录)?)[：:]/u.test(requested) || /(打开|进入|跳转|去).{0,14}证明/u.test(requested)) return null;
    if (!/(最近|哪些|哪几|多少|几条|列表|清单|记录|历史)/u.test(requested)) return null;
    const records = [...(database.certificates || [])].sort((left, right) => text(right.issuedAt || right.createdAt || right.date).localeCompare(text(left.issuedAt || left.createdAt || left.date)));
    const personNameQuery = (database.personnel || []).map(personName).filter((name) => name && requested.includes(name)).sort((left, right) => right.length - left.length)[0];
    const matched = personNameQuery ? records.filter((item) => text(item.personName || item.name) === personNameQuery) : records;
    const evidence = this.buildRecordEvidence({
      title: personNameQuery ? `“${personNameQuery}”证明开具记录核对` : '证明开具记录核对',
      scope: personNameQuery ? '证明开具历史台账中姓名精确匹配的记录' : '证明开具历史台账中的全部记录',
      metricLabel: '符合条件的记录', metricValue: `${matched.length} 条`,
      summary: personNameQuery ? [{ name: '查询对象', value: personNameQuery }] : [],
      records: matched.map((item) => {
        const code = certificateCode(item) || '未编号';
        const recipient = text(item.personName || item.name);
        const type = text(item.templateName || item.templateTitle || item.type) || '未填写类型';
        return this.navigationEvidenceRecord({
          title: code, meta: [recipient, type, text(item.issuedAt || item.createdAt || item.date).slice(0, 10)].filter(Boolean).join(' · '),
          value: '已开具', target: 'tab-certificate', label: '证明开具', source: '证明开具历史台账', recordSource: { kind: 'certificate', query: code === '未编号' ? recipient : code },
        });
      }),
      emptyMessage: personNameQuery ? `证明开具历史中未查到“${personNameQuery}”的记录。` : '当前没有已登记的证明开具记录。',
    });
    if (!records.length) return { content: '当前没有已登记的证明开具记录。查询范围：证明开具历史台账。', provider: 'system', handled: true, data: { records: [], queryEvidence: evidence } };
    if (!matched.length) return { content: `证明开具历史中未查到“${personNameQuery}”的记录。查询范围：证明开具历史台账。`, provider: 'system', handled: true, data: { records: [], queryEvidence: evidence } };
    const list = matched.slice(0, 10).map((item) => {
      const code = certificateCode(item) || '未编号';
      const type = text(item.templateName || item.templateTitle || item.type) || '未填写类型';
      const recipient = text(item.personName || item.name);
      const issuedAt = text(item.issuedAt || item.createdAt || item.date);
      return `“${code}”${recipient ? `，${recipient}` : ''}，${type}${issuedAt ? `，${issuedAt.slice(0, 10)}` : ''}`;
    }).join('；');
    const subject = personNameQuery ? `“${personNameQuery}”` : '当前';
    const more = matched.length > 10 ? `；其余 ${matched.length - 10} 条请进入证明开具查看。` : '。';
    return { content: `${subject}共有 ${matched.length} 条证明开具记录：${list}${more} 查询范围：证明开具历史台账。`, provider: 'system', handled: true, data: { records: matched, personName: personNameQuery || '', queryEvidence: evidence } };
  },

answerFinanceSummaryQuestion(database, message) {
    const requested = text(message);
    if (/^(?:新建|新增|登记|修改|更新|调整)(?:财务)?(?:收支|收入|支出|记录)[：:]/u.test(requested)) return null;
    const wantsCategoryBreakdown = /(?:分类|类别).{0,8}(?:明细|汇总|分别|多少)|(?:按|按照).{0,8}(?:分类|类别)/u.test(requested);
    if (!/(财务|收支|收入|支出)/u.test(requested) || (!/(多少|金额|合计|总额|结余)/u.test(requested) && !wantsCategoryBreakdown)) return null;
    const { resolvePeriod, inPeriod } = require('./period');
    const period = resolvePeriod(requested, this.now());
    if (period?.error) return {content:period.error,provider:'system',handled:true,needsConfirmation:true};
    const year = period?.year;
    if (!year) return { content: '请告诉我需要查询哪一年，例如“2026 年财务收入、支出和结余分别是多少？”。年度不明确时，我不会自行猜测。', provider: 'system', handled: true, needsConfirmation: true };
    const wantsIncome = /收入/u.test(requested);
    const wantsExpense = /支出/u.test(requested);
    const wantsBalance = /结余|收支/u.test(requested);
    if (/物业|小区|业主缴/.test(requested)) return {provider:'system', handled:true, content:'请明确小区全名、物业账本和年度。'};
    const source = database.finances?.length ? database.finances : database.financeRecords || [];
    const records = source.filter(r => !r.voidedAt && !r.deletedAt && inPeriod(financeRecordDate(r), period))
      .map(r => r.type ? r : {...r, type:r.recordType});
    const income = records.filter((record) => text(record.type) === 'income').reduce((sum, record) => sum + financeAmountCents(record), 0);
    const expense = records.filter((record) => text(record.type) === 'expense').reduce((sum, record) => sum + financeAmountCents(record), 0);
    const incomeCount = records.filter((record) => text(record.type) === 'income').length;
    const expenseCount = records.filter((record) => text(record.type) === 'expense').length;
    const scope = '财务收支台账中日期属于该查询时段、类型明确为“收入”或“支出”的记录';
    const financeEvidenceRecords = (items) => items.map((record) => {
      const financeQuery = text(record.summary || record.title || record.category || record.categoryName) || '未填写摘要';
      return this.navigationEvidenceRecord({
        title: financeQuery,
        meta: [text(record.type) === 'income' ? '收入' : text(record.type) === 'expense' ? '支出' : '未标注类型', text(record.category || record.categoryName), text(financeRecordDate(record))].filter(Boolean).join(' · '),
        value: formatMoney(financeAmountCents(record)), target: 'tab-finance', label: '财务收支', source: '财务收支台账', filters: { query: financeQuery },
      });
    });
    if (wantsCategoryBreakdown) {
      const filtered = records.filter((record) => {
        const type = text(record.type);
        return (type === 'income' || type === 'expense')
          && (!(wantsIncome && !wantsExpense) || type === 'income')
          && (!(wantsExpense && !wantsIncome) || type === 'expense');
      });
      const categories = new Map();
      for (const record of filtered) {
        const typeLabel = text(record.type) === 'income' ? '收入' : '支出';
        const category = text(record.category || record.categoryName) || '未分类';
        const key = wantsIncome !== wantsExpense ? category : `${typeLabel} · ${category}`;
        const current = categories.get(key) || { key, amountCents: 0, count: 0 };
        current.amountCents += financeAmountCents(record); current.count += 1; categories.set(key, current);
      }
      const rows = [...categories.values()].sort((left, right) => right.amountCents - left.amountCents || left.key.localeCompare(right.key, 'zh-CN'));
      const subject = wantsIncome && !wantsExpense ? '收入' : wantsExpense && !wantsIncome ? '支出' : '收支';
      const evidence = this.buildRecordEvidence({
        title: `${period.label}财务${subject}分类核对`, scope, metricLabel: '符合条件的记录', metricValue: `${filtered.length} 笔`,
        summary: rows.map((row) => ({ name: `${row.key} · ${row.count} 笔`, value: formatMoney(row.amountCents) })), records: financeEvidenceRecords(filtered),
        emptyMessage: `${period.label}没有符合条件的财务分类记录。`,
      });
      if (!filtered.length) return { content: `${period.label}没有符合条件的财务分类记录。统计范围：${scope}。`, provider: 'system', handled: true, data: { year, rows: [], queryEvidence: evidence } };
      return { content: `${period.label}财务${subject}分类汇总：${rows.map((row) => `${row.key} ${formatMoney(row.amountCents)}（${row.count} 笔）`).join('；')}。统计范围：${scope}。`, provider: 'system', handled: true, data: { year, rows, queryEvidence: evidence } };
    }
    const selectedType = wantsIncome && !wantsExpense && !wantsBalance ? 'income' : wantsExpense && !wantsIncome && !wantsBalance ? 'expense' : '';
    const visibleRecords = selectedType ? records.filter((record) => text(record.type) === selectedType) : records.filter((record) => ['income', 'expense'].includes(text(record.type)));
    const metricLabel = selectedType === 'income' ? '已登记收入' : selectedType === 'expense' ? '已登记支出' : '已登记结余';
    const metricValue = selectedType === 'income' ? formatMoney(income) : selectedType === 'expense' ? formatMoney(expense) : formatMoney(income - expense);
    const evidence = this.buildRecordEvidence({
      title: `${period.label}财务收支核对`, scope, metricLabel, metricValue,
      summary: selectedType ? [{ name: '符合条件的记录', value: `${visibleRecords.length} 笔` }] : [{ name: `收入 · ${incomeCount} 笔`, value: formatMoney(income) }, { name: `支出 · ${expenseCount} 笔`, value: formatMoney(expense) }],
      records: financeEvidenceRecords(visibleRecords), emptyMessage: `${period.label}没有符合条件的财务收支记录。`,
    });
    if (wantsIncome && !wantsExpense && !wantsBalance) return { content: `${period.label}已登记财务收入共 ${formatMoney(income)}，${incomeCount} 笔。统计范围：${scope}。`, provider: 'system', handled: true, data: { year, type: 'income', records: incomeCount, amountCents: income, queryEvidence: evidence } };
    if (wantsExpense && !wantsIncome && !wantsBalance) return { content: `${period.label}已登记财务支出共 ${formatMoney(expense)}，${expenseCount} 笔。统计范围：${scope}。`, provider: 'system', handled: true, data: { year, type: 'expense', records: expenseCount, amountCents: expense, queryEvidence: evidence } };
    return { content: `${period.label}已登记财务收入 ${formatMoney(income)}（${incomeCount} 笔），支出 ${formatMoney(expense)}（${expenseCount} 笔），结余 ${formatMoney(income - expense)}。统计范围：${scope}。`, provider: 'system', handled: true, data: { year, income, expense, balance: income - expense, incomeCount, expenseCount, queryEvidence: evidence } };
  },

answerPendingFundingQuestion(database, message) {
    const requested = text(message);
    if (!/(待发(?:放)?|尚未发放|未发放|未登记发放)/u.test(requested)) return null;
    if (!/(资金|发放|承包费|工资|补贴|款)/u.test(requested) || !/(多少|几笔|金额|合计|总额)/u.test(requested)) return null;
    const year = this.resolveYear(requested);
    const allYears = !year && isAllYearsPaymentRequest(requested);
    if (!year && !allYears) return { content: '请告诉我需要查询哪一年；如果要查询全部年份，可以说“历年还有多少待发资金？”。查询范围不明确时，我不会自行猜测。', provider: 'system', handled: true, needsConfirmation: true };
    const groupName = this.specifiedGroup(database, requested);
    const categoryName = this.specifiedCategory(database, requested);
    const resolved = this.resolveRecipient(database, requested);
    if (resolved.kind === 'ambiguous') {
      const choices = resolved.candidates.map((candidate) => `${candidate.name}${candidate.groupName ? `（${candidate.groupName}）` : ''}`).join('、');
      return { content: `系统中有多位同名人员，请确认要查询哪一位：${choices}。`, provider: 'system', handled: true, needsConfirmation: true };
    }
    const recipient = resolved.kind === 'resident' || resolved.kind === 'temporary' ? resolved.recipient : null;
    const records = this.collectUnpaidPayments(database, { recipient, year, groupName, categoryName });
    const subject = recipient ? `“${recipient.name}”`
      : groupName && categoryName ? `“${groupName}${categoryName}”`
        : groupName ? `“${groupName}”`
          : categoryName ? `“${categoryName}”` : '全部';
    return {
      content: this.formatPendingFundingAnswer({ year, allYears, records, subject, scope: '资金发放中心的通用发放批次、合同发放批次和已确认的年度项目' }),
      provider: 'system', handled: true,
      data: {
        year, allYears, recipient, groupName, categoryName, records,
        queryEvidence: this.buildPaymentEvidence({
          year,
          allYears,
          subject,
          scope: '资金发放中心的通用发放批次、合同发放批次和已确认的年度项目；本卡仅显示尚未登记为已发放的记录',
          pendingRecords: records,
        }),
      },
    };
  }
};
