import { BaseWindow, WebContentsView, type WebContents } from "electron";
import { join } from "node:path";

const TOOLBAR_HEIGHT = 85;
const SETTINGS_TOOLBAR_HEIGHT = 280;

export class WindowManager {
  private readonly mainWindow: BaseWindow;
  private readonly toolbarView: WebContentsView;
  private settingsExpanded = false;

  constructor(
    private readonly pageView: WebContentsView,
    private readonly onClosed: () => void
  ) {
    this.mainWindow = new BaseWindow({
      width: 1280,
      height: 850,
      minWidth: 820,
      minHeight: 560,
      title: "Легион",
      backgroundColor: "#f4f6fa",
      autoHideMenuBar: true
    });

    this.toolbarView = new WebContentsView({
      webPreferences: {
        preload: join(__dirname, "../../preload/index.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    this.mainWindow.contentView.addChildView(this.toolbarView);
    this.mainWindow.contentView.addChildView(this.pageView);

    this.mainWindow.on("resize", () => this.layoutViews());
    this.mainWindow.on("closed", () => {
      this.onClosed();
      if (!this.toolbarView.webContents.isDestroyed()) {
        this.toolbarView.webContents.close();
      }
      if (!this.pageView.webContents.isDestroyed()) {
        this.pageView.webContents.close();
      }
    });

    this.layoutViews();
  }

  getToolbarWebContents(): WebContents {
    return this.toolbarView.webContents;
  }

  setSettingsExpanded(expanded: boolean): void {
    this.settingsExpanded = expanded;
    this.layoutViews();
  }

  async loadToolbar(): Promise<void> {
    await this.toolbarView.webContents.loadFile(
      join(__dirname, "../../renderer/index.html")
    );
    this.layoutViews();
    this.mainWindow.show();
  }

  private layoutViews(): void {
    if (this.mainWindow.isDestroyed()) return;

    const [width, height] = this.mainWindow.getContentSize();
    const requestedToolbarHeight = this.settingsExpanded
      ? SETTINGS_TOOLBAR_HEIGHT
      : TOOLBAR_HEIGHT;
    const toolbarHeight = Math.min(requestedToolbarHeight, height);

    this.toolbarView.setBounds({
      x: 0,
      y: 0,
      width,
      height: toolbarHeight
    });

    this.pageView.setBounds({
      x: 0,
      y: toolbarHeight,
      width,
      height: Math.max(0, height - toolbarHeight)
    });
  }
}
