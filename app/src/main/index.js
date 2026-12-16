'use strict';

const path = require('node:path');
const { app, BrowserWindow, Tray, Menu, nativeImage, clipboard, dialog, ipcMain, safeStorage, shell, protocol, net } = require('electron');
const { autoUpdater } = require('electron-updater');

const { registerCompatibilityHandlers } = require('./ipc-handlers');
const { AuthStore } = require('./auth-store');
const { RememberedLoginStore } = require('./remembered-login-store');
const { RemoteAuthService } = require('./remote-auth-service');
const { StandaloneAccountRuntime } = require('./standalone-account-runtime');
const { StandaloneAuthService } = require('./standalone-auth-service');
const { StandaloneLanClient } = require('./standalone-lan-client');
const { prepareBackendData } = require('./backend-data-migrator');
const { LocalBackendManager } = require('./local-backend-manager');
const { AccountWorkspaceManager } = require('./account-workspace-manager');
const { createMachineId } = require('./machine-id');
const { LocalModelCatalog } = require('./local-model-catalog');
const { AiSettingsStore } = require('./ai-settings-store');
const { MapService } = require('./map-service');
const { OpenAiCompatibleClient } = require('./openai-compatible-client');
const { LocalAiRuntime } = require('./local-ai-runtime');
const { AiRouter } = require('./ai-router');
const { AiAssistantService } = require('./ai-assistant-service');
const { AiFileTaskService } = require('./ai-file-task-service');
const { AiStorageService } = require('./ai-storage-service');
const { AiAnomalyService } = require('./ai-anomaly-service');
const { MacosVisionOcrService } = require('./macos-vision-ocr-service');
const { AiTaskService } = require('./ai-task-service');
const { ContractFeeFileService } = require('./contract-fee-file-service');
const { FoundationDocumentService } = require('./foundation-document-service');
const { FoundationAuthService } = require('./foundation-auth-service');
const { FoundationBusinessService } = require('./foundation-business-service');
const { FoundationBackupService } = require('./foundation-backup-service');
const { JsonDatabaseStore } = require('./database-store');
const { RemoteDatabaseStore } = require('./remote-database-store');
const { DocumentDraftingService } = require('./document-drafting-service');
const { WritingProfileService } = require('./writing-profile-service');
const { DocumentExportService } = require('./document-export-service');
const { CertificateDocumentService } = require('./certificate-document-service');
const { UpdateService } = require('./update-service');
const { UpdateDiagnostics } = require('./update-diagnostics');
const { BackendUpdateClient } = require('./backend-update-client');
const { LanDesktopUpdateClient } = require('./lan-desktop-updates');
const { createWindowOptions } = require('./window-config');
const { SEND_CHANNELS } = require('../shared/ipc-contract');
const { registerFoundationFileProtocol } = require('./foundation-file-protocol');
const { AiVisionService } = require('./ai-vision-service');
const { getDevelopmentConfig, developmentAuthStore, initializeDevelopmentPreview, attachDevelopmentWindow } = require('./development-mode');
const { createStatusTray } = require('./status-tray');
const { configureApplicationMenu } = require('./application-menu');
const { PRODUCT_DISPLAY_NAME, PRODUCT_STORAGE_IDENTITY } = require('./product-brand');

protocol.registerSchemesAsPrivileged([{ scheme: 'community-file', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const PRODUCTION_BACKEND_URL = 'https://xuefeng0901.cn';
const LEGACY_PRODUCTION_BACKEND_URLS = [
  'http://127.0.0.1:3000',
  'http://localhost:3000',
  'http://121.43.135.1:3000',
  'http://172.17.107.161:3000',
];

app.setName(PRODUCT_STORAGE_IDENTITY);
if (process.platform === 'win32') app.setAppUserModelId('com.community.ai.management');
const productionData = path.join(app.getPath('appData'), '社区AI管理系统');
const development = getDevelopmentConfig({ isPackaged: app.isPackaged, productionData });
app.setPath('userData', development?.userData || productionData);

let mainWindow = null;
let localBackendManager = null;
let lanWorkspaceService = null;
let statusTray = null;
let hideOnInitialLoad = false;

function createMainWindow() {
  mainWindow = new BrowserWindow(createWindowOptions(path.resolve(__dirname, '..', '..')));
  const hash = development ? attachDevelopmentWindow(mainWindow, development) : '';
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'foundation', 'index.html'), hash ? { hash: hash.slice(1) } : undefined);
  mainWindow.once('ready-to-show', () => {
    if (!hideOnInitialLoad) mainWindow?.show();
    hideOnInitialLoad = false;
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

app.whenReady().then(async () => {
  app.setAboutPanelOptions({ applicationName: PRODUCT_DISPLAY_NAME });
  hideOnInitialLoad = !development && process.platform === 'darwin'
    && Boolean(app.getLoginItemSettings?.().wasOpenedAsHidden);
  configureApplicationMenu({ app, Menu, shell, appName: PRODUCT_DISPLAY_NAME });
  const machineId = createMachineId();
  const standalone = process.env.COMMUNITY_RUNTIME_MODE !== 'cloud';
  const standaloneRuntime = standalone ? new StandaloneAccountRuntime({ userDataPath: app.getPath('userData') }) : null;
  const accountDataPath = standalone ? standaloneRuntime.directory : app.getPath('userData');
  const authStore = new AuthStore({ userDataPath: accountDataPath });
  const AuthService = standalone ? StandaloneAuthService : RemoteAuthService;
  const authService = new AuthService({
    ...(standalone ? { runtime: standaloneRuntime, hostClient: new StandaloneLanClient({ userDataPath: app.getPath('userData'), safeStorage, fetchImpl: (...args) => net.fetch(...args) }), ensureReady: config => localBackendManager.ensureReady(config) } : {}),
    store: development && !standalone ? developmentAuthStore(authStore, development.remoteServerUrl) : authStore,
    rememberedLoginStore: new RememberedLoginStore({ userDataPath: accountDataPath, safeStorage }),
    machineId,
    baseUrl: standalone ? 'http://127.0.0.1:3302' : development?.remoteServerUrl || process.env.COMMUNITY_AI_BACKEND_URL || PRODUCTION_BACKEND_URL,
    legacyBaseUrls: development ? [] : LEGACY_PRODUCTION_BACKEND_URLS,
    fetchImpl: (...args) => net.fetch(...args),
  });
  lanWorkspaceService = new AccountWorkspaceManager({ userDataPath: app.getPath('userData'), fetchImpl: (...args) => net.fetch(...args),
    port: development ? 0 : undefined, discovery: !development });
  if (standalone) lanWorkspaceService.resolveMobileAccount = (userId, ownerId) => standaloneRuntime.mobileAccount(userId, ownerId);
  authService.localWorkspaceService = lanWorkspaceService;
  if (development && process.env.COMMUNITY_DEV_AUTH_SCREEN !== '1') await initializeDevelopmentPreview(authService, development);
  if (!standalone) lanWorkspaceService.startIfConfigured().catch(error => console.error('[LAN sharing]', error.message));
  const projectRoot = path.resolve(__dirname, '..', '..', '..');
  const backendEntry = app.isPackaged
    ? path.join(process.resourcesPath, 'backend', 'src', 'index.js')
    : path.join(projectRoot, 'backend', 'src', 'index.js');
  localBackendManager = new LocalBackendManager({
    backendEntry,
    isolated: standalone,
    prepareData: () => standalone ? standaloneRuntime.prepareData() : prepareBackendData({
      userDataPath: app.getPath('userData'),
      legacyBackendPaths: development ? [] : [
        process.env.COMMUNITY_AI_LEGACY_BACKEND_DB,
        path.join(projectRoot, 'backend', 'data', 'backend.db'),
      ].filter(Boolean),
    }),
  });
  if (!standalone) authService.getServerConfig()
    .then(config => localBackendManager.ensureReady(config))
    .catch(() => {});
  const modelCatalog = new LocalModelCatalog({ userDataPath: app.getPath('userData') });
  const aiSettingsStore = new AiSettingsStore({ userDataPath: app.getPath('userData'), safeStorage });
  const mapService = new MapService({ userDataPath: app.getPath('userData'), safeStorage, fetchImpl: (...args) => net.fetch(...args) });
  const onlineClient = new OpenAiCompatibleClient();
  const localAiRuntime = new LocalAiRuntime();
  const aiRouter = new AiRouter({ settingsStore: aiSettingsStore, localRuntime: localAiRuntime, onlineClient, authService, confirmOnline: async messages => {
    return require('./ai-assistant/online-preview').confirmMessages(messages,
      options => dialog.showMessageBox(mainWindow, options));
  }, confirmCredits: async estimate => { const result = await dialog.showMessageBox(mainWindow, {type:'question',title:'确认 AI 积分消耗',message:`本次操作预计消耗 ${estimate.estimatedCredits} 积分`,detail:`本次最多扣除 ${estimate.approvedMaxCredits} 积分，完成后按实际用量结算。超出上限会停止后续步骤。`,buttons:['取消','确认继续'],defaultId:0,cancelId:0}); return result.response===1; } });
  if (standalone) lanWorkspaceService.directAiChat = async (user, messages, options) => {
    const account = (await authService.getStatus()).account;
    if (!account || String(user.mainAccountId || user.id) !== String(account.id) || user.aiAccessEnabled === false || user.mustChangePassword) throw new Error('主电脑当前账号未授权此 AI 请求');
    return options.forceOnline ? aiRouter.onlineChat(messages, options) : aiRouter.chat({ messages, task: options });
  };
  if (standalone) lanWorkspaceService.directAiCapabilities = () => aiRouter.getOnlineCapabilities();
  const aiVisionService = new AiVisionService({ aiRouter });
  const localDatabaseStore = new JsonDatabaseStore({ userDataPath: app.getPath('userData') });
  const databaseStore = new RemoteDatabaseStore({ authService, localStore: localDatabaseStore, localWorkspaceService: lanWorkspaceService,
    onChanged: (payload) => mainWindow?.webContents.send('unit-workspace-changed', payload) });
  registerFoundationFileProtocol({ protocol, net, store: databaseStore, authService });
  const aiTaskService = new AiTaskService({ databaseStore, authService });
  const aiFileAuth = new FoundationAuthService({ authService,
    ensureReady: async () => { if (!standalone) await localBackendManager?.ensureReady(await authService.getServerConfig()); } });
  const aiFileDocumentService = new FoundationDocumentService({ store: databaseStore, shell,
    authorize: request => aiFileAuth.authorize(request) });
  const aiFileBusinessService = new FoundationBusinessService({ store: databaseStore, authorize: request => aiFileAuth.authorize(request) });
  const aiFileBackupService = new FoundationBackupService({ store: databaseStore, authorize: request => aiFileAuth.authorize(request) });
  const contractFeeFileService = new ContractFeeFileService({ userDataPath: app.getPath('userData'), dialog, store: databaseStore });
  const ocrService = new MacosVisionOcrService({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    userDataPath: app.getPath('userData'),
  });
  const aiFileTaskService = new AiFileTaskService({ databaseStore, dialog, documentService: aiFileDocumentService, taskService: aiTaskService,
    businessService: aiFileBusinessService, backupService: aiFileBackupService, contractFeeFileService, ocrService, visionService: aiVisionService });
  const aiStorageService = new AiStorageService({ databaseStore, aiFileTaskService });
  const aiAnomalyService = new AiAnomalyService({ databaseStore });
  const aiAssistantService = new AiAssistantService({ preferencesDirectory: app.getPath("userData"), databaseStore, aiRouter, authService, taskService: aiTaskService, aiFileTaskService });
  const getCurrentAccount = async () => (await authService.getStatus()).account;
  const documentDraftingService = new DocumentDraftingService({ databaseStore, getCurrentAccount, aiRouter });
  const writingProfileService = new WritingProfileService({ databaseStore, getCurrentAccount });
  const documentExportService = new DocumentExportService({ documentDraftingService, ocrService, dialog, BrowserWindow });
  const certificateDocumentService = new CertificateDocumentService({ store: databaseStore, dialog, BrowserWindow,
    artifactRecorder: value => aiFileTaskService.archiveGeneratedArtifact(value) });
  const updateService = new UpdateService({
    diagnostics: new UpdateDiagnostics({userDataPath:app.getPath('userData')}),
    prepareInstall: async () => {
      await lanWorkspaceService?.stop();
      await localBackendManager?.stop();
    },
    updater: autoUpdater,
    isPackaged: () => app.isPackaged,
    platform: process.platform,
    isInApplicationsFolder: () => typeof app.isInApplicationsFolder === 'function' && app.isInApplicationsFolder(),
    sendStatus: (status) => mainWindow?.webContents.send('app-update-status', status),
    backendUpdateClient: standalone ? new LanDesktopUpdateClient(async (platform, currentVersion) => {
      if (await authService.hostClient.config()) {
        return authService.hostClient.desktopUpdate(platform, currentVersion, authService.session?.token);
      }
      const { account } = await authService.getStatus();
      const workspace = lanWorkspaceService.active;
      if (!workspace || String(account?.id) !== String(workspace.config?.ownerId) ||
          !['main_account', 'unit_admin'].includes(account?.role)) return { noPackage: true };
      const offer = await workspace.desktopUpdates.offer(platform, currentVersion);
      return offer && { ...offer, baseUrl: `http://127.0.0.1:${workspace.info().port}` };
    }) : new BackendUpdateClient({
      getServerConfig: () => ({ baseUrl: PRODUCTION_BACKEND_URL }),
      fetchImpl: (...args) => net.fetch(...args),
    }),
    currentVersion: () => app.getVersion(),
  });
  registerCompatibilityHandlers({
    app,
    BrowserWindow,
    ipcMain,
    shell,
    dialog,
    authService,
    machineId,
    modelCatalog,
    aiSettingsStore,
    mapService,
    onlineClient,
    localAiRuntime,
    aiRouter,
    aiAssistantService,
    aiFileTaskService,
    aiStorageService,
    aiAnomalyService,
    contractFeeFileService,
    databaseStore,
    documentDraftingService,
    writingProfileService,
    documentExportService,
    certificateDocumentService,
    updateService,
    localBackendManager,
    lanWorkspaceService,
  });
  ipcMain.on(SEND_CHANNELS.startWindowDrag, () => {});
  createMainWindow();
  statusTray = createStatusTray({ app, Tray, Menu, nativeImage, clipboard, appName: PRODUCT_DISPLAY_NAME,
    getBackendStatus: () => localBackendManager?.getStatus(), showMainWindow });
  // A scan writes metadata. Before login that would create an unowned local
  // database and prevent a genuinely fresh installation from registering.
  authService.getStatus().then(status => {
    const account=status.account;
    if (status.authenticated && account?.id && !account.mustChangePassword && ['main_account','unit_admin'].includes(account.role)
        && String(account.mainAccountId||account.id)===String(account.id)) return aiAnomalyService.scan();
  }).catch(error => {
    if (development) console.warn('[AI anomaly scan]', error.message);
  });

  app.on('activate', () => {
    showMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (development || process.platform !== 'darwin') app.quit();
});

if (development) {
  process.on('message', message => { if (message?.type === 'community-dev' && message.action === 'quit') app.quit(); });
  process.on('uncaughtExceptionMonitor', error => console.error('[main uncaught]', error));
}

app.on('before-quit', () => {
  statusTray?.destroy();
  statusTray = null;
  localBackendManager?.stop().catch(() => {});
  lanWorkspaceService?.stop().catch(() => {});
});
