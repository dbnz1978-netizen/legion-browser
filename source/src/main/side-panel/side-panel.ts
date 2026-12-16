import { WebContentsView, type WebContents } from "electron";
import type { SidePanelLayout } from "../../shared/browser-api.js";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import { PRELOAD_PATH, SIDE_PANEL_PAGE_PATH } from "../paths.js";
import type { WindowManager } from "../window/window-manager.js";
import {
  clampSidePanelWidth,
  SIDE_PANEL_DEFAULT_WIDTH
} from "./side-panel-width.js";

export class SidePanel {
  private readonly view: WebContentsView;
  private readonly unsubscribeResize: () => void;
  private readonly widthListeners = new Set<(width: number) => void>();
  private width = SIDE_PANEL_DEFAULT_WIDTH;
  private opened = false;

  constructor(private readonly windowManager: WindowManager) {
    this.view = new WebContentsView({
      webPreferences: {
        preload: PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    this.view.setBackgroundColor("#eef4fb");
    this.view.setVisible(false);
    this.windowManager.addOverlayView(this.view);
    this.unsubscribeResize = this.windowManager.onResize(() =>
      this.handleWindowResize()
    );
    this.applyBounds();
    this.view.webContents.on("did-finish-load", () => this.sendLayout());

    void this.view.webContents.loadFile(SIDE_PANEL_PAGE_PATH).catch((error: unknown) => {
      console.error("Не удалось загрузить боковой блок ЛЕГИОНА:", error);
    });
  }

  open(): void {
    if (this.opened) return;
    const { width: windowWidth } = this.windowManager.getContentSize();
    const previousWidth = this.width;
    this.width = clampSidePanelWidth(this.width, windowWidth);
    this.opened = true;
    this.view.setVisible(true);
    this.windowManager.setSidePanelLayout(true, this.width);
    this.applyBounds();
    if (this.width !== previousWidth) this.notifyWidthChanged();
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.view.setVisible(false);
    this.windowManager.setSidePanelLayout(false, this.width);
    this.applyBounds();
  }

  toggle(): void {
    if (this.opened) this.close();
    else this.open();
  }

  setWidth(value: number): void {
    if (!Number.isFinite(value)) return;
    const { width: windowWidth } = this.windowManager.getContentSize();
    const nextWidth = clampSidePanelWidth(value, windowWidth);
    if (nextWidth === this.width) return;

    this.width = nextWidth;
    if (this.opened) this.windowManager.setSidePanelLayout(true, this.width);
    this.applyBounds();
    this.notifyWidthChanged();
  }

  setLeftColumnWidth(width: number): void {
    if (!Number.isFinite(width)) return;
    const { width: windowWidth } = this.windowManager.getContentSize();
    this.setWidth(windowWidth - Math.round(width));
  }

  getWebContents(): WebContents {
    return this.view.webContents;
  }

  getWidth(): number {
    return this.width;
  }

  onWidthChanged(listener: (width: number) => void): () => void {
    this.widthListeners.add(listener);
    return () => this.widthListeners.delete(listener);
  }

  dispose(): void {
    this.unsubscribeResize();
    this.widthListeners.clear();
    this.opened = false;
    this.view.setVisible(false);
    this.windowManager.removeOverlayView(this.view);
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
  }

  private applyBounds(): void {
    if (this.view.webContents.isDestroyed()) return;
    this.view.setBounds(this.windowManager.getSidePanelBounds());
    this.sendLayout();
  }

  private handleWindowResize(): void {
    const { width: windowWidth } = this.windowManager.getContentSize();
    const nextWidth = clampSidePanelWidth(this.width, windowWidth);
    if (nextWidth !== this.width) {
      this.width = nextWidth;
      this.windowManager.setSidePanelLayout(this.opened, this.width);
      this.notifyWidthChanged();
    }
    this.applyBounds();
  }

  private sendLayout(): void {
    if (this.view.webContents.isDestroyed()) return;
    const layout: SidePanelLayout = {
      leftColumnWidth: this.windowManager.getPageBounds().width
    };
    this.view.webContents.send(IPC_CHANNELS.sidePanelLayoutChanged, layout);
  }

  private notifyWidthChanged(): void {
    for (const listener of this.widthListeners) listener(this.width);
  }
}
