import { router } from './vendor/assets/foundation-runtime.mjs';
import { DutyView286 } from './vendor/party-duty-286.mjs';

export function installPartyDutyReference() {
  for (const [name, path, component, menuKey, tabId] of [
    ['party', '/party', () => import('./vendor/party320.mjs').then(module => module.PartyView320), 'party', 'tab-party'],
    ['village-duty', '/village-duty', DutyView286, 'village-duty', 'tab-village-duty'],
  ]) {
    const existing = router.getRoutes().find(route => route.name === name);
    router.addRoute({ name, path, component, meta: { ...existing?.meta, menuKey, tabId, requiresAuth: true } });
  }
}
