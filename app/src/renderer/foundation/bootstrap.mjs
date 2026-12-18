import {installPageHeaders} from './page-headers.mjs';
import {installReference300} from './reference300.mjs';
import {useReferencePeopleStore} from './vendor/reference300.mjs';
import { installSidebarFooter } from './sidebar-footer.mjs';
import {installResidentBulkDelete} from './resident-bulk-delete.mjs';
import {installResidentImportReview} from './resident-import-review.mjs';
import { app, router, useAppStore, useAuthStore, useOverviewStore } from './vendor/assets/foundation-runtime.mjs';
import { reloadWorkMode, resetWorkMode } from './work-mode-ui.mjs';
import { installExtensions, loadScript } from './extensions.mjs';
import { installStatisticsFinanceChart } from './statistics-finance-chart.mjs';
import { installMapStatisticsReference } from './map-statistics-reference.mjs';
import { installPartyDutyReference } from './party-duty-reference.mjs';
import { installCommunityAccountGate } from './account-gate.mjs';
import { installCommunitySettings } from './settings-panels.mjs';
import { installSettingsReferenceSync } from './settings-reference-sync.mjs';
import { installResidentEditor } from './resident-editor.mjs';
import { installHouseholdMemberRegistration } from './household-member-registration.mjs';
import { initializeMenuConfiguration } from './settings-panels.mjs';
import { installSpecialCategoryDisplay } from './special-category-display.mjs';
import { needsLanSetup } from './workspace-connection.mjs';

// The desktop preload supplies authenticated operations backed by our own
// account service and database. Never start a browser/LAN trial implicitly.
if (typeof window.api?.bootstrapProductAuth !== 'function' || typeof window.api?.businessRequest !== 'function') {
  document.querySelector('#app').textContent = "新版基础尚未连接村居账户和业务服务，请返回当前正式版本。";
  throw new Error('Community foundation bridge is required');
}

import {installDisplayPreferences} from './display-preferences.mjs';
const shell = useAppStore();
installDisplayPreferences();
globalThis.CommunityWorkModeUi.sectionVisible = key => shell.allowedMenus.some(menu => menu.key === key);
const auth = useAuthStore();
const refreshMode = () => reloadWorkMode({ reloadOnChange: true }).catch(() => {});
auth.$onAction(({ name, after }) => {
  if (name === 'login' || name === 'refresh') after(refreshMode);
  if (name === 'logout') after(resetWorkMode);
}, true);
void router.isReady().then(refreshMode);
window.addEventListener('focus', () => {
  if (router.currentRoute.value.path === '/overview') void refreshMode();
});
window.communityMayLoadBusiness = async () => !await needsLanSetup(window.api);
installCommunityAccountGate();
installStatisticsFinanceChart();
installPartyDutyReference();
installMapStatisticsReference();
shell.villageName = "村居名称";
shell.villageSubtitle = "村居AI管理系统";
installExtensions({ router, shell });
installReference300();
initializeMenuConfiguration(shell);
installCommunitySettings();
installSettingsReferenceSync();
installResidentEditor(loadScript, useReferencePeopleStore());
installSpecialCategoryDisplay(useReferencePeopleStore());
installResidentBulkDelete(useReferencePeopleStore());
installResidentImportReview(useReferencePeopleStore());
installHouseholdMemberRegistration(loadScript);
app.mount('#app');
installPageHeaders(document,router);
installSidebarFooter({ document, router, shell });
// Subscribe before the native startup update check can emit its result.
loadScript('js/update-ui.js').catch(error => window.showToast(error.message, 'error'));

export const foundation = { app, router, shell, personnel: useReferencePeopleStore(), overview: useOverviewStore() };

import {installQuickNavigation} from './quick-navigation.mjs';
installQuickNavigation({shell,router,auth});
