export function normalizePartyDues(records = [], memberIndex = new Map(), rawMembers = []) {
  const raw = new Map(rawMembers.map(member => [member.id, member])), annual = new Map();
  for (const record of records) {
    const memberId = record.partyMemberId || record.member_id || '', year = String(record.dueYear || record.year || '');
    const key = `${memberId}:${year}`;
    if (!annual.has(key)) {
      const original = raw.get(memberId) || {};
      const card = original.externalIdCard || original.id_card || '';
      const member = memberIndex.get(memberId) || memberIndex.get(card) || {};
      annual.set(key, { id: record.id, version: record.version, annualVersion: record.annualVersion,
        member_id: memberId, id_card: member.id_card || card, name: member.name || original.name || '',
        year, monthly_amount: Number(member.dues_standard ?? 10), monthly_amounts: {}, paid_months: [], status: '未交纳', paid_date: '' });
    }
    const row = annual.get(key), month = Number(record.dueMonth);
    if (!Number.isInteger(month) || month < 1 || month > 12) continue;
    if (!row.paid_months.includes(month)) row.paid_months.push(month);
    row.monthly_amounts[month] = Number(record.amountCents || 0) / 100;
    row.paid_date = record.paidAt || row.paid_date;
    if (record.status === '免缴') row.status = '免缴';
    else if (row.status !== '免缴') row.status = row.paid_months.length >= 12 ? '全额已交' : '部分交纳';
  }
  return [...annual.values()];
}

export function normalizePartyMeeting(meeting, branches = new Map()) {
  const all = [...(meeting.attendees || []), ...(meeting.absentees || [])];
  const person = row => ({ id: row.partyMemberId || row.residentId && `party_auto_${row.residentId}` || row.id || '',
    person_id: row.residentId || '', name: row.nameSnapshot || row.name || '', id_card: row.idCardSnapshot || row.id_card || '',
    status: row.attendanceStatus || row.status || '出席', reason: row.absenceReason || row.reason || '' });
  const absences = new Set(meeting.absentees || []);
  return { ...meeting, type: meeting.meetingType || meeting.type || '支部党员大会', date: meeting.meetingDate || meeting.date || '',
    branch: branches.get(meeting.branchId) || meeting.branch || '', branchId: meeting.branchId || '',
    expected_count: meeting.expectedCount ?? meeting.expected_count ?? all.length,
    attendees: all.filter(row => !absences.has(row) && !['请假','缺席'].includes(row.attendanceStatus || row.status)).map(person),
    absentees: all.filter(row => absences.has(row) || ['请假','缺席'].includes(row.attendanceStatus || row.status)).map(person) };
}
