import type { ModuleHostApi } from "../../shared/module-host-api.js";
import {
  classifyAttachment,
  deleteFile,
  MAX_ATTACHMENT_BYTES,
  uploadFile
} from "./deepseek-api.js";
import { readFileBase64 } from "./files.js";
import { createImageThumbnail } from "./file-thumbnails.js";
import type { ChatAttachment, PendingAttachment } from "./types.js";
import { errorText } from "./ui.js";

const MAX_PENDING_FILES = 10;

export interface AttachmentCallbacks {
  onChange(files: PendingAttachment[]): void;
  onError(message: string): void;
}

export class AttachmentManager {
  private pending: PendingAttachment[] = [];
  private readonly sources = new Map<string, File>();
  private readonly removedDuringUpload = new Set<string>();

  constructor(
    private readonly host: ModuleHostApi,
    private readonly callbacks: AttachmentCallbacks
  ) {}

  getFiles(): PendingAttachment[] {
    return this.pending;
  }

  getReady(): ChatAttachment[] {
    return this.pending
      .filter((file) => file.status === "ready" && file.fileId)
      .map((file) => ({
        id: file.id,
        name: file.name,
        size: file.size,
        kind: file.kind,
        purpose: file.purpose,
        fileId: file.fileId,
        previewUrl: file.previewUrl
      }));
  }

  async prepareForSend(): Promise<ChatAttachment[] | null> {
    const beforeIds = new Set(this.pending.map((file) => file.id));
    const localFiles = this.pending.filter((file) => !file.fileId);
    if (!localFiles.length) return this.getReady();

    for (const item of localFiles) item.status = "uploading";
    this.emit();
    const results = await Promise.all(
      localFiles.map(async (item) => {
        const file = this.sources.get(item.id);
        if (!file) return false;
        return this.upload(item, file);
      })
    );
    if (results.some((ok) => !ok)) return null;
    const afterIds = this.pending.map((file) => file.id);
    if (
      afterIds.length !== beforeIds.size ||
      afterIds.some((id) => !beforeIds.has(id))
    ) {
      return null;
    }
    return this.getReady();
  }

  addFiles(files: File[]): void {
    for (const file of files) {
      if (this.pending.length >= MAX_PENDING_FILES) {
        this.callbacks.onError(`Можно прикрепить не более ${MAX_PENDING_FILES} файлов.`);
        break;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        this.callbacks.onError(
          `Файл «${file.name}» превышает 25 МБ и не добавлен.`
        );
        continue;
      }
      const type = classifyAttachment(file.name, file.type);
      const item: PendingAttachment = {
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        kind: type.kind,
        purpose: type.purpose,
        status: "ready",
        fileId: "",
        previewUrl: ""
      };
      this.sources.set(item.id, file);
      this.pending.push(item);
      this.emit();
      if (type.kind === "image") void this.loadPreview(item, file);
    }
  }

  remove(id: string): void {
    const item = this.pending.find((file) => file.id === id);
    if (!item) return;
    this.pending = this.pending.filter((file) => file.id !== id);
    this.sources.delete(item.id);
    if (item.status === "uploading") {
      this.removedDuringUpload.add(item.id);
    } else if (item.fileId) {
      void this.deleteUploaded(item.fileId);
    }
    this.emit();
  }

  clear(): void {
    if (!this.pending.length) return;
    for (const item of this.pending) {
      if (item.status === "uploading") {
        this.removedDuringUpload.add(item.id);
      } else if (item.fileId) {
        void this.deleteUploaded(item.fileId);
      }
    }
    this.sources.clear();
    this.pending = [];
    this.emit();
  }

  detachReady(): void {
    if (!this.pending.length) return;
    for (const file of this.pending) {
      if (file.status === "ready" && file.fileId) this.sources.delete(file.id);
    }
    this.pending = this.pending.filter(
      (file) => file.status !== "ready" || !file.fileId
    );
    this.emit();
  }

  private async upload(item: PendingAttachment, file: File): Promise<boolean> {
    try {
      const dataBase64 = await readFileBase64(file);
      const fileId = await uploadFile(
        this.host,
        {
          name: file.name,
          contentType: file.type || "application/octet-stream",
          dataBase64
        },
        item.purpose
      );
      const current = this.pending.find((entry) => entry.id === item.id);
      if (!current) {
        if (this.removedDuringUpload.delete(item.id)) {
          void this.deleteUploaded(fileId);
        }
        return true;
      }
      current.fileId = fileId;
      current.status = "ready";
      this.emit();
      return true;
    } catch (error) {
      const index = this.pending.findIndex((entry) => entry.id === item.id);
      if (index < 0) {
        this.removedDuringUpload.delete(item.id);
        return false;
      }
      this.pending.splice(index, 1);
      this.sources.delete(item.id);
      this.emit();
      this.callbacks.onError(`Не удалось загрузить «${item.name}»: ${errorText(error)}`);
      return false;
    }
  }

  private async loadPreview(
    item: PendingAttachment,
    file: File
  ): Promise<void> {
    const previewUrl = await createImageThumbnail(file);
    if (!previewUrl) return;
    const current = this.pending.find((entry) => entry.id === item.id);
    if (!current) return;
    current.previewUrl = previewUrl;
    this.emit();
  }

  private emit(): void {
    this.callbacks.onChange([...this.pending]);
  }

  private async deleteUploaded(fileId: string): Promise<void> {
    try {
      await deleteFile(this.host, fileId);
    } catch (error) {
      this.callbacks.onError(
        `Не удалось удалить файл из DeepSeek: ${errorText(error)}`
      );
    }
  }
}
