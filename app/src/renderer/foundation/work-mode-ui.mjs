import { ref } from './vendor/assets/foundation-runtime.mjs';

const policy = globalThis.CommunityWorkMode;
export const workMode = ref(globalThis.communityInitialWorkMode || { mode: policy.defaultMode, configured: false });
let requestId = 0;

export const workModes = policy.modes;
export const modeLabel = label => policy.wording(label, workMode.value.mode);
export function modeMenuVisible(key, configured) {
  if (key === 'settings') return true;
  if (typeof configured === 'boolean') return configured;
  if (key === 'property-management') return workMode.value.mode === 'community';
  return !workMode.value.configured || workModes[workMode.value.mode].defaultHiddenMenu !== key;
}

async function requestMode(method, body) {
  const result = await window.api.businessRequest({ method, path: '/api/v3/work-mode', body });
  if (!result.ok) throw Error(result.error?.message || '工作模式读取失败');
  return result.data;
}

export async function reloadWorkMode({ reloadOnChange = false } = {}) {
  const id = ++requestId;
  const result = await requestMode('GET');
  if (id !== requestId) return;
  const changed = workMode.value.mode !== result.mode;
  workMode.value = result;
  if (changed && reloadOnChange) location.reload();
}

export function resetWorkMode() {
  requestId++;
  workMode.value = { mode: policy.defaultMode, configured: false };
}

export async function saveWorkMode(mode) {
  const status = await window.api.getLocalAuthStatus();
  const account = status.account || {};
  const id = ++requestId;
  const result = await requestMode('PATCH', { mode, workspaceContext: { accountId: account.id, ownerId: account.mainAccountId || account.id } });
  if (id === requestId) workMode.value = result;
}

globalThis.CommunityWorkModeUi = { text: modeLabel, menuVisible: modeMenuVisible, get mode() { return workMode.value.mode; } };
