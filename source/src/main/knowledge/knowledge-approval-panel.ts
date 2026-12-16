import { ipcMain, WebContentsView, type WebContents } from "electron";
import type { KnowledgeApprovalCard } from "../../shared/knowledge-approval.js";
import { IPC_CHANNELS } from "../../shared/ipc-channels.js";
import {
  APPROVAL_PAGE_PATH,
  APPROVAL_PRELOAD_PATH
} from "../paths.js";
import { HEADER_HEIGHT, type WindowManager } from "../window/window-manager.js";

interface PendingApproval {
  card: KnowledgeApprovalCard;
  resolve: (approved: boolean) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

const CHANNELS = [
  IPC_CHANNELS.knowledgeApprovalGet,
  IPC_CHANNELS.knowledgeApprovalDecision
] as const;

/**
 * Host-owned diff card. It is deliberately outside the module renderer so a
 * model cannot click its own confirmation or bypass the apply boundary.
 */
export class KnowledgeApprovalPanel {
  private readonly queue: PendingApproval[] = [];
  private current: PendingApproval | null = null;
  private view: WebContentsView | null = null;
  private readonly unsubscribeResize: () => void;
  private registered = false;

  constructor(private readonly windowManager: WindowManager) {
    this.unsubscribeResize = windowManager.onResize(() => this.applyBounds());
  }

  register(): void {
    if (this.registered) return;
    this.registered = true;
    ipcMain.handle(IPC_CHANNELS.knowledgeApprovalGet, (event) =>
      this.senderIsCurrent(event.sender) ? this.current?.card ?? null : null
    );
    ipcMain.handle(
      IPC_CHANNELS.knowledgeApprovalDecision,
      (
        event,
        requestId: unknown,
        approved: unknown
      ) => {
        if (!this.senderIsCurrent(event.sender)) {
          throw new Error("Запрос отклонён: недоверенный источник IPC.");
        }
        if (
          typeof requestId !== "string" ||
          typeof approved !== "boolean" ||
          !this.current ||
          this.current.card.requestId !== requestId
        ) {
          throw new Error("Предложение подтверждения не найдено.");
        }
        this.finishCurrent(approved);
      }
    );
  }

  request(card: KnowledgeApprovalCard, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const entry: PendingApproval = { card, resolve, signal };
      if (signal) {
        entry.onAbort = () => this.cancel(entry);
        signal.addEventListener("abort", entry.onAbort, { once: true });
      }
      this.queue.push(entry);
      this.pump();
    });
  }

  dispose(): void {
    this.unsubscribeResize();
    for (const entry of [...this.queue]) this.settle(entry, false);
    this.queue.length = 0;
    if (this.current) this.finishCurrent(false);
    if (this.registered) {
      for (const channel of CHANNELS) ipcMain.removeHandler(channel);
      this.registered = false;
    }
  }

  private pump(): void {
    if (this.current || this.queue.length === 0) return;
    const entry = this.queue.shift()!;
    this.current = entry;
    this.openView();
  }

  private openView(): void {
    const view = new WebContentsView({
      webPreferences: {
        preload: APPROVAL_PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    this.view = view;
    view.setBackgroundColor("#00000000");
    view.setVisible(false);
    this.windowManager.addOverlayView(view);
    this.applyBounds();
    view.webContents.on("will-navigate", (event) => event.preventDefault());
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    void view.webContents
      .loadFile(APPROVAL_PAGE_PATH)
      .then(() => {
        if (this.view !== view || view.webContents.isDestroyed()) return;
        view.setVisible(true);
        view.webContents.focus();
      })
      .catch((error: unknown) => {
        console.warn("Не удалось открыть карточку подтверждения знаний:", error);
        if (this.view === view) this.finishCurrent(false);
      });
  }

  private senderIsCurrent(sender: WebContents): boolean {
    return Boolean(
      this.view &&
        !this.view.webContents.isDestroyed() &&
        this.view.webContents === sender
    );
  }

  private cancel(entry: PendingApproval): void {
    if (this.current === entry) {
      this.finishCurrent(false);
      return;
    }
    const index = this.queue.indexOf(entry);
    if (index >= 0) {
      this.queue.splice(index, 1);
      this.settle(entry, false);
    }
  }

  private finishCurrent(approved: boolean): void {
    const entry = this.current;
    if (!entry) return;
    this.current = null;
    this.closeView();
    this.settle(entry, approved);
    this.pump();
  }

  private settle(entry: PendingApproval, approved: boolean): void {
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
    }
    entry.resolve(approved);
  }

  private closeView(): void {
    const view = this.view;
    this.view = null;
    if (!view) return;
    this.windowManager.removeOverlayView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  private applyBounds(): void {
    if (!this.view || this.view.webContents.isDestroyed()) return;
    const { width, height } = this.windowManager.getContentSize();
    this.view.setBounds({
      x: 0,
      y: HEADER_HEIGHT,
      width,
      height: Math.max(0, height - HEADER_HEIGHT)
    });
  }
}
