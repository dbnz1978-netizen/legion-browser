import { spawn } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { inflateRawSync } from "node:zlib";

/** Archive errors are reported as `ARCHIVE_*` codes, never as a crash. */
export type SandboxArchiveCode =
  | "ARCHIVE_UNSUPPORTED"
  | "ARCHIVE_INVALID"
  | "ARCHIVE_PASSWORD"
  | "ARCHIVE_UNSAFE_PATH"
  | "ARCHIVE_SYMLINK"
  | "ARCHIVE_LIMIT"
  | "ARCHIVE_CONFLICT"
  | "ARCHIVE_FAILED";

export class SandboxArchiveError extends Error {
  constructor(
    readonly code: SandboxArchiveCode,
    message: string
  ) {
    super(message);
    this.name = "SandboxArchiveError";
  }
}

export interface ArchiveExtractResult {
  format: "zip" | "tar";
  /** Entries found in the archive, directories included. */
  entries: number;
  /** Regular files written to unpacked/. */
  files: number;
  bytes: number;
}

export const MAX_ARCHIVE_ENTRIES = 5_000;
export const MAX_ARCHIVE_TOTAL_BYTES = 500_000_000;
export const MAX_ARCHIVE_FILE_BYTES = 100_000_000;
export const MAX_ARCHIVE_DEPTH = 32;
export const MAX_ARCHIVE_NAME_BYTES = 1_024;

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_SIGNATURE = 0x02014b50;
const ZIP_LOCAL_SIGNATURE = 0x04034b50;
const ZIP_FLAG_ENCRYPTED = 0x1;
const ZIP_FLAG_UTF8 = 0x800;
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;

const WINDOWS_RESERVED = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9"
]);

interface NormalizedArchivePath {
  /** Slash-separated relative path; empty for the archive root. */
  path: string;
  directory: boolean;
}

interface ZipEntry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
  /** POSIX mode bits from the external attributes; 0 for a plain Windows zip. */
  mode: number;
}

interface TarEntry {
  name: string;
  type: string;
  size: number;
}

interface TreeEntry {
  relative: string;
  directory: boolean;
}

function archiveError(code: SandboxArchiveCode, message: string): never {
  throw new SandboxArchiveError(code, message);
}

function isZipExtension(name: string): boolean {
  return extname(name).toLowerCase() === ".zip";
}

function isTarExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".tar") ||
    lower.endsWith(".tar.gz") ||
    lower.endsWith(".tgz") ||
    lower.endsWith(".tar.bz2") ||
    lower.endsWith(".tbz2") ||
    lower.endsWith(".tar.xz") ||
    lower.endsWith(".txz") ||
    lower.endsWith(".gz")
  );
}

function hasZipMagic(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  return (
    buffer.readUInt32LE(0) === ZIP_LOCAL_SIGNATURE ||
    buffer.readUInt32LE(0) === ZIP_EOCD_SIGNATURE ||
    buffer.readUInt32LE(0) === 0x08074b50
  );
}

/**
 * Rejects absolute paths, drive letters, `..`, Windows-reserved names and
 * control characters before anything is written to disk.
 */
export function normalizeArchivePath(raw: string): NormalizedArchivePath {
  const source = String(raw ?? "").replace(/\\/g, "/").normalize("NFC");
  if (source.includes("\u0000")) {
    archiveError("ARCHIVE_UNSAFE_PATH", "Путь в архиве содержит нулевой байт.");
  }
  if (source.length > MAX_ARCHIVE_NAME_BYTES) {
    archiveError("ARCHIVE_LIMIT", "Слишком длинное имя внутри архива.");
  }
  if (source.startsWith("/") || /^[a-zA-Z]:/.test(source) || source.startsWith("//")) {
    archiveError("ARCHIVE_UNSAFE_PATH", "Абсолютный путь в архиве запрещён: " + raw);
  }
  const directory = source.endsWith("/");
  const parts = source.split("/").filter((part) => part.length > 0 && part !== ".");
  if (parts.some((part) => part === "..")) {
    archiveError("ARCHIVE_UNSAFE_PATH", "Выход за папку распаковки запрещён: " + raw);
  }
  if (parts.length > MAX_ARCHIVE_DEPTH) {
    archiveError("ARCHIVE_LIMIT", "Слишком глубокая структура архива.");
  }
  for (const part of parts) {
    if (part.length > 255) {
      archiveError("ARCHIVE_LIMIT", "Слишком длинное имя внутри архива: " + part);
    }
    if (/[<>:"|?*\u0000-\u001f]/.test(part)) {
      archiveError("ARCHIVE_UNSAFE_PATH", "Недопустимый символ в имени архива: " + part);
    }
    if (/[. ]$/.test(part)) {
      archiveError("ARCHIVE_UNSAFE_PATH", "Имя архива заканчивается точкой или пробелом: " + part);
    }
    const base = part.split(".")[0].toUpperCase();
    if (WINDOWS_RESERVED.has(base)) {
      archiveError("ARCHIVE_UNSAFE_PATH", "Зарезервированное имя Windows в архиве: " + part);
    }
  }
  if (parts.length === 0) return { path: "", directory: true };
  return { path: parts.join("/"), directory };
}

function targetInside(base: string, relative: string): string {
  const root = resolve(base);
  const target = resolve(root, relative);
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (target !== root && !target.toLowerCase().startsWith(prefix.toLowerCase())) {
    archiveError("ARCHIVE_UNSAFE_PATH", "Путь выходит за папку распаковки: " + relative);
  }
  return target;
}

function joinRelative(base: string, relative: string): string {
  return targetInside(base, relative.split("/").join(sep));
}

function decodeCp866(bytes: Buffer): string {
  let result = "";
  for (const byte of bytes) {
    if (byte < 0x80) {
      result += String.fromCharCode(byte);
      continue;
    }
    if (byte >= 0x80 && byte <= 0x9f) {
      result += String.fromCharCode(0x410 + (byte - 0x80));
      continue;
    }
    if (byte >= 0xa0 && byte <= 0xaf) {
      result += String.fromCharCode(0x430 + (byte - 0xa0));
      continue;
    }
    if (byte >= 0xe0 && byte <= 0xef) {
      result += String.fromCharCode(0x440 + (byte - 0xe0));
      continue;
    }
    if (byte === 0xf0) {
      result += "\u0401";
      continue;
    }
    if (byte === 0xf1) {
      result += "\u0451";
      continue;
    }
    // Box drawing and other CP866 symbols are not used in file names; replace
    // them with a safe character instead of producing an invalid path.
    result += "_";
  }
  return result;
}

/** ZIP names are UTF-8 when the language flag is set; Russian legacy zips use CP866. */
export function decodeZipName(bytes: Buffer, utf8Flag: boolean): string {
  if (utf8Flag) return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decodeCp866(bytes);
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function findZipEnd(buffer: Buffer): number {
  const minimum = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== ZIP_EOCD_SIGNATURE) continue;
    const commentLength = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === buffer.length) return offset;
  }
  archiveError("ARCHIVE_INVALID", "ZIP-архив повреждён: не найден конец центрального каталога.");
}

function readZipEntries(buffer: Buffer): ZipEntry[] {
  const end = findZipEnd(buffer);
  const disk = buffer.readUInt16LE(end + 4);
  const centralDisk = buffer.readUInt16LE(end + 6);
  const total = buffer.readUInt16LE(end + 10);
  const centralSize = buffer.readUInt32LE(end + 12);
  const centralOffset = buffer.readUInt32LE(end + 16);
  if (disk !== 0 || centralDisk !== 0) {
    archiveError("ARCHIVE_UNSUPPORTED", "Многотомные ZIP-архивы не поддерживаются.");
  }
  if (total === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    archiveError("ARCHIVE_UNSUPPORTED", "ZIP64 не поддерживается; пришлите обычный zip.");
  }
  if (centralOffset + centralSize > buffer.length) {
    archiveError("ARCHIVE_INVALID", "ZIP-архив повреждён: центральный каталог выходит за файл.");
  }
  const entries: ZipEntry[] = [];
  let pointer = centralOffset;
  for (let index = 0; index < total; index += 1) {
    if (pointer + 46 > buffer.length || buffer.readUInt32LE(pointer) !== ZIP_CENTRAL_SIGNATURE) {
      archiveError("ARCHIVE_INVALID", "ZIP-архив повреждён: запись центрального каталога не найдена.");
    }
    const versionMadeBy = buffer.readUInt16LE(pointer + 4);
    const flags = buffer.readUInt16LE(pointer + 8);
    const method = buffer.readUInt16LE(pointer + 10);
    const crc = buffer.readUInt32LE(pointer + 16);
    const compressedSize = buffer.readUInt32LE(pointer + 20);
    const uncompressedSize = buffer.readUInt32LE(pointer + 24);
    const nameLength = buffer.readUInt16LE(pointer + 28);
    const extraLength = buffer.readUInt16LE(pointer + 30);
    const commentLength = buffer.readUInt16LE(pointer + 32);
    const externalAttributes = buffer.readUInt32LE(pointer + 38);
    const localOffset = buffer.readUInt32LE(pointer + 42);
    const nameStart = pointer + 46;
    if (nameStart + nameLength + extraLength + commentLength > buffer.length) {
      archiveError("ARCHIVE_INVALID", "ZIP-архив повреждён: имя записи выходит за файл.");
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      archiveError("ARCHIVE_UNSUPPORTED", "ZIP64 не поддерживается; пришлите обычный zip.");
    }
    const name = decodeZipName(buffer.subarray(nameStart, nameStart + nameLength), (flags & ZIP_FLAG_UTF8) !== 0);
    if ((flags & ZIP_FLAG_ENCRYPTED) !== 0) {
      archiveError("ARCHIVE_PASSWORD", "Архив зашифрован паролем: " + name);
    }
    entries.push({
      name,
      flags,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      localOffset,
      mode: zipEntryMode(externalAttributes, versionMadeBy)
    });
    pointer = nameStart + nameLength + extraLength + commentLength;
  }
  if (entries.length > MAX_ARCHIVE_ENTRIES) {
    archiveError("ARCHIVE_LIMIT", "В архиве больше " + MAX_ARCHIVE_ENTRIES + " файлов.");
  }
  return entries;
}

function zipEntryMode(attributes: number, versionMadeBy: number): number {
  const host = (versionMadeBy >> 8) & 0xff;
  if (host !== 3 && host !== 19) return 0;
  return (attributes >>> 16) & 0xffff;
}

interface ZipPlanEntry {
  name: string;
  path: NormalizedArchivePath;
  mode: number;
  localOffset: number;
  compressedSize: number;
  uncompressedSize: number;
  method: number;
  crc: number;
}

function prepareZipEntries(buffer: Buffer): ZipPlanEntry[] {
  const entries = readZipEntries(buffer);
  const plans: ZipPlanEntry[] = [];
  let totalBytes = 0;
  let totalCompressed = 0;
  for (const entry of entries) {
    const path = normalizeArchivePath(entry.name);
    if (path.path.length === 0) continue;
    const local = entry.localOffset;
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== ZIP_LOCAL_SIGNATURE) {
      archiveError("ARCHIVE_INVALID", "ZIP-архив повреждён: локальный заголовок не найден: " + entry.name);
    }
    const localNameLength = buffer.readUInt16LE(local + 26);
    const localExtraLength = buffer.readUInt16LE(local + 28);
    const dataStart = local + 30 + localNameLength + localExtraLength;
    if (dataStart + entry.compressedSize > buffer.length) {
      archiveError("ARCHIVE_INVALID", "ZIP-архив повреждён: данные записи выходят за файл: " + entry.name);
    }
    const mode = entry.mode;
    if ((mode & 0xf000) === 0xa000) {
      archiveError("ARCHIVE_SYMLINK", "Символическая ссылка внутри архива запрещена: " + entry.name);
    }
    if ((mode & 0xf000) === 0x4000) path.directory = true;
    if (entry.uncompressedSize > MAX_ARCHIVE_FILE_BYTES) {
      archiveError("ARCHIVE_LIMIT", "Файл внутри архива больше лимита: " + entry.name);
    }
    totalBytes += entry.uncompressedSize;
    totalCompressed += entry.compressedSize;
    if (totalBytes > MAX_ARCHIVE_TOTAL_BYTES) {
      archiveError("ARCHIVE_LIMIT", "Распакованный архив больше " + Math.round(MAX_ARCHIVE_TOTAL_BYTES / (1024 * 1024)) + " МБ.");
    }
    plans.push({
      name: entry.name,
      path,
      mode,
      localOffset: entry.localOffset,
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize,
      method: entry.method,
      crc: entry.crc
    });
  }
  if (totalBytes > 50_000_000 && totalCompressed > 0 && totalBytes / totalCompressed > 1_000) {
    archiveError("ARCHIVE_LIMIT", "Архив подозрительно сильно сжимается (zip bomb).");
  }
  return plans;
}

function decodeZipData(buffer: Buffer, entry: ZipPlanEntry): Buffer {
  const dataStart =
    entry.localOffset +
    30 +
    buffer.readUInt16LE(entry.localOffset + 26) +
    buffer.readUInt16LE(entry.localOffset + 28);
  const compressed = buffer.subarray(dataStart, dataStart + entry.compressedSize);
  let data: Buffer;
  if (entry.method === ZIP_METHOD_STORE) {
    data = Buffer.from(compressed);
  } else if (entry.method === ZIP_METHOD_DEFLATE) {
    try {
      data = inflateRawSync(compressed, {
        maxOutputLength: MAX_ARCHIVE_FILE_BYTES + 1
      });
    } catch (error) {
      if (entry.uncompressedSize > MAX_ARCHIVE_FILE_BYTES) {
        archiveError("ARCHIVE_LIMIT", "Файл внутри архива больше лимита: " + entry.name);
      }
      archiveError(
        "ARCHIVE_INVALID",
        "Не удалось распаковать запись: " + entry.name + " (" + (error instanceof Error ? error.message : String(error)) + ")"
      );
    }
  } else {
    archiveError("ARCHIVE_UNSUPPORTED", "Метод сжатия ZIP не поддерживается: " + entry.name);
  }
  if (data.length > MAX_ARCHIVE_FILE_BYTES) {
    archiveError("ARCHIVE_LIMIT", "Файл внутри архива больше лимита: " + entry.name);
  }
  if (data.length !== entry.uncompressedSize) {
    archiveError("ARCHIVE_INVALID", "Размер распакованной записи не совпал: " + entry.name);
  }
  if (crc32(data) !== entry.crc) {
    archiveError("ARCHIVE_INVALID", "Контрольная сумма ZIP не совпала: " + entry.name);
  }
  return data;
}

interface ConflictState {
  files: Set<string>;
  directories: Set<string>;
}

function newConflictState(): ConflictState {
  return { files: new Set<string>(), directories: new Set<string>() };
}

function rememberParents(state: ConflictState, key: string): void {
  const parts = key.split("/");
  for (let index = 1; index < parts.length; index += 1) {
    state.directories.add(parts.slice(0, index).join("/"));
  }
}

function assertNoConflict(state: ConflictState, path: NormalizedArchivePath): void {
  const key = path.path.toLowerCase();
  if (path.directory) {
    if (state.files.has(key)) {
      archiveError("ARCHIVE_CONFLICT", "Файл и папка с одним именем в архиве: " + path.path);
    }
    state.directories.add(key);
    rememberParents(state, key);
    return;
  }
  if (state.files.has(key)) {
    archiveError("ARCHIVE_CONFLICT", "Две записи архива с одним именем: " + path.path);
  }
  if (state.directories.has(key)) {
    archiveError("ARCHIVE_CONFLICT", "Папка архива совпадает с файлом: " + path.path);
  }
  rememberParents(state, key);
  state.files.add(key);
}

function extractZip(buffer: Buffer, staging: string): { entries: number; files: number; bytes: number } {
  const plans = prepareZipEntries(buffer);
  const state = newConflictState();
  let files = 0;
  let bytes = 0;
  for (const entry of plans) {
    assertNoConflict(state, entry.path);
    const target = joinRelative(staging, entry.path.path);
    if (entry.path.directory) {
      mkdirSync(target, { recursive: true });
      continue;
    }
    const data = decodeZipData(buffer, entry);
    mkdirSync(dirname(target), { recursive: true });
    try {
      writeFileSync(target, data, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") {
        archiveError("ARCHIVE_CONFLICT", "Файл уже существует: " + entry.path.path);
      }
      throw error;
    }
    files += 1;
    bytes += data.length;
  }
  return { entries: plans.length, files, bytes };
}

function tarListArguments(source: string): string[] {
  return ["-tvf", source];
}

function runTar(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("tar", args, {
        windowsHide: true,
        env: { ...process.env, LC_ALL: "C", LANG: "C" }
      });
    } catch (error) {
      reject(error);
      return;
    }
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < 32_000_000) stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 1_000_000) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => reject(error));
    child.on("exit", (code) => resolvePromise({ code: code ?? 1, stdout, stderr }));
  });
}

const TAR_LINE = /^([a-z-])[rwxStTs-]{9}[+.]?\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d{1,2}\s+[\d:]{4,5}\s+([\s\S]*)$/i;

function parseTarListing(stdout: string): TarEntry[] {
  const entries: TarEntry[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line.length === 0) continue;
    if (/^tar\b/i.test(line) || /^bsdtar\b/i.test(line)) continue;
    const match = TAR_LINE.exec(line);
    if (!match) {
      archiveError("ARCHIVE_INVALID", "Не удалось разобрать список архива: " + line.slice(0, 200));
    }
    const type = match[1]!.toLowerCase();
    const size = Number(match[2]);
    const name = match[3]!;
    entries.push({ name, type, size: Number.isFinite(size) ? size : 0 });
  }
  return entries;
}

async function inspectTar(source: string): Promise<{ entries: TarEntry[]; totalBytes: number }> {
  let listing: { code: number; stdout: string; stderr: string };
  try {
    listing = await runTar(tarListArguments(source));
  } catch (error) {
    archiveError(
      "ARCHIVE_UNSUPPORTED",
      "Не удалось запустить tar для чтения архива: " + (error instanceof Error ? error.message : String(error))
    );
  }
  if (listing.code !== 0) {
    if (/passphrase|encrypted|шифр/i.test(listing.stderr)) {
      archiveError("ARCHIVE_PASSWORD", "Архив зашифрован паролем.");
    }
    archiveError("ARCHIVE_INVALID", "Не удалось прочитать архив: " + listing.stderr.trim().slice(0, 300));
  }
  const entries = parseTarListing(listing.stdout);
  if (entries.length > MAX_ARCHIVE_ENTRIES) {
    archiveError("ARCHIVE_LIMIT", "В архиве больше " + MAX_ARCHIVE_ENTRIES + " файлов.");
  }
  let totalBytes = 0;
  for (const entry of entries) {
    if (entry.type === "l" || entry.type === "h") {
      archiveError("ARCHIVE_SYMLINK", "Символическая ссылка внутри архива запрещена: " + entry.name);
    }
    if (entry.type !== "-" && entry.type !== "d") {
      archiveError("ARCHIVE_UNSUPPORTED", "Специальный файл внутри архива запрещён: " + entry.name);
    }
    const path = normalizeArchivePath(entry.name);
    if (path.path.length === 0) continue;
    if (entry.type === "d" && !path.directory) {
      // The listing is authoritative for the type.
      path.directory = true;
    }
    if (!path.directory) {
      if (entry.size > MAX_ARCHIVE_FILE_BYTES) {
        archiveError("ARCHIVE_LIMIT", "Файл внутри архива больше лимита: " + entry.name);
      }
      totalBytes += entry.size;
      if (totalBytes > MAX_ARCHIVE_TOTAL_BYTES) {
        archiveError(
          "ARCHIVE_LIMIT",
          "Распакованный архив больше " + Math.round(MAX_ARCHIVE_TOTAL_BYTES / (1024 * 1024)) + " МБ."
        );
      }
    }
  }
  return { entries, totalBytes };
}

async function extractTar(source: string, staging: string, inspected: { entries: TarEntry[]; totalBytes: number }): Promise<{ entries: number; files: number; bytes: number }> {
  let result: { code: number; stdout: string; stderr: string };
  const secureArgs = ["-xf", source, "-C", staging, "--no-same-owner", "--safe-writes"];
  try {
    result = await runTar(secureArgs);
  } catch (error) {
    archiveError(
      "ARCHIVE_UNSUPPORTED",
      "Не удалось запустить tar для распаковки: " + (error instanceof Error ? error.message : String(error))
    );
  }
  if (result.code !== 0 && /unknown option|unrecognized|invalid option|неверн/i.test(result.stderr)) {
    // Older bsdtar builds do not know --safe-writes; their default extraction
    // still refuses absolute paths and .., and the tree is checked again below.
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    result = await runTar(["-xf", source, "-C", staging, "--no-same-owner"]);
  }
  if (result.code !== 0) {
    if (/passphrase|encrypted|шифр/i.test(result.stderr)) {
      archiveError("ARCHIVE_PASSWORD", "Архив зашифрован паролем.");
    }
    archiveError("ARCHIVE_INVALID", "Не удалось распаковать архив: " + result.stderr.trim().slice(0, 300));
  }
  const tree = scanTree(staging);
  let bytes = 0;
  let files = 0;
  for (const entry of tree) {
    if (entry.directory) continue;
    const stats = statSync(joinRelative(staging, entry.relative));
    bytes += stats.size;
    files += 1;
  }
  return { entries: inspected.entries.length, files, bytes };
}

/** Walks a directory without following symlinks and rejects links/reparse points. */
function scanTree(root: string): TreeEntry[] {
  const result: TreeEntry[] = [];
  const walk = (directory: string, prefix: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(directory);
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(directory, name);
      const relative = prefix ? prefix + "/" + name : name;
      const stats = lstatSync(full);
      if (stats.isSymbolicLink()) {
        archiveError("ARCHIVE_SYMLINK", "Символическая ссылка внутри архива запрещена: " + relative);
      }
      if (stats.isDirectory()) {
        result.push({ relative, directory: true });
        walk(full, relative);
      } else if (stats.isFile()) {
        result.push({ relative, directory: false });
      } else {
        archiveError("ARCHIVE_UNSUPPORTED", "Специальный файл внутри архива запрещён: " + relative);
      }
    }
  };
  walk(root, "");
  return result;
}

function mergeStaging(staging: string, target: string): { files: number; bytes: number } {
  mkdirSync(target, { recursive: true });
  const existing: ConflictState = newConflictState();
  for (const entry of scanTree(target)) {
    const key = entry.relative.toLowerCase();
    if (entry.directory) {
      existing.directories.add(key);
      rememberParents(existing, key);
    } else {
      rememberParents(existing, key);
      existing.files.add(key);
    }
  }
  const staged = scanTree(staging);
  // Directories first, then files, so parents exist before their children.
  for (const entry of staged.filter((item) => item.directory)) {
    const key = entry.relative.toLowerCase();
    if (existing.files.has(key)) {
      archiveError("ARCHIVE_CONFLICT", "Папка архива совпадает с распакованным файлом: " + entry.relative);
    }
    const parts = key.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      if (existing.files.has(parts.slice(0, index).join("/"))) {
        archiveError("ARCHIVE_CONFLICT", "Папка архива вложена в файл: " + entry.relative);
      }
    }
    mkdirSync(joinRelative(target, entry.relative), { recursive: true });
    existing.directories.add(key);
    rememberParents(existing, key);
  }
  let files = 0;
  let bytes = 0;
  for (const entry of staged.filter((item) => !item.directory)) {
    const key = entry.relative.toLowerCase();
    if (existing.files.has(key) || existing.directories.has(key)) {
      archiveError("ARCHIVE_CONFLICT", "Файл уже существует после другой распаковки: " + entry.relative);
    }
    const parts = key.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      if (existing.files.has(parts.slice(0, index).join("/"))) {
        archiveError("ARCHIVE_CONFLICT", "Файл архива вложен в файл: " + entry.relative);
      }
    }
    const source = joinRelative(staging, entry.relative);
    const destination = joinRelative(target, entry.relative);
    mkdirSync(dirname(destination), { recursive: true });
    try {
      renameSync(source, destination);
    } catch {
      copyFileSync(source, destination);
      unlinkSync(source);
    }
    const stats = statSync(destination);
    files += 1;
    bytes += stats.size;
    rememberParents(existing, key);
    existing.files.add(key);
  }
  return { files, bytes };
}

function readMagicBytes(source: string): Buffer {
  let descriptor: number | null = null;
  try {
    descriptor = openSync(source, "r");
    const buffer = Buffer.alloc(4);
    const read = readSync(descriptor, buffer, 0, 4, 0);
    return buffer.subarray(0, read);
  } finally {
    if (descriptor !== null) closeSync(descriptor);
  }
}

/**
 * Safely extracts one zip/tar archive into `target`.
 *
 * The archive is first unpacked into a sibling staging folder, every path and
 * link is validated, and only then the files are merged into `target`. A
 * conflict, unsafe path, symlink, password, unsupported format or limit error
 * aborts the merge without touching files that are already in `target`.
 */
export async function extractArchiveToDirectory(
  source: string,
  target: string
): Promise<ArchiveExtractResult> {
  if (!existsSync(source)) {
    archiveError("ARCHIVE_INVALID", "Архив не найден: " + basename(source));
  }
  const size = (() => {
    try {
      return statSync(source).size;
    } catch {
      return 0;
    }
  })();
  if (size > 100 * 1024 * 1024) {
    archiveError("ARCHIVE_LIMIT", "Архив больше 100 МБ.");
  }
  const prefix = readMagicBytes(source);
  let format: "zip" | "tar";
  if (hasZipMagic(prefix) || isZipExtension(source)) {
    if (!hasZipMagic(prefix)) {
      archiveError("ARCHIVE_INVALID", "Файл с расширением .zip не является ZIP-архивом.");
    }
    format = "zip";
  } else if (isTarExtension(source)) {
    format = "tar";
  } else if (isZipExtension(source)) {
    format = "zip";
  } else {
    archiveError("ARCHIVE_UNSUPPORTED", "Формат архива не поддерживается: " + basename(source));
  }

  const staging = join(dirname(target), ".unpack-" + randomUUID());
  mkdirSync(staging, { recursive: true });
  try {
    let extracted: { entries: number; files: number; bytes: number };
    if (format === "zip") {
      const buffer = readFileSync(source);
      extracted = extractZip(buffer, staging);
    } else {
      const inspected = await inspectTar(source);
      extracted = await extractTar(source, staging, inspected);
    }
    const stagedTree = scanTree(staging);
    let actualBytes = 0;
    for (const entry of stagedTree) {
      if (entry.directory) continue;
      actualBytes += statSync(joinRelative(staging, entry.relative)).size;
    }
    if (actualBytes > MAX_ARCHIVE_TOTAL_BYTES) {
      archiveError("ARCHIVE_LIMIT", "Распакованный архив больше допустимого размера.");
    }
    const merged = mergeStaging(staging, target);
    return {
      format,
      entries: extracted.entries,
      files: merged.files,
      bytes: merged.bytes
    };
  } catch (error) {
    if (error instanceof SandboxArchiveError) throw error;
    // Filesystem limits (long paths, locked files, disk full) are archive
    // failures too: the runner must report ARCHIVE_*, never a raw crash.
    return archiveError(
      "ARCHIVE_FAILED",
      "Не удалось распаковать " +
        basename(source) +
        ": " +
        (error instanceof Error ? error.message : String(error))
    );
  } finally {
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      // Staging is best-effort cleanup; a leftover hidden folder is ignored.
    }
  }
}
