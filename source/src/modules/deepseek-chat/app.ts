import type { ModuleContext } from "../../shared/module-host-api.js";
import { ChatController } from "./chat-controller.js";
import { ChatStore } from "./chat-store.js";
import { SessionsController } from "./sessions-controller.js";
import { SettingsController } from "./settings-controller.js";
import { effortLabel } from "./models.js";
import { normalizeState } from "./storage.js";
import {
  byId,
  createElement,
  errorText,
  formatBalanceSummary,
  formatTokens,
  sessionTokens
} from "./ui.js";

export class DeepSeekChatApp {
  private readonly host = window.intellectHost;
  private readonly instanceName = byId<HTMLHeadingElement>("instance-name");
  private readonly welcomeTitle = byId<HTMLHeadingElement>("welcome-title");
  private readonly sessionTitle = byId<HTMLSpanElement>("session-title");
  private readonly settingsButton = byId<HTMLButtonElement>("settings-button");
  private readonly balanceChip = byId<HTMLButtonElement>("balance-chip");
  private readonly tokenStatus = byId<HTMLSpanElement>("token-status");
  private readonly modelStatus = byId<HTMLSpanElement>("model-status");
  private readonly managerButton = byId<HTMLButtonElement>("manager-button");
  private readonly toast = byId<HTMLDivElement>("toast");

  private context!: ModuleContext;
  private store!: ChatStore;
  private settings!: SettingsController;
  private chat!: ChatController;
  private sessions!: SessionsController;
  private toastTimer = 0;
  private reportingEnabled = false;
  private lastReportedSessionId: string | null | undefined;

  async init(): Promise<void> {
    this.context = await this.host.getContext();
    const state = normalizeState(await this.host.getState());
    this.store = new ChatStore(this.host, state);
    this.settings = new SettingsController(
      this.host,
      {
        onSettingsChange: (model, effort) => {
          this.store.setSettings(model, effort);
          this.store.saveSoon();
        },
        onChanged: () => {
          this.refreshChrome();
        },
        onResetUsage: () => this.resetUsage()
      },
      this.context.module.settingsLabel,
      this.context.instance.hasKey,
      this.context.instance.keyHint,
      state.settings.model,
      state.settings.effort
    );
    this.chat = new ChatController(
      this.host,
      this.store,
      this.settings,
      {
        onConversationChanged: () => this.refreshChrome(),
        showToast: (message, isError) => this.showToast(message, isError),
        openSettings: () => this.openSettings()
      }
    );
    this.sessions = new SessionsController(this.store, {
      isLocked: () => this.chat.isBusy(),
      onSessionChanged: () => {
        this.chat.renderConversation();
        this.refreshChrome();
        this.chat.updateComposer();
      },
      beforeSessionChange: () => this.chat.clearAttachments(),
      focusComposer: () => this.chat.focusComposer(),
      showToast: (message, isError) => this.showToast(message, isError),
      onSessionDeleted: (session) => this.chat.deleteSessionFiles(session)
    });
    this.instanceName.textContent = this.context.instance.name;
    this.welcomeTitle.textContent = `Чат ${this.context.instance.name}`;
    document.title = this.context.instance.name;
    this.settingsButton.title = this.context.module.settingsLabel;
    this.settingsButton.setAttribute("aria-label", this.context.module.settingsLabel);
    this.settingsButton.addEventListener("click", () => this.openSettings());
    this.balanceChip.addEventListener("click", () => this.openSettings());
    this.managerButton.addEventListener("click", () => {
      this.chat.clearAttachments();
      void this.host.showManager();
    });
    const search = new URLSearchParams(window.location.search);
    const requestedSession = search.get("sessionId");
    const initialRequestId =
      search.get("sessionRequestId") ?? undefined;
    if (requestedSession !== null) {
      this.sessions.selectSessionById(requestedSession || null);
    }
    this.host.onSelectSession((sessionId, requestId) => {
      const reportingEnabled = this.reportingEnabled;
      this.reportingEnabled = false;
      try {
        this.sessions.selectSessionById(sessionId);
      } finally {
        this.reportingEnabled = reportingEnabled;
      }
      this.reportActiveSession(requestId, true);
    });
    this.reportingEnabled = true;
    this.lastReportedSessionId = this.store.state.activeSessionId;
    this.settings.setUsage(this.store.state.usage);
    this.refreshChrome();
    this.chat.renderConversation();
    this.chat.updateComposer();
    this.reportActiveSession(initialRequestId, true);
    const settingsRequested =
      search.get("panel") === "settings";
    if (settingsRequested) {
      this.openSettings();
    } else {
      this.settings.loadInitial();
    }
    window.addEventListener("beforeunload", () => {
      void this.store.saveNow().catch(() => undefined);
    });
  }

  private refreshChrome(): void {
    if (
      this.reportingEnabled &&
      this.store.state.activeSessionId !== this.lastReportedSessionId
    ) {
      this.reportActiveSession();
    }
    const session = this.store.activeSession();
    this.sessionTitle.textContent = session?.title ?? "Новый чат";
    this.balanceChip.textContent = this.settings.balanceLoadingNow
      ? "Баланс: загрузка…"
      : `Баланс: ${formatBalanceSummary(this.settings.balanceValue)}`;
    this.balanceChip.title = this.settings.balanceErrorText
      ? this.settings.balanceErrorText
      : this.context.module.settingsLabel;
    const currentTokens = session ? sessionTokens(session) : 0;
    this.tokenStatus.textContent = `Токены: ${formatTokens(
      currentTokens
    )} / всего ${formatTokens(this.store.state.usage.totalTokens)}`;
    if (this.settings.modelsLoadingNow) {
      this.modelStatus.textContent = "Загрузка модели…";
      this.modelStatus.title = "";
    } else if (this.settings.model) {
      this.modelStatus.textContent = `${this.settings.model} · ${effortLabel(
        this.settings.effort
      )}`;
      this.modelStatus.title = this.settings.model;
    } else {
      this.modelStatus.textContent = "Модель не выбрана";
      this.modelStatus.title = this.settings.modelsErrorText;
    }
    this.sessions.render();
    this.chat.updateComposer();
  }

  private reportActiveSession(
    requestId?: string,
    force = false
  ): void {
    const sessionId = this.store.state.activeSessionId;
    if (!force && sessionId === this.lastReportedSessionId) return;
    this.lastReportedSessionId = sessionId;
    void this.host.reportActiveSession(sessionId, requestId).catch(() => undefined);
  }

  private openSettings(): void {
    this.sessions.close();
    this.settings.open();
  }

  private resetUsage(): void {
    this.store.resetUsage();
    this.settings.setUsage(this.store.state.usage);
    this.chat.renderConversation();
    this.refreshChrome();
    this.showToast("Учёт токенов сброшен.");
    void this.store.saveNow().catch((error: unknown) => {
      this.showToast(
        `Не удалось сохранить историю: ${errorText(error)}`,
        true
      );
    });
  }

  private showToast(message: string, isError = false): void {
    this.toast.textContent = message;
    this.toast.classList.toggle("is-error", isError);
    this.toast.hidden = false;
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toast.hidden = true;
    }, 5000);
  }
}

export function startChatApp(): void {
  const app = new DeepSeekChatApp();
  void app.init().catch((error: unknown) => {
    const box = createElement("div", "message-error");
    box.textContent = `Не удалось запустить модуль: ${errorText(error)}`;
    byId<HTMLElement>("app").appendChild(box);
  });
}
