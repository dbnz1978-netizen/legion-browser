import AdmZip from "adm-zip";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import {
  validateModuleManifest,
  type ModuleManifest
} from "./module-manifest.js";

const MAX_FILES = 2000;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;

interface ArchiveFile {
  name: string;
  size: number;
  read: () => Buffer;
}

export async function extractModuleArchive(
  archive: Buffer,
  targetDirectory: string
): Promise<ModuleManifest> {
  const zip = new AdmZip(archive);
  const files = collectFiles(zip);
  const root = findModuleRoot(files);
  const stripped = files
    .filter((file) => root === "" || file.name.startsWith(root))
    .map((file) => ({
      ...file,
      name: root === "" ? file.name : file.name.slice(root.length)
    }));

  if (stripped.length > MAX_FILES) {
    throw new Error("В архиве слишком много файлов.");
  }
  const totalBytes = stripped.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes > MAX_TOTAL_BYTES) {
    throw new Error("Архив слишком большой для импорта.");
  }

  const manifestFile = stripped.find((file) => file.name === "module.json");
  if (!manifestFile) {
    throw new Error("В корне архива не найден module.json.");
  }
  let manifest: ModuleManifest;
  try {
    manifest = validateModuleManifest(
      JSON.parse(manifestFile.read().toString("utf8"))
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Ошибка module.json.";
    throw new Error(`Некорректный module.json: ${message}`);
  }
  if (!stripped.some((file) => file.name === manifest.entry)) {
    throw new Error(`Точка входа ${manifest.entry} отсутствует в архиве.`);
  }

  await mkdir(targetDirectory, { recursive: true });
  for (const file of stripped) {
    if (file.name.endsWith("/")) continue;
    const destination = join(targetDirectory, ...file.name.split("/"));
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, file.read());
  }
  return manifest;
}

function collectFiles(zip: AdmZip): ArchiveFile[] {
  const seen = new Set<string>();
  const files: ArchiveFile[] = [];
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    let name: string;
    try {
      name = normalizeArchiveEntryName(entry.entryName);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Некорректное имя файла.";
      throw new Error(`Ошибка архива: ${message}`);
    }
    if (seen.has(name)) {
      throw new Error(`В архиве повторяется файл: ${name}`);
    }
    seen.add(name);
    const size = Number(entry.header.size);
    files.push({
      name,
      size: Number.isFinite(size) && size >= 0 ? size : 0,
      read: () => entry.getData()
    });
  }
  return files;
}

function normalizeArchiveEntryName(value: string): string {
  if (!value || value.includes("\0")) {
    throw new Error("Пустое или недопустимое имя файла.");
  }
  const unified = value.replace(/\\/g, "/");
  if (
    unified.startsWith("/") ||
    /^[A-Za-z]:/.test(unified) ||
    unified.split("/").some((part) => part === ".." || part === ".")
  ) {
    throw new Error(`Небезопасный путь: ${value}`);
  }
  const normalized = posix.normalize(unified);
  if (normalized === "." || normalized.startsWith("../")) {
    throw new Error(`Небезопасный путь: ${value}`);
  }
  return normalized;
}

function findModuleRoot(files: ArchiveFile[]): string {
  const candidates = files
    .map((file) => file.name)
    .filter((name) => name === "module.json" || /^[^/]+\/module\.json$/.test(name));
  if (candidates.length !== 1) {
    if (candidates.length === 0) {
      throw new Error("В архиве нет module.json в корне или одной корневой папке.");
    }
    throw new Error("В архиве найдено несколько module.json; нужен один модуль.");
  }
  return candidates[0] === "module.json"
    ? ""
    : candidates[0].slice(0, candidates[0].length - "module.json".length);
}
