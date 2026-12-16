import { WebContentsView } from "electron";
import type { TabViewState } from "../../shared/browser-api.js";
import type { TabKind } from "../../shared/tab-context.js";
import {
  emptyTabPrivacySettings,
  sameTabPrivacySettings,
  type TabPrivacySettings
} from "../../shared/tab-privacy-api.js";
import type { BrowserIdentity } from "../browser-identity/browser-identity.js";
import { applyTabBrowserIdentity } from "../browser-identity/tab-identity.js";
import { fetchFaviconAsDataUrl } from "../favicons/favicon-data.js";
import { sanitizeFaviconUrl } from "../favicons/favicon-url.js";
import { TabPrivacyRuntime } from "../privacy/tab-privacy-runtime.js";
import { installPageScrollbars } from "./page-scrollbars.js";

export interface BrowserTabOptions {
  id: string;
  kind: TabKind;
  startPagePath: string;
  startPageUrl: string;
  homePagePath: string;
  homePageUrl: string;
  bootstrapPagePath: string;
  bootstrapPageUrl: string;
  partition: string;
  pagePreloadPath: string;
  browserIdentity: BrowserIdentity;
  initialTitle?: string;
  onStateChanged: () => void;
  onPageFocused: () => void;
  onDidFailLoad?: (
    errorCode: number,
    errorDescription: string,
    validatedURL: string
  ) => void;
  onDidNavigate?: (url: string, httpResponseCode: number) => void;
  getProxyCredentials?: (
    authInfo: Electron.AuthInfo
  ) => { username: string; password: string } | null;
  privacy?: TabPrivacySettings;
  webRtcProtected?: boolean;
}

const START_TAB_TITLE = "Новая вкладка";
const HOME_TAB_TITLE = "Мои вкладки";

export class BrowserTab {
  readonly id: string;
  kind: TabKind;
  readonly view: WebContentsView;

  private readonly startPagePath: string;
  private readonly startPageUrl: string;
  private readonly homePagePath: string;
  private readonly homePageUrl: string;
  private readonly bootstrapPagePath: string;
  private readonly bootstrapPageUrl: string;
  private readonly browserIdentity: BrowserIdentity;
  private readonly onStateChanged: () => void;
  private readonly onPageFocused: () => void;
  private readonly onDidFailLoad?: BrowserTabOptions["onDidFailLoad"];
  private readonly onDidNavigate?: BrowserTabOptions["onDidNavigate"];
  private readonly getProxyCredentials?: BrowserTabOptions["getProxyCredentials"];
  private readonly privacyRuntime: TabPrivacyRuntime;
  private readonly initialization: Promise<void>;

  private title: string;
  private currentUrl: string;
  private startPage = true;
  private homePage = false;
  private faviconUrl: string | null = null;
  private faviconRequest = 0;
  private privacy: TabPrivacySettings;
  private webRtcProtected = false;
  private resolvedIdentity: BrowserIdentity | null = null;
  private initializing = true;
  private discardBootstrapHistory = true;
  private pendingPageLoad: (() => void) | null = null;
  private destroyed = false;

  constructor(options: BrowserTabOptions) {
    this.id = options.id;
    this.kind = options.kind;
    this.startPagePath = options.startPagePath;
    this.startPageUrl = options.startPageUrl;
    this.homePagePath = options.homePagePath;
    this.homePageUrl = options.homePageUrl;
    this.bootstrapPagePath = options.bootstrapPagePath;
    this.bootstrapPageUrl = options.bootstrapPageUrl;
    this.browserIdentity = options.browserIdentity;
    this.onStateChanged = options.onStateChanged;
    this.onPageFocused = options.onPageFocused;
    this.onDidFailLoad = options.onDidFailLoad;
    this.onDidNavigate = options.onDidNavigate;
    this.getProxyCredentials = options.getProxyCredentials;
    this.privacy = options.privacy ?? emptyTabPrivacySettings();
    this.webRtcProtected = options.webRtcProtected === true;
    this.title = options.initialTitle?.trim() || START_TAB_TITLE;
    this.currentUrl = options.startPageUrl;

    this.view = new WebContentsView({
      webPreferences: {
        preload: options.pagePreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: options.partition,
        webSecurity: true,
        spellcheck: false
      }
    });
    this.view.setBackgroundColor("#f7fafe");
    if (this.webRtcProtected) {
      try {
        this.view.webContents.setWebRTCIPHandlingPolicy(
          "disable_non_proxied_udp"
        );
      } catch {
        // The CDP privacy runtime will apply the same policy again.
      }
    }
    this.attachEvents();
    installPageScrollbars(this.view.webContents);
    this.privacyRuntime = new TabPrivacyRuntime(this.view.webContents);
    this.initialization = this.initializeBrowserPage();
  }

  get webContents(): Electron.WebContents {
    return this.view.webContents;
  }

  loadStartPage(): void {
    if (this.destroyed) return;
    this.startPage = true;
    this.homePage = false;
    this.title = START_TAB_TITLE;
    this.currentUrl = this.startPageUrl;
    this.notify();
    this.loadWhenReady(() => this.openStartPage());
  }

  loadHomePage(): void {
    if (this.destroyed) return;
    this.startPage = false;
    this.homePage = true;
    this.title = HOME_TAB_TITLE;
    this.currentUrl = this.homePageUrl;
    this.notify();
    this.loadWhenReady(() => this.openHomePage());
  }

  loadURL(url: string): void {
    if (this.destroyed) return;
    this.startPage = false;
    this.homePage = false;
    this.currentUrl = url;
    this.notify();
    this.loadWhenReady(() => this.openUrl(url));
  }

  goBack(): void {
    if (this.destroyed || this.initializing) return;
    const history = this.webContents.navigationHistory;
    if (history.canGoBack()) history.goBack();
  }

  goForward(): void {
    if (this.destroyed || this.initializing) return;
    const history = this.webContents.navigationHistory;
    if (history.canGoForward()) history.goForward();
  }

  reload(): void {
    if (
      !this.destroyed &&
      !this.initializing &&
      !this.webContents.isLoadingMainFrame()
    ) {
      this.webContents.reload();
    }
  }

  stop(): void {
    if (!this.destroyed && !this.initializing) this.webContents.stop();
  }

  setVisible(visible: boolean): void {
    this.view.setVisible(visible);
  }

  getState(): TabViewState {
    const history = this.webContents.navigationHistory;
    return {
      id: this.id,
      kind: this.kind,
      title: this.title,
      url: this.currentUrl,
      isStartPage: this.startPage,
      isHomePage: this.homePage,
      canGoBack: !this.initializing && history.canGoBack(),
      canGoForward: !this.initializing && history.canGoForward(),
      isLoading:
        !this.initializing && this.webContents.isLoadingMainFrame(),
      faviconUrl: this.faviconUrl,
      pauseUntil: null,
      proxyStatus: null
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.privacyRuntime.dispose();
    if (!this.view.webContents.isDestroyed()) {
      try {
        if (this.view.webContents.debugger.isAttached()) {
          this.view.webContents.debugger.detach();
        }
      } catch {
        // The renderer may already be shutting down.
      }
      this.view.webContents.close();
    }
  }

  private attachEvents(): void {
    const contents = this.view.webContents;

    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => {
      if (this.initializing && url === this.bootstrapPageUrl) return;
      if (!this.isAllowedNavigation(url)) event.preventDefault();
    });

    contents.on(
      "did-start-navigation",
      (_event, _url, isInPlace, isMainFrame) => {
        if (this.initializing || isInPlace || !isMainFrame) return;
        this.faviconRequest++;
        if (this.faviconUrl !== null) {
          this.faviconUrl = null;
          this.notify();
        }
      }
    );

    contents.on("page-favicon-updated", (_event, favicons) => {
      if (this.initializing) return;
      const candidates = pickFavicons(favicons);
      const nextFavicon = candidates[0] ?? null;
      const request = ++this.faviconRequest;
      const canShowExternal =
        !this.webRtcProtected ||
        (nextFavicon !== null && nextFavicon.startsWith("data:"));
      if (canShowExternal && nextFavicon !== this.faviconUrl) {
        this.faviconUrl = nextFavicon;
        this.notify();
      }
      if (nextFavicon && !nextFavicon.startsWith("data:")) {
        void this.loadFaviconData(candidates, request);
      }
    });

    contents.on("did-navigate", (_event, url, httpResponseCode) => {
      if (this.initializing) return;
      if (this.discardBootstrapHistory) {
        this.discardBootstrapHistory = false;
        try {
          const history = contents.navigationHistory;
          if (history.length() > 1 && history.getActiveIndex() > 0) {
            history.removeEntryAtIndex(0);
          }
        } catch {
          // Ошибка истории не должна мешать навигации.
        }
      }
      this.currentUrl = url;
      this.startPage = url === this.startPageUrl;
      this.homePage = url === this.homePageUrl;
      this.title = this.internalPageTitle(url) ??
        (contents.getTitle().trim() || this.title);
      this.notify();
      this.onDidNavigate?.(url, httpResponseCode);
    });

    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (!isMainFrame || this.initializing) return;
      this.currentUrl = url;
      this.startPage = url === this.startPageUrl;
      this.homePage = url === this.homePageUrl;
      this.notify();
    });

    contents.on("page-title-updated", (_event, title) => {
      if (this.initializing) return;
      this.title = this.internalPageTitle(this.currentUrl) ??
        (title.trim() || this.title);
      this.notify();
    });

    contents.on("did-start-loading", () => {
      if (!this.initializing) this.notify();
    });

    contents.on("did-stop-loading", () => {
      if (!this.initializing) this.notify();
    });

    contents.on("focus", () => this.onPageFocused());

    contents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame || errorCode === -3) return;
        this.onDidFailLoad?.(errorCode, errorDescription, validatedURL);
      }
    );

    contents.on("login", (event, _details, authInfo, callback) => {
      if (!authInfo.isProxy) return;
      const credentials = this.getProxyCredentials?.(authInfo);
      if (!credentials) return;
      event.preventDefault();
      callback(credentials.username, credentials.password);
    });
  }

  private isAllowedNavigation(url: string): boolean {
    if (url === this.startPageUrl || url === this.homePageUrl) return true;
    try {
      const protocol = new URL(url).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }

  private internalPageTitle(url: string): string | null {
    if (url === this.startPageUrl) return START_TAB_TITLE;
    if (url === this.homePageUrl) return HOME_TAB_TITLE;
    return null;
  }

  private notify(): void {
    if (!this.destroyed) this.onStateChanged();
  }

  private async initializeBrowserPage(): Promise<void> {
    let resolvedIdentity = this.browserIdentity;
    try {
      await this.webContents.loadFile(this.bootstrapPagePath);
      if (this.destroyed) return;
      try {
        resolvedIdentity = await withTimeout(
          applyTabBrowserIdentity(this.webContents, this.browserIdentity),
          5000,
          "Не удалось применить браузерную идентичность вкладки вовремя."
        );
        this.resolvedIdentity = resolvedIdentity;
      } catch (error) {
        if (!this.destroyed) {
          console.warn(
            "Не удалось применить браузерную идентичность вкладки:",
            error
          );
        }
      }
      if (!this.destroyed && this.needsPrivacyRuntime()) {
        try {
          await withTimeout(
            this.privacyRuntime.apply(
              this.resolvedIdentity ?? resolvedIdentity,
              this.privacy,
              this.webRtcProtected
            ),
            5000,
            "Не удалось применить приватность вкладки вовремя."
          );
        } catch (error) {
          if (!this.destroyed) {
            console.warn("Не удалось применить приватность вкладки:", error);
          }
        }
      }
    } catch (error) {
      if (!this.destroyed) {
        console.warn("Не удалось инициализировать вкладку:", error);
      }
    } finally {
      this.initializing = false;
      const pending = this.pendingPageLoad;
      this.pendingPageLoad = null;
      if (!this.destroyed) pending?.();
    }
  }

  async updatePrivacy(
    privacy: TabPrivacySettings,
    webRtcProtected: boolean
  ): Promise<boolean> {
    await this.initialization;
    if (this.destroyed) return false;
    const changed =
      !sameTabPrivacySettings(this.privacy, privacy) ||
      this.webRtcProtected !== webRtcProtected;
    if (!changed) return false;
    this.privacy = privacy;
    this.webRtcProtected = webRtcProtected;
    try {
      this.webContents.setWebRTCIPHandlingPolicy(
        webRtcProtected
          ? "disable_non_proxied_udp"
          : "default"
      );
    } catch {
      // The tab may have been closed while the profile was updating.
    }
    await this.privacyRuntime.apply(
      this.resolvedIdentity ?? this.browserIdentity,
      this.privacy,
      this.webRtcProtected
    );
    return true;
  }

  private needsPrivacyRuntime(): boolean {
    return (
      this.webRtcProtected ||
      this.privacy.fingerprint.enabled ||
      this.privacy.identity.timezone !== null ||
      this.privacy.identity.locale !== null ||
      this.privacy.identity.languages.length > 0
    );
  }

  private loadWhenReady(operation: () => void): void {
    if (this.initializing) {
      this.pendingPageLoad = operation;
      return;
    }
    operation();
  }

  private openStartPage(): void {
    void this.webContents.loadFile(this.startPagePath).catch((error: unknown) => {
      if (this.destroyed) return;
      console.warn("Не удалось открыть стартовую страницу ЛЕГИОНА:", error);
    });
  }

  private openHomePage(): void {
    void this.webContents.loadFile(this.homePagePath).catch((error: unknown) => {
      if (this.destroyed) return;
      console.warn("Не удалось открыть страницу вкладок ЛЕГИОНА:", error);
    });
  }

  private openUrl(url: string): void {
    void this.webContents.loadURL(url).catch((error: unknown) => {
      if (this.destroyed) return;
      console.warn("Не удалось открыть страницу:", error);
    });
  }

  private async loadFaviconData(
    candidates: string[],
    request: number
  ): Promise<void> {
    for (const candidate of candidates) {
      const dataUrl = await fetchFaviconAsDataUrl(
        this.webContents.session,
        candidate,
        this.webContents.getURL()
      );
      if (this.destroyed || request !== this.faviconRequest) return;
      if (!dataUrl) continue;
      if (dataUrl !== this.faviconUrl) {
        this.faviconUrl = dataUrl;
        this.notify();
      }
      return;
    }
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  milliseconds: number,
  message: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), milliseconds);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function pickFavicons(favicons: string[]): string[] {
  const result: string[] = [];
  for (const favicon of favicons) {
    const sanitized = sanitizeFaviconUrl(favicon);
    if (sanitized && !result.includes(sanitized)) result.push(sanitized);
  }
  return result;
}
