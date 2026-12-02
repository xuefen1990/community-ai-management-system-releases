// Generated and adapted for retained historical records and indexed matching.
export function resolvePersonGender(person = {}, fallbackIdCard = '') {
  if (!person && !fallbackIdCard) return '';
  const direct = person?.gender || person?.sex;
  if (direct === '男' || direct === '女') return direct;

  const rawId = String(person?.id_card || person?.idCard || person?.externalIdCard || person?.external_id_card || fallbackIdCard || '').trim().toUpperCase();
  if (rawId.length === 18) {
    const code = parseInt(rawId.charAt(16), 10);
    if (!Number.isNaN(code)) {
      return (code % 2 === 1) ? '男' : '女';
    }
  } else if (rawId.length === 15) {
    const code = parseInt(rawId.charAt(14), 10);
    if (!Number.isNaN(code)) {
      return (code % 2 === 1) ? '男' : '女';
    }
  }
  return direct || '';
}

/**
 * 合并一户一档 (personnel) 与 party_members
 * 1:1 对齐 js/modules/party.js:409-495 getAllPartyPeople
 */
export function mergePartyPeople(
  rawPartyMembers = [],
  personnelList = [],
  branchNameById = new Map(),
  groupNameById = new Map(),
  defaultBranch = ''
) {
  const memberMap = new Map();
  const byCard=new Map(),byId=new Map(),byName=new Map();
  const cardKey=value=>String(value||'').trim().toUpperCase();
  for(const person of personnelList){const card=cardKey(person.idCard||person.id_card);if(card&&!byCard.has(card))byCard.set(card,person);if(person.id)byId.set(String(person.id),person);const name=String(person.name||'').trim();if(name){const matches=byName.get(name)||[];matches.push(person);byName.set(name,matches);}}
  const findPerson=(member,card,name)=>{if(card)return byCard.get(cardKey(card));const direct=byId.get(String(member.personId||member.person_id||member.id||''));if(direct)return direct;const matches=byName.get(String(name||'').trim())||[];return matches.length===1?matches[0]:undefined;};
  const branchIdByName = new Map();
  for (const [id, name] of branchNameById) {
    if (id !== name && !branchIdByName.has(name)) branchIdByName.set(name, id);
  }

  // 1. 先将明确录入的 party_members 写入 Map
  rawPartyMembers.forEach(m => {
    const idCard = m.externalIdCard || m.external_id_card || m.id_card || '';
    const linked = findPerson(m,idCard,m.name||m.nameSnapshot);
    const key = cardKey(idCard) || linked?.id || m.id;
    if (!key) return;

    const mType = m.memberType || m.member_type || '流动党员';
    const isLocal = mType === '本村党员' || mType === '本村';

    // 检查是否关联本村村民
    const linkedPerson = findPerson(m,idCard,m.name||m.nameSnapshot);

    const isRecordDev = isDevStage(m.stage) || isDevStage(m.party_stage) || (Array.isArray(m.development) && m.development.length > 0);

    // 【重要核心】：显式党员记录继续保留；居民关联缺失时标为待关联
    // 注意：如果是处于发展党员后备梯队阶段（积极分子/申请人等），绝不丢弃，允许保留并展示
    /* Unlinked historical members remain visible for later association. */

    // 检查是否关联已注销本村村民
    if (linkedPerson && (linkedPerson.registryStatus === '已注销' || linkedPerson.registry_status === '已注销' || linkedPerson.registryType === '已注销')) {
      return;
    }

    // 【重要核心防御】：若关联了本村在册村民，校验身份合规性；但若记录本身已登记为发展梯队成员（积极分子/申请人/预备党员），必须100%放行！
    const isLocalResident = isLocal || (linkedPerson && linkedPerson.registryType !== '驻村工作队' && linkedPerson.registryType !== '非本村户籍' && linkedPerson.registryType !== '外来常住');
    if (isLocalResident && linkedPerson) {
      const personTags = Array.isArray(linkedPerson.tags) ? linkedPerson.tags : [];
      const personCustom = (linkedPerson.customFields && typeof linkedPerson.customFields === 'object') ? linkedPerson.customFields : {};
      const personPartyInfo = linkedPerson.partyInfo || linkedPerson.party_info || personCustom.party_info || personCustom.partyInfo || null;

      const isOfficialOrProbation = personTags.includes('党员') || personTags.includes('中共党员') || personTags.includes('预备党员') || personPartyInfo?.stage === '预备党员' || personPartyInfo?.stage === '正式党员' || m.stage === '正式党员' || m.stage === '预备党员';
      const isDevCandidate = isRecordDev || personTags.includes('入党积极分子') || personTags.includes('积极分子') || personTags.includes('入党发展对象') || personTags.includes('发展对象') || personTags.includes('入党申请人') || personTags.includes('申请人') || ['申请人', '积极分子', '发展对象'].includes(personPartyInfo?.stage);

      /* Explicit party records remain authoritative when resident tags are incomplete. */
    }

    const explicitBranch = branchNameById.get(m.branchId) || m.branch || '';
    const devEvents = Array.isArray(m.development) ? m.development : [];
    const latestDev = devEvents[devEvents.length - 1] || {};
    const firstContactPhone = Array.isArray(latestDev.contacts) && latestDev.contacts[0]?.phone ? latestDev.contacts[0].phone : '';
    const mentorContact = Array.isArray(latestDev.contacts) ? latestDev.contacts.find(c => c.name === '培养联系人' || c.mentors) : null;
    const devMentors = mentorContact ? (mentorContact.mentors || mentorContact.name) : '';
    const rawPhone = m.phone || m.contactPhone || m.contact_phone || firstContactPhone || '';
    const devRemarks = latestDev.remarks || '';
    const targetDateMatch = devRemarks.match(/转正目标[：:]\s*([0-9\-]+)/);
    const devTargetDate = targetDateMatch ? targetDateMatch[1] : '';
    // 过滤掉系统自动生成的阶段推进备注（如 "推进阶段至【...】"）以及转正目标
    let cleanDevRemarks = devRemarks
      .replace(/转正目标[：:][^｜|]+/g, '')
      .replace(/推进阶段至【[^】]+】/g, '')
      .replace(/阶段推进[：:][^｜|]+/g, '')
      .trim();
    if (cleanDevRemarks.startsWith('｜') || cleanDevRemarks.endsWith('｜')) {
      cleanDevRemarks = cleanDevRemarks.replace(/^[｜|\s]+|[｜|\s]+$/g, '').trim();
    }
    const villageGroup = m.villageGroup || m.village_group || cleanDevRemarks || m.remarks || '';
    const rawDuesStd = m.duesStandard || m.dues_standard || (m.duesStandardCents !== null && m.duesStandardCents !== undefined ? m.duesStandardCents / 100 : null) || (m.customFields && (m.customFields.dues_standard || m.customFields.duesStandard)) || 10;
    const duesStandard = Number(rawDuesStd) > 0 ? Number(rawDuesStd) : 10;
    const resolvedGender = resolvePersonGender(linkedPerson, idCard) || resolvePersonGender(m, idCard);

    memberMap.set(key, {
      id: m.id,
      residentVersion:linkedPerson?.version,
      resident_link_state:linkedPerson?'linked':'pending',
      person_id: m.personId || m.person_id || linkedPerson?.id || '',
      version: m.version,
      name: m.name || m.nameSnapshot || '',
      gender: resolvedGender,
      id_card: idCard,
      phone: rawPhone && rawPhone !== '-' ? rawPhone : '',
      village_group: villageGroup,
      remarks: villageGroup,
      member_type: isLocal ? '本村党员' : (mType==='非本村户籍党员'?'非本村户籍党员':'流动党员'),
      is_mobile_party: parseMobilePartyFlag(m.party_info||m.partyInfo||m) ?? isLegacyMobileMemberType(mType),
      explicitBranch,
      branch: explicitBranch || defaultBranch || '',
      branchId: m.branchId || '',
      position: m.position || m.duty || '普通党员',
      party_duty: m.position || m.duty || '普通党员',
      stage: m.stage || '正式党员',
      join_date: m.joinDate || m.join_date || '-',
      join_party_date: m.joinDate || m.join_date || '-',
      dues_standard: duesStandard,
      apply_date: m.applyDate || m.apply_date || '',
      activist_date: m.activistDate || m.activist_date || '',
      mentors: m.mentors || devMentors || '',
      target_date: m.targetDate || m.target_date || devTargetDate || '',
      development: m.development || m.developmentEvents || []
    });
  });

  // 2. 扫描一户一档 personnel 人员库，将带党员/积极分子专项标签或党内信息的村民融入
  personnelList.forEach(p => {
    const idCard = p.idCard || p.id_card || '';
    const key = cardKey(idCard) || p.id;
    if (!key) return;
    if (p.registryStatus === '已注销' || p.registry_status === '已注销' || p.registryType === '已注销') return;

    const tags = Array.isArray(p.tags) ? p.tags : [];
    const customFields = (p.customFields && typeof p.customFields === 'object') ? p.customFields : {};
    const partyInfo = p.partyInfo || p.party_info || customFields.party_info || customFields.partyInfo || null;

    const isParty = tags.includes('党员') || tags.includes('中共党员');
    const isProbationary = !isParty && (tags.includes('预备党员') || partyInfo?.stage === '预备党员');
    const isActivist = !isParty && !isProbationary && (tags.includes('入党积极分子') || tags.includes('积极分子') || tags.includes('入党发展对象') || tags.includes('发展对象') || tags.includes('入党申请人') || tags.includes('申请人') || ['申请人', '积极分子', '发展对象'].includes(partyInfo?.stage));

    if (isParty || isProbationary || isActivist) {
      let stage = '正式党员';
      if (isProbationary) {
        stage = '预备党员';
      } else if (isActivist) {
        if (tags.includes('入党发展对象') || tags.includes('发展对象') || partyInfo?.stage === '发展对象') stage = '发展对象';
        else if (tags.includes('入党积极分子') || tags.includes('积极分子') || partyInfo?.stage === '积极分子') stage = '积极分子';
        else if (tags.includes('入党申请人') || tags.includes('申请人') || partyInfo?.stage === '申请人') stage = '申请人';
      } else if (partyInfo?.stage) {
        stage = partyInfo.stage;
      }

      const regType = p.registryType || p.registry_type;
      const isNonLocal = regType === '驻村工作队' || regType === '非本村户籍' || regType === '外来常住' || p.includeInPop === false || p.include_in_pop === false;
      const explicitMobileFlag = parseMobilePartyFlag(partyInfo);
      const existing = memberMap.get(key) || (idCard ? memberMap.get(idCard) : null);
      const isMobileParty = explicitMobileFlag === null
        ? (existing?.is_mobile_party ?? isLegacyMobileMemberType(existing?.member_type))
        : explicitMobileFlag;
      const memberType = isNonLocal ? '非本村户籍党员' : '本村党员';

      // 提取支部（区分显式设置与兜底）
      const branchSource = partyInfo && (Object.hasOwn(partyInfo, 'branch') || Object.hasOwn(partyInfo, 'branchName'))
        ? partyInfo : customFields;
      const branchKey = ['branch', 'branchName', 'party_branch', 'partyBranch'].find(key => Object.hasOwn(branchSource, key));
      const hasPersonBranch = branchKey !== undefined;
      const explicitBranch = String(hasPersonBranch ? (branchSource[branchKey] || '') : '').trim();
      const branchName = explicitBranch || defaultBranch;

      // 提取职务
      const position = partyInfo?.duty || partyInfo?.position || customFields.party_duty || customFields.partyDuty || '普通党员';

      // 提取入党时间
      const joinDate = partyInfo?.join_date || partyInfo?.joinDate || partyInfo?.join_date_formatted || customFields.party_join_date || customFields.partyJoinDate || '-';

      // 提取党费月基准 (默认 10)
      const duesStandard = Number(partyInfo?.dues_standard || partyInfo?.duesStandard || customFields.party_dues_standard || customFields.partyDuesStandard || customFields.dues_standard || 10) || 10;

      // 提取村民组名称
      const groupName = (p.villageGroupId && groupNameById.get(String(p.villageGroupId))) ||
        p.villageGroupName ||
        p.village_group ||
        p.villageGroup ||
        '-';

      const personPhone = p.phone && p.phone !== '无' && p.phone !== '-' ? String(p.phone).trim() : '';
      const pApplyDate = partyInfo?.apply_date || partyInfo?.applyDate || '';
      const pActivistDate = partyInfo?.activist_date || partyInfo?.activistDate || '';
      const pMentors = partyInfo?.mentors || '';
      const pTargetDate = partyInfo?.target_date || partyInfo?.targetDate || '';
      const personGender = resolvePersonGender(p, idCard);

      if (existing) {
        // 如果关联到一户一档人员，村民小组必须优先采用一户一档真实绑定的小组（groupName）
        const finalVillageGroup = (groupName && groupName !== '-')
          ? groupName
          : (existing.village_group && existing.village_group !== '-' && !existing.village_group.startsWith('推进阶段至') ? existing.village_group : (groupName || '-'));

        const mergedMemberType = memberType === '非本村户籍党员'
          ? '非本村户籍党员'
          : (memberType === '本村党员' ? '本村党员' : (existing.member_type || '流动党员'));

        memberMap.set(key, {
          ...existing,
          gender: existing.gender || personGender,
          phone: existing.phone && existing.phone !== '-' ? existing.phone : personPhone,
          member_type: mergedMemberType,
          is_mobile_party: isMobileParty,
          explicitBranch: hasPersonBranch ? explicitBranch : existing.explicitBranch,
          branch: hasPersonBranch ? explicitBranch : existing.branch,
          branchId: hasPersonBranch
            ? (branchIdByName.get(explicitBranch) || '')
            : existing.branchId,
          // 已匹配到一户一档的人员，党内职务以 people.party_info 为唯一准值；
          // party_members.position 仅作为没有人员档案的流动党员数据来源。
          position,
          party_duty: position,
          join_date: existing.join_date && existing.join_date !== '-' ? existing.join_date : joinDate,
          join_party_date: existing.join_date && existing.join_date !== '-' ? existing.join_date : joinDate,
          dues_standard: existing.dues_standard || duesStandard,
          stage: existing.stage || stage,
          village_group: finalVillageGroup,
          remarks: existing.remarks && !existing.remarks.startsWith('推进阶段至') ? existing.remarks : (partyInfo?.remarks || ''),
          apply_date: existing.apply_date || pApplyDate,
          activist_date: existing.activist_date || pActivistDate,
          mentors: existing.mentors || pMentors,
          target_date: existing.target_date || pTargetDate
        });
      } else {
        memberMap.set(key, {
          id: `party_auto_${p.id || idCard}`,
          residentVersion:p.version,
          resident_link_state:'linked',
          person_id: p.id || '',
          id_card: idCard,
          name: p.name || '',
          gender: personGender,
          phone: personPhone,
          village_group: groupName,
          remarks: partyInfo?.remarks || '',
          member_type: memberType,
          is_mobile_party: isMobileParty,
          explicitBranch,
          branch: branchName,
          branchId:String(branchIdByName.get(branchName)||'').startsWith('auto_branch_')?'':(branchIdByName.get(branchName)||''),
          position,
          party_duty: position,
          stage,
          join_date: joinDate,
          join_party_date: joinDate,
          dues_standard: duesStandard,
          apply_date: pApplyDate,
          activist_date: pActivistDate,
          mentors: pMentors,
          target_date: pTargetDate,
          development: []
        });
      }
    }
  });

  // 3. 补全展示字段
  return Array.from(memberMap.values()).map(m => {
    // 【修复】有身份证时严格只用身份证精确匹配，避免同名但已注销的人抢先命中导致正常党员被误过滤
    const person = findPerson(m,m.id_card,m.name);
    if (person && (m.member_type === '本村党员' || m.member_type === '本村' || m.member_type === '非本村户籍党员') && (person.registryStatus === '已注销' || person.registry_status === '已注销' || person.registryType === '已注销')) {
      return null;
    }
    if (person) {
      if (!m.gender) {
        m.gender = resolvePersonGender(person, m.id_card);
      }
      if (!m.phone || m.phone === '-') {
        m.phone = person.phone && person.phone !== '无' && person.phone !== '-' ? person.phone : '';
      }
      const partyInfo = person.customFields?.party_info || person.party_info;
      if (!m.remarks) {
        m.remarks = partyInfo?.remarks || '';
      }
      if (!m.village_group || m.village_group === '-') {
        m.village_group = person.villageGroupName || person.village_group || '';
      }
      if (!m.mentors && partyInfo?.mentors) {
        m.mentors = partyInfo.mentors;
      }
      if (!m.target_date && (partyInfo?.target_date || partyInfo?.targetDate)) {
        m.target_date = partyInfo.target_date || partyInfo.targetDate;
      }
      if (!m.apply_date && (partyInfo?.apply_date || partyInfo?.applyDate)) {
        m.apply_date = partyInfo.apply_date || partyInfo.applyDate;
      }
      if (!m.activist_date && (partyInfo?.activist_date || partyInfo?.activistDate)) {
        m.activist_date = partyInfo.activist_date || partyInfo.activistDate;
      }
    }
    if (!m.gender) {
      m.gender = resolvePersonGender(m, m.id_card);
    }
    if (!m.party_duty) {
      m.party_duty = m.position || m.duty || '普通党员';
    }
    if (!m.join_party_date) {
      m.join_party_date = m.join_date || '-';
    }
    return m;
  }).filter(Boolean);
}

/**
 * 判断是否为发展党员后备梯队阶段（申请人、积极分子、发展对象、预备党员）
 */
export function isDevStage(stage) {
  if (!stage) return false;
  const s = String(stage).trim();
  return (
    s.includes('申请') ||
    s.includes('积极分子') ||
    s.includes('发展对象') ||
    s.includes('预备')
  );
}

/**
 * 判断是否为在册正式党员
 */
export function isOfficialMember(m) {
  if (!m) return false;
  const s = String((typeof m === 'string' ? m : m.stage) || '').trim();
  if (!s || s === '正式党员' || s === '正式' || s === '中共党员' || s === '党员') return true;
  return !isDevStage(s);
}

function parseMobilePartyFlag(partyInfo) {
  if (!partyInfo || typeof partyInfo !== 'object') return null;
  const key = Object.hasOwn(partyInfo, 'is_mobile') ? 'is_mobile' : (Object.hasOwn(partyInfo, 'isMobile') ? 'isMobile' : null);
  if (!key) return null;
  const value = partyInfo[key];
  if (value === true || ['是', 'true', '1', 'yes'].includes(String(value || '').trim().toLowerCase())) return true;
  if (value === false || ['否', 'false', '0', 'no', ''].includes(String(value ?? '').trim().toLowerCase())) return false;
  return Boolean(value);
}

export function isLegacyMobileMemberType(memberType) {
  return ['流动党员', '流动', '外来'].includes(String(memberType || '').trim());
}
