import type { ModuleHostApi } from "../../shared/module-host-api.js";
import { AttachmentManager } from "./attachments.js";
import { ChatGeneration } from "./chat-generation.js";
import type { ChatStore } from "./chat-store.js";
import { ComposerView } from "./composer.js";
import { deleteFile } from "./deepseek-api.js";
import { createMessageElement } from "./message-view.js";
import {
  createAssistantMessage,
  createSessionTitle,
  createUserMessage
} from "./message-factory.js";
import type { SettingsController } from "./settings-controller.js";
import type {
  ChatAttachment,
  ChatMessage,
  ChatSession
} from "./types.js";
import { byId, errorText } from "./ui.js";

export interface ChatControllerCallbacks {
  onConversationChanged(): void;
  showToast(message: string, isError?: boolean): void;
  openSettings(): void;
}

export class ChatController {
  private readonly chatBody = byId<HTMLElement>("chat-body");
  private readonly messages = byId<HTMLDivElement>("messages");
  private readonly welcome = byId<HTMLDivElement>("chat-welcome");
  private readonly composer: ComposerView;
  private readonly attachments: AttachmentManager;

  private generation: ChatGeneration | null = null;
  private preparing = false;
  private liveFrame = 0;
  private stopRequested = false;

  constructor(
    private readonly host: ModuleHostApi,
    private readonly store: ChatStore,
    private readonly settings: SettingsController,
    private readonly callbacks: ChatControllerCallbacks
  ) {
    this.composer = new ComposerView({
      onSend: (text) => void this.sendMessage(text),
      onStop: () => void this.stopGeneration(),
      onFilesSelected: (files) => this.handleFiles(files),
      onRemoveFile: (id) => this.attachments.remove(id),
      onComposerHeightChange: (height) => {
        this.store.setComposerHeight(height);
        this.store.saveSoon();
      }
    }, this.store.state.settings.composerHeight);
    this.attachments = new AttachmentManager(this.host, {
      onChange: (files) => this.composer.setFiles(files),
      onError: (message) => this.callbacks.showToast(message, true)
    });
    this.messages.addEventListener("click", (event) =>
      this.handleMessagesClick(event)
    );
    window.addEventListener("pagehide", () => this.cancelForUnload());
    window.addEventListener("beforeunload", () => this.cancelForUnload());
    this.updateComposer();
  }

  isBusy(): boolean {
    return this.generation !== null || this.preparing;
  }

  renderConversation(): void {
    const session = this.store.activeSession();
    const messages = session?.messages ?? [];
    this.welcome.hidden = messages.length > 0;
    this.messages.hidden = messages.length === 0;
    this.messages.replaceChildren(
      ...messages.map((message) => createMessageElement(message))
    );
    this.chatBody.scrollTop = messages.length ? this.chatBody.scrollHeight : 0;
  }

  updateComposer(): void {
    this.composer.setConnectionState(
      this.settings.hasKey,
      this.settings.hasSelectedModel(),
      this.settings.model,
      this.settings.modelsLoadingNow
    );
    this.composer.setSending(this.generation !== null);
  }

  clearAttachments(): void {
    this.attachments.clear();
  }

  deleteSessionFiles(session: ChatSession): void {
    const retained = new Set<string>();
    for (const other of this.store.state.sessions) {
      for (const message of other.messages) {
        for (const attachment of message.attachments) {
          if (attachment.fileId) retained.add(attachment.fileId);
        }
      }
    }
    const fileIds = new Set<string>();
    for (const message of session.messages) {
      for (const attachment of message.attachments) {
        if (attachment.fileId) fileIds.add(attachment.fileId);
      }
    }
    for (const fileId of fileIds) {
      if (retained.has(fileId)) continue;
      void deleteFile(this.host, fileId).catch((error: unknown) => {
        this.callbacks.showToast(
          `Не удалось удалить файл из DeepSeek: ${errorText(error)}`,
          true
        );
      });
    }
  }

  focusComposer(): void {
    this.composer.focus();
  }

  private async sendMessage(text: string): Promise<void> {
    if (this.generation || this.preparing) return;
    const attached = this.attachments.getFiles();
    if (attached.some((file) => file.status === "uploading")) {
      this.callbacks.showToast("Дождитесь загрузки файлов.");
      return;
    }
    if (!this.settings.hasKey) {
      this.callbacks.showToast("Укажите API-ключ DeepSeek в настройках.", true);
      this.callbacks.openSettings();
      return;
    }
    if (!this.settings.hasSelectedModel()) {
      this.callbacks.showToast("Выберите модель в настройках DeepSeek.", true);
      this.callbacks.openSettings();
      return;
    }
    const content = text.trim();
    if (!content && !attached.length) return;
    const selectedModel = this.settings.model;
    const selectedEffort = this.settings.effort;

    let files: ChatAttachment[] = [];
    if (attached.length) {
      this.preparing = true;
      const needsUpload = attached.some((file) => !file.fileId);
      if (needsUpload) this.composer.setPreparing(true);
      this.callbacks.onConversationChanged();
      try {
        const prepared = await this.attachments.prepareForSend();
        if (prepared) files = prepared;
      } catch (error) {
        this.callbacks.showToast(
          `Не удалось подготовить вложения: ${errorText(error)}`,
          true
        );
      } finally {
        this.preparing = false;
        if (needsUpload) this.composer.setPreparing(false);
      }
      if (!files.length) {
        this.callbacks.onConversationChanged();
        this.updateComposer();
        return;
      }
    }

    const now = new Date().toISOString();
    let session = this.store.activeSession();
    if (!session) {
      session = this.store.createSession(createSessionTitle(content, files));
    } else if (
      !session.messages.length &&
      (!session.title || session.title === "Новый чат")
    ) {
      session.title = createSessionTitle(content, files);
    }

    const userMessage = createUserMessage(content, files, now);
    const assistant = createAssistantMessage(
      selectedModel,
      selectedEffort,
      now
    );
    session.messages.push(userMessage, assistant);
    session.updatedAt = now;
    this.composer.clearInput();
    this.attachments.detachReady();
    this.stopRequested = false;
    this.generation = new ChatGeneration(
      this.host,
      crypto.randomUUID(),
      selectedModel,
      selectedEffort,
      session.messages,
      assistant,
      () => this.onGenerationProgress(assistant),
      this.settings.supportsImages
    );
    this.renderConversation();
    this.updateComposer();
    this.callbacks.onConversationChanged();
    this.composer.focus();

    try {
      await this.store.saveNow();
    } catch (error) {
      this.callbacks.showToast(
        `Не удалось сохранить историю: ${errorText(error)}`,
        true
      );
    }
    try {
      if (this.stopRequested) {
        assistant.status = "stopped";
      } else {
        try {
          await this.generation.start();
        } catch (error) {
          assistant.status = "error";
          assistant.error = errorText(error);
        }
      }
    } finally {
      if (
        assistant.status === "pending" ||
        assistant.status === "streaming"
      ) {
        assistant.status = "stopped";
      }
      session.updatedAt = new Date().toISOString();
      this.applyUsage(assistant);
      this.cancelLiveFrame();
      this.generation = null;
      this.stopRequested = false;
      this.renderConversation();
      this.updateComposer();
      this.callbacks.onConversationChanged();
      this.settings.setUsage(this.store.state.usage);
      try {
        await this.store.saveNow();
      } catch (error) {
        this.callbacks.showToast(
          `Не удалось сохранить историю: ${errorText(error)}`,
          true
        );
      }
      if (this.settings.hasKey) void this.settings.refreshBalance();
    }
  }

  private async stopGeneration(): Promise<void> {
    if (!this.generation) return;
    this.stopRequested = true;
    try {
      await this.generation.cancel();
    } catch {
      // Запрос мог уже завершиться.
    }
  }

  private handleFiles(files: File[]): void {
    if (!this.settings.hasKey) {
      this.callbacks.showToast("Сначала укажите API-ключ DeepSeek.", true);
      this.callbacks.openSettings();
      return;
    }
    if (this.generation || this.preparing) {
      this.callbacks.showToast("Дождитесь окончания текущей операции.");
      return;
    }
    this.attachments.addFiles(files);
  }

  private onGenerationProgress(assistant: ChatMessage): void {
    this.store.saveSoon();
    if (this.liveFrame) return;
    this.liveFrame = window.requestAnimationFrame(() => {
      this.liveFrame = 0;
      this.renderLiveAssistant(assistant);
    });
  }

  private renderLiveAssistant(assistant: ChatMessage): void {
    const element = this.messages.querySelector<HTMLElement>(
      `[data-message-id="${assistant.id}"]`
    );
    if (!element) return;
    const nearBottom =
      this.chatBody.scrollHeight -
        this.chatBody.scrollTop -
        this.chatBody.clientHeight <
      80;
    element.replaceWith(createMessageElement(assistant));
    if (nearBottom) this.chatBody.scrollTop = this.chatBody.scrollHeight;
  }

  private applyUsage(assistant: ChatMessage): void {
    if (!assistant.usage) return;
    this.store.addUsage(assistant.usage);
  }

  private handleMessagesClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>("[data-code-action]");
    const block = button?.closest<HTMLElement>(".code-block");
    if (!button || !block) return;
    if (button.dataset.codeAction === "toggle") {
      const collapsed = block.classList.toggle("is-collapsed");
      button.textContent = collapsed ? "Развернуть" : "Свернуть";
      return;
    }
    const code = block.querySelector("code")?.textContent ?? "";
    void this.host
      .copyText(code)
      .then(() => {
        button.textContent = "Скопировано";
        window.setTimeout(() => {
          if (button.isConnected) button.textContent = "Копировать";
        }, 1400);
      })
      .catch((error: unknown) => this.callbacks.showToast(errorText(error), true));
  }

  private cancelLiveFrame(): void {
    if (!this.liveFrame) return;
    window.cancelAnimationFrame(this.liveFrame);
    this.liveFrame = 0;
  }

  private cancelForUnload(): void {
    this.attachments.clear();
    if (!this.generation) return;
    this.stopRequested = true;
    void this.generation.cancel().catch(() => undefined);
  }
}
