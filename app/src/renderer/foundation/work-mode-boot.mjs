// Load the workspace preference before any of the static view definitions run.
// The login UI and disconnected desktops can start with community terminology.
try {
  const result = await window.api?.businessRequest({ path: '/api/v3/work-mode' });
  if (result?.ok) globalThis.communityInitialWorkMode = result.data;
} catch {}
const policy = globalThis.CommunityWorkMode;
const mode = policy.normalize(globalThis.communityInitialWorkMode?.mode);
globalThis.CommunityWorkModeUi = { mode, text: value => policy.wording(value, mode) };

await import('./bootstrap.mjs');
