import { WebContentsView } from "electron";
import type { BrowserState } from "../../shared/browser-api.js";

export type BrowserStateListener = (state: BrowserState) => void;

export class BrowserService {
  private errorMessage: string | null = null;
  private readonly view: WebContentsView;

  constructor(private readonly onStateChanged: BrowserStateListener = () => undefined) {
    this.view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true
      }
    });

    const contents = this.view.webContents;

    // The first version does not open popups or new windows from web pages.
    contents.setWindowOpenHandler(() => ({ action: "deny" }));

    // Only ordinary web addresses may be opened in the embedded browser.
    contents.on("will-navigate", (event, navigationUrl) => {
      try {
        const protocol = new URL(navigationUrl).protocol;
        if (protocol !== "http:" && protocol !== "https:") {
          event.preventDefault();
        }
      } catch {
        event.preventDefault();
      }
    });

    contents.on("did-start-loading", () => {
      this.errorMessage = null;
      this.publishState();
    });

    contents.on("did-stop-loading", () => this.publishState());
    contents.on("did-navigate", () => this.publishState());
    contents.on("did-navigate-in-page", () => this.publishState());
    contents.on("page-title-updated", () => this.publishState());

    contents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      // -3 is ERR_ABORTED, commonly emitted when a navigation is superseded.
      if (!isMainFrame || errorCode === -3) return;
      this.errorMessage = errorDescription || ("Ошибка загрузки: " + errorCode);
      this.publishState();
    });
  }

  getView(): WebContentsView {
    return this.view;
  }

  getState(): BrowserState {
    const contents = this.view.webContents;
    return {
      url: contents.getURL(),
      title: contents.getTitle() || "Легион",
      canGoBack: contents.canGoBack(),
      canGoForward: contents.canGoForward(),
      isLoading: contents.isLoading(),
      errorMessage: this.errorMessage
    };
  }

  async loadURL(url: string): Promise<void> {
    this.errorMessage = null;
    await this.view.webContents.loadURL(url);
    this.publishState();
  }

  goBack(): void {
    const contents = this.view.webContents;
    if (contents.canGoBack()) contents.goBack();
  }

  goForward(): void {
    const contents = this.view.webContents;
    if (contents.canGoForward()) contents.goForward();
  }

  reload(): void {
    this.errorMessage = null;
    this.view.webContents.reload();
    this.publishState();
  }

  publishState(): void {
    if (this.view.webContents.isDestroyed()) return;
    this.onStateChanged(this.getState());
  }
}
