import type { ModuleKeyStatus } from "../../shared/module-host-api.js";
import { readJsonFile, writeJsonFile } from "./atomic-json-file.js";
import type { SecretCipher } from "./secret-cipher.js";
import { WriteQueue } from "./write-queue.js";

interface SecretRecord {
  data: string;
  hint: string;
  updatedAt: string;
}

interface SecretsFile {
  version: 1;
  keys: Record<string, SecretRecord>;
}

const MAX_KEY_LENGTH = 4096;

export class IntellectSecretStore {
  private readonly queue = new WriteQueue();
  private keys: Record<string, SecretRecord> = {};

  constructor(
    private readonly filePath: string,
    private readonly cipher: SecretCipher
  ) {}

  async load(): Promise<void> {
    try {
      const parsed = await readJsonFile(this.filePath);
      if (isSecretsFile(parsed)) this.keys = { ...parsed.keys };
    } catch (error) {
      if (!isMissingFileError(error)) {
        console.warn("Не удалось прочитать хранилище ключей:", error);
      }
    }
  }

  getStatus(id: string): ModuleKeyStatus {
    const record = this.keys[id];
    if (!record) return { hasKey: false, hint: "" };
    try {
      this.cipher.decrypt(Buffer.from(record.data, "base64"));
      return { hasKey: true, hint: record.hint };
    } catch {
      return { hasKey: false, hint: "" };
    }
  }

  async get(id: string): Promise<string> {
    const record = this.keys[id];
    if (!record) throw new Error("Ключ для интеллекта не задан.");
    let encrypted: Buffer;
    try {
      encrypted = Buffer.from(record.data, "base64");
    } catch {
      throw new Error("Сохранённый ключ повреждён.");
    }
    try {
      return this.cipher.decrypt(encrypted);
    } catch {
      throw new Error(
        "Не удалось расшифровать ключ на этом компьютере; задайте его заново."
      );
    }
  }

  async set(id: string, value: string): Promise<ModuleKeyStatus> {
    const key = value.trim();
    if (!key || key.length > MAX_KEY_LENGTH) {
      throw new Error("Некорректная длина API-ключа.");
    }
    let encrypted: Buffer;
    try {
      encrypted = this.cipher.encrypt(key);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Не удалось зашифровать ключ.";
      throw new Error(message);
    }
    this.keys[id] = {
      data: encrypted.toString("base64"),
      hint: key.slice(-4),
      updatedAt: new Date().toISOString()
    };
    await this.write();
    return this.getStatus(id);
  }

  async remove(id: string): Promise<void> {
    if (!this.keys[id]) return;
    delete this.keys[id];
    await this.write();
  }

  async flush(): Promise<void> {
    await this.queue.idle();
  }

  private async write(): Promise<void> {
    await this.queue.run(() =>
      writeJsonFile(this.filePath, { version: 1, keys: this.keys } satisfies SecretsFile)
    );
  }
}

function isSecretsFile(value: unknown): value is SecretsFile {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { version?: unknown }).version === 1 &&
    typeof (value as { keys?: unknown }).keys === "object" &&
    (value as { keys?: unknown }).keys !== null
  );
}

function isMissingFileError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
