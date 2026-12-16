import type { PendingAttachment } from "./types.js";
import {
  clampComposerHeight,
  COMPOSER_DEFAULT_HEIGHT,
  composerViewportMaxHeight
} from "./composer-size.js";
import { createFileVisual } from "./file-icons.js";
import {
  byId,
  createIcon,
  createElement,
  formatFileSize
} from "./ui.js";

export interface ComposerCallbacks {
  onSend(text: string): void;
  onStop(): void;
  onFilesSelected(files: File[]): void;
  onRemoveFile(id: string): void;
  onComposerHeightChange(height: number): void;
}

export class ComposerView {
  private readonly input = byId<HTMLTextAreaElement>("prompt-input");
  private readonly attachButton = byId<HTMLButtonElement>("attach-button");
  private readonly folderButton = byId<HTMLButtonElement>("folder-button");
  private readonly sendButton = byId<HTMLButtonElement>("send-button");
  private readonly stopButton = byId<HTMLButtonElement>("stop-button");
  private readonly fileInput = byId<HTMLInputElement>("attachment-input");
  private readonly pending = byId<HTMLDivElement>("pending-files");
  private readonly hint = byId<HTMLParagraphElement>("composer-hint");
  private readonly resizeHandle = byId<HTMLDivElement>(
    "composer-resize-handle"
  );

  private files: PendingAttachment[] = [];
  private hasKey = false;
  private hasModel = false;
  private modelId = "";
  private modelLoading = false;
  private preparing = false;
  private sending = false;
  private height = COMPOSER_DEFAULT_HEIGHT;
  private resizePointerId: number | null = null;
  private resizeStartY = 0;
  private resizeStartHeight = 0;

  constructor(
    private readonly callbacks: ComposerCallbacks,
    initialHeight = COMPOSER_DEFAULT_HEIGHT
  ) {
    this.folderButton.disabled = true;
    this.input.addEventListener("input", () => this.updateControls());
    this.input.addEventListener("keydown", (event) => this.handleKeydown(event));
    this.attachButton.addEventListener("click", () => this.fileInput.click());
    this.fileInput.addEventListener("change", () => this.handleFileInput());
    this.sendButton.addEventListener("click", () => this.submit());
    this.stopButton.addEventListener("click", () => this.callbacks.onStop());
    this.pending.addEventListener("click", (event) => this.handlePendingClick(event));
    this.resizeHandle.addEventListener("pointerdown", (event) =>
      this.startResize(event)
    );
    this.resizeHandle.addEventListener("pointermove", (event) =>
      this.moveResize(event)
    );
    this.resizeHandle.addEventListener("pointerup", (event) =>
      this.finishResize(event)
    );
    this.resizeHandle.addEventListener("pointercancel", (event) =>
      this.finishResize(event)
    );
    this.applyHeight(initialHeight);
    this.updateControls();
  }

  setConnectionState(
    hasKey: boolean,
    hasModel: boolean,
    modelId: string,
    modelLoading = false
  ): void {
    this.hasKey = hasKey;
    this.hasModel = hasModel;
    this.modelId = modelId;
    this.modelLoading = modelLoading;
    this.updateControls();
  }

  setSending(sending: boolean): void {
    this.sending = sending;
    this.updateControls();
  }

  setPreparing(preparing: boolean): void {
    this.preparing = preparing;
    this.updateControls();
  }

  setFiles(files: PendingAttachment[]): void {
    this.files = files;
    this.renderFiles();
    this.updateControls();
  }

  getText(): string {
    return this.input.value;
  }

  clearInput(): void {
    this.input.value = "";
    this.updateControls();
  }

  focus(): void {
    this.input.focus();
  }

  private submit(): void {
    if (!this.canSend()) return;
    this.callbacks.onSend(this.input.value);
  }

  private canSend(): boolean {
    if (
      !this.hasKey ||
      !this.hasModel ||
      this.modelLoading ||
      this.preparing ||
      this.sending
    ) {
      return false;
    }
    if (this.files.some((file) => file.status === "uploading")) return false;
    return (
      this.input.value.trim().length > 0 ||
      this.files.some((file) => file.status === "ready")
    );
  }

  private updateControls(): void {
    const uploading = this.files.some((file) => file.status === "uploading");
    this.sendButton.hidden = this.sending;
    this.stopButton.hidden = !this.sending;
    this.sendButton.disabled = !this.canSend();
    this.stopButton.disabled = !this.sending;
    this.input.readOnly = this.preparing;
    this.attachButton.disabled =
      !this.hasKey || this.sending || this.preparing || uploading;
    this.attachButton.title = this.hasKey
      ? "Прикрепить файлы"
      : "Сначала укажите API-ключ";
    this.hint.textContent = this.hintText(uploading);
  }

  private hintText(uploading: boolean): string {
    if (!this.hasKey) return "Укажите API-ключ в настройках DeepSeek.";
    if (this.modelLoading) return "Загрузка моделей DeepSeek…";
    if (this.preparing) return "Загрузка файлов в DeepSeek…";
    if (uploading) return "Загрузка файлов в DeepSeek…";
    if (!this.hasModel) return "Выберите модель в настройках DeepSeek.";
    if (this.sending) return "DeepSeek отвечает…";
    if (
      this.modelId &&
      this.modelId !== "deepseek-flash" &&
      this.files.length > 0
    ) {
      return "Вложения DeepSeek Files API рассчитаны на deepseek-flash: запрос с другой моделью может быть отклонён.";
    }
    return "Enter — отправить, Shift+Enter — новая строка";
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing &&
      !event.altKey &&
      !event.ctrlKey
    ) {
      event.preventDefault();
      this.submit();
    }
  }

  private handleFileInput(): void {
    const files = Array.from(this.fileInput.files ?? []);
    this.fileInput.value = "";
    if (files.length) this.callbacks.onFilesSelected(files);
  }

  private renderFiles(): void {
    this.pending.replaceChildren(
      ...this.files.map((file) => {
        const chip = createElement(
          "div",
          `pending-file${file.status === "uploading" ? " is-uploading" : ""}`
        );
        chip.setAttribute(
          "aria-label",
          `${file.name}, ${formatFileSize(file.size)}`
        );
        const remove = createElement("button", "pending-file-remove");
        remove.type = "button";
        remove.title = "Убрать файл";
        remove.setAttribute("aria-label", `Убрать файл: ${file.name}`);
        remove.dataset.fileId = file.id;
        remove.appendChild(createIcon("close"));
        chip.append(createFileVisual(file.name, file.previewUrl, file.kind), remove);
        return chip;
      })
    );
  }

  private handlePendingClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>(".pending-file-remove");
    if (!button?.dataset.fileId) return;
    this.callbacks.onRemoveFile(button.dataset.fileId);
  }

  private startResize(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    this.resizePointerId = event.pointerId;
    this.resizeStartY = event.clientY;
    this.resizeStartHeight = this.input.getBoundingClientRect().height;
    this.resizeHandle.classList.add("is-active");
    try {
      this.resizeHandle.setPointerCapture(event.pointerId);
    } catch {
      // Захват указателя не критичен для изменения высоты.
    }
    event.preventDefault();
  }

  private moveResize(event: PointerEvent): void {
    if (event.pointerId !== this.resizePointerId) return;
    const delta = this.resizeStartY - event.clientY;
    this.applyHeight(
      Math.min(
        composerViewportMaxHeight(),
        clampComposerHeight(this.resizeStartHeight + delta)
      )
    );
  }

  private finishResize(event: PointerEvent): void {
    if (event.pointerId !== this.resizePointerId) return;
    this.resizePointerId = null;
    this.resizeHandle.classList.remove("is-active");
    if (this.resizeHandle.hasPointerCapture(event.pointerId)) {
      this.resizeHandle.releasePointerCapture(event.pointerId);
    }
    this.callbacks.onComposerHeightChange(this.height);
  }

  private applyHeight(value: number): void {
    this.height = Math.min(
      composerViewportMaxHeight(),
      clampComposerHeight(value)
    );
    this.input.style.height = `${this.height}px`;
  }
}
