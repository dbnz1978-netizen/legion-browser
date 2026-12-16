import { WebContentsView, type WebContents } from "electron";
import { PRELOAD_PATH, SETTINGS_PAGE_PATH } from "../paths.js";
import { HEADER_HEIGHT, type WindowManager } from "../window/window-manager.js";

export class SettingsPanel {
  private view: WebContentsView | null = null;
  private readonly unsubscribeResize: () => void;

  constructor(private readonly windowManager: WindowManager) {
    this.unsubscribeResize = windowManager.onResize(() => this.applyBounds());
  }

  getWebContents(): WebContents | null {
    return this.view?.webContents ?? null;
  }

  isOpen(): boolean {
    return this.view !== null && !this.view.webContents.isDestroyed();
  }

  focus(): void {
    if (this.isOpen()) this.view?.webContents.focus();
  }

  async toggle(): Promise<void> {
    if (this.view) {
      this.close();
      return;
    }
    await this.open();
  }

  async open(): Promise<void> {
    if (this.view) {
      this.view.webContents.focus();
      return;
    }

    const view = new WebContentsView({
      webPreferences: {
        preload: PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    view.setBackgroundColor("#00000000");
    view.setVisible(false);
    this.view = view;
    this.windowManager.addOverlayView(view);
    this.applyBounds();

    try {
      await view.webContents.loadFile(SETTINGS_PAGE_PATH);
    } catch (error) {
      if (this.view === view) this.close();
      throw error;
    }

    if (this.view !== view || view.webContents.isDestroyed()) return;
    view.setVisible(true);
    view.webContents.focus();
  }

  close(): void {
    const view = this.view;
    if (!view) return;
    this.view = null;
    this.windowManager.removeOverlayView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  dispose(): void {
    this.close();
    this.unsubscribeResize();
  }

  private applyBounds(): void {
    if (!this.view) return;
    const { width, height } = this.windowManager.getContentSize();
    this.view.setBounds({
      x: 0,
      y: HEADER_HEIGHT,
      width,
      height: Math.max(0, height - HEADER_HEIGHT)
    });
  }
}
