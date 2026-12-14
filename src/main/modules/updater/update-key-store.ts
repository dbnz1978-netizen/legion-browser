import { app, safeStorage } from "electron";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const KEY_DIRECTORY = "updater";
const KEY_FILE = "shared-update-key.dpapi";
const MAX_KEY_LENGTH = 1024;

export class UpdateKeyStore {
  private get keyPath(): string {
    return join(app.getPath("userData"), KEY_DIRECTORY, KEY_FILE);
  }

  async hasKey(): Promise<boolean> {
    return (await this.getKey()) !== null;
  }

  async getKey(): Promise<string | null> {
    let encrypted: Buffer;
    try {
      encrypted = await readFile(this.keyPath);
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") return null;
      throw error;
    }

    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Защищённое хранилище Windows недоступно.");
    }

    const key = safeStorage.decryptString(encrypted).trim();
    return key.length > 0 ? key : null;
  }

  async saveKey(value: string): Promise<void> {
    const key = value.trim();
    if (key.length === 0) {
      throw new TypeError("Ключ обновления не может быть пустым.");
    }
    if (key.length > MAX_KEY_LENGTH) {
      throw new RangeError("Ключ обновления превышает допустимую длину.");
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Защищённое хранилище Windows недоступно.");
    }

    const directory = join(app.getPath("userData"), KEY_DIRECTORY);
    await mkdir(directory, { recursive: true });

    const encrypted = safeStorage.encryptString(key);
    await writeFile(this.keyPath, encrypted);
  }

  async clearKey(): Promise<void> {
    await rm(this.keyPath, { force: true });
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
