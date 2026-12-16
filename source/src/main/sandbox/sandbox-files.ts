import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SandboxJob as ParsedSandboxJob } from "./sandbox-job.js";

/**
 * Matching of downloaded files to the ordered `files` of a sandbox plan.
 *
 * The application prefixes every download of a job with its 1-based number:
 * `00001_index.html`, `00002_style.css`. A direct file in `files/` is matched
 * by that number, so the rest of its name is irrelevant; a file without a
 * prefix is matched by its exact relative path. Files unpacked from an archive
 * are never numbered and are matched only by their exact paths, therefore a
 * name that already starts with five digits keeps its meaning.
 */

export type SandboxFilePlanCode =
  | "INSTRUCTION_INVALID"
  | "DOWNLOAD_COUNT_MISMATCH"
  | "DOWNLOAD_ORDER_MISMATCH"
  | "FILE_CONFLICT"
  | "FILE_UNEXPECTED"
  | "ARCHIVE_INVALID"
  | "ARCHIVE_NOT_FOUND";

export class SandboxFilePlanError extends Error {
  constructor(
    readonly code: SandboxFilePlanCode,
    message: string
  ) {
    super(message);
    this.name = "SandboxFilePlanError";
  }
}

/** `00001_name` — exactly five digits, an underscore and a non-empty rest. */
export const DOWNLOAD_NUMBER_PATTERN = /^(\d{5})_(.+)$/;

/** 1-based number of a numbered download, or null when the name is plain. */
export function parseDownloadNumber(fileName: string): number | null {
  const match = DOWNLOAD_NUMBER_PATTERN.exec(String(fileName ?? ""));
  if (!match) return null;
  const number = Number.parseInt(match[1]!, 10);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** Original name of a numbered download; plain names are returned unchanged. */
export function stripDownloadNumber(fileName: string): string {
  const match = DOWNLOAD_NUMBER_PATTERN.exec(String(fileName ?? ""));
  return match ? match[2]! : String(fileName ?? "");
}

/** `1` → `00001`. */
export function formatDownloadNumber(value: number): string {
  return String(Math.max(0, Math.trunc(value))).padStart(5, "0");
}

export interface SandboxPlannedFile {
  /** Absolute source path inside files/ or unpacked/. */
  sourcePath: string;
  /** Path relative to files/ or unpacked/ with forward slashes. */
  sourceName: string;
  /** Target path inside work/ with forward slashes. */
  targetPath: string;
  origin: "direct" | "archive";
  /** 1-based download number; null for plain and archive files. */
  downloadNumber: number | null;
}

export interface SandboxFileMapping {
  /** True for a plan without `files`: the legacy marker copy path is used. */
  legacy: boolean;
  files: SandboxPlannedFile[];
}

export interface SandboxFileMappingOptions {
  plan: ParsedSandboxJob;
  /** Absolute path of the job's files/ folder. */
  filesDirectory: string;
  /** Absolute path of the job's unpacked/ folder. */
  unpackedDirectory: string;
  /** Basenames of the archives downloaded into archives/. */
  archiveNames: string[];
}

function fail(code: SandboxFilePlanCode, message: string): never {
  throw new SandboxFilePlanError(code, message);
}

/** Normalizes a plan or file path for display: forward slashes, no leading ./ */
function displayPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

function pathKey(value: string): string {
  return displayPath(value).toLowerCase();
}

interface ListedFile {
  relative: string;
  absolute: string;
}

/** All regular files under a folder, relative paths with forward slashes. */
function listFiles(root: string, prefix = ""): ListedFile[] {
  const result: ListedFile[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(root).sort();
  } catch {
    return result;
  }
  for (const name of names) {
    if (name.startsWith(".") || name.endsWith(".part")) continue;
    const full = join(root, name);
    const relative = prefix ? prefix + "/" + name : name;
    let stats: ReturnType<typeof lstatSync>;
    try {
      stats = lstatSync(full);
    } catch {
      continue;
    }
    if (stats.isSymbolicLink()) {
      fail("FILE_CONFLICT", "Символическая ссылка в скачанных файлах запрещена: " + relative);
    }
    if (stats.isDirectory()) {
      result.push(...listFiles(full, relative));
      continue;
    }
    if (stats.isFile()) result.push({ relative, absolute: full });
  }
  return result;
}

function basenameOf(relative: string): string {
  return relative.split("/").pop() ?? relative;
}

/**
 * Matches files/ and unpacked/ against the ordered `files` of the plan.
 *
 * Checks, in order: numbered files are in range, unique and contiguous from 1;
 * every expected path is produced exactly once (no duplicates, no extras and no
 * missing files); archive presence matches `plan.archives`; archive entries are
 * taken by their exact paths. A legacy plan without `files` returns
 * `{ legacy: true }` and keeps the old marker/attachment behaviour.
 */
export function mapSandboxPlanFiles(options: SandboxFileMappingOptions): SandboxFileMapping {
  const { plan } = options;
  if (!plan.filesDeclared) {
    return { legacy: true, files: [] };
  }

  const expected = new Map<string, string>();
  const expectedOrder: string[] = [];
  for (const item of plan.files) {
    const display = displayPath(item);
    const key = display.toLowerCase();
    if (expected.has(key)) fail("INSTRUCTION_INVALID", "plan.files: путь повторяется: " + display);
    expected.set(key, display);
    expectedOrder.push(display);
  }

  const mapped = new Map<string, SandboxPlannedFile>();
  const files: SandboxPlannedFile[] = [];

  const add = (file: SandboxPlannedFile): void => {
    const key = pathKey(file.targetPath);
    const previous = mapped.get(key);
    if (previous) {
      fail(
        "FILE_CONFLICT",
        "Два источника дают один путь " +
          file.targetPath +
          ": " +
          previous.sourceName +
          " и " +
          file.sourceName
      );
    }
    mapped.set(key, file);
    files.push(file);
  };

  const direct = listFiles(options.filesDirectory);
  const numberedDirect: Array<ListedFile & { number: number }> = [];
  const namedDirect: ListedFile[] = [];
  for (const entry of direct) {
    const number = parseDownloadNumber(basenameOf(entry.relative));
    if (number === null) namedDirect.push(entry);
    else numberedDirect.push({ ...entry, number });
  }

  if (numberedDirect.length > 0) {
    const byNumber = new Map<number, ListedFile>();
    for (const entry of numberedDirect) {
      const previous = byNumber.get(entry.number);
      if (previous) {
        fail(
          "DOWNLOAD_ORDER_MISMATCH",
          "Номер скачивания " +
            formatDownloadNumber(entry.number) +
            " повторяется: " +
            previous.relative +
            " и " +
            entry.relative
        );
      }
      byNumber.set(entry.number, entry);
      if (plan.files.length === 0) {
        fail("FILE_UNEXPECTED", "plan.files пуст, но скачан файл: " + entry.relative);
      }
      if (entry.number > plan.files.length) {
        fail(
          "DOWNLOAD_ORDER_MISMATCH",
          "Номер скачивания " +
            formatDownloadNumber(entry.number) +
            " вне диапазона 1.." +
            plan.files.length +
            ": " +
            entry.relative
        );
      }
    }
    const sorted = [...byNumber.keys()].sort((left, right) => left - right);
    for (let index = 0; index < sorted.length; index += 1) {
      const wanted = index + 1;
      if (sorted[index] === wanted) continue;
      const missing: string[] = [];
      for (let number = wanted; number < sorted[index]!; number += 1) {
        if (!byNumber.has(number)) missing.push(formatDownloadNumber(number));
      }
      fail(
        "DOWNLOAD_ORDER_MISMATCH",
        "Номера прямых скачиваний должны идти подряд с 1; пропущены: " + missing.join(", ")
      );
    }
    for (const entry of numberedDirect.sort((left, right) => left.number - right.number)) {
      const targetPath = expectedOrder[entry.number - 1]!;
      add({
        sourcePath: entry.absolute,
        sourceName: entry.relative,
        targetPath,
        origin: "direct",
        downloadNumber: entry.number
      });
    }
  }

  for (const entry of namedDirect) {
    const display = displayPath(entry.relative);
    const targetPath = expected.get(display.toLowerCase());
    if (!targetPath) {
      fail(
        "FILE_UNEXPECTED",
        "Лишний файл без номера: " + display + " — его нет в plan.files."
      );
    }
    add({
      sourcePath: entry.absolute,
      sourceName: entry.relative,
      targetPath,
      origin: "direct",
      downloadNumber: null
    });
  }

  if (options.archiveNames.length !== plan.archives.length) {
    if (options.archiveNames.length === 0) {
      fail(
        "ARCHIVE_NOT_FOUND",
        "План объявил архивов " +
          plan.archives.length +
          ", но в archives/ нет ни одного: " +
          plan.archives.join(", ")
      );
    }
    fail(
      "ARCHIVE_INVALID",
      "Скачано архивов " +
        options.archiveNames.length +
        ", а план объявил " +
        plan.archives.length +
        ": " +
        options.archiveNames.join(", ")
    );
  }

  for (const entry of listFiles(options.unpackedDirectory)) {
    const display = displayPath(entry.relative);
    const targetPath = expected.get(display.toLowerCase());
    if (!targetPath) {
      fail(
        "FILE_UNEXPECTED",
        "Лишний файл из архива: " + display + " — его нет в plan.files."
      );
    }
    add({
      sourcePath: entry.absolute,
      sourceName: entry.relative,
      targetPath,
      origin: "archive",
      downloadNumber: null
    });
  }

  const missing = expectedOrder.filter((path) => !mapped.has(path.toLowerCase()));
  if (missing.length > 0) {
    if (options.archiveNames.length > 0) {
      fail(
        "ARCHIVE_INVALID",
        "Файлы архива не совпадают с plan.files; не хватает: " + missing.join(", ")
      );
    }
    fail(
      "DOWNLOAD_COUNT_MISMATCH",
      "Получено файлов " +
        files.length +
        " из " +
        plan.files.length +
        "; не хватает: " +
        missing.join(", ")
    );
  }

  return { legacy: false, files };
}
