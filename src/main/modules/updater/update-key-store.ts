import { app, safeStorage } from "electron";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const KEY_DIRECTORY = "updater";
const KEY_FILE = "github-pat.dpapi";
const MAX_KEY_LENGTH = 1024;

export class GitHubPatStore {
  private get keyPath(): string {
    return join(app.getPath("userData"), KEY_DIRECTORY, KEY_FILE);
  }

  async hasPat(): Promise<boolean> {
    return (await this.getPat()) !== null;
  }

  async getPat(): Promise<string | null> {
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

    const pat = safeStorage.decryptString(encrypted).trim();
    return pat.length > 0 ? pat : null;
  }

  async savePat(value: string): Promise<void> {
    const pat = value.trim();
    if (pat.length === 0) {
      throw new TypeError("GitHub PAT не может быть пустым.");
    }
    if (pat.length > MAX_KEY_LENGTH) {
      throw new RangeError("GitHub PAT превышает допустимую длину.");
    }
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Защищённое хранилище Windows недоступно.");
    }

    const directory = join(app.getPath("userData"), KEY_DIRECTORY);
    await mkdir(directory, { recursive: true });

    const encrypted = safeStorage.encryptString(pat);
    await writeFile(this.keyPath, encrypted);
  }

  async clearPat(): Promise<void> {
    await rm(this.keyPath, { force: true });
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
