import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AppSettings } from "../../shared/browser-api.js";
import {
  DEFAULT_SEARCH_ENGINE_ID,
  isSearchEngineId
} from "../../shared/search-engines.js";

const DEFAULT_SETTINGS: AppSettings = {
  searchEngine: DEFAULT_SEARCH_ENGINE_ID
};

export class SettingsStore {
  private settings: AppSettings = { ...DEFAULT_SETTINGS };

  constructor(private readonly filePath: string) {}

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as { searchEngine?: unknown };
      if (isSearchEngineId(parsed.searchEngine)) {
        this.settings = { searchEngine: parsed.searchEngine };
      }
    } catch (error) {
      if (!isMissingFileError(error)) {
        console.warn("Не удалось прочитать настройки ЛЕГИОНА:", error);
      }
    }
  }

  getSettings(): AppSettings {
    return { ...this.settings };
  }

  async updateSettings(next: AppSettings): Promise<AppSettings> {
    if (!isSearchEngineId(next.searchEngine)) {
      throw new TypeError("Неизвестная поисковая система.");
    }

    const settings: AppSettings = { searchEngine: next.searchEngine };
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(
      this.filePath,
      JSON.stringify(settings, null, 2) + "\n",
      "utf8"
    );
    this.settings = settings;
    return this.getSettings();
  }
}

function isMissingFileError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}
