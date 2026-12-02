import { referenceRequest, savePartyMember as saveMember, ensurePartyMember as ensureMember, removePartyMember, removePartyMembers, savePartyDuesBatch } from './party-duty-api.mjs';
import { reference286Bindings } from './vendor/assets/foundation-runtime.mjs';
import { mergePartyPeople } from './vendor/party320-roster.mjs';
export { referenceRequest, removePartyMember, removePartyMembers, savePartyDuesBatch };
import { normalizePartyDues, normalizePartyMeeting } from './party320-model.mjs';
export { normalizePartyDues } from './party320-model.mjs';

export async function loadParty320(normalizers) {
  const paths = ['/party/context/people?limit=100000', '/party/context/village-groups?limit=100000',
    '/party/context/special-categories?limit=100000', '/party/members?limit=100000', '/party/branches', '/party/dues', '/party/meetings'];
  // A failed authoritative read is not an empty roster. Keep the existing page
  // and offer its retry action rather than displaying false zero counts.
  const [people, groups, categories, members, branches, dues, meetings] = await Promise.all(paths.map(path => referenceRequest(path)));
  const residents = people.items || [], rawMembers = members.items || [];
  const branchRows = normalizers.branches(branches.items || [], residents, rawMembers);
  const branchNames = new Map(branchRows.map(branch => [branch.id, branch.name]));
  branchRows.forEach(branch => branchNames.set(branch.name, branch.name));
  const groupNames = new Map((groups.items || []).map(group => [String(group.id), group.name]));
  const roster = mergePartyPeople(rawMembers, residents, branchNames, groupNames, '');
  const index = new Map();
  for (const member of roster) { if (member.id) index.set(member.id, member); if (member.id_card) index.set(member.id_card, member); }
  return { members: roster, branches: branchRows, people: residents, villageGroups: groups.items || [], specialCategories: categories.items || [],
    dues: normalizePartyDues(dues.items || [], index, rawMembers), meetings: (meetings.items || []).map(meeting => normalizePartyMeeting(meeting, branchNames)),
    activists: normalizers.activists(roster), loadErrors: [] };
}

async function concreteBranch(form, branches) {
  const next = { ...form };
  if (next.branchId && String(next.branchId).startsWith('auto_branch_')) {
    const branch = branches.find(item => item.id === next.branchId);
    if (!branch) throw Error('所属支部已改变，请刷新后重选');
    const current = (await referenceRequest('/party/branches')).items || [];
    const existing = current.find(item => item.name === branch.name);
    const saved = existing || (await referenceRequest({ method: 'POST', path: '/party/branches', body: { name: branch.name } })).branch;
    if (!saved?.id) throw Error('支部保存失败，请重试');
    next.branchId = saved.id; next.branchName = saved.name;
  }
  return next;
}
export async function savePartyMember({ member, form = {}, branches = [] }) {
  return saveMember({ member, form: await concreteBranch(form, branches) });
}
export const ensurePartyMember = member => ensureMember(member);

export async function savePartyMeeting({ meeting, form, present = [], absent = [], branches = [] }) {
  const branch = branches.find(item => item.id === form.branchId || item.name === form.branchId);
  const title = String(form.title || '').trim();
  if (!title || !form.date) throw Error('请填写会议主题和日期');
  // Preserve actual member IDs, including legacy IDs; reference prefix checks
  // would otherwise discard every link in an existing community workspace.
  const attendees = present.map(person => ({ partyMemberId: person.id?.startsWith('party_auto_') ? null : person.id,
    residentId: person.person_id || '', nameSnapshot: person.name || '', idCardSnapshot: person.id_card || '', attendanceStatus: '出席' }));
  const absentees = absent.map(person => ({ partyMemberId: person.id?.startsWith('party_auto_') ? null : person.id,
    residentId: person.person_id || '', nameSnapshot: person.name || '', idCardSnapshot: person.id_card || '',
    attendanceStatus: person.status || '请假', absenceReason: person.reason || '请假' }));
  const changes = { title, meetingType: form.type || '支部党员大会', meetingDate: form.date,
    branchId: branch?.id || '', branch: branch?.name || '', expectedCount: Number(form.expectedCount) || attendees.length + absentees.length,
    attendees: [...attendees, ...absentees], absentees: [] };
  return referenceRequest({ method: meeting?.id ? 'PATCH' : 'POST', path: '/party/meetings' + (meeting?.id ? '/' + encodeURIComponent(meeting.id) : ''),
    body: meeting?.id ? { baseVersion: meeting.version, changes } : changes });
}

export function exportPartyDues(rows, filename) {
  const { Ga: utils, VEe: prepare, rL: write } = reference286Bindings;
  const book = utils.book_new(), sheet = utils.aoa_to_sheet(rows);
  sheet['!cols'] = rows[0].map((_, index) => ({ wch: index === 3 ? 23 : 18 }));
  utils.book_append_sheet(book, sheet, '党费台账');
  const options = { type: 'file', file: filename }; prepare(options); write(book, options);
}
