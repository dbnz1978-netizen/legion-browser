import type { SavedTab } from "../../shared/saved-tabs-api.js";
import { sanitizeFaviconUrl } from "../favicons/favicon-url.js";
import {
  normalizePauseUntil,
  normalizeTimestamp,
  validateInput,
  type SavedTabImportEntry
} from "./saved-tabs-store.js";

export interface SavedTabTransferRecord {
  title: string;
  url: string;
  description: string;
  createdAt: string;
  pauseUntil: string | null;
  faviconUrl: string | null;
}

export interface SavedTabsTransferFile {
  version: 1;
  exportedAt: string;
  savedTabs: SavedTabTransferRecord[];
}

export interface ParsedSavedTabsTransfer {
  entries: SavedTabImportEntry[];
  skipped: number;
}

export function serializeSavedTabsTransfer(records: SavedTab[]): string {
  const file: SavedTabsTransferFile = {
    version: 1,
    exportedAt: new Date().toISOString(),
    savedTabs: records.map((record) => ({
      title: record.title,
      url: record.url,
      description: record.description,
      createdAt: record.createdAt,
      pauseUntil: record.pauseUntil,
      faviconUrl: record.faviconUrl
    }))
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export function parseSavedTabsTransfer(text: string): ParsedSavedTabsTransfer {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Некорректный JSON в файле импорта.");
  }
  if (!raw || typeof raw !== "object") {
    throw new Error("Некорректный формат файла импорта.");
  }
  const file = raw as Record<string, unknown>;
  if (file.version !== 1) {
    throw new Error("Неподдерживаемая версия формата файла импорта.");
  }
  if (!Array.isArray(file.savedTabs)) {
    throw new Error(
      "Некорректный формат файла импорта: savedTabs должен быть массивом."
    );
  }

  const entries: SavedTabImportEntry[] = [];
  let skipped = 0;
  for (const candidate of file.savedTabs) {
    if (!candidate || typeof candidate !== "object") {
      skipped++;
      continue;
    }
    const source = candidate as Record<string, unknown>;
    try {
      const fields = validateInput(candidate);
      const createdAt = normalizeTimestamp(source.createdAt);
      entries.push({
        ...fields,
        ...(createdAt ? { createdAt } : {}),
        pauseUntil: normalizePauseUntil(source.pauseUntil),
        faviconUrl: sanitizeFaviconUrl(source.faviconUrl)
      });
    } catch {
      skipped++;
    }
  }
  return { entries, skipped };
}
