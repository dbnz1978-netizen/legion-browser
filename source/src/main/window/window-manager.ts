import {
  BaseWindow,
  WebContentsView,
  screen,
  type Rectangle,
  type WebContents
} from "electron";
import { CHROME_PAGE_PATH, PRELOAD_PATH } from "../paths.js";

export const HEADER_HEIGHT = 72;
const TAB_BAR_HEIGHT = 48;
const CHROME_HEIGHT = HEADER_HEIGHT + TAB_BAR_HEIGHT;
const REFERENCE_WIDTH = 1440;
const REFERENCE_HEIGHT = 880;
const SCREEN_MARGIN = 32;
const MIN_WIDTH = 1120;
const MIN_HEIGHT = 640;

export class WindowManager {
  private readonly window: BaseWindow;
  private readonly chromeView: WebContentsView;
  private readonly resizeListeners = new Set<() => void>();
  private readonly closedListeners = new Set<() => void>();
  private readonly beforeCloseListeners = new Set<
    () => void | Promise<void>
  >();
  private closed = false;
  private closing = false;
  private allowClose = false;
  private sidePanelOpen = false;
  private sidePanelWidth = 0;

  constructor() {
    const workArea = screen.getPrimaryDisplay().workAreaSize;
    const width = Math.min(
      REFERENCE_WIDTH,
      Math.max(720, workArea.width - SCREEN_MARGIN)
    );
    const height = Math.min(
      REFERENCE_HEIGHT,
      Math.max(560, workArea.height - SCREEN_MARGIN)
    );

    this.window = new BaseWindow({
      width,
      height,
      minWidth: Math.min(MIN_WIDTH, width),
      minHeight: Math.min(MIN_HEIGHT, height),
      frame: false,
      transparent: true,
      roundedCorners: false,
      thickFrame: true,
      resizable: true,
      hasShadow: false,
      backgroundColor: "#00000000",
      title: "ЛЕГИОН",
      show: false,
      useContentSize: true,
      center: true
    });

    this.chromeView = new WebContentsView({
      webPreferences: {
        preload: PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    this.chromeView.setBackgroundColor("#0f1a2b");
    this.window.contentView.addChildView(this.chromeView);
    this.applyChromeBounds();

    this.window.on("resize", () => {
      if (this.closed) return;
      this.applyChromeBounds();
      for (const listener of this.resizeListeners) listener();
    });

    this.window.on("close", (event) => {
      if (this.allowClose) return;
      event.preventDefault();
      if (this.closing) return;
      this.closing = true;
      void this.runBeforeClose().finally(() => {
        this.allowClose = true;
        if (!this.closed) this.window.close();
      });
    });

    this.window.once("closed", () => {
      this.closed = true;
      for (const listener of this.closedListeners) listener();
      this.closedListeners.clear();
      this.resizeListeners.clear();
      this.beforeCloseListeners.clear();
    });
  }

  async loadChrome(): Promise<void> {
    await this.chromeView.webContents.loadFile(CHROME_PAGE_PATH);
  }

  show(): void {
    if (!this.closed) this.window.show();
  }

  closeWindow(): void {
    if (!this.closed) this.window.close();
  }

  minimizeWindow(): void {
    if (!this.closed) this.window.minimize();
  }

  toggleMaximizeWindow(): void {
    if (this.closed) return;
    if (this.window.isMaximized()) this.window.unmaximize();
    else this.window.maximize();
  }

  isMaximized(): boolean {
    return !this.closed && this.window.isMaximized();
  }

  getChromeWebContents(): WebContents {
    return this.chromeView.webContents;
  }

  getWindow(): BaseWindow {
    return this.window;
  }

  getContentSize(): { width: number; height: number } {
    const [width, height] = this.window.getContentSize();
    return { width, height };
  }

  getPageBounds(): Rectangle {
    const { width, height } = this.getContentSize();
    const panelWidth = this.sidePanelOpen ? this.sidePanelWidth : 0;
    return {
      x: 0,
      y: CHROME_HEIGHT,
      width: Math.max(0, width - panelWidth),
      height: Math.max(0, height - CHROME_HEIGHT)
    };
  }

  getSidePanelBounds(): Rectangle {
    const { width, height } = this.getContentSize();
    const page = this.getPageBounds();
    return {
      x: page.width,
      y: CHROME_HEIGHT,
      width: Math.max(0, width - page.width),
      height: Math.max(0, height - CHROME_HEIGHT)
    };
  }

  /**
   * SidePanel is the only writer of this layout mirror. It remains the owner of
   * the panel's visibility and width; WindowManager stores the current values
   * so page bounds and browser state can be computed.
   */
  setSidePanelLayout(open: boolean, width: number): void {
    this.sidePanelOpen = open;
    this.sidePanelWidth = Math.max(0, width);
    for (const listener of this.resizeListeners) listener();
  }

  isSidePanelOpen(): boolean {
    return this.sidePanelOpen;
  }

  addPageView(view: WebContentsView): void {
    if (this.closed) return;
    this.window.contentView.addChildView(view);
    view.setBounds(this.getPageBounds());
  }

  removePageView(view: WebContentsView): void {
    if (this.closed) return;
    try {
      this.window.contentView.removeChildView(view);
    } catch {
      // The window may already be tearing down together with its child views.
    }
  }

  setPageViewBounds(view: WebContentsView): void {
    if (!this.closed) view.setBounds(this.getPageBounds());
  }

  addOverlayView(view: WebContentsView): void {
    if (!this.closed) this.window.contentView.addChildView(view);
  }

  removeOverlayView(view: WebContentsView): void {
    if (this.closed) return;
    try {
      this.window.contentView.removeChildView(view);
    } catch {
      // The window may already be tearing down together with its child views.
    }
  }

  onResize(listener: () => void): () => void {
    this.resizeListeners.add(listener);
    return () => this.resizeListeners.delete(listener);
  }

  onClosed(listener: () => void): void {
    if (this.closed) {
      listener();
      return;
    }
    this.closedListeners.add(listener);
  }

  onBeforeClose(listener: () => void | Promise<void>): () => void {
    this.beforeCloseListeners.add(listener);
    return () => this.beforeCloseListeners.delete(listener);
  }

  private async runBeforeClose(): Promise<void> {
    for (const listener of this.beforeCloseListeners) {
      try {
        await listener();
      } catch (error) {
        console.warn("Ошибка подготовки окна к закрытию:", error);
      }
    }
  }

  private applyChromeBounds(): void {
    const { width, height } = this.getContentSize();
    this.chromeView.setBounds({
      x: 0,
      y: 0,
      width,
      height: Math.min(CHROME_HEIGHT, height)
    });
  }

}
