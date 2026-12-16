import { app } from "electron";
import { join } from "node:path";
import { IntellectModuleHostPool } from "../intellects/module-host-pool.js";
import { IntellectsIpcController } from "../intellects/intellects-ipc-controller.js";
import { IntellectSecretStore } from "../intellects/secret-store.js";
import { IntellectStore } from "../intellects/intellect-store.js";
import { ModuleIpcController } from "../intellects/module-ipc-controller.js";
import { safeStorageCipher } from "../intellects/safe-storage-cipher.js";
import { IpcController } from "../ipc/ipc-controller.js";
import {
  createBrowserIdentity,
  createChromeUserAgent
} from "../browser-identity/browser-identity.js";
import { BrowserSessionStore } from "../browser-session/browser-session-store.js";
import { NavigationService } from "../navigation/navigation-service.js";
import { configureSafeSessionPermissions } from "../security/permissions.js";
import { createFaviconHtmlLoader } from "../favicons/favicon-net.js";
import { SavedTabFaviconResolver } from "../favicons/favicon-resolver.js";
import { SidePanel } from "../side-panel/side-panel.js";
import { SettingsPanel } from "../settings-panel/settings-panel.js";
import { SettingsStore } from "../settings/settings-store.js";
import { SavedTabsStore } from "../saved-tabs/saved-tabs-store.js";
import { SavedTabsIpcController } from "../saved-tabs/saved-tabs-ipc-controller.js";
import { TabManager } from "../tabs/tab-manager.js";
import { TabPanelCoordinator } from "../tabs/tab-panel-coordinator.js";
import { TabProfileManager } from "../tab-profiles/tab-profile-manager.js";
import { ProxiesStore } from "../proxies/proxies-store.js";
import { ProxiesIpcController } from "../proxies/proxies-ipc-controller.js";
import { ProxyBridgeManager } from "../proxies/socks-auth-bridge.js";
import { WindowManager } from "../window/window-manager.js";
import { ToolRegistry } from "../tools/registry.js";
import { AGENT_INSTRUCTIONS } from "../tools/instructions.js";
import { TOOL_NAMES } from "../tools/names.js";
import { createTabsTool } from "../tools/tabs-tool.js";
import { createSavedTabsTool } from "../tools/saved-tabs-tool.js";
import { createProxiesTool } from "../tools/proxies-tool.js";
import { createSettingsTool } from "../tools/settings-tool.js";
import { createUiTool } from "../tools/ui-tool.js";
import { createModulesTool } from "../tools/modules-tool.js";
import { createSandboxTool } from "../tools/sandbox-tool.js";
import { SandboxWorkspaceService } from "../sandbox/sandbox-workspace-service.js";
import { KnowledgeService } from "../knowledge/knowledge-service.js";
import { KnowledgeApprovalPanel } from "../knowledge/knowledge-approval-panel.js";
import { createKnowledgeTool } from "../tools/knowledge-tool.js";
import { createPageTool } from "../tools/page-tool.js";
import { createSiteTool } from "../tools/site-tool.js";
import { SiteDelegationService } from "../site-delegation/site-delegation-service.js";
import { SiteRegistry } from "../site-delegation/site-registry.js";
import { PageAutomationService } from "../browser-automation/page-automation-service.js";
import {
  START_PAGE_PATH,
  START_PAGE_URL,
  HOME_PAGE_PATH,
  HOME_PAGE_URL,
  BROWSER_BOOTSTRAP_PAGE_PATH,
  BROWSER_BOOTSTRAP_PAGE_URL,
  PAGE_PRELOAD_PATH,
  SKILLS_DIR,
  SITE_TEMPLATES_DIR,
  BUNDLED_MODULES_DIR
} from "../paths.js";
import { configurePortableUserData } from "./portable-data.js";

export async function startApplication(): Promise<void> {
  configurePortableUserData();
  app.setName("ЛЕГИОН");
  app.userAgentFallback = createChromeUserAgent(process.versions.chrome);

  if (process.platform === "win32") {
    app.setAppUserModelId("com.legion.browser");
  }

  await app.whenReady();
  configureSafeSessionPermissions();
  const browserIdentity = createBrowserIdentity({
    chromeVersion: process.versions.chrome,
    locale: app.getLocale(),
    countryCode: app.getLocaleCountryCode()
  });

  const settingsStore = new SettingsStore(
    join(app.getPath("userData"), "settings.json")
  );
  await settingsStore.load();

  const intellectsRoot = join(app.getPath("userData"), "intellects");
  const intellectStore = new IntellectStore(
    intellectsRoot,
    new IntellectSecretStore(
      join(intellectsRoot, "secrets.json"),
      safeStorageCipher
    )
  );
  await intellectStore.initialize();
  try {
    const upgraded = await intellectStore.upgradeBundledModules(
      BUNDLED_MODULES_DIR
    );
    if (upgraded.length > 0) {
      console.info(
        `Обновлены установленные модули: ${upgraded.join(", ")}`
      );
    }
  } catch (error) {
    console.warn("Не удалось обновить встроенные модули:", error);
  }

  const savedTabsStore = new SavedTabsStore(
    join(app.getPath("userData"), "saved-tabs.json")
  );
  await savedTabsStore.load();
  const browserSessionStore = new BrowserSessionStore(
    join(app.getPath("userData"), "browser-session.json")
  );
  await browserSessionStore.load();
  const proxiesStore = new ProxiesStore(
    join(app.getPath("userData"), "proxies.json")
  );
  await proxiesStore.load();
  const knowledgeService = new KnowledgeService({
    appBaseDir: SKILLS_DIR,
    dataDir: join(app.getPath("userData"), "knowledge")
  });
  try {
    await knowledgeService.initialize();
  } catch (error) {
    console.warn("Не удалось загрузить базу знаний:", error);
  }
  const proxyBridges = new ProxyBridgeManager(proxiesStore);
  const tabProfiles = new TabProfileManager(app.getPath("userData"));
  if (!savedTabsStore.hadLoadError() && !browserSessionStore.hadLoadError()) {
    const referencedTabIds = [
      ...savedTabsStore.list().map((record) => record.id),
      ...browserSessionStore
        .getState()
        .tabs.filter((tab) => tab.kind === "temporary")
        .map((tab) => tab.id)
    ];
    await tabProfiles.cleanupOrphanProfiles(referencedTabIds);
  } else {
    console.warn(
      "Очистка осиротевших профилей вкладок пропущена: файлы данных не прочитаны."
    );
  }
  const faviconResolver = new SavedTabFaviconResolver(
    savedTabsStore,
    createFaviconHtmlLoader(browserIdentity.userAgent)
  );
  faviconResolver.start();

  const windowManager = new WindowManager();
  const settingsPanel = new SettingsPanel(windowManager);
  const sidePanel = new SidePanel(windowManager);
  const approvalPanel = new KnowledgeApprovalPanel(windowManager);
  approvalPanel.register();
  const sandboxService = new SandboxWorkspaceService({
    workspaceRoot: join(app.getPath("userData"), "Sandbox")
  });
  sandboxService.recoverInterrupted();
  sandboxService.startRetention();
  const tabManager = new TabManager(windowManager, {
    startPagePath: START_PAGE_PATH,
    startPageUrl: START_PAGE_URL,
    homePagePath: HOME_PAGE_PATH,
    homePageUrl: HOME_PAGE_URL,
    bootstrapPagePath: BROWSER_BOOTSTRAP_PAGE_PATH,
    bootstrapPageUrl: BROWSER_BOOTSTRAP_PAGE_URL,
    pagePreloadPath: PAGE_PRELOAD_PATH,
    browserIdentity,
    tabProfiles,
    savedTabs: savedTabsStore,
    browserSession: browserSessionStore,
    proxies: proxiesStore,
    proxyBridges,
    getRightPanelWidth: () => sidePanel.getWidth(),
    setRightPanelWidth: (width) => sidePanel.setWidth(width),
    onPageFocused: () => {
      if (settingsPanel.isOpen()) settingsPanel.focus();
    },
    onTabCreated: () => sidePanel.open(),
    requestWindowClose: () => windowManager.closeWindow()
  });
  const unsubscribeSidePanelWidth = sidePanel.onWidthChanged((width) =>
    tabManager.handleRightPanelWidthChanged(width)
  );
  const navigationService = new NavigationService(tabManager, settingsStore);
  const pageAutomationService = new PageAutomationService({
    tabs: tabManager,
    dataRoot: app.getPath("userData")
  });
  const siteDelegationService = new SiteDelegationService({
    tabs: tabManager,
    page: pageAutomationService,
    registry: new SiteRegistry({
      dataRoot: app.getPath("userData"),
      templatesRoot: SITE_TEMPLATES_DIR
    })
  });
  const toolRegistry = new ToolRegistry({
    domains: [
      createTabsTool(tabManager, navigationService),
      createSavedTabsTool(savedTabsStore, tabManager, tabProfiles, proxiesStore),
      createProxiesTool(proxiesStore),
      createSettingsTool(settingsStore),
      createUiTool(windowManager, sidePanel, settingsPanel, tabManager),
      createModulesTool(intellectStore),
      createSandboxTool(sandboxService),
      createKnowledgeTool(knowledgeService, approvalPanel, [...TOOL_NAMES]),
      createSiteTool(siteDelegationService),
      createPageTool(pageAutomationService)
    ],
    getSkills: async (context) => {
      try {
        const entries = await knowledgeService.index({
          kinds: ["skill"],
          layers: ["app", "app_overrides", "user"],
          limit: 100,
          context: {
            workspaceId: "legion",
            tabId: context.tabId,
            moduleId: context.moduleId,
            ...(context.sessionId ? { sessionId: context.sessionId } : {})
          }
        });
        return entries.map((entry) => ({
          id: entry.id,
          title: entry.title,
          description: entry.description,
          layer: entry.layer,
          kind: entry.kind
        }));
      } catch (error) {
        console.warn("Не удалось получить индекс skills:", error);
        return [];
      }
    },
    instructions: AGENT_INSTRUCTIONS
  });
  const moduleHostPool = new IntellectModuleHostPool(
    windowManager,
    intellectStore,
    toolRegistry
  );
  const savedTabsIpcController = new SavedTabsIpcController(
    savedTabsStore,
    tabManager,
    windowManager,
    tabProfiles,
    proxiesStore
  );
  savedTabsIpcController.register();
  windowManager.onBeforeClose(async () => {
    await Promise.all([
      tabManager.flushSession(),
      savedTabsStore.flush(),
      proxiesStore.flush()
    ]);
  });
  await tabManager.restore();
  sidePanel.open();
  const coordinator = new TabPanelCoordinator(
    tabManager,
    savedTabsStore,
    intellectStore,
    moduleHostPool
  );
  const ipcController = new IpcController(
    windowManager,
    tabManager,
    navigationService,
    settingsStore,
    settingsPanel,
    sidePanel
  );
  const intellectsIpcController = new IntellectsIpcController(
    intellectStore,
    moduleHostPool,
    sidePanel,
    settingsPanel,
    coordinator
  );
  const moduleIpcController = new ModuleIpcController(moduleHostPool);
  const proxiesIpcController = new ProxiesIpcController(
    proxiesStore,
    settingsPanel,
    windowManager
  );

  ipcController.register();
  intellectsIpcController.register();
  moduleIpcController.register();
  proxiesIpcController.register();

  windowManager.onClosed(() => {
    ipcController.dispose();
    intellectsIpcController.dispose();
    moduleIpcController.dispose();
    proxiesIpcController.dispose();
    savedTabsIpcController.dispose();
    unsubscribeSidePanelWidth();
    faviconResolver.dispose();
    coordinator.dispose();
    approvalPanel.dispose();
    moduleHostPool.dispose();
    pageAutomationService.dispose();
    settingsPanel.dispose();
    sidePanel.dispose();
    tabManager.dispose();
    sandboxService.dispose();
    void proxyBridges.dispose();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  try {
    await coordinator.initialize();
    await windowManager.loadChrome();
    ipcController.publishState();
    windowManager.show();
  } catch (error) {
    console.error("Не удалось загрузить интерфейс ЛЕГИОНА:", error);
    windowManager.closeWindow();
  }
}
