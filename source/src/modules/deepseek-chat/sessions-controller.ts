import type { ChatStore } from "./chat-store.js";
import { renderSessions } from "./sessions-view.js";
import { SessionDialog } from "./session-dialog.js";
import type { ChatSession } from "./types.js";
import { byId, errorText } from "./ui.js";

interface ActiveRename {
  input: HTMLInputElement;
  finish(cancelled: boolean): void;
}

export interface SessionsControllerCallbacks {
  isLocked(): boolean;
  onSessionChanged(): void;
  beforeSessionChange(): void;
  focusComposer(): void;
  showToast(message: string, isError?: boolean): void;
  onSessionDeleted(session: ChatSession): void;
}

export class SessionsController {
  private readonly panel = byId<HTMLElement>("sessions-panel");
  private readonly backdrop = byId<HTMLDivElement>("sessions-backdrop");
  private readonly app = byId<HTMLElement>("app");
  private readonly toggle = byId<HTMLButtonElement>("sessions-toggle");
  private readonly closeButton = byId<HTMLButtonElement>("sessions-close");
  private readonly collapseButton = byId<HTMLButtonElement>("sessions-collapse");
  private readonly expandButton = byId<HTMLButtonElement>("sessions-expand");
  private readonly chatTitle = byId<HTMLSpanElement>("session-title");
  private readonly list = byId<HTMLDivElement>("sessions-list");
  private readonly empty = byId<HTMLDivElement>("sessions-empty");
  private readonly newButton = byId<HTMLButtonElement>("new-session");
  private readonly dialog = new SessionDialog();
  private activeRename: ActiveRename | null = null;
  private renameSyncTimer: number | null = null;

  constructor(
    private readonly store: ChatStore,
    private readonly callbacks: SessionsControllerCallbacks
  ) {
    this.toggle.addEventListener("click", () => this.open());
    this.closeButton.addEventListener("click", () => this.close());
    this.collapseButton.addEventListener("click", () => this.setCollapsed(true));
    this.expandButton.addEventListener("click", () => this.setCollapsed(false));
    this.backdrop.addEventListener("click", () => this.close());
    this.newButton.addEventListener("click", () => this.startNewChat());
    this.list.addEventListener("click", (event) => this.handleListClick(event));
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!this.activeRename) return;
        const target = event.target;
        if (target instanceof Node && this.activeRename.input.contains(target)) {
          return;
        }
        this.activeRename.finish(false);
      },
      true
    );
    window.addEventListener("keydown", (event) => {
      if (
        event.key === "Escape" &&
        this.panel.classList.contains("is-open") &&
        !document.querySelector("dialog[open]")
      ) {
        this.close();
      }
    });
    const narrow = window.matchMedia("(max-width: 760px)");
    narrow.addEventListener("change", () => {
      if (!narrow.matches) this.close();
    });
  }

  render(): void {
    if (this.activeRename) return;
    this.clearRenameSync();
    renderSessions(
      this.list,
      this.empty,
      this.store.state.sessions,
      this.store.state.activeSessionId,
      this.callbacks.isLocked()
    );
    this.newButton.disabled = this.callbacks.isLocked();
  }

  open(): void {
    if (!window.matchMedia("(max-width: 760px)").matches) return;
    this.panel.classList.add("is-open");
    this.backdrop.hidden = false;
    this.toggle.setAttribute("aria-expanded", "true");
  }

  close(): void {
    this.panel.classList.remove("is-open");
    this.backdrop.hidden = true;
    this.toggle.setAttribute("aria-expanded", "false");
  }

  private setCollapsed(collapsed: boolean): void {
    if (!window.matchMedia("(min-width: 761px)").matches) return;
    this.app.classList.toggle("is-sessions-collapsed", collapsed);
    this.collapseButton.setAttribute("aria-expanded", String(!collapsed));
    this.expandButton.setAttribute("aria-expanded", String(!collapsed));
    if (collapsed) {
      this.expandButton.focus();
    } else {
      this.collapseButton.focus();
    }
  }

  private startNewChat(): void {
    if (this.callbacks.isLocked()) {
      this.callbacks.showToast("Дождитесь завершения текущей операции.");
      return;
    }
    this.clearRenameSync();
    if (this.store.state.activeSessionId !== null) {
      this.callbacks.beforeSessionChange();
    }
    this.store.selectSession(null);
    this.store.saveSoon();
    this.close();
    this.callbacks.onSessionChanged();
    this.callbacks.focusComposer();
  }

  selectSessionById(sessionId: string | null): void {
    if (this.callbacks.isLocked()) return;
    const target =
      sessionId === null
        ? null
        : this.store.getSession(sessionId)?.id ?? null;
    if (this.store.state.activeSessionId === target) return;
    this.clearRenameSync();
    this.callbacks.beforeSessionChange();
    this.store.selectSession(target);
    this.store.saveSoon();
    this.close();
    this.callbacks.onSessionChanged();
  }

  private handleListClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>("[data-session-action]");
    const item = button?.closest<HTMLElement>(".session-item");
    const session = this.store.getSession(item?.dataset.sessionId ?? null);
    if (!button || !item || !session) return;
    if (this.callbacks.isLocked()) {
      this.callbacks.showToast("Дождитесь завершения текущей операции.");
      return;
    }
    switch (button.dataset.sessionAction) {
      case "open":
        this.openSession(session);
        break;
      case "rename":
        this.beginInlineRename(session, item);
        break;
      case "delete":
        void this.deleteSession(session);
        break;
    }
  }

  private openSession(session: ChatSession): void {
    if (this.store.state.activeSessionId === session.id) return;
    this.clearRenameSync();
    this.callbacks.beforeSessionChange();
    this.store.selectSession(session.id);
    this.store.saveSoon();
    this.close();
    this.callbacks.onSessionChanged();
    this.callbacks.focusComposer();
  }

  private beginInlineRename(session: ChatSession, item: HTMLElement): void {
    const existing = this.list.querySelector<HTMLInputElement>(
      ".session-title-input"
    );
    if (existing) {
      existing.focus();
      existing.select();
      return;
    }
    if (this.activeRename) this.activeRename.finish(false);
    this.clearRenameSync();

    const open = item.querySelector<HTMLButtonElement>(".session-open");
    if (!open) return;

    const input = document.createElement("input");
    input.className = "session-title-input";
    input.type = "text";
    input.maxLength = 100;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = session.title;
    input.setAttribute("aria-label", "Название сессии");
    open.hidden = true;
    item.classList.add("is-editing");
    open.after(input);

    let finished = false;
    const finish = (cancelled: boolean): void => {
      if (finished) return;
      finished = true;
      if (this.activeRename?.input === input) this.activeRename = null;
      const nextTitle = input.value.trim().slice(0, 100);
      input.remove();
      open.hidden = false;
      item.classList.remove("is-editing");
      if (cancelled) return;
      if (!nextTitle) {
        this.callbacks.showToast("Название сессии не может быть пустым.");
        return;
      }
      if (nextTitle === session.title) return;
      this.store.renameSession(session.id, nextTitle);
      void this.store.saveNow().catch((error: unknown) => {
        this.callbacks.showToast(
          `Не удалось сохранить название: ${errorText(error)}`,
          true
        );
      });
      open.title = nextTitle;
      const title = open.querySelector<HTMLElement>(".session-title");
      if (title) title.textContent = nextTitle;
      if (this.store.state.activeSessionId === session.id) {
        this.chatTitle.textContent = nextTitle;
      }
      this.scheduleRenameRefresh();
    };

    this.activeRename = { input, finish };
    input.addEventListener("blur", () => finish(false));
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        input.blur();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(true);
      }
    });
    input.focus();
    input.select();
  }

  private scheduleRenameRefresh(): void {
    this.clearRenameSync();
    this.renameSyncTimer = window.setTimeout(() => {
      this.renameSyncTimer = null;
      this.callbacks.onSessionChanged();
    }, 50);
  }

  private clearRenameSync(): void {
    if (this.renameSyncTimer === null) return;
    window.clearTimeout(this.renameSyncTimer);
    this.renameSyncTimer = null;
  }

  private async deleteSession(session: ChatSession): Promise<void> {
    if (!(await this.dialog.confirmDelete(session.title))) return;
    if (this.store.state.activeSessionId === session.id) {
      this.callbacks.beforeSessionChange();
    }
    this.store.deleteSession(session.id);
    this.store.saveSoon();
    this.callbacks.onSessionChanged();
    this.callbacks.onSessionDeleted(session);
  }
}
